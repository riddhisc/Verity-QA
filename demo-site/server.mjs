// Demo site with deliberately broken pages, to verify SiteTester.
// Zero dependencies. Run: npm run demo  ->  http://localhost:4000
import http from 'node:http';

const PORT = Number(process.env.PORT ?? 4000);
const HOST = '127.0.0.1';
const EXTREME = process.argv.includes('--extreme'); // adds a page that takes 70 s to respond

const page = (title, body, head = '') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<link rel="icon" href="data:,">
<style>body{font:16px/1.5 system-ui;max-width:640px;margin:2rem auto;padding:0 1rem}a{color:#2f6fed}</style>
${head}</head><body>
<p><a href="/">← Demo home</a></p>
<h1>${title}</h1>
${body}
</body></html>`;

const html = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers });
  res.end(body);
};

const INDEX = page('SiteTester demo site', `
<p>Every page here is linked on purpose. Expected results are listed in the SiteTester README.</p>
<h2>Healthy and slow</h2>
<ul>
  <li><a href="/healthy">Healthy page</a> (linked twice, tested once) · <a href="/healthy/">same page, trailing slash</a></li>
  <li><a href="/slow">Slow page</a> (3.5 s response)</li>
  <li><a href="/redirect">Redirect</a> to the healthy page</li>
</ul>
<h2>Broken pages</h2>
<ul>
  <li><a href="/console-error">Console error</a></li>
  <li><a href="/exception">Uncaught exception</a></li>
  <li><a href="/missing-asset">Missing script and image (404)</a></li>
  <li><a href="/network-fail">Request to a closed port</a></li>
  <li><a href="/server-error">HTTP 500</a></li>
  <li><a href="/does-not-exist">Broken link (404)</a></li>
</ul>
<h2>Single-page apps</h2>
<ul>
  <li><a href="/spa">History-API app</a> (links are rendered by JavaScript)</li>
  <li><a href="/hash-app/">Hash-route app</a> (#/one, #/two, #/broken)</li>
</ul>
<h2>Performance</h2>
<ul>
  <li><a href="/heavy">Heavy page</a> (1.2 MB image served in 3.5 s, plus a 2.5 s API call)</li>
  ${EXTREME ? '<li><a href="/critical">Extremely slow page</a> (70 s response)</li>' : ''}
</ul>
<h2>Max depth</h2>
<ul><li><a href="/depth/1">Chain of 6 pages</a> (4 and beyond are skipped at depth 3)</li></ul>
<h2>Links that must be skipped</h2>
<ul>
  <li><a href="https://example.com/">External site</a></li>
  <li><a href="/files/report.pdf">PDF by extension</a></li>
  <li><a href="/files/data.csv" download>CSV with download attribute</a></li>
  <li><a href="/export">Download without an extension (Content-Disposition)</a></li>
  <li><a href="mailto:hi@example.com">mailto</a> · <a href="tel:+10000000">tel</a> · <a href="javascript:void(0)">javascript:</a> · <a href="#top">#anchor</a></li>
</ul>`);

const SPA = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Demo SPA</title><link rel="icon" href="data:,">
<style>body{font:16px/1.5 system-ui;max-width:640px;margin:2rem auto;padding:0 1rem}nav a,nav button{margin-right:12px}</style></head>
<body>
<p><a href="/">← Demo home</a></p>
<nav id="nav"></nav><main id="view"></main>
<script>
  // Everything below is rendered client-side; the server returns this same shell for every /spa/* URL.
  const links = [['/spa', 'Home'], ['/spa/dashboard', 'Dashboard'], ['/spa/settings', 'Settings'], ['/spa/broken', 'Broken view']];
  const nav = document.getElementById('nav');
  const view = document.getElementById('view');
  nav.innerHTML = links.map(([href, label]) => '<a href="' + href + '">' + label + '</a>').join('') +
    '<button data-href="/spa/reports">Reports (button, no href)</button>';

  const routes = {
    '/spa': () => '<h1>SPA home</h1>',
    '/spa/dashboard': () => {
      fetch('/api/stats').then((r) => r.json()).then((d) => { view.insertAdjacentHTML('beforeend', '<p>Visits: ' + d.visits + '</p>'); });
      return '<h1>Dashboard</h1>';
    },
    '/spa/settings': () => {
      fetch('/api/settings').then((r) => { if (!r.ok) console.error('Settings API failed with status ' + r.status); });
      return '<h1>Settings</h1>';
    },
    '/spa/reports': () => '<h1>Reports</h1>',
    '/spa/broken': () => { setTimeout(() => { throw new Error('SPA view crashed while rendering'); }, 0); return '<h1>Broken view</h1>'; },
  };
  function render() {
    const path = location.pathname.replace(/\\/$/, '') || '/spa';
    view.innerHTML = routes[path] ? routes[path]() : '<h1>Unknown SPA route</h1>';
  }
  document.addEventListener('click', (e) => {
    const el = e.target.closest('a[href^="/spa"], button[data-href]');
    if (!el) return;
    e.preventDefault();
    history.pushState({}, '', el.getAttribute('href') || el.dataset.href);
    render();
  });
  addEventListener('popstate', render);
  render();
</script></body></html>`;

const HASH_APP = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Demo hash app</title><link rel="icon" href="data:,">
<style>body{font:16px/1.5 system-ui;max-width:640px;margin:2rem auto;padding:0 1rem}nav a{margin-right:12px}</style></head>
<body>
<p><a href="/">← Demo home</a></p>
<nav><a href="#/one">One</a><a href="#/two">Two (console error)</a><a href="#/broken">Broken (exception)</a></nav>
<main id="view"></main>
<script>
  const views = {
    '': () => '<h1>Hash app home</h1>',
    '/one': () => '<h1>View one</h1>',
    '/two': () => { console.error('Hash view two could not load its data'); return '<h1>View two</h1>'; },
    '/broken': () => { throw new Error('Hash view crashed while rendering'); },
  };
  function render() {
    const view = views[location.hash.slice(1)];
    document.getElementById('view').innerHTML = view ? view() : '<h1>Not found</h1>';
  }
  addEventListener('hashchange', render);
  render();
</script></body></html>`;

const routes = {
  '/': (req, res) => html(res, 200, INDEX),
  '/healthy': (req, res) => html(res, 200, page('Healthy page', '<p>Nothing wrong here.</p>')),
  '/slow': (req, res) => setTimeout(() => html(res, 200, page('Slow page', '<p>This response took 3.5 seconds.</p>')), 3500),
  '/redirect': (req, res) => { res.writeHead(302, { location: '/healthy' }); res.end(); },
  '/console-error': (req, res) => html(res, 200, page('Console error', '<p>Logs an error.</p>',
    '<script>console.error("Demo: widget failed to initialise");</script>')),
  '/exception': (req, res) => html(res, 200, page('Uncaught exception', '<p>Throws on load.</p>',
    '<script>undefinedFunction();</script>')),
  '/missing-asset': (req, res) => html(res, 200, page('Missing assets',
    '<p>References files that do not exist.</p><img src="/img/missing.png" alt="missing"><script src="/static/missing.js"></script>')),
  '/network-fail': (req, res) => html(res, 200, page('Network failure',
    '<p id="out">Requesting a closed port…</p>',
    '<script>addEventListener("DOMContentLoaded",()=>{fetch("http://127.0.0.1:9/ping").catch(()=>{document.getElementById("out").textContent="Request failed (handled by the page)."})})</script>')),
  '/server-error': (req, res) => html(res, 500, page('Server error', '<p>Internal Server Error (demo).</p>')),
  '/heavy': (req, res) => html(res, 200, page('Heavy page',
    '<p id="out">Loading data…</p><img src="/img/big.jpg" width="200" alt="big">',
    '<script>addEventListener("DOMContentLoaded",()=>{fetch("/api/slow").then(()=>{document.getElementById("out").textContent="Data loaded."})})</script>')),
  '/img/big.jpg': (req, res) => setTimeout(() => {
    res.writeHead(200, { 'content-type': 'image/jpeg' });
    res.end(Buffer.alloc(1_200_000));
  }, 3500),
  '/api/slow': (req, res) => setTimeout(() => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); }, 2500),
  '/critical': (req, res) => setTimeout(() => html(res, 200, page('Extremely slow page', '<p>This response took 70 seconds.</p>')), 70_000),
  '/spa': (req, res) => html(res, 200, SPA),
  '/hash-app': (req, res) => html(res, 200, HASH_APP),
  '/export': (req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="export.txt"' });
    res.end('exported data');
  },
  '/files/report.pdf': (req, res) => { res.writeHead(200, { 'content-type': 'application/pdf' }); res.end('%PDF-1.4 demo'); },
  '/files/data.csv': (req, res) => { res.writeHead(200, { 'content-type': 'text/csv' }); res.end('a,b\n1,2\n'); },
  '/favicon.ico': (req, res) => { res.writeHead(204); res.end(); },
  '/api/stats': (req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"visits":42}'); },
  '/api/settings': (req, res) => { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{"error":"boom"}'); },
};

http.createServer((req, res) => {
  const { pathname } = new URL(req.url ?? '/', 'http://localhost');
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;

  const depth = path.match(/^\/depth\/(\d+)$/);
  if (depth) {
    const n = Number(depth[1]);
    const next = n < 6 ? `<p><a href="/depth/${n + 1}">Go deeper (${n + 1})</a></p>` : '<p>End of the chain.</p>';
    return html(res, 200, page(`Depth ${n}`, next));
  }
  if (path.startsWith('/spa/')) return routes['/spa'](req, res); // history-API fallback
  if (routes[path]) return routes[path](req, res);
  html(res, 404, page('Not found', '<p>This page does not exist.</p>'));
}).listen(PORT, HOST, () => console.log(`Demo site at http://localhost:${PORT}`));
