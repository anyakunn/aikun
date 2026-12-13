export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface StreamInput {
  model: string;
  messages: ChatMessage[];
  systemPrompt?: string;
  temperature: number;
  maxTokens: number;
}

export type ProviderEvent =
  | { type: "delta"; content: string }
  | { type: "reasoning"; content: string }
  | {
      type: "usage";
      usage: {
        inputTokens?: number;
        outputTokens?: number;
      };
    };

export type SecretName =
  | "OPENAI_API_KEY"
  | "DEEPSEEK_API_KEY"
  | "ANTHROPIC_API_KEY"
  | "GEMINI_API_KEY"
  | "GROQ_API_KEY"
  | "OPENROUTER_API_KEY"
  | "CEREBRAS_API_KEY"
  | "MISTRAL_API_KEY"
  | "NOVITA_API_KEY"
  | "SAMBANOVA_API_KEY"
  | "DASHSCOPE_API_KEY"
  | "XAI_API_KEY";

export interface ProviderDefinition {
  format: "openai" | "anthropic" | "gemini";
  base: string;
  secret?: SecretName;
}

export const PROVIDERS = {
  xai: {
    format: "openai",
    base: "https://api.x.ai/v1",
    secret: "XAI_API_KEY",
  },
  openai: {
    format: "openai",
    base: "https://api.openai.com/v1",
    secret: "OPENAI_API_KEY",
  },
  deepseek: {
    format: "openai",
    base: "https://api.deepseek.com/v1",
    secret: "DEEPSEEK_API_KEY",
  },
  anthropic: {
    format: "anthropic",
    base: "https://api.anthropic.com",
    secret: "ANTHROPIC_API_KEY",
  },
  gemini: {
    format: "gemini",
    base: "https://generativelanguage.googleapis.com/v1beta",
    secret: "GEMINI_API_KEY",
  },
  groq: {
    format: "openai",
    base: "https://api.groq.com/openai/v1",
    secret: "GROQ_API_KEY",
  },
  openrouter: {
    format: "openai",
    base: "https://openrouter.ai/api/v1",
    secret: "OPENROUTER_API_KEY",
  },
  cerebras: {
    format: "openai",
    base: "https://api.cerebras.ai/v1",
    secret: "CEREBRAS_API_KEY",
  },
  mistral: {
    format: "openai",
    base: "https://api.mistral.ai/v1",
    secret: "MISTRAL_API_KEY",
  },
  novita: {
    format: "openai",
    base: "https://api.novita.ai/v3/openai",
    secret: "NOVITA_API_KEY",
  },
  sambanova: {
    format: "openai",
    base: "https://api.sambanova.ai/v1",
    secret: "SAMBANOVA_API_KEY",
  },
  qwen: {
    format: "openai",
    base: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    secret: "DASHSCOPE_API_KEY",
  },
  pollinations: {
    format: "openai",
    base: "https://text.pollinations.ai/openai",
  },
} satisfies Record<string, ProviderDefinition>;

export type ProviderKey = keyof typeof PROVIDERS;

export const PROVIDER_META: Record<ProviderKey, { label: string; models: string[] }> = {
  xai: { label: "Grok", models: ["grok-4.5"] },
  openai: {
    label: "OpenAI",
    models: ["gpt-4o-mini", "gpt-4.1-mini", "gpt-4.1"],
  },
  deepseek: { label: "DeepSeek", models: ["deepseek-chat", "deepseek-reasoner"] },
  anthropic: {
    label: "Claude",
    models: ["claude-haiku-4-5", "claude-sonnet-4-6", "claude-opus-4-8"],
  },
  gemini: {
    label: "Gemini",
    models: ["gemini-2.5-flash", "gemini-2.5-pro"],
  },
  groq: {
    label: "Groq",
    models: ["llama-3.3-70b-versatile", "openai/gpt-oss-120b"],
  },
  openrouter: {
    label: "OpenRouter",
    models: ["openai/gpt-4o-mini", "google/gemini-2.0-flash-exp:free"],
  },
  cerebras: { label: "Cerebras", models: ["llama3.1-70b"] },
  mistral: { label: "Mistral", models: ["mistral-small-latest"] },
  novita: { label: "Novita", models: ["deepseek/deepseek-v3-0324"] },
  sambanova: { label: "SambaNova", models: ["Meta-Llama-3.3-70B-Instruct"] },
  qwen: { label: "Qwen", models: ["qwen-plus", "qwen-max"] },
  pollinations: { label: "Pollinations", models: ["openai"] },
};

export function isProviderKey(value: unknown): value is ProviderKey {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(PROVIDERS, value);
}
