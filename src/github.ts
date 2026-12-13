import type {
  FailedJob, GithubRunInfo, RepoReport, WorkflowReport, WorkflowRunSummary, WorkflowState,
} from './github-types.ts';

const API = process.env.SITETESTER_GITHUB_API_BASE || 'https://api.github.com';
export const GUEST_PUBLIC_ONLY = 'Guest accounts can scan public repositories only.';
const MAX_JOB_LOOKUPS = 25; // per scan, to protect the rate limit
const CONCURRENCY = 4;
const MAX_PAGES = 5; // 500 repositories

export const getToken = (): string | undefined =>
  process.env.GITHUB_TOKEN?.trim() || process.env.GH_TOKEN?.trim() || undefined;

// ---- parsing the pasted link -------------------------------------------------

export interface GithubTarget { owner: string; repo?: string }

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/** Accepts a profile/org link, a repository link, "owner", "owner/repo", or an SSH clone URL. */
export function parseGithubTarget(input: string): GithubTarget | { error: string } {
  let text = input.trim().replace(/^git@github\.com:/i, 'https://github.com/');
  if (!text) return { error: 'Paste a GitHub profile or repository link.' };

  let path: string;
  if (HAS_SCHEME.test(text) || /^(www\.)?github\.com\//i.test(text)) {
    let url: URL;
    try { url = new URL(HAS_SCHEME.test(text) ? text : `https://${text}`); }
    catch { return { error: `"${input}" is not a valid link.` }; }
    if (!['github.com', 'www.github.com'].includes(url.hostname.toLowerCase())) {
      return { error: 'Only github.com links are supported.' };
    }
    path = url.pathname;
  } else {
    path = text.replace(/^@/, '');
  }

  let parts = path.split('/').filter(Boolean);
  if (parts[0]?.toLowerCase() === 'orgs' && parts[1]) parts = [parts[1]]; // github.com/orgs/acme/... is the org itself
  const owner = parts[0];
  const repo = parts[1]?.replace(/\.git$/i, '');
  if (!owner || !OWNER_RE.test(owner)) return { error: `"${owner ?? input}" is not a valid GitHub user or organisation name.` };
  if (repo !== undefined && !REPO_RE.test(repo)) return { error: `"${repo}" is not a valid repository name.` };
  return { owner, repo };
}

// ---- GitHub API shapes (only the fields we use) --------------------------------

interface RawRepo {
  name: string; full_name: string; html_url: string; default_branch: string;
  fork: boolean; archived: boolean; disabled?: boolean; pushed_at?: string; private?: boolean;
}
export interface RawRun {
  id: number; name?: string | null; path?: string; workflow_id: number; head_branch: string | null; head_sha?: string;
  event: string; status: string | null; conclusion: string | null; created_at: string; html_url: string;
  run_attempt?: number; display_title?: string; actor?: { login?: string } | null;
  head_commit?: { message?: string } | null;
}
interface RawJob {
  name: string; conclusion: string | null; html_url?: string; steps?: { name: string; conclusion: string | null }[];
}

// ---- analysis (pure, no network) -----------------------------------------------

const FAIL = new Set(['failure', 'timed_out', 'startup_failure']);
const WARN = new Set(['cancelled', 'action_required', 'stale']);
const DAY = 86_400_000;

const safeUrl = (u: unknown, fallback = 'https://github.com') =>
  typeof u === 'string' && u.startsWith('https://github.com/') ? u : fallback;

export function summariseRun(r: RawRun): WorkflowRunSummary {
  const title = (r.display_title ?? r.head_commit?.message ?? '').split('\n')[0].slice(0, 120);
  return {
    id: r.id, status: r.status ?? 'unknown', conclusion: r.conclusion, branch: r.head_branch ?? '?', event: r.event,
    createdAt: r.created_at, url: safeUrl(r.html_url), attempt: r.run_attempt ?? 1,
    title: title || undefined, sha: r.head_sha?.slice(0, 7), actor: r.actor?.login,
  };
}

export function conclusionState(c: string | null): WorkflowState {
  if (c && FAIL.has(c)) return 'failing';
  if (c && WARN.has(c)) return 'warning';
  if (c === 'success' || c === 'skipped' || c === 'neutral') return 'passing';
  return 'unknown';
}

const isFailRun = (r: RawRun) => r.status === 'completed' && !!r.conclusion && FAIL.has(r.conclusion);

/** The newest finished run of a workflow: the one a verdict is based on. Runs must be newest first. */
export const latestFinished = (runs: RawRun[]) => runs.find((r) => r.status === 'completed');
export const needsJobDetail = (runs: RawRun[]) => { const r = latestFinished(runs); return !!r && isFailRun(r); };

const describeJob = (j: FailedJob) => `job "${j.name}"${j.failedStep ? `, step "${j.failedStep}"` : ''}`;
const SETUP_STEP = /set ?up|checkout|download|install|cache|log ?in|pull|initialize containers/i;

/** Decides what a workflow's state means and what the person should do about it. `runs` is newest first. */
export function analyseWorkflow(
  runs: RawRun[], failedJobs: FailedJob[], onDefaultBranch: boolean, defaultBranch: string, now = Date.now(),
): Omit<WorkflowReport, 'id' | 'name' | 'path'> {
  const done = runs.filter((r) => r.status === 'completed');
  const lastDone = done[0];
  const inProgress = runs[0]?.status !== 'completed';
  const recent = runs.slice(0, 8).map(summariseRun);
  const base = { recent, onDefaultBranch, inProgress, failedJobs, consecutiveFailures: 0 };
  const branchNote = onDefaultBranch ? '' : ` There were no runs on the default branch (${defaultBranch}), so this is the latest run on "${runs[0]?.head_branch}".`;

  if (!lastDone) {
    return { ...base, state: 'running', verdict: 'wait', latest: summariseRun(runs[0]), daysSinceLastRun: 0,
      advice: 'The first run is still in progress. Check again when it finishes.' + branchNote };
  }

  // Count the current streak of failures; cancelled/skipped runs don't break it.
  let consecutive = 0;
  let before: RawRun | undefined;
  for (const r of done) {
    if (isFailRun(r)) consecutive++;
    else if (r.conclusion === 'cancelled' || r.conclusion === 'skipped') continue;
    else { before = r; break; }
  }

  const state = conclusionState(lastDone.conclusion);
  const days = Math.floor((now - Date.parse(lastDone.created_at)) / DAY);
  const common = { ...base, state, consecutiveFailures: consecutive, latest: summariseRun(lastDone), daysSinceLastRun: days };
  const where = failedJobs.length ? ` It failed in ${describeJob(failedJobs[0])}.` : '';
  const setupLike = failedJobs[0]?.failedStep ? SETUP_STEP.test(failedJobs[0].failedStep) : false;
  const runWord = (n: number) => `${n} run${n === 1 ? '' : 's'}`;

  if (state === 'failing') {
    let verdict: WorkflowReport['verdict'];
    let advice: string;
    if (lastDone.conclusion === 'startup_failure') {
      verdict = 'fix';
      advice = 'GitHub could not start this workflow. This is usually a mistake in the workflow file (invalid YAML, a missing permission or secret, or a bad reusable-workflow reference). Fix the file; re-running alone will not help.';
    } else if (consecutive >= 3) {
      verdict = 'fix';
      advice = `Failed ${runWord(consecutive)} in a row, so re-running is unlikely to help.${where} Find the cause and fix it first.`;
    } else if (consecutive === 2) {
      verdict = 'investigate';
      advice = `Failed twice in a row.${where} Read the log before re-running; a third failure would point to a real problem.`;
    } else if (!before) {
      verdict = 'investigate';
      advice = `This workflow has only ever failed.${where} Read the log to find out why.`;
    } else if (lastDone.conclusion === 'timed_out') {
      verdict = 'rerun';
      advice = 'The last run timed out after previously passing. Re-run it once; if it times out again, look for a hanging step or raise the timeout.';
    } else {
      verdict = 'rerun';
      advice = `First failure after a passing run, so it may be a flaky test or a temporary problem.${where}` +
        (setupLike ? ' It failed while setting up, which is often a temporary network or registry problem.' : '') +
        ` Re-run it once. If it fails again, the latest commit${lastDone.head_sha ? ` (${lastDone.head_sha.slice(0, 7)})` : ''} is the likely cause.`;
    }
    return { ...common, verdict, advice: advice + branchNote };
  }

  if (state === 'warning') {
    const c = lastDone.conclusion;
    return {
      ...common,
      verdict: c === 'action_required' ? 'investigate' : 'rerun',
      advice: (c === 'action_required'
        ? 'The last run is waiting for someone to approve it on GitHub (often a first-time contributor or a protected environment).'
        : c === 'cancelled'
          ? 'The last run was cancelled before it finished, so it proves nothing. Re-run it to get a real result.'
          : 'The last run went stale without finishing. Re-run it.') + branchNote,
    };
  }

  if (state === 'passing') {
    const old = days > 60
      ? ` It last ran ${days} days ago. GitHub can pause scheduled workflows in repositories with no recent activity, so check that it still triggers.`
      : '';
    const pending = inProgress ? ' A newer run is in progress.' : '';
    return { ...common, verdict: 'ok', advice: `The latest run passed.${old}${pending}` + branchNote };
  }

  return { ...common, verdict: 'investigate', advice: `The last run ended as "${lastDone.conclusion ?? 'unknown'}". Open it on GitHub to see why.` + branchNote };
}

const SEVERITY: WorkflowState[] = ['failing', 'warning', 'running', 'passing', 'unknown'];
export const worstState = (states: WorkflowState[]): WorkflowState =>
  SEVERITY.find((s) => states.includes(s)) ?? 'unknown';

// ---- API client + scan -----------------------------------------------------------

export class GithubApiError extends Error {
  constructor(message: string, readonly status: number, readonly fatal = false) { super(message); }
}

export interface GithubEvents {
  onRepo(repo: RepoReport): void;
  onRun(run: GithubRunInfo): void;
}

export class GithubScan {
  readonly repos = new Map<string, RepoReport>();
  readonly run: GithubRunInfo;

  private readonly abort = new AbortController();
  private stopRequested = false;
  private fatal?: GithubApiError;
  private jobLookups = 0;

  constructor(
    private readonly target: GithubTarget,
    private readonly opts: { maxRepos: number; includeForks: boolean; publicOnly?: boolean },
    private readonly events: GithubEvents,
    private readonly token = getToken(),
  ) {
    this.run = {
      status: 'running', target: target.repo ? `${target.owner}/${target.repo}` : target.owner,
      startedAt: Date.now(), skippedForks: 0, skippedArchived: 0, authenticated: !!token,
    };
  }

  async start(): Promise<void> {
    this.emitRun();
    try {
      const raw = await this.listRepos();
      for (const r of raw) {
        this.repos.set(r.full_name, {
          fullName: r.full_name, name: r.name, url: safeUrl(r.html_url), defaultBranch: r.default_branch,
          pushedAt: r.pushed_at, isFork: r.fork, archived: r.archived, status: 'pending', state: 'unknown', workflows: [],
        });
      }
      this.run.totalRepos = raw.length;
      this.emitRun();
      this.repos.forEach((r) => this.events.onRepo(r));

      const queue = [...this.repos.values()];
      const worker = async () => {
        while (!this.stopRequested && !this.fatal) {
          const next = queue.shift();
          if (!next) return;
          await this.scanRepo(next);
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));

      if (this.stopRequested) this.run.status = 'stopped';
      else if (this.fatal) { this.run.status = 'error'; this.run.error = this.fatal.message; }
      else this.run.status = 'finished';
    } catch (err) {
      if (this.stopRequested) this.run.status = 'stopped';
      else { this.run.status = 'error'; this.run.error = err instanceof Error ? err.message : String(err); }
    } finally {
      this.run.finishedAt = Date.now();
      this.emitRun();
    }
  }

  stop(): void {
    if (this.stopRequested) return;
    this.stopRequested = true;
    this.run.status = 'stopping';
    this.emitRun();
    this.abort.abort();
  }

  private async listRepos(): Promise<RawRepo[]> {
    const { owner, repo } = this.target;
    try {
      if (repo) {
        const one = await this.get<RawRepo>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
        if (this.opts.publicOnly && one.private === true) throw new GithubApiError(GUEST_PUBLIC_ONLY, 403);
        return [one];
      }

      const out: RawRepo[] = [];
      for (let page = 1; page <= MAX_PAGES && out.length < this.opts.maxRepos; page++) {
        const batch = await this.get<RawRepo[]>(`/users/${encodeURIComponent(owner)}/repos?per_page=100&sort=pushed&page=${page}`);
        for (const r of batch) {
          if (this.opts.publicOnly && r.private === true) continue;
          if (r.archived || r.disabled) { this.run.skippedArchived++; continue; }
          if (r.fork && !this.opts.includeForks) { this.run.skippedForks++; continue; }
          out.push(r);
        }
        if (batch.length < 100) break;
      }
      return out.slice(0, this.opts.maxRepos);
    } catch (err) {
      if (err instanceof GithubApiError && err.status === 404) {
        throw new GithubApiError(repo
          ? `Repository ${owner}/${repo} was not found. It may be private or misspelled.`
          : `No GitHub user or organisation named "${owner}" was found.`, 404);
      }
      throw err;
    }
  }

  private async scanRepo(rep: RepoReport): Promise<void> {
    rep.status = 'scanning';
    rep.step = 'Reading the repository’s workflow runs';
    this.events.onRepo(rep);
    try {
      const enc = rep.fullName.split('/').map(encodeURIComponent).join('/');
      const fetchRuns = async (branch?: string) =>
        (await this.get<{ workflow_runs: RawRun[] }>(
          `/repos/${enc}/actions/runs?per_page=100${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`,
        )).workflow_runs ?? [];

      let runs = await fetchRuns(rep.defaultBranch);
      let onDefault = true;
      if (runs.length === 0) { runs = await fetchRuns(); onDefault = false; }

      const groups = new Map<number, RawRun[]>();
      for (const r of runs) {
        const list = groups.get(r.workflow_id);
        if (list) list.push(r); else groups.set(r.workflow_id, [r]);
      }

      const workflows: WorkflowReport[] = [];
      rep.stepTotal = groups.size; rep.stepDone = 0;
      rep.step = groups.size ? `Checking ${groups.size} workflow${groups.size === 1 ? '' : 's'}` : 'No workflow runs found';
      this.events.onRepo(rep);
      for (const [id, wfRuns] of groups) {
        wfRuns.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
        let failedJobs: FailedJob[] = [];
        if (needsJobDetail(wfRuns) && this.jobLookups < MAX_JOB_LOOKUPS) {
          this.jobLookups++;
          failedJobs = await this.failedJobs(enc, latestFinished(wfRuns)!.id);
        }
        const first = wfRuns[0];
        workflows.push({
          id, name: first.name || first.path || `Workflow ${id}`, path: first.path ?? '',
          ...analyseWorkflow(wfRuns, failedJobs, onDefault, rep.defaultBranch),
        });
        rep.stepDone = workflows.length;
        this.events.onRepo(rep);
      }
      const order = (w: WorkflowReport) => SEVERITY.indexOf(w.state);
      workflows.sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));

      rep.workflows = workflows;
      rep.state = worstState(workflows.map((w) => w.state));
      rep.note = workflows.length === 0 ? 'No workflow runs found. The repository may not use GitHub Actions.' : undefined;
      rep.status = 'done';
      rep.step = undefined;
    } catch (err) {
      if (this.stopRequested) { rep.status = 'pending'; }
      else {
        rep.status = 'error';
        rep.error = err instanceof Error ? err.message : String(err);
        if (err instanceof GithubApiError && err.fatal) this.fatal = err;
      }
    }
    this.events.onRepo(rep);
  }

  /** Failure to read job details is not fatal: the verdict still works without it. */
  private async failedJobs(enc: string, runId: number): Promise<FailedJob[]> {
    try {
      const data = await this.get<{ jobs: RawJob[] }>(`/repos/${enc}/actions/runs/${runId}/jobs?per_page=50`);
      return (data.jobs ?? [])
        .filter((j) => j.conclusion === 'failure' || j.conclusion === 'timed_out')
        .map((j) => ({
          name: j.name,
          failedStep: j.steps?.find((s) => s.conclusion === 'failure' || s.conclusion === 'timed_out')?.name,
          url: safeUrl(j.html_url, ''),
        }));
    } catch (err) {
      if (err instanceof GithubApiError && err.fatal) throw err;
      return [];
    }
  }

  private async get<T>(path: string): Promise<T> {
    const res = await fetch(API + path, {
      signal: this.abort.signal,
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'Verity-QA',
        ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
      },
    });

    const remaining = res.headers.get('x-ratelimit-remaining');
    const limit = res.headers.get('x-ratelimit-limit');
    const reset = res.headers.get('x-ratelimit-reset');
    if (remaining !== null && limit !== null && reset !== null) {
      this.run.rateLimit = { remaining: Number(remaining), limit: Number(limit), resetAt: Number(reset) * 1000 };
      this.emitRun();
    }

    if (res.ok) return (await res.json()) as T;
    if (res.status === 401) throw new GithubApiError('GitHub rejected GITHUB_TOKEN (it may be wrong or expired).', 401, true);
    if (res.status === 429 || (res.status === 403 && remaining === '0')) {
      throw new GithubApiError(
        'GitHub rate limit reached. ' +
        (this.token ? '' : 'Without a token GitHub allows only 60 requests an hour for everyone using this site. The site owner can raise it to 5,000 by setting GITHUB_TOKEN.'),
        res.status, true,
      );
    }
    if (res.status === 404) throw new GithubApiError('Not found', 404);
    throw new GithubApiError(`GitHub returned HTTP ${res.status}`, res.status);
  }

  private emitRun(): void {
    this.events.onRun({ ...this.run });
  }
}
