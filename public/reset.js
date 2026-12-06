const $ = id => document.getElementById(id);
const token = new URLSearchParams(location.hash.slice(1)).get('access_token') ?? '';
history.replaceState(null, '', '/reset'); // keep the code out of the address bar
if (!token) {
  $('form').hidden = true;
  $('message').hidden = false;
  $('done').hidden = false;
  $('done').style.cssText = 'background:var(--bad-soft);color:var(--bad)';
  $('done').textContent = 'This reset link is incomplete or has expired. Go back and choose "Forgot password" to get a new one.';
}
$('show').onchange = e => { $('password').type = $('again').type = e.target.checked ? 'text' : 'password'; };
$('form').onsubmit = async e => {
  e.preventDefault();
  $('message').textContent = '';
  if ($('password').value !== $('again').value) { $('message').textContent = 'The two passwords are different.'; return; }
  const submit = $('form').querySelector('button.primary');
  submit.disabled = true;
  try {
    const r = await fetch('/api/auth/reset', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, password: $('password').value }) });
    const data = await r.json().catch(() => ({}));
    if (r.ok) { $('form').hidden = true; $('done').hidden = false; $('done').textContent = data.message; return; }
    $('message').textContent = data.error ?? 'Could not change the password.';
  } catch { $('message').textContent = 'Could not reach the server. Check your connection and try again.'; }
  submit.disabled = false;
};
