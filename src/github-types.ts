// ---- GitHub Actions scan ---------------------------------------------------

/** Maps onto the same colours as page status: passing=green, failing=red, warning=amber, running=blue, unknown=grey */
export type WorkflowState = 'passing' | 'failing' | 'warning' | 'running' | 'unknown';
export type WorkflowVerdict = 'ok' | 'rerun' | 'fix' | 'investigate' | 'wait' | 'none';

export interface WorkflowRunSummary {
  id: number;
  status: string;
  conclusion: string | null;
  branch: string;
  event: string;
  createdAt: string;
  url: string;
  attempt: number;
  title?: string;
  sha?: string;
  actor?: string;
}

export interface FailedJob {
  name: string;
  failedStep?: string;
  url?: string;
}

export interface WorkflowReport {
  id: number;
  name: string;
  path: string;
  state: WorkflowState;
  verdict: WorkflowVerdict;
  /** Plain-language explanation of what to do */
  advice: string;
  /** The run the verdict is based on (latest finished run) */
  latest: WorkflowRunSummary;
  /** Newest first */
  recent: WorkflowRunSummary[];
  /** False when the repo had no runs on its default branch and the latest run of any branch was used */
  onDefaultBranch: boolean;
  inProgress: boolean;
  consecutiveFailures: number;
  failedJobs: FailedJob[];
  daysSinceLastRun: number;
}

export interface RepoReport {
  fullName: string;
  name: string;
  url: string;
  defaultBranch: string;
  pushedAt?: string;
  isFork: boolean;
  archived: boolean;
  status: 'pending' | 'scanning' | 'done' | 'error';
  state: WorkflowState;
  workflows: WorkflowReport[];
  error?: string;
  note?: string;
  /** What is being read right now, in plain words, and how far along it is. Only while status is 'scanning'. */
  step?: string;
  stepDone?: number;
  stepTotal?: number;
}

export interface GithubRunInfo {
  status: 'idle' | 'running' | 'stopping' | 'finished' | 'stopped' | 'error';
  target?: string;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
  totalRepos?: number;
  skippedForks: number;
  skippedArchived: number;
  /** True when the server has a GITHUB_TOKEN (the token itself never leaves the server) */
  authenticated: boolean;
  rateLimit?: { remaining: number; limit: number; resetAt: number };
}

