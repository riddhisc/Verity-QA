/**
 * Hides secrets in text that comes from the tested site before we store or show it.
 * Console messages and stack traces sometimes include sign-in tokens, API keys or session codes.
 * This is a best-effort filter, not a guarantee: it catches the common shapes below.
 */
export const HIDDEN = '[hidden]';

/** Query or form values with these names are replaced. */
const SECRET_NAMES = ['token', 'access_token', 'id_token', 'key', 'apikey', 'api_key', 'secret', 'password', 'code', 'session', 'sig', 'signature'];

// Only plain character classes and bounded repeats, so none of these can run slowly on long text.
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT_START = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
// Three long base64url parts. Parts of 16+ characters keep ordinary host names such as www.example.com safe.
const JWT_SHAPE = /\b[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b/g;
const QUERY = new RegExp(`(?<=^|[?&;#\\s(,"'])(${SECRET_NAMES.join('|')})=([^&\\s"'<>#)]*)`, 'gi');
const LONG_HEX = /\b[A-Fa-f0-9]{32,}\b/g;
const LONG_BASE64 = /[A-Za-z0-9+_-]{32,}={0,2}/g;

/** Replaces secrets with "[hidden]". Safe to call on any text. */
export function redact(text: string): string {
  // Very long input is cut first so the filters stay fast.
  let out = text.length > 50_000 ? text.slice(0, 50_000) : text;
  out = out.replace(BEARER, `Bearer ${HIDDEN}`)
    .replace(JWT_START, HIDDEN)
    .replace(JWT_SHAPE, HIDDEN)
    .replace(QUERY, (_m, name: string) => `${name}=${HIDDEN}`)
    .replace(LONG_HEX, HIDDEN)
    // Long words made of letters only (or digits only) are ordinary text or file names, not keys.
    .replace(LONG_BASE64, m => (/[0-9]/.test(m) && /[A-Za-z]/.test(m) ? HIDDEN : m));
  return out;
}
