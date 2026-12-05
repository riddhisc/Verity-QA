import type { WebSocket } from 'ws';
import type { GithubRunInfo, ServerMessage } from '../shared/types';
import { getToken, GithubScan, parseGithubTarget } from './github';

const clampInt = (value: unknown, min: number, max: number, fallback: number) => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Owns the current GitHub scan and fans its events out to every connected browser tab. */
export class GithubManager {
  private scan?: GithubScan;
  private readonly clients = new Set<WebSocket>();

  addClient(ws: WebSocket): void {
    this.clients.add(ws);
    ws.on('close', () => this.clients.delete(ws));
    this.send(ws, this.snapshot());
  }

  start(input: string, maxRepos: number, includeForks: boolean): string | null {
    if (this.scan && ['running', 'stopping'].includes(this.scan.run.status)) return 'A scan is already running. Stop it first.';
    const target = parseGithubTarget(input);
    if ('error' in target) return target.error;

    const scan = new GithubScan(target, { maxRepos: clampInt(maxRepos, 1, 200, 30), includeForks: !!includeForks }, {
      onRepo: (repo) => this.scan === scan && this.broadcast({ type: 'ghRepo', repo: { ...repo } }),
      onRun: (run) => this.scan === scan && this.broadcast({ type: 'ghRun', run }),
    });
    this.scan = scan;
    this.broadcast(this.snapshot());
    void scan.start();
    return null;
  }

  stop(): void {
    this.scan?.stop();
  }

  sendError(ws: WebSocket, message: string): void {
    this.send(ws, { type: 'ghError', message });
  }

  private snapshot(): ServerMessage {
    if (!this.scan) {
      const run: GithubRunInfo = { status: 'idle', skippedForks: 0, skippedArchived: 0, authenticated: !!getToken() };
      return { type: 'ghSnapshot', run, repos: [] };
    }
    return { type: 'ghSnapshot', run: { ...this.scan.run }, repos: [...this.scan.repos.values()].map((r) => ({ ...r })) };
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }

  private broadcast(msg: ServerMessage): void {
    const data = JSON.stringify(msg);
    for (const ws of this.clients) if (ws.readyState === ws.OPEN) ws.send(data);
  }
}
