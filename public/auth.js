// Adds a Sign out button when the app is password protected.
fetch('/api/session').then(r => r.json()).then(s => {
  if (!s.passwordProtected) return;
  const bar = document.querySelector('.topbar-actions') ?? document.querySelector('.topbar');
  if (s.user && s.user !== 'owner') {
    const who = document.createElement('span');
    who.className = 'greeting';
    who.title = s.user;
    who.textContent = `Hi, ${s.name || 'there'}!`;
    bar.append(who);
  }
  if (s.role === 'guest') {
    const l = s.limits;
    // Scripts run a browser with the owner's tools, so guests see the tab but cannot open it.
    document.querySelectorAll('a[href="/scripts"]').forEach(a => {
      const tab = document.createElement('span');
      tab.className = 'locked';
      tab.title = 'Only the admin of this Verity-QA site can use this';
      tab.textContent = a.textContent + ' ';
      const tag = document.createElement('small');
      tag.textContent = 'Admin';
      tab.append(tag);
      a.replaceWith(tab);
    });
    document.querySelectorAll('input[name=mode][value=full]').forEach(i => { i.disabled = true; i.closest('label')?.setAttribute('title', 'Not available for guest accounts'); });
    // Show the real limits in the form so a guest cannot pick more than the server allows.
    const caps = { maxPages: l.maxPages, maxDepth: l.maxDepth, maxElements: l.maxElements };
    const clamp = input => {
      const cap = caps[input.id];
      if (input.value !== '' && Number(input.value) > cap) input.value = cap;
    };
    for (const id of Object.keys(caps)) {
      const input = document.getElementById(id);
      if (!input) continue;
      input.max = caps[id];
      input.addEventListener('input', () => clamp(input));
      input.addEventListener('change', () => clamp(input));
      const label = input.closest('label');
      if (label) label.title = `Guest accounts can use up to ${caps[id]}`;
    }
    const refresh = () => document.querySelectorAll('#maxPages, #maxDepth, #maxElements').forEach(clamp);
    refresh();
    document.getElementById('project')?.addEventListener('change', () => setTimeout(refresh, 0));
    // Picking a screen when the limit is reached swaps out the one chosen first, so a click always does something.
    const screens = [...document.querySelectorAll('input.viewport')];
    const order = screens.filter(b => b.checked);
    screens.forEach(box => box.addEventListener('change', () => {
      const at = order.indexOf(box);
      if (at >= 0) order.splice(at, 1);
      if (box.checked) order.push(box);
      while (order.length > l.maxViewports) order.shift().checked = false;
    }));
    const choices = document.querySelector('.panel .choices');
    if (choices) {
      const note = document.createElement('p');
      note.className = 'hint guest-hint';
      note.textContent = `Guest accounts use Safe mode and up to ${l.maxViewports} screens. Full mode is for admin accounts.`;
      choices.after(note);
    }
    const hint = document.querySelector('.trio')?.parentElement?.querySelector('.hint');
    if (hint) hint.textContent = `Your guest account allows up to ${l.maxPages} pages, ${l.maxDepth} links deep, ${l.maxElements} controls per page and ${l.maxViewports} screen sizes per test.`;

    let hidden = false;
    try { hidden = localStorage.getItem('vqa-guest-note') === 'closed'; } catch {}
    if (!hidden) {
      const note = document.createElement('div');
      note.className = 'guest-note';
      const text = document.createElement('span');
      text.textContent = `Guest account: safe mode only, up to ${l.maxPages} pages per test, ${l.dailyRuns} tests a day. Only test websites you own or have permission to test.`;
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'link';
      close.textContent = 'Dismiss';
      close.setAttribute('aria-label', 'Dismiss guest account notice');
      close.onclick = () => { note.remove(); try { localStorage.setItem('vqa-guest-note', 'closed'); } catch {} };
      note.append(text, close);
      document.body.prepend(note);
    }
  }
  const out = document.createElement('button');
  out.textContent = 'Sign out';
  out.onclick = async () => { await fetch('/api/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); location.href = '/login'; };
  bar.append(out);
}).catch(() => {});

// Guests get a smaller GitHub scan.
if (document.getElementById('maxRepos')) fetch('/api/session').then(r => r.json()).then(s => {
  if (s.role !== 'guest') return;
  const input = document.getElementById('maxRepos');
  const cap = s.limits.githubMaxRepos;
  input.max = cap;
  input.value = Math.min(Number(input.value) || cap, cap);
  input.addEventListener('input', () => { if (Number(input.value) > cap) input.value = cap; });
  const forks = document.getElementById('forks');
  if (forks) { forks.checked = false; forks.disabled = true; forks.closest('label')?.setAttribute('title', 'Not available for guest accounts'); }
  const note = document.createElement('p');
  note.className = 'hint';
  note.textContent = `Guest accounts can scan up to ${cap} public repositories at a time, ${s.limits.githubDailyScans} scans a day.`;
  input.closest('label')?.parentElement?.append(note);
}).catch(() => {});

// Footer on every page of the app.
if (!document.querySelector('.site-footer')) {
  const foot = document.createElement('footer');
  foot.className = 'site-footer';
  const link = (text, href) => { const a = document.createElement('a'); a.textContent = text; a.href = href; a.target = '_blank'; a.rel = 'noopener'; return a; };
  const about = document.createElement('p');
  about.textContent = 'Verity-QA is an open-source website testing tool built by Riddhi Chavan.';
  const tech = document.createElement('p');
  tech.className = 'tech';
  tech.textContent = 'Built with Node.js, TypeScript and Playwright';
  const links = document.createElement('nav');
  links.setAttribute('aria-label', 'Project links');
  links.append(link('Source on GitHub', 'https://github.com/riddhisc/Verity-QA'), link('Documentation', 'https://github.com/riddhisc/Verity-QA/blob/main/docs/DOCUMENTATION.md'), link('Design guide', 'https://github.com/riddhisc/Verity-QA/blob/main/docs/DESIGN.md'));
  const left = document.createElement('div');
  left.append(about, tech);
  foot.append(left, links);
  document.body.append(foot);
}
