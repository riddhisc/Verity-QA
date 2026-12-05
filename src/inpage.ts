// Code that runs inside the website, shared by the recorder and the page reader.
// Kept as plain text so it behaves the same however the tool is started.
export const HELPERS = `
window.__st = window.__st || {
  selector(el) {
    const unique = s => { try { return document.querySelectorAll(s).length === 1; } catch { return false; } };
    for (const attr of ['data-testid', 'id', 'name', 'aria-label']) {
      const v = el.getAttribute(attr);
      if (!v) continue;
      const s = attr === 'id' ? '#' + CSS.escape(v) : el.tagName.toLowerCase() + '[' + attr + '="' + CSS.escape(v) + '"]';
      if (unique(s)) return s;
    }
    const parts = [];
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      const same = Array.from(n.parentElement.children).filter(s => s.tagName === n.tagName);
      parts.unshift(n.tagName.toLowerCase() + ':nth-of-type(' + (same.indexOf(n) + 1) + ')');
      const s = parts.join(' > ');
      if (unique(s)) return s;
    }
    return 'html > ' + parts.join(' > ');
  },
  label(el) {
    const own = el.tagName === 'SELECT' ? '' : el.innerText;
    const button = ['button', 'submit', 'reset'].includes(el.type) ? el.value : '';
    return String(own || el.getAttribute('aria-label') || (el.labels && el.labels[0] && el.labels[0].innerText) || button ||
      el.placeholder || el.name || el.id || el.tagName.toLowerCase()).trim().replace(/\\s+/g, ' ').slice(0, 60);
  },
};
`;
