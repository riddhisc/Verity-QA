import type { ReactNode } from 'react';
import { Brand, Footer } from './Layout';

const POINTS: [string, string][] = [
  ['Every page and button', 'It opens your pages, clicks the buttons and fills the forms like a visitor would.'],
  ['Nothing hidden in the console', 'Errors, crashes and warnings are listed, counted and traced to the page and button.'],
  ['Safe by default', 'Safe mode never sends data to your site, so you can test the real thing.'],
];

/** The page around the sign-in and reset forms: a short pitch on the left, the form on the right. */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <>
      <main className="auth">
        <aside className="auth-side">
          <Brand />
          <div className="auth-pitch">
            <h2>Know what is broken before your visitors do.</h2>
            <ul>{POINTS.map(([title, text]) => <li key={title}><strong>{title}</strong><span>{text}</span></li>)}</ul>
          </div>
          <div className="auth-preview" aria-hidden="true">
            <span className="pv-bar" />
            <p className="pv-head"><span className="pv-run">Testing 3 pages…</span><span className="pv-done"><span>Last test</span><b>2 problems</b></span></p>
            <p className="pv-row"><i className="ok" /><span>/ (home page)</span><em>1.1 s</em></p>
            <p className="pv-row"><i className="bad" /><span>/checkout</span><em>Failed</em></p>
            <p className="pv-row"><i className="warn" /><span>/pricing</span><em>Console 2</em></p>
          </div>
        </aside>
        <section className="auth-main"><div className="auth-card">{children}</div></section>
      </main>
      <Footer />
    </>
  );
}
