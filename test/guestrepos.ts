// Guests may scan public repositories only. Owners are not limited. Uses a fake GitHub on this computer.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

const repo = (name: string, priv: boolean) => ({ name, full_name: `acme/${name}`, html_url: `https://github.com/acme/${name}`, default_branch: 'main', fork: false, archived: false, private: priv });
const fake = createServer((req, res) => {
  const p = new URL(req.url!, 'http://x').pathname;
  res.setHeader('content-type', 'application/json');
  if (p === '/repos/acme/secret') res.end(JSON.stringify(repo('secret', true)));
  else if (p === '/repos/acme/open') res.end(JSON.stringify(repo('open', false)));
  else if (p === '/users/acme/repos') res.end(JSON.stringify([repo('open', false), repo('secret', true)]));
  else if (p.includes('/actions/runs')) res.end(JSON.stringify({ workflow_runs: [] }));
  else res.writeHead(404).end('{}');
});
await new Promise<void>(done => fake.listen(4571, '127.0.0.1', done));
process.env.SITETESTER_GITHUB_API_BASE = 'http://127.0.0.1:4571';
const { GithubScan, GUEST_PUBLIC_ONLY } = await import('../src/github.ts');

async function scan(target: { owner: string; repo?: string }, publicOnly: boolean) {
  const s = new GithubScan(target, { maxRepos: 10, includeForks: false, publicOnly }, { onRepo() {}, onRun() {} }, 'token');
  await s.start();
  return s;
}
try {
  assert.equal(GUEST_PUBLIC_ONLY, 'Guest accounts can scan public repositories only.');
  const guestPrivate = await scan({ owner: 'acme', repo: 'secret' }, true);
  assert.equal(guestPrivate.run.status, 'error');
  assert.match(String((guestPrivate.run as any).error), /public repositories only/);
  assert.equal(guestPrivate.repos.size, 0);
  assert.equal((await scan({ owner: 'acme', repo: 'open' }, true)).repos.size, 1, 'public repo is fine for a guest');
  const guestAll = await scan({ owner: 'acme' }, true);
  assert.deepEqual([...guestAll.repos.keys()], ['acme/open'], 'private repos are left out of a guest list');
  assert.equal((await scan({ owner: 'acme', repo: 'secret' }, false)).repos.size, 1, 'owners are not limited');
  assert.equal((await scan({ owner: 'acme' }, false)).repos.size, 2);
  console.log('Guest repository checks passed');
} finally { fake.close(); }
