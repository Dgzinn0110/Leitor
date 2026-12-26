/* Abertura de PDFs em um só lugar, com as opções de segurança e de fontes. */
const PDFJS_VERSION = '3.11.174';
const WORKER_URL = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.worker.min.js`;
const ASSETS_URL = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/`;

export async function openPdf(data) {
  const lib = window.pdfjsLib;
  if (!lib) throw new Error('o leitor de PDF não carregou; verifique a conexão e recarregue a página');
  lib.GlobalWorkerOptions.workerSrc = WORKER_URL;
  return lib.getDocument({
    data,
    // Nesta versão do PDF.js, um PDF malicioso consegue executar JavaScript
    // na página se a avaliação de código estiver ligada (CVE-2024-4367).
    isEvalSupported: false,
    // Necessários para PDFs em CJK ou que não embutem as fontes padrão.
    cMapUrl: `${ASSETS_URL}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${ASSETS_URL}standard_fonts/`,
  }).promise;
}
