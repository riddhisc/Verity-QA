import type { WebSocket } from 'ws';
import type { PageRecord, RunInfo, ServerMessage, Settings } from '../shared/types';
import { Crawl } from './crawler';
import { parseStartUrl } from './url';

const IDLE_RUN: RunInfo = {
  status: 'idle',
  skipped: { duplicate: 0, external: 0, download: 0, depth: 0, limit: 0 },
};

const clampInt = (value: unknown, min: number, max: number, fallback: number) => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Owns the current crawl and fans its events out to every connected browser tab. */
export class RunManager {
  private crawl?: Crawl;
  private readonly clients = new Set<WebSocket>();

  addClient(ws: WebSocket): void {
    this.clients.add(ws);
    ws.on('close', () => this.clients.delete(ws));
    this.send(ws, this.snapshot());
  }

  start(url: string, maxPages: number, maxDepth: number): string | null {
    if (this.crawl && ['running', 'stopping'].includes(this.crawl.run.status)) {
      return 'A test is already running. Stop it first.';
    }
    const parsed = parseStartUrl(url);
    if ('error' in parsed) return parsed.error;

    const settings: Settings = {
      maxPages: clampInt(maxPages, 1, 1000, 50),
      maxDepth: clampInt(maxDepth, 0, 20, 3),
    };
    const crawl = new Crawl(parsed.url, settings, {
      onPage: (page: PageRecord) => this.crawl === crawl && this.broadcast({ type: 'page', page: { ...page } }),
      onRemoved: (id) => this.crawl === crawl && this.broadcast({ type: 'pageRemoved', id }),
      onRun: (run) => this.crawl === crawl && this.broadcast({ type: 'run', run }),
    });
    this.crawl = crawl;
    this.broadcast(this.snapshot());
    void crawl.start();
    return null;
  }

  async stop(): Promise<void> {
    await this.crawl?.stop();
  }

  private snapshot(): ServerMessage {
    if (!this.crawl) return { type: 'snapshot', run: IDLE_RUN, pages: [] };
    return { type: 'snapshot', run: { ...this.crawl.run }, pages: [...this.crawl.pages.values()].map((p) => ({ ...p })) };
  }

  sendError(ws: WebSocket, message: string): void {
    this.send(ws, { type: 'error', message });
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }

  private broadcast(msg: ServerMessage): void {
    const data = JSON.stringify(msg);
    for (const ws of this.clients) if (ws.readyState === ws.OPEN) ws.send(data);
  }
}
