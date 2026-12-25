import { sb } from './supabase.js';
import { state, refreshBooks } from './state.js';
import { $, userNameFromEmail, initials } from './util.js';
import { toast } from './ui.js';
import { addPdfFlow } from './upload.js';
import * as dashboard from './dashboard.js';
import * as library from './library.js';
import * as pages from './pages.js';
import * as notes from './highlights.js';
import * as reader from './reader.js';

const views = { dashboard, library, pages, notes };
const initialized = new Set();
const renderedRevision = new Map();
const enteredViews = new Set();
let lastUid = undefined;
let routeToken = 0;

if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

function initViews() {
  for (const [name, view] of Object.entries(views)) {
    if (initialized.has(name)) continue;
    view.init();
    initialized.add(name);
  }
  reader.init();
}

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [name, id, page] = raw.split('/');
  return { name: name || 'dashboard', id, page: page ? parseInt(page, 10) : null };
}

function setActive(name) {
  document.querySelectorAll('[data-nav]').forEach(a => {
    const active = a.dataset.nav === name;
    a.classList.toggle('active', active);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  requestAnimationFrame(() => placeNavIndicator());
}

const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
let navMoveToken = 0;

function navIndicatorTarget(nav) {
  const active = nav.querySelector('a[data-nav].active');
  if (!active) return null;
  return nav.classList.contains('mobilenav') ? active.querySelector('.icon') : active;
}

function placeNavIndicator({ animate = true } = {}) {
  if (!animate && navMoveToken) return;
  document.querySelectorAll('.nav, .mobilenav').forEach(nav => {
    const ind = nav.querySelector('.nav-ind');
    const target = navIndicatorTarget(nav);
    if (!ind || !target || getComputedStyle(nav).display === 'none') return;

    const navBox = nav.getBoundingClientRect();
    const box = target.getBoundingClientRect();
    if (!navBox.width || !box.width) return;

    const prev = ind.getBoundingClientRect();
    const x = box.left - navBox.left;
    const y = box.top - navBox.top;
    const w = box.width;
    const h = box.height;

    ind.style.transform = `translate3d(${x}px,${y}px,0)`;
    ind.style.width = `${w}px`;
    ind.style.height = `${h}px`;
    ind.dataset.ready = '1';

    const first = !ind.dataset.placed;
    ind.dataset.placed = '1';
    if (!animate || first || reduceMotion?.matches || !prev.width) {
      ind.getAnimations().forEach(a => a.cancel());
      return;
    }

    const fromX = prev.left - navBox.left;
    const fromY = prev.top - navBox.top;
    const dx = x - fromX;
    if (Math.abs(dx) < 0.5 && Math.abs(y - fromY) < 0.5 && Math.abs(w - prev.width) < 0.5) {
      ind.getAnimations().forEach(a => a.cancel());
      return;
    }

    // estica de leve no meio do percurso e assenta no destino
    const stretch = Math.min(10, Math.max(5, Math.abs(dx) * 0.12));
    const midX = (fromX + x) / 2 - Math.sign(dx || 1) * (stretch / 2);
    const midY = (fromY + y) / 2;

    ind.getAnimations().forEach(a => a.cancel());
    navMoveToken += 1;
    const token = navMoveToken;
    const anim = ind.animate([
      { transform: `translate3d(${fromX}px,${fromY}px,0)`, width: `${prev.width}px`, height: `${prev.height}px`, offset: 0 },
      { transform: `translate3d(${midX}px,${midY}px,0)`, width: `${Math.max(w, prev.width) + stretch}px`, height: `${Math.max(h, prev.height) + 2}px`, offset: 0.52 },
      { transform: `translate3d(${x}px,${y}px,0)`, width: `${w}px`, height: `${h}px`, offset: 1 },
    ], { duration: 460, easing: 'cubic-bezier(.2,1.08,.24,1)' });
    anim.finished.then(() => {
      if (token !== navMoveToken) return;
      navMoveToken = 0;
      placeNavIndicator({ animate: false });
    }).catch(() => {});
  });
}

function showView(name) {
  document.querySelectorAll('.view').forEach(v => {
    const target = v.dataset.view === name;
    v.hidden = !target;
    if (target && !enteredViews.has(name)) {
      enteredViews.add(name);
      v.classList.add('enter');
      setTimeout(() => v.classList.remove('enter'), 700);
    }
  });
}

async function route() {
  if (!state.user) return;
  const token = ++routeToken;
  const { name, id, page } = parseHash();

  if (name === 'read' && id) {
    $('#appShell').hidden = true;
    $('#authView').hidden = true;
    setActive('library');
    await reader.close();
    if (token !== routeToken) return;
    await reader.open(id, page);
    return;
  }

  await reader.close();
  if (token !== routeToken) return;
  $('#appShell').hidden = false;
  $('#authView').hidden = true;

  const viewName = views[name] ? name : 'dashboard';
  setActive(viewName);
  showView(viewName);

  // Reaproveita o que já está na tela quando nada mudou desde o último render.
  // Isso evita o "pisca e recarrega" ao alternar entre abas.
  const revision = state.revision;
  const needsRender = viewName === 'pages' || renderedRevision.get(viewName) !== revision;
  if (!needsRender) return;

  try {
    await views[viewName].render();
    if (token === routeToken) renderedRevision.set(viewName, revision);
  } catch (err) {
    toast('Erro ao abrir a aba: ' + (err.message || err), 'error');
  }
}

async function enterApp() {
  const email = state.user?.email || '';
  const name = userNameFromEmail(email);
  $('#userName').textContent = name;
  $('#userAvatar').textContent = initials(name);
  const avatarMobile = $('#userAvatarMobile');
  if (avatarMobile) avatarMobile.textContent = initials(name);
  $('#authErr').textContent = '';
  $('#password').value = '';
  if (!location.hash || location.hash === '#') {
    history.replaceState(null, '', '#/dashboard');
  }
  try {
    await refreshBooks();
  } catch (err) {
    toast('Não consegui carregar a biblioteca: ' + (err.message || err), 'error');
  }
  await route();
}

async function leaveApp() {
  await reader.close();
  state.books = [];
  renderedRevision.clear();
  enteredViews.clear();
  $('#appShell').hidden = true;
  $('#authView').hidden = false;
  $('#password').value = '';
  $('#authErr').textContent = '';
  history.replaceState(null, '', '#/');
}

async function doAuth(kind) {
  const email = $('#email').value.trim();
  const password = $('#password').value;
  const err = $('#authErr');
  err.textContent = '';
  if (!email || password.length < 6) {
    err.textContent = 'Preencha e-mail e senha (mínimo 6 caracteres).';
    return;
  }
  const signin = $('#signin');
  const signup = $('#signup');
  const oldIn = signin.textContent;
  const oldUp = signup.textContent;
  signin.disabled = signup.disabled = true;
  (kind === 'up' ? signup : signin).textContent = 'Aguarde…';
  try {
    const fn = kind === 'up' ? sb.auth.signUp : sb.auth.signInWithPassword;
    const { data, error } = await fn.call(sb.auth, { email, password });
    if (error) { err.textContent = error.message; return; }
    if (kind === 'up' && !data.session) {
      err.textContent = 'Conta criada. Confirme o e-mail que você recebeu e depois entre.';
    }
  } catch (e) {
    err.textContent = e.message || 'Não foi possível entrar.';
  } finally {
    signin.disabled = signup.disabled = false;
    signin.textContent = oldIn;
    signup.textContent = oldUp;
  }
}

function applyTheme(theme) {
  const dark = theme === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  try { localStorage.setItem('leitor:theme', dark ? 'dark' : 'light'); } catch { /* ignore */ }
  const btn = $('#themeBtn');
  if (btn) {
    btn.querySelector('use')?.setAttribute('href', dark ? '#i-sun' : '#i-moon');
    btn.setAttribute('aria-label', dark ? 'Usar tema claro' : 'Usar tema escuro');
    btn.title = dark ? 'Usar tema claro' : 'Usar tema escuro';
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = dark ? '#17142F' : '#F0F6F6';
}

function bindStatic() {
  $('#authForm').addEventListener('submit', e => {
    e.preventDefault();
    doAuth('in');
  });
  $('#signup').addEventListener('click', () => doAuth('up'));
  $('#logoutBtn').addEventListener('click', () => sb.auth.signOut());
  $('#logoutBtnMobile')?.addEventListener('click', () => sb.auth.signOut());

  let savedTheme = null;
  try { savedTheme = localStorage.getItem('leitor:theme'); } catch { /* ignore */ }
  applyTheme(savedTheme === 'dark' ? 'dark' : document.documentElement.dataset.theme);
  $('#themeBtn')?.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });

  $('#sideAdd').addEventListener('click', async () => {
    const id = await addPdfFlow($('#sideAdd'));
    if (!id) return;
    const { name } = parseHash();
    if (name === 'library') library.render();
    else location.hash = '#/library';
  });
}

bindStatic();
initViews();

sb.auth.onAuthStateChange((_event, session) => {
  const uid = session?.user?.id || null;
  if (uid === lastUid) return;
  lastUid = uid;
  state.user = session?.user || null;
  if (uid) enterApp();
  else leaveApp();
});

window.addEventListener('hashchange', () => { route(); });

let navResizeRaf = 0;
window.addEventListener('resize', () => {
  cancelAnimationFrame(navResizeRaf);
  navResizeRaf = requestAnimationFrame(() => placeNavIndicator({ animate: false }));
});
document.fonts?.ready.then(() => placeNavIndicator({ animate: false }));

if ('ResizeObserver' in window) {
  const navObserver = new ResizeObserver(() => placeNavIndicator({ animate: false }));
  document.querySelectorAll('.nav, .mobilenav').forEach(nav => navObserver.observe(nav));
}
