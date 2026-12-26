import { esc } from './util.js';

let configured = false;

function ensure() {
  if (configured) return;
  configured = true;
  try {
    window.marked?.setOptions?.({ gfm: true, breaks: true });
    window.DOMPurify?.addHook?.('afterSanitizeAttributes', node => {
      if (node.tagName === 'A') {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    });
  } catch { /* ignore */ }
}

export function renderMarkdown(src = '') {
  const text = String(src || '');
  if (!text.trim()) return '';
  if (!window.marked || !window.DOMPurify) return `<p>${esc(text)}</p>`;
  ensure();
  try {
    const html = window.marked.parse(text);
    return window.DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select'],
      FORBID_ATTR: ['style'],
    });
  } catch {
    return `<p>${esc(text)}</p>`;
  }
}

export function plainMarkdown(src = '') {
  return String(src || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[#>*\s-]+/gm, '')
    .replace(/^\[[ x]\]\s*/gim, '')
    .replace(/[*_~]/g, '')
    .replace(/\s*\n\s*/g, ' · ')
    .replace(/(?:·\s*){2,}/g, '· ')
    .replace(/\s+/g, ' ')
    .trim();
}
