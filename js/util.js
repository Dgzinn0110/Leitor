/* Utilidades puras compartilhadas. */
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export const esc = (s = '') => String(s ?? '').replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

export const today = () => new Date().toLocaleDateString('sv'); // AAAA-MM-DD local

export const fmtDate = (key) => {
  if (!key) return '';
  const [y, m, d] = key.split('-');
  return `${d}/${m}/${y}`;
};

export const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

/* Texto para busca: sem acentos e em minúsculas ("memoria" encontra "Memória"). */
export const fold = (s = '') => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = crypto.getRandomValues(new Uint8Array(1))[0];
    const v = c === 'x' ? (r & 0x0f) : ((r & 0x03) | 0x08);
    return v.toString(16);
  });
}

const SMALL_WORDS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'o', 'a', 'os', 'as', 'em', 'para', 'com', 'por', 'no', 'na']);

export function cleanTitle(raw = '') {
  const original = String(raw || '').replace(/\.pdf$/i, '');
  let s = original;
  s = s.replace(/\b[a-z0-9-]+\.(com|net|org|br|io|dev|app)\b/gi, ' ');
  s = s.replace(/[0-9a-f]{12,}/gi, ' ');
  s = s.replace(/[_]+/g, ' ');
  s = s.replace(/\s*[-–—]\s*/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  if (!s) return original;
  return s.split(' ').map((w, i) => {
    const lower = w.toLowerCase();
    if (i > 0 && SMALL_WORDS.has(lower)) return lower;
    return w.charAt(0).toUpperCase() + w.slice(1);
  }).join(' ');
}

const FILENAME_HINTS = /\.pdf$|[_]|[0-9a-f]{12,}|\.(com|net|org|br|io|dev|app)\b/i;

/* Nome amigável para exibição: limpa apenas nomes que parecem arquivos. */
export function displayName(book = {}) {
  const raw = typeof book === 'string' ? book : String(book?.name || '');
  return FILENAME_HINTS.test(raw) ? cleanTitle(raw) : raw;
}

export function initials(name = '') {
  const words = String(name).split(/\s+/).filter(w => w.length > 1 && !SMALL_WORDS.has(w.toLowerCase()));
  const picked = (words.length ? words : String(name).split(/\s+/)).slice(0, 2);
  return picked.map(w => (w[0] || '')).join('').toUpperCase() || '?';
}

const GRADIENTS = [
  ['#42BFDD', '#2F2963'],
  ['#BBE6E4', '#42BFDD'],
  ['#FF66B3', '#2F2963'],
  ['#2F2963', '#42BFDD'],
  ['#F0F6F6', '#BBE6E4'],
  ['#FF66B3', '#42BFDD'],
];

export function coverGradient(seed = '') {
  let n = 0;
  for (const ch of String(seed)) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  const [a, b] = GRADIENTS[n % GRADIENTS.length];
  return `linear-gradient(150deg, ${a}, ${b})`;
}

export function normalizeBook(book) {
  const b = { ...book };
  b.pages = Number(b.pages) || 0;
  b.page = Number(b.page) || 1;
  b.max = Number(b.max) || 0;
  b.log = b.log && typeof b.log === 'object' && !Array.isArray(b.log) ? { ...b.log } : {};
  b.highlights = Array.isArray(b.highlights) ? b.highlights.map(h => ({
    ...h,
    note: typeof h.note === 'string' ? h.note : '',
    rects: Array.isArray(h.rects) ? h.rects : [],
  })) : [];
  return b;
}

export const COLORS = {
  // as chaves são as gravadas no banco; os nomes seguem a paleta atual
  yellow: { label: 'Céu', hex: '#42BFDD', opacity: 0.42 },
  green: { label: 'Água', hex: '#BBE6E4', opacity: 0.9 },
  blue: { label: 'Índigo', hex: '#2F2963', opacity: 0.26 },
  pink: { label: 'Rosa', hex: '#FF66B3', opacity: 0.42 },
};

export const colorOf = (key) => COLORS[key] || COLORS.yellow;

export const pagePct = (book) => {
  if (!book || !book.pages) return 0;
  return clamp(Math.round((Number(book.max || 0) / book.pages) * 100), 0, 100);
};

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function greeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Bom dia';
  if (h < 18) return 'Boa tarde';
  return 'Boa noite';
}

export function userNameFromEmail(email = '') {
  const name = String(email).split('@')[0].replace(/[\d._+-]+/g, ' ').trim() || 'leitor';
  return name.split(/\s+/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}
