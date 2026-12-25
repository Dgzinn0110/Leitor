import { uploadPdf, createBook, removePdf } from './supabase.js';
import { refreshBooks, state } from './state.js';
import { cleanTitle, uuid, esc } from './util.js';
import { toast, setBtnBusy, confirmModal } from './ui.js';
import { renderCoverFromBlob, saveCover } from './covers.js';
import { openPdf } from './pdf.js';

const MAX_FREE = 50 * 1024 * 1024;

function choosePdf() {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf,.pdf';
    input.style.display = 'none';
    document.body.append(input);
    let done = false;
    const finish = (file) => {
      if (done) return;
      done = true;
      input.remove();
      resolve(file);
    };
    input.addEventListener('change', () => finish(input.files?.[0] || null), { once: true });
    input.addEventListener('cancel', () => finish(null), { once: true });
    input.click();
  });
}

let uploading = false;

export async function addPdfFlow(btn) {
  if (uploading) { toast('Aguarde: já há um PDF sendo enviado.'); return null; }
  if (!state.user) { toast('Faça login primeiro.', 'error'); return null; }
  const file = await choosePdf();
  if (!file) return null;

  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!isPdf) { toast('Escolha um arquivo PDF.', 'error'); return null; }

  if (file.size > MAX_FREE) {
    const ok = await confirmModal({
      title: 'Arquivo grande',
      message: `Este PDF tem <strong>${esc((file.size / 1024 / 1024).toFixed(1))} MB</strong>. O plano gratuito do Supabase aceita até 50 MB por arquivo. Se o seu projeto tiver limite maior, pode continuar.`,
      confirmText: 'Continuar mesmo assim',
    });
    if (!ok) return null;
  }

  if (uploading) return null;
  uploading = true;
  const restore = setBtnBusy(btn, 'Lendo PDF…');
  const stage = (text) => { if (btn) btn.textContent = text; };

  try {
    const buffer = await file.arrayBuffer();
    let doc;
    try {
      doc = await openPdf(new Uint8Array(buffer));
    } catch (err) {
      if (err?.name === 'PasswordException') throw new Error('este PDF é protegido por senha');
      if (err?.name === 'InvalidPDFException') throw new Error('o arquivo está corrompido ou não é um PDF');
      throw err;
    }
    const pages = doc.numPages;
    doc.destroy();

    const id = uuid();
    const path = `${state.user.id}/${id}.pdf`;

    stage('Enviando PDF…');
    await uploadPdf(path, file);

    stage('Salvando…');
    try {
      await createBook({
        id,
        name: cleanTitle(file.name),
        pages,
        file_path: path,
      });
    } catch (err) {
      await removePdf(path).catch(() => {});
      throw err;
    }

    stage('Gerando capa…');
    try {
      const cover = await renderCoverFromBlob(file);
      await saveCover({ id, file_path: path }, cover);
    } catch { /* capa é opcional */ }

    await refreshBooks();
    toast('PDF adicionado à biblioteca.', 'success');
    return id;
  } catch (err) {
    toast('Não consegui adicionar: ' + (err.message || err), 'error');
    return null;
  } finally {
    restore();
    uploading = false;
  }
}
