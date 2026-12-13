import {
  PROVIDERS,
  type ChatMessage,
  type ProviderDefinition,
  type ProviderEvent,
  type ProviderKey,
  type StreamInput,
} from "@/lib/nexus/providers";

export async function* streamProvider(
  key: ProviderKey,
  apiKey: string | undefined,
  input: StreamInput,
  signal: AbortSignal,
): AsyncGenerator<ProviderEvent> {
  const provider: ProviderDefinition = PROVIDERS[key];

  if (provider.format === "anthropic") {
    yield* streamAnthropic(provider, apiKey ?? "", input, signal);
    return;
  }

  if (provider.format === "gemini") {
    yield* streamGemini(provider, apiKey ?? "", input, signal);
    return;
  }

  yield* streamOpenAICompatible(key, provider, apiKey, input, signal);
}

async function* streamOpenAICompatible(
  key: ProviderKey,
  provider: ProviderDefinition,
  apiKey: string | undefined,
  input: StreamInput,
  signal: AbortSignal,
): AsyncGenerator<ProviderEvent> {
  const messages: Array<ChatMessage | { role: "system"; content: string }> = input.systemPrompt
    ? [{ role: "system", content: input.systemPrompt }, ...input.messages]
    : input.messages;

  const body: Record<string, unknown> = {
    model: input.model,
    messages,
    stream: true,
    temperature: input.temperature,
    max_tokens: input.maxTokens,
  };

  if (key === "openai" || key === "xai") {
    body.stream_options = { include_usage: true };
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  if (key === "openrouter") {
    headers["X-Title"] = "Nexus";
  }

  const response = await postChat(
    `${withoutTrailingSlash(provider.base)}/chat/completions`,
    headers,
    body,
    signal,
  );

  for await (const chunk of readJsonSse(response)) {
    if (chunk.error) {
      throw new Error(chunk.error.message || "Upstream provider stream failed");
    }

    const choice = chunk.choices?.[0];
    const reasoning = choice?.delta?.reasoning_content ?? choice?.delta?.reasoning;

    if (typeof reasoning === "string" && reasoning) {
      yield { type: "reasoning", content: reasoning };
    }

    if (typeof choice?.delta?.content === "string" && choice.delta.content) {
      yield { type: "delta", content: choice.delta.content };
    }

    if (chunk.usage) {
      yield {
        type: "usage",
        usage: {
          inputTokens: chunk.usage.prompt_tokens,
          outputTokens: chunk.usage.completion_tokens,
        },
      };
    }
  }
}

async function* streamAnthropic(
  provider: ProviderDefinition,
  apiKey: string,
  input: StreamInput,
  signal: AbortSignal,
): AsyncGenerator<ProviderEvent> {
  const response = await fetch(`${withoutTrailingSlash(provider.base)}/v1/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: input.model,
      max_tokens: input.maxTokens,
      temperature: input.temperature,
      system: input.systemPrompt || undefined,
      messages: input.messages,
      stream: true,
    }),
    signal,
  });

  await assertUpstreamOk(response);

  let inputTokens: number | undefined;

  for await (const chunk of readJsonSse(response)) {
    if (chunk.type === "error") {
      throw new Error(chunk.error?.message || "Anthropic stream failed");
    }

    if (chunk.type === "message_start") {
      inputTokens = chunk.message?.usage?.input_tokens;
    }

    if (chunk.type === "content_block_delta") {
      if (chunk.delta?.type === "thinking_delta" && chunk.delta.thinking) {
        yield { type: "reasoning", content: chunk.delta.thinking };
      }

      if (chunk.delta?.type === "text_delta" && chunk.delta.text) {
        yield { type: "delta", content: chunk.delta.text };
      }
    }

    if (chunk.type === "message_delta" && chunk.usage) {
      yield {
        type: "usage",
        usage: {
          inputTokens,
          outputTokens: chunk.usage.output_tokens,
        },
      };
    }
  }
}

async function* streamGemini(
  provider: ProviderDefinition,
  apiKey: string,
  input: StreamInput,
  signal: AbortSignal,
): AsyncGenerator<ProviderEvent> {
  const body: Record<string, unknown> = {
    contents: input.messages.map((message) => ({
      role: message.role === "assistant" ? "model" : "user",
      parts: [{ text: message.content }],
    })),
    generationConfig: {
      temperature: input.temperature,
      maxOutputTokens: input.maxTokens,
    },
  };

  if (input.systemPrompt) {
    body.systemInstruction = { parts: [{ text: input.systemPrompt }] };
  }

  const model = encodeURIComponent(input.model);
  const response = await fetch(
    `${withoutTrailingSlash(provider.base)}/models/${model}:streamGenerateContent?alt=sse`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(body),
      signal,
    },
  );

  await assertUpstreamOk(response);

  for await (const chunk of readJsonSse(response)) {
    if (chunk.error) {
      throw new Error(chunk.error.message || "Gemini stream failed");
    }

    if (chunk.promptFeedback?.blockReason) {
      throw new Error(`Gemini blocked the prompt: ${chunk.promptFeedback.blockReason}`);
    }

    const parts = chunk.candidates?.[0]?.content?.parts ?? [];

    for (const part of parts) {
      if (typeof part.text !== "string" || !part.text) continue;
      yield { type: part.thought ? "reasoning" : "delta", content: part.text };
    }

    if (chunk.usageMetadata) {
      yield {
        type: "usage",
        usage: {
          inputTokens: chunk.usageMetadata.promptTokenCount,
          outputTokens: chunk.usageMetadata.candidatesTokenCount,
        },
      };
    }
  }
}

async function* readJsonSse(response: Response): AsyncGenerator<Record<string, any>> {
  if (!response.body) {
    throw new Error("Upstream response has no body");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const parseBlock = (block: string): { done: boolean; value?: Record<string, any> } | null => {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");

    if (!data) return null;
    if (data === "[DONE]") return { done: true };

    try {
      return { done: false, value: JSON.parse(data) as Record<string, any> };
    } catch {
      return null;
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      while (true) {
        const boundary = /\r?\n\r?\n/.exec(buffer);
        if (!boundary) break;

        const block = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const event = parseBlock(block);
        if (event?.done) return;
        if (event && "value" in event && event.value) yield event.value;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function postChat(
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  signal: AbortSignal,
): Promise<Response> {
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal,
  });

  if (response.ok) return response;

  const text = await response.text().catch(() => "");
  const retryable =
    response.status === 400 &&
    (body.temperature !== undefined || body.stream_options !== undefined || body.max_tokens !== undefined);

  if (!retryable) {
    throw new Error(`Upstream HTTP ${response.status}: ${text.slice(0, 500)}`);
  }

  const second = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: body.model,
      messages: body.messages,
      stream: true,
    }),
    signal,
  });

  if (second.ok) return second;

  const text2 = await second.text().catch(() => "");
  throw new Error(`Upstream HTTP ${second.status}: ${(text2 || text).slice(0, 500)}`);
}

async function assertUpstreamOk(response: Response): Promise<void> {
  if (response.ok) return;
  const body = await response.text().catch(() => "");
  throw new Error(`Upstream HTTP ${response.status}: ${body.slice(0, 500)}`);
}

function withoutTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}
