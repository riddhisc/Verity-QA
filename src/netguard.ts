// Decides whether an address is on the public internet. Guest accounts may only test public websites.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export function isPublicIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) {
    const [a, b, c] = ip.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 192 && b === 88 && c === 99) || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113));
  }
  if (version === 6) {
    const x = ip.toLowerCase();
    if (x === '::' || x === '::1' || x.startsWith('::ffff:') || x.startsWith('64:ff9b:') || x.startsWith('2001:db8') || x.startsWith('2001:0:') || x.startsWith('100::')) return false;
    const first = parseInt(x.split(':')[0] || '0', 16);
    // fc00::/7 private, fe80::/10 link-local, fec0::/10 old site-local, ff00::/8 multicast, 2002::/16 6to4 (hides an IPv4 address)
    return !((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xffc0) === 0xfec0 || (first & 0xff00) === 0xff00 || first === 0x2002);
  }
  return false;
}

const cache = new Map<string, { ok: boolean; at: number }>();

export async function isPublicHost(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
  if (isIP(host)) return isPublicIp(host);
  if (!host.includes('.') || /\.(local|localhost|internal|lan|home|corp|intranet|home\.arpa)$/.test(host)) return false;
  const known = cache.get(host);
  if (known && Date.now() - known.at < 60_000) return known.ok;
  let ok = false;
  try {
    const found = await lookup(host, { all: true });
    ok = found.length > 0 && found.every(a => isPublicIp(a.address));
  } catch { ok = false; }
  if (cache.size > 2000) cache.clear();
  cache.set(host, { ok, at: Date.now() });
  return ok;
}

/** The one public address to give the browser for this host, or undefined for a plain IP address. */
export async function pinPublicHost(hostname: string): Promise<{ host: string; ip: string } | undefined> {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
  if (isIP(host)) return undefined;
  if (!(await isPublicHost(host))) throw new Error(PRIVATE_MESSAGE);
  const found = (await lookup(host, { all: true })).find(a => isPublicIp(a.address));
  return found ? { host, ip: found.address } : undefined;
}

export const PRIVATE_MESSAGE = 'Guest accounts can only test public websites. Localhost, private network addresses and internal names are blocked.';

export async function assertPublicUrl(url: string) {
  if (!(await isPublicHost(new URL(url).hostname))) throw new Error(PRIVATE_MESSAGE);
}
