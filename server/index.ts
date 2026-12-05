import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import type { ClientMessage } from '../shared/types';
import { GithubManager } from './githubManager';
import { RunManager } from './runManager';

const PORT = Number(process.env.PORT ?? 3001);
const HOST = '127.0.0.1'; // localhost only: never bind to 0.0.0.0
const DEV = process.argv.includes('--dev'); // `npm run dev` serves the UI from Vite on :5173

// SiteTester drives a real browser against arbitrary URLs, so only this machine's own pages may talk to it.
// Checking Host and Origin also blocks other websites in your browser (CSRF / DNS rebinding).
const allowedHosts = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`, `[::1]:${PORT}`]);
const allowedOrigins = new Set(
  (DEV ? [PORT, 5173] : [PORT]).flatMap((p) => [`http://localhost:${p}`, `http://127.0.0.1:${p}`]),
);

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  if (!allowedHosts.has(req.headers.host ?? '')) return res.status(403).send('Forbidden host');
  next();
});

const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist/client');
if (!DEV) {
  if (fs.existsSync(clientDir)) {
    app.use(express.static(clientDir));
    app.get('*', (_req, res) => res.sendFile(path.join(clientDir, 'index.html')));
  } else {
    app.get('*', (_req, res) => res.status(503).send('UI not built yet. Run: npm run build'));
  }
}

const server = http.createServer(app);
const manager = new RunManager();
const github = new GithubManager();

const wss = new WebSocketServer({
  server,
  path: '/ws',
  verifyClient: ({ origin, req }) =>
    allowedHosts.has(req.headers.host ?? '') && (!origin || allowedOrigins.has(origin)),
});

wss.on('connection', (ws) => {
  manager.addClient(ws);
  github.addClient(ws);
  ws.on('message', (raw) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return manager.sendError(ws, 'Malformed message.');
    }
    if (msg.type === 'start') {
      const error = manager.start(String(msg.url ?? ''), Number(msg.maxPages), Number(msg.maxDepth));
      if (error) manager.sendError(ws, error);
    } else if (msg.type === 'stop') {
      void manager.stop();
    } else if (msg.type === 'ghStart') {
      const error = github.start(String(msg.input ?? ''), Number(msg.maxRepos), Boolean(msg.includeForks));
      if (error) github.sendError(ws, error);
    } else if (msg.type === 'ghStop') {
      github.stop();
    }
  });
});

server.listen(PORT, HOST, () => {
  console.log(`SiteTester running at http://localhost:${PORT}${DEV ? '  (dev: open http://127.0.0.1:5173)' : ''}`);
});

const shutdown = () => {
  github.stop();
  void manager.stop().finally(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
