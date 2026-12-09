import { StrictMode, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../public/style.css'; // the same design system as the original interface
import './auth.css';
import { usePath, navigate } from './router';
import { SessionProvider, useSession } from './session';
import { Layout } from './components/Layout';
import Home from './pages/Home';
import Settings from './pages/Settings';
import Scripts from './pages/Scripts';
import Github from './pages/Github';
import Login from './pages/Login';
import Reset from './pages/Reset';

const TITLES: Record<string, string> = { '/': 'Verity-QA', '/scripts': 'Automation scripts · Verity-QA', '/github': 'GitHub workflows · Verity-QA', '/settings': 'Settings · Verity-QA', '/login': 'Sign in · Verity-QA', '/reset': 'Reset password · Verity-QA' };

function GuestsGoHome({ children }: { children: ReactNode }) {
  const guest = useSession().role === 'guest';
  useEffect(() => { if (guest) navigate('/', true); }, [guest]);
  return guest ? null : <>{children}</>;
}

function App() {
  const path = usePath();
  useEffect(() => { document.title = TITLES[path] ?? 'Verity-QA'; }, [path]);
  // The home page styles itself through these two attributes on <body>; other pages must not keep them.
  useEffect(() => { if (path !== '/') { delete document.body.dataset.view; document.body.classList.remove('running'); } }, [path]);

  // Sign-in and reset need no session. Everything else asks who is signed in first.
  if (path === '/login') return <Login />;
  if (path === '/reset') return <Reset />;
  return (
    <SessionProvider>
      {path === '/scripts' ? <GuestsGoHome><Scripts /></GuestsGoHome>
        : path === '/github' ? <Layout><Github /></Layout>
        : path === '/settings' ? <Layout><Settings /></Layout>
        : <Home />}
    </SessionProvider>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
