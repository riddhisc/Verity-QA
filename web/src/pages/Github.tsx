import { useEffect, useRef, useState } from 'react';
import { Badge } from '../components/Badge';
import { useSession } from '../session';
import { plural, post, remember, useEvents, type Json } from '../lib';

const STATE: Record<string, [string, string]> = { failing: ['Failing', 'problem'], warning: ['Needs a look', 'attention'], running: ['Running', 'active'], passing: ['Healthy', 'ok'], unknown: ['No workflows', ''] };
const VERDICT: Record<string, [string, string]> = { fix: ['Fix first', 'problem'], investigate: ['Look into it', 'attention'], rerun: ['Re-run it', 'attention'], ok: ['Healthy', 'ok'], wait: ['Running now', 'active'], none: ['No runs', ''] };
const NEEDS = ['fix', 'investigate', 'rerun'];

const ago = (iso: string) => {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return minutes < 60 ? `${minutes} min ago` : minutes < 2880 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago`;
};
/** Only links to GitHub itself get a real address. Names and titles come from outside. */
function Out({ href, children }: { href: string; children: string }) {
  return <a href={href.startsWith('https://github.com') ? href : undefined} target="_blank" rel="noopener noreferrer">{children}</a>;
}
function History({ runs }: { runs: Json[] }) {
  const oldestFirst = [...runs].reverse();
  const tone = (r: Json) => r.status !== 'completed' ? 'active'
    : ['failure', 'timed_out', 'startup_failure'].includes(r.conclusion) ? 'problem'
    : ['success', 'skipped', 'neutral'].includes(r.conclusion) ? 'ok' : 'attention';
  return (
    <span className="history" role="img" aria-label={'Recent runs, oldest first: ' + oldestFirst.map(r => r.conclusion ?? r.status).join(', ')}>
      {oldestFirst.map((r, i) => <i key={i} className={tone(r)} title={`${r.conclusion ?? r.status}, ${ago(r.createdAt)}, ${r.branch}`}></i>)}
    </span>
  );
}

export default function Github() {
  const session = useSession();
  const guest = session.role === 'guest';
  const limits = session.limits;

  const [input, setInput] = useState(remember.get('github-input') ?? '');
  const [message, setMessage] = useState('');
  const [run, setRun] = useState<Json>({ status: 'idle' });
  const [repos, setRepos] = useState<Record<string, Json>>({});
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [doneAt, setDoneAt] = useState('');
  const banner = useRef<HTMLDivElement>(null);
  const before = useRef('idle');
  // When a scan ends, say so clearly: note the time and bring the result into view.
  useEffect(() => {
    const was = before.current;
    before.current = run.status;
    if (['running', 'stopping'].includes(was) && ['finished', 'stopped', 'error'].includes(run.status)) {
      setDoneAt(new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
      window.setTimeout(() => banner.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 200);
    }
  }, [run.status]);

  // A scan sends many updates. Draw at most a few times a second.
  const pending = useRef<Record<string, Json> | null>(null);
  const timer = useRef<number>(0);
  const redraw = (next: Record<string, Json>) => {
    pending.current = next;
    if (!timer.current) timer.current = window.setTimeout(() => { timer.current = 0; setRepos(pending.current!); }, 150);
  };
  const latest = useRef<Record<string, Json>>({});
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEvents('/api/github/events', {
    snapshot: (s: Json) => { setRun(s.run); latest.current = Object.fromEntries(s.repos.map((r: Json) => [r.fullName, r])); redraw(latest.current); },
    run: (r: Json) => setRun(r),
    repo: (r: Json) => { latest.current = { ...latest.current, [r.fullName]: r }; redraw(latest.current); },
  });

  async function start() {
    setMessage('');
    const text = input.trim().replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '').replace(/^\/+/, '');
    if (text.split('/').filter(Boolean).length < 2) {
      setMessage(text ? 'That is a profile link. Paste a link to one repository, like https://github.com/owner/repository.' : 'Paste a link to one repository, like https://github.com/owner/repository.');
      return;
    }
    remember.set('github-input', input);
    const res = await post('/api/github/start', { input, maxRepos: 1, includeForks: false });
    if (!res.ok) setMessage(res.data.error);
  }
  async function stop() {
    setMessage('');
    const res = await post('/api/github/stop');
    if (!res.ok) setMessage(res.data.error);
  }

  const list = Object.values(repos);
  const needs = list.flatMap(repo => repo.workflows.map((wf: Json) => ({ repo, wf }))).filter(x => NEEDS.includes(x.wf.verdict))
    .sort((a, b) => NEEDS.indexOf(a.wf.verdict) - NEEDS.indexOf(b.wf.verdict));
  const rank = (r: Json) => r.status === 'error' ? 0.5 : r.status === 'done' ? Object.keys(STATE).indexOf(r.state) : 10;
  const sorted = [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const active = ['running', 'stopping'].includes(run.status);
  const done = list.filter(r => r.status === 'done' || r.status === 'error').length;
  const failedScans = list.filter(r => r.status === 'error').length;
  const total = list.reduce((n, r) => n + r.workflows.length, 0);
  const status = ({
    idle: '', running: `Reading ${run.target} from GitHub…`, stopping: 'Stopping…',
    stopped: 'Stopped.', error: '',
    finished: failedScans ? 'The repository could not be read.' : `Finished: ${plural(total, 'workflow')} checked in ${list[0]?.name ?? run.target}.`,
  } as Record<string, string>)[run.status] ?? '';
  const left = run.rateLimit ? `Requests left this hour: ${run.rateLimit.remaining} of ${run.rateLimit.limit}.` : '';
  const access = run.authenticated ? 'Reads public repositories using the site’s GitHub token.' : 'Reads public repositories only. GitHub allows 60 requests an hour without a token, shared by everyone using this site.';
  const rateLimited = run.status === 'error' && /rate limit/i.test(run.error ?? '');
  const resetAt = run.rateLimit?.resetAt ? new Date(run.rateLimit.resetAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  const scanning = list.find(r => r.status === 'scanning');
  const bar = scanning?.stepTotal ? (scanning.stepDone ?? 0) / scanning.stepTotal : undefined;
  // Say "nothing needs action" only about what was really read.
  const none = needs.length ? '' : active || run.status !== 'finished' || failedScans ? 'Nothing found in what was read so far.' : 'No workflow needs a re-run or a fix.';

  const wfs = list.flatMap(r => r.workflows as Json[]);
  const count = (state: string) => wfs.filter(w => w.state === state).length;
  const failing = count('failing'), warning = count('warning'), running = count('running'), passing = count('passing');
  const repoName = list[0]?.fullName ?? run.target;
  const result: { tone: string; title: string; text: string } | null = run.status === 'finished' ? (
    failedScans ? { tone: 'problem', title: 'Finished: the repository could not be read', text: list[0]?.error || 'GitHub did not let us read it. Check that the link is right and the repository is public.' }
    : !wfs.length ? { tone: 'attention', title: 'Finished: no workflow runs found', text: `${repoName} has no GitHub Actions runs yet, so there is nothing to check. Workflows live in a .github/workflows folder and run when code is pushed.` }
    : failing ? { tone: 'problem', title: `Finished: ${plural(failing, 'workflow')} failing`, text: `The latest run of ${failing === 1 ? 'one workflow' : failing + ' workflows'} in ${repoName} failed. Read “Needs action” below for what to fix.` }
    : warning ? { tone: 'attention', title: `Finished: ${plural(warning, 'workflow')} worth a look`, text: `Nothing is failing right now, but ${warning === 1 ? 'one workflow has' : warning + ' workflows have'} had problems recently. Details are below.` }
    : { tone: 'ok', title: 'Finished: everything is healthy', text: `The latest run of ${wfs.length === 1 ? 'the workflow' : `all ${wfs.length} workflows`} in ${repoName} passed.${running ? ` ${plural(running, 'run')} still in progress.` : ''}` }
  ) : run.status === 'stopped' ? { tone: 'attention', title: 'Stopped', text: 'The scan was stopped before it finished. Press Scan workflows to start again.' } : null;

  return (
    <main className="narrow">
      <section className="gh-intro">
        <h1>Check your GitHub automated tests</h1>
        <p>Many repositories run tests automatically on GitHub every time code is pushed. GitHub calls these <b>workflows</b>. Paste a repository link and Verity-QA reads the latest runs, tells you whether they passed, and explains what to fix when one failed.</p>
        <p className="hint">It only reads from GitHub. It does not run your tests and it does not test your website. For that, use Home.</p>
      </section>

      <details className="card how" key={list.length ? 'results' : 'empty'} open={!list.length}>
        <summary>How this works</summary>
        <div className="how-body">
          <ol className="how-steps">
            <li><b>Paste a repository link</b><span>Open the repository on GitHub and copy its address from the browser, like github.com/owner/repository. One repository at a time.</span></li>
            <li><b>Press Scan workflows</b><span>Verity-QA asks GitHub for the latest runs of the repository’s automated checks (GitHub Actions). It only reads. Nothing in your repository is changed. This takes a few seconds.</span></li>
            <li><b>Read what needs action</b><span>Each workflow is marked Healthy, Needs a look or Failing, with plain advice, the step that failed and a link to the run on GitHub.</span></li>
          </ol>
          <p className="how-note">Good to know: it shows results only for repositories that use GitHub Actions (they have a <code>.github/workflows</code> folder), and only public ones. It does not test your website. For that, use Home.</p>
        </div>
      </details>

      <form id="form" className="card" onSubmit={e => { e.preventDefault(); start(); }}>
        <div className="address">
          <input id="input" required placeholder="https://github.com/owner/repository" aria-label="GitHub repository link" spellCheck={false} value={input} onChange={e => setInput(e.target.value)} />
          <button id="start" className="primary" disabled={active}>Scan workflows</button>
          <button id="stop" type="button" className="danger" hidden={!active} onClick={stop}>Stop</button>
        </div>
        {guest && limits && <p className="hint">Guest accounts can scan {limits.githubDailyScans} repositories a day.</p>}
        <p id="access" className="hint">{access} {left}</p>
      </form>
      <p id="message" className="notice" role="alert">{message}</p>
      {rateLimited && (
        <div id="rateNotice" className="notice bad" role="alert">
          <b>GitHub’s free limit is used up for now.</b>
          <span> Without a token GitHub allows 60 requests an hour, shared by everyone using this site. {resetAt ? `It resets at ${resetAt}. ` : ''}The site owner can raise it to 5,000 an hour by setting GITHUB_TOKEN on the server.</span>
        </div>
      )}
      {run.status === 'error' && !rateLimited && <p id="runError" className="notice bad" role="alert">{run.error}</p>}
      <div id="progress" className="gh-progress" hidden={!active}>
        <p>{scanning?.step ?? status}</p>
        <progress aria-label="Scan progress" max={1} value={bar} />
      </div>
      <div ref={banner} id="result" className={'gh-result ' + (result?.tone ?? '')} hidden={!result} role="status">
        {result && (<>
          <span className="gh-result-icon" aria-hidden="true">{result.tone === 'ok' ? '✓' : result.tone === 'problem' ? '!' : 'i'}</span>
          <div>
            <p id="status" className="gh-result-title">{result.title}</p>
            <p>{result.text}</p>
            {run.status === 'finished' && !failedScans && wfs.length > 0 && (
              <p className="gh-counts">
                {failing > 0 && <Badge tone="problem">{`${failing} failing`}</Badge>}
                {warning > 0 && <Badge tone="attention">{`${warning} need a look`}</Badge>}
                {running > 0 && <Badge tone="active">{`${running} running`}</Badge>}
                {passing > 0 && <Badge tone="ok">{`${passing} healthy`}</Badge>}
              </p>
            )}
            {doneAt && <p className="hint">Scanned at {doneAt}</p>}
          </div>
        </>)}
      </div>

      <section id="needsBox" className="card" hidden={!list.length || (active && !needs.length)}>
        <h2>Needs action</h2>
        <p id="none" className="hint">{none}</p>
        <ul id="needs">
          {needs.map(({ repo, wf }) => {
            const failed = wf.failedJobs.map((j: Json) => j.failedStep ? `${j.name}, step ${j.failedStep}` : j.name).join('; ');
            return (
              <li key={repo.fullName + wf.name} className="row">
                <p className="row-title"><Badge tone={VERDICT[wf.verdict][1]}>{VERDICT[wf.verdict][0]}</Badge><Out href={repo.url}>{repo.name}</Out><span>{wf.name}</span></p>
                <p>{wf.advice}</p>
                {failed && <p className="hint">Failed at: {failed}</p>}
                <p className="row-title hint"><History runs={wf.recent} /><span>Last finished run {ago(wf.latest.createdAt)} on {wf.latest.branch}</span><Out href={wf.latest.url}>Open the run on GitHub</Out></p>
              </li>
            );
          })}
        </ul>
      </section>

      <section id="allBox" className="card" hidden={!list.length}>
        <h2>Workflows</h2>
        <p className="hint">Each coloured square is one recent run of that workflow, oldest on the left. Green passed, red failed, blue is still running.</p>
        <ul id="repos">
          {sorted.map(repo => {
            const state: [string, string] = repo.status === 'done' ? STATE[repo.state] : repo.status === 'error' ? ['Could not scan', 'problem'] : repo.status === 'scanning' ? ['Scanning', 'active'] : ['Waiting', ''];
            return (
              <li key={repo.fullName} className="row">
                <details open={open.has(repo.fullName)} onToggle={e => {
                  const isOpen = (e.currentTarget as HTMLDetailsElement).open;
                  setOpen(o => { const n = new Set(o); if (isOpen) n.add(repo.fullName); else n.delete(repo.fullName); return n; });
                }}>
                  <summary><Badge tone={state[1]}>{state[0]}</Badge><strong> {repo.name}</strong><span className="hint"> {repo.workflows.length} workflow{repo.workflows.length === 1 ? '' : 's'}</span></summary>
                  {(repo.error || repo.note) && <p>{repo.error || repo.note}</p>}
                  {repo.workflows.map((wf: Json) => (
                    <p key={wf.name} className="row-title">
                      <Badge tone={STATE[wf.state][1]}>{STATE[wf.state][0]}</Badge><span>{wf.name}</span><History runs={wf.recent} /><span className="hint">{ago(wf.latest.createdAt)}</span><Out href={wf.latest.url}>Latest run</Out>
                    </p>
                  ))}
                </details>
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}
