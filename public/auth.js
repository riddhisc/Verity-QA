// Adds a Sign out button when the app is password protected.
fetch('/api/session').then(r => r.json()).then(s => {
  if (!s.passwordProtected) return;
  const bar = document.querySelector('.topbar-actions') ?? document.querySelector('.topbar');
  if (s.user && s.user !== 'password') {
    const who = document.createElement('span');
    who.className = 'hint';
    who.textContent = s.user;
    bar.append(who);
  }
  const out = document.createElement('button');
  out.textContent = 'Sign out';
  out.onclick = async () => { await fetch('/api/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); location.href = '/login'; };
  bar.append(out);
}).catch(() => {});
