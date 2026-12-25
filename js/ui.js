import { $, esc } from './util.js';

export function toast(message, kind = 'info') {
  const root = $('#toastRoot');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  root.append(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 260);
  }, 4600);
}

export function openModal({ title = '', body = '', footer = [], onClose = null, className = '' }) {
  const root = $('#modalRoot');
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal ${className}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <header class="modal-head">
        <h2></h2>
        <button class="icon-btn" data-close aria-label="Fechar">✕</button>
      </header>
      <div class="modal-body"></div>
      <footer class="modal-foot"></footer>
    </div>`;
  backdrop.querySelector('h2').textContent = title;
  const bodyEl = backdrop.querySelector('.modal-body');
  if (body instanceof Node) bodyEl.append(body);
  else bodyEl.innerHTML = body;

  const footEl = backdrop.querySelector('.modal-foot');
  footer.forEach(cfg => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn ${cfg.kind || 'ghost'}`;
    btn.textContent = cfg.label;
    if (cfg.id) btn.id = cfg.id;
    btn.addEventListener('click', () => {
      if (cfg.onClick) cfg.onClick(close);
      else close();
    });
    footEl.append(btn);
  });
  if (!footer.length) footEl.hidden = true;

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    backdrop.classList.remove('open');
    setTimeout(() => backdrop.remove(), 170);
    onClose?.();
  };
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    if (root.lastElementChild !== backdrop) return;
    close();
  };
  document.addEventListener('keydown', onKey);
  backdrop.querySelectorAll('[data-close]').forEach(el => el.addEventListener('click', close));
  backdrop.addEventListener('mousedown', e => { if (e.target === backdrop) close(); });

  root.append(backdrop);
  requestAnimationFrame(() => {
    backdrop.classList.add('open');
    const focusable = backdrop.querySelector('[data-autofocus]') ||
      backdrop.querySelector('.modal-foot .btn.primary, .modal-foot .btn.danger') ||
      backdrop.querySelector('input, textarea, select') ||
      backdrop.querySelector('.modal-foot .btn') ||
      backdrop.querySelector('.modal-head .icon-btn');
    focusable?.focus?.();
  });

  return { el: backdrop, close };
}

export function confirmModal({ title = 'Confirmar', message = '', confirmText = 'Confirmar', danger = false }) {
  return new Promise(resolve => {
    let settled = false;
    const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
    openModal({
      title,
      className: 'sm',
      body: `<p class="modal-text">${message}</p>`,
      footer: [
        { label: 'Cancelar', kind: 'ghost', onClick: (close) => { finish(false); close(); } },
        { label: confirmText, kind: danger ? 'danger' : 'primary', onClick: (close) => { finish(true); close(); } },
      ],
      onClose: () => finish(false),
    });
  });
}

export function busy(text = 'Processando…') {
  const el = $('#busy');
  if (!el) return;
  $('#busyText').textContent = text;
  el.hidden = false;
}

export function unbusy() {
  const el = $('#busy');
  if (el) el.hidden = true;
}

export function setBtnBusy(btn, text) {
  if (!btn) return () => {};
  const old = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = text;
  return () => {
    btn.disabled = false;
    btn.innerHTML = old;
  };
}

export function emptyState({ title, text = '', action = '', icon = 'i-book' }) {
  return `<div class="empty-state">
    <svg class="icon"><use href="#${icon}"/></svg>
    <strong>${esc(title)}</strong>
    ${text ? `<p>${esc(text)}</p>` : ''}
    ${action}
  </div>`;
}
