const $ = id => document.getElementById(id);
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  .then(async r => ({ ok: r.ok, data: await r.json().catch(() => ({})) }));

// Links from emails arrive here with a code in the address.
const hash = new URLSearchParams(location.hash.slice(1));
if (hash.get('type') === 'recovery' && hash.get('access_token')) location.replace('/reset' + location.hash);
const notice = text => { $('notice').textContent = text; $('notice').hidden = !text; };
if (new URLSearchParams(location.search).get('confirmed') || hash.get('type') === 'signup') {
  const token = hash.get('type') === 'signup' ? hash.get('access_token') : '';
  history.replaceState(null, '', '/login');
  notice('Email confirmed. You can sign in now.');
  if (token) {
    // The confirmation link already proved who this is, so sign in without asking again.
    notice('Email confirmed. Signing you in…');
    post('/api/auth/session', { token }).then(({ ok, data }) => {
      if (ok) location.href = '/';
      else { notice('Email confirmed. You can sign in now.'); if (data.error && !/expired|incomplete/.test(data.error)) $('emessage').textContent = data.error; }
    }).catch(() => notice('Email confirmed. You can sign in now.'));
  }
}
if (hash.get('error_description')) { $('emessage').textContent = hash.get('error_description').replace(/\+/g, ' '); history.replaceState(null, '', '/login'); }

let mode = 'signin';
const copy = {
  signin: ['Sign in', 'Sign in', 'New here?', 'Create an account'],
  signup: ['Create your account', 'Create account', 'Already have an account?', 'Sign in'],
  forgot: ['Reset your password', 'Send reset link', 'Remembered it?', 'Sign in'],
};
function setMode(next) {
  mode = next;
  $('nameRow').hidden = next !== 'signup';
  $('firstName').required = next === 'signup';
  const [title, button, text, other] = copy[next];
  $('title').textContent = title;
  $('submit').textContent = button;
  $('switchText').textContent = text;
  $('switch').textContent = other;
  $('passwordRow').hidden = $('showRow').hidden = next === 'forgot';
  $('epassword').required = next !== 'forgot';
  $('epassword').autocomplete = next === 'signup' ? 'new-password' : 'current-password';
  $('forgot').hidden = next !== 'signin';
  $('emessage').textContent = '';
  if (next !== 'signin') notice('');
}
$('switch').onclick = () => setMode(mode === 'signin' ? 'signup' : 'signin');
$('forgot').onclick = () => setMode('forgot');
$('eshow').onchange = e => { $('epassword').type = e.target.checked ? 'text' : 'password'; };

$('emailForm').onsubmit = async e => {
  e.preventDefault();
  $('emessage').textContent = '';
  const submit = $('submit');
  submit.disabled = true;
  try {
    const path = { signin: 'login', signup: 'signup', forgot: 'forgot' }[mode];
    const { ok, data } = await post('/api/auth/' + path, { email: $('email').value, password: $('epassword').value, firstName: $('firstName').value, lastName: $('lastName').value });
    if (ok && mode === 'signin') { location.href = '/'; return; }
    if (ok) { setMode('signin'); notice(data.message); $('epassword').value = ''; }
    else $('emessage').textContent = data.error ?? 'Could not complete that. Please try again.';
  } catch { $('emessage').textContent = 'Could not reach the server. Check your connection and try again.'; }
  submit.disabled = false;
};

$('show').onchange = e => { $('password').type = e.target.checked ? 'text' : 'password'; };
$('form').onsubmit = async e => {
  e.preventDefault();
  $('message').textContent = '';
  const submit = $('form').querySelector('button.primary');
  submit.disabled = true;
  try {
    const { ok, data } = await post('/api/login', { password: $('password').value });
    if (ok) { location.href = '/'; return; }
    $('message').textContent = data.error ?? 'Could not sign in';
    $('password').select();
  } catch { $('message').textContent = 'Could not reach the server. Check your connection and try again.'; }
  submit.disabled = false;
};

fetch('/auth/options').then(r => r.json()).then(o => {
  const social = o.github || o.google;
  $('github').hidden = !o.github;
  $('google').hidden = !o.google;
  $('emailForm').hidden = $('links').hidden = !o.email;
  $('divider').hidden = !(social && o.email);
  $('owner').hidden = !o.password || ((social || o.email) && !new URLSearchParams(location.search).has('admin'));
  $('owner').open = o.password && !social && !o.email;
  $('terms').hidden = !o.open;
  $('intro').textContent = o.open ? 'Each person sees only their own tests.'
    : o.email || social ? 'Only people the owner has added can get in.' : 'Enter the owner password.';
  if (!o.open) { $('switch').parentElement.hidden = true; }
});
