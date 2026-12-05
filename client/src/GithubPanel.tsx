import { useMemo, useState } from 'react';
import type { RepoReport, WorkflowReport, WorkflowRunSummary, WorkflowState, WorkflowVerdict } from '../../shared/types';
import { fmtAgo } from './format';
import { useGithub } from './useGithub';

type Tone = 'passed' | 'warning' | 'failed' | 'testing' | 'pending';

const STATE_TONE: Record<WorkflowState, Tone> = {
  passing: 'passed', failing: 'failed', warning: 'warning', running: 'testing', unknown: 'pending',
};
const STATE_LABEL: Record<WorkflowState, string> = {
  failing: 'Failing', warning: 'Needs a look', running: 'Running', passing: 'Healthy', unknown: 'No workflows',
};
const VERDICT_LABEL: Record<WorkflowVerdict, string> = {
  rerun: 'Re-run it', fix: 'Fix first', investigate: 'Look into it', ok: 'Healthy', wait: 'Running now', none: 'No runs',
};
const VERDICT_TONE: Record<WorkflowVerdict, Tone> = {
  rerun: 'warning', fix: 'failed', investigate: 'warning', ok: 'passed', wait: 'testing', none: 'pending',
};
const STATE_ORDER: WorkflowState[] = ['failing', 'warning', 'running', 'passing', 'unknown'];

function runTone(r: WorkflowRunSummary): Tone {
  if (r.status !== 'completed') return 'testing';
  if (r.conclusion === 'success' || r.conclusion === 'skipped' || r.conclusion === 'neutral') return 'passed';
  if (r.conclusion === 'failure' || r.conclusion === 'timed_out' || r.conclusion === 'startup_failure') return 'failed';
  return 'warning';
}

function RunDots({ runs }: { runs: WorkflowRunSummary[] }) {
  // Oldest on the left, newest on the right.
  return (
    <span className="dots" role="img" aria-label="Recent runs, oldest to newest">
      {[...runs].reverse().map((r) => (
        <i key={r.id} className={`cell ${runTone(r)}`} title={`${r.conclusion ?? r.status} · ${fmtAgo(r.createdAt)} · ${r.branch}`} />
      ))}
    </span>
  );
}

const external = { target: '_blank', rel: 'noopener noreferrer' } as const;

function Attention({ repo, wf }: { repo: RepoReport; wf: WorkflowReport }) {
  const failed = wf.failedJobs.map((j) => (j.failedStep ? `${j.name} → ${j.failedStep}` : j.name)).join('; ');
  return (
    <li className={`gh-item ${VERDICT_TONE[wf.verdict]}`}>
      <div className="gh-title">
        <span className={`badge ${VERDICT_TONE[wf.verdict]}`}>{VERDICT_LABEL[wf.verdict]}</span>
        <a href={repo.url} {...external}>{repo.name}</a>
        <span className="gh-wf">{wf.name}</span>
      </div>
      <p className="gh-advice">{wf.advice}</p>
      {failed && <p className="meta">Failed at: {failed}</p>}
      <div className="gh-foot">
        <RunDots runs={wf.recent} />
        <span className="meta">
          Last finished run {fmtAgo(wf.latest.createdAt)} on {wf.latest.branch}
          {wf.latest.title ? `: ${wf.latest.title}` : ''}
        </span>
        <a href={wf.latest.url} {...external}>Open the run on GitHub</a>
      </div>
    </li>
  );
}

function RepoRow({ repo }: { repo: RepoReport }) {
  const [open, setOpen] = useState(false);
  const bad = repo.workflows.filter((w) => w.state === 'failing').length;
  const detail = repo.status === 'pending' ? 'Waiting…'
    : repo.status === 'scanning' ? 'Scanning…'
    : repo.status === 'error' ? 'Could not scan'
    : repo.workflows.length === 0 ? 'No workflow runs'
    : `${bad > 0 ? `${bad} failing of ` : ''}${repo.workflows.length} workflow${repo.workflows.length === 1 ? '' : 's'}`;
  const tone = repo.status === 'scanning' ? 'testing' : repo.status === 'pending' ? 'pending' : repo.status === 'error' ? 'failed' : STATE_TONE[repo.state];

  return (
    <li className={`row ${tone}`}>
      <button type="button" className="gh-repo-main" aria-expanded={open} onClick={() => setOpen(!open)}
        disabled={repo.workflows.length === 0 && !repo.error && !repo.note}>
        <span className={`badge ${tone}`}>{repo.status === 'done' ? STATE_LABEL[repo.state] : repo.status === 'error' ? 'Error' : repo.status === 'scanning' ? 'Scanning' : 'Pending'}</span>
        <span className="url"><span className="path">{repo.name}</span><span className="host">default branch {repo.defaultBranch}</span></span>
        <span className="meta">{detail}</span>
      </button>
      {open && (
        <div className="detail gh-detail">
          {repo.error && <p className="meta">{repo.error}</p>}
          {repo.note && <p className="meta">{repo.note}</p>}
          <ul>
            {repo.workflows.map((w) => (
              <li key={w.id} className="gh-line">
                <span className={`badge ${STATE_TONE[w.state]}`}>{STATE_LABEL[w.state]}</span>
                <span className="gh-wf">{w.name}</span>
                <RunDots runs={w.recent} />
                <span className="meta">{fmtAgo(w.latest.createdAt)}</span>
                <a href={w.latest.url} {...external}>Latest run</a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

const load = (key: string, fallback: string) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
const save = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* ignore */ } };

export function GithubPanel() {
  const { connected, run, repos, error, start, stop } = useGithub();
  const [input, setInput] = useState(() => load('st.gh.input', ''));
  const [maxRepos, setMaxRepos] = useState(() => load('st.gh.max', '30'));
  const [forks, setForks] = useState(() => load('st.gh.forks', '0') === '1');
  const active = run.status === 'running' || run.status === 'stopping';

  const sorted = useMemo(() => {
    const rank = (r: RepoReport) => (r.status === 'error' ? 0.5 : r.status === 'done' ? STATE_ORDER.indexOf(r.state) : 10);
    return [...repos].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }, [repos]);

  const needs = useMemo(
    () => repos
      .flatMap((repo) => repo.workflows.map((wf) => ({ repo, wf })))
      .filter(({ wf }) => ['fix', 'rerun', 'investigate'].includes(wf.verdict))
      .sort((a, b) => ['fix', 'investigate', 'rerun'].indexOf(a.wf.verdict) - ['fix', 'investigate', 'rerun'].indexOf(b.wf.verdict)),
    [repos],
  );
  const counts = useMemo(() => {
    const c: Record<WorkflowState, number> = { failing: 0, warning: 0, running: 0, passing: 0, unknown: 0 };
    for (const r of repos) if (r.status === 'done') c[r.state]++;
    return c;
  }, [repos]);
  const scanned = repos.filter((r) => r.status === 'done' || r.status === 'error').length;
  const workflowTotal = repos.reduce((n, r) => n + r.workflows.length, 0);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (active || !connected) return;
    save('st.gh.input', input); save('st.gh.max', maxRepos); save('st.gh.forks', forks ? '1' : '0');
    start(input, Number(maxRepos), forks);
  };

  const rl = run.rateLimit;
  const statusLine = !connected ? 'Connecting to the SiteTester server…'
    : run.status === 'idle' ? 'Paste a GitHub profile, organisation or repository link. Only public repositories are read.'
    : run.status === 'running' ? `Scanning ${run.target}: ${scanned} of ${run.totalRepos ?? '…'} repositories done`
    : run.status === 'stopping' ? 'Stopping…'
    : run.status === 'stopped' ? `Stopped after ${scanned} of ${run.totalRepos ?? 0} repositories.`
    : run.status === 'error' ? `The scan stopped early: ${run.error}`
    : `Finished. ${workflowTotal} workflows in ${repos.length} repositories checked.`;

  return (
    <>
      <form className="panel form" onSubmit={onSubmit}>
        <label className="field grow">
          <span>GitHub link</span>
          <input type="text" value={input} onChange={(e) => setInput(e.target.value)} disabled={active}
            placeholder="https://github.com/your-username" spellCheck={false} autoFocus />
        </label>
        <label className="field num">
          <span>Max repos</span>
          <input type="number" min={1} max={200} value={maxRepos} disabled={active} onChange={(e) => setMaxRepos(e.target.value)} />
        </label>
        <label className="check"><input type="checkbox" checked={forks} disabled={active} onChange={(e) => setForks(e.target.checked)} /> Include forks</label>
        <div className="actions">
          <button type="submit" className="primary" disabled={active || !connected || !input.trim()}>Scan workflows</button>
          <button type="button" onClick={stop} disabled={run.status !== 'running'}>Stop</button>
        </div>
      </form>

      {error && <div className="alert" role="alert">{error}</div>}

      <section className="panel summary" aria-live="polite">
        <p className="status-line">{statusLine}</p>
        {run.status === 'error' && run.error && !error && <p className="meta">Results so far are shown below.</p>}
        <div className="chips">
          {STATE_ORDER.map((s) => (
            <span key={s} className={`chip ${STATE_TONE[s]} static`}><b>{counts[s]}</b> {STATE_LABEL[s]}</span>
          ))}
        </div>
        <p className="skips">
          {run.authenticated
            ? 'Using the GITHUB_TOKEN set on this computer.'
            : 'No GITHUB_TOKEN set: GitHub allows 60 requests per hour, and a scan uses about one per repository plus one per failing workflow.'}
          {rl ? ` Requests left this hour: ${rl.remaining} of ${rl.limit}.` : ''}
          {run.skippedForks + run.skippedArchived > 0 ? ` Skipped ${run.skippedForks} forks and ${run.skippedArchived} archived repositories.` : ''}
        </p>
      </section>

      {repos.length > 0 && (
        <section className="panel gh-needs">
          <h2>Needs action {needs.length > 0 && <span className="tab-count">{needs.length}</span>}</h2>
          {needs.length === 0
            ? <p className="empty">{run.status === 'running' ? 'Nothing so far.' : 'No workflow needs a re-run or a fix.'}</p>
            : <ul className="gh-list">{needs.map(({ repo, wf }) => <Attention key={`${repo.fullName}/${wf.id}`} repo={repo} wf={wf} />)}</ul>}
        </section>
      )}

      {repos.length > 0 && (
        <section className="panel list">
          <h2 className="gh-h">All repositories</h2>
          <ul>{sorted.map((r) => <RepoRow key={r.fullName} repo={r} />)}</ul>
        </section>
      )}

      {repos.length === 0 && run.status !== 'idle' && run.status !== 'running' && (
        <p className="empty">No repositories to show.</p>
      )}
    </>
  );
}
