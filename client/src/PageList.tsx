import { useState } from 'react';
import type { PageRecord } from '../../shared/types';
import { fmtDuration, shortUrl } from './format';

const STATUS_LABEL = { pending: 'Pending', testing: 'Testing', passed: 'Passed', warning: 'Warning', failed: 'Failed' };

function Count({ n, bad }: { n: number; bad?: boolean }) {
  return <span className={n > 0 && bad ? 'num bad' : 'num'}>{n}</span>;
}

function Row({ page }: { page: PageRecord }) {
  const [open, setOpen] = useState(false);
  const { path, host } = shortUrl(page.url);
  const tested = page.status !== 'pending' && page.status !== 'testing';
  const hasDetail = tested || page.foundOn;

  return (
    <li className={`row ${page.status}`}>
      <button
        type="button" className="row-main" aria-expanded={open}
        onClick={() => hasDetail && setOpen(!open)} disabled={!hasDetail}
      >
        <span className={`badge ${page.status}`}>{STATUS_LABEL[page.status]}</span>
        <span className="url">
          <span className="path">{path}</span>
          <span className="host">{host}{page.finalUrl ? ` → ${shortUrl(page.finalUrl).path}` : ''}</span>
        </span>
        <span className="metric http">{page.httpStatus ?? '–'}</span>
        <span className={`metric load ${page.perf?.rating ?? ''}`}>{fmtDuration(page.loadTimeMs)}</span>
        <span className="metric"><Count n={page.consoleErrors.length} bad /></span>
        <span className="metric"><Count n={page.exceptions.length} bad /></span>
        <span className="metric"><Count n={page.failedRequests.length} bad /></span>
      </button>

      {open && (
        <div className="detail">
          <p className="meta">Depth {page.depth}{page.foundOn ? `, found on ${shortUrl(page.foundOn).path}` : ', start page'}</p>
          {page.reasons.length > 0 && <ul className="reasons">{page.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
          {page.exceptions.length > 0 && (
            <>
              <h3>Uncaught exceptions</h3>
              {page.exceptions.map((e, i) => (
                <details key={i}><summary>{e.message}</summary><pre>{e.stack ?? 'No stack trace'}</pre></details>
              ))}
            </>
          )}
          {page.consoleErrors.length > 0 && (
            <>
              <h3>Console errors</h3>
              <ul>{page.consoleErrors.map((c, i) => <li key={i}>{c.text}{c.source && <small> {c.source}</small>}</li>)}</ul>
            </>
          )}
          {page.failedRequests.length > 0 && (
            <>
              <h3>Failed network requests</h3>
              <ul>
                {page.failedRequests.map((r, i) => (
                  <li key={i}>
                    <b>{r.status ?? r.error}</b> {r.method} {r.url} <small>{r.resourceType}{r.external ? ', external' : ''}</small>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </li>
  );
}

export function PageList({ pages, total }: { pages: PageRecord[]; total: number }) {
  if (total === 0) {
    return <p className="empty">No pages yet. Start a test and discovered pages will appear here as they are found.</p>;
  }
  return (
    <section className="panel list">
      <div className="head">
        <span>Status</span><span>Page</span>
        <span className="metric">HTTP</span><span className="metric">Load</span>
        <span className="metric">Console</span><span className="metric">Exceptions</span><span className="metric">Requests</span>
      </div>
      {pages.length === 0 ? <p className="empty">No pages with this status.</p> : (
        <ul>{pages.map((p) => <Row key={p.id} page={p} />)}</ul>
      )}
    </section>
  );
}
