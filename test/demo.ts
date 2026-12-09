// Starts the demo website on a free port, so tests never clash with `npm run demo` or with each other.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';

export const DEMO_PORT: number = await new Promise((done, fail) => {
  const probe = createServer().once('error', fail).listen(0, '127.0.0.1', () => {
    const port = (probe.address() as { port: number }).port;
    probe.close(() => done(port));
  });
});
export const BASE = `http://localhost:${DEMO_PORT}`;
export const demo = spawn(process.execPath, ['demo/site.mjs'], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, DEMO_PORT: String(DEMO_PORT) } });
await new Promise((done, fail) => { demo.stdout.once('data', done); demo.once('exit', fail); });
