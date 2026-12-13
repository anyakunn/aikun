import {
  PROVIDERS,
  PROVIDER_META,
  isProviderKey,
  type ChatMessage,
  type ProviderDefinition,
  type ProviderKey,
  type SecretName,
} from "@/lib/nexus/providers";
import { streamProvider } from "@/lib/nexus/stream.server";
import type {
  EngineSnapshot,
  McpServer,
  ProviderStatus,
  ResolvedConfig,
  StatusPayload,
} from "@/lib/nexus/types";

interface Env {
  DEFAULT_PROVIDER?: string;
  MODEL_ID?: string;
  SUBDOMAIN?: string;
  ALLOWED_ORIGIN?: string;
  AGENT_ACCESS_TOKEN?: string;
  PANEL_TOKEN?: string;
  PROXY_ALLOWLIST?: string;
  OPENAI_API_KEY?: string;
  DEEPSEEK_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  GEMINI_API_KEY?: string;
  GROQ_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  CEREBRAS_API_KEY?: string;
  MISTRAL_API_KEY?: string;
  NOVITA_API_KEY?: string;
  SAMBANOVA_API_KEY?: string;
  DASHSCOPE_API_KEY?: string;
  XAI_API_KEY?: string;
}

interface StoredConfig {
  provider?: ProviderKey;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  systemPrompt?: string;
}

interface Memory {
  config: StoredConfig;
  mcp: McpServer[];
  activeStreams: number;
  latencies: number[];
  hits: number[];
}

const RATE_LIMIT = 20;

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function memory(): Memory {
  const g = globalThis as typeof globalThis & { __nexus?: Memory };
  if (!g.__nexus) {
    g.__nexus = {
      config: {},
      mcp: [
        { name: "filesystem", transport: "stdio", tools: 12, status: "ok" },
        { name: "web-search", transport: "sse", tools: 4, status: "ok" },
        { name: "sqlite", transport: "stdio", tools: 6, status: "ok" },
      ],
      activeStreams: 0,
      latencies: [],
      hits: [],
    };
  }
  return g.__nexus;
}

function currentEnv(): Env {
  return {
    DEFAULT_PROVIDER: process.env.DEFAULT_PROVIDER,
    MODEL_ID: process.env.MODEL_ID,
    SUBDOMAIN: process.env.SUBDOMAIN,
    ALLOWED_ORIGIN: process.env.ALLOWED_ORIGIN,
    AGENT_ACCESS_TOKEN: process.env.AGENT_ACCESS_TOKEN,
    PANEL_TOKEN: process.env.PANEL_TOKEN,
    PROXY_ALLOWLIST: process.env.PROXY_ALLOWLIST,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    CEREBRAS_API_KEY: process.env.CEREBRAS_API_KEY,
    MISTRAL_API_KEY: process.env.MISTRAL_API_KEY,
    NOVITA_API_KEY: process.env.NOVITA_API_KEY,
    SAMBANOVA_API_KEY: process.env.SAMBANOVA_API_KEY,
    DASHSCOPE_API_KEY: process.env.DASHSCOPE_API_KEY,
    XAI_API_KEY: process.env.XAI_API_KEY,
  };
}

function secretValue(env: Env, name: SecretName | undefined): string | undefined {
  if (!name) return undefined;
  const value = env[name];
  return value && value.trim() ? value : undefined;
}

export function handleOptions(): Response {
  return new Response(null, { status: 204, headers: corsHeaders(currentEnv()) });
}

export async function handleAgent(request: Request): Promise<Response> {
  const env = currentEnv();

  if (env.AGENT_ACCESS_TOKEN && !hasBearerToken(request, env.AGENT_ACCESS_TOKEN)) {
    throw new HttpError(401, "Unauthorized");
  }

  const body = await readJson(request);
  const stored = memory().config;
  const config = resolveConfig(body, stored, env);
  const messages = validateMessages(body.messages);
  const definition: ProviderDefinition = PROVIDERS[config.provider];
  const apiKey = secretValue(env, definition.secret);

  if (definition.secret && !apiKey) {
    throw new HttpError(400, `Provider '${config.provider}' is not configured`);
  }

  takeAgentSlot();

  const requestId = crypto.randomUUID();
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const abort = new AbortController();
  let closed = false;

  const onRequestAbort = () => {
    closed = true;
    abort.abort();
  };

  request.signal.addEventListener("abort", onRequestAbort, { once: true });

  const send = async (event: string, data: unknown): Promise<void> => {
    if (closed) return;
    try {
      await writer.write(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
    } catch {
      closed = true;
    }
  };

  const run = async (): Promise<void> => {
    const started = Date.now();
    memory().activeStreams += 1;
    try {
      await send("open", {
        requestId,
        provider: config.provider,
        model: config.model,
        ts: Date.now(),
      });

      let searchContext = "";
      if (body.search === true) {
        const last = messages[messages.length - 1]?.content ?? "";
        searchContext = formatResults(await webSearch(last, 5));
      }

      const mode = body.mode === "Plan" || body.mode === "Ask" ? body.mode : "Answer";
      const systemPrompt = composeSystemPrompt({
        systemPrompt: config.systemPrompt,
        mode,
        concise: body.concise === true || mode === "Ask",
        agentName: typeof body.agentName === "string" ? body.agentName : "",
        searchContext,
      });

      const pump = async (key: ProviderKey, keyMaterial: string | undefined, model: string) => {
        for await (const event of streamProvider(
          key,
          keyMaterial,
          {
            model,
            messages,
            systemPrompt,
            temperature: config.temperature,
            maxTokens: Math.min(config.maxTokens, 4096),
          },
          abort.signal,
        )) {
          if (closed) break;
          if (event.type === "usage") await send("usage", event.usage);
          else await send(event.type, { content: event.content });
        }
      };

      try {
        await pump(config.provider, apiKey, config.model);
      } catch (error) {
        if (!(config.provider === "xai" && isCreditError(error))) throw error;
        await send("open", {
          requestId,
          provider: "pollinations",
          model: "openai",
          ts: Date.now(),
        });
        await send("notice", {
          content: "Grok has no credits on this key. This reply is from Pollinations instead.",
        });
        await pump("pollinations", undefined, "openai");
      }

      await send("done", { ok: true, requestId });
    } catch (error) {
      abort.abort();
      try {
        await send("error", {
          requestId,
          message: explainError(error),
        });
      } catch {
        // The browser may already have disconnected.
      }
    } finally {
      memory().activeStreams = Math.max(0, memory().activeStreams - 1);
      const samples = memory().latencies;
      samples.push(Date.now() - started);
      if (samples.length > 40) samples.shift();
      request.signal.removeEventListener("abort", onRequestAbort);
      try {
        await writer.close();
      } catch {
        // Stream already cancelled or closed.
      }
    }
  };

  void run();

  return new Response(readable, {
    headers: {
      ...corsHeaders(env),
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

export function handleStatus(): Response {
  const env = currentEnv();
  const store = memory();
  const now = Date.now();
  const recent = store.hits.filter((ts) => now - ts < 60_000);
  const payload: StatusPayload = {
    ok: true,
    worker: "live",
    subdomain: env.SUBDOMAIN || "nexus-edge",
    providerCount: Object.keys(PROVIDERS).length,
    uptime: Math.round(process.uptime()),
    p50ms: percentile50(store.latencies),
    requestsPerMin: recent.length,
    activeStreams: store.activeStreams,
    mcp: store.mcp.length,
    ts: now,
  };
  return json(env, payload);
}

export function handleGetConfig(): Response {
  return json(currentEnv(), publicSnapshot());
}

export async function handleSetConfig(request: Request): Promise<Response> {
  const env = currentEnv();

  if (env.PANEL_TOKEN && !hasBearerToken(request, env.PANEL_TOKEN)) {
    throw new HttpError(401, "Unauthorized");
  }

  const body = await readJson(request);
  const next = resolveConfig(body, memory().config, env);
  memory().config = next;
  return json(env, { ok: true, config: next });
}

export function handleGetMcp(): Response {
  return json(currentEnv(), { servers: memory().mcp });
}

export async function handleRegisterMcp(request: Request): Promise<Response> {
  const env = currentEnv();
  const server = await readJson(request);
  const name = typeof server.name === "string" ? server.name.trim() : "";
  if (!name || name.length > 64) return json(env, { error: "name required" }, 400);

  const tools = Number(server.tools ?? 0);
  const entry: McpServer = {
    name,
    transport: typeof server.transport === "string" && server.transport.trim() ? server.transport.trim().slice(0, 32) : "sse",
    tools: Number.isFinite(tools) ? Math.max(0, Math.min(999, Math.round(tools))) : 0,
    status: "ok",
  };

  const list = memory().mcp;
  const index = list.findIndex((item) => item.name === entry.name);
  if (index >= 0) list[index] = entry;
  else list.push(entry);

  return json(env, { ok: true, server: entry });
}

export async function handleProxy(request: Request): Promise<Response> {
  const env = currentEnv();
  if (request.method === "OPTIONS") return handleOptions();

  const url = new URL(request.url);
  const upstream = url.pathname.replace(/^\/proxy\//, "") + url.search;
  let target = "";
  try {
    target = decodeURIComponent(upstream);
  } catch {
    return json(env, { error: "proxy target must be an absolute http(s) URL" }, 400);
  }

  if (!/^https?:\/\//i.test(target)) {
    return json(env, { error: "proxy target must be an absolute http(s) URL" }, 400);
  }

  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return json(env, { error: "proxy target must be an absolute http(s) URL" }, 400);
  }

  if (parsed.username || parsed.password) {
    return json(env, { error: "credentials in proxy URL are not allowed" }, 400);
  }

  const host = parsed.hostname;
  if (isBlockedHost(host) || !hostAllowed(host, env.PROXY_ALLOWLIST)) {
    return json(env, { error: `host not allow-listed: ${host}` }, 403);
  }

  try {
    const upstreamReq = new Request(parsed.toString(), {
      method: request.method,
      headers: { "User-Agent": "Nexus-Proxy/1.0" },
      body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
      redirect: "manual",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
    });
    const res = await fetch(upstreamReq);
    const headers = new Headers();
    const skip = new Set(["set-cookie", "content-encoding", "content-length", "transfer-encoding", "connection"]);
    res.headers.forEach((value, key) => {
      if (!skip.has(key.toLowerCase())) headers.set(key, value);
    });
    for (const [key, value] of Object.entries(corsHeaders(env))) headers.set(key, value);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  } catch (error) {
    return json(env, { error: error instanceof Error ? error.message : "Proxy failed" }, 502);
  }
}

export function publicSnapshot(): EngineSnapshot {
  const env = currentEnv();
  let config: ResolvedConfig;
  try {
    config = resolveConfig({}, memory().config, env);
  } catch {
    config = {
      provider: env.XAI_API_KEY ? "xai" : "openai",
      model: env.XAI_API_KEY ? "grok-4.5" : "gpt-4o-mini",
      temperature: 0.7,
      maxTokens: 2048,
      systemPrompt: "",
    };
  }
  return {
    config,
    providers: providerStatuses(env),
    mcp: memory().mcp.map((server) => ({ ...server })),
  };
}

export function dispatch(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;

  if (request.method === "OPTIONS") return settle(handleOptions());
  if (pathname === "/api/agent" && request.method === "POST") return settle(handleAgent(request));
  if (pathname === "/api/status" && request.method === "GET") return settle(handleStatus());
  if (pathname === "/api/config" && request.method === "GET") return settle(handleGetConfig());
  if (pathname === "/api/config" && request.method === "POST") return settle(handleSetConfig(request));
  if (pathname === "/api/mcp" && request.method === "GET") return settle(handleGetMcp());
  if (pathname === "/api/mcp" && request.method === "POST") return settle(handleRegisterMcp(request));
  if (pathname.startsWith("/proxy/")) return settle(handleProxy(request));
  return settle(json(currentEnv(), { error: "Not found" }, 404));
}

export function settle(work: Promise<Response> | Response): Promise<Response> {
  return Promise.resolve(work).catch((error: unknown) => errorResponse(error));
}

function providerStatuses(env: Env): ProviderStatus[] {
  return (Object.keys(PROVIDERS) as ProviderKey[]).map((key) => {
    const provider: ProviderDefinition = PROVIDERS[key];
    return {
      key,
      label: PROVIDER_META[key].label,
      format: provider.format,
      configured: provider.secret ? Boolean(secretValue(env, provider.secret)) : true,
      models: PROVIDER_META[key].models,
    };
  });
}

function resolveConfig(input: Record<string, any>, stored: StoredConfig, env: Env): ResolvedConfig {
  const fallbackProvider: ProviderKey = secretValue(env, "XAI_API_KEY") ? "xai" : "openai";
  const providerValue = input.provider ?? stored.provider ?? env.DEFAULT_PROVIDER ?? fallbackProvider;

  if (!isProviderKey(providerValue)) {
    throw new HttpError(400, "Unknown provider");
  }

  const fallbackModel =
    providerValue === "xai" ? "grok-4.5" : (PROVIDER_META[providerValue].models[0] ?? "");
  const modelValue = input.model ?? stored.model ?? env.MODEL_ID ?? fallbackModel;

  if (typeof modelValue !== "string" || !modelValue.trim() || modelValue.length > 200) {
    throw new HttpError(400, "A valid model is required");
  }

  const temperature = input.temperature ?? stored.temperature ?? 0.7;
  if (typeof temperature !== "number" || !Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    throw new HttpError(400, "temperature must be between 0 and 2");
  }

  const maxTokens = input.maxTokens ?? stored.maxTokens ?? 2048;
  if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 65536) {
    throw new HttpError(400, "maxTokens must be an integer from 1 to 65536");
  }

  const systemPrompt = input.systemPrompt ?? stored.systemPrompt ?? "";
  if (typeof systemPrompt !== "string" || systemPrompt.length > 20000) {
    throw new HttpError(400, "systemPrompt must be a string of at most 20000 characters");
  }

  return {
    provider: providerValue,
    model: modelValue.trim(),
    temperature,
    maxTokens,
    systemPrompt,
  };
}

function validateMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 50) {
    throw new HttpError(400, "messages must contain between 1 and 50 entries");
  }

  let totalCharacters = 0;
  return value.map((message) => {
    if (
      !message ||
      (message.role !== "user" && message.role !== "assistant") ||
      typeof message.content !== "string" ||
      !message.content.trim()
    ) {
      throw new HttpError(400, "Each message must be a user/assistant message with text content");
    }

    totalCharacters += message.content.length;
    if (totalCharacters > 120000) {
      throw new HttpError(413, "Conversation is too large");
    }

    return { role: message.role, content: message.content };
  });
}

async function readJson(request: Request): Promise<Record<string, any>> {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > 1_000_000) throw new HttpError(413, "Request body too large");

  let raw = "";
  try {
    raw = await request.text();
  } catch {
    throw new HttpError(400, "Invalid JSON body");
  }

  if (raw.length > 1_000_000) throw new HttpError(413, "Request body too large");
  if (!raw) return {};

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new HttpError(400, "Invalid JSON body");
    }
    return parsed as Record<string, any>;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Invalid JSON body");
  }
}

function composeSystemPrompt(cfg: {
  systemPrompt: string;
  mode: "Answer" | "Plan" | "Ask";
  concise: boolean;
  agentName: string;
  searchContext: string;
}): string {
  const parts = [
    cfg.systemPrompt.trim() ||
      "You are Nexus, a capable agent. Answer directly. Cite web sources with markdown links when results are provided.",
  ];
  const name = cfg.agentName.trim();
  if (name && name.length <= 80) parts.push(`Your name is ${name}.`);
  if (cfg.mode === "Plan") {
    parts.push("Mode: Plan. Produce a step-by-step plan first. Do not claim changes were made.");
  }
  if (cfg.concise) parts.push("Be concise. Lead with the answer.");
  if (cfg.searchContext) {
    parts.push(`Live web search results (cite with markdown links):\n${cfg.searchContext}`);
  }
  return parts.join("\n\n");
}

function decodeHtml(value: string): string {
  return String(value || "")
    .replace(/&/g, "&")
    .replace(/</g, "<")
    .replace(/>/g, ">")
    .replace(/"/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/<[^>]+>/g, "")
    .trim();
}

async function webSearch(query: string, count = 6): Promise<Array<{ title: string; url: string; snippet: string }>> {
  const q = String(query || "").slice(0, 200);
  if (!q.trim()) return [];
  try {
    const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, {
      headers: { "User-Agent": "Nexus/1.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const out: Array<{ title: string; url: string; snippet: string }> = [];
    const re =
      /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(html)) && out.length < count) {
      let found = decodeHtml(match[1] || "");
      const wrapped = found.match(/[?&]uddg=([^&]+)/);
      if (wrapped) found = decodeURIComponent(wrapped[1] || found);
      out.push({
        title: decodeHtml(match[2] || ""),
        url: found,
        snippet: decodeHtml(match[3] || ""),
      });
    }
    return out;
  } catch {
    return [];
  }
}

function formatResults(results: Array<{ title: string; url: string; snippet: string }>): string {
  if (!results.length) return "";
  return results.map((item, index) => `${index + 1}. ${item.title}\n   ${item.url}\n   ${item.snippet}`).join("\n");
}

function isCreditError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /credit|spending-limit|quota|billing|subscription/i.test(message);
}

function explainError(error: unknown): string {
  const message = error instanceof Error ? error.message : "Agent execution failed";
  const jsonStart = message.indexOf("{");
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(message.slice(jsonStart)) as { error?: unknown; message?: unknown };
      const inner = typeof parsed.error === "string" ? parsed.error : parsed.message;
      if (typeof inner === "string" && inner.trim()) return inner.slice(0, 500);
    } catch {
      // Keep the original message.
    }
  }
  return message.slice(0, 500);
}

function takeAgentSlot(): void {
  const now = Date.now();
  const store = memory();
  store.hits = store.hits.filter((ts) => now - ts < 60_000);
  if (store.hits.length >= RATE_LIMIT) {
    throw new HttpError(429, "Too many requests. Wait a moment.");
  }
  store.hits.push(now);
}

function percentile50(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? null;
}

function hostAllowed(host: string, allowlist: string | undefined): boolean {
  const allow = (allowlist || "api.github.com,*.workers.dev")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  const name = host.toLowerCase();
  return allow.some((rule) => (rule.startsWith("*.") ? name.endsWith(rule.slice(1)) : name === rule));
}

function isBlockedHost(host: string): boolean {
  const name = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (name === "localhost" || name.endsWith(".localhost") || name.endsWith(".local")) return true;
  if (name === "0.0.0.0" || name === "::1" || name === "metadata.google.internal") return true;
  if (/^127\./.test(name) || /^10\./.test(name) || /^192\.168\./.test(name) || /^169\.254\./.test(name)) return true;
  const match = /^172\.(\d+)\./.exec(name);
  if (match) {
    const octet = Number(match[1]);
    if (octet >= 16 && octet <= 31) return true;
  }
  return false;
}

function hasBearerToken(request: Request, token: string): boolean {
  return request.headers.get("Authorization") === `Bearer ${token}`;
}

function corsHeaders(env: Env): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Custom-Token",
    "Access-Control-Max-Age": "86400",
  };
}

function json(env: Env, value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value, null, 2), {
    status,
    headers: {
      ...corsHeaders(env),
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

function errorResponse(error: unknown): Response {
  const status = error instanceof HttpError ? error.status : 500;
  if (status === 500) console.error(error);
  return json(currentEnv(), { error: error instanceof Error ? error.message : "Internal error" }, status);
}
