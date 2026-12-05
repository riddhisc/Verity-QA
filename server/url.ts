const DOWNLOAD_EXTENSIONS = new Set([
  // documents & archives
  'pdf', 'zip', 'gz', 'tgz', 'tar', 'rar', '7z', 'bz2', 'xz',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'odt', 'ods', 'epub',
  // installers & binaries
  'exe', 'msi', 'dmg', 'pkg', 'deb', 'rpm', 'apk', 'iso', 'bin', 'jar',
  // media
  'mp3', 'wav', 'flac', 'ogg', 'mp4', 'mov', 'avi', 'mkv', 'webm',
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg',
  // fonts
  'woff', 'woff2', 'ttf', 'otf',
]);

/** Hash fragments that look like client-side routes (#/about, #!/about) are kept; plain anchors are dropped. */
function isHashRoute(hash: string): boolean {
  return hash.startsWith('#/') || hash.startsWith('#!/');
}

/**
 * Canonical form used for de-duplication. Returns null for anything that is not http(s).
 * - drops plain #anchors, keeps #/hash-routes
 * - sorts query parameters
 * - removes trailing slash (except for the root path)
 */
export function normalizeUrl(raw: string, base?: string): string | null {
  let u: URL;
  try {
    u = new URL(raw, base);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!isHashRoute(u.hash)) u.hash = '';
  u.searchParams.sort();
  if (u.pathname.length > 1 && u.pathname.endsWith('/')) u.pathname = u.pathname.slice(0, -1);
  return u.toString();
}

export function isDownloadUrl(url: string): boolean {
  try {
    const path = new URL(url).pathname.toLowerCase();
    const dot = path.lastIndexOf('.');
    if (dot === -1 || path.lastIndexOf('/') > dot) return false;
    return DOWNLOAD_EXTENSIONS.has(path.slice(dot + 1));
  } catch {
    return false;
  }
}

/** Accepts "localhost:3000" or "example.com" and returns a normalized http(s) URL, or an error message. */
export function parseStartUrl(input: string): { url: string } | { error: string } {
  let text = input.trim();
  if (!text) return { error: 'Enter a URL to test.' };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `http://${text}`;
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return { error: `"${input}" is not a valid URL.` };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: 'Only http:// and https:// URLs can be tested.' };
  }
  return { url: normalizeUrl(parsed.toString())! };
}
