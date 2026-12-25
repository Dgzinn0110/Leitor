import { $, esc, COLORS, colorOf, plural, displayName, fold } from './util.js';
import { state, bookById, replaceBook } from './state.js';
import { stageHighlight, stageRemoval, saveDraft } from './drafts.js';
import { emptyState, confirmModal, toast } from './ui.js';
import { renderMarkdown } from './markdown.js';
import { openNoteEditor } from './note-editor.js';

let bookId = 'all';
const colors = new Set();
let onlyNotes = false;
let search = '';

export function init() {
  $('#notesBook').addEventListener('change', e => {
    bookId = e.target.value;
    renderList();
  });
  $('#notesOnly').addEventListener('change', e => {
    onlyNotes = e.target.checked;
    renderList();
  });
  $('#notesSearch').addEventListener('input', e => {
    search = fold(e.target.value.trim());
    renderList();
  });
  $('#notesColors').addEventListener('click', e => {
    const btn = e.target.closest('[data-color]');
    if (!btn) return;
    const key = btn.dataset.color;
    if (colors.has(key)) colors.delete(key); else colors.add(key);
    renderColors();
    renderList();
  });
  $('#notesList').addEventListener('click', async e => {
    if (e.target.closest('[data-go-lib]')) { location.hash = '#/library'; return; }
    const card = e.target.closest('.note-card');
    if (!card) return;
    const book = state.books.find(b => b.id === card.dataset.book);
    const h = book?.highlights.find(x => x.id === card.dataset.id);
    if (!book || !h) return;
    const more = e.target.closest('[data-more]');
    if (more) {
      const open = card.classList.toggle('expanded');
      more.textContent = open ? 'Ver menos' : 'Ver tudo';
      more.setAttribute('aria-expanded', String(open));
      return;
    }
    if (e.target.closest('[data-edit]')) { editNote(book, h); return; }
    if (e.target.closest('[data-jump]')) { location.hash = `#/read/${book.id}/${h.page}`; return; }
    if (e.target.closest('[data-del]')) { await removeHighlight(book, h); }
  });
}

function renderColors() {
  $('#notesColors').innerHTML = Object.entries(COLORS).map(([key, c]) => `
    <button type="button" data-color="${key}" class="${colors.has(key) ? 'active' : ''}"
      style="background:${c.hex}" title="${c.label}" aria-label="Filtrar ${c.label}"
      aria-pressed="${colors.has(key)}"></button>`).join('');
}

function renderBookSelect() {
  const sel = $('#notesBook');
  if (bookId !== 'all' && !state.books.some(b => b.id === bookId)) bookId = 'all';
  sel.innerHTML = '<option value="all">Todos os livros</option>' + state.books
    .map(b => `<option value="${b.id}">${esc(displayName(b))}</option>`).join('');
  sel.value = bookId;
}

function entries() {
  const out = [];
  for (const book of state.books) {
    if (bookId !== 'all' && book.id !== bookId) continue;
    for (const h of book.highlights || []) {
      if (colors.size && !colors.has(h.color)) continue;
      if (onlyNotes && !(h.note || '').trim()) continue;
      if (search) {
        const hay = fold(`${book.name} ${displayName(book)} ${h.text || ''} ${h.note || ''}`);
        if (!hay.includes(search)) continue;
      }
      out.push({ book, h });
    }
  }
  return out.sort((a, b) => displayName(a.book).localeCompare(displayName(b.book), 'pt-BR') || (a.h.page || 0) - (b.h.page || 0));
}

/* O livro pode ter sido recarregado enquanto o modal estava aberto. */
const current = (book) => bookById(book.id) || book;

function editNote(book, h) {
  openNoteEditor(h, async (note) => {
    const live = current(book);
    const target = live.highlights.find(x => x.id === h.id);
    if (!target) throw new Error('este grifo não existe mais');
    target.note = note;
    target.updated = new Date().toISOString();
    stageHighlight(live, target);
    replaceBook(live);
    renderList();
    if (await saveDraft(live)) toast(note ? 'Anotação salva.' : 'Anotação removida.', 'success');
  });
}

async function removeHighlight(book, h) {
  const ok = await confirmModal({
    title: 'Remover grifo',
    message: `Remover o grifo da página ${h.page}${(h.note || '').trim() ? ' e a anotação ligada a ele' : ''}?`,
    confirmText: 'Remover',
    danger: true,
  });
  if (!ok) return;
  const live = current(book);
  live.highlights = live.highlights.filter(x => x.id !== h.id);
  stageRemoval(live, h.id);
  replaceBook(live);
  renderList();
  if (await saveDraft(live)) toast('Grifo removido.', 'success');
}

function renderList() {
  const list = $('#notesList');
  const all = state.books.reduce((n, b) => n + b.highlights.length, 0);
  const notes = state.books.reduce((n, b) => n + b.highlights.filter(h => (h.note || '').trim()).length, 0);
  $('#notesSub').textContent = all
    ? `${plural(all, 'grifo', 'grifos')} · ${plural(notes, 'nota', 'notas')}`
    : 'Seus grifos e anotações aparecem aqui.';

  if (!state.books.length) {
    list.innerHTML = emptyState({
      title: 'Nada para anotar ainda',
      text: 'Adicione um livro à biblioteca para começar a grifar e escrever anotações.',
      action: '<button class="btn primary" data-go-lib>Ir para a biblioteca</button>',
      icon: 'i-book',
    });
    return;
  }

  const rows = entries();
  if (!rows.length) {
    const filtered = bookId !== 'all' || colors.size || onlyNotes || search;
    list.innerHTML = emptyState({
      title: filtered ? 'Nada encontrado' : 'Nenhum grifo ainda',
      text: filtered
        ? 'Ajuste os filtros ou limpe a busca para ver seus grifos.'
        : 'Abra um livro, selecione um texto e escolha uma cor para criar seu primeiro grifo.',
      action: filtered ? '' : '<button class="btn primary" data-go-lib>Ir para a biblioteca</button>',
      icon: filtered ? 'i-search' : 'i-note',
    });
    return;
  }

  list.innerHTML = rows.map(({ book, h }) => {
    const c = colorOf(h.color);
    const note = (h.note || '').trim();
    return `<article class="note-card" style="--accent:${c.hex}" data-book="${book.id}" data-id="${h.id}">
      <div class="note-head">
        <span class="note-book" title="${esc(displayName(book))}"><b>${esc(displayName(book))}</b></span>
        <span class="note-page">p. ${h.page}</span>
      </div>
      <blockquote class="note-quote">${esc(h.text || '')}</blockquote>
      ${note ? `<div class="note-md md-body">${renderMarkdown(note)}</div><button class="note-more" data-more aria-expanded="false" hidden>Ver tudo</button>` : ''}
      <div class="note-actions">
        <button class="btn ghost" data-edit><svg class="icon"><use href="#i-note"/></svg> ${note ? 'Editar nota' : 'Anotar'}</button>
        <button class="btn ghost" data-jump>Ir para página</button>
        <span class="spacer"></span>
        <button class="icon-btn" data-del title="Remover grifo" aria-label="Remover grifo"><svg class="icon"><use href="#i-trash"/></svg></button>
      </div>
    </article>`;
  }).join('');

  // só as notas que não cabem no cartão ganham o esmaecido e o "Ver tudo"
  list.querySelectorAll('.note-md').forEach(el => {
    if (el.scrollHeight <= el.clientHeight + 2) return;
    el.classList.add('clamped');
    el.nextElementSibling.hidden = false;
  });
}

export function render() {
  renderBookSelect();
  renderColors();
  renderList();
}
