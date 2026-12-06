// Adds a Sign out button when the app is password protected.
fetch('/api/session').then(r => r.json()).then(s => {
  if (!s.passwordProtected) return;
  const bar = document.querySelector('.topbar-actions') ?? document.querySelector('.topbar');
  if (s.user && s.user !== 'owner') {
    const who = document.createElement('span');
    who.className = 'hint';
    who.textContent = s.user;
    bar.append(who);
  }
  if (s.role === 'guest') {
    const l = s.limits;
    document.querySelectorAll('a[href="/scripts"], a[href="/github"]').forEach(a => a.remove());
    document.querySelectorAll('input[name=mode][value=full]').forEach(i => { i.disabled = true; i.closest('label')?.setAttribute('title', 'Not available for guest accounts'); });
    const note = document.createElement('p');
    note.className = 'hint';
    note.style.cssText = 'text-align:center;padding:8px 16px;background:#fdf1d8;border-bottom:1px solid var(--line)';
    note.textContent = `Guest account: safe mode only, up to ${l.maxPages} pages per test, ${l.dailyRuns} tests a day. Only test websites you own or have permission to test.`;
    document.body.prepend(note);
  }
  const out = document.createElement('button');
  out.textContent = 'Sign out';
  out.onclick = async () => { await fetch('/api/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); location.href = '/login'; };
  bar.append(out);
}).catch(() => {});
