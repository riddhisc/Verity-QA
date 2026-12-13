// A small site with deliberate faults, for checking Verity-QA.
import { createServer } from 'node:http';

const nav = ['/', '/about', '/missing', '/server-error', '/crash', '/console-error', '/broken-image', '/bad-api', '/app', '/controls']
  .map(p => `<a href="${p}">${p === '/' ? 'Home' : p.slice(1)}</a>`).join(' | ');
const html = (title, body = '') =>
  `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><title>${title}</title><body style="font:18px sans-serif;margin:32px"><nav>${nav}</nav><h1>${title}</h1>${body}`;

const controls = `
<button id="works" onclick="out.textContent='Done'">Show message</button>
<button id="throws" onclick="missingThing()">Throws error</button>
<button id="dead">Does nothing</button>
<button id="alert" onclick="alert('Hi')">Show alert</button>
<button id="modal" onclick="box.showModal()">Open modal</button><dialog id="box">A modal</dialog>
<button id="save" onclick="fetch('/api/save',{method:'POST'}).then(r=>out.textContent='Saved').catch(()=>{})">Save item</button>
<button id="btnDelete" onclick="fetch('/api/delete',{method:'DELETE'})">Trash</button>
<button class="icon-trash" id="iconOnly" onclick="fetch('/api/icondelete',{method:'DELETE'})"><svg width="12" height="12"><use href="#bin"/></svg></button>
<button id="clueTest" data-testid="remove-item" onclick="fetch('/api/clue1',{method:'POST'})"><svg width="8" height="8"></svg></button>
<button id="clueAction" data-action="delete-all" onclick="fetch('/api/clue2',{method:'POST'})"></button>
<button id="clueCy" data-cy="purge-delete" onclick="fetch('/api/clue3',{method:'POST'})"></button>
<button id="clueTitle" onclick="fetch('/api/clue4',{method:'POST'})"><span title="Delete this"></span></button>
<button id="clueUse" onclick="fetch('/api/clue5',{method:'POST'})"><svg width="8" height="8"><use href="#icon-trash"></use></svg></button>
<button class="skip-me" onclick="fetch('/api/ignored',{method:'POST'})">Ignored</button>
<button disabled>Off</button>
<button id="route" onclick="history.pushState({},'','/routed');out.textContent='moved'">Go by script</button>
<button id="add" onclick="count.textContent=+count.textContent+1">Add</button> Cart: <span id="count">0</span>
<p><label><input type="checkbox" id="agree"> Agree</label>
<select id="size"><option>S</option><option>M</option></select></p>
<p id="out"></p>
<form id="signup" method="post" action="/api/signup" novalidate><input name="email" type="email" aria-label="Email"><button>Sign up</button></form>
<form id="contact" method="post" action="/api/send-message"><input name="message" aria-label="Message"><button>Send</button></form>`;

// Every write request received, so tests can prove what was or was not sent.
const writes = [];

const pages = {
  '/controls': html('Controls', controls),
  // Sends data while being left, which dry run must also stop.
  '/leaving': '<!doctype html><link rel="icon" href="data:,"><button onclick="location.href=\'/about\'">Leave</button><script>addEventListener("pagehide",()=>{navigator.sendBeacon("/api/beacon");fetch("/api/last",{method:"POST",keepalive:true}).catch(()=>{})})</script>',
  '/routed': html('Reached by a button'),
  '/': html('Demo home', '<p><a href="https://example.com">External</a> | <a href="/file.pdf">Brochure</a> | <a href="/logout">Log out</a> | <a href="/about#team">Team</a></p>'),
  '/about': html('About (works)'),
  '/crash': html('Script crash', '<script>undefinedFunction()</script>'),
  '/console-error': html('Console error', '<script>console.error("Something went wrong")</script>'),
  '/broken-image': html('Broken image', '<img src="/no-such-image.png" alt="missing">'),
  '/bad-api': html('Failing API call', '<script>fetch("/api/fail")</script>'),
  '/app': html('Client-side app', '<a href="#/settings">Settings</a> <p id="view"></p><script>const show=()=>view.textContent=location.hash||"start";onhashchange=show;show()</script>'),
};

// Pages for checking the console report. They are linked from /console, not from the main menu.
const consolePage = (title, script, body = '') => html(title, `${body}<script>${script}</script>`);
const consolePages = {
  '/console': html('Console problems', ['error', 'warn', 'exception', 'rejection', 'click', 'csp', 'flood', 'many', 'noisy', 'secret', 'html', 'late', 'worker']
    .map(n => `<p><a href="/console/${n}">${n}</a></p>`).join('')),
  '/console/error': consolePage('Console error on load', 'console.error("Load problem: price list is empty")'),
  '/console/warn': consolePage('Console warning', 'console.warn("Careful: this feature is old")'),
  '/console/exception': consolePage('Uncaught exception', 'function inner(){ throw new TypeError("Cannot read price of undefined") }\nfunction outer(){ inner() }\nouter()'),
  '/console/rejection': consolePage('Unhandled rejection', 'Promise.reject(new Error("Rejected on purpose"))'),
  '/console/click': consolePage('Error only on click', '', '<button id="boom" onclick="(function checkout(){ throw new Error(\'Checkout exploded\') })()">Run check</button>'),
  '/console/csp': '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><meta http-equiv="Content-Security-Policy" content="script-src \'none\'"><title>Content security policy</title><body><h1>Content security policy</h1><script>console.log("this never runs")</script>',
  '/console/flood': consolePage('Same error 60 times', 'for (let i = 0; i < 60; i++) console.error("Repeated problem: retry failed")'),
  '/console/many': consolePage('Many different errors', 'for (let i = 0; i < 130; i++) console.error("Distinct problem number " + i)'),
  '/console/noisy': consolePage('Noisy third party', 'console.error("thirdparty-widget: could not reach tracker.example")'),
  '/console/secret': consolePage('Error with secrets', 'console.error("Request failed: Bearer abc.def.ghi at /api/me?token=SECRET123")'),
  '/console/html': consolePage('Error with markup', 'console.error("<img src=x onerror=alert(1)>")'),
  '/console/late': consolePage('Late error', 'addEventListener("load", () => setTimeout(() => console.error("Late problem after load"), 1100))'),
  '/console/worker': consolePage('Worker error', 'new Worker(URL.createObjectURL(new Blob(["console.error(\'Worker problem\')"], { type: "text/javascript" })))'),
};
Object.assign(pages, consolePages);

// Styled checkboxes and file pickers, linked from /upload only.
Object.assign(pages, {
  '/upload': html('Upload and styled checkboxes', `<style>.box{position:absolute;opacity:0;width:1px;height:1px}.pill{position:relative;display:inline-block;padding:6px 12px;border:1px solid #888;cursor:pointer}.pill::after{content:"";position:absolute;inset:0}</style>
<label class="pill"><input class="box" type="checkbox" id="milk"> Milk</label>
<label class="pill"><input class="box" type="checkbox" id="nuts"> Nuts</label>
<p><button id="pick" type="button" onclick="document.getElementById('hidden').click()">Upload a photo</button><input id="hidden" type="file" hidden></p>
<p>Plain upload: <input id="plain" type="file"></p>
<p id="out">No file yet</p>
<script>for(const id of ['hidden','plain'])document.getElementById(id).addEventListener('change',e=>{out.textContent='Got '+e.target.files[0].name})</script>`),
});

createServer((req, res) => {
  // Slow pages for checking the speed analysis.
  if (req.url === '/slow') return void setTimeout(() => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(html('Slow page')); }, 3500);
  if (req.url === '/to-slow') { res.writeHead(200, { 'content-type': 'text/html' }); return void res.end('<!doctype html><link rel="icon" href="data:,"><a href="/slow">Slow</a><div data-href="/about">Route</div>'); }
  const path = new URL(req.url, 'http://localhost').pathname;
  const reply = (code, body) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8' }); res.end(body); };
  if (path === '/__writes') return reply(200, JSON.stringify(writes));
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    writes.push(`${req.method} ${path}`);
    let data = '';
    req.on('data', d => data += d);
    req.on('end', () => {
      const email = new URLSearchParams(data).get('email');
      reply(path === '/api/signup' && !email?.includes('@') ? 422 : 200, html('Received'));
    });
    return;
  }
  if (pages[path]) return reply(200, pages[path]);
  if (path === '/server-error' || path === '/api/fail') return reply(500, html('500 server error'));
  reply(404, html('404 not found'));
}).listen(Number(process.env.DEMO_PORT ?? 4100), '127.0.0.1', () => console.log('Demo site ready'));
