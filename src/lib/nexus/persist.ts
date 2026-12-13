import { DEFAULT_PREFS, TOKEN_CHOICES, type Prefs, type Thread } from "@/lib/nexus/types";
import { isProviderKey } from "@/lib/nexus/providers";

const THREADS_KEY = "nexus.threads.v1";
const PREFS_KEY = "nexus.prefs.v1";

export function loadThreads(): Thread[] {
  try {
    const raw = localStorage.getItem(THREADS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Thread[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((thread) => thread && typeof thread.id === "string" && Array.isArray(thread.messages))
      .slice(0, 40)
      .map((thread) => ({
        ...thread,
        messages: thread.messages.map((message) => ({ ...message, pending: false })),
      }));
  } catch {
    return [];
  }
}

export function saveThreads(threads: Thread[]): void {
  try {
    const compact = threads
      .filter((thread) => thread.messages.some((message) => message.role === "user"))
      .slice(0, 40);
    localStorage.setItem(THREADS_KEY, JSON.stringify(compact));
  } catch {
    // Ignore quota errors. The conversation still lives in memory.
  }
}

export function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<Prefs>;
    const provider = isProviderKey(parsed.provider) ? parsed.provider : DEFAULT_PREFS.provider;
    const maxTokens = TOKEN_CHOICES.includes(parsed.maxTokens as (typeof TOKEN_CHOICES)[number])
      ? (parsed.maxTokens as Prefs["maxTokens"])
      : DEFAULT_PREFS.maxTokens;
    const temperature =
      typeof parsed.temperature === "number" && parsed.temperature >= 0 && parsed.temperature <= 2
        ? Math.round(parsed.temperature * 10) / 10
        : DEFAULT_PREFS.temperature;
    return {
      provider,
      model: typeof parsed.model === "string" && parsed.model.trim() ? parsed.model : DEFAULT_PREFS.model,
      temperature,
      maxTokens,
      systemPrompt: typeof parsed.systemPrompt === "string" ? parsed.systemPrompt.slice(0, 20000) : "",
      mode: parsed.mode === "Plan" ? "Plan" : "Answer",
      concise: parsed.concise === true,
      search: parsed.search === true,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(prefs: Prefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota errors.
  }
}
