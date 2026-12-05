// Types shared by the server and the React client.

export type PageStatus = 'pending' | 'testing' | 'passed' | 'warning' | 'failed';
export type RunStatus = 'idle' | 'running' | 'stopping' | 'finished' | 'stopped' | 'error';

export interface Settings {
  maxPages: number;
  maxDepth: number;
}

export interface ConsoleIssue {
  text: string;
  source?: string;
}

export interface ExceptionIssue {
  message: string;
  stack?: string;
}

export interface NetworkIssue {
  url: string;
  method: string;
  resourceType: string;
  /** HTTP status when the server answered with >= 400 */
  status?: number;
  /** Browser error text when the request never completed (e.g. net::ERR_CONNECTION_REFUSED) */
  error?: string;
  external: boolean;
}

export type SpeedRating = 'fast' | 'ok' | 'slow' | 'very-slow' | 'critical';

export interface ResourceTiming {
  url: string;
  resourceType: string;
  /** Time from request start until the response finished */
  durationMs?: number;
  sizeBytes?: number;
  external: boolean;
}

export interface PerfReport {
  /** Wall-clock time until the browser "load" event (or until the timeout) */
  loadMs: number;
  rating: SpeedRating;
  /** Time until the server started answering (time to first byte) */
  ttfbMs?: number;
  domContentLoadedMs?: number;
  /** First contentful paint: when something first appears on screen */
  fcpMs?: number;
  /** Largest contentful paint: when the main content has appeared */
  lcpMs?: number;
  requestCount: number;
  transferBytes: number;
  slowestRequests: ResourceTiming[];
  largestResources: ResourceTiming[];
  /** Plain-language advice on how to make the page faster */
  suggestions: string[];
  timedOut?: boolean;
}

export interface PageRecord {
  id: number;
  url: string;
  /** Set when the browser ended up on a different URL (redirect, client-side rewrite) */
  finalUrl?: string;
  depth: number;
  foundOn?: string;
  status: PageStatus;
  httpStatus?: number;
  loadTimeMs?: number;
  consoleErrors: ConsoleIssue[];
  exceptions: ExceptionIssue[];
  failedRequests: NetworkIssue[];
  /** Human-readable explanation for a warning/failed status */
  reasons: string[];
  navigationError?: string;
  perf?: PerfReport;
  testedAt?: number;
}

export interface SkipStats {
  /** Times an already-known URL was found again */
  duplicate: number;
  /** Unique URLs, counted once each */
  external: number;
  download: number;
  depth: number;
  limit: number;
}

export interface RunInfo {
  status: RunStatus;
  startUrl?: string;
  settings?: Settings;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
  skipped: SkipStats;
}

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

export type ClientMessage =
  | { type: 'start'; url: string; maxPages: number; maxDepth: number }
  | { type: 'stop' }
  | { type: 'ghStart'; input: string; maxRepos: number; includeForks: boolean }
  | { type: 'ghStop' };

export type ServerMessage =
  | { type: 'snapshot'; run: RunInfo; pages: PageRecord[] }
  | { type: 'run'; run: RunInfo }
  | { type: 'page'; page: PageRecord }
  | { type: 'pageRemoved'; id: number }
  | { type: 'error'; message: string }
  | { type: 'ghSnapshot'; run: GithubRunInfo; repos: RepoReport[] }
  | { type: 'ghRun'; run: GithubRunInfo }
  | { type: 'ghRepo'; repo: RepoReport }
  | { type: 'ghError'; message: string };
