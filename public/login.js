fetch('/auth/options').then(r => r.json()).then(o => {
  const social = o.github || o.google;
  document.getElementById('github').hidden = !o.github;
  document.getElementById('google').hidden = !o.google;
  document.getElementById('form').hidden = !o.password;
  document.getElementById('or').hidden = !(social && o.password);
  document.getElementById('terms').hidden = !o.open;
  document.getElementById('intro').textContent = !social ? 'Enter the access password the owner gave you.'
    : o.open ? 'Sign in with your Google or GitHub account. Each person sees only their own tests.'
    : 'Sign in with your account. Only people the owner has added can get in.';
  if (o.password && !social) document.getElementById('password').focus();
});
const form = document.getElementById('form');
const message = document.getElementById('message');
const password = document.getElementById('password');
document.getElementById('show').onchange = e => { password.type = e.target.checked ? 'text' : 'password'; };
form.onsubmit = async e => {
  e.preventDefault();
  message.textContent = '';
  const submit = form.querySelector('button.primary');
  submit.disabled = true;
  try {
    const res = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: password.value }) });
    if (res.ok) { location.href = '/'; return; }
    message.textContent = (await res.json()).error ?? 'Could not sign in';
    password.select();
  } catch { message.textContent = 'Could not reach the server. Check your connection and try again.'; }
  submit.disabled = false;
};
