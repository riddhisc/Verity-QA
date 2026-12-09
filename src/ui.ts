import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ServerResponse } from 'node:http';

/** Where `npm run build:ui` puts the React interface. VERITY_UI_DIR is for tests. */
const dir = () => resolve(process.env.VERITY_UI_DIR ?? fileURLToPath(new URL('../web-dist/', import.meta.url)));

/** Every address that shows a page of the interface. The React app decides what to draw. */
export const PAGES = ['/', '/scripts', '/github', '/settings', '/login', '/reset'];

const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon',
};

export const uiBuilt = () => existsSync(join(dir(), 'index.html'));

/**
 * Sends the built interface when there is one. Returns false when it has nothing for this address
 * (no build, or not a page or asset), so the caller can fall back to the original plain interface in public/.
 */
export async function serveUi(path: string, res: ServerResponse): Promise<boolean> {
  if (!uiBuilt()) return false;
  if (PAGES.includes(path)) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(await readFile(join(dir(), 'index.html')));
    return true;
  }
  if (!path.startsWith('/assets/')) return false;
  const file = resolve(dir(), '.' + path);
  const type = TYPES[extname(file)];
  // Only files inside the assets folder, and only types the build produces.
  if (!type || !file.startsWith(join(dir(), 'assets') + sep) || !existsSync(file)) return false;
  // File names contain a hash of their content, so a browser can keep them for good.
  res.writeHead(200, { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' });
  res.end(await readFile(file));
  return true;
}
