import { esc } from './util.js';
import { openModal, confirmModal, toast } from './ui.js';
import { renderMarkdown } from './markdown.js';

export function openNoteEditor(highlight, onSave) {
  const wrap = document.createElement('div');
  wrap.className = 'note-editor';
  wrap.innerHTML = `
    <blockquote class="note-quote">${esc(highlight.text || '')}</blockquote>
    <div class="md-tabs">
      <button type="button" class="active" data-tab="write">Escrever</button>
      <button type="button" data-tab="preview">Prévia</button>
    </div>
    <textarea class="textarea md-input" data-autofocus rows="9" placeholder="Escreva sua anotação em markdown…"></textarea>
    <div class="md-preview md-body" hidden></div>
    <p class="hint">Use **negrito**, *itálico*, listas com -, títulos com #, links e checkboxes.</p>`;

  const ta = wrap.querySelector('textarea');
  const preview = wrap.querySelector('.md-preview');
  const tabs = wrap.querySelectorAll('.md-tabs button');
  ta.value = highlight.note || '';

  const showTab = (tab) => {
    tabs.forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
    const isPreview = tab === 'preview';
    ta.hidden = isPreview;
    preview.hidden = !isPreview;
    if (isPreview) preview.innerHTML = renderMarkdown(ta.value);
    else ta.focus();
  };
  tabs.forEach(t => t.addEventListener('click', () => showTab(t.dataset.tab)));
  ta.addEventListener('input', () => { if (!preview.hidden) preview.innerHTML = renderMarkdown(ta.value); });

  let saving = false;
  const modal = openModal({
    title: 'Anotação',
    body: wrap,
    beforeClose: () => saving || ta.value.trim() === (highlight.note || '').trim() || confirmModal({
      title: 'Descartar anotação?',
      message: 'O que você escreveu ainda não foi salvo.',
      confirmText: 'Descartar',
      danger: true,
    }),
    footer: [
      { label: 'Cancelar', kind: 'ghost' },
      {
        label: 'Salvar anotação',
        kind: 'primary',
        onClick: async (close) => {
          if (saving) return;
          saving = true;
          try {
            await onSave(ta.value.trim());
            close();
          } catch (err) {
            toast('Não consegui salvar a anotação: ' + (err.message || err), 'error');
          } finally {
            saving = false;
          }
        },
      },
    ],
  });

  ta.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      modal.el.querySelector('.modal-foot .btn.primary')?.click();
    }
  });

  requestAnimationFrame(() => ta.focus());
}
