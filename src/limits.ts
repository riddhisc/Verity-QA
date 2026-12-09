// Fair-use limits so one person cannot use up the server. Counts live in memory and reset when the server restarts.
const env = (name: string, fallback: number) => Math.max(1, Number(process.env[name] ?? fallback) || fallback);

export const GUEST = {
  dailyRuns: env('SITETESTER_GUEST_DAILY_RUNS', 10),
  maxPages: env('SITETESTER_GUEST_MAX_PAGES', 15),
  maxDepth: 2,
  maxElements: env('SITETESTER_GUEST_MAX_ELEMENTS', 15),
  maxViewports: 2,
  maxMinutes: env('SITETESTER_GUEST_MAX_MINUTES', 5),
  maxProjects: 10,
  githubMaxRepos: env('SITETESTER_GUEST_GITHUB_REPOS', 10),
  githubDailyScans: env('SITETESTER_GUEST_GITHUB_SCANS', 5),
};
const MAX_CONCURRENT = env('SITETESTER_MAX_CONCURRENT', 2);

let active = 0;
const history = new Map<string, number[]>();

/** Reserves a place for one test. Call the returned function when the test ends. */
export type Release = (() => void) & { refund: () => void };
export function acquire(person: string, guest: boolean): Release {
  const now = Date.now();
  const recent = (history.get(person) ?? []).filter(t => now - t < 864e5);
  if (guest && recent.length >= GUEST.dailyRuns) {
    throw new Error(`You have used your ${GUEST.dailyRuns} tests for today. Try again tomorrow.`);
  }
  if (active >= MAX_CONCURRENT) throw new Error('The server is busy with other tests. Try again in a minute.');
  history.set(person, [...recent, now]);
  active++;
  let done = false;
  const release = (() => { if (!done) { done = true; active--; } }) as Release;
  // A test that never started (for example, the address was refused) must not use up the daily allowance.
  release.refund = () => {
    if (done) return; // already finished or refunded
    release();
    const list = history.get(person) ?? [];
    const at = list.lastIndexOf(now);
    if (at >= 0) history.set(person, [...list.slice(0, at), ...list.slice(at + 1)]);
  };
  return release;
}

const scans = new Map<string, number[]>();
/** Counts one GitHub workflow scan against a guest's daily allowance. */
export function useScan(person: string) {
  const now = Date.now();
  const recent = (scans.get(person) ?? []).filter(t => now - t < 864e5);
  if (recent.length >= GUEST.githubDailyScans) throw new Error(`You have used your ${GUEST.githubDailyScans} GitHub scans for today. Try again tomorrow.`);
  scans.set(person, [...recent, now]);
}
