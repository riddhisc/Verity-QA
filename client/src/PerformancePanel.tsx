import { useMemo, useState } from 'react';
import type { PageRecord, PerfReport } from '../../shared/types';
import { RATING_LABEL, fmtBytes, fmtDuration, shortUrl } from './format';

type Measured = PageRecord & { perf: PerfReport };

function Detail({ perf }: { perf: PerfReport }) {
  const facts: [string, string][] = [
    ['Server response', fmtDuration(perf.ttfbMs)],
    ['First thing visible', fmtDuration(perf.fcpMs)],
    ['Main content visible', fmtDuration(perf.lcpMs)],
    ['Fully loaded', fmtDuration(perf.loadMs)],
    ['Requests', String(perf.requestCount)],
    ['Downloaded', fmtBytes(perf.transferBytes)],
  ];
  return (
    <div className="perf-detail">
      <dl className="facts">
        {facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>

      <h3>How to speed it up</h3>
      {perf.suggestions.length > 0
        ? <ul className="tips">{perf.suggestions.map((t) => <li key={t}>{t}</li>)}</ul>
        : <p className="meta">No speed problems found on this page.</p>}

      {perf.slowestRequests.length > 0 && (
        <>
          <h3>Slowest requests</h3>
          <ul>
            {perf.slowestRequests.map((r, i) => (
              <li key={i}><b>{fmtDuration(r.durationMs)}</b> {shortUrl(r.url).host}{shortUrl(r.url).path}{' '}
                <small>{r.resourceType}{r.sizeBytes ? `, ${fmtBytes(r.sizeBytes)}` : ''}{r.external ? ', third-party' : ''}</small></li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export function PerformancePanel({ pages }: { pages: PageRecord[] }) {
  const [open, setOpen] = useState<number | null>(null);

  const measured = useMemo(
    () => pages.filter((p): p is Measured => !!p.perf).sort((a, b) => b.perf.loadMs - a.perf.loadMs),
    [pages],
  );

  if (measured.length === 0) {
    return <p className="empty">Load times appear here as pages are tested.</p>;
  }

  const times = measured.map((p) => p.perf.loadMs).sort((a, b) => a - b);
  const average = times.reduce((a, b) => a + b, 0) / times.length;
  const median = times[Math.floor(times.length / 2)];
  const slowest = measured[0];
  const slowCount = measured.filter((p) => ['slow', 'very-slow', 'critical'].includes(p.perf.rating)).length;
  const max = Math.max(slowest.perf.loadMs, 1);

  return (
    <section className="panel perf">
      <div className="perf-stats">
        <div><b>{fmtDuration(average)}</b><span>average load</span></div>
        <div><b>{fmtDuration(median)}</b><span>median load</span></div>
        <div><b>{fmtDuration(slowest.perf.loadMs)}</b><span>slowest ({shortUrl(slowest.url).path})</span></div>
        <div><b>{slowCount}</b><span>of {measured.length} pages slower than 3 s</span></div>
      </div>
      <p className="meta note">
        Pages are listed slowest first. Times come from a headless browser on this computer with no network throttling,
        so compare pages with each other rather than treating the numbers as what visitors see.
        Over 3 s is slow, over 10 s is very slow, and over 1 minute is reported as unusable.
      </p>

      <ul className="perf-list">
        {measured.map((p) => {
          const isOpen = open === p.id;
          const { path, host } = shortUrl(p.url);
          return (
            <li key={p.id} className="perf-row">
              <button type="button" className="perf-main" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : p.id)}>
                <span className="url"><span className="path">{path}</span><span className="host">{host}</span></span>
                <span className="bar-track" aria-hidden="true">
                  <span className={`bar r-${p.perf.rating}`} style={{ width: `${Math.max(2, (p.perf.loadMs / max) * 100)}%` }} />
                </span>
                <span className="secs">{fmtDuration(p.perf.loadMs)}</span>
                <span className={`rating r-${p.perf.rating}`}>{RATING_LABEL[p.perf.rating]}</span>
              </button>
              {isOpen && <Detail perf={p.perf} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
