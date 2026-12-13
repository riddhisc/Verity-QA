import { useState, type ReactNode } from 'react';
import { Link, usePath } from '../router';
import { useSession } from '../session';
import { post, remember } from '../lib';

const TABS: [string, string][] = [['/', 'Home'], ['/scripts', 'Automation scripts'], ['/github', 'GitHub workflows'], ['/settings', 'Settings']];

export function Brand() {
  return <strong className="brand"><svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" /><path d="M7 12.6l3.2 3.2L17 8.8" /></svg>Verity-QA</strong>;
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
