import { useEffect, useState, type FormEvent } from 'react';
import { Brand, Footer } from '../components/Layout';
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
    const { ok, data } = await post('/api/auth/' + path, { email, password: epassword });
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
  const [title, button, switchText, other] = COPY[mode];
  return (
    <>
      <main className="login">
        <section className="card">
          <Brand />
          <h1 id="title">{title}</h1>
          <p className="hint" id="intro">{!options ? '' : o.open ? 'Each person sees only their own tests.' : o.email || social ? 'Only people the owner has added can get in.' : 'Enter the owner password.'}</p>
          <p className="notice" id="notice" role="status" hidden={!notice}>{notice}</p>
          <div id="providers">
            <a id="google" className="button" href="/auth/google" hidden={!o.google}>Continue with Google</a>
            <a id="github" className="button" href="/auth/github" hidden={!o.github}>Continue with GitHub</a>
          </div>
          <p id="divider" className="divider hint" hidden={!(social && o.email)}>or use your email</p>
          <form id="emailForm" hidden={!o.email} onSubmit={emailSubmit}>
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
          <details id="owner" hidden={!o.password} open={!!o.password && !social && !o.email}>
            <summary>Sign in with the owner password</summary>
            <form id="form" onSubmit={ownerSubmit}>
              <label>Owner password <input id="password" type={show ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></label>
              <label className="inline"><input id="show" type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} /> Show password</label>
              <button className="primary" type="submit" disabled={sending}>Sign in</button>
              <p className="error" id="message" role="alert">{message}</p>
            </form>
          </details>
          <p id="terms" className="hint terms" hidden={!o.open}>Only test websites you own or have permission to test. Guest accounts use safe mode, up to 15 pages, and a few tests a day.</p>
        </section>
      </main>
      <Footer />
    </>
  );
}
