// Everything saved on disk lives in ./data (or SITETESTER_DATA). It is never committed to Git.
import { AsyncLocalStorage } from 'node:async_hooks';
import { readdir, rm, mkdir, writeFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONSOLE_POLICIES, type Settings, type Expectation, type ConsolePolicy } from './types.ts';
import { readJson, withLock, writeAtomic } from './fsafe.ts';
import { seal, unseal } from './secure.ts';
import { readFile } from 'node:fs/promises';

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
/** Skip rules are limited so a long list cannot slow every test down. */
function rules(v: unknown, what: string): string[] {
  const list = lines(v);
  if (list.length > 50) throw new Error(`Use at most 50 ${what}. You entered ${list.length}.`);
  if (list.some(r => r.length > 300)) throw new Error(`Each of the ${what} can have at most 300 characters.`);
  return list;
}

function consolePolicy(v: unknown): ConsolePolicy {
  if (v === undefined || v === null || v === '') return 'report';
  if (!CONSOLE_POLICIES.includes(v as ConsolePolicy)) throw new Error(`The console setting must be one of: ${CONSOLE_POLICIES.join(', ')}.`);
  return v as ConsolePolicy;
}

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
    ignoreSelectors: rules(input.ignoreSelectors, 'elements to skip'),
    ignorePaths: rules(input.ignorePaths, 'page paths to skip'),
    expectations: expectations(input.expectations),
    description: String(input.description ?? '').trim().slice(0, 1000),
    focusPages: lines(input.focusPages).map(s => s.slice(0, 300)).slice(0, 20),
    consolePolicy: consolePolicy(input.consolePolicy),
    consoleIgnore: rules(input.consoleIgnore, 'console messages to ignore'),
  };
}

const json = readJson;

export const projects = () => json<Project[]>(join(root(), 'projects.json'), []);

async function write(list: Project[]) {
  await writeAtomic(join(root(), 'projects.json'), JSON.stringify(list, null, 2));
}
/** Changes to one person's project list happen one at a time, so two saves cannot overwrite each other. */
const locked = <T>(job: () => Promise<T>) => withLock(`projects:${root()}`, job);

export const saveProject = (input: any): Promise<Project> => locked(async () => {
  const name = String(input.name ?? '').trim();
  const id = slug(name);
  if (!id) throw new Error('Give the project a name');
  // The address can come later: a project may be saved with just a name.
  const blank = !String(input.url ?? '').trim();
  const project = { id, name, ...settings(blank ? { ...input, url: 'https://example.invalid/' } : input) };
  if (blank) project.url = '';
  const list = await projects();
  const old = list.find(p => p.id === id);
  // Two different names can make the same short id ("My Shop!" and "my-shop"). Do not let one silently replace the other.
  if (old && old.name !== name) throw new Error(`A project with a very similar name already exists: ${old.name}`);
  // A saved login belongs to one site. Drop it if the address moves elsewhere.
  if (old?.url && project.url && new URL(old.url).origin !== new URL(project.url).origin) await rm(sessionFile(id), { force: true });
  await write([...list.filter(p => p.id !== id), project].sort((a, b) => a.name.localeCompare(b.name)));
  return project;
});

export const deleteProject = (id: string) => locked(async () => {
  await write((await projects()).filter(p => p.id !== id));
  await rm(sessionFile(id), { force: true });
});

export const sessionFile = (id: string) => join(root(), 'sessions', `${slug(id)}.json`);

export async function saveSession(id: string, state: unknown) {
  await writeAtomic(sessionFile(id), seal(JSON.stringify(state)), 0o600);
}

/** The saved sign-in for a project, ready to give to the browser, or undefined if there is none. */
export async function loadSession(id: string | undefined): Promise<any | undefined> {
  if (!id || !existsSync(sessionFile(id))) return undefined;
  const text = unseal(await readFile(sessionFile(id), 'utf8'));
  try { return JSON.parse(text); } catch { throw new Error('The saved sign-in is damaged. Sign in again from Settings.'); }
}

const runDir = (key: string) => join(root(), 'runs', slug(key));

/** A short summary of one saved run, so the History list does not have to open every large report. */
export interface RunMeta {
  key: string; id: string; name: string; url: string; viewport: string; mode: string; startedAt: string;
  completed: boolean; error?: string; problems: number; pages: number;
  comparison?: { new: number; stillBroken: number; fixed: number };
}
const metaFile = (key: string, id: string) => join(root(), 'meta', slug(key), `${id.replace(/[^\w-]/g, '')}.json`);
const count = (v: unknown) => Array.isArray(v) ? v.length : Number(v) || 0;
function metaOf(run: any): RunMeta {
  const c = run.comparison;
  return {
    key: String(run.key), id: String(run.id), name: String(run.name ?? run.url), url: String(run.url), viewport: String(run.viewport),
    mode: String(run.mode), startedAt: String(run.startedAt), completed: run.completed === true, error: run.error,
    problems: count(run.issues), pages: Object.values<number>(run.totals?.pages ?? {}).reduce((a, b) => a + b, 0),
    comparison: c ? { new: count(c.new), stillBroken: count(c.stillBroken), fixed: count(c.fixed) } : undefined,
  };
}

export async function saveRun(key: string, id: string, run: unknown) {
  await writeAtomic(join(runDir(key), `${id}.json`), JSON.stringify(run));
  await writeAtomic(metaFile(key, id), JSON.stringify(metaOf(run)));
  for (const old of (await runIds(key)).slice(KEEP_RUNS)) await deleteRun(key, old);
}

export async function deleteRun(key: string, id: string) {
  await rm(join(runDir(key), `${id.replace(/[^\w-]/g, '')}.json`), { force: true });
  await rm(metaFile(key, id), { force: true });
}

/** Everything saved for this person, newest first. */
export async function history(limit = 200): Promise<RunMeta[]> {
  const base = join(root(), 'runs');
  if (!existsSync(base)) return [];
  const all: { key: string; id: string }[] = [];
  for (const key of await readdir(base)) for (const id of await runIds(key)) all.push({ key, id });
  all.sort((a, b) => b.id.localeCompare(a.id));
  const out: RunMeta[] = [];
  for (const { key, id } of all.slice(0, limit)) {
    let meta = await json<RunMeta | null>(metaFile(key, id), null);
    if (!meta) {
      const run = await loadRun<any>(key, id);
      if (!run) continue;
      meta = metaOf(run);
      await writeAtomic(metaFile(key, id), JSON.stringify(meta));
    }
    out.push(meta);
  }
  return out;
}

/** Newest first. */
export async function runIds(key: string): Promise<string[]> {
  if (!existsSync(runDir(key))) return [];
  return (await readdir(runDir(key))).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).sort().reverse();
}

export const loadRun = <T>(key: string, id: string) => json<T | null>(join(runDir(key), `${id.replace(/[^\w-]/g, '')}.json`), null);

/** One sample file per person, offered to any upload button or file field the tester meets. */
const SAMPLE_TYPES: Record<string, (b: Buffer) => boolean> = {
  png: b => b.subarray(0, 4).toString('hex') === '89504e47',
  jpg: b => b.subarray(0, 3).toString('hex') === 'ffd8ff',
  jpeg: b => b.subarray(0, 3).toString('hex') === 'ffd8ff',
  gif: b => b.subarray(0, 4).toString() === 'GIF8',
  webp: b => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP',
  pdf: b => b.subarray(0, 4).toString() === '%PDF',
  txt: b => !b.includes(0),
  csv: b => !b.includes(0),
};
export const SAMPLE_KINDS = Object.keys(SAMPLE_TYPES);
const sampleDir = () => join(root(), 'sample-upload');

export async function sampleFile(): Promise<{ path: string; name: string; size: number } | null> {
  try {
    const [name] = (await readdir(sampleDir())).filter(n => n.startsWith('sample.'));
    if (!name) return null;
    const path = join(sampleDir(), name);
    return { path, name, size: (await stat(path)).size };
  } catch { return null; }
}
export async function saveSample(fileName: string, data: Buffer, maxBytes: number) {
  const ext = (/\.([a-z0-9]{2,5})$/i.exec(fileName)?.[1] ?? '').toLowerCase();
  if (!SAMPLE_TYPES[ext]) throw new Error(`Use one of these file types: ${SAMPLE_KINDS.join(', ')}.`);
  if (!data.length) throw new Error('That file is empty.');
  if (data.length > maxBytes) throw new Error(`That file is too big. The limit is ${Math.round(maxBytes / 1_000_000)} MB.`);
  if (!SAMPLE_TYPES[ext](data)) throw new Error(`That does not look like a real .${ext} file.`);
  await deleteSample();
  await mkdir(sampleDir(), { recursive: true });
  await writeFile(join(sampleDir(), `sample.${ext}`), data);
  return sampleFile();
}
export const deleteSample = () => rm(sampleDir(), { recursive: true, force: true });
