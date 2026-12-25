import { listBooks } from './supabase.js';

export const state = {
  user: null,
  books: [],
  revision: 0,
  lastBookId: localStorage.getItem('leitor:lastBook') || null,
};

export async function refreshBooks() {
  state.books = await listBooks();
  state.revision += 1;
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
  state.books = state.books.filter(b => b.id !== id);
  state.revision += 1;
  if (state.lastBookId === id) {
    state.lastBookId = state.books[0]?.id || null;
    try { localStorage.removeItem('leitor:lastBook'); } catch { /* ignore */ }
  }
}
