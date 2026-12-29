const BLOCKED_SCHEMES = new Set(["javascript", "data", "file", "blob", "vbscript", "about"]);

export function normalizeWebUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withProtocol = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    return null;
  }
  const scheme = parsed.protocol.replace(":", "").toLowerCase();
  if (scheme !== "http" && scheme !== "https") return null;
  if (!parsed.hostname) return null;
  return parsed.toString();
}

export function normalizeShortcut(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = /^([a-zA-Z][a-zA-Z0-9+.-]*):(.*)$/.exec(trimmed);
  if (!match) return null;
  const scheme = match[1].toLowerCase();
  if (BLOCKED_SCHEMES.has(scheme)) return null;
  if (scheme === "http" || scheme === "https") return null;
  if (!match[2]) return null;
  return `${scheme}:${match[2]}`;
}

export function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
