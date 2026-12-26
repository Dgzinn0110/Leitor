import { $, esc, today, clamp, colorOf, uuid, displayName, pagePct } from './util.js';
import { bookById, rememberBook, replaceBook } from './state.js';
import { getBook, downloadPdf } from './supabase.js';
import { applyDraft, stageProgress, stageHighlight, stageRemoval, saveDraft } from './drafts.js';
import { openPdf } from './pdf.js';
import { toast, confirmModal } from './ui.js';
import { getCover, saveCover, renderCoverFromBlob } from './covers.js';
import { openNoteEditor } from './note-editor.js';

const reader = $('#readerView');
const stage = $('#stage');
const wrap = $('#wrap');
const canvas = $('#canvas');
const textLayer = $('#textLayer');
const hlLayer = $('#hlLayer');
const tools = $('#hlTools');

let book = null;
let pdf = null;
let cur = 1;
let zoom = 1;
let renderTask = null;
let textTask = null;
let renderId = 0;
let textBase = null;

let saveT = null;
let drawT = null;
let selT = null;
let openToken = 0;

const MAX_HIGHLIGHT_TEXT = 4000;
const blobCache = new Map();
let pending = null;
let hitId = null;
let busySel = false;

/* ---------- abrir / fechar ---------- */
export async function open(id, pageParam) {
  const token = ++openToken;
  reader.hidden = false;
  document.body.classList.add('reading');
  reader.classList.remove('immersive', 'ov');
  wrap.hidden = true;
  $('#rLoading').hidden = false;
  $('#rLoading').classList.remove('error');
  $('#rLoading').innerHTML = '<span class="spinner"></span><span id="rLoadingText">Carregando…</span>';
  $('#rTitle').textContent = '';
  $('#rMeta').textContent = '';
  hideTools();
  hidePanel();
  zoom = 1;
  updateZoomLabels();

  try {
    const data = await getBook(id);
    if (token !== openToken) return;
    book = applyDraft(data);
    replaceBook(book);
    rememberBook(id);

    $('#rTitle').textContent = displayName(book);
    renderPanel();

    let blob = blobCache.get(book.file_path);
    if (!blob) {
      blob = await downloadPdf(book.file_path);
      if (token !== openToken) return;
      blobCache.set(book.file_path, blob);
      if (blobCache.size > 3) blobCache.delete(blobCache.keys().next().value);
    }

    getCover(data).then(url => {
      if (!url) {
        renderCoverFromBlob(blob).then(u => saveCover(data, u)).catch(() => {});
      }
    }).catch(() => {});

    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (token !== openToken) return;
    const doc = await openPdf(bytes);
    if (token !== openToken) { doc.destroy(); return; }
    pdf = doc;

    // O arquivo é a referência: o total gravado no banco pode estar errado.
    book.pages = pdf.numPages;
    $('#rTotal').textContent = `/ ${book.pages}`;
    $('#fsTotal').textContent = `/ ${book.pages}`;
    $('#rPage').max = book.pages;
    $('#fsPage').max = book.pages;
    $('#rLoading').hidden = true;
    wrap.hidden = false;

    const target = clamp(parseInt(pageParam, 10) || book.page || 1, 1, book.pages);
    await goTo(target, { initial: true });
  } catch (err) {
    if (token !== openToken) return;
    const msg = err?.message || String(err || 'Erro desconhecido');
    $('#rLoading').hidden = false;
    $('#rLoading').classList.add('error');
    $('#rLoading').innerHTML = `
      <span class="reader-error-art" aria-hidden="true"><svg class="icon"><use href="#i-book"/></svg></span>
      <strong>Não consegui abrir este livro</strong>
      <span class="reader-error-msg"></span>
      <div class="reader-error-actions">
        <button class="btn primary" id="rRetry">Tentar novamente</button>
        <button class="btn ghost" id="rErrBack">Voltar à biblioteca</button>
      </div>`;
    $('#rLoading .reader-error-msg').textContent = msg;
    $('#rRetry')?.addEventListener('click', () => open(id, pageParam));
    $('#rErrBack')?.addEventListener('click', () => { location.hash = '#/library'; });
    toast('Não consegui abrir o livro: ' + msg, 'error');
  }
}

export function close() {
  openToken++;
  renderId++;
  clearTimeout(selT);
  clearTimeout(drawT);
  if (book) {
    // As outras telas já mostram o estado novo; o envio segue em segundo plano.
    if (saveT) flush();
    replaceBook(book);
  }
  try { renderTask?.cancel(); } catch { /* ignore */ }
  try { textTask?.cancel?.(); } catch { /* ignore */ }
  pdf?.destroy().catch(() => {});
  pdf = null;
  book = null;
  cur = 1;
  zoom = 1;
  pending = null;
  hitId = null;
  textBase = null;
  wrap.hidden = true;
  textLayer.replaceChildren();
  hlLayer.innerHTML = '';
  hideTools();
  hidePanel();
  reader.classList.remove('immersive', 'ov');
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  reader.hidden = true;
  document.body.classList.remove('reading');
}

/* Ao sair da conta, não deixa PDFs da pessoa anterior na memória. */
export function reset() {
  close();
  blobCache.clear();
}

/* ---------- persistência ---------- */
/* A mudança vai na hora para o rascunho local; o envio espera uma pausa. */
function scheduleSave(delay) {
  clearTimeout(saveT);
  saveT = setTimeout(flush, delay);
}

function flush() {
  clearTimeout(saveT);
  saveT = null;
  return book ? saveDraft(book) : Promise.resolve(true);
}

function saveHighlight(h) {
  stageHighlight(book, h);
  scheduleSave(600);
}

/* ---------- navegação ---------- */
async function goTo(n, opts = {}) {
  if (!pdf || !book) return;
  const asked = parseInt(n, 10);
  n = clamp(Number.isNaN(asked) ? cur : asked, 1, book.pages);
  if (n === cur && !opts.initial) { updateUI(); return; }
  cur = n;
  if (n > book.max) {
    // Um salto (sumário, miniatura, número digitado) avança o progresso,
    // mas só a página aberta conta como lida no dia.
    const t = today();
    book.log[t] = (Number(book.log[t]) || 0) + 1;
    book.max = n;
  }
  book.page = n;
  stageProgress(book);
  scheduleSave(700);
  hideTools();
  pending = null;
  hitId = null;
  updateUI();
  // grifos e texto da página anterior não podem ficar sobre a nova
  hlLayer.innerHTML = '';
  textLayer.replaceChildren();
  textBase = null;
  const opened = openToken;
  await draw(n);
  if (opened !== openToken || cur !== n) return;
  stage.scrollTop = 0;
  stage.scrollLeft = Math.max(0, (stage.scrollWidth - stage.clientWidth) / 2);
  if (!opts.initial) history.replaceState(null, '', `#/read/${book.id}/${n}`);
}

function updateUI() {
  if (!book) return;
  const pct = pagePct(book);
  $('#rPage').value = cur;
  $('#fsPage').value = cur;
  $('#rPrev').disabled = cur <= 1;
  $('#rNext').disabled = cur >= book.pages;
  $('#fsPrev').disabled = cur <= 1;
  $('#fsNext').disabled = cur >= book.pages;
  $('#rMeta').textContent = `${book.pages} páginas · ${pct}% lido`;
  $('#rProgress').style.width = `${(cur / book.pages) * 100}%`;
  const t = Number(book.log[today()]) || 0;
  $('#rTitle').title = displayName(book);
  $('#rMeta').title = `Hoje: ${t} página${t === 1 ? '' : 's'}`;
}

/* ---------- desenho ---------- */
async function draw(n) {
  const id = ++renderId;
  try { await drawInner(n, id); }
  catch (err) {
    if (id !== renderId) return; // substituído por outro desenho ou leitor fechado
    console.error(err); toast('Erro ao desenhar a página: ' + (err.message || err), 'error'); }
}

async function drawInner(n, id) {
  const page = await pdf.getPage(n);
  if (id !== renderId) return;
  const tcPromise = page.getTextContent();
  tcPromise.catch(() => {}); // o erro é tratado no await abaixo
  const base = page.getViewport({ scale: 1 });
  const imm = reader.classList.contains('immersive');
  const cs = getComputedStyle(stage);
  const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const availW = Math.max(100, stage.clientWidth - padX);
  const availH = Math.max(100, stage.clientHeight - padY);
  let fitW = imm ? Math.min(availW, availH * base.width / base.height) : Math.min(availW, 900);
  fitW = Math.floor(fitW);
  const cssScale = (fitW / base.width) * zoom;
  const vpCss = page.getViewport({ scale: cssScale });
  const cssW = Math.floor(vpCss.width);
  const cssH = Math.floor(vpCss.height);

  let pr = Math.max(window.devicePixelRatio || 1, 2);
  pr = Math.min(pr, Math.sqrt(16e6 / (cssW * cssH)));
  const vpPx = page.getViewport({ scale: cssScale * pr });

  wrap.style.width = cssW + 'px';
  wrap.style.height = cssH + 'px';
  if (textBase) textLayer.style.transform = `scale(${cssW / textBase.w})`;

  const tmp = document.createElement('canvas');
  tmp.width = Math.floor(vpPx.width);
  tmp.height = Math.floor(vpPx.height);
  try { renderTask?.cancel(); } catch { /* ignore */ }
  try { textTask?.cancel?.(); } catch { /* ignore */ }
  renderTask = page.render({ canvasContext: tmp.getContext('2d'), viewport: vpPx });
  try { await renderTask.promise; }
  catch (e) { if (e?.name === 'RenderingCancelledException') return; throw e; }
  if (id !== renderId) return;

  canvas.width = tmp.width;
  canvas.height = tmp.height;
  canvas.getContext('2d').drawImage(tmp, 0, 0);
  tmp.width = tmp.height = 0;
  renderHighlights();

  const tc = await tcPromise;
  if (id !== renderId) return;
  textLayer.replaceChildren();
  textLayer.style.setProperty('--scale-factor', vpCss.scale);
  textLayer.style.transform = '';
  textLayer.style.width = vpCss.width + 'px';
  textLayer.style.height = vpCss.height + 'px';
  textBase = { w: vpCss.width };
  if (window.pdfjsLib.renderTextLayer) {
    textTask = window.pdfjsLib.renderTextLayer({
      textContentSource: tc,
      container: textLayer,
      viewport: vpCss,
      textDivs: [],
    });
    try { await textTask.promise; } catch { /* ignore */ }
    const eoc = document.createElement('div');
    eoc.className = 'endOfContent';
    textLayer.append(eoc);
  }
}

function scheduleDraw() {
  clearTimeout(drawT);
  drawT = setTimeout(() => { if (pdf) draw(cur); }, 120);
}

/* ---------- zoom ---------- */
function updateZoomLabels() {
  $('#rZoomLabel').textContent = Math.round(zoom * 100) + '%';
  $('#fsZoomLabel').textContent = Math.round(zoom * 100) + '%';
}

function setZoom(z, cx, cy) {
  z = clamp(z, 0.5, 4);
  if (!pdf || Math.abs(z - zoom) < 0.001) return;
  const r = stage.getBoundingClientRect();
  const px = cx == null ? stage.clientWidth / 2 : cx - r.left;
  const py = cy == null ? stage.clientHeight / 2 : cy - r.top;
  const ratio = z / zoom;
  zoom = z;

  const w = wrap.offsetWidth * ratio;
  const h = wrap.offsetHeight * ratio;
  wrap.style.width = w + 'px';
  wrap.style.height = h + 'px';
  renderId++;
  try { renderTask?.cancel(); } catch { /* ignore */ }
  try { textTask?.cancel?.(); } catch { /* ignore */ }
  if (textBase && textBase.w) textLayer.style.transform = `scale(${w / textBase.w})`;
  stage.scrollLeft = (stage.scrollLeft + px) * ratio - px;
  stage.scrollTop = (stage.scrollTop + py) * ratio - py;
  updateZoomLabels();
  hideTools();
  scheduleDraw();
}

/* ---------- grifos ---------- */
function renderHighlights() {
  if (!book) return;
  hlLayer.innerHTML = book.highlights.filter(h => h.page === cur).map(h => {
    const c = colorOf(h.color);
    const rects = h.rects.map(r => `<i style="left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%;background:${c.hex}"></i>`).join('');
    let dot = '';
    const first = h.rects[0];
    if ((h.note || '').trim() && first) {
      dot = `<span class="hl-note-dot" style="left:${(first.x + first.w) * 100}%;top:${first.y * 100}%"></span>`;
    }
    return `<div class="hl" style="opacity:${c.opacity}">${rects}</div>${dot}`;
  }).join('');
}

function renderPanel() {
  const list = $('#panelList');
  if (!book) { list.innerHTML = ''; return; }
  const top = h => h.rects[0]?.y ?? 0;
  const hs = [...book.highlights].sort((a, b) => a.page - b.page || top(a) - top(b));
  list.innerHTML = hs.length ? hs.map(h => {
    const c = colorOf(h.color);
    const hasNote = (h.note || '').trim();
    return `<button class="panel-item" data-page="${h.page}">
      <span class="pi-head"><i class="pi-dot" style="background:${c.hex}"></i> p. ${h.page}${hasNote ? ' · nota' : ''}</span>
      <span class="pi-text">${esc(h.text || '')}</span>
      ${hasNote ? '<span class="pi-note"><svg class="icon"><use href="#i-note"/></svg> anotação</span>' : ''}
    </button>`;
  }).join('') : '<p class="panel-empty">Nenhum grifo neste livro ainda.<br>Selecione um texto para começar.</p>';
}

function togglePanel(force) {
  const panel = $('#readerPanel');
  const show = force == null ? panel.hidden : force;
  panel.hidden = !show;
  if (show) renderPanel();
  scheduleDraw();
}

function hidePanel() {
  $('#readerPanel').hidden = true;
}

function hideTools() {
  tools.hidden = true;
}

function placeTools(rect, existing) {
  $('#hlCopy').hidden = false;
  $('#hlDel').hidden = !existing;
  const active = existing && hitId ? book?.highlights.find(h => h.id === hitId)?.color : null;
  tools.querySelectorAll('.sw').forEach(sw => sw.classList.toggle('active', sw.dataset.c === active));
  tools.hidden = false;
  const w = tools.offsetWidth;
  const h = tools.offsetHeight;
  const left = Math.min(Math.max(8, (rect.left + rect.right) / 2 - w / 2), window.innerWidth - w - 8);
  let top = rect.bottom + 12;
  if (top + h > window.innerHeight - 8) top = Math.max(8, rect.top - h - 12);
  tools.style.left = left + 'px';
  tools.style.top = top + 'px';
}

function mergeLines(rs) {
  const sorted = [...rs].sort((a, b) => a.top - b.top || a.left - b.left);
  const lines = [];
  for (const c of sorted) {
    const ln = lines.find(l => {
      const lh = l.bottom - l.top;
      const ch = c.bottom - c.top;
      const overlap = Math.min(l.bottom, c.bottom) - Math.max(l.top, c.top);
      const tol = lh * 1.5;
      return overlap > 0.5 * Math.min(lh, ch) && c.left <= l.right + tol && c.right >= l.left - tol;
    });
    if (ln) {
      ln.top = Math.min(ln.top, c.top);
      ln.bottom = Math.max(ln.bottom, c.bottom);
      ln.left = Math.min(ln.left, c.left);
      ln.right = Math.max(ln.right, c.right);
    } else {
      lines.push({ top: c.top, bottom: c.bottom, left: c.left, right: c.right });
    }
  }
  return lines;
}

function checkSel() {
  if (busySel) return;
  const s = getSelection();
  if (!pdf || !s || s.rangeCount === 0 || s.isCollapsed) {
    if (!hitId) hideTools();
    return;
  }
  const r = s.getRangeAt(0);
  if (!textLayer.contains(r.commonAncestorContainer)) {
    if (!hitId) hideTools();
    return;
  }
  const full = s.toString().trim();
  const text = full.replace(/\s+/g, ' ').trim();
  if (!text) { hideTools(); return; }
  const wb = wrap.getBoundingClientRect();
  const raw = [...r.getClientRects()].filter(c => c.width > 1 && c.height > 1 && c.height < wb.height * 0.15);
  raw.sort((a, b) => b.width * b.height - a.width * a.height);
  const kept = [];
  for (const c of raw) {
    if (!kept.some(k => c.left >= k.left - 1 && c.right <= k.right + 1 && c.top >= k.top - 1 && c.bottom <= k.bottom + 1)) kept.push(c);
  }
  if (!kept.length) { hideTools(); return; }
  const lines = mergeLines(kept);
  pending = {
    full,
    text: text.slice(0, MAX_HIGHLIGHT_TEXT),
    rects: lines.map(c => ({
      x: (c.left - wb.left) / wb.width,
      y: (c.top - wb.top) / wb.height,
      w: (c.right - c.left) / wb.width,
      h: (c.bottom - c.top) / wb.height,
    })),
  };
  hitId = null;
  placeTools(r.getBoundingClientRect(), false);
}

function afterHLChange() {
  renderHighlights();
  renderPanel();
  getSelection()?.removeAllRanges();
  pending = null;
  hitId = null;
  hideTools();
}

function applyColor(color) {
  if (!book) return;
  const now = new Date().toISOString();
  if (hitId) {
    const h = book.highlights.find(x => x.id === hitId);
    if (!h) return;
    h.color = color;
    h.updated = now;
    saveHighlight(h);
  } else if (pending) {
    const h = {
      id: uuid(),
      page: cur,
      color,
      text: pending.text,
      rects: pending.rects,
      note: '',
      created: now,
      updated: now,
    };
    book.highlights.push(h);
    saveHighlight(h);
  } else return;
  afterHLChange();
}

async function removeHit() {
  if (!hitId || !book) return;
  const h = book.highlights.find(x => x.id === hitId);
  if (!h) return;
  const ok = await confirmModal({
    title: 'Remover grifo',
    message: `Remover o grifo da página ${h.page}${(h.note || '').trim() ? ' e a anotação ligada a ele' : ''}?`,
    confirmText: 'Remover',
    danger: true,
  });
  if (!ok || !book?.highlights.some(x => x.id === h.id)) return;
  book.highlights = book.highlights.filter(x => x.id !== h.id);
  stageRemoval(book, h.id);
  scheduleSave(600);
  afterHLChange();
  toast('Grifo removido.', 'success');
}

function openNoteFor(h) {
  const owner = book;
  openNoteEditor(h, async (note) => {
    // Se a pessoa saiu do leitor com o modal aberto, grava no livro certo.
    const live = book?.id === owner.id ? book : (bookById(owner.id) || owner);
    const target = live.highlights.find(x => x.id === h.id);
    if (!target) throw new Error('este grifo não existe mais');
    target.note = note;
    target.updated = new Date().toISOString();
    stageHighlight(live, target);
    renderHighlights();
    renderPanel();
    const ok = await saveDraft(live);
    if (live !== book) replaceBook(live);
    if (ok) toast(note ? 'Anotação salva.' : 'Anotação removida.', 'success');
  });
}

function annotate() {
  if (!book) return;
  if (hitId) {
    const h = book.highlights.find(x => x.id === hitId);
    if (h) openNoteFor(h);
    return;
  }
  if (!pending) return;
  const now = new Date().toISOString();
  const h = {
    id: uuid(),
    page: cur,
    color: 'yellow',
    text: pending.text,
    rects: pending.rects,
    note: '',
    created: now,
    updated: now,
  };
  book.highlights.push(h);
  saveHighlight(h);
  renderHighlights();
  renderPanel();
  pending = null;
  hitId = null;
  getSelection()?.removeAllRanges();
  hideTools();
  openNoteFor(h);
}

/* ---------- imersivo ---------- */
function isImmersive() { return reader.classList.contains('immersive'); }

function enterImmersive() {
  reader.classList.add('immersive');
  reader.classList.remove('ov');
  document.documentElement.requestFullscreen?.().catch(() => {});
  setTimeout(() => { if (pdf) draw(cur); }, 150);
}

function exitImmersive() {
  if (!isImmersive()) return;
  reader.classList.remove('immersive', 'ov');
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  setTimeout(() => { if (pdf) draw(cur); }, 150);
}

function toggleImmersive() {
  if (isImmersive()) exitImmersive();
  else enterImmersive();
}

/* ---------- eventos ---------- */
export function init() {
  $('#rBack').addEventListener('click', () => { location.hash = '#/library'; });
  $('#rPrev').addEventListener('click', () => goTo(cur - 1));
  $('#rNext').addEventListener('click', () => goTo(cur + 1));
  $('#rPage').addEventListener('change', e => goTo(e.target.value));
  $('#fsPrev').addEventListener('click', () => goTo(cur - 1));
  $('#fsNext').addEventListener('click', () => goTo(cur + 1));
  $('#fsPage').addEventListener('change', e => goTo(e.target.value));
  $('#fsExit').addEventListener('click', exitImmersive);
  $('#rFsBtn').addEventListener('click', toggleImmersive);
  $('#fsNotes').addEventListener('click', () => togglePanel());
  $('#rNotesBtn').addEventListener('click', () => togglePanel());
  $('#panelClose').addEventListener('click', () => togglePanel(false));
  $('#panelList').addEventListener('click', e => {
    const item = e.target.closest('[data-page]');
    if (!item) return;
    goTo(item.dataset.page);
    if (window.innerWidth <= 900) togglePanel(false);
  });

  $('#rZoomIn').addEventListener('click', () => setZoom(zoom * 1.25));
  $('#rZoomOut').addEventListener('click', () => setZoom(zoom / 1.25));
  $('#rZoomLabel').addEventListener('click', () => setZoom(1));
  $('#fsZoomIn').addEventListener('click', () => setZoom(zoom * 1.25));
  $('#fsZoomOut').addEventListener('click', () => setZoom(zoom / 1.25));
  $('#fsZoomLabel').addEventListener('click', () => setZoom(1));

  stage.addEventListener('wheel', e => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    setZoom(zoom * Math.exp(-dy * 0.0015), e.clientX, e.clientY);
  }, { passive: false });

  document.addEventListener('selectionchange', () => {
    clearTimeout(selT);
    selT = setTimeout(checkSel, 200);
  });
  textLayer.addEventListener('mousedown', () => textLayer.classList.add('selecting'));
  document.addEventListener('mouseup', () => textLayer.classList.remove('selecting'));

  tools.addEventListener('pointerdown', () => {
    busySel = true;
    setTimeout(() => { busySel = false; }, 900);
  });
  tools.addEventListener('mousedown', e => e.preventDefault());
  tools.addEventListener('click', e => {
    const sw = e.target.closest('.sw');
    if (sw) { applyColor(sw.dataset.c); return; }
    if (e.target.closest('#hlCopy')) {
      const text = hitId
        ? book?.highlights.find(h => h.id === hitId)?.text
        : pending?.full;
      if (text) {
        navigator.clipboard?.writeText(text)
          .then(() => toast('Texto copiado.'))
          .catch(() => toast('Não consegui copiar.', 'error'));
      }
      if (!hitId) { getSelection()?.removeAllRanges(); pending = null; hideTools(); }
      return;
    }
    if (e.target.closest('#hlNote')) { annotate(); return; }
    if (e.target.closest('#hlDel')) removeHit();
  });

  stage.addEventListener('click', e => {
    const s = getSelection();
    if (s && !s.isCollapsed) return;
    if (!pdf || wrap.hidden) return;
    const wb = wrap.getBoundingClientRect();
    const fx = (e.clientX - wb.left) / wb.width;
    const fy = (e.clientY - wb.top) / wb.height;
    const h = book?.highlights.find(x => x.page === cur && x.rects.some(r =>
      fx >= r.x && fx <= r.x + r.w && fy >= r.y && fy <= r.y + r.h));
    if (h) {
      hitId = h.id;
      pending = null;
      placeTools({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }, true);
      return;
    }
    hitId = null;
    hideTools();
    if (isImmersive()) reader.classList.toggle('ov');
  });

  let sx = 0;
  let sy = 0;
  let pinch = null;
  let pinched = false;
  const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

  stage.addEventListener('touchstart', e => {
    if (e.touches.length === 2) {
      pinch = { d: dist(e.touches), z: zoom };
      pinched = true;
    } else if (e.touches.length === 1) {
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      pinched = false;
    }
  }, { passive: true });

  stage.addEventListener('touchmove', e => {
    if (pinch && e.touches.length === 2) {
      e.preventDefault();
      const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      setZoom(pinch.z * dist(e.touches) / pinch.d, cx, cy);
    }
  }, { passive: false });

  stage.addEventListener('touchend', e => {
    if (e.touches.length < 2) pinch = null;
    if (pinched) { if (e.touches.length === 0) pinched = false; return; }
    if (!pdf || zoom > 1.02) return;
    if (!getSelection()?.isCollapsed) return; // está selecionando texto, não virando página
    const dx = e.changedTouches[0].clientX - sx;
    const dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 2) goTo(cur + (dx < 0 ? 1 : -1));
  }, { passive: true });

  document.addEventListener('keydown', e => {
    if (reader.hidden || !pdf || document.querySelector('.modal-backdrop')) return;
    const tag = e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'f' || e.key === 'F') toggleImmersive();
    else if (e.key === 'Escape') { exitImmersive(); hideTools(); if (!$('#readerPanel').hidden) togglePanel(false); }
    else if (e.key === 'ArrowRight' || e.key === 'PageDown') goTo(cur + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') goTo(cur - 1);
    else if (e.key === '+' || e.key === '=') setZoom(zoom * 1.25);
    else if (e.key === '-') setZoom(zoom / 1.25);
    else if (e.key === '0') setZoom(1);
    else if (e.key === 'n' || e.key === 'N') togglePanel();
  });

  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) exitImmersive();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && saveT) flush();
  });
  window.addEventListener('pagehide', () => {
    if (saveT) flush();
  });

  let rz;
  window.addEventListener('resize', () => {
    clearTimeout(rz);
    rz = setTimeout(() => { if (pdf) draw(cur); }, 200);
  });
}
