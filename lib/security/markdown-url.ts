// URL allowlist for Markdown links rendered from chat content (assistant
// output, user messages, and imported conversations are all untrusted
// input here). Kept as a pure, dependency-free helper so the exact logic
// used by app/page.tsx can be unit-tested behaviourally.
//
// Policy (default-deny):
// - Allowed schemes: http://, https:// (external), mailto:
// - Allowed references: internal absolute paths (/path, but NOT
//   protocol-relative //host or /\host), relative paths (path, ./path,
//   ../path), query-only (?q=1) and fragment-only (#section) links.
// - Everything else is rejected: javascript:, data:, vbscript:, file:,
//   blob:, any other scheme, protocol-relative URLs, backslash tricks
//   (browsers treat a backslash like "/" for special schemes), and any
//   href containing whitespace or control characters.

const SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;

/** True when the href contains a backslash, whitespace, or a C0/DEL control. */
function hasUnsafeChars(value: string): boolean {
  if (value.includes("\\")) return true;
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * Return the trimmed href when it passes the Markdown link allowlist,
 * otherwise undefined (renderers should omit the href attribute).
 */
export function resolveSafeMarkdownHref(
  href: unknown
): string | undefined {
  if (typeof href !== "string") return undefined;
  const cleaned = href.trim();
  if (cleaned === "") return undefined;
  // Reject embedded whitespace/control characters (e.g. a tab inside
  // "javascript:" or a newline inside "https://") and backslashes (e.g.
  // "/\evil.example", "https:\\evil.example") outright instead of trying
  // to normalize them.
  if (hasUnsafeChars(cleaned)) return undefined;

  const schemeMatch = SCHEME_RE.exec(cleaned);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme === "http" || scheme === "https") {
      // Require an authority ("//host" followed by a real host character)
      // so "http:example.com" and "https:///path" style values are not
      // treated as external links.
      if (!/^https?:\/\/[^/?#]/i.test(cleaned)) return undefined;
      try {
        const url = new URL(cleaned);
        if (!url.hostname) return undefined;
      } catch {
        return undefined;
      }
      return cleaned;
    }
    if (scheme === "mailto") {
      try {
        const url = new URL(cleaned);
        if (!url.pathname) return undefined;
      } catch {
        return undefined;
      }
      return cleaned;
    }
    // Any other scheme (javascript:, data:, vbscript:, file:, blob:, ...)
    // is denied.
    return undefined;
  }

  // No scheme: only same-document / same-origin references are allowed.
  // Protocol-relative URLs ("//host/path") inherit the page scheme and
  // navigate off-origin, so they are rejected here.
  if (cleaned.startsWith("//")) return undefined;
  if (
    cleaned.startsWith("/") ||
    cleaned.startsWith("#") ||
    cleaned.startsWith("?") ||
    cleaned.startsWith("./") ||
    cleaned.startsWith("../") ||
    /^[A-Za-z0-9._~%/-]+(?:[?#].*)?$/.test(cleaned)
  ) {
    return cleaned;
  }
  return undefined;
}

/** True when an already-validated href points at an http(s) origin. */
export function isExternalMarkdownHref(href: string): boolean {
  return /^https?:\/\//i.test(href);
}
