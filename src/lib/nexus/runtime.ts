export interface UAResult {
  browser: string;
  engine: string;
  platform: string;
  chromium: string;
  webkit: string;
  raw: string;
}

export function detectUA(): UAResult {
  const ua = navigator.userAgent;
  let browser = "Unknown";
  let engine = "Unknown";

  if (/Edg\//.test(ua)) browser = "Edge";
  else if (/OPR\//.test(ua)) browser = "Opera";
  else if (/Chrome\//.test(ua)) browser = "Chrome";
  else if (/Firefox\//.test(ua)) browser = "Firefox";
  else if (/Safari\//.test(ua)) browser = "Safari";

  if (/AppleWebKit/.test(ua)) engine = "WebKit";
  if (/Chrome|Chromium|Edg\//.test(ua)) engine = "Blink";
  if (/Gecko\/|Firefox/.test(ua)) engine = "Gecko";

  const chrome = ua.match(/Chrome\/(\d+)/);
  const webkit = /AppleWebKit\/([\d.]+)/.exec(ua);
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform ?? navigator.platform ?? "—";

  return {
    browser,
    engine,
    platform,
    chromium: chrome ? `v${chrome[1]}` : ua.includes("Chrome") ? "yes" : "no",
    webkit: webkit ? `AppleWebKit/${webkit[1]}` : "—",
    raw: ua,
  };
}

export async function probeCors(target: string, mode: RequestMode): Promise<{ label: string; ok: boolean }> {
  try {
    const res = await fetch(target, { mode, cache: "no-store" });
    if (mode === "no-cors") return { label: "opaque", ok: true };
    return { label: `HTTP ${res.status}`, ok: res.ok };
  } catch {
    if (mode === "no-cors") return { label: "opaque", ok: true };
    return { label: "blocked", ok: false };
  }
}
