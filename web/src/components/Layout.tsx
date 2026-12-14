import { useState, type ReactNode } from 'react';
import { Link, usePath } from '../router';
import { useSession } from '../session';
import { post, remember } from '../lib';

const TABS: [string, string][] = [['/', 'Home'], ['/scripts', 'Automation scripts'], ['/github', 'GitHub workflows'], ['/settings', 'Settings']];

/** The Verity-QA mark: a bug under a magnifier. Colours come from CSS (.logo) so it also works on dark panels. */
export function Logo() {
  return (
    <svg className="logo" viewBox="0 0 64 64" aria-hidden="true"><circle className="ring" cx="32" cy="32" r="23" strokeWidth="4.5" /><path className="ring" d="M32 1.5v8M32 54.5v8M1.5 32h8M54.5 32h8" strokeWidth="4.5" strokeLinecap="round" /><g transform="translate(32 32) scale(0.72) translate(-32 -33.5)"><path className="leg" d="M22 10l5 6M42 10l-5 6M11 31l10 3M53 31l-10 3M12 52l10-8M52 52l-10-8" strokeWidth="4.5" strokeLinecap="round" /><ellipse className="body" cx="32" cy="38" rx="15" ry="19" /><circle className="body" cx="32" cy="17" r="8" /><path className="seam" d="M32 22v30" strokeWidth="4" strokeLinecap="round" /><circle className="eye" cx="27" cy="34" r="2.6" /><circle className="eye" cx="37" cy="34" r="2.6" /></g></svg>
  );
}

export function Brand() {
  return <strong className="brand"><Logo />Verity-QA</strong>;
}

function GuestNote() {
  const s = useSession();
  const [closed, setClosed] = useState(remember.get('vqa-guest-note') === 'closed');
  if (s.role !== 'guest' || !s.limits || closed) return null;
  return (
    <div className="guest-note">
      <span>Guest account: safe mode only, up to {s.limits.maxPages} pages per test, {s.limits.dailyRuns} tests a day. Only test websites you own or have permission to test.</span>
      <button type="button" className="link" aria-label="Dismiss guest account notice" onClick={() => { remember.set('vqa-guest-note', 'closed'); setClosed(true); }}>Dismiss</button>
    </div>
  );
}

function Topbar({ actions }: { actions?: ReactNode }) {
  const path = usePath();
  const s = useSession();
  const guest = s.role === 'guest';
  const signOut = async () => { await post('/api/logout'); location.href = '/login'; };
  return (
    <header className="topbar">
      <Brand />
      <nav className="sections">
        {TABS.map(([to, label]) => to === '/scripts' && guest
          // Scripts run a browser with the owner's tools, so guests see the tab but cannot open it.
          ? <span key={to} className="locked" title="Only the admin of this Verity-QA site can use this">{label} <small>Admin</small></span>
          : <Link key={to} to={to} aria-current={path === to ? 'page' : undefined}>{label}</Link>)}
      </nav>
      <div className="topbar-actions">
        {actions}
        {s.passwordProtected && s.user && s.user !== 'owner' && <span className="greeting" title={s.user}>Hi, {s.name || 'there'}!</span>}
        {s.passwordProtected && <button onClick={signOut}>Sign out</button>}
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="site-footer">
      <div>
        <p>Verity-QA is an open-source website testing tool built by Riddhi Chavan.</p>
        <p className="tech">Built with Node.js, TypeScript, React and Playwright</p>
      </div>
      <nav aria-label="Project links">
        <a href="https://github.com/riddhisc/Verity-QA" target="_blank" rel="noopener">Source on GitHub</a>
        <a href="https://github.com/riddhisc/Verity-QA/blob/main/docs/DOCUMENTATION.md" target="_blank" rel="noopener">Documentation</a>
        <a href="https://github.com/riddhisc/Verity-QA/blob/main/docs/DESIGN.md" target="_blank" rel="noopener">Design guide</a>
      </nav>
    </footer>
  );
}

export function Layout({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return <><GuestNote /><Topbar actions={actions} />{children}<Footer /></>;
}
