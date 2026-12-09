import { useState, type FormEvent } from 'react';
import { Brand } from '../components/Layout';
import { post } from '../lib';

export default function Reset() {
  // The code comes in the address. Read it once, then keep it out of the address bar.
  const [token] = useState(() => {
    const t = new URLSearchParams(location.hash.slice(1)).get('access_token') ?? '';
    history.replaceState(null, '', '/reset');
    return t;
  });
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [show, setShow] = useState(false);
  const [message, setMessage] = useState('');
  const [done, setDone] = useState('');
  const [sending, setSending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage('');
    if (password !== again) return setMessage('The two passwords are different.');
    setSending(true);
    const { ok, data } = await post('/api/auth/reset', { token, password });
    if (ok) { setDone(data.message); return; }
    setMessage(data.error ?? 'Could not change the password.');
    setSending(false);
  }

  const expired = !token;
  const type = show ? 'text' : 'password';
  return (
    <main className="login">
      <section className="card">
        <Brand />
        <h1>Choose a new password</h1>
        <form id="form" hidden={expired || !!done} onSubmit={submit}>
          <label>New password <input id="password" type={type} autoComplete="new-password" minLength={8} maxLength={72} required autoFocus value={password} onChange={e => setPassword(e.target.value)} /></label>
          <label>Repeat the password <input id="again" type={type} autoComplete="new-password" minLength={8} maxLength={72} required value={again} onChange={e => setAgain(e.target.value)} /></label>
          <label className="inline"><input id="show" type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} /> Show passwords</label>
          <button className="primary" type="submit" disabled={sending}>Save new password</button>
          <p className="error" id="message" role="alert">{message}</p>
        </form>
        <p className={'notice' + (expired ? ' bad' : '')} id="done" role="status" hidden={!expired && !done}>
          {expired ? 'This reset link is incomplete or has expired. Go back and choose "Forgot password" to get a new one.' : done}
        </p>
        <p className="hint back"><a href="/login">Back to sign in</a></p>
      </section>
    </main>
  );
}
