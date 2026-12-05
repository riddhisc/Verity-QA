import type { PerfReport, ResourceTiming, SpeedRating } from '../shared/types';

// Load-time thresholds (wall-clock time until the browser "load" event).
export const FAST_MS = 1_000;
export const SLOW_MS = 3_000; // warning
export const VERY_SLOW_MS = 10_000; // warning, strongly worded
export const CRITICAL_MS = 60_000; // failed: effectively unusable

export function rateLoad(ms: number): SpeedRating {
  if (ms >= CRITICAL_MS) return 'critical';
  if (ms >= VERY_SLOW_MS) return 'very-slow';
  if (ms >= SLOW_MS) return 'slow';
  if (ms >= FAST_MS) return 'ok';
  return 'fast';
}

export function fmtSeconds(ms: number): string {
  if (ms >= 60_000) return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
  return `${(ms / 1000).toFixed(1)} s`;
}

const fmtBytes = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);

function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    const text = `${u.host}${u.pathname}${u.search}`;
    return text.length > 70 ? `${text.slice(0, 67)}…` : text;
  } catch {
    return url.slice(0, 70);
  }
}

/** Values from the browser's Performance API; null when unavailable. */
export interface PerfSample {
  ttfb: number | null;
  dcl: number | null;
  fcp: number | null;
  lcp: number | null;
}

export interface PerfInput {
  loadMs: number;
  timedOut: boolean;
  sample?: PerfSample;
  resources: ResourceTiming[];
  failedCount: number;
}

const num = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : undefined);

export function buildPerfReport(input: PerfInput): PerfReport {
  const { resources, sample } = input;
  const slowestRequests = resources
    .filter((r) => r.durationMs !== undefined)
    .sort((a, b) => b.durationMs! - a.durationMs!)
    .slice(0, 5);
  const largestResources = resources
    .filter((r) => (r.sizeBytes ?? 0) > 0)
    .sort((a, b) => b.sizeBytes! - a.sizeBytes!)
    .slice(0, 5);

  const report: PerfReport = {
    loadMs: input.loadMs,
    rating: input.timedOut ? 'critical' : rateLoad(input.loadMs),
    ttfbMs: num(sample?.ttfb),
    domContentLoadedMs: num(sample?.dcl),
    fcpMs: num(sample?.fcp),
    lcpMs: num(sample?.lcp),
    requestCount: resources.length + input.failedCount,
    transferBytes: resources.reduce((sum, r) => sum + (r.sizeBytes ?? 0), 0),
    slowestRequests,
    largestResources,
    suggestions: [],
    timedOut: input.timedOut || undefined,
  };
  report.suggestions = suggest(report);
  return report;
}

/** Rule-based advice derived from the measurements. These are likely causes, not proof. */
export function suggest(r: PerfReport): string[] {
  const tips: string[] = [];

  if (r.timedOut) {
    tips.push(
      `The page had not finished loading after ${fmtSeconds(r.loadMs)}. Look for a request that never completes: a hanging API call, an endless redirect, or a blocked third-party script.`,
    );
  }
  if (r.ttfbMs !== undefined && r.ttfbMs > 800) {
    tips.push(
      `The server took ${fmtSeconds(r.ttfbMs)} to start answering${r.ttfbMs > 1800 ? ', which is very slow' : ''}. Check slow database queries or backend work, add caching, or review hosting capacity. Aim for under 0.8 s.`,
    );
  }

  const slowReqs = r.slowestRequests.filter((q) => (q.durationMs ?? 0) >= 2_000);
  if (slowReqs.length > 0) {
    const top = slowReqs[0];
    tips.push(
      `${slowReqs.length} request${slowReqs.length === 1 ? '' : 's'} took over 2 s. The slowest is ${shortUrl(top.url)} (${fmtSeconds(top.durationMs!)}, ${top.resourceType}${top.external ? ', third-party' : ''}). ` +
        (top.external
          ? 'Load third-party scripts asynchronously, or remove them if they are not essential.'
          : ['fetch', 'xhr', 'document'].includes(top.resourceType)
            ? 'Speed up or cache that endpoint, and avoid making the page wait for it.'
            : 'Check why this file is slow to serve: its size, slow storage, or no CDN or caching.'),
    );
  }

  const bigImages = r.largestResources.filter((q) => q.resourceType === 'image' && (q.sizeBytes ?? 0) >= 300 * 1024);
  if (bigImages.length > 0) {
    tips.push(
      `Large image${bigImages.length === 1 ? '' : 's'}: ${shortUrl(bigImages[0].url)} is ${fmtBytes(bigImages[0].sizeBytes!)}. Resize to the displayed size, compress, use WebP or AVIF, and lazy-load images below the fold.`,
    );
  }
  const bigScripts = r.largestResources.filter((q) => q.resourceType === 'script' && (q.sizeBytes ?? 0) >= 500 * 1024);
  if (bigScripts.length > 0) {
    tips.push(
      `Large JavaScript: ${shortUrl(bigScripts[0].url)} is ${fmtBytes(bigScripts[0].sizeBytes!)}. Split the bundle, remove unused code, and make sure gzip or Brotli compression is on.`,
    );
  }
  const bigOther = r.largestResources.filter(
    (q) => !['image', 'script'].includes(q.resourceType) && (q.sizeBytes ?? 0) >= 1024 * 1024,
  );
  if (bigOther.length > 0) {
    tips.push(`Large download: ${shortUrl(bigOther[0].url)} is ${fmtBytes(bigOther[0].sizeBytes!)}. Compress it or load it only when needed.`);
  }

  if (r.transferBytes >= 3 * 1_048_576) {
    tips.push(`The page downloads ${fmtBytes(r.transferBytes)} in total. Try to stay under about 2 MB.`);
  }
  if (r.requestCount > 100) {
    tips.push(`The page makes ${r.requestCount} requests. Combine files, remove unused ones, and lazy-load what is not needed immediately.`);
  }
  if (r.lcpMs !== undefined && r.lcpMs > 2_500) {
    tips.push(
      `The main content appeared after ${fmtSeconds(r.lcpMs)}. Optimise or preload the largest image or text block, and reduce scripts and styles that block rendering. Aim for under 2.5 s.`,
    );
  } else if (r.fcpMs !== undefined && r.fcpMs > 3_000) {
    tips.push(`Nothing was visible for ${fmtSeconds(r.fcpMs)}. Reduce render-blocking CSS and JavaScript.`);
  }

  if (tips.length === 0 && (r.rating === 'slow' || r.rating === 'very-slow' || r.rating === 'critical')) {
    tips.push(
      'No single cause stood out. Check for long-running JavaScript at startup or API calls that run one after another. The browser DevTools Performance tab will show where the time goes.',
    );
  }
  return tips;
}
