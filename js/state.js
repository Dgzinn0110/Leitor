import { listBooks } from './supabase.js';
import { applyDraft, clearDraft, syncDrafts } from './drafts.js';

function storedLastBook() {
  try { return localStorage.getItem('leitor:lastBook'); } catch { return null; }
}

export const state = {
  user: null,
  books: [],
  revision: 0,
  loadError: null,
  lastBookId: storedLastBook(),
};

export async function refreshBooks() {
  try {
    state.books = (await listBooks()).map(applyDraft);
    state.loadError = null;
  } catch (err) {
    state.loadError = err;
    throw err;
  }
  state.revision += 1;
  syncDrafts(state.books);
  return state.books;
}

export function bookById(id) {
  return state.books.find(b => b.id === id) || null;
}

export function rememberBook(id) {
  state.lastBookId = id;
  try { localStorage.setItem('leitor:lastBook', id); } catch { /* ignore */ }
}

export function replaceBook(book) {
  const i = state.books.findIndex(b => b.id === book.id);
  if (i >= 0) state.books[i] = book;
  else state.books.unshift(book);
  state.revision += 1;
}

export function forgetBook(id) {
  clearDraft(id);
  state.books = state.books.filter(b => b.id !== id);
  state.revision += 1;
  if (state.lastBookId === id) {
    state.lastBookId = state.books[0]?.id || null;
    try { localStorage.removeItem('leitor:lastBook'); } catch { /* ignore */ }
  }
}
