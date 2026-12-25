import { $, $$, esc, plural, displayName } from './util.js';
import { state, replaceBook } from './state.js';
import { pushDraft, clearDraft } from './drafts.js';
import { openPdf } from './pdf.js';
import { getBook, downloadPdf, uploadPdf, updateBook, removePdf } from './supabase.js';
import { confirmModal, toast, busy, unbusy, emptyState } from './ui.js';
import { renderCoverFromBlob, saveCover, deleteCover } from './covers.js';

let currentId = null;
let book = null;
let pdfDoc = null;
let pdfBytes = null;
let loadToken = 0;
let renderedRevision = -1;

let editing = false;
let order = [];
let initial = [];
const selected = new Set();
let past = [];
let future = [];

const thumbCache = new Map();
let thumbQueue = [];
let thumbRunning = false;
let thumbToken = 0;
let thumbIO = null;

let drag = null;
let suppressClick = false;

const cloneOrder = (o) => o.map(x => ({ ...x }));
const isDirty = () => JSON.stringify(order) !== JSON.stringify(initial);

function status(text) {
  $('#pagesStatus').textContent = text || '';
}

function resetEditState() {
  editing = false;
  selected.clear();
  past = [];
  future = [];
  $('#editBar').hidden = true;
  $('#pageGrid').classList.remove('editing');
  $('#pagesEditBtn').textContent = 'Editar páginas';
  $('#pagesBook').disabled = false;
}

function enterEdit() {
  if (!book || !pdfDoc) { toast('Carregue um livro primeiro.', 'error'); return; }
  editing = true;
  initial = cloneOrder(order);
  selected.clear();
  past = [];
  future = [];
  $('#pageGrid').classList.add('editing');
  $('#editBar').hidden = false;
  $('#pagesEditBtn').textContent = 'Cancelar edição';
  $('#pagesBook').disabled = true;
  updateEditBar();
}

async function leaveEdit(force = false) {
  if (!editing) return true;
  if (!force && isDirty()) {
    const ok = await confirmModal({
      title: 'Descartar alterações?',
      message: 'As mudanças de ordem, rotação e exclusão feitas nesta edição serão perdidas.',
      confirmText: 'Descartar',
      danger: true,
    });
    if (!ok) return false;
  }
  order = cloneOrder(initial);
  resetEditState();
  renderGrid();
  return true;
}

function pushHistory() {
  past.push(cloneOrder(order));
  if (past.length > 60) past.shift();
  future = [];
}

function undo() {
  if (!past.length) return;
  future.push(cloneOrder(order));
  order = past.pop();
  pruneSelection();
  renderGrid();
}

function redo() {
  if (!future.length) return;
  past.push(cloneOrder(order));
  order = future.pop();
  pruneSelection();
  renderGrid();
}

function pruneSelection() {
  for (const src of [...selected]) {
    if (!order.some(o => o.src === src)) selected.delete(src);
  }
}

function updateEditBar() {
  if (!editing) return;
  $('#editCount').textContent = selected.size
    ? `${selected.size} ${selected.size === 1 ? 'selecionada' : 'selecionadas'}`
    : plural(order.length, 'página', 'páginas');

  const removed = initial.length - order.length;
  const rotated = order.filter(o => o.rot !== 0).length;
  const kept = new Set(order.map(o => o.src));
  const initialSrcs = initial.map(o => o.src).filter(src => kept.has(src));
  const moved = order.some((o, i) => initialSrcs[i] !== o.src);
  const parts = [];
  if (removed > 0) parts.push(`${removed} ${removed === 1 ? 'excluída' : 'excluídas'}`);
  if (rotated > 0) parts.push(`${rotated} ${rotated === 1 ? 'rotacionada' : 'rotacionadas'}`);
  if (moved) parts.push('ordem alterada');
  $('#editSummary').textContent = parts.length ? parts.join(' · ') : 'Sem alterações';

  $('#editUndo').disabled = !past.length;
  $('#editRedo').disabled = !future.length;
  $('#editRotL').disabled = !selected.size;
  $('#editRotR').disabled = !selected.size;
  $('#editDelete').disabled = !selected.size;
}

/* ---------- miniaturas ---------- */
function applyThumb(card, url) {
  const img = card.querySelector('img');
  if (!img) return;
  img.onload = () => {
    img.classList.add('loaded');
    card.querySelector('.thumb-skel')?.remove();
  };
  img.src = url;
}

async function renderThumb(src, rot) {
  const page = await pdfDoc.getPage(src + 1);
  const rotation = (page.rotate + rot * 90 + 360) % 360;
  const base = page.getViewport({ scale: 1, rotation });
  const scale = 380 / base.width;
  const vp = page.getViewport({ scale, rotation });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(vp.width));
  canvas.height = Math.max(1, Math.floor(vp.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return canvas.toDataURL('image/jpeg', 0.8);
}

async function pumpThumbs() {
  if (thumbRunning) return;
  thumbRunning = true;
  while (thumbQueue.length) {
    const job = thumbQueue.shift();
    if (job.token !== thumbToken) continue;
    if (!document.body.contains(job.card)) continue;
    try {
      const url = await renderThumb(job.src, job.rot);
      if (job.token !== thumbToken) continue;
      thumbCache.set(job.key, url);
      if (document.body.contains(job.card)) applyThumb(job.card, url);
    } catch { /* miniatura é best-effort */ }
  }
  thumbRunning = false;
}

function requestThumb(card) {
  const src = Number(card.dataset.src);
  const rot = Number(card.dataset.rot);
  const key = `${src}:${rot}`;
  if (thumbCache.has(key)) { applyThumb(card, thumbCache.get(key)); return; }
  if (card.dataset.queued === '1') return;
  card.dataset.queued = '1';
  thumbQueue.push({ card, src, rot, key, token: thumbToken });
  pumpThumbs();
}

function observeThumbs() {
  thumbIO?.disconnect();
  thumbIO = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      thumbIO.unobserve(entry.target);
      requestThumb(entry.target);
    }
  }, { root: null, rootMargin: '350px' });
  $$('.thumb', $('#pageGrid')).forEach(el => thumbIO.observe(el));
}

/* ---------- grade ---------- */
function renderGrid() {
  const grid = $('#pageGrid');
  grid.classList.toggle('editing', editing);
  if (!book) { grid.innerHTML = ''; return; }
  if (!order.length) {
    grid.innerHTML = emptyState({ title: 'PDF sem páginas', text: 'Não há páginas para mostrar.', icon: 'i-pages' });
    return;
  }

  grid.innerHTML = order.map((item, idx) => {
    const hl = book.highlights.filter(h => h.page === item.src + 1).length;
    return `<div class="thumb ${selected.has(item.src) ? 'selected' : ''}" data-src="${item.src}" data-rot="${item.rot}" tabindex="0" role="group" aria-label="Página ${idx + 1}${selected.has(item.src) ? ', selecionada' : ''}">
      <div class="thumb-frame">
        <div class="thumb-skel"></div>
        <img alt="" loading="lazy">
      </div>
      <span class="thumb-num">${idx + 1}</span>
      ${hl ? `<span class="thumb-hl" title="${plural(hl, 'grifo', 'grifos')} nesta página">${hl}</span>` : ''}
      <div class="thumb-edit">
        <button type="button" data-rot-dir="-1" title="Rotacionar à esquerda" aria-label="Rotacionar à esquerda"><svg class="icon"><use href="#i-rot-l"/></svg></button>
        <button type="button" data-rot-dir="1" title="Rotacionar à direita" aria-label="Rotacionar à direita"><svg class="icon"><use href="#i-rot-r"/></svg></button>
        <button type="button" data-del title="Excluir página" aria-label="Excluir página"><svg class="icon"><use href="#i-trash"/></svg></button>
      </div>
      <span class="thumb-drag" data-drag title="Arrastar para reordenar" aria-label="Arrastar para reordenar"><svg class="icon"><use href="#i-grip"/></svg></span>
      <span class="thumb-check" aria-hidden="true"></span>
    </div>`;
  }).join('');

  observeThumbs();
  renderedRevision = state.revision;
  updateEditBar();
}

/* ---------- carregamento ---------- */
async function loadBook(id, force = false) {
  let target = state.books.find(b => b.id === id);
  if (!target) target = await getBook(id).catch(() => null);
  if (!target) { toast('Livro não encontrado.', 'error'); return; }

  if (!force && currentId === id && book && pdfDoc && book.file_path === target.file_path) {
    book = target;
    renderGrid();
    return;
  }

  const token = ++loadToken;
  resetEditState();
  currentId = id;
  book = target;
  $('#pagesBook').value = id;
  $('#pagesEditBtn').disabled = true;
  status('Carregando PDF…');
  $('#pageGrid').innerHTML = '';
  thumbToken++;
  thumbQueue = [];
  thumbCache.clear();
  thumbIO?.disconnect();
  pdfDoc?.destroy();
  pdfDoc = null;
  pdfBytes = null;

  try {
    const blob = await downloadPdf(book.file_path);
    if (token !== loadToken) return;
    const buf = new Uint8Array(await blob.arrayBuffer());
    const bytes = buf.slice(); // o PDF.js transfere o buffer original ao worker
    const doc = await openPdf(buf);
    if (token !== loadToken) { doc.destroy(); return; }
    pdfDoc = doc;
    pdfBytes = bytes;

    order = Array.from({ length: pdfDoc.numPages }, (_, i) => ({ src: i, rot: 0 }));
    initial = cloneOrder(order);
    selected.clear();
    past = [];
    future = [];
    $('#pagesEditBtn').disabled = false;
    status('');
    renderGrid();
  } catch (err) {
    if (token !== loadToken) return;
    order = [];
    $('#pagesEditBtn').disabled = true;
    status('');
    $('#pageGrid').innerHTML = emptyState({
      title: 'Não consegui abrir o PDF',
      text: 'O arquivo pode ter sido removido do armazenamento. Tente novamente ou envie o PDF de novo pela biblioteca.',
      action: `<div class="empty-state-actions">
        <button class="btn primary" data-retry>Tentar novamente</button>
        <button class="btn ghost" data-go-lib>Voltar à biblioteca</button>
      </div>`,
      icon: 'i-pages',
    });
    toast('Não consegui abrir o PDF: ' + (err.message || err), 'error');
  }
}

/* ---------- ações de edição ---------- */
function toggleSelect(src) {
  if (selected.has(src)) selected.delete(src); else selected.add(src);
  const card = $(`.thumb[data-src="${src}"]`, $('#pageGrid'));
  card?.classList.toggle('selected', selected.has(src));
  if (card) {
    const n = order.findIndex(o => o.src === src) + 1;
    card.setAttribute('aria-label', `Página ${n}${selected.has(src) ? ', selecionada' : ''}`);
  }
  updateEditBar();
}

function rotateSrcs(srcs, delta) {
  const items = order.filter(o => srcs.has(o.src));
  if (!items.length) return;
  pushHistory();
  items.forEach(o => { o.rot = (o.rot + delta + 4) % 4; });
  renderGrid();
}

function deleteSrcs(srcs) {
  if (!srcs.size) return;
  if (order.length - srcs.size < 1) {
    toast('O PDF precisa ter ao menos uma página.', 'error');
    return;
  }
  pushHistory();
  order = order.filter(o => !srcs.has(o.src));
  srcs.forEach(s => selected.delete(s));
  renderGrid();
}

function reorder(src, targetSrc, after) {
  if (src === targetSrc) return;
  if (!order.some(o => o.src === targetSrc)) return;
  pushHistory();
  const from = order.findIndex(o => o.src === src);
  const [item] = order.splice(from, 1);
  let to = order.findIndex(o => o.src === targetSrc);
  if (after) to++;
  order.splice(to, 0, item);
  selected.clear();
  renderGrid();
}

function onDragMove(e) {
  if (!drag) return;
  drag.lastX = e.clientX;
  drag.lastY = e.clientY;
  drag.ghost.style.left = (e.clientX - drag.offX) + 'px';
  drag.ghost.style.top = (e.clientY - drag.offY) + 'px';

  const el = document.elementFromPoint(e.clientX, e.clientY);
  const target = el?.closest?.('.thumb');
  const nextTarget = target && target !== drag.card ? target : null;
  if (drag.target && drag.target !== nextTarget) drag.target.classList.remove('drop-target');
  drag.target = nextTarget;
  if (drag.target) drag.target.classList.add('drop-target');
}

/* Rola a página enquanto o cartão é segurado perto da borda, mesmo parado. */
function autoScroll() {
  if (!drag) return;
  if (drag.lastY < 100) window.scrollBy(0, -12);
  else if (drag.lastY > window.innerHeight - 100) window.scrollBy(0, 12);
  requestAnimationFrame(autoScroll);
}

function onDragEnd(e) {
  if (!drag) return;
  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('pointerup', onDragEnd);
  window.removeEventListener('pointercancel', onDragEnd);
  const { ghost, card, target, src } = drag;
  const x = e.clientX ?? drag.lastX;
  const y = e.clientY ?? drag.lastY;

  if (target && e.type !== 'pointercancel') {
    const rect = target.getBoundingClientRect();
    const sameRow = Math.abs(y - (rect.top + rect.height / 2)) < rect.height * 0.45;
    const after = sameRow
      ? x > rect.left + rect.width / 2
      : y > rect.top + rect.height / 2;
    reorder(src, Number(target.dataset.src), after);
  }

  ghost.remove();
  card.classList.remove('drag-src');
  target?.classList.remove('drop-target');
  drag = null;
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 350);
}

function startDrag(e) {
  if (!editing || drag) return;
  const handle = e.target.closest('[data-drag]');
  if (!handle) return;
  const card = handle.closest('.thumb');
  if (!card) return;
  e.preventDefault();
  const rect = card.getBoundingClientRect();
  const ghost = card.cloneNode(true);
  ghost.classList.add('ghost');
  ghost.style.position = 'fixed';
  ghost.style.left = rect.left + 'px';
  ghost.style.top = rect.top + 'px';
  ghost.style.width = rect.width + 'px';
  ghost.style.height = rect.height + 'px';
  ghost.style.margin = '0';
  ghost.style.pointerEvents = 'none';
  document.body.append(ghost);
  card.classList.add('drag-src');
  drag = {
    src: Number(card.dataset.src),
    card,
    ghost,
    target: null,
    offX: e.clientX - rect.left,
    offY: e.clientY - rect.top,
    lastX: e.clientX,
    lastY: e.clientY,
  };
  window.addEventListener('pointermove', onDragMove);
  window.addEventListener('pointerup', onDragEnd);
  window.addEventListener('pointercancel', onDragEnd);
  requestAnimationFrame(autoScroll);
}

/* ---------- salvar ---------- */
/* Gira os retângulos do grifo junto com a página (coordenadas normalizadas). */
function rotateRect(r, turns) {
  const { x, y, w, h } = r;
  if (turns === 1) return { x: 1 - (y + h), y: x, w: h, h: w };
  if (turns === 2) return { x: 1 - (x + w), y: 1 - (y + h), w, h };
  if (turns === 3) return { x: y, y: 1 - (x + w), w: h, h: w };
  return r;
}

async function saveChanges() {
  if (!isDirty()) { toast('Nenhuma alteração para salvar.'); return; }
  if (!order.length) { toast('O PDF precisa ter ao menos uma página.', 'error'); return; }
  if (!state.user) { toast('Sessão expirada.', 'error'); return; }

  const removedSrcs = initial.map(o => o.src).filter(src => !order.some(o => o.src === src));
  const affected = book.highlights.filter(h => removedSrcs.includes(h.page - 1));
  const large = pdfBytes.byteLength > 30 * 1024 * 1024 || order.length > 500;

  const ok = await confirmModal({
    title: 'Salvar alterações',
    message: `O PDF será regravado com <strong>${plural(order.length, 'página', 'páginas')}</strong>.` +
      (removedSrcs.length ? ` ${plural(removedSrcs.length, 'página será excluída', 'páginas serão excluídas')}.` : '') +
      (affected.length ? ` <strong>${plural(affected.length, 'grifo', 'grifos')}</strong> ${affected.length === 1 ? 'será removido' : 'serão removidos'} dessas páginas.` : '') +
      (large ? ' O arquivo é grande; isso pode demorar um pouco.' : ''),
    confirmText: 'Salvar PDF',
  });
  if (!ok) return;

  busy('Gerando novo PDF…');
  try {
    if (!window.PDFLib) throw new Error('o editor de PDF não carregou; recarregue a página');
    // Progresso e grifos pendentes usam a numeração antiga: vão antes da troca.
    await pushDraft(book);
    let srcDoc;
    try {
      srcDoc = await window.PDFLib.PDFDocument.load(pdfBytes);
    } catch (err) {
      if (/encrypted/i.test(err?.message || '')) throw new Error('este PDF é protegido contra edição');
      throw err;
    }
    const out = await window.PDFLib.PDFDocument.create();
    const copied = await out.copyPages(srcDoc, order.map(o => o.src));
    copied.forEach((page, i) => {
      out.addPage(page);
      const rot = order[i].rot;
      if (rot) {
        const angle = (page.getRotation().angle + rot * 90 + 360) % 360;
        page.setRotation(window.PDFLib.degrees(angle));
      }
    });

    busy('Enviando PDF…');
    const bytes = await out.save();
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const oldPath = book.file_path;
    const newPath = `${state.user.id}/${book.id}-${Date.now()}.pdf`;
    await uploadPdf(newPath, blob);

    const map = new Map();
    order.forEach((o, i) => map.set(o.src + 1, i + 1));
    const oldPage = book.page || 1;
    let newPage = map.get(oldPage);
    if (!newPage) {
      let best = null;
      for (const [oldP, newP] of map) {
        const dist = Math.abs(oldP - oldPage);
        if (!best || dist < best.dist || (dist === best.dist && oldP < best.oldP)) {
          best = { dist, oldP, newP };
        }
      }
      newPage = best ? best.newP : 1;
    }
    const newMax = book.max > 0 ? order.filter(o => o.src + 1 <= book.max).length : 0;
    const turns = new Map(order.map(o => [o.src + 1, ((o.rot % 4) + 4) % 4]));
    const newHighlights = book.highlights
      .filter(h => map.has(h.page))
      .map(h => {
        const turn = turns.get(h.page) || 0;
        return {
          ...h,
          page: map.get(h.page),
          rects: turn ? h.rects.map(r => rotateRect(r, turn)) : h.rects,
        };
      });

    busy('Salvando alterações…');
    const patch = {
      file_path: newPath,
      pages: order.length,
      page: newPage,
      max: newMax,
      highlights: newHighlights,
    };
    try {
      await updateBook(book.id, patch);
    } catch (err) {
      await removePdf(newPath).catch(() => {});
      throw err;
    }

    await removePdf(oldPath).catch(() => toast('O PDF antigo não pôde ser apagado do armazenamento.', 'error'));
    await deleteCover({ id: book.id, file_path: oldPath }).catch(() => {});
    try {
      const cover = await renderCoverFromBlob(blob);
      await saveCover({ id: book.id, file_path: newPath }, cover);
    } catch { /* capa é opcional */ }

    clearDraft(book.id);
    book = { ...book, ...patch };
    replaceBook(book);
    resetEditState();
    await loadBook(book.id, true);
    toast('Páginas atualizadas.', 'success');
  } catch (err) {
    toast('Não consegui salvar: ' + (err.message || err), 'error');
  } finally {
    unbusy();
  }
}

/* ---------- eventos ---------- */
export function init() {
  $('#pagesBook').addEventListener('change', e => {
    const id = e.target.value;
    if (!id) return;
    window.history.replaceState(null, '', `#/pages/${id}`);
    loadBook(id);
  });

  $('#pagesEditBtn').addEventListener('click', async () => {
    if (editing) await leaveEdit();
    else enterEdit();
  });

  $('#editUndo').addEventListener('click', undo);
  $('#editRedo').addEventListener('click', redo);
  $('#editRotL').addEventListener('click', () => rotateSrcs(new Set(selected), -1));
  $('#editRotR').addEventListener('click', () => rotateSrcs(new Set(selected), 1));
  $('#editDelete').addEventListener('click', () => deleteSrcs(new Set(selected)));
  $('#editSelectAll').addEventListener('click', () => {
    if (selected.size === order.length) selected.clear();
    else order.forEach(o => selected.add(o.src));
    renderGrid();
  });
  $('#editCancel').addEventListener('click', () => leaveEdit());
  $('#editSave').addEventListener('click', saveChanges);

  $('#pageGrid').addEventListener('click', e => {
    if (e.target.closest('[data-go-lib]')) { location.hash = '#/library'; return; }
    if (e.target.closest('[data-retry]')) { if (currentId) loadBook(currentId, true); return; }
    if (suppressClick) { suppressClick = false; return; }
    const card = e.target.closest('.thumb');
    if (!card) return;
    const src = Number(card.dataset.src);

    if (!editing) {
      if (currentId) location.hash = `#/read/${currentId}/${src + 1}`;
      return;
    }
    if (e.target.closest('[data-drag]')) return;
    const rotBtn = e.target.closest('[data-rot-dir]');
    if (rotBtn) { rotateSrcs(new Set([src]), Number(rotBtn.dataset.rotDir)); return; }
    if (e.target.closest('[data-del]')) { deleteSrcs(new Set([src])); return; }
    toggleSelect(src);
  });

  $('#pageGrid').addEventListener('pointerdown', startDrag);
  $('#pageGrid').addEventListener('keydown', e => {
    if (!e.target.matches('.thumb') || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    e.target.click();
  });

  window.addEventListener('beforeunload', e => {
    if (editing && isDirty()) e.preventDefault();
  });
}

/* Ao sair da conta, descarta o livro aberto e qualquer edição pendente. */
export function reset() {
  loadToken++;
  thumbToken++;
  resetEditState();
  pdfDoc?.destroy();
  pdfDoc = null;
  pdfBytes = null;
  book = null;
  currentId = null;
  order = [];
  initial = [];
  thumbCache.clear();
  $('#pageGrid').innerHTML = '';
}

export async function render() {
  const sel = $('#pagesBook');

  if (!state.books.length) {
    sel.innerHTML = '';
    sel.disabled = true;
    $('#pagesEditBtn').disabled = true;
    $('#pagesStatus').textContent = '';
    $('#pageGrid').innerHTML = emptyState({
      title: 'Nenhum livro ainda',
      text: 'Adicione um PDF para visualizar e organizar as páginas.',
      action: '<button class="btn primary" data-go-lib>Ir para a biblioteca</button>',
      icon: 'i-pages',
    });
    return;
  }

  sel.disabled = editing;
  sel.innerHTML = state.books.map(b => `<option value="${b.id}">${esc(displayName(b))}</option>`).join('');
  $('#pagesEditBtn').disabled = false;

  const parts = location.hash.replace(/^#\/?/, '').split('/');
  const routeId = parts[0] === 'pages' ? parts[1] : null;
  let id = routeId || currentId || state.lastBookId;
  if (!state.books.some(b => b.id === id)) id = state.books[0].id;
  // abrir outro livro com uma edição em andamento não pode descartá-la em silêncio
  if (editing && id !== currentId && !(await leaveEdit())) id = currentId;
  sel.value = id;
  window.history.replaceState(null, '', `#/pages/${id}`);

  if (currentId === id && book && pdfDoc) {
    const fresh = state.books.find(b => b.id === id);
    if (fresh && fresh.file_path === book.file_path && fresh.pages === book.pages) {
      book = fresh;
      if (editing) updateEditBar();
      else if (renderedRevision !== state.revision || !$('#pageGrid').children.length) renderGrid();
      return;
    }
  }

  await loadBook(id);
}
