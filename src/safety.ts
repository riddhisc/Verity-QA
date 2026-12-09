// Words that suggest an action changes data, money or the account. Skipped in every mode.
const RISKY_WORDS = [
  'delete[sd]?', 'trash', 'remove[sd]?', 'destroy', 'erase', 'pay', 'payments?', 'buy', 'purchase', 'checkout', 'check out', 'send', 'log ?out', 'sign ?out',
  'unsubscribe', 'deactivate',
  'cancel', 'reset', 'clear all', 'archive', 'disable', 'revoke', 'withdraw', 'transfer', 'order', 'place order', 'publish', 'subscribe', 'donate',
  'confirm purchase', 'approve', 'reject', 'ban', 'block', 'terminate', 'close account',
  // The most dangerous words in a few other languages.
  'eliminar', 'borrar', 'pagar', 'comprar', 'enviar', 'supprimer', 'payer', 'acheter', 'envoyer', 'löschen', 'bezahlen', 'kaufen', 'senden', 'excluir',
];
const RISKY = new RegExp(`(?<![\\p{L}\\p{N}])(${RISKY_WORDS.join('|')})(?![\\p{L}\\p{N}])`, 'iu');

export function isRisky(...texts: (string | null | undefined)[]): boolean {
  // Split camelCase and separators so "btnDelete" and "sign_out" are recognised.
  return texts.some(t => !!t && RISKY.test(t.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-/.?=&#]+/g, ' ')));
}

/**
 * True when the text matches the pattern, where * stands for any characters.
 * It walks both strings once and remembers only the last *, so a rule with many wildcards cannot make it slow.
 */
export function globMatch(pattern: string, text: string): boolean {
  let p = 0, t = 0, star = -1, resume = 0;
  while (t < text.length) {
    if (p < pattern.length && pattern[p] === '*') { star = p++; resume = t; }
    else if (p < pattern.length && pattern[p] === text[t]) { p++; t++; }
    else if (star >= 0) { p = star + 1; t = ++resume; }
    else return false;
  }
  while (p < pattern.length && pattern[p] === '*') p++;
  return p === pattern.length;
}

/** A rule is a path prefix such as /admin, and may contain * wildcards. */
export function isIgnoredPath(url: URL, rules: string[]): boolean {
  const path = url.pathname + url.search + url.hash;
  // A prefix match is a full match with a * on the end. Several * in a row mean the same as one.
  return rules.some(rule => globMatch(rule.replace(/\*+/g, '*') + '*', path));
}
