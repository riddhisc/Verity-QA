// Optional encryption of saved sign-ins (data/**/sessions/*.json) with AES-256-GCM.
// Turn it on by setting SITETESTER_DATA_KEY. To change the key, see "Changing the key" in docs/DOCUMENTATION.md.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAtomic } from './fsafe.ts';

const PREFIX = 'VQA-ENC1:';
const keyOf = (text: string) => createHash('sha256').update(`verity-qa-data-key:${text}`).digest();
const keys = () => ({
  now: process.env.SITETESTER_DATA_KEY ? keyOf(process.env.SITETESTER_DATA_KEY) : null,
  old: process.env.SITETESTER_DATA_KEY_OLD ? keyOf(process.env.SITETESTER_DATA_KEY_OLD) : null,
});
export const encryptionOn = () => keys().now !== null;

/** Encrypts when a key is set. Without a key the text is returned unchanged. */
export function seal(text: string): string {
  const { now } = keys();
  if (!now) return text;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', now, iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

/** Reads text written by seal(). Plain text (from before encryption was turned on) is returned as it is. */
export function unseal(text: string): string {
  if (!text.startsWith(PREFIX)) return text;
  const raw = Buffer.from(text.slice(PREFIX.length), 'base64');
  const { now, old } = keys();
  for (const key of [now, old]) {
    if (!key) continue;
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
      decipher.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
    } catch { /* try the other key */ }
  }
  throw new Error('A saved sign-in cannot be read with the current SITETESTER_DATA_KEY. Sign in again, or put the old key in SITETESTER_DATA_KEY_OLD.');
}

/** Re-saves every saved sign-in with the current key (or as plain text if no key is set and the old key can still read it). Used after changing the key. */
export async function reencryptAll(data: string): Promise<number> {
  let done = 0;
  const folders = [data];
  try { for (const u of await readdir(join(data, 'users'))) folders.push(join(data, 'users', u)); } catch { /* no users yet */ }
  for (const folder of folders) {
    let files: string[] = [];
    try { files = await readdir(join(folder, 'sessions')); } catch { continue; }
    for (const f of files.filter(f => f.endsWith('.json'))) {
      const file = join(folder, 'sessions', f);
      try { await writeAtomic(file, seal(unseal(await readFile(file, 'utf8'))), 0o600); done++; }
      catch (e) { console.error(`Could not re-save ${file}: ${(e as Error).message}`); }
    }
  }
  return done;
}
