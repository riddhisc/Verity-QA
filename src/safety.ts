// Words that suggest an action changes data, money or the account. Skipped in every mode.
const RISKY = /\b(delete[sd]?|remove[sd]?|destroy|erase|pay|payments?|buy|purchase|checkout|check out|send|log ?out|sign ?out|unsubscribe|deactivate)\b/i;

export function isRisky(...texts: (string | null | undefined)[]): boolean {
  // Split camelCase and separators so "btnDelete" and "sign_out" are recognised.
  return texts.some(t => !!t && RISKY.test(t.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-/.?=&#]+/g, ' ')));
}

/** A rule is a path prefix such as /admin, and may contain * wildcards. */
export function isIgnoredPath(url: URL, rules: string[]): boolean {
  const path = url.pathname + url.search + url.hash;
  return rules.some(rule => {
    const pattern = rule.split('*').map(p => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    return new RegExp('^' + pattern).test(path);
  });
}
