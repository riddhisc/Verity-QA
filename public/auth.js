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
    // Scripts and workflows run with the owner's tools, so guests see them but cannot open them.
    document.querySelectorAll('a[href="/scripts"], a[href="/github"]').forEach(a => {
      const tab = document.createElement('span');
      tab.className = 'locked';
      tab.title = 'Only the owner of this Verity-QA site can use this';
      tab.textContent = a.textContent + ' ';
      const tag = document.createElement('small');
      tag.textContent = 'Owner only';
      tab.append(tag);
      a.replaceWith(tab);
    });
    document.querySelectorAll('input[name=mode][value=full]').forEach(i => { i.disabled = true; i.closest('label')?.setAttribute('title', 'Not available for guest accounts'); });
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
