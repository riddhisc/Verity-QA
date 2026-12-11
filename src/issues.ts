/** Turns the browser's own "issues" (Chrome DevTools Issues panel) into one plain sentence. */
interface Issue { code: string; details: Record<string, any> }

const TITLES: Record<string, string> = {
  CookieIssue: 'Cookie problem',
  MixedContentIssue: 'Mixed content (a secure page loads something insecure)',
  BlockedByResponseIssue: 'A response was blocked by the browser',
  HeavyAdIssue: 'Heavy ad',
  ContentSecurityPolicyIssue: 'Content security policy blocked something',
  SharedArrayBufferIssue: 'SharedArrayBuffer problem',
  LowTextContrastIssue: 'Low text contrast',
  CorsIssue: 'Cross-origin (CORS) problem',
  AttributionReportingIssue: 'Attribution reporting problem',
  QuirksModeIssue: 'The page is in quirks mode',
  GenericIssue: 'Browser issue',
  DeprecationIssue: 'Deprecated feature in use',
  ClientHintIssue: 'Client hints problem',
  FederatedAuthRequestIssue: 'Sign-in request problem',
  BounceTrackingIssue: 'Bounce tracking',
  NavigatorUserAgentIssue: 'User agent problem',
};

const first = (...v: unknown[]) => v.find(x => typeof x === 'string' && x) as string | undefined;

export function describeIssue(issue: Issue): string {
  const d = issue.details ?? {};
  const title = TITLES[issue.code] ?? issue.code.replace(/Issue$/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
  const body = d.contentSecurityPolicyIssueDetails ?? d.mixedContentIssueDetails ?? d.cookieIssueDetails ?? d.corsIssueDetails
    ?? d.blockedByResponseIssueDetails ?? d.deprecationIssueDetails ?? d.genericIssueDetails ?? {};
  const bits = [
    first(body.violatedDirective) && `rule: ${body.violatedDirective}`,
    first(body.blockedURL, body.insecureURL, body.request?.url, body.cookieUrl) && `address: ${first(body.blockedURL, body.insecureURL, body.request?.url, body.cookieUrl)}`,
    first(body.cookie?.name) && `cookie: ${body.cookie.name}`,
    first(body.errorType, body.reason) && `reason: ${first(body.errorType, body.reason)}`,
    first(body.type) && `type: ${body.type}`,
    first(body.cookieWarningReasons?.join?.(', '), body.cookieExclusionReasons?.join?.(', ')) && `why: ${first(body.cookieWarningReasons?.join?.(', '), body.cookieExclusionReasons?.join?.(', '))}`,
    body.isReportOnly === true && 'report only',
  ].filter(Boolean);
  return bits.length ? `${title} (${bits.join('; ')})` : title;
}

/** The address the issue points at, when there is one. */
export function issueSource(issue: Issue): string | undefined {
  const b = Object.values(issue.details ?? {})[0] as any;
  return first(b?.sourceCodeLocation?.url, b?.insecureURL, b?.mainResourceURL) || undefined;
}
