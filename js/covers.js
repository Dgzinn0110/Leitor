import { downloadPdf } from './supabase.js';

const DB_NAME = 'leitor-db';
const STORE = 'covers';
const VERSION = 1;
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('IndexedDB indisponível')); return; }
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function idbGet(key) {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch { return null; }
}

async function idbSet(key, value) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* cache é best-effort */ }
}

async function idbDel(key) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* ignore */ }
}

export const coverKey = (book) => `${book.id}|${book.file_path}`;

export async function getCover(book) {
  if (!book?.file_path) return null;
  return idbGet(coverKey(book));
}

export async function saveCover(book, dataUrl) {
  if (!book?.file_path || !dataUrl) return;
  await idbSet(coverKey(book), dataUrl);
}

export async function deleteCover(book) {
  if (!book?.file_path) return;
  await idbDel(coverKey(book));
}

export async function renderCoverFromBlob(blob) {
  if (!window.pdfjsLib) throw new Error('PDF.js não carregou');
  const data = new Uint8Array(await blob.arrayBuffer());
  const doc = await window.pdfjsLib.getDocument({ data }).promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = 360 / base.width;
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(vp.width));
    canvas.height = Math.max(1, Math.floor(vp.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    doc.destroy();
  }
}

/* fila com concorrência 1 para não baixar vários PDFs de uma vez */
let active = 0;
const waiters = [];
const inflight = new Map();

function withSlot(task) {
  return new Promise((resolve, reject) => {
    const run = () => {
      active++;
      task().then(resolve, reject).finally(() => {
        active--;
        const next = waiters.shift();
        if (next) next();
      });
    };
    if (active < 1) run();
    else waiters.push(run);
  });
}

export function queueCover(book, cb) {
  if (!book?.file_path) return;
  const key = coverKey(book);
  if (inflight.has(key)) {
    inflight.get(key).then(cb).catch(() => {});
    return;
  }
  const promise = withSlot(async () => {
    let url = await getCover(book);
    if (!url) {
      const blob = await downloadPdf(book.file_path);
      url = await renderCoverFromBlob(blob);
      await saveCover(book, url);
    }
    return url;
  });
  inflight.set(key, promise);
  promise.then(cb).catch(() => {}).finally(() => inflight.delete(key));
}
