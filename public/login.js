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
