export interface AgentRequest {
  provider?: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  systemPrompt?: string;
  mode?: "Answer" | "Plan" | "Ask";
  concise?: boolean;
  search?: boolean;
  messages: Array<{
    role: "user" | "assistant";
    content: string;
  }>;
}

export type AgentEventName = "open" | "delta" | "reasoning" | "usage" | "done" | "error";

export interface AgentEvent {
  event: AgentEventName | string;
  data: any;
}

export async function runAgent(
  input: AgentRequest,
  onEvent: (event: AgentEvent) => void,
  options: {
    accessToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<void> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (options.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }

  const response = await fetch("/api/agent", {
    method: "POST",
    headers,
    body: JSON.stringify(input),
    signal: options.signal,
  });

  if (!response.ok) {
    let message = `Agent request failed: HTTP ${response.status}`;
    try {
      const body = (await response.json()) as { error?: string };
      message = body.error || message;
    } catch {
      // Keep the HTTP error message.
    }
    throw new Error(message);
  }

  if (!response.body) {
    throw new Error("Agent response has no stream");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const dispatch = (block: string): void => {
    const lines = block.split(/\r?\n/);
    const event = lines.find((line) => line.startsWith("event:"))?.slice(6).trim() || "message";
    const rawData = lines
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");

    if (!rawData) return;

    onEvent({
      event,
      data: JSON.parse(rawData),
    });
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
        dispatch(block);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) dispatch(buffer);
  } finally {
    reader.releaseLock();
  }
}
