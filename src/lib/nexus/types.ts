import type { ProviderKey } from "@/lib/nexus/providers";

export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface McpServer {
  name: string;
  transport: string;
  tools: number;
  status: string;
}

export interface ResolvedConfig {
  provider: ProviderKey;
  model: string;
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
}

export interface ProviderStatus {
  key: ProviderKey;
  label: string;
  format: string;
  configured: boolean;
  models: string[];
}

export interface EngineSnapshot {
  config: ResolvedConfig;
  providers: ProviderStatus[];
  mcp: McpServer[];
}

export interface StatusPayload {
  ok: true;
  worker: "live";
  subdomain: string;
  providerCount: number;
  uptime: number;
  p50ms: number | null;
  requestsPerMin: number;
  activeStreams: number;
  mcp: number;
  ts: number;
}

export type AgentMode = "Answer" | "Plan";

export interface Prefs {
  provider: ProviderKey;
  model: string;
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
  mode: AgentMode;
  concise: boolean;
  search: boolean;
}

export interface UiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  usage?: Usage;
  error?: string;
  pending?: boolean;
  note?: string;
  provider?: string;
  model?: string;
}

export interface Thread {
  id: string;
  title: string;
  updated: number;
  messages: UiMessage[];
}

export const TOKEN_CHOICES = [1024, 2048, 4096] as const;

export const DEFAULT_PREFS: Prefs = {
  provider: "xai",
  model: "grok-4.5",
  temperature: 0.7,
  maxTokens: 2048,
  systemPrompt: "",
  mode: "Answer",
  concise: false,
  search: false,
};
