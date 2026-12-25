/* Rascunhos locais: toda mudança de progresso ou grifo é gravada antes no
   navegador e só sai daqui quando o Supabase confirma. Assim nada se perde
   se a conexão cair ou a aba for fechada no meio do salvamento. */
import { updateBook } from './supabase.js';
import { uuid } from './util.js';
import { toast } from './ui.js';

const PREFIX = 'leitor:draft:';
const memory = new Map(); // usado quando o localStorage não está disponível

function read(id) {
  try {
    const raw = localStorage.getItem(PREFIX + id);
    if (raw) return JSON.parse(raw);
  } catch { /* cai na memória */ }
  return memory.get(id) || null;
}

function stage(book, change) {
  let draft = read(book.id);
  if (!draft || draft.file !== book.file_path) {
    draft = { file: book.file_path, progress: null, changed: {}, removed: [] };
  }
  change(draft);
  draft.version = uuid();
  try {
    localStorage.setItem(PREFIX + book.id, JSON.stringify(draft));
    memory.delete(book.id);
  } catch {
    // sem espaço: remove a cópia antiga para ela não esconder a da memória
    try { localStorage.removeItem(PREFIX + book.id); } catch { /* ignore */ }
    memory.set(book.id, draft);
  }
}

export function clearDraft(id) {
  memory.delete(id);
  try { localStorage.removeItem(PREFIX + id); } catch { /* ignore */ }
}

export function stageProgress(book) {
  stage(book, d => { d.progress = { page: book.page, max: book.max, log: book.log }; });
}

export function stageHighlight(book, h) {
  stage(book, d => { d.changed[h.id] = h; });
}

export function stageRemoval(book, id) {
  stage(book, d => {
    delete d.changed[id];
    if (!d.removed.includes(id)) d.removed.push(id);
  });
}

/* Reaplica sobre o livro vindo do servidor o que ainda não foi confirmado. */
export function applyDraft(book) {
  const d = read(book.id);
  if (!d) return book;
  // O PDF foi regravado depois do rascunho: a numeração das páginas mudou.
  if (d.file !== book.file_path) { clearDraft(book.id); return book; }

  if (d.progress) {
    book.page = d.progress.page;
    book.max = Math.max(book.max, d.progress.max);
    for (const [day, n] of Object.entries(d.progress.log || {})) {
      book.log[day] = Math.max(Number(book.log[day]) || 0, Number(n) || 0);
    }
  }
  book.highlights = book.highlights.filter(h => !d.removed.includes(h.id));
  for (const h of Object.values(d.changed)) {
    const i = book.highlights.findIndex(x => x.id === h.id);
    if (i < 0) book.highlights.push(h);
    else if ((h.updated || '') >= (book.highlights[i].updated || '')) book.highlights[i] = h;
  }
  return book;
}

/* Uma gravação por vez, para uma resposta atrasada não sobrescrever a mais nova. */
let queue = Promise.resolve();

export function pushDraft(book) {
  const job = queue.then(async () => {
    const d = read(book.id);
    if (!d) return;
    const patch = {};
    if (d.progress) Object.assign(patch, { page: book.page, max: book.max, log: book.log });
    if (d.removed.length || Object.keys(d.changed).length) patch.highlights = book.highlights;
    await updateBook(book.id, patch);
    if (read(book.id)?.version === d.version) clearDraft(book.id);
  });
  queue = job.catch(() => {});
  return job;
}

let warned = false;

/* Envia e avisa uma única vez enquanto a falha persistir. */
export async function saveDraft(book) {
  try {
    await pushDraft(book);
    warned = false;
    return true;
  } catch (err) {
    if (!warned) {
      toast(`Não consegui salvar na nuvem (${err.message || err}). Está guardado neste aparelho e será enviado depois.`, 'error');
    }
    warned = true;
    return false;
  }
}

export function syncDrafts(books) {
  for (const book of books) if (read(book.id)) saveDraft(book);
}
