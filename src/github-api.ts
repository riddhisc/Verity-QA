// Runs one GitHub workflow scan and streams it to the dashboard.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { GithubScan, getToken, parseGithubTarget } from './github.ts';

/** Each signed-in person gets their own copy of this state. */
export function createGithub() {
const clients = new Set<ServerResponse>();
let scan: GithubScan | null = null;

const send = (res: ServerResponse, type: string, data: unknown) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
const broadcast = (type: string, data: unknown) => { for (const res of clients) send(res, type, data); };
const snapshot = () => ({
  run: scan?.run ?? { status: 'idle', skippedForks: 0, skippedArchived: 0, authenticated: !!getToken() },
  repos: scan ? [...scan.repos.values()] : [],
});

function githubEvents(req: IncomingMessage, res: ServerResponse) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  send(res, 'snapshot', snapshot());
  clients.add(res);
  req.on('close', () => clients.delete(res));
}

function githubAction(action: string, input: any) {
  if (action === 'stop') { scan?.stop(); return {}; }
  if (action !== 'start') throw new Error('Not found');
  if (scan && ['running', 'stopping'].includes(scan.run.status)) throw new Error('A scan is already running. Stop it first.');
  const target = parseGithubTarget(String(input.input ?? ''));
  if ('error' in target) throw new Error(target.error);
  const max = Math.floor(Number(input.maxRepos));
  const next: GithubScan = new GithubScan(target,
    { maxRepos: Number.isFinite(max) ? Math.min(200, Math.max(1, max)) : 30, includeForks: input.includeForks === true, publicOnly: input.publicOnly === true },
    {
      onRepo: repo => { if (scan === next) broadcast('repo', repo); },
      onRun: run => { if (scan === next) broadcast('run', run); },
    });
  scan = next;
  broadcast('snapshot', snapshot());
  void next.start();
  return {};
}

return { githubEvents, githubAction };
}
