import { $, $$, esc, initials, coverGradient, pagePct, plural, displayName } from './util.js';
import { state, refreshBooks, forgetBook } from './state.js';
import { deleteBook, removePdf } from './supabase.js';
import { getCover, queueCover, deleteCover } from './covers.js';
import { addPdfFlow } from './upload.js';
import { emptyState, confirmModal, toast, busy, unbusy } from './ui.js';

let query = '';
let sort = 'recent';
let coverIO = null;

export function init() {
  $('#libAdd')?.addEventListener('click', async () => {
    const id = await addPdfFlow($('#sideAdd'));
    if (id) render();
  });
  $('#libSearch').addEventListener('input', e => {
    query = e.target.value.trim();
    renderGrid();
  });
  $('#libSort').addEventListener('change', e => {
    sort = e.target.value;
    renderGrid();
  });
  $('#libGrid').addEventListener('click', async e => {
    const add = e.target.closest('[data-add]');
    if (add) {
      const id = await addPdfFlow($('#sideAdd'));
      if (id) render();
      return;
    }
    const open = e.target.closest('[data-open]');
    if (open) { location.hash = `#/read/${open.dataset.open}`; return; }
    const pages = e.target.closest('[data-pages]');
    if (pages) { location.hash = `#/pages/${pages.dataset.pages}`; return; }
    const del = e.target.closest('[data-del]');
    if (del) {
      const book = state.books.find(b => b.id === del.dataset.del);
      if (book) await removeBook(book);
    }
  });
}

function filtered() {
  const q = query.toLowerCase();
  const list = q ? state.books.filter(b => `${b.name} ${displayName(b)}`.toLowerCase().includes(q)) : [...state.books];
  return list.sort((a, b) => {
    if (sort === 'title') return displayName(a).localeCompare(displayName(b), 'pt-BR');
    if (sort === 'progress') return pagePct(b) - pagePct(a);
    return new Date(b.added) - new Date(a.added);
  });
}

async function removeBook(book) {
  const ok = await confirmModal({
    title: 'Remover livro',
    message: `Remover <strong>${esc(displayName(book))}</strong>, o progresso e os grifos? O PDF também será apagado do armazenamento.`,
    confirmText: 'Remover',
    danger: true,
  });
  if (!ok) return;
  busy('Removendo livro…');
  try {
    await deleteBook(book.id);
    await deleteCover(book).catch(() => {});
    await removePdf(book.file_path).catch(() => toast('O PDF não pôde ser apagado do armazenamento.', 'error'));
    forgetBook(book.id);
    await refreshBooks();
    render();
    toast('Livro removido.', 'success');
  } catch (err) {
    toast('Não consegui remover: ' + (err.message || err), 'error');
  } finally {
    unbusy();
  }
}

function observeCovers() {
  coverIO?.disconnect();
  coverIO = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const btn = entry.target;
      coverIO.unobserve(btn);
      const book = state.books.find(b => b.id === btn.dataset.open);
      if (!book) continue;
      const img = btn.querySelector('img');
      const apply = (url) => {
        if (!url || !document.body.contains(img)) return;
        img.src = url;
        img.classList.add('loaded');
        const fb = btn.querySelector('.cover-fallback');
        if (fb) fb.style.opacity = '0';
      };
      getCover(book).then(url => {
        if (url) apply(url);
        else queueCover(book, apply);
      });
    }
  }, { root: null, rootMargin: '250px' });
  $$('.book-cover', $('#libGrid')).forEach(el => coverIO.observe(el));
}

function renderGrid() {
  const grid = $('#libGrid');
  const list = filtered();

  if (!state.books.length) {
    grid.innerHTML = emptyState({
      title: 'Nenhum livro ainda',
      text: 'Adicione um PDF para começar sua biblioteca.',
      action: '<button class="btn primary" data-add><svg class="icon"><use href="#i-plus"/></svg> Adicionar PDF</button>',
      icon: 'i-book',
    });
    $('#libSub').textContent = 'Sua estante começa aqui.';
    return;
  }

  $('#libSub').textContent = query
    ? `${list.length} de ${state.books.length} livros encontrados.`
    : `${plural(state.books.length, 'livro', 'livros')} na estante.`;

  if (!list.length) {
    grid.innerHTML = emptyState({
      title: 'Nada encontrado',
      text: `Nenhum livro corresponde a “${query}”.`,
      icon: 'i-search',
    });
    return;
  }

  grid.innerHTML = list.map(book => {
    const pct = pagePct(book);
    return `<article class="book-card">
      <button class="book-cover" data-open="${book.id}" aria-label="Abrir ${esc(displayName(book))}">
        <div class="cover-fallback" style="background:${coverGradient(book.id)}">${esc(initials(displayName(book)))}</div>
        <img alt="" loading="lazy">
        <span class="cover-badge">${pct}% lido</span>
      </button>
      <div class="book-info">
        <h3 class="book-title">${esc(displayName(book))}</h3>
        <div class="progress-line"><i style="width:${pct}%"></i></div>
        <div class="book-meta"><span>Página ${book.page} de ${book.pages}</span><span>${plural(book.highlights.length, 'grifo', 'grifos')}</span></div>
        <div class="book-actions">
          <button class="btn primary" data-open="${book.id}">${book.max > 0 ? 'Continuar' : 'Começar'}</button>
          <button class="icon-btn" data-pages="${book.id}" title="Gerenciar páginas" aria-label="Gerenciar páginas"><svg class="icon"><use href="#i-pages"/></svg></button>
          <button class="icon-btn" data-del="${book.id}" title="Remover livro" aria-label="Remover livro"><svg class="icon"><use href="#i-trash"/></svg></button>
        </div>
      </div>
    </article>`;
  }).join('');

  observeCovers();
}

export function render() {
  renderGrid();
}
