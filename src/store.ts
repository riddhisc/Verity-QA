// Everything saved on disk lives in ./data (or SITETESTER_DATA). It is never committed to Git.
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdir, readFile, writeFile, readdir, rm, chmod } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Settings, Expectation } from './types.ts';

export const DATA = resolve(process.env.SITETESTER_DATA ?? fileURLToPath(new URL('../data', import.meta.url)));
/** Each signed-in person works inside their own folder. Code run inside scope.run(folder, ...) reads and writes only there. */
export const scope = new AsyncLocalStorage<string>();
const root = () => scope.getStore() ?? DATA;
const KEEP_RUNS = Math.max(5, Number(process.env.SITETESTER_KEEP_RUNS ?? 50));
export interface Project extends Settings { id: string; name: string }

export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

const clamp = (v: unknown, min: number, max: number, fallback: number) => {
  const n = v === '' || v == null ? NaN : Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const lines = (v: unknown): string[] => (Array.isArray(v) ? v : String(v ?? '').split('\n')).map(s => String(s).trim()).filter(Boolean);

function expectations(v: unknown): Expectation[] {
  const list = typeof v === 'string' ? (v.trim() ? JSON.parse(v) : []) : (v ?? []);
  if (!Array.isArray(list)) throw new Error('Expectations must be a JSON list');
  for (const x of list) {
    if (!x?.path || !x.click || !x.expect) throw new Error('Each expectation needs "path", "click" and "expect"');
    const e = x.expect;
    if (!e.urlContains && !(e.selector && (e.increases || e.visible !== undefined || e.textContains !== undefined))) {
      throw new Error('"expect" needs urlContains, or a selector with textContains, increases or visible');
    }
  }
  return list;
}

export function settings(input: any): Settings {
  const url = new URL(String(input.url));
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http and https addresses');
  return {
    url: url.href,
    maxPages: clamp(input.maxPages, 1, 500, 50),
    maxDepth: clamp(input.maxDepth, 0, 10, 3),
    maxElements: clamp(input.maxElements, 1, 200, 30),
    ignoreSelectors: lines(input.ignoreSelectors),
    ignorePaths: lines(input.ignorePaths),
    expectations: expectations(input.expectations),
    description: String(input.description ?? '').trim().slice(0, 1000),
    focusPages: lines(input.focusPages).map(s => s.slice(0, 300)).slice(0, 20),
  };
}

async function json<T>(file: string, fallback: T): Promise<T> {
  if (!existsSync(file)) return fallback;
  return JSON.parse(await readFile(file, 'utf8'));
}

export const projects = () => json<Project[]>(join(root(), 'projects.json'), []);

async function write(list: Project[]) {
  await mkdir(root(), { recursive: true });
  await writeFile(join(root(), 'projects.json'), JSON.stringify(list, null, 2));
}

export async function saveProject(input: any): Promise<Project> {
  const name = String(input.name ?? '').trim();
  const id = slug(name);
  if (!id) throw new Error('Give the project a name');
  const project = { id, name, ...settings(input) };
  const list = await projects();
  const old = list.find(p => p.id === id);
  // A saved login belongs to one site. Drop it if the address moves elsewhere.
  if (old && new URL(old.url).origin !== new URL(project.url).origin) await rm(sessionFile(id), { force: true });
  await write([...list.filter(p => p.id !== id), project].sort((a, b) => a.name.localeCompare(b.name)));
  return project;
}

export async function deleteProject(id: string) {
  await write((await projects()).filter(p => p.id !== id));
  await rm(sessionFile(id), { force: true });
}

export const sessionFile = (id: string) => join(root(), 'sessions', `${slug(id)}.json`);

export async function saveSession(id: string, state: unknown) {
  await mkdir(join(root(), 'sessions'), { recursive: true, mode: 0o700 });
  await writeFile(sessionFile(id), JSON.stringify(state), { mode: 0o600 });
  await chmod(sessionFile(id), 0o600);
}

const runDir = (key: string) => join(root(), 'runs', slug(key));

export async function saveRun(key: string, id: string, run: unknown) {
  await mkdir(runDir(key), { recursive: true });
  await writeFile(join(runDir(key), `${id}.json`), JSON.stringify(run));
  for (const old of (await runIds(key)).slice(KEEP_RUNS)) await rm(join(runDir(key), `${old}.json`), { force: true });
}

/** Newest first. */
export async function runIds(key: string): Promise<string[]> {
  if (!existsSync(runDir(key))) return [];
  return (await readdir(runDir(key))).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).sort().reverse();
}

export const loadRun = <T>(key: string, id: string) => json<T | null>(join(runDir(key), `${id.replace(/[^\w-]/g, '')}.json`), null);
