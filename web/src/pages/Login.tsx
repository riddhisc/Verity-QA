import { useEffect, useState, type FormEvent } from 'react';
import { AuthShell } from '../components/AuthShell';
import { post, getJson, type Json } from '../lib';

type Mode = 'signin' | 'signup' | 'forgot';
const COPY: Record<Mode, [string, string, string, string]> = {
  signin: ['Sign in', 'Sign in', 'New here?', 'Create an account'],
  signup: ['Create your account', 'Create account', 'Already have an account?', 'Sign in'],
  forgot: ['Reset your password', 'Send reset link', 'Remembered it?', 'Sign in'],
};

export default function Login() {
  const [options, setOptions] = useState<Json | null>(null);
  const [mode, setMode] = useState<Mode>('signin');
  const [notice, setNotice] = useState('');
  const [emessage, setEmessage] = useState('');
  const [message, setMessage] = useState('');
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [email, setEmail] = useState('');
  const [epassword, setEpassword] = useState('');
  const [eshow, setEshow] = useState(false);
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [sending, setSending] = useState(false);

  // Links from emails arrive here with a code in the address.
  useEffect(() => {
    const hash = new URLSearchParams(location.hash.slice(1));
    if (hash.get('type') === 'recovery' && hash.get('access_token')) { location.replace('/reset' + location.hash); return; }
    if (new URLSearchParams(location.search).get('confirmed') || hash.get('type') === 'signup') {
      const token = hash.get('type') === 'signup' ? hash.get('access_token') : '';
      history.replaceState(null, '', '/login');
      setNotice('Email confirmed. You can sign in now.');
      if (token) {
        // The confirmation link already proved who this is, so sign in without asking again.
        setNotice('Email confirmed. Signing you in…');
        post('/api/auth/session', { token }).then(({ ok, data }) => {
          if (ok) { location.href = '/'; return; }
          setNotice('Email confirmed. You can sign in now.');
          if (data.error && !/expired|incomplete/.test(data.error)) setEmessage(data.error);
        });
      }
    }
    if (hash.get('error_description')) { setEmessage(hash.get('error_description')!.replace(/\+/g, ' ')); history.replaceState(null, '', '/login'); }
    getJson('/auth/options').then(setOptions).catch(() => setOptions({}));
  }, []);

  function change(next: Mode) {
    setMode(next);
    setEmessage('');
    if (next !== 'signin') setNotice('');
  }

  async function emailSubmit(e: FormEvent) {
    e.preventDefault();
    setEmessage('');
    setSending(true);
    const path = { signin: 'login', signup: 'signup', forgot: 'forgot' }[mode];
    const { ok, data } = await post('/api/auth/' + path, { email, password: epassword, firstName: first, lastName: last });
    if (ok && mode === 'signin') { location.href = '/'; return; }
    if (ok) { change('signin'); setNotice(data.message); setEpassword(''); }
    else setEmessage(data.error ?? 'Could not complete that. Please try again.');
    setSending(false);
  }
  async function ownerSubmit(e: FormEvent) {
    e.preventDefault();
    setMessage('');
    setSending(true);
    const { ok, data } = await post('/api/login', { password });
    if (ok) { location.href = '/'; return; }
    setMessage(data.error ?? 'Could not sign in');
    setSending(false);
  }

  const o = options ?? {};
  const social = o.github || o.google;
  // The owner password is the site owner's back door. It is hidden from the page when people can sign in another way; /login?admin shows it.
  const adminLink = new URLSearchParams(location.search).has('admin');
  const [title, button, switchText, other] = COPY[mode];
  return (
    <AuthShell>
          <h1 id="title">{title}</h1>
          <p className="hint" id="intro">{!options ? '' : o.open ? 'Each person sees only their own tests.' : o.email || social ? 'Only people the owner has added can get in.' : 'Enter the owner password.'}</p>
          <p className="notice" id="notice" role="status" hidden={!notice}>{notice}</p>
          <div id="providers">
            <a id="google" className="button" href="/auth/google" hidden={!o.google}><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.3-.2-1.9H12v3.6h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.300 3-7.200z"/><path fill="#34A853" d="M12 22c2.700 0 5-.9 6.600-2.400l-3.200-2.500c-.9.600-2 1-3.400 1-2.600 0-4.800-1.800-5.600-4.100H3.100v2.600A10 10 0 0 0 12 22z"/><path fill="#FBBC05" d="M6.400 14c-.2-.6-.3-1.300-.3-2s.1-1.400.3-2V7.400H3.100a10 10 0 0 0 0 9.200L6.400 14z"/><path fill="#EA4335" d="M12 5.900c1.500 0 2.800.5 3.800 1.500l2.800-2.800A10 10 0 0 0 3.100 7.400L6.400 10c.8-2.300 3-4.100 5.600-4.100z"/></svg>Continue with Google</a>
            <a id="github" className="button" href="/auth/github" hidden={!o.github}><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-3.200 19.500c.5.1.7-.2.7-.5v-1.800c-2.800.6-3.400-1.200-3.400-1.200-.5-1.200-1.100-1.500-1.100-1.500-.9-.6.100-.6.100-.6 1 .1 1.500 1 1.500 1 .9 1.500 2.300 1.100 2.900.8.1-.6.3-1.100.6-1.300-2.200-.3-4.600-1.100-4.600-5 0-1.100.4-2 1-2.700-.1-.3-.4-1.300.1-2.700 0 0 .8-.3 2.800 1a9.600 9.600 0 0 1 5 0c1.900-1.300 2.800-1 2.800-1 .5 1.400.2 2.400.1 2.700.6.700 1 1.600 1 2.700 0 3.900-2.400 4.700-4.600 5 .4.300.7.900.7 1.800v2.700c0 .3.2.6.7.5A10 10 0 0 0 12 2z"/></svg>Continue with GitHub</a>
          </div>
          <p id="divider" className="divider hint" hidden={!(social && o.email)}>or use your email</p>
          <form id="emailForm" hidden={!o.email} onSubmit={emailSubmit}>
            <div className="name-row" id="nameRow" hidden={mode !== 'signup'}>
              <label>First name <input id="firstName" autoComplete="given-name" maxLength={40} required={mode === 'signup'} value={first} onChange={e => setFirst(e.target.value)} /></label>
              <label>Last name (optional) <input id="lastName" autoComplete="family-name" maxLength={40} value={last} onChange={e => setLast(e.target.value)} /></label>
            </div>
            <label>Email <input id="email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></label>
            <label id="passwordRow" hidden={mode === 'forgot'}>Password
              <input id="epassword" type={eshow ? 'text' : 'password'} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} minLength={8} maxLength={72} required={mode !== 'forgot'} value={epassword} onChange={e => setEpassword(e.target.value)} />
            </label>
            <label className="inline" id="showRow" hidden={mode === 'forgot'}><input id="eshow" type="checkbox" checked={eshow} onChange={e => setEshow(e.target.checked)} /> Show password</label>
            <button className="primary" id="submit" type="submit" disabled={sending}>{button}</button>
            <p className="error" id="emessage" role="alert">{emessage}</p>
          </form>
          <div className="row" id="links" hidden={!o.email}>
            <span className="hint" hidden={!o.open}>{switchText} <button type="button" className="link" id="switch" onClick={() => change(mode === 'signin' ? 'signup' : 'signin')}>{other}</button></span>
            <button type="button" className="link" id="forgot" hidden={mode !== 'signin'} onClick={() => change('forgot')}>Forgot password?</button>
          </div>
          <details id="owner" hidden={!o.password || ((social || !!o.email) && !adminLink)} open={!!o.password && !social && !o.email}>
            <summary>Sign in with the owner password</summary>
            <form id="form" onSubmit={ownerSubmit}>
              <label>Owner password <input id="password" type={show ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></label>
              <label className="inline"><input id="show" type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} /> Show password</label>
              <button className="primary" type="submit" disabled={sending}>Sign in</button>
              <p className="error" id="message" role="alert">{message}</p>
            </form>
          </details>
          <p id="terms" className="hint terms" hidden={!o.open}>Only test websites you own or have permission to test. Guest accounts use safe mode, up to 15 pages, and a few tests a day.</p>
    </AuthShell>
  );
}
