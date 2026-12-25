import { SUPABASE_URL, SUPABASE_ANON_KEY, PDF_BUCKET } from './config.js';
import { normalizeBook } from './util.js';

export const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const BOOKS = 'books';

export async function listBooks() {
  const { data, error } = await sb.from(BOOKS).select('*').order('added', { ascending: false });
  if (error) throw error;
  return (data || []).map(normalizeBook);
}

export async function getBook(id) {
  const { data, error } = await sb.from(BOOKS).select('*').eq('id', id).single();
  if (error) throw error;
  return normalizeBook(data);
}

export async function createBook(row) {
  const { error } = await sb.from(BOOKS).insert(row);
  if (error) throw error;
}

export async function updateBook(id, patch) {
  const { data, error } = await sb.from(BOOKS).update(patch).eq('id', id).select('id');
  if (error) throw error;
  // Com RLS, uma sessão expirada não gera erro: apenas nenhuma linha é alterada.
  if (!data?.length) throw new Error('livro não encontrado ou sessão expirada');
}

export async function deleteBook(id) {
  const { error } = await sb.from(BOOKS).delete().eq('id', id);
  if (error) throw error;
}

export async function uploadPdf(path, file) {
  const { error } = await sb.storage.from(PDF_BUCKET).upload(path, file, {
    contentType: 'application/pdf',
    cacheControl: '3600',
    upsert: false,
  });
  if (error) throw error;
}

export async function downloadPdf(path) {
  const { data, error } = await sb.storage.from(PDF_BUCKET).download(path);
  if (error) throw error;
  return data;
}

export async function removePdf(path) {
  const { error } = await sb.storage.from(PDF_BUCKET).remove([path]);
  if (error) throw error;
}
