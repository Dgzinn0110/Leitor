import { $, esc, today, fmtDate, plural, greeting, userNameFromEmail, initials, coverGradient, pagePct, displayName, colorOf } from './util.js';
import { state } from './state.js';
import { getCover, queueCover } from './covers.js';
import { addPdfFlow } from './upload.js';
import { emptyState } from './ui.js';
import { plainMarkdown } from './markdown.js';

export function init() {
  $('#dashAdd')?.addEventListener('click', async () => {
    await addPdfFlow($('#sideAdd'));
    render();
  });
}

function pickContinue() {
  const remembered = state.books.find(b => b.id === state.lastBookId);
  if (remembered) return remembered;
  const byAdded = [...state.books].sort((a, b) => new Date(b.added) - new Date(a.added));
  return byAdded.find(b => b.max > 0) || byAdded[0];
}

function computeStreak() {
  const dates = new Set();
  for (const b of state.books) {
    for (const [k, v] of Object.entries(b.log || {})) if (v > 0) dates.add(k);
  }
  if (!dates.size) return 0;
  const dayKey = (offset) => {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - offset);
    return d.toLocaleDateString('sv');
  };
  let start = 0;
  if (!dates.has(dayKey(0))) {
    if (!dates.has(dayKey(1))) return 0;
    start = 1;
  }
  let n = 0;
  for (let i = start; ; i++) {
    if (!dates.has(dayKey(i))) break;
    n++;
  }
  return n;
}

function chartDays() {
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - i);
    const key = d.toLocaleDateString('sv');
    const total = state.books.reduce((n, b) => n + (Number(b.log?.[key]) || 0), 0);
    days.push({ key, date: d, total });
  }
  return days;
}

function allHighlights() {
  const out = [];
  for (const book of state.books) {
    for (const h of book.highlights || []) out.push({ book, h });
  }
  return out;
}

function loadCover(book) {
  const box = $('#continueCover');
  if (!box || !book) return;
  getCover(book).then(url => {
    if (url && document.body.contains(box)) {
      box.innerHTML = `<img src="${url}" alt="">`;
    } else {
      queueCover(book, (url2) => {
        if (url2 && document.body.contains(box)) box.innerHTML = `<img src="${url2}" alt="">`;
      });
    }
  });
}

export function render() {
  const user = state.user;
  const t = today();
  const todayPages = state.books.reduce((n, b) => n + (Number(b.log?.[t]) || 0), 0);
  const streak = computeStreak();
  const notes = allHighlights().filter(({ h }) => (h.note || '').trim());

  $('#dashGreeting').innerHTML = `${greeting()}, <em>${esc(userNameFromEmail(user?.email))}</em>`;
  $('#dashSub').textContent = todayPages
    ? `Você já leu ${plural(todayPages, 'página', 'páginas')} hoje.`
    : 'Que tal começar uma leitura hoje?';

  const body = $('#dashBody');
  if (!state.books.length) {
    body.innerHTML = emptyState({
      title: 'Sua estante está vazia',
      text: 'Adicione o primeiro PDF para acompanhar progresso, grifos e anotações.',
      action: '<button class="btn primary" data-add><svg class="icon"><use href="#i-plus"/></svg> Adicionar PDF</button>',
      icon: 'i-book',
    });
    body.querySelector('[data-add]')?.addEventListener('click', async () => {
      await addPdfFlow($('#sideAdd'));
      render();
    });
    return;
  }

  const cont = pickContinue();
  const pct = pagePct(cont);
  const days = chartDays();
  const total14 = days.reduce((n, d) => n + d.total, 0);
  const maxDay = Math.max(1, ...days.map(d => d.total));
  const recent = allHighlights()
    .sort((a, b) => {
      const da = a.h.updated || a.h.created || '';
      const db = b.h.updated || b.h.created || '';
      if (da !== db) return db.localeCompare(da);
      return (b.h.page || 0) - (a.h.page || 0);
    })
    .slice(0, 5);

  const bars = days.map(d => {
    const h = Math.max(4, Math.round((d.total / maxDay) * 140));
    const isToday = d.key === t;
    return `<div class="chart-day" title="${fmtDate(d.key)}: ${plural(d.total, 'página', 'páginas')}">
      <div class="chart-bar ${d.total ? 'filled' : ''} ${isToday ? 'today' : ''}" style="height:${h}px"></div>
      <span class="chart-label">${isToday ? 'hoje' : d.date.getDate()}</span>
    </div>`;
  }).join('');

  const recentHtml = recent.length ? recent.map(({ book, h }) => {
    const text = (h.note || '').trim() ? plainMarkdown(h.note) : h.text;
    const dot = colorOf(h.color).hex;
    return `<button class="recent-item" data-book="${book.id}" data-page="${h.page}">
      <span class="recent-dot" style="background:${dot}"></span>
      <span class="recent-body">
        <strong>${esc(displayName(book))} · p. ${h.page}</strong>
        <span>${esc(text.slice(0, 150))}${text.length > 150 ? '…' : ''}</span>
        <small>${(h.note || '').trim() ? 'com anotação' : 'grifo'}</small>
      </span>
    </button>`;
  }).join('') : '<p class="panel-empty">Nenhum grifo ainda. Selecione um texto no leitor para começar.</p>';

  body.innerHTML = `
    <div class="dash-top">
      <article class="continue-card">
        <div class="continue-cover" id="continueCover">
          <div class="cover-fallback" style="background:${coverGradient(cont.id)}">${esc(initials(displayName(cont)))}</div>
        </div>
        <div class="continue-info">
          <p class="eyebrow">Continuar lendo</p>
          <h2>${esc(displayName(cont))}</h2>
          <p class="continue-meta">Página ${cont.page} de ${cont.pages} · ${pct}% lido</p>
          <div class="progress-line"><i style="width:${pct}%"></i></div>
        </div>
        <div class="continue-actions">
          <button class="btn primary" data-open="${cont.id}">${cont.max > 0 ? 'Continuar lendo' : 'Começar a ler'}</button>
          <button class="btn hero-ghost" data-pages="${cont.id}">Páginas</button>
        </div>
      </article>
      <div class="stats">
        <div class="stat"><div class="stat-top"><span>Hoje</span><span class="stat-seat" aria-hidden="true"><svg class="shape-fill" viewBox="0 0 100 100"><use href="#s-pebble"/></svg><svg class="icon"><use href="#i-check"/></svg></span></div><strong>${todayPages}</strong><span>${plural(todayPages, 'página lida', 'páginas lidas')}</span></div>
        <div class="stat"><div class="stat-top"><span>Sequência</span><span class="stat-seat" aria-hidden="true"><svg class="shape-fill" viewBox="0 0 100 100"><use href="#s-sunny"/></svg><svg class="icon"><use href="#i-flame"/></svg></span></div><strong>${streak}</strong><span>${streak === 1 ? 'dia seguido' : 'dias seguidos'}</span></div>
        <div class="stat"><div class="stat-top"><span>Estante</span><span class="stat-seat" aria-hidden="true"><svg class="shape-fill" viewBox="0 0 100 100"><use href="#s-gem"/></svg><svg class="icon"><use href="#i-book"/></svg></span></div><strong>${state.books.length}</strong><span>${plural(state.books.length, 'livro', 'livros')}</span></div>
        <div class="stat"><div class="stat-top"><span>Notas</span><span class="stat-seat" aria-hidden="true"><svg class="shape-fill" viewBox="0 0 100 100"><use href="#s-arch"/></svg><svg class="icon"><use href="#i-note"/></svg></span></div><strong>${notes.length}</strong><span>${plural(notes.length, 'anotação', 'anotações')}</span></div>
      </div>
    </div>
    <div class="dash-bottom">
      <section class="panel">
        <div class="panel-head"><h2>Últimos 14 dias</h2><span>${plural(total14, 'página', 'páginas')}</span></div>
        <div class="chart" role="img" aria-label="Páginas lidas nos últimos 14 dias">${bars}</div>
        <div class="chart-legend"><i></i> páginas lidas por dia</div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Recentes</h2><span>${plural(recent.length, 'grifo', 'grifos')}</span></div>
        <div class="recent-list" id="recentList">${recentHtml}</div>
      </section>
    </div>`;

  body.querySelector('[data-open]')?.addEventListener('click', e => {
    location.hash = `#/read/${e.currentTarget.dataset.open}`;
  });
  body.querySelector('[data-pages]')?.addEventListener('click', e => {
    location.hash = `#/pages/${e.currentTarget.dataset.pages}`;
  });
  body.querySelector('#recentList')?.addEventListener('click', e => {
    const item = e.target.closest('[data-book]');
    if (item) location.hash = `#/read/${item.dataset.book}/${item.dataset.page}`;
  });

  loadCover(cont);
}
