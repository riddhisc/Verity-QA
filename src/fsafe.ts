// Safe saving: a half-written file can never replace a good one, two writers never mix, and a damaged file is kept aside.
import { mkdir, readFile, rename, writeFile, chmod, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';

/** Writes to a temporary file in the same folder, then renames it. A rename is all-or-nothing. */
export async function writeAtomic(file: string, data: string, mode?: number): Promise<void> {
  await mkdir(dirname(file), { recursive: true, ...(mode ? { mode: 0o700 } : {}) });
  const temp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await writeFile(temp, data, mode ? { mode } : undefined);
    if (mode) await chmod(temp, mode);
    await rename(temp, file);
  } catch (e) {
    await rm(temp, { force: true }).catch(() => {});
    throw e;
  }
}

const tails = new Map<string, Promise<unknown>>();
/** Runs jobs one after another for the same key (for example one folder), so read-change-write steps cannot overlap. */
export function withLock<T>(key: string, job: () => Promise<T>): Promise<T> {
  const run = (tails.get(key) ?? Promise.resolve()).catch(() => {}).then(job);
  const tail = run.catch(() => {});
  tails.set(key, tail);
  tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
  return run;
}

export const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

/** Reads a JSON file. If it is damaged, it is renamed to <name>.corrupt-<time> so nothing is lost, and the fallback is used. */
export async function readJson<T>(file: string, fallback: T, onDamaged?: (savedAs: string) => void): Promise<T> {
  if (!existsSync(file)) return fallback;
  const text = await readFile(file, 'utf8');
  try { return JSON.parse(text); }
  catch {
    const savedAs = `${file}.corrupt-${stamp()}`;
    await rename(file, savedAs).catch(() => {});
    console.error(`Could not read ${file}. The damaged file was kept as ${savedAs}.`);
    onDamaged?.(savedAs);
    return fallback;
  }
}
