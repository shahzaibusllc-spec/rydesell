const EMAIL_SYNTAX_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

export function isValidRealEmail(raw: unknown): boolean {
  const email = normalizeEmail(raw);
  if (!email) return false;
  if (email.length > 254) return false;
  if (email === "guest-session@rydsell.local") return false;
  if (email.endsWith(".local")) return false;
  return EMAIL_SYNTAX_RE.test(email);
}

export function validateAndNormalizeEmail(
  raw: unknown,
): { ok: true; email: string } | { ok: false; error: string } {
  const email = normalizeEmail(raw);
  if (!email) {
    return { ok: false, error: "Please enter your email address." };
  }
  if (email.length > 254 || !EMAIL_SYNTAX_RE.test(email)) {
    return { ok: false, error: "Please enter a valid email address." };
  }
  if (email === "guest-session@rydsell.local" || email.endsWith(".local")) {
    return {
      ok: false,
      error: "Please enter a real email address (placeholder .local addresses are not allowed).",
    };
  }
  return { ok: true, email };
}
