/* LOCALMATCH’S — front-end (PWA). O mesmo arquivo roda dentro do Apps Script (HtmlService). */
(() => {
'use strict';

/* =========================================================================
 * Configuração e estado
 * ========================================================================= */
const CFG = window.LM_CONFIG || {};
const HAS_GAS = !!(window.google && google.script && google.script.run);
const $ = (s, root = document) => root.querySelector(s);
const app = $('#app');

/** Grupos desligado por enquanto (código e dados guardados para depois). */
const FEATURES = { groups: false };
const qs = new URLSearchParams(location.search);
const clean = v => String(v || '').replace(/[^A-Za-z0-9_-]/g, '');
const boot = window.LM_BOOT || { venueId: clean(qs.get('venue')), qrToken: clean(qs.get('qr')), waiterToken: clean(qs.get('garcom')), resgate: clean(qs.get('resgate')).slice(0, 8) };
/* O aparelho da equipe guarda o link do garçom: assim, quando o garçom lê o QR de retirada com a câmera do celular, o app abre já confirmando. */
try { if (boot.waiterToken) localStorage.setItem('lm_staff', boot.waiterToken); else if (boot.resgate && localStorage.getItem('lm_staff')) boot.waiterToken = clean(localStorage.getItem('lm_staff')); } catch (e) {}
if (!boot.venueId && sessionStorage.getItem('lm_pending_qr')) {
  try { Object.assign(boot, JSON.parse(sessionStorage.getItem('lm_pending_qr'))); } catch (e) {}
}
if (boot.venueId && boot.qrToken) sessionStorage.setItem('lm_pending_qr', JSON.stringify({ venueId: boot.venueId, qrToken: boot.qrToken }));
const plusReturn = qs.get('plus') === 'assinatura';
const payReturn = qs.get('pagamento') ? { order: clean(qs.get('pagamento')), status: clean(qs.get('collection_status') || qs.get('status')) } : null;
if (FEATURES.groups && qs.get('grupo')) sessionStorage.setItem('lm_pending_group', String(qs.get('grupo')).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64));
if (location.search && !window.LM_BOOT) { try { history.replaceState({}, '', location.pathname); } catch (e) {} }

let token = localStorage.getItem('lm_token') || '';
let me = null, view = 'home', authMode = 'login', verifyEmail = '';
let currentVenue = null, checkin = null, discovery = [], discoverIndex = 0, swipeBusy = false;
let likesLeft = null; // curtidas comuns que ainda restam hoje (null = o servidor ainda não disse)
let likesInfo = null, likedMe = null; // { likesPerDay, freeLikesLeft, extraLikes, likesResetAt } para o contador de 24h em cima do baralho
const swiped = new Set(); // perfis já avaliados nesta sessão (o deck em cache não os mostra de novo)
let activeMatch = null, chatPerson = null, chatEndsAt = 0;
let activeGroup = null, currentGroup = null, groupInvite = null, groupChat = null, groupDeck = [], groupDeckIdx = 0;
let chatTimer = null, chatTick = null, notificationTimer = null, waiterTimer = null, venueStatusTimer = null, slideTimer = null;
let chatPollLock = false, notificationPollLock = false, unread = 0, lastNoticeId = null;
let waiterToken = boot.waiterToken || '';
let adminFin = null, adminTickets = [];
let installPrompt = null;

/* =========================================================================
 * Utilitários
 * ========================================================================= */
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = s => { try { return new Date(s).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } };
const fmtTime = s => { try { return new Date(s).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } };
const money = n => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const minutesLeft = iso => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 60000));
const firstName = n => String(n || '').split(' ')[0];
const stars = avg => { const r = Math.round(Number(avg) || 0); return '★'.repeat(r) + '☆'.repeat(5 - r); };
const hue = id => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) % 360; return 330 + (h % 50); };
const coverStyle = id => `background:radial-gradient(80% 90% at 20% 10%,hsl(${hue(id)} 85% 32%),transparent 70%),radial-gradient(70% 80% at 90% 100%,hsl(${hue(id) + 20} 80% 22%),transparent 70%),#140608`;

/* Converte "DD/MM/AAAA" para "AAAA-MM-DD" (formato que o servidor já recebia) e valida a data e a idade. */
function isoBirth(v) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(v || '').trim());
  if (!m) throw new Error('Digite a data como dia/mês/ano. Ex.: 25/03/2000.');
  const [, dd, mm, yyyy] = m, d = new Date(+yyyy, +mm - 1, +dd), now = new Date();
  if (+yyyy < 1900 || d.getDate() !== +dd || d.getMonth() !== +mm - 1) throw new Error('Essa data de nascimento não existe.');
  if (d > new Date(now.getFullYear() - 18, now.getMonth(), now.getDate())) throw new Error('É preciso ter 18 anos ou mais.');
  return `${yyyy}-${mm}-${dd}`;
}

/* Atalhos do chat, busca de bares e relatório da noite */
const QUICK_MSGS = ['Tô no balcão 🍹', 'Tô perto da pista 💃', 'Tô na entrada 🚪', 'Bora se encontrar? 👋', 'Como você tá vestido(a)? 👀'];
let venueQuery = '', warnedChat = null, nightReport = '';
function filterVenues() {
  const q = venueQuery.trim().toLowerCase();
  document.querySelectorAll('.venue-card').forEach(c => { c.style.display = c.textContent.toLowerCase().includes(q) ? '' : 'none'; });
}
/* Ícones (SVG 24x24) */
const ICONS = {
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  card: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6.5 15h4"/>',
  pix: '<path d="M12 2.8l3.6 3.6-3.6 3.6-3.6-3.6zM12 14l3.6 3.6-3.6 3.6-3.6-3.6zM2.8 12l3.6-3.6 3.6 3.6-3.6 3.6zM14 12l3.6-3.6 3.6 3.6-3.6 3.6z"/>',
  cash: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 9.5v5M18 9.5v5"/>',
  flame: '<path d="M12 2.5c.9 3.6 5.8 5.7 5.8 11.2a5.8 5.8 0 0 1-11.6 0c0-2.9 1.7-4.8 3-5.8.1 2 1 3.1 2.3 3.2-.9-3.5.2-6.4.5-8.6z"/>',
  heart: '<path d="M12 20.3s-7.6-4.6-9.4-9.2C1.3 7.7 3.6 4.3 7.1 4.3c2 0 3.6 1.1 4.9 2.9 1.3-1.8 2.9-2.9 4.9-2.9 3.5 0 5.8 3.4 4.5 6.8-1.8 4.6-9.4 9.2-9.4 9.2z"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  star: '<path d="M12 3.3l2.7 5.5 6 .9-4.4 4.2 1.1 6-5.4-2.9-5.4 2.9 1.1-6-4.4-4.2 6-.9z"/>',
  chat: '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 3.5V17H6.5A2.5 2.5 0 0 1 4 14.5z"/><path d="M8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c1.3-3.7 4.2-5.5 7.5-5.5s6.2 1.8 7.5 5.5"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  glass: '<path d="M5 4h14l-7 8.5zM12 12.5V20M8 20h8M8.5 8h7"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 21a2 2 0 0 0 4 0"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  back: '<path d="M19 12H5M11 5.5L4.5 12l6.5 6.5"/>',
  send: '<path d="M4.5 12L20 4.5 15.5 20l-3-6.5z"/><path d="M12.5 13.5L20 4.5"/>',
  more: '<circle cx="12" cy="5.5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="18.5" r="1.4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.2"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M4 7.5l8 5.5 8-5.5"/>',
  lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  id: '<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="9" cy="11" r="2"/><path d="M5.8 16c.6-1.4 1.8-2 3.2-2s2.6.6 3.2 2M14.5 10h4M14.5 13.5h3"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  camera: '<path d="M4 8.5h3l2-2.5h6l2 2.5h3V19H4z"/><circle cx="12" cy="13" r="3.5"/>',
  qr: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2.5v2.5H14zM17.5 17.5H20V20h-2.5zM14 18.5V20M20 14v1.5"/>',
  store: '<path d="M4 9.5L5.5 4h13L20 9.5M4 9.5h16M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0M5.5 12.5V20h13v-7.5M10 20v-4.5h4V20"/>',
  shield: '<path d="M12 3l7.5 3v5.5c0 4.5-3.2 8-7.5 9.5-4.3-1.5-7.5-5-7.5-9.5V6z"/><path d="M9 12l2 2 4-4"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  checks: '<path d="M2.5 12.5l4 4L15 8M10.5 15.5l1 1L21.5 8"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  refresh: '<path d="M20 11.5a8 8 0 1 1-2.4-5.7M20 4.5v5h-5"/>',
  logout: '<path d="M14 4h4.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H14M10 16.5L5.5 12 10 7.5M5.5 12H15"/>',
  trash: '<path d="M4.5 6.5h15M9.5 6.5v-2h5v2M6.5 6.5l1 13.5h9l1-13.5"/>',
  chev: '<path d="M9 5.5l6.5 6.5L9 18.5"/>',
  bolt: '<path d="M13 2.5L5 13.5h6l-1 8 8-11h-6z"/>',
  users: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 19.5c1-3.3 3.4-5 6.5-5s5.5 1.7 6.5 5M16 5.2a3.5 3.5 0 0 1 0 6.6M18 14.8c1.8.6 3 2.2 3.5 4.7"/>',
  link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="M4 18l5-5 4 4 3-3 4 4"/>',
  flag: '<path d="M5 21V4M5 4.5h11l-2 4 2 4H5"/>',
  ban: '<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>',
  download: '<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
  chart: '<path d="M4 20V11M10 20V5M16 20v-8M21 20H3"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  gps: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
};
const FILLED = new Set(['flame', 'more']);
const icon = (name, cls = '') => `<svg class="ic ${FILLED.has(name) ? 'fill ' : ''}${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;
const iconFill = (name, cls = '') => `<svg class="ic fill ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;

const LOGO = `<img class="logo-pin" src="img/logo-emblema.webp" alt="" aria-hidden="true">`;
const WORDMARK = (cls = '') => `<img class="wordmark ${cls}" src="img/logo-nome.webp" alt="LOCALMATCH’S">`;
const WAVES = `<svg class="waves" viewBox="0 0 400 200" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="lmw" x1="0" x2="1"><stop offset="0" style="stop-color:var(--red)" stop-opacity="0"/><stop offset=".55" style="stop-color:var(--red)"/><stop offset="1" style="stop-color:var(--red)" stop-opacity=".1"/></linearGradient><filter id="lmb"><feGaussianBlur stdDeviation="7"/></filter></defs><path d="M-20 150C70 100 170 190 420 95" stroke="url(#lmw)" stroke-width="22" fill="none" filter="url(#lmb)" opacity=".55"/><path d="M-20 160C90 120 210 205 420 115" stroke="url(#lmw)" stroke-width="2.2" fill="none"/><path d="M-20 172C110 140 230 215 420 135" stroke="url(#lmw)" stroke-width="1.2" fill="none" opacity=".7"/><path d="M-20 186C130 160 250 222 420 156" stroke="url(#lmw)" stroke-width=".8" fill="none" opacity=".5"/></svg>`;

function toast(msg, error = false) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const el = document.createElement('div');
  el.className = 'toast' + (error ? ' error' : '');
  el.setAttribute('role', error ? 'alert' : 'status');
  el.innerHTML = icon(error ? 'info' : 'check', 'sm') + `<span>${esc(msg)}</span>`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

/* =========================================================================
 * API: google.script.run (dentro do Apps Script) ou fetch (PWA hospedado)
 * ========================================================================= */
/* Leituras que não mudam nada no servidor. Qualquer outra ação, quando dá certo, invalida o cache. */
const READS = new Set(['app.home', 'checkin.mine', 'discover.list', 'venue.list', 'venue.public', 'venue.mine', 'venue.qr', 'social.matches', 'chat.messages', 'group.mine', 'group.get', 'group.discover', 'group.messages', 'group.matchFriends', 'auth.me', 'billing.credits', 'social.likedMe', 'notification.list', 'drink.sendable', 'drink.sender', 'waiter.orders', 'waiter.publicOrders', 'menu.owner', 'admin.overview', 'admin.venues', 'admin.reports', 'admin.users', 'admin.finance', 'admin.support', 'admin.reportContext', 'support.mine', 'drink.mine', 'drink.pickups', 'staff.panel', 'help.mine', 'night.recap']);
/* O que cada tipo de ação pode ter mudado (além do próprio domínio). */
const TOUCHES = { social: ['chat', 'notification'], drink: ['social', 'notification', 'chat'], checkin: ['venue', 'auth', 'discover'], menu: ['venue', 'drink'], waiter: ['venue', 'admin'], profile: ['auth'], billing: ['auth'], review: ['venue'], group: ['notification', 'venue'], venue: ['menu', 'admin', 'drink'], admin: ['venue', 'notification', 'support'], support: ['admin', 'notification'], chat: ['social'], notification: ['drink'], help: ['checkin', 'staff', 'notification'], notice: ['staff', 'checkin', 'notification'], poll: ['staff', 'checkin', 'notification'] };
const viewCache = new Map();
function invalidate(action) {
  const dom = action.split('.')[0], hit = new Set([dom, ...(TOUCHES[dom] || [])]);
  for (const k of [...viewCache.keys()]) if (hit.has(k.split('.')[0])) viewCache.delete(k);
}
function rpc(action, payload = {}) {
  const p = rpcRaw(action, payload);
  if (READS.has(action)) return p;
  // Curtida sem match não muda a lista de matches: mantém o cache para a aba abrir na hora.
  return p.then(d => { if (!(action === 'social.swipe' && !(d && d.match))) invalidate(action); return d; });
}
/* Navegação: cada troca de tela ganha um número; resposta que chega depois que a pessoa já saiu da tela é ignorada. */
let navSeq = 0, paintedSeq = -1, refreshPending = false;
const cacheKey = (action, payload) => action + ':' + JSON.stringify(payload);
const cacheGet = (action, payload = {}) => { const h = viewCache.get(cacheKey(action, payload)); return h && h.data; };
/* Leitura para montar tela: mostra na hora o que já está em cache e atualiza por trás. */
function vrpc(action, payload = {}, opts = {}) {
  const key = cacheKey(action, payload), hit = viewCache.get(key), seqAt = navSeq;
  const fetchIt = () => rpcRaw(action, payload).then(d => {
    const changed = !hit || JSON.stringify(hit.data) !== JSON.stringify(d);
    viewCache.set(key, { data: d, t: Date.now() });
    if (hit && changed && opts.refresh !== false) softRefresh(seqAt);
    return d;
  });
  const guard = d => seqAt === navSeq ? d : new Promise(() => {});
  if (hit) {
    if (Date.now() - hit.t > 2500) fetchIt().catch(() => {});
    return Promise.resolve(hit.data).then(guard);
  }
  return fetchIt().then(guard);
}
/* Busca antecipada das abas mais usadas, para o primeiro clique já abrir pronto. */
function warm(action, payload = {}) {
  if (viewCache.has(cacheKey(action, payload))) return;
  rpcRaw(action, payload).then(d => viewCache.set(cacheKey(action, payload), { data: d, t: Date.now() })).catch(() => {});
}
function softRefresh(seqAt) {
  if (refreshPending) return;
  refreshPending = true;
  setTimeout(() => {
    refreshPending = false;
    if (seqAt !== navSeq || !me || $('#lm-sheet') || $('.match-screen') || swipeBusy) return;
    const a = document.activeElement;
    if (a && app.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
    const y = window.scrollY;
    renderView(view).then(() => window.scrollTo(0, y)).catch(() => {});
  }, 60);
}
function rpcRaw(action, payload = {}) {
  const body = Object.assign({}, payload, { token });
  if (HAS_GAS) {
    return new Promise((resolve, reject) => {
      google.script.run
        .withSuccessHandler(r => (r && r.ok) ? resolve(r.data) : reject(new Error((r && r.error) || 'Falha na operação.')))
        .withFailureHandler(e => reject(new Error((e && e.message) || String(e))))
        .api(action, body);
    });
  }
  if (!CFG.API_URL) return Promise.reject(new Error('API não configurada. Preencha API_URL em config.js.'));
  return fetch(CFG.API_URL, {
    method: 'POST',
    // text/plain evita o preflight CORS, que o Apps Script não responde.
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ lm: 'api', action, payload: body }),
    redirect: 'follow',
  }).then(r => {
    if (!r.ok) throw new Error('Servidor indisponível (' + r.status + ').');
    return r.json().catch(() => { throw new Error('Resposta inválida do servidor. Confira se a implantação está como "Qualquer pessoa".'); });
  }).then(r => {
    if (r && r.ok) return r.data;
    throw new Error((r && r.error) || 'Falha na operação.');
  }, e => {
    if (e instanceof TypeError) throw new Error(navigator.onLine ? 'Não foi possível conectar ao servidor.' : 'Você está sem internet.');
    throw e;
  });
}
const isAuthError = e => /sess[aã]o expirou|fa[çc]a login|conta indispon/i.test(String(e && e.message));

/* =========================================================================
 * Telas sem login: splash, onboarding, autenticação, localização
 * ========================================================================= */
function splash() {
  app.innerHTML = `<div class="splash"><div class="lights"></div><div class="brand-stack">${LOGO}${WORDMARK()}<p class="tag">Encontre pessoas nas festas da sua cidade.</p><div class="loader"></div></div></div>`;
}

const SLIDES = [
  ['Viva a festa', 'com novas conexões', 'Conheça pessoas, faça amizades e aproveite ainda mais a noite.'],
  ['Só quem está', 'no mesmo lugar', 'Faça check-in pelo QR Code do bar e veja quem está curtindo a mesma festa que você.'],
  ['Deu match?', 'Corre que é rápido', 'A conversa dura 30 minutos. Combine de se encontrar enquanto a noite está acontecendo.'],
];
function onboardingRender() {
  clearTimers();
  app.innerHTML = `<div class="scene onb-scene"><div class="onb-bg" aria-hidden="true">${SLIDES.map((_, k) => `<img src="img/onb${k + 1}.webp" alt="" class="${k ? '' : 'on'}" ${k ? 'loading="lazy"' : 'fetchpriority="high"'}>`).join('')}</div>${WAVES}
    <div class="onb-top compact"><div class="brand-row">${LOGO}${WORDMARK('sm')}</div></div>
    <div class="onb">
      <div class="slides" id="slides">${SLIDES.map(s => `<div class="slide"><div class="bar"></div><h1 class="display">${esc(s[0])}<br>${esc(s[1])}</h1><p>${esc(s[2])}</p></div>`).join('')}</div>
      <div class="dots" id="dots">${SLIDES.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>
      <div class="stack"><button class="btn" data-mode="register">Criar conta</button><button class="btn outline" data-mode="login">Entrar</button></div>
      <p class="legal">Ao continuar, você concorda com nossos <a href="termos.html" target="_blank" rel="noopener">Termos de Uso</a> e <a href="privacidade.html" target="_blank" rel="noopener">Política de Privacidade</a>.<br>Exclusivo para maiores de 18 anos.</p>
      <p class="legal"><a href="sobre/">Conheça o LOCALMATCH’S</a></p>
    </div></div>`;
  const slides = $('#slides'), dots = [...document.querySelectorAll('#dots i')], bgs = [...document.querySelectorAll('.onb-bg img')];
  let i = 0;
  slides.addEventListener('scroll', () => { const n = Math.round(slides.scrollLeft / slides.clientWidth); if (n !== i) { i = n; dots.forEach((d, k) => d.classList.toggle('on', k === i)); bgs.forEach((g, k) => g.classList.toggle('on', k === i)); } }, { passive: true });
  slideTimer = setInterval(() => { if (!document.body.contains(slides)) return clearInterval(slideTimer); slides.scrollTo({ left: ((i + 1) % SLIDES.length) * slides.clientWidth, behavior: 'smooth' }); }, 4500);
}

function field(iconName, inputHtml, label = '') {
  return `<div class="field">${label ? `<label>${label}</label>` : ''}<div class="input">${iconName ? icon(iconName, 'sm') : ''}${inputHtml}</div></div>`;
}
function passwordField(name, placeholder, auto) {
  return `<div class="field"><div class="input">${icon('lock', 'sm')}<input name="${name}" type="password" placeholder="${placeholder}" minlength="8" required autocomplete="${auto}"><button type="button" class="peek" data-action="peek" aria-label="Mostrar senha">${icon('eye', 'sm')}</button></div></div>`;
}
function authRender() {
  clearTimers();
  const titles = { login: 'Entre e faça parte da festa!', register: 'Crie sua conta e chegue chegando.', forgot: 'Vamos recuperar seu acesso.', reset: 'Defina uma nova senha.', verify: 'Confirme seu e-mail.' };
  const qrBanner = boot.venueId && boot.qrToken ? `<div class="qr-banner">${icon('qr')}<span>Entre na sua conta para concluir o check-in neste bar.</span></div>` : '';
  app.innerHTML = `<div class="scene"><div class="lights" style="opacity:.6"></div>${WAVES}
    <div class="auth">
      <button class="icon-btn back" data-action="to-onboarding" aria-label="Voltar">${icon('back')}</button>
      <div class="auth-head">${LOGO.replace('class="logo-pin"', 'class="logo-pin" style="width:52px"')}${WORDMARK()}<p>${titles[authMode]}</p></div>
      ${qrBanner}${authFormHtml()}
    </div></div>`;
}
function authFormHtml() {
  if (authMode === 'login') return `<form class="form" data-form="login">
      ${field('mail', '<input name="email" type="email" placeholder="Seu e-mail" autocomplete="email" required>')}
      ${passwordField('password', 'Sua senha', 'current-password')}
      <label class="check"><input type="checkbox" name="remember" checked> Manter conectado neste aparelho</label>
      <button class="btn">Entrar</button>
      <div class="divider">ou</div>
      <div class="auth-links"><button type="button" class="link" data-mode="register">Criar conta</button><button type="button" class="link plain" data-mode="forgot">Esqueceu sua senha?</button></div>
    </form>`;
  if (authMode === 'register') return `<form class="form" data-form="register">
      ${field('user', '<input name="name" placeholder="Nome completo" required maxlength="100" autocomplete="name">')}
      ${field('id', '<input name="cpf" inputmode="numeric" placeholder="CPF" maxlength="14" required data-mask="cpf">')}
      ${field('mail', '<input name="email" type="email" placeholder="E-mail" required autocomplete="email">')}
      ${field('calendar', '<input name="birthDate" inputmode="numeric" placeholder="DD/MM/AAAA" maxlength="10" required autocomplete="bday" data-mask="date">', 'Data de nascimento (dia/mês/ano)')}
      <div class="grid2">
        ${field('', `<select name="gender" required><option value="">Selecione</option>${GENDERS.map(g => `<option>${g}</option>`).join('')}</select>`, 'Eu sou')}
        ${field('', `<select name="interest" required><option value="">Selecione</option>${INTERESTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`, 'Quero conhecer')}
      </div>
      ${passwordField('password', 'Senha (mín. 8 caracteres)', 'new-password')}
      <label class="check"><input type="checkbox" name="terms" required> <span>Tenho 18 anos ou mais e aceito os <a href="termos.html" target="_blank" rel="noopener">Termos de Uso</a> e a <a href="privacidade.html" target="_blank" rel="noopener">Política de Privacidade</a>.</span></label>
      <button class="btn">Criar conta</button>
      <div class="auth-links"><button type="button" class="link plain" data-mode="login">Já tenho conta</button></div>
    </form>`;
  if (authMode === 'verify') return `<form class="form" data-form="verify">
      <p class="lead center">Enviamos um código de 6 dígitos para <b class="break">${esc(verifyEmail)}</b>. Digite aqui para confirmar seu e-mail e entrar.</p>
      ${field('lock', '<input name="code" inputmode="numeric" placeholder="Código de 6 dígitos" minlength="6" maxlength="6" required autocomplete="one-time-code">')}
      <button class="btn">Confirmar e entrar</button>
      <p class="tiny center" style="opacity:.75">Não chegou? Olhe a caixa de spam ou promoções.</p>
      <div class="auth-links"><button type="button" class="link plain" data-action="resend-code">Reenviar código</button><button type="button" class="link plain" data-mode="login">Voltar ao login</button></div>
    </form>`;
  if (authMode === 'forgot') return `<form class="form" data-form="forgot">
      <p class="lead center">Informe seu e-mail. Se houver uma conta, enviaremos um código de 6 dígitos.</p>
      ${field('mail', '<input name="email" type="email" placeholder="Seu e-mail" required>')}
      <button class="btn">Enviar código</button>
      <div class="auth-links"><button type="button" class="link plain" data-mode="reset">Já tenho um código</button><button type="button" class="link plain" data-mode="login">Voltar ao login</button></div>
    </form>`;
  return `<form class="form" data-form="reset">
      ${field('mail', '<input name="email" type="email" placeholder="Seu e-mail" required>')}
      ${field('lock', '<input name="code" inputmode="numeric" placeholder="Código de 6 dígitos" minlength="6" maxlength="6" required>')}
      ${passwordField('password', 'Nova senha', 'new-password')}
      <button class="btn">Alterar senha</button>
      <div class="auth-links"><button type="button" class="link plain" data-mode="login">Voltar ao login</button></div>
    </form>`;
}
function locationAskRender(next) {
  app.innerHTML = `<div class="scene"><div class="map-grid"></div><div class="onb" style="justify-content:center;text-align:center">
    <div class="pin-pulse" style="margin-bottom:60px">${iconFill('pin')}</div>
    <h1 class="display">Compartilhe sua<br>localização</h1>
    <p class="lead" style="margin:12px auto 34px;max-width:300px">Assim confirmamos que você está mesmo no bar e mostramos quem está na mesma festa.</p>
    <div class="stack"><button class="btn" data-action="geo-allow">Permitir acesso</button><button class="link plain" data-action="geo-skip">Agora não</button></div>
    <p class="legal">Sua localização só é usada no check-in e não fica salva no seu perfil.</p>
  </div></div>`;
  locationAskRender.next = next;
}
async function maybeAskLocation() {
  if (localStorage.getItem('lm_geo_asked') || boot.venueId || !navigator.geolocation) return false;
  try { if (navigator.permissions) { const p = await navigator.permissions.query({ name: 'geolocation' }); if (p.state !== 'prompt') { localStorage.setItem('lm_geo_asked', '1'); return false; } } } catch (e) {}
  return true;
}

/* =========================================================================
 * Casca do app (topo + barra inferior)
 * ========================================================================= */
const GENDERS = ['Homem', 'Mulher', 'Não binário', 'Outro'];
const INTERESTS = [['Todos', 'Todos'], ['Homem', 'Homens'], ['Mulher', 'Mulheres'], ['Não binário', 'Pessoas não binárias'], ['Outro', 'Outro']];
/* A administração pode usar o app como cliente na mesma conta ("Usar como cliente" no Perfil). */
const asClient = () => !!me && me.role === 'admin' && localStorage.getItem('lm_mode') === 'client';
const uiRole = () => asClient() ? 'client' : me.role;
function tabs() {
  if (uiRole() === 'owner') return [['bar', 'Painel', 'store'], ['waiter', 'Pedidos', 'glass'], ['notifications', 'Avisos', 'bell'], ['profile', 'Perfil', 'user']];
  if (uiRole() === 'admin') return [['admin', 'Admin', 'shield'], ['bar', 'Meu bar', 'store'], ['notifications', 'Avisos', 'bell'], ['profile', 'Perfil', 'user']];
  return [['home', 'Descobrir', 'flame'], ['venues', 'Bares', 'pin'], ['matches', 'Matches', 'chat'], ...(FEATURES.groups ? [['groups', 'Grupos', 'users']] : []), ['profile', 'Perfil', 'user']];
}
const TAB_OF = { venue: 'venues', chat: 'matches', credits: 'profile', discover: 'home', group: 'groups', gdeck: 'groups', gchat: 'groups' };
function shell(body, opts = {}) {
  const active = TAB_OF[view] || view;
  const client = uiRole() !== 'owner' && uiRole() !== 'admin';
  const header = client
    ? `<header class="topbar"><button class="icon-btn" data-view="notifications" aria-label="Avisos">${icon('bell')}${unread ? '<span class="dot-badge"></span>' : ''}</button><div class="mid"><img class="top-emblem" src="img/logo-emblema.webp" alt="LOCALMATCH’S"></div><div class="top-right"><button class="icon-btn" data-view="profile" aria-label="Preferências">${icon('sliders')}</button></div></header>`
    : `<header class="topbar" style="grid-template-columns:1fr 44px"><div class="mid" style="justify-content:flex-start;padding-left:8px"><img class="top-emblem" src="img/logo-emblema.webp" alt="">${WORDMARK('sm')}</div><button class="icon-btn" data-action="logout" aria-label="Sair">${icon('logout')}</button></header>`;
  const tabbar = `<nav class="tabbar" aria-label="Navegação principal">${tabs().map(([v, l, i]) => `<button data-view="${v}" class="${active === v ? 'on' : ''}" aria-current="${active === v ? 'page' : 'false'}">${icon(i)}<span>${l}</span>${v === 'notifications' && unread ? '<span class="dot-badge"></span>' : ''}</button>`).join('')}</nav>`;
  document.body.classList.toggle('is-plus', !!(me && me.plus));
  app.innerHTML = `<div class="shell ${opts.wide || !client ? 'wide' : ''}">${header}<main class="page">${body}</main></div>${tabbar}${supportFab()}`;
  if (!opts.skeleton) paintedSeq = navSeq;
  window.scrollTo(0, 0);
}
/* Tela provisória: a aba troca no mesmo instante do clique enquanto os dados chegam. */
const SKELETON = `<div class="skel" aria-busy="true" aria-label="Carregando"><i></i><i></i><i></i><i></i></div>`;
function pageHead(eyebrow, title, lead = '') {
  return `<div class="page-head">${eyebrow ? `<div class="eyebrow">${esc(eyebrow)}</div>` : ''}<h1 class="title">${title}</h1>${lead ? `<p class="lead">${esc(lead)}</p>` : ''}</div>`;
}
function empty(iconName, title, desc, action = '') {
  return `<div class="empty">${icon(iconName)}<b>${esc(title)}</b>${esc(desc)}${action}</div>`;
}

/* folha inferior (modal) */
function sheet(html) {
  closeSheet();
  const bg = document.createElement('div');
  bg.className = 'sheet-bg'; bg.id = 'lm-sheet';
  bg.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  bg.addEventListener('click', e => { if (e.target === bg) closeSheet(); });
  app.appendChild(bg);
  return bg;
}
function closeSheet() { $('#lm-sheet')?.remove(); document.querySelectorAll('.drink-strip .on').forEach(x => x.classList.remove('on')); }
function ask(title, text, okLabel = 'Confirmar', danger = false) {
  return new Promise(resolve => {
    const bg = sheet(`<h2>${esc(title)}</h2><p class="lead">${esc(text)}</p><div class="stack"><button class="btn ${danger ? 'danger' : ''}" data-ok>${esc(okLabel)}</button><button class="btn ghost" data-cancel>Cancelar</button></div>`);
    bg.querySelector('[data-ok]').onclick = e => { e.stopPropagation(); closeSheet(); resolve(true); };
    bg.querySelector('[data-cancel]').onclick = e => { e.stopPropagation(); closeSheet(); resolve(false); };
  });
}

/* =========================================================================
 * Roteamento
 * ========================================================================= */
async function renderView(v) {
  clearViewTimers();
  closeSheet();
  view = v;
  if (!me) return authRender();
  const routes = { home: renderHome, discover: renderHome, venues: renderVenues, venue: renderVenue, matches: renderMatches, chat: renderChat, profile: renderProfile, drinks: renderNotifications, pedidos: renderOrders, groups: renderGroups, group: renderGroup, gdeck: renderGroupDeck, gchat: renderGroupChat, bar: renderBar, waiter: renderWaiter, admin: renderAdmin, credits: renderCredits, plus: renderPlus, notifications: renderNotifications };
  const seq = ++navSeq;
  // Se os dados não estiverem em cache, mostra a aba nova na hora com a tela provisória.
  setTimeout(() => { if (seq === navSeq && paintedSeq !== seq && me) shell(SKELETON, { skeleton: true, wide: uiRole() !== 'client' }); }, 40);
  return Promise.resolve().then(routes[v] || renderHome).catch(e => {
    // Falhou depois de já trocar a aba: em vez de ficar na tela provisória, oferece tentar de novo.
    if (seq === navSeq && paintedSeq !== seq && me && !isAuthError(e)) shell(empty('info', 'Não foi possível carregar', e.message, `<button class="btn" data-view="${esc(v)}">${icon('refresh', 'sm')} Tentar de novo</button>`));
    throw e;
  });
}

/* =========================================================================
 * Descobrir (início do cliente)
 * ========================================================================= */
/* Dados da tela inicial que já vieram em app.home: usados uma vez, sem nova chamada. */
let pre = null;
function takePre(k) { if (!pre || !Object.prototype.hasOwnProperty.call(pre, k)) return undefined; const v = pre[k]; delete pre[k]; return v; }
async function renderHome() {
  if (uiRole() === 'owner') { view = 'bar'; return renderBar(); }
  if (uiRole() === 'admin') { view = 'admin'; return renderAdmin(); }
  // app.home não traz check-in/descoberta para a conta admin: no modo cliente, busca aqui.
  if (asClient()) { takePre('checkin'); takePre('discover'); }
  const preCheckin = takePre('checkin');
  // Guarda o que veio no app.home: voltar para Descobrir depois abre na hora.
  if (preCheckin !== undefined) viewCache.set(cacheKey('checkin.mine', {}), { data: preCheckin, t: Date.now() });
  checkin = preCheckin !== undefined ? preCheckin : await vrpc('checkin.mine', {}, { refresh: false });
  if (!checkin) return renderNoCheckin();
  if (!checkin.nightPhoto) {
    shell(checkinBar() + `<div class="card glow hero-card"><div class="pin-pulse">${icon('camera')}</div><div class="eyebrow">Antes de começar</div><h1 class="title" style="margin-top:6px">Mostre sua <em>noite.</em></h1><p class="muted">Adicione uma foto atual, aí no rolê. Ela só aparece para quem está com check-in ativo neste mesmo bar e some quando a noite acaba.</p><button class="btn" data-action="night-photo">${icon('camera', 'sm')} Adicionar foto da noite</button></div>`);
    return;
  }
  if (checkin.mode === 'curtir') { takePre('discover'); return renderChill(); }
  const preDeck = takePre('discover');
  if (preDeck) viewCache.set(cacheKey('discover.list', {}), { data: preDeck, t: Date.now() });
  likesLeft = null; loadLikesInfo();
  const likedP = vrpc('social.likedMe', {}, { refresh: true }).catch(() => null);
  try { discovery = (preDeck || await vrpc('discover.list', {}, { refresh: false })).filter(x => !swiped.has(x.id)); discoverIndex = 0; }
  catch (err) {
    if (/foto da noite/i.test(err.message)) { checkin.nightPhoto = ''; return renderHome(); }
    throw err;
  }
  likedMe = await likedP;
  if (likedMe && likedMe.plus && likedMe.people.length) {
    // Plus: quem já curtiu você aparece primeiro no baralho, com o selo "Curtiu você".
    const ids = new Set(likedMe.people.map(x => x.id));
    discovery.forEach(x => { if (ids.has(x.id)) x.likedYou = true; });
    discovery.sort((a, b) => (b.likedYou ? 1 : 0) - (a.likedYou ? 1 : 0));
  }
  renderDeck();
}
function renderNoCheckin() {
  const incomplete = !me.gender || !me.interest;
  shell(`${incomplete ? `<button class="item" data-view="profile" style="margin-bottom:14px;border-color:#ffc44d55"><span class="item-ic" style="background:#ffc44d1a;color:var(--yellow)">${icon('sliders')}</span><span class="grow"><b>Complete seu perfil</b><small>Informe gênero e quem quer conhecer para liberar o check-in.</small></span>${icon('chev', 'chev')}</button>` : ''}
    <div class="card glow hero-card"><div class="pin-pulse">${iconFill('pin')}</div>
      <div class="eyebrow">Check-in necessário</div>
      <h1 class="display" style="margin-top:8px">Em qual festa<br>você <em>está?</em></h1>
      <p class="muted">Escaneie o QR Code do LOCALMATCH’S na entrada do bar. O app confirma sua localização num raio de até 150 m.</p>
      <div class="stack" style="margin-top:20px"><button class="btn" data-action="scan-help">${icon('qr', 'sm')} Como fazer check-in</button><button class="btn outline" data-view="venues">Explorar bares</button></div>
    </div>
    <div class="feature-row">
      <div class="feature">${icon('users')}<b>Ao vivo</b><span>Só quem está no mesmo bar</span></div>
      <div class="feature">${icon('clock')}<b>30 min</b><span>De conversa por match</span></div>
      <div class="feature">${icon('star')}<b>R$ 0,50</b><span>Super Match inicial</span></div>
    </div>
    <button class="item" data-action="night-recap" style="margin-top:14px"><span class="item-ic">${icon('sparkle')}</span><span class="grow"><b>Resumo da última noite</b><small>Gere a imagem da sua noite para postar nos Stories.</small></span>${icon('chev', 'chev')}</button>
    <button class="item" data-view="bar" style="margin-top:10px"><span class="item-ic">${icon('store')}</span><span class="grow"><b>Tem um bar?</b><small>Cadastre seu estabelecimento no LOCALMATCH’S.</small></span>${icon('chev', 'chev')}</button>`);
}
function checkinBar() {
  if (!checkin) return '';
  return `<div class="checkin-bar"><span class="live"></span><div class="grow"><b>${esc(checkin.venueName)}</b><small>${checkin.presentCount ? esc(checkin.presentCount) + ' pessoas agora · ' : ''}até ${fmtTime(checkin.expiresAt)}</small></div><button class="icon-btn help-btn${checkin.help ? ' on' : ''}" data-action="help" aria-label="Pedir ajuda discreta à equipe do bar" style="width:38px;height:38px">${icon('shield', 'sm')}</button><button class="icon-btn" data-action="night-photo" aria-label="Trocar foto da noite" style="width:38px;height:38px">${icon('camera', 'sm')}</button><button class="btn ghost sm" data-action="leave-checkin">Sair</button></div>`;
}
function personCard(p, back = false) {
  if (!p) return '';
  return `<article class="swipe-card ${back ? 'back' : ''}" ${back ? 'aria-hidden="true"' : `data-person="${esc(p.id)}"`}>
    ${p.photo ? `<img src="${esc(p.photo)}" alt="Foto de ${esc(p.name)}" draggable="false">` : `<div class="no-photo">${icon('image', 'lg')}</div>`}
    <div class="card-shade"></div>
    ${back ? '' : `<div class="stamp like">Curtir</div><div class="stamp nope">Passar</div><div class="stamp super">Super Match</div>`}
    ${p.superMatch ? `<div class="card-top"><span class="chip red">${icon('star')} Te deu Super Match</span></div>` : p.likedYou ? `<div class="card-top"><span class="chip plus">${iconFill('heart', 'xs')} Curtiu você</span></div>` : p.mode === 'amizade' ? `<div class="card-top"><span class="chip green">${icon('users')} Amizade</span></div>` : ''}
    <div class="card-info"><div class="card-name">${esc(p.name)}, ${esc(p.age)} </div>
      <div class="card-meta"><span class="here-now" title="Check-in feito neste bar"><i></i>Aqui agora</span>${icon('pin')} ${esc(checkin ? checkin.venueName : 'no bar')}</div>
      ${p.bio ? `<div class="card-bio">${esc(p.bio)}</div>` : ''}
      ${back ? '' : `<button class="icon-btn" data-action="person-info" aria-label="Ver perfil">${icon('info')}</button>`}</div>
  </article>`;
}
function renderDeck() {
  const p = discovery[discoverIndex];
  if (!p) {
    shell(checkinBar() + modeBar() + nightExtras() + empty('users', checkin && checkin.mode === 'amizade' ? 'Você viu todo mundo da amizade' : 'Você viu todo mundo por aqui', 'Novas pessoas aparecem conforme entram no bar e fazem check-in.', `<button class="btn" data-action="refresh-discover">${icon('refresh', 'sm')} Atualizar</button>`));
    return;
  }
  const left = discovery.length - discoverIndex;
  shell(`${checkinBar()}${modeBar()}${nightExtras()}
    ${likedMeStrip()}
    <div class="deck">${personCard(discovery[discoverIndex + 1], true)}${personCard(p)}<div class="like-clock" id="likes-timer">${likesTimerHtml()}</div></div>
    <div class="deck-actions">${supMini()}
      <button class="ra nope" data-action="swipe-left" aria-label="Passar">${icon('x', 'lg')}</button>
      <button class="ra star" data-action="swipe-super" aria-label="Super Match">${icon('star')}</button>
      <button class="ra like" data-action="swipe-right" aria-label="Curtir">${iconFill('heart')}</button>
      <button class="ra drink" data-action="send-drink" aria-label="Enviar uma bebida">${icon('glass')}</button>
    </div>
    <p class="deck-hint">${left} ${left === 1 ? 'pessoa disponível' : 'pessoas disponíveis'} · arraste para os lados ou use os botões</p>`);
  bindDeck();
}
function bindDeck(onSwipe = swipe, allowSuper = true) {
  const card = $('.swipe-card:not(.back)');
  if (!card) return;
  let sx = 0, sy = 0, dx = 0, dy = 0, dragging = false;
  card.addEventListener('pointerdown', e => {
    if (e.target.closest('button') || swipeBusy) return;
    dragging = true; sx = e.clientX; sy = e.clientY; dx = dy = 0;
    card.setPointerCapture(e.pointerId); card.style.transition = 'none';
  });
  card.addEventListener('pointermove', e => {
    if (!dragging) return;
    dx = e.clientX - sx; dy = e.clientY - sy;
    card.style.transform = `translate(${dx}px,${dy}px) rotate(${dx / 16}deg)`;
    card.style.setProperty('--like', Math.max(0, Math.min(1, dx / 110)));
    card.style.setProperty('--nope', Math.max(0, Math.min(1, -dx / 110)));
    card.style.setProperty('--super', Math.max(0, Math.min(1, (-dy - Math.abs(dx)) / 120)));
  });
  const end = () => {
    if (!dragging) return;
    dragging = false; card.style.transition = '';
    if (dx > 110) return onSwipe('right');
    if (dx < -110) return onSwipe('left');
    if (allowSuper && dy < -140 && Math.abs(dx) < 80) return onSwipe('super');
    card.style.transform = ''; ['--like', '--nope', '--super'].forEach(k => card.style.setProperty(k, 0));
  };
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
}
async function swipe(direction) {
  const p = discovery[discoverIndex];
  const card = $('.swipe-card:not(.back)');
  if (!p || swipeBusy) return;
  const noCredits = () => { toast('Você não tem Super Matches. Que tal comprar alguns?', true); return renderView('credits'); };
  // Super Match: só barra aqui se já se sabe que não há crédito; senão o servidor confere.
  if (direction === 'right' && likesLeft === 0) { if (card) { card.style.transform = ''; card.style.setProperty('--like', 0); } return likesLimitSheet(); }
  if (direction === 'super') { const c = cacheGet('billing.credits'); if (c && c.credits < 1) { if (card) { card.style.transform = ''; card.style.setProperty('--super', 0); } return noCredits(); } }
  // O cartão sai na hora e o próximo perfil aparece sem esperar o servidor; a resposta chega por trás.
  swipeBusy = true;
  swiped.add(p.id);
  const likesBefore = likesInfo && { ...likesInfo };
  if (direction === 'right') spendLikeLocally();
  discoverIndex++;
  if (card) {
    const fly = { right: 'translate(140%,-6%) rotate(24deg)', left: 'translate(-140%,-6%) rotate(-24deg)', super: 'translate(0,-140%)' }[direction];
    card.style.setProperty(direction === 'right' ? '--like' : direction === 'left' ? '--nope' : '--super', 1);
    card.style.transform = fly; card.style.opacity = '0';
  }
  setTimeout(() => {
    swipeBusy = false;
    // O cartão que saiu voando fica fora da tela e "alarga" a página: no celular isso desenquadrava o "É match!".
    if (card) card.remove();
    if ((view === 'home' || view === 'discover') && $('.deck')) renderDeck();
  }, 260);
  rpc('social.swipe', { targetId: p.id, direction }).then(r => {
    if (typeof r.credits === 'number') { const c = cacheGet('billing.credits'); if (c) c.credits = r.credits; }
    if (typeof r.likesLeft === 'number') { likesLeft = r.likesLeft; syncLikesInfo(r); if (direction === 'right' && likesLeft <= 5) toast(likesLeft ? `Restam ${likesLeft} curtida${likesLeft > 1 ? 's' : ''} hoje.` : 'Essa foi sua última curtida de hoje.'); }
    // Espera o baralho redesenhar (260 ms) para o redesenho não apagar a tela de match.
    if (r.match) setTimeout(() => showMatch(p, r.match), 320);
  }).catch(e => {
    if (isAuthError(e)) return forceLogout(e.message);
    if (/curtidas de hoje/i.test(e.message)) {
      // A curtida não valeu: o perfil volta para o topo do baralho.
      likesLeft = 0; swiped.delete(p.id);
      if (likesInfo) { likesInfo.freeLikesLeft = 0; likesInfo.extraLikes = 0; if (likesBefore && likesBefore.likesResetAt) likesInfo.likesResetAt = likesBefore.likesResetAt; }
      viewCache.delete(cacheKey('billing.credits', {})); loadLikesInfo();
      const i = discovery.findIndex(x => x.id === p.id);
      if (i >= 0) discoverIndex = Math.min(discoverIndex, i);
      // Espera o cartão terminar de sair (260 ms): o redesenho do baralho apagaria o aviso.
      return setTimeout(() => { if ((view === 'home' || view === 'discover') && $('.deck')) renderDeck(); likesLimitSheet(e.message); }, 320);
    }
    if (/cr[ée]ditos de Super Match/i.test(e.message)) { viewCache.delete(cacheKey('billing.credits', {})); return noCredits(); }
    if (!/j[áa] avaliou/i.test(e.message)) toast(e.message, true);
  });
}
function showMatch(person, match) {
  const mine = (checkin && checkin.nightPhoto) || me.photo;
  const el = document.createElement('div');
  el.className = 'match-screen';
  el.innerHTML = `<div class="match-bg" aria-hidden="true"><img src="img/match.webp" alt=""></div><svg class="big-heart" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="${ICONS.heart.match(/d="([^"]+)"/)[1]}"/></svg>
    ${iconFill('flame', 'flame')}
    <h1 class="match-title">É <em>match!</em></h1><p class="lead">Vocês curtiram um ao outro.<br>A conversa fica aberta por 30 minutos.</p>
    <div class="match-pair"><div class="ph">${mine ? `<img src="${esc(mine)}" alt="Você">` : icon('user', 'lg')}</div><div class="ph">${person.photo ? `<img src="${esc(person.photo)}" alt="${esc(person.name)}">` : icon('user', 'lg')}</div>${iconFill('heart', 'heart')}</div>
    <div class="stack"><button class="btn" data-chat="${esc(match.id)}">${icon('chat', 'sm')} Enviar mensagem</button><button class="btn outline" data-action="close-match">Continuar explorando</button></div>`;
  app.appendChild(el);
  if (navigator.vibrate) navigator.vibrate([60, 40, 120]);
}
function personInfo() {
  const p = discovery[discoverIndex];
  if (!p) return;
  sheet(`${p.photo ? `<img src="${esc(p.photo)}" alt="" style="width:100%;height:300px;object-fit:cover;border-radius:20px;margin-bottom:16px">` : ''}
    <h2 style="font-style:normal;font-family:var(--body);font-weight:700">${esc(p.name)}, ${esc(p.age)}</h2>
    <div class="chips" style="margin:8px 0 14px"><span class="chip">${icon('pin')} ${esc(checkin ? checkin.venueName : '')}</span>${p.gender ? `<span class="chip">${icon('user')} ${esc(p.gender)}</span>` : ''}<span class="chip green">${icon('shield')} Check-in confirmado</span>${p.superMatch ? `<span class="chip red">${icon('star')} Super Match</span>` : ''}</div>
    <h3 class="h3">Sobre</h3><p class="lead" style="margin:4px 0 18px">${esc(p.bio || 'Aproveitando a noite.')}</p>
    <div class="deck-actions"><button class="ra nope" data-action="swipe-left" aria-label="Passar">${icon('x', 'lg')}</button><button class="ra star" data-action="swipe-super" aria-label="Super Match">${icon('star')}</button><button class="ra like" data-action="swipe-right" aria-label="Curtir">${iconFill('heart')}</button><button class="ra drink" data-action="send-drink" aria-label="Enviar bebida">${icon('glass')}</button></div>`);
}
/* Bebida: dois caminhos bem diferentes desde o primeiro toque.
 * 🎟️ "Pra mim" (amarelo): paga pelo app e retira no balcão mostrando um QR/código.
 * 🍹 "Pra outra pessoa" (vermelho): o garçom leva até a pessoa; quem comprou fica onde está.
 * O admin liga cada modo por bar; se o bar só aceita um, só aquele cartão aparece. */
const GIFT_ON = false;
async function sendDrinkUi(forMe) {
  const p = forMe ? null : discovery[discoverIndex];
  const r = await rpc('drink.sendable');
  const old = Array.isArray(r), online = !old && !!r.online, modes = old ? { delivery: true, pickup: false } : (r.modes || { delivery: true, pickup: false });
  const giftItems = old ? r : (r.items || []), meItems = old ? [] : (r.pickupItems || []);
  // "Pra outra pessoa" (garçom leva) está pausado por enquanto: aparece na tela, mas indisponível.
  const gift = GIFT_ON && !!p && modes.delivery && giftItems.length > 0, mine = modes.pickup && online && meItems.length > 0;
  if (!gift && !mine) return toast(modes.pickup && !online ? 'O pagamento pelo app está sendo ativado. Já já dá pra comprar sua bebida por aqui.' : modes.pickup && !meItems.length ? 'Este bar ainda não colocou bebidas no cardápio.' : forMe || !GIFT_ON ? 'Este bar ainda não tem retirada no balcão pelo app.' : 'Este bar ainda não tem bebidas disponíveis para envio.', true);
  const mode = gift ? 'gift' : 'pickup';
  const list = (items, kind) => `<div class="list drink-items" data-for="${kind}" ${kind === mode ? '' : 'hidden'}>${items.map((x, i) => `<label class="item" style="cursor:pointer"><input type="radio" name="productId" value="${esc(x.id)}" data-price="${esc(x.price)}" ${i ? '' : 'checked'} ${kind === mode ? '' : 'disabled'} style="accent-color:var(--${kind === 'pickup' ? 'amber' : 'red'});width:18px;height:18px"><span class="grow"><b>${esc(x.name)}</b><small>${esc(x.category)}${x.description ? ' · ' + esc(x.description) : ''}</small></span><b>${money(x.price)}</b></label>`).join('')}</div>`;
  const card = (kind, eyebrow, title, sub, off) => off ? `<div class="dmode ${kind} off" aria-disabled="true"><span class="dmode-eye">${eyebrow}</span><b>${title}</b><small>${sub}</small><span class="dmode-off">Indisponível por enquanto</span></div>` : `<button type="button" class="dmode ${kind} ${kind === mode ? 'on' : ''}" data-drink-mode="${kind}" aria-pressed="${kind === mode}"><span class="dmode-eye">${eyebrow}</span><b>${title}</b><small>${sub}</small></button>`;
  const giftOff = !GIFT_ON && mine;
  const opt = (v, ic, title, sub, on, checked) => `<label class="pay-opt ${on ? '' : 'off'}" data-pay="${v}"><input type="radio" name="payment" value="${v}" ${checked ? 'checked' : ''} ${on ? '' : 'disabled'}><span class="pay-ic">${icon(ic)}</span><b>${title}</b><small>${on ? sub : 'Em breve'}</small></label>`;
  const who = p ? `<div class="dgift-to" data-for="gift" ${mode === 'gift' ? '' : 'hidden'}>${p.photo ? `<img src="${esc(p.photo)}" alt="">` : `<span class="item-ic">${icon('user')}</span>`}<span><b>Para ${esc(p.name)}${p.age ? ', ' + esc(p.age) : ''}</b><small>Aqui no bar agora</small></span></div>` : '';
  sheet(`<h2>${(gift && mine) || giftOff ? 'Pra quem é essa bebida?' : mine ? '🎟️ Bebida pra mim' : 'Mandar uma bebida'}</h2>
    <form class="form drink-form ${mode}" data-form="send-drink">${p ? `<input type="hidden" name="toId" value="${esc(p.id)}"><input type="hidden" name="toName" value="${esc(p.name)}">` : ''}<input type="hidden" name="mode" value="${mode}">
      ${giftOff ? `<div class="dmodes">${card('pickup', 'Você busca', '🎟️ Pra mim', 'Pague pelo app e retire no balcão mostrando um QR. Sem pedir de novo e sem pagar no caixa.')}${card('gift', 'Garçom leva', '🍹 Pra outra pessoa', 'O garçom leva a bebida até a pessoa que você escolher.', true)}</div>`
        : gift && mine ? `<div class="dmodes">${card('pickup', 'Você busca', '🎟️ Pra mim', 'Pague pelo app e retire no balcão mostrando um QR. Sem pedir de novo e sem pagar no caixa.')}${card('gift', 'Garçom leva', '🍹 Pra outra pessoa', `O garçom leva até ${esc(p.name)}. Você não precisa ir ao balcão.`)}</div>`
        : `<p class="lead" style="margin:0">${mine ? 'Pague pelo app e retire no balcão mostrando um QR. Sem pedir de novo e sem pagar no caixa.' : `O garçom leva até ${esc(p.name)}. O envio também conta como curtida.`}</p>`}
      ${who}${gift ? list(giftItems, 'gift') : ''}${mine ? list(meItems, 'pickup') : ''}
      <div class="field" style="margin-top:4px"><label>Como você quer pagar?</label><div class="pay-opts">${opt('pix', 'pix', 'Pix', 'Na hora, pelo app', online, online)}${opt('card', 'card', 'Cartão', 'Crédito ou débito', online, false)}${opt('caixa', 'cash', 'No caixa', 'Paga no balcão', mode === 'gift', !online && mode === 'gift')}</div></div>
      <button class="btn drink-go ${mode === 'pickup' ? 'amber' : ''}"></button></form>`);
  drinkFormSync($('#lm-sheet .drink-form'));
}
/* Troca entre "Pra mim" e "Pra outra pessoa": cor, lista de bebidas, formas de pagamento e texto do botão. */
function drinkFormSync(f, mode) {
  if (!f) return;
  if (mode) f.elements.mode.value = mode;
  mode = f.elements.mode.value;
  f.classList.toggle('pickup', mode === 'pickup'); f.classList.toggle('gift', mode === 'gift');
  f.querySelectorAll('.dmode').forEach(c => { const on = c.dataset.drinkMode === mode; c.classList.toggle('on', on); c.setAttribute('aria-pressed', on); });
  f.querySelectorAll('[data-for]').forEach(el => {
    const on = el.dataset.for === mode; el.hidden = !on;
    el.querySelectorAll('input').forEach(i => { i.disabled = !on; });
    if (on && el.classList.contains('drink-items') && !el.querySelector('input:checked')) { const first = el.querySelector('input'); if (first) first.checked = true; }
  });
  const caixa = f.querySelector('[data-pay="caixa"]');
  if (caixa) { const i = caixa.querySelector('input'), ok = mode === 'gift'; caixa.classList.toggle('off', !ok); i.disabled = !ok; caixa.querySelector('small').textContent = ok ? 'Paga no balcão' : 'Só para presente'; if (!ok && i.checked) { const pix = f.querySelector('[data-pay="pix"] input'); if (pix && !pix.disabled) pix.checked = true; } }
  const it = f.querySelector('.drink-items:not([hidden]) input:checked'), price = it ? money(Number(it.dataset.price)) : '';
  const btn = f.querySelector('.drink-go'); btn.classList.toggle('amber', mode === 'pickup');
  const toName = f.elements.toName ? f.elements.toName.value : '';
  btn.textContent = mode === 'pickup' ? `🎟️ Pagar e retirar no balcão · ${price}` : `🍹 Mandar para ${toName || 'a pessoa'} · ${price}`;
}
function nightPhotoSheet() {
  sheet(`<h2>Foto da noite</h2><p class="lead">Só aparece para quem está com check-in ativo neste mesmo bar. Some quando seu check-in termina.</p>
    <form class="form" data-form="night-photo"><label class="file-drop">${icon('camera', 'lg')}<span>Toque para tirar ou escolher uma foto</span><input name="photo" type="file" accept="image/*" capture="user" required data-preview data-crop="night"></label>
    <button class="btn">Publicar foto</button></form>`);
}

/* =========================================================================
 * Bares
 * ========================================================================= */
async function renderVenues() {
  const list = await vrpc('venue.list');
  shell(pageHead('Estabelecimentos', 'Bares com <em>LOCALMATCH’S</em>', 'A descoberta libera quando você escaneia o QR Code no próprio bar.') +
    `<div class="field" style="margin-bottom:12px"><div class="input"><input type="search" data-venue-search placeholder="Buscar por nome, rua ou cidade" aria-label="Buscar bar" value="${esc(venueQuery)}"></div></div>` +
    `<div class="list venue-list" style="display:grid;gap:12px">${list.map(v => `<button class="venue-card" data-venue="${esc(v.id)}">
      <div class="cover" style="${coverStyle(v.id)}">${v.cover ? `<img src="${esc(v.cover)}" alt="">` : icon('glass')}<span class="chip green">${icon('users')} ${esc(v.presentCount)} agora</span></div>
      <div class="venue-body"><b>${esc(v.name)}</b><small>${icon('pin', 'xs')} ${esc(v.address)}, ${esc(v.city)} - ${esc(v.state)}</small><small><span class="stars">${stars(v.rating.average)}</span> ${v.rating.average || '—'} (${esc(v.rating.count)})</small></div>
    </button>`).join('') || empty('store', 'Nenhum bar por aqui ainda', 'Os estabelecimentos aprovados aparecem nesta lista.')}</div>`);
  filterVenues();
}
async function renderVenue() {
  const v = await vrpc('venue.public', { venueId: currentVenue });
  const reviews = v.reviews || [];
  shell(`<div class="venue-hero"><div class="cover" style="${coverStyle(v.id)}">${v.photos && v.photos[0] ? `<img src="${esc(v.photos[0])}" alt="">` : icon('glass')}</div>
      <button class="icon-btn" data-view="venues" style="position:absolute;top:12px;left:10px;z-index:3;background:#000a" aria-label="Voltar">${icon('back')}</button>
      <div class="info"><div class="eyebrow">${esc(v.city)} · ${esc(v.state)}</div><h1 class="title" style="margin-top:4px">${esc(v.name)}</h1></div></div>
    <div class="chips" style="margin:16px 0"><span class="chip green">${icon('users')} ${esc(v.presentCount)} pessoas agora</span><span class="chip"><span class="stars">★</span> ${v.rating.average || 'Sem nota'} · ${esc(v.rating.count)}</span>${v.openingHours ? `<span class="chip">${icon('clock')} ${esc(v.openingHours)}</span>` : ''}</div>
    ${v.description ? `<p class="lead">${esc(v.description)}</p>` : ''}
    ${v.photos && v.photos.length > 1 ? `<div class="gallery">${v.photos.slice(1).map(ph => `<img src="${esc(ph)}" alt="Foto do bar">`).join('')}</div>` : ''}
    <div class="card" style="margin-top:16px"><h3>${icon('pin', 'sm')} Endereço</h3><p>${esc(v.address)}, ${esc(v.city)} - ${esc(v.state)}</p></div>
    <div class="card"><h3>${icon('qr', 'sm')} Como entrar</h3><p>Vá até o bar e escaneie o QR Code LOCALMATCH’S exibido no local. A localização é confirmada no seu celular.</p></div>
    <div class="card"><h3>Cardápio</h3>${v.menu.filter(c => c.products.length).map(c => `<div class="menu-cat"><h4>${esc(c.name)}</h4>${c.products.map(x => `<div class="menu-line"><div><b>${esc(x.name)}</b>${x.description ? `<small>${esc(x.description)}</small>` : ''}${x.soldOut ? '<small style="color:var(--red)">Esgotado</small>' : ''}</div><span class="price">${money(x.price)}</span></div>`).join('')}</div>`).join('') || '<p>Cardápio ainda não cadastrado.</p>'}</div>
    <div class="card"><h3>Avaliações</h3><div class="list" style="margin-top:8px">${reviews.map(r => `<div class="item"><div class="grow"><b>${esc(r.firstName)} <span class="stars" style="font-size:12px">${'★'.repeat(r.rating)}</span></b>${r.comment ? `<small style="white-space:normal">${esc(r.comment)}</small>` : ''}</div></div>`).join('') || '<p>Este bar ainda não recebeu avaliações.</p>'}</div>
      <form class="form" data-form="review" style="margin-top:16px"><input type="hidden" name="venueId" value="${esc(v.id)}">
        <div class="field"><label>Sua nota (só para quem já fez check-in aqui)</label><select name="rating"><option value="5">★★★★★ Excelente</option><option value="4">★★★★ Muito bom</option><option value="3">★★★ Ok</option><option value="2">★★ Fraco</option><option value="1">★ Ruim</option></select></div>
        <div class="field"><textarea name="comment" maxlength="400" placeholder="Conte como foi (opcional)"></textarea></div>
        <button class="btn ghost">Enviar avaliação</button></form></div>`);
}

/* =========================================================================
 * Matches e chat
 * ========================================================================= */
async function renderMatches() {
  const list = await vrpc('social.matches');
  shell(pageHead('Conexões mútuas', 'Seus <em>matches</em>', 'Cada conversa fica aberta por 30 minutos e depois expira.') +
    `<div class="list">${list.map(m => { const left = minutesLeft(m.expiresAt); return `<button class="item" data-chat="${esc(m.id)}">
      <span class="avatar">${m.person.photo ? `<img src="${esc(m.person.photo)}" alt="">` : icon('user')}</span>
      <span class="grow"><b>${esc(m.person.name)}</b><small>Toque para conversar</small></span>
      <span class="timer">${icon('clock')} ${left} min</span></button>`; }).join('') || empty('heart', 'Nenhum match por enquanto', 'Quando vocês dois se curtirem, a conversa aparece aqui.', `<button class="btn" data-view="home">${iconFill('flame', 'sm')} Descobrir pessoas</button>`)}</div>`);
}
const bubbleHtml = m => `<div class="bubble ${m.senderId === me.id ? 'me' : 'them'}${m.pending ? ' pending' : ''}">${esc(m.text)}<time>${fmtTime(m.createdAt)}${m.senderId === me.id ? icon(m.pending ? 'clock' : 'checks') : ''}</time></div>`;
async function renderChat() {
  if (!activeMatch) return renderMatches();
  const r = await vrpc('chat.messages', { matchId: activeMatch }, { refresh: false });
  chatPerson = r.person;
  chatEndsAt = Date.now() + r.match.secondsLeft * 1000;
  paintedSeq = navSeq; app.innerHTML = `<div class="chat page">
    <header class="chat-head"><button class="icon-btn" data-view="matches" aria-label="Voltar">${icon('back')}</button>
      <span class="avatar sm">${r.person.photo ? `<img src="${esc(r.person.photo)}" alt="">` : icon('user')}</span>
      <div class="grow"><b>${esc(r.person.name)}</b><small><i></i> No mesmo bar</small></div>
      <span class="timer" id="chat-timer">${icon('clock')} --:--</span>
      <button class="icon-btn" data-action="chat-menu" aria-label="Opções">${icon('more')}</button></header>
    <div class="timebar"><i id="chat-bar" style="width:100%"></i></div>
    <div class="ig-bar" id="ig-bar">${igHtml(r.ig)}</div>
    <div class="msgs" id="chat-box">${r.messages.map(bubbleHtml).join('') || `<div class="hello">${iconFill('heart')}<br>Vocês deram match! Mande o primeiro oi e combinem de se ver por aí.</div>`}</div>
    <div class="quick">${QUICK_MSGS.map(q => `<button type="button" data-quick="${esc(q)}">${esc(q)}</button>`).join('')}</div>
    <form class="composer" data-form="message"><input name="text" maxlength="500" placeholder="Digite uma mensagem..." autocomplete="off" required><button class="send-btn" aria-label="Enviar">${icon('send')}</button></form>
  </div>`;
  const box = $('#chat-box'); box.scrollTop = box.scrollHeight;
  const igb = $('#ig-bar'); if (igb) igb.dataset.sig = igHtml(r.ig);
  tickChat(); chatTick = setInterval(tickChat, 1000);
  startChatPolling();
}
function tickChat() {
  const s = Math.max(0, Math.floor((chatEndsAt - Date.now()) / 1000));
  const t = $('#chat-timer'), bar = $('#chat-bar');
  if (t) t.innerHTML = icon('clock') + ` ${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  if (bar) bar.style.width = Math.min(100, s / 18) + '%';
  if (t) t.style.color = s <= 300 ? 'var(--yellow)' : '';
  if (s > 0 && s <= 300 && view === 'chat' && warnedChat !== activeMatch) { warnedChat = activeMatch; toast('Faltam menos de 5 minutos. Que tal combinar onde se encontrar?'); }
  if (s <= 0 && view === 'chat') { clearViewTimers(); toast('Esta conversa expirou.'); activeMatch = null; renderView('matches'); }
}
async function refreshChat() {
  const r = await rpc('chat.messages', { matchId: activeMatch, withPhoto: false });
  const box = $('#chat-box');
  if (!box) return;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 90;
  const html = r.messages.map(bubbleHtml).join('');
  if (html && box.dataset.sig !== html.length + ':' + r.messages.length) { box.innerHTML = html; box.dataset.sig = html.length + ':' + r.messages.length; if (nearBottom) box.scrollTop = box.scrollHeight; }
  chatEndsAt = Date.now() + r.match.secondsLeft * 1000;
  paintIg(r.ig);
}
/* Troca de Instagram: cada um aceita; o @ só aparece quando os dois aceitaram. */
let chatIg = null;
function igHtml(g) {
  chatIg = g || null;
  if (!g) return '';
  const who = esc(chatPerson ? chatPerson.name : 'A pessoa');
  if (g.both) return g.handle
    ? `<div class="ig-row done">${icon('camera', 'sm')}<span class="grow">Instagram de ${who}: <b>@${esc(g.handle)}</b><small>Fica salvo também em Avisos.</small></span><a class="btn sm" href="https://instagram.com/${encodeURIComponent(g.handle)}" target="_blank" rel="noopener">Abrir</a><button class="btn ghost sm" data-action="ig-copy">Copiar</button></div>`
    : `<div class="ig-row done">${icon('camera', 'sm')}<span class="grow">Vocês trocaram Instagram.</span></div>`;
  if (g.asked && !g.theyAsked) return `<div class="ig-row">${icon('camera', 'sm')}<span class="grow">Você pediu para trocar Instagram.<small>Esperando ${who} aceitar.</small></span><button class="btn ghost sm" data-action="ig-cancel">Cancelar</button></div>`;
  if (g.theyAsked) return `<div class="ig-row ask">${icon('camera', 'sm')}<span class="grow"><b>${who} quer trocar Instagram</b><small>Os dois só veem o @ do outro se você aceitar.</small></span><button class="btn sm" data-action="ig-ask">Aceitar</button><button class="btn ghost sm" data-action="ig-decline">Agora não</button></div>`;
  return `<button class="ig-cta" data-action="ig-ask">${icon('camera', 'sm')} Trocar Instagram</button>`;
}
function paintIg(g) {
  const el = $('#ig-bar'); if (!el) return;
  const html = igHtml(g);
  if (el.dataset.sig !== html) { el.innerHTML = html; el.dataset.sig = html; }
}
function igAskSheet() {
  const mine = chatIg && chatIg.myHandle ? chatIg.myHandle : '';
  sheet(`<h2>${icon('camera')} Trocar Instagram</h2>
    <p class="lead">${esc(chatPerson ? chatPerson.name : 'A pessoa')} só vê o seu @ se também aceitar a troca. E você vê o dela.</p>
    <form class="form" data-form="ig-handle">${field('camera', `<input name="handle" value="${esc(mine)}" placeholder="@seuinstagram" maxlength="60" autocomplete="off" autocapitalize="off" spellcheck="false" required>`, 'Seu @ do Instagram')}
      <button class="btn block">${icon('camera', 'sm')} Pedir troca</button></form>`);
}
function startChatPolling() {
  stopChat();
  chatTimer = setInterval(async () => {
    if (!activeMatch || view !== 'chat' || chatPollLock || document.hidden) return;
    chatPollLock = true;
    try { await refreshChat(); }
    catch (e) { clearViewTimers(); activeMatch = null; toast('Esta conversa foi encerrada.'); renderView('matches'); }
    finally { chatPollLock = false; }
  }, 4000);
}
function chatMenu() {
  sheet(`<h2>${esc(chatPerson ? chatPerson.name : 'Conversa')}</h2>
    <button class="menu-btn" data-action="unmatch">${icon('x')} Desfazer match</button>
    <button class="menu-btn red" data-action="block-from-chat">${icon('ban')} Bloquear</button>
    <button class="menu-btn red" data-action="report-from-chat">${icon('flag')} Denunciar</button>`);
}

/* =========================================================================
 * Grupos: amigos juntos, match só quando todos dos dois grupos curtem
 * ========================================================================= */
const avatarStack = (members, max = 4, cls = '') => `<span class="avatar-stack ${cls}">${members.slice(0, max).map(m => `<span class="avatar">${m.photo ? `<img src="${esc(m.photo)}" alt="">` : `<b>${esc((m.name || '?').charAt(0))}</b>`}</span>`).join('')}${members.length > max ? `<span class="avatar more">+${members.length - max}</span>` : ''}</span>`;
async function renderGroups() {
  const list = await vrpc('group.mine');
  shell(`<div class="photo-banner"><img src="img/groups.webp" alt="">${pageHead('Saia em turma', 'Seus <em>grupos</em>', 'Junte os amigos, escolham o bar e deem match com outro grupo. Só vale quando todo mundo dos dois grupos curte.')}</div>
    <button class="btn" data-action="group-new" style="margin-bottom:16px">${icon('plus', 'sm')} Criar meu grupo</button>
    <div class="list">${list.map(g => `<button class="item" data-group="${esc(g.id)}">${avatarStack(g.members, 3, 'sm')}<span class="grow"><b>${esc(g.name)}</b><small>${g.size} ${g.size === 1 ? 'pessoa' : 'pessoas'} · ${g.venue ? esc(g.venue.name) : 'sem bar hoje'}${g.matchCount ? ` · ${g.matchCount} match` : ''}</small></span>${icon('chev', 'chev')}</button>`).join('')
      || empty('users', 'Nenhum grupo ainda', 'Crie o seu grupo e chame os amigos pelo link, pelo QR Code ou entre quem você já deu match.')}</div>`);
}
async function renderGroup() {
  if (!activeGroup) return renderGroups();
  const [g, venues] = await Promise.all([vrpc('group.get', { groupId: activeGroup }), vrpc('venue.list')]);
  currentGroup = g;
  const ready = g.size >= 2 && g.venue;
  shell(`<div class="back-row"><button class="icon-btn" data-view="groups" aria-label="Voltar">${icon('back')}</button></div>
    <div class="card glow group-head"><div class="group-people">${avatarStack(g.members, 5, 'lg')}<button class="add-member" data-action="group-add" aria-label="Adicionar pessoas ao grupo">${icon('plus')}</button></div>
      <h1 class="title">${esc(g.name)}</h1>
      <p class="muted">${g.members.map(m => esc(m.name)).join(', ')}</p>
      ${g.venue ? `<span class="chip red">${icon('pin', 'sm')} ${esc(g.venue.name)} · até ${fmtTime(g.activeUntil)}</span>` : ''}
      <div class="stack" style="margin-top:18px"><button class="btn" data-action="group-deck" ${ready ? '' : 'disabled'}>${iconFill('flame', 'sm')} Descobrir grupos</button><button class="btn outline" data-gchat="group:${esc(g.id)}">${icon('chat', 'sm')} Chat do grupo</button></div>
      ${ready ? '' : `<p class="tiny" style="margin-top:10px">${g.size < 2 ? 'Toque no + para chamar os amigos.' : 'Escolha o bar da noite para ver os outros grupos de lá.'}</p>`}
    </div>
    ${g.matches.length ? `<div class="section"><h2>Matches do grupo</h2><div class="list">${g.matches.map(m => `<button class="item" data-gchat="match:${esc(m.id)}"><span class="item-ic">${icon('users')}</span><span class="grow"><b>${esc(m.group.name)}</b><small>${m.group.size} pessoas · abrir o chat dos grupos</small></span>${icon('chev', 'chev')}</button>`).join('')}</div></div>` : ''}
    <div class="section"><h2>Bar da noite</h2><div class="card"><form class="form" data-form="group-venue"><div class="field"><label>Onde o grupo vai estar hoje</label><select name="venueId"><option value="">Nenhum por enquanto</option>${venues.map(v => `<option value="${esc(v.id)}" ${g.venue && g.venue.id === v.id ? 'selected' : ''}>${esc(v.name)}${v.city ? ' · ' + esc(v.city) : ''}</option>`).join('')}</select></div><button class="btn sm">${icon('pin', 'sm')} Salvar bar</button><p class="tiny">Decidam no chat do grupo. O grupo aparece para os outros grupos desse bar por 12 horas.</p></form></div></div>
    <button class="btn ghost sm" data-action="group-leave" style="margin-top:18px">${icon('logout', 'sm')} Sair do grupo</button>`);
}
function groupTopBar() {
  const g = currentGroup;
  return `<div class="checkin-bar"><span class="live"></span><div class="grow"><b>${esc(g.name)}</b><small>${g.venue ? esc(g.venue.name) + ' · ' : ''}${g.size} pessoas</small></div><button class="btn ghost sm" data-group="${esc(g.id)}">Grupo</button></div>`;
}
function groupCard(t, back = false) {
  if (!t) return '';
  const pics = t.members.slice(0, 4);
  return `<article class="swipe-card group-card ${back ? 'back' : ''}" ${back ? 'aria-hidden="true"' : ''}>
    <div class="collage n${pics.length}">${pics.map(m => m.photo ? `<img src="${esc(m.photo)}" alt="" draggable="false">` : `<span class="ph-empty">${esc((m.name || '?').charAt(0))}</span>`).join('')}</div>
    <div class="card-shade"></div>
    ${back ? '' : `<div class="stamp like">Curtir</div><div class="stamp nope">Passar</div>`}
    ${t.myGroupLikes ? `<div class="card-top"><span class="chip red">${iconFill('heart', 'sm')} ${t.myGroupLikes} de ${t.myGroupSize} do seu grupo já curtiram</span></div>` : ''}
    <div class="card-info"><div class="card-name">${esc(t.name)}</div>
      <div class="card-meta">${icon('users')} ${t.size} pessoas${t.ageMin ? ` · ${t.ageMin}${t.ageMax > t.ageMin ? '–' + t.ageMax : ''} anos` : ''}</div>
      <div class="card-bio">${t.members.map(m => esc(m.name)).join(', ')}</div></div>
  </article>`;
}
async function renderGroupDeck() {
  if (!activeGroup) return renderGroups();
  currentGroup = await rpc('group.get', { groupId: activeGroup });
  groupDeck = await rpc('group.discover', { groupId: activeGroup }); groupDeckIdx = 0;
  drawGroupDeck();
}
function drawGroupDeck() {
  const t = groupDeck[groupDeckIdx];
  if (!t) {
    shell(groupTopBar() + empty('users', 'Nenhum grupo novo por aqui', `Novos grupos aparecem quando escolhem o ${currentGroup.venue ? currentGroup.venue.name : 'mesmo bar'}.`, `<button class="btn" data-action="group-deck">${icon('refresh', 'sm')} Atualizar</button>`));
    return;
  }
  shell(`${groupTopBar()}<div class="deck">${groupCard(groupDeck[groupDeckIdx + 1], true)}${groupCard(t)}</div>
    <div class="deck-actions">${supMini()}<button class="ra nope" data-action="gswipe-left" aria-label="Passar">${icon('x', 'lg')}</button><button class="ra like" data-action="gswipe-right" aria-label="Curtir">${iconFill('heart')}</button></div>
    <p class="deck-hint">Só dá match quando todos dos dois grupos curtem</p>`);
  bindDeck(groupSwipe, false);
}
async function groupSwipe(direction) {
  const t = groupDeck[groupDeckIdx], card = $('.swipe-card:not(.back)');
  if (!t || swipeBusy) return;
  swipeBusy = true;
  try {
    if (card) { card.style.setProperty(direction === 'right' ? '--like' : '--nope', 1); card.style.transform = direction === 'right' ? 'translate(140%,-6%) rotate(24deg)' : 'translate(-140%,-6%) rotate(-24deg)'; card.style.opacity = '0'; }
    const r = await rpc('group.vote', { groupId: activeGroup, targetGroupId: t.id, direction });
    groupDeckIdx++; swipeBusy = false;
    if (r.match) return showGroupMatch(t, r.match);
    if (r.liked) toast(r.likes >= r.total ? `Seu grupo todo curtiu ${t.name}. Agora falta o outro grupo.` : `Você curtiu. ${r.likes} de ${r.total} do seu grupo.`);
    drawGroupDeck();
  } catch (e) { swipeBusy = false; toast(e.message, true); drawGroupDeck(); }
}
function showGroupMatch(t, m) {
  const el = document.createElement('div');
  el.className = 'match-screen';
  el.innerHTML = `<div class="match-bg" aria-hidden="true"><img src="img/groups.webp" alt=""></div>${iconFill('flame', 'flame')}
    <h1 class="match-title sm">Match de <em>grupo!</em></h1><p class="lead">${esc(currentGroup.name)} e ${esc(t.name)} se curtiram.<br>Todo mundo topou. Combinem onde vão se encontrar.</p>
    <div class="match-groups">${avatarStack(currentGroup.members, 3, 'lg')}${iconFill('heart', 'heart')}${avatarStack(t.members, 3, 'lg')}</div>
    <div class="stack"><button class="btn" data-gchat="match:${esc(m.id)}">${icon('chat', 'sm')} Abrir chat dos grupos</button><button class="btn outline" data-action="close-gmatch">Continuar explorando</button></div>`;
  app.appendChild(el);
  if (navigator.vibrate) navigator.vibrate([60, 40, 120]);
}
const gBubble = m => m.senderId === 'system' ? `<div class="sys">${esc(m.text)}</div>`
  : `<div class="bubble ${m.senderId === me.id ? 'me' : 'them'}${m.pending ? ' pending' : ''}">${m.senderId !== me.id ? `<b class="who">${esc(m.senderName)}${m.senderGroup ? ' · ' + esc(m.senderGroup) : ''}</b>` : ''}${esc(m.text)}<time>${fmtTime(m.createdAt)}${m.senderId === me.id ? icon(m.pending ? 'clock' : 'checks') : ''}</time></div>`;
async function renderGroupChat() {
  if (!groupChat) return renderGroups();
  const r = await rpc('group.messages', groupChat);
  activeGroup = r.groupId;
  paintedSeq = navSeq; app.innerHTML = `<div class="chat page">
    <header class="chat-head"><button class="icon-btn" data-group="${esc(r.groupId)}" aria-label="Voltar">${icon('back')}</button>
      <span class="avatar sm">${icon('users')}</span>
      <div class="grow"><b>${esc(r.title)}</b><small>${esc(r.subtitle)}</small></div></header>
    <div class="msgs" id="chat-box">${r.messages.map(gBubble).join('')}</div>
    <form class="composer" data-form="gmessage"><input name="text" maxlength="500" placeholder="${groupChat.kind === 'match' ? 'Combinem o lugar...' : 'Fale com o seu grupo...'}" autocomplete="off" required><button class="send-btn" aria-label="Enviar">${icon('send')}</button></form>
  </div>`;
  const box = $('#chat-box'); box.scrollTop = box.scrollHeight; box.dataset.sig = String(r.messages.length);
  stopChat();
  chatTimer = setInterval(async () => {
    if (!groupChat || view !== 'gchat' || chatPollLock || document.hidden) return;
    chatPollLock = true;
    try { await refreshGroupChat(); } catch (e) { clearViewTimers(); toast(e.message, true); renderView('groups'); } finally { chatPollLock = false; }
  }, 4000);
}
async function refreshGroupChat() {
  const r = await rpc('group.messages', groupChat), box = $('#chat-box');
  if (!box || box.dataset.sig === String(r.messages.length)) return;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 90;
  box.innerHTML = r.messages.map(gBubble).join(''); box.dataset.sig = String(r.messages.length);
  if (nearBottom) box.scrollTop = box.scrollHeight;
}
async function joinPendingGroup() {
  if (!FEATURES.groups) return false;
  const code = sessionStorage.getItem('lm_pending_group');
  if (!code || !me || uiRole() === 'owner' || uiRole() === 'admin') return false;
  sessionStorage.removeItem('lm_pending_group');
  try { const g = await rpc('group.join', { invite: code }); activeGroup = g.id; toast('Você entrou no grupo ' + g.name + '.'); await renderView('group'); return true; }
  catch (e) { toast(e.message, true); return false; }
}

/* =========================================================================
 * Perfil, créditos, bebidas, avisos
 * ========================================================================= */
async function renderProfile() {
  const d = await vrpc('auth.me');
  const u = me = d.user;
  const roleChip = u.role === 'admin' ? `<span class="chip red">${icon('shield')} Admin</span>` : u.role === 'owner' ? `<span class="chip red">${icon('store')} Dono de bar</span>` : '';
  const env = installEnv();
  const install = installPrompt ? `<button class="item" data-action="install">${'<span class="item-ic">' + icon('download') + '</span>'}<span class="grow"><b>Instalar o app</b><small>Abra o LOCALMATCH’S direto da tela inicial.</small></span>${icon('chev', 'chev')}</button>`
    : env.ios && !env.standalone && !HAS_GAS ? `<div class="item"><span class="item-ic">${icon('download')}</span><span class="grow"><b>Instale no iPhone</b><small style="white-space:normal">${installSteps(env)}</small></span></div>` : '';
  shell(`<div class="profile-hero">
      <div class="avatar-edit"><span class="avatar" id="profile-preview">${u.photo ? `<img src="${esc(u.photo)}" alt="">` : icon('user', 'lg')}</span><label for="pf-photo" aria-label="Trocar foto">${icon('camera')}</label></div>
      <h1>${esc(firstName(u.name))}${u.age ? ', ' + esc(u.age) : ''}</h1><p class="muted">${esc(u.email)}</p>
      <div class="chips">${roleChip}${u.gender ? `<span class="chip">${esc(u.gender)}</span>` : ''}${uiRole() === 'client' || !me.role ? `<span class="chip">${icon('star')} ${esc(superTxt(d.credits))} Super Match</span>` : ''}</div>
    </div>
    <div class="section"><h2>Atalhos</h2><div class="list">
      ${me.role === 'admin' ? `<button class="item" data-action="${asClient() ? 'mode-admin' : 'mode-client'}"><span class="item-ic">${icon(asClient() ? 'shield' : 'flame')}</span><span class="grow"><b>${asClient() ? 'Voltar ao painel Admin' : 'Usar como cliente'}</b><small>${asClient() ? 'Controle da plataforma e financeiro' : 'Fazer check-in, dar match e enviar bebidas com esta conta'}</small></span>${icon('chev', 'chev')}</button>` : ''}
      ${uiRole() === 'client' ? `<button class="item" data-view="pedidos"><span class="item-ic">${icon('glass')}</span><span class="grow"><b>Meus pedidos</b><small>Retiradas no balcão e bebidas que você mandou</small></span>${icon('chev', 'chev')}</button>` : ''}
      ${uiRole() === 'client' ? `<button class="item plus-item" data-view="plus"><span class="item-ic"><img src="img/logo-emblema-plus.webp" alt=""></span><span class="grow"><b>LOCALMATCH’S Plus</b><small>${u.plusForever ? 'Admin: tudo ilimitado, sem prazo' : u.plus ? 'Ativo até ' + esc(fmtDate(u.plusUntil)) : 'Curtidas sem limite e quem curtiu você'}</small></span>${icon('chev', 'chev')}</button>` : ''}
      ${uiRole() === 'client' ? `<button class="item" data-view="credits"><span class="item-ic">${icon('star')}</span><span class="grow"><b>Super Match</b><small>${esc(superTxt(d.credits))} créditos disponíveis</small></span>${icon('chev', 'chev')}</button>` : ''}
      <button class="item" data-view="notifications"><span class="item-ic">${icon('bell')}</span><span class="grow"><b>Avisos</b><small>${unread ? unread + ' não lido(s)' : 'Tudo em dia'}</small></span>${icon('chev', 'chev')}</button>
      ${me.role === 'client' ? `<button class="item" data-view="bar"><span class="item-ic">${icon('store')}</span><span class="grow"><b>Tenho um bar</b><small>Cadastre ou acompanhe seu estabelecimento</small></span>${icon('chev', 'chev')}</button>` : ''}
      ${install}
    </div></div>
    <div class="section" id="prefs"><h2>Preferências</h2><div class="card"><form class="form" data-form="profile">
      <input id="pf-photo" name="photo" type="file" accept="image/*" hidden data-preview="#profile-preview" data-crop="profile">
      <div class="grid2">
        <div class="field"><label>Eu sou</label><select name="gender" required><option value="">Selecione</option>${GENDERS.map(g => `<option ${u.gender === g ? 'selected' : ''}>${g}</option>`).join('')}</select></div>
        <div class="field"><label>Quero conhecer</label><select name="interest" required><option value="">Selecione</option>${INTERESTS.map(([v, l]) => `<option value="${v}" ${u.interest === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="field"><label>Idade mínima</label><input type="number" name="ageMin" min="18" max="99" value="${esc(u.ageMin || 18)}"></div>
        <div class="field"><label>Idade máxima</label><input type="number" name="ageMax" min="18" max="99" value="${esc(u.ageMax || 99)}"></div>
      </div>
      <div class="field"><label>Sobre mim</label><textarea name="bio" maxlength="240" placeholder="Procuro alguém pra curtir a noite...">${esc(u.bio)}</textarea></div>
      <button class="btn">Salvar perfil</button>
    </form></div></div>
    <div class="section"><h2>Privacidade</h2><div class="card"><p>Seu CPF só serve para impedir contas duplicadas e nunca é exibido. A localização valida o check-in e não fica salva no seu perfil. Na descoberta aparecem só seu primeiro nome, idade, bio e a foto da noite.</p>
      <p class="legal-links"><a href="sobre/" target="_blank" rel="noopener">Sobre o LOCALMATCH’S</a> · <a href="privacidade.html" target="_blank" rel="noopener">Política de Privacidade</a> · <a href="termos.html" target="_blank" rel="noopener">Termos de Uso</a> · <a href="contato.html" target="_blank" rel="noopener">Contato</a>${adsOn() ? ' · <button type="button" class="link plain" data-action="cookie-prefs">Preferências de cookies</button>' : ''}</p>
      <div class="btn-row"><button class="btn ghost sm" data-action="logout">${icon('logout', 'sm')} Sair</button><button class="btn danger sm" data-action="delete-account">${icon('trash', 'sm')} Excluir conta</button></div></div></div>`);
}
async function renderCredits() {
  const c = await vrpc('billing.credits');
  shell(`<div class="back-row"><button class="icon-btn" data-view="profile" aria-label="Voltar">${icon('back')}</button></div>` + pageHead('Destaque seu interesse', 'Super <em>Match</em>', 'A pessoa fica sabendo que você deu Super Match antes mesmo de ver seu perfil.') +
    `<div class="stats"><div class="stat hot"><b>${esc(superTxt(c.credits))}</b><span>créditos disponíveis</span></div><div class="stat"><b>${money(c.nextPriceCents / 100)}</b><span>próximo crédito</span></div></div>
    <div class="card" style="margin-top:14px"><p>Os 3 primeiros custam R$ 0,50 cada; a partir do 4º, R$ 1,00. Você já usou ${esc(c.used)} e comprou ${esc(c.purchased)}.</p>
      <form class="form" data-form="buy-credits" style="margin-top:14px"><div class="field"><label>Quantidade (1 a 20)</label><input name="quantity" type="number" min="1" max="20" value="3" required></div>
      <button class="btn">${icon('star', 'sm')} Comprar com Mercado Pago</button><p class="tiny">Os créditos entram depois que o Mercado Pago confirma o pagamento.</p></form></div>` + likesPackCard(c));
}
/* Pacote de curtidas: aparece na tela de compras e quando a pessoa usa as curtidas grátis do dia. */
/* Contador de 24h das curtidas: começa na primeira curtida e, quando zera, as 15 grátis voltam. */
const LIKES_WINDOW_MS = 24 * 3600000;
function fmtCountdown(iso) {
  const ms = Math.max(0, new Date(iso).getTime() - Date.now()), t = Math.ceil(ms / 1000);
  const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), sec = t % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}
function loadLikesInfo() {
  return vrpc('billing.credits', {}, { refresh: false }).then(c => {
    likesInfo = { likesPerDay: c.likesPerDay || 15, freeLikesLeft: Number(c.freeLikesLeft) || 0, extraLikes: Number(c.extraLikes) || 0, likesResetAt: c.likesResetAt || '', plus: !!c.plus };
    if (me && !!me.plus !== !!c.plus) { me.plus = !!c.plus; document.body.classList.toggle('is-plus', me.plus); }
    if (likesLeft === null) likesLeft = likesInfo.freeLikesLeft + likesInfo.extraLikes;
    paintLikesTimer();
  }).catch(() => {});
}
function spendLikeLocally() {
  if (!likesInfo || likesInfo.plus) return;
  if (likesInfo.freeLikesLeft > 0) likesInfo.freeLikesLeft--; else if (likesInfo.extraLikes > 0) likesInfo.extraLikes--;
  if (!likesInfo.likesResetAt) likesInfo.likesResetAt = new Date(Date.now() + LIKES_WINDOW_MS).toISOString();
  paintLikesTimer();
}
function syncLikesInfo(r) {
  if (!likesInfo || likesInfo.plus) return;
  const total = Math.max(0, Number(r.likesLeft) || 0);
  likesInfo.extraLikes = Math.min(likesInfo.extraLikes, total);
  likesInfo.freeLikesLeft = Math.max(0, total - likesInfo.extraLikes);
  if ('likesResetAt' in r) likesInfo.likesResetAt = r.likesResetAt || '';
  viewCache.delete(cacheKey('billing.credits', {}));
  paintLikesTimer();
}
function likesTimerHtml() {
  // Relógio redondo no canto do card: só o tempo até as curtidas renovarem, sem mostrar quantas sobraram.
  if (!likesInfo || likesInfo.plus) return '';
  const free = likesInfo.freeLikesLeft, extra = likesInfo.extraLikes, reset = likesInfo.likesResetAt;
  const pct = reset ? Math.max(0, Math.min(100, (new Date(reset).getTime() - Date.now()) / LIKES_WINDOW_MS * 100)) : 100;
  // Só aparece quando as curtidas acabaram.
  if (!reset || free || extra) return '';
  return `<div class="lc-ring out" data-reset-ring="${esc(reset)}" style="--p:${pct.toFixed(2)}" title="Suas curtidas renovam em"><span class="lc-face">${icon('clock', 'xs')}<b data-reset="${esc(reset)}">${fmtCountdown(reset)}</b></span></div>`;
}
function paintLikesTimer() { const el = $('#likes-timer'); if (el) el.innerHTML = likesTimerHtml(); }
setInterval(() => {
  const els = document.querySelectorAll('[data-reset]'), bars = document.querySelectorAll('[data-reset-bar]');
  if (!els.length && !bars.length) return;
  let renewed = false;
  els.forEach(el => { if (new Date(el.dataset.reset).getTime() <= Date.now()) renewed = true; el.textContent = fmtCountdown(el.dataset.reset); });
  bars.forEach(b => { b.style.width = Math.max(0, (new Date(b.dataset.resetBar).getTime() - Date.now()) / LIKES_WINDOW_MS * 100).toFixed(2) + '%'; });
  document.querySelectorAll('[data-reset-ring]').forEach(r => r.style.setProperty('--p', Math.max(0, (new Date(r.dataset.resetRing).getTime() - Date.now()) / LIKES_WINDOW_MS * 100).toFixed(2)));
  if (renewed && likesInfo && likesInfo.likesResetAt && new Date(likesInfo.likesResetAt).getTime() <= Date.now()) {
    // Zerou: as curtidas grátis voltam. Confere com o servidor em seguida.
    likesInfo.freeLikesLeft = likesInfo.likesPerDay || 15; likesInfo.likesResetAt = ''; likesLeft = likesInfo.freeLikesLeft + likesInfo.extraLikes;
    paintLikesTimer(); viewCache.delete(cacheKey('billing.credits', {})); loadLikesInfo();
  }
}, 1000);
/* ---------- LOCALMATCH’S Plus ---------- */
const PLUS_DEFAULT = { cents: 1490, days: 30, bonusSuper: 4 };
const superTxt = n => Number(n) >= 999 ? '∞' : String(Number(n) || 0);
function plusPerks() {
  return `<ul class="plus-perks">
    <li>${iconFill('heart', 'sm')}<span><b>Curtidas sem limite</b>Nada de esperar 24h.</span></li>
    <li>${icon('eye', 'sm')}<span><b>Veja quem curtiu você</b>Essas pessoas aparecem primeiro no seu baralho.</span></li>
    <li>${icon('star', 'sm')}<span><b>4 Super Matches</b>Um por semana, já na sua conta.</span></li>
    <li>${icon('shield', 'sm')}<span><b>Modo discreto</b>Só vê seu perfil quem você curtiu primeiro.</span></li>
    <li>${icon('sparkle', 'sm')}<span><b>Logo roxa de assinante</b>O app inteiro fica com a sua cara Plus.</span></li></ul>`;
}
function plusCard(c) {
  if (c && c.plus) return '';
  const pk = (c && c.plusPack) || PLUS_DEFAULT;
  return `<div class="card plus-card" style="margin-top:14px"><div class="plus-head"><img src="img/logo-emblema-plus.webp" alt=""><div><div class="eyebrow">LOCALMATCH’S Plus</div><h3>Curtidas sem limite</h3></div></div>
    <p>Por ${money(pk.cents / 100)}, ${esc(pk.days)} dias de curtidas sem limite, quem curtiu você e ${esc(pk.bonusSuper)} Super Matches.</p>
    <button class="btn plus" data-view="plus" style="margin-top:12px">Conhecer o Plus</button></div>`;
}
function likedMeStrip() {
  if (!likedMe || !likedMe.count) return '';
  const n = likedMe.count, txt = n === 1 ? '1 pessoa aqui já curtiu você' : n + ' pessoas aqui já curtiram você';
  if (likedMe.plus) return `<div class="liked-strip plus">${likedMe.people.slice(0, 4).map(x => x.photo ? `<img src="${esc(x.photo)}" alt="">` : '').join('')}<span><b>${esc(txt)}</b>Elas aparecem primeiro no seu baralho.</span></div>`;
  return `<button class="liked-strip locked" data-view="plus"><span class="liked-blur">${'<i></i>'.repeat(Math.min(3, n))}</span><span><b>${esc(txt)}</b>Veja quem foi com o Plus.</span>${icon('chev', 'chev')}</button>`;
}
async function renderPlus() {
  const c = await vrpc('billing.credits');
  const pk = c.plusPack || PLUS_DEFAULT;
  const back = `<div class="back-row"><button class="icon-btn" data-view="profile" aria-label="Voltar">${icon('back')}</button></div>`;
  const hero = `<div class="plus-hero"><img src="img/logo-emblema-plus.webp" alt=""><img class="wm" src="img/logo-nome-plus.webp" alt="LOCALMATCH’S"><span class="plus-badge big">PLUS</span></div>`;
  if (c.plus) {
    const head = c.plusForever ? `<div class="card plus-card"><div class="eyebrow">Plus de admin</div><h3 style="margin:6px 0">Tudo ilimitado, sem prazo</h3>
      <p>Contas de admin têm o Plus completo para sempre: curtidas e Super Matches sem limite, quem curtiu você e Modo discreto.</p></div>`
      : `<div class="card plus-card"><div class="eyebrow">Seu Plus está ativo</div><h3 style="margin:6px 0">Até ${esc(fmtDate(c.plusUntil))}</h3>
      <p>Curtidas sem limite, quem curtiu você e Super Matches.</p></div>`;
    shell(back + hero + head + `
      <div class="card" style="margin-top:14px"><label class="switch-row"><span class="grow"><b>Modo discreto</b><small>Só vê seu perfil quem você curtiu primeiro. Ninguém mais te encontra no baralho.</small></span>
        <input type="checkbox" class="switch" data-action="toggle-discreet" ${c.discreet ? 'checked' : ''}></label></div>
      ${c.plusForever ? '' : plusSubBox(c, pk, true)}` + plusPerks());
    return;
  }
  shell(back + hero + `<h1 class="title" style="text-align:center;margin-top:6px">Aproveite a noite <em class="pl">sem limite</em></h1>` + plusPerks() +
    `<div class="card plus-card" style="margin-top:14px;text-align:center"><div class="plus-price">${money(pk.cents / 100)}<small> / mês</small></div>
      ${plusSubBox(c, pk, false)}</div>`);
}
/* Plus: no cartão é assinatura (cobra sozinho todo mês até cancelar); no Pix paga 1 mês só, sem renovar. */
function plusSubBox(c, pk, active) {
  const price = money(pk.cents / 100);
  if (c.plusSub === 'authorized') return `<div class="card" style="margin-top:14px"><b>Assinatura mensal ativa</b><p class="tiny" style="margin:4px 0 10px">${price} por mês no cartão, pelo Mercado Pago. Se cancelar, o Plus continua até o fim dos dias já pagos.</p><button class="btn ghost sm" data-action="cancel-plus-sub">Cancelar renovação</button></div>`;
  const pay = `<button class="btn plus" data-action="plus-pay" data-price="${esc(price)}" style="margin-top:${active ? 0 : 14}px">${active ? 'Continuar com o Plus' : 'Assinar o Plus'} · ${price}</button>`;
  if (active) return `<div class="card" style="margin-top:14px"><b>Seu Plus não renova sozinho</b><p class="tiny" style="margin:4px 0 10px">Ele acaba em ${esc(fmtDate(c.plusUntil))} e nada é cobrado depois. Cada pagamento soma 30 dias depois dos que você já tem.</p>${pay}</div>`;
  return pay;
}
/* Um botão só para pagar o Plus; a forma de pagamento é escolhida aqui. Cartão = assinatura automática; Pix = 1 mês, pagamento único. */
function plusPaySheet(price) {
  const opt = (v, ic, title, sub, checked) => `<label class="pay-opt" data-pay="${v}"><input type="radio" name="plusPay" value="${v}" ${checked ? 'checked' : ''}><span class="pay-ic">${icon(ic)}</span><b>${title}</b><small>${sub}</small></label>`;
  sheet(`<h2>Como você quer pagar?</h2><p class="lead">LOCALMATCH’S Plus · ${price}</p>
    <div class="pay-opts plus-pay" style="margin:14px 0 10px">${opt('card', 'card', 'Cartão', 'Pagamento automático todo mês', true)}${opt('pix', 'pix', 'Pix', 'Pagamento único: 1 mês', false)}</div>
    <p class="tiny" data-plus-pay-info>No cartão é uma assinatura: cobra agora e depois todo mês, sozinho. Cancele quando quiser, no app.</p>
    <button class="btn plus" data-action="plus-pay-go" style="margin-top:12px">Pagar ${price}</button>`);
  const box = $('#lm-sheet'); if (!box) return;
  box.querySelectorAll('input[name=plusPay]').forEach(r => r.addEventListener('change', () => { const pix = r.value === 'pix' && r.checked; if (!r.checked) return; box.querySelector('[data-plus-pay-info]').textContent = pix ? 'No Pix é um pagamento único: vale 1 mês (30 dias), não renova e nada é cobrado depois.' : 'No cartão é uma assinatura: cobra agora e depois todo mês, sozinho. Cancele quando quiser, no app.'; }));
}

function likesPackCard(c) {
  const pk = (c && c.likesPack) || { likes: 10, bonusSuper: 2, cents: 499 };
  const status = c && typeof c.freeLikesLeft === 'number' ? `<p class="tiny" style="margin-top:8px">Agora: ${esc(c.freeLikesLeft)} de ${esc(c.likesPerDay || 15)} curtidas grátis${c.extraLikes ? ` · ${esc(c.extraLikes)} curtida${c.extraLikes > 1 ? 's' : ''} extra${c.extraLikes > 1 ? 's' : ''} guardada${c.extraLikes > 1 ? 's' : ''}` : ''}${c.likesResetAt ? ` · renovam em <b data-reset="${esc(c.likesResetAt)}">${fmtCountdown(c.likesResetAt)}</b>` : ''}.</p>` : '';
  return `<div class="card glow" id="likes-pack" style="margin-top:14px"><div class="eyebrow">Pacote de curtidas</div>
    <h3 style="margin:6px 0">+${esc(pk.likes)} curtidas por ${money(pk.cents / 100)}</h3>
    <p>A cada 24h você tem ${esc((c && c.likesPerDay) || 15)} curtidas grátis. Quer mais? Leve +${esc(pk.likes)} e ganhe <b>${esc(pk.bonusSuper)} Super Matches de presente</b>. As curtidas extras não vencem: ficam guardadas até você usar.</p>${status}
    <button class="btn" data-action="buy-likes" style="margin-top:12px">${iconFill('heart', 'sm')} Quero +${esc(pk.likes)} curtidas</button>
    <p class="tiny">As curtidas entram depois que o Mercado Pago confirma o pagamento.</p></div>`;
}
function likesLimitSheet(msg) {
  const c = cacheGet('billing.credits');
  const reset = (likesInfo && likesInfo.likesResetAt) || (c && c.likesResetAt) || '';
  sheet(`<h2>Suas curtidas acabaram</h2>${reset ? `<div class="likes-renew">${icon('clock', 'sm')} Renovam em <b data-reset="${esc(reset)}">${fmtCountdown(reset)}</b></div>` : ''}<p class="lead">${esc(msg || 'Suas curtidas renovam 24h depois da primeira curtida.')}</p>${plusCard(c)}${likesPackCard(c || likesInfo)}
    <div class="stack" style="margin-top:12px"><button class="btn ghost" data-action="close-sheet">Espero renovar</button></div>`);
}
/* Bebida recebida: aviso na hora, com Curtir de volta */
function drinkArrivedSheet(n) {
  const d = n.data || {};
  sheet(`<div class="drink-hero"><img src="img/drinks.webp" alt=""><span>${icon('glass')}</span></div>
    <h2>${esc(d.fromName || 'Alguém')} te enviou uma bebida!</h2>
    <p class="lead">${esc(d.productName || 'Uma bebida')} está a caminho: o bar leva até você. Veja o perfil e decida se curte de volta. Se for recíproco, vira match.</p>
    <div class="stack"><button class="btn" data-drink-profile="${esc(d.orderId)}">${icon('user', 'sm')} Ver perfil de ${esc(d.fromName || 'quem enviou')}</button><button class="btn ghost" data-action="close-sheet">Depois</button></div>`);
}
async function drinkProfileSheet(orderId) {
  const x = await rpc('drink.sender', { orderId });
  sheet(`<div class="drink-profile">${x.photo ? `<img src="${esc(x.photo)}" alt="Foto de ${esc(x.name)}">` : `<div class="no-photo">${icon('user', 'lg')}</div>`}<div class="card-shade"></div>
      <div class="dp-info"><div class="card-name">${esc(x.name)}${x.age ? ', ' + esc(x.age) : ''}</div><span class="chip red">${icon('glass', 'sm')} Te enviou ${esc(x.productName)}</span></div></div>
    ${x.bio ? `<p class="lead" style="margin-top:14px">${esc(x.bio)}</p>` : ''}
    <div class="stack" style="margin-top:16px">${x.canRespond ? `<button class="btn" data-drink-response="${esc(x.orderId)}" data-response="like">${iconFill('heart', 'sm')} Curtir de volta</button><button class="btn ghost" data-drink-response="${esc(x.orderId)}" data-response="dismiss">Agora não</button>`
      : `<p class="tiny" style="text-align:center">${x.response === 'liked' ? 'Você já curtiu de volta.' : x.response === 'dismissed' ? 'Você dispensou esta bebida.' : 'Não dá mais para responder: o check-in de um de vocês terminou.'}</p>`}</div>`);
}
const seenDrinks = new Set(JSON.parse(sessionStorage.getItem('lm_seen_drinks') || '[]'));
function maybeDrinkPopup(list) {
  const n = list.find(x => x.type === 'drink' && x.canRespond && !seenDrinks.has(x.id) && Date.now() - new Date(x.createdAt).getTime() < 30 * 60000);
  if (!n || $('#lm-sheet') || $('.match-screen') || view === 'chat' || view === 'gchat') return false;
  seenDrinks.add(n.id); sessionStorage.setItem('lm_seen_drinks', JSON.stringify([...seenDrinks].slice(-50)));
  if (navigator.vibrate) navigator.vibrate([100, 60, 100]);
  drinkArrivedSheet(n);
  return true;
}
/* =========================================================================
 * Noite no bar: modo do rolê, ajuda discreta, avisos do bar, enquete do DJ e resumo da noite
 * ========================================================================= */
const MODES = [['paquera', 'Paquera', 'heart'], ['amizade', 'Amizade', 'users'], ['curtir', 'Só curtindo', 'music']];
const MODE_TIP = { paquera: 'Você vê e aparece para quem também está paquerando.', amizade: 'Você vê e aparece só para quem quer fazer amizade, sem filtro de gênero.', curtir: 'Você não aparece para ninguém. Só curte o som, os avisos e as enquetes do bar.' };
function modeBar() {
  if (!checkin) return '';
  const m = checkin.mode || 'paquera';
  return `<div class="mode-bar" role="radiogroup" aria-label="Modo da noite">${MODES.map(([k, l, i]) => `<button role="radio" aria-checked="${m === k}" class="${m === k ? 'on' : ''}" data-night-mode="${k}">${icon(i, 'xs')}${l}</button>`).join('')}<button class="mode-recap" data-action="night-recap" aria-label="Resumo da noite">${icon('sparkle', 'sm')}</button></div>`;
}
function noticeCard(n) {
  return `<div class="notice-card ${n.kind === 'promo' ? 'promo' : ''}"><span class="notice-ic">${icon(n.kind === 'promo' ? 'bolt' : 'bell')}</span><div class="grow"><span class="notice-tag">${n.kind === 'promo' ? 'Só pra quem está aqui' : 'Aviso do bar'} · até ${fmtTime(n.expiresAt)}</span><b>${esc(n.title)}</b>${n.body ? `<small>${esc(n.body)}</small>` : ''}</div></div>`;
}
function pollCard(p, staff = false) {
  if (!p) return '';
  const open = p.status === 'open', voted = p.myVote >= 0, showRes = staff || voted || !open;
  return `<div class="poll-card ${open ? '' : 'closed'}"><div class="poll-head"><span class="notice-ic">${icon('music')}</span><div class="grow"><span class="notice-tag">${open ? 'Enquete do DJ · ao vivo' : 'Enquete encerrada'}</span><b>${esc(p.question)}</b></div></div>
    <div class="poll-opts">${p.options.map((o, i) => showRes
      ? `<div class="poll-opt res ${p.myVote === i ? 'mine' : ''} ${o.leading ? 'lead' : ''}"><i style="width:${o.pct}%"></i><span>${esc(o.label)}</span><b>${o.pct}%</b></div>`
      : `<button class="poll-opt" data-poll-vote="${i}" data-poll="${esc(p.id)}"><span>${esc(o.label)}</span>${icon('chev', 'xs')}</button>`).join('')}</div>
    <p class="poll-foot">${open ? `${p.total} ${p.total === 1 ? 'voto' : 'votos'} · ${staff ? 'termina' : voted ? 'seu voto foi registrado · termina' : 'só quem está no bar vota · termina'} às ${fmtTime(p.endsAt)}` : p.winner ? `Ganhou: <b>${esc(p.winner)}</b> · ${p.total} votos` : 'Ninguém votou.'}</p></div>`;
}
function pollStrip(p) {
  if (!p) return '';
  const lead = p.options.find(o => o.leading), voted = p.myVote >= 0, open = p.status === 'open';
  const sub = !open ? (p.winner ? 'Ganhou: ' + p.winner : 'Enquete encerrada') : voted ? (lead ? lead.label + ' lidera com ' + lead.pct + '%' : 'Voto registrado') : 'Só quem está no bar vota';
  return `<button class="poll-strip ${open && !voted ? 'hot' : ''}" data-action="poll-open"><span class="notice-ic">${icon('music')}</span><span class="grow"><span class="notice-tag">${open ? 'Enquete do DJ · ao vivo' : 'Enquete do DJ'}</span><b>${esc(p.question)}</b><small>${esc(sub)}</small></span><span class="poll-cta">${open && !voted ? 'Votar' : 'Ver'}</span></button>`;
}
function pollSheet() {
  const p = checkin && checkin.poll; if (!p) return;
  sheet(`<h2>${icon('music', 'dj')} Pedido de música</h2><p class="lead">O DJ abriu uma enquete. A mais votada toca a seguir.</p>${pollCard(p)}`);
}
function nightExtras() {
  if (!checkin) return '<div id="night-extras"></div>';
  // Pedido de ajuda não aparece em destaque: só o escudo muda de cor, para ninguém por perto perceber.
  const hb = $('.help-btn'); if (hb) hb.classList.toggle('on', !!checkin.help);
  const dm = checkin.drinkModes || {};
  const drinks = dm.pickup ? `<div class="drink-strip"><button data-action="drink-for-me">🎟️ Pedir bebida pra mim</button><button class="${view === 'pedidos' ? 'on' : ''}" data-view="pedidos">${icon('glass', 'xs')} Meus pedidos</button></div>` : '';
  return `<div id="night-extras">${drinks}${(checkin.notices || []).map(noticeCard).join('')}${pollStrip(checkin.poll)}</div>`;
}
/* Atualiza só avisos e enquete, sem mexer no card que a pessoa está arrastando. */
async function refreshNightExtras() {
  if (view !== 'home' && view !== 'discover') return;
  try {
    viewCache.delete(cacheKey('checkin.mine', {}));
    const c = await rpc('checkin.mine'); if (!c) return;
    checkin = Object.assign(checkin || {}, c);
    viewCache.set(cacheKey('checkin.mine', {}), { data: checkin, t: Date.now() });
    const box = $('#night-extras'); if (box) box.outerHTML = nightExtras();
    const pc = $('#lm-sheet .poll-card'); if (pc && checkin.poll) pc.outerHTML = pollCard(checkin.poll);
  } catch (e) {}
}
function renderChill() {
  shell(`${checkinBar()}${modeBar()}${nightExtras()}<div class="card glow hero-card chill"><div class="pin-pulse">${icon('music')}</div><div class="eyebrow">Modo só curtindo</div><h1 class="title" style="margin-top:6px">Hoje é só <em>curtir.</em></h1><p class="muted">Você não aparece para ninguém e não vê perfis. Os avisos do bar e as enquetes do DJ continuam chegando.</p><button class="btn ghost" data-night-mode="paquera">${icon('heart', 'sm')} Voltar a paquerar</button></div>`);
}

/* ---------- Pedido de ajuda discreto ---------- */
const HELP_REASONS = [['incomodo', 'Alguém está me incomodando'], ['desconforto', 'Estou desconfortável com uma situação'], ['mal', 'Não estou me sentindo bem'], ['ir_embora', 'Preciso de ajuda para ir embora'], ['outro', 'Outro motivo']];
function helpSheet() {
  const h = checkin && checkin.help;
  if (h) return sheet(`<h2>${icon('shield')} Pedido de ajuda</h2><p class="lead">${esc(h.reasonLabel)}${h.where ? ' · ' + esc(h.where) : ''}</p>
    <div class="help-status ${h.status}"><span class="live"></span><b>${esc(h.statusLabel)}</b></div>
    <p class="tiny" style="margin:12px 0 16px">A equipe do bar vê sua foto da noite para te encontrar. Ninguém mais fica sabendo. Em emergência, ligue 190.</p>
    <div class="stack"><a class="btn ghost" href="tel:190">${icon('phone', 'sm')} Ligar 190</a><button class="btn ghost" data-help-cancel="${esc(h.id)}">Já estou bem, cancelar pedido</button></div>`);
  sheet(`<h2>${icon('shield')} Ajuda discreta</h2><p class="lead">Só a equipe do bar recebe. Ninguém por perto vê nada na sua tela.</p>
    <form class="form" data-form="help"><div class="help-reasons">${HELP_REASONS.map(([k, l], i) => `<label class="help-reason"><input type="radio" name="reason" value="${k}" ${i === 0 ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>
    <div class="field"><label>Onde você está? (opcional)</label><input name="where" maxlength="140" placeholder="Ex.: perto do banheiro, camisa preta"></div>
    <button class="btn">${icon('shield', 'sm')} Chamar a equipe</button></form>
    <p class="tiny" style="margin-top:10px">Em emergência, ligue 190.</p>`);
}

/* ---------- Resumo da noite (imagem para os Stories) ---------- */
let recapBlob = null;
async function recapImage(r) {
  try { await Promise.all([document.fonts.load('italic 900 120px "Exo 2"'), document.fonts.load('italic 800 60px "Exo 2"'), document.fonts.load('600 40px Inter'), document.fonts.load('700 40px Inter')]); } catch (e) {}
  const W = 1080, H = 1920, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#050506'; x.fillRect(0, 0, W, H);
  const glow = (cx, cy, r, col) => { const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, col); g.addColorStop(1, 'rgba(255,26,60,0)'); x.fillStyle = g; x.fillRect(0, 0, W, H); };
  glow(120, 260, 900, 'rgba(255,26,60,.42)'); glow(1000, 1700, 900, 'rgba(255,26,60,.30)'); glow(900, 520, 500, 'rgba(168,85,247,.16)');
  // feixes de luz
  x.save(); x.globalCompositeOperation = 'lighter';
  [[200, -12, .07], [540, 6, .05], [880, 16, .06]].forEach(([bx, rot, a]) => { x.save(); x.translate(bx, 0); x.rotate(rot * Math.PI / 180); const g = x.createLinearGradient(0, 0, 0, 1300); g.addColorStop(0, `rgba(255,90,110,${a * 2})`); g.addColorStop(1, 'rgba(255,90,110,0)'); x.fillStyle = g; x.beginPath(); x.moveTo(-14, 0); x.lineTo(14, 0); x.lineTo(170, 1300); x.lineTo(-170, 1300); x.fill(); x.restore(); });
  x.restore();
  // logo novo (emblema + nome)
  const loadImg = src => new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
  const [emb, nome] = await Promise.all([loadImg('img/logo-emblema.webp'), loadImg('img/logo-nome.webp')]);
  if (emb) { x.save(); x.shadowColor = 'rgba(255,26,60,.6)'; x.shadowBlur = 50; x.drawImage(emb, W / 2 - 60, 120, 120, 120 * emb.height / emb.width); x.restore(); }
  if (nome) x.drawImage(nome, W / 2 - 260, 330, 520, 520 * nome.height / nome.width);
  x.textAlign = 'center';
  // título
  x.fillStyle = '#a3a3ab'; x.font = '600 40px Inter, sans-serif';
  x.fillText('MINHA NOITE NO', W / 2, 520);
  let size = 132; x.font = `italic 900 ${size}px "Exo 2", Inter, sans-serif`;
  const name = r.venueName.toUpperCase();
  while (x.measureText(name).width > W - 120 && size > 60) { size -= 6; x.font = `italic 900 ${size}px "Exo 2", Inter, sans-serif`; }
  x.save(); x.shadowColor = 'rgba(255,26,60,.75)'; x.shadowBlur = 60; x.fillStyle = '#ff1a3c'; x.fillText(name, W / 2, 520 + 40 + size * .85); x.restore();
  const d = new Date(r.startedAt), day = d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
  const dur = r.minutes >= 60 ? Math.floor(r.minutes / 60) + 'h' + (r.minutes % 60 ? String(r.minutes % 60).padStart(2, '0') : '') : r.minutes + ' min';
  x.fillStyle = '#d4d4d8'; x.font = '500 38px Inter, sans-serif';
  x.fillText(`${day.charAt(0).toUpperCase() + day.slice(1)} · ${fmtTime(r.startedAt)} às ${fmtTime(r.endedAt)}`, W / 2, 560 + size * .85 + 70);
  // números
  const stats = [[r.matches, r.matches === 1 ? 'match' : 'matches', '#ff1a3c'], [r.drinksSent + r.drinksReceived, (r.drinksSent + r.drinksReceived) === 1 ? 'drink' : 'drinks', '#a855f7'], [r.votes, r.votes === 1 ? 'música votada' : 'músicas votadas', '#ffc44d'], [r.people, 'pessoas no rolê', '#2fd27a']];
  const top = 900, cw = 440, ch = 300, gap = 40, left = (W - cw * 2 - gap) / 2;
  stats.forEach(([n, label, col], i) => {
    const cx = left + (i % 2) * (cw + gap), cy = top + Math.floor(i / 2) * (ch + gap);
    x.fillStyle = 'rgba(255,255,255,.045)'; x.strokeStyle = 'rgba(255,255,255,.09)'; x.lineWidth = 2;
    x.beginPath(); x.roundRect(cx, cy, cw, ch, 44); x.fill(); x.stroke();
    x.save(); x.shadowColor = col; x.shadowBlur = 40; x.fillStyle = col; x.font = 'italic 900 150px "Exo 2", Inter, sans-serif'; x.fillText(String(n), cx + cw / 2, cy + 175); x.restore();
    x.fillStyle = '#e4e4e7'; x.font = '600 36px Inter, sans-serif'; x.fillText(label, cx + cw / 2, cy + 245);
  });
  // rodapé
  x.fillStyle = 'rgba(255,26,60,.14)'; x.strokeStyle = 'rgba(255,26,60,.5)'; x.beginPath(); x.roundRect(W / 2 - 250, 1620, 500, 84, 42); x.fill(); x.stroke();
  x.fillStyle = '#ffb3be'; x.font = '600 34px Inter, sans-serif'; x.fillText(`${dur} de rolê · modo ${r.modeLabel.toLowerCase()}`, W / 2, 1674);
  x.fillStyle = '#6e6e78'; x.font = '500 32px Inter, sans-serif'; x.fillText('localmatchs.vercel.app', W / 2, 1800);
  return new Promise(res => c.toBlob(b => res(b), 'image/png'));
}
async function recapSheet() {
  const r = await rpc('night.recap');
  recapBlob = await recapImage(r);
  const url = URL.createObjectURL(recapBlob);
  sheet(`<h2>Resumo da noite</h2><p class="lead">Pronto para os Stories. Compartilhe ou salve a imagem.</p>
    <img class="recap-img" src="${url}" alt="Resumo da noite no ${esc(r.venueName)}">
    <div class="stack" style="margin-top:14px"><button class="btn" data-action="recap-share">${icon('send', 'sm')} Compartilhar nos Stories</button><button class="btn ghost" data-action="recap-save">${icon('download', 'sm')} Salvar imagem</button></div>`);
}
function recapFile() { return new File([recapBlob], 'minha-noite-localmatchs.png', { type: 'image/png' }); }
function recapDownload() { const a = document.createElement('a'); a.href = URL.createObjectURL(recapBlob); a.download = 'minha-noite-localmatchs.png'; document.body.appendChild(a); a.click(); a.remove(); }
async function recapShare() {
  if (!recapBlob) return;
  const f = recapFile();
  if (navigator.canShare && navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f], title: 'Minha noite no LOCALMATCH’S' }); } catch (e) {} return; }
  recapDownload(); toast('Imagem salva. Abra os Stories e escolha a foto.');
}

/* ---------- Painel ao vivo da equipe (dono, garçom e DJ) ---------- */
function staffHelpHtml(list, attr) {
  if (!list.length) return '';
  return `<div class="card help-alert"><h3>${icon('shield', 'sm')} Pedidos de ajuda · ${list.length}</h3><p>Vá até a pessoa com discrição. Não chame pelo nome em voz alta.</p><div class="list" style="margin-top:10px">${list.map(h => `<div class="item help-item">${h.photo ? `<img src="${esc(h.photo)}" alt="">` : `<span class="item-ic">${icon('user')}</span>`}<div class="grow"><span class="chip ${h.status === 'open' ? 'red' : 'yellow'}">${h.status === 'open' ? 'Novo' : 'Equipe a caminho'} · ${fmtTime(h.createdAt)}</span><b style="margin-top:6px">${esc(h.name)} · ${esc(h.reasonLabel)}</b>${h.where ? `<small style="white-space:normal">${icon('pin', 'xs')} ${esc(h.where)}</small>` : ''}<div class="btn-row" style="margin-top:8px">${h.status === 'open' ? `<button class="btn sm" ${attr}="${esc(h.id)}" data-status="on_way">Estou indo</button>` : ''}<button class="btn ghost sm" ${attr}="${esc(h.id)}" data-status="resolved">Resolvido</button></div></div></div>`).join('')}</div></div>`;
}
function djPollForm() {
  return `<form class="form" data-form="poll-create"><div class="field"><label>Pergunta</label><input name="question" maxlength="90" value="Qual toca agora?"></div>
    ${[1, 2, 3, 4].map(i => `<div class="field"><label>Música ${i}${i > 2 ? ' (opcional)' : ''}</label><input name="opt${i}" maxlength="60" ${i <= 2 ? 'required' : ''} placeholder="Artista – música"></div>`).join('')}
    <div class="field"><label>Duração</label><select name="minutes"><option value="5">5 minutos</option><option value="10" selected>10 minutos</option><option value="15">15 minutos</option><option value="30">30 minutos</option></select></div>
    <button class="btn">${icon('music', 'sm')} Abrir enquete para quem está aqui</button></form>`;
}
function staffPollHtml(p) {
  return `<div class="card"><h3>${icon('music', 'sm')} Enquete do DJ</h3><p>Só quem está com check-in no bar recebe e vota.</p>${p && p.status === 'open' ? `${pollCard(p, true)}<div class="btn-row"><button class="btn sm" data-action="poll-close">Encerrar e tocar a mais votada</button></div>` : `${p ? pollCard(p, true) : ''}${djPollForm()}`}</div>`;
}
function staffNoticeHtml(list) {
  return `<div class="card"><h3>${icon('bolt', 'sm')} Aviso relâmpago</h3><p>Promoção ou aviso que chega só para quem está no bar agora.</p>
    ${list.map(n => `${noticeCard(n)}<button class="btn ghost sm" data-notice-end="${esc(n.id)}" style="margin:-4px 0 10px">Encerrar este aviso</button>`).join('')}
    <form class="form" data-form="notice-create" style="margin-top:10px"><div class="grid2"><div class="field"><label>Tipo</label><select name="kind"><option value="promo">Promoção</option><option value="aviso">Aviso</option></select></div><div class="field"><label>Vale por</label><select name="minutes"><option value="15">15 min</option><option value="30">30 min</option><option value="60" selected>1 hora</option><option value="120">2 horas</option><option value="240">4 horas</option></select></div></div>
      <div class="field"><label>Título</label><input name="title" maxlength="60" required placeholder="Ex.: Chopp em dobro até 23h"></div>
      <div class="field"><label>Detalhes (opcional)</label><input name="body" maxlength="200" placeholder="Ex.: Mostre o app no balcão."></div>
      <button class="btn">${icon('bolt', 'sm')} Enviar para quem está aqui</button></form></div>`;
}
async function renderNotifications() {
  const ns = await vrpc('notification.list');
  unread = ns.filter(n => !n.read).length;
  const ic = t => ({ match: 'heart', message: 'chat', instagram: 'camera', drink: 'glass', drink_sent: 'glass', drink_status: 'glass', pickup_ready: 'glass', super_match: 'star', credits: 'star', venue_status: 'store', admin_alert: 'shield', support_reply: 'chat', moderation_warning: 'flag', moderation_suspended: 'ban', report_result: 'shield', group: 'users', group_vote: 'users', group_match: 'users', group_invite: 'users', help: 'shield', help_status: 'shield', venue_notice: 'bolt', dj_poll: 'music', dj_poll_result: 'music' }[t] || 'bell');
  const extra = n => n.type === 'pickup_ready' ? `<button class="btn amber sm" style="margin-top:10px" data-view="pedidos">🎟️ Ver meu código</button>`
    : n.type === 'drink' && n.canRespond ? `<button class="btn sm" style="margin-top:10px" data-drink-profile="${esc(n.data.orderId)}">${icon('user', 'sm')} Ver perfil de ${esc(n.data.fromName || 'quem enviou')}</button>`
    : n.type === 'drink' && n.response ? `<span class="chip ${n.response === 'liked' ? 'red' : ''}" style="margin-top:8px">${n.response === 'liked' ? 'Você curtiu de volta' : 'Dispensada'}</span>`
    : n.type === 'group_invite' && !n.read && n.data.invite ? `<button class="btn sm" style="margin-top:10px" data-join-invite="${esc(n.data.invite)}" data-notice="${esc(n.id)}">${icon('users', 'sm')} Entrar no grupo</button>`
    : n.type === 'group_invite' ? ''
    : n.type === 'group_match' && n.data.groupMatchId ? `<button class="btn sm" style="margin-top:10px" data-gchat="match:${esc(n.data.groupMatchId)}">${icon('chat', 'sm')} Abrir chat dos grupos</button>`
    : FEATURES.groups && /^group/.test(n.type) && n.data.groupId ? `<button class="btn ghost sm" style="margin-top:10px" data-group="${esc(n.data.groupId)}">${icon('users', 'sm')} Ver grupo</button>` : '';
  shell(pageHead('Avisos', 'Notificações') + `<div class="list">${ns.map(n => `<div class="item" style="opacity:${n.read ? .6 : 1}"><span class="item-ic">${icon(ic(n.type))}</span><span class="grow"><b>${esc(n.title)}</b><small style="white-space:normal">${esc(n.body)} · ${fmtDate(n.createdAt)}</small>${extra(n)}</span>${n.read ? '' : `<button class="icon-btn" data-notification="${esc(n.id)}" aria-label="Marcar como lida">${icon('check', 'sm')}</button>`}</div>`).join('') || empty('bell', 'Tudo em dia', 'Você ainda não tem notificações.')}</div>`);
}

/* =========================================================================
 * Dono de bar, garçom e administração
 * ========================================================================= */
const venueFields = (v = {}) => `
  <div class="field"><label>Nome do estabelecimento</label><input name="name" value="${esc(v.name || '')}" required maxlength="100"></div>
  <div class="field"><label>Descrição</label><textarea name="description" maxlength="700">${esc(v.description || '')}</textarea></div>
  <div class="field"><label>Endereço</label><input name="address" value="${esc(v.address || '')}" required maxlength="180"></div>
  <div class="grid2"><div class="field"><label>Cidade</label><input name="city" value="${esc(v.city || '')}" required></div><div class="field"><label>UF</label><input name="state" value="${esc(v.state || '')}" maxlength="2" required style="text-transform:uppercase"></div></div>
  <div class="field"><label>Horário de funcionamento</label><input name="openingHours" value="${esc(v.openingHours || '')}" placeholder="Ex.: Ter–Dom, 18h às 02h"></div>`;
async function renderBar() {
  const v = await vrpc('venue.mine');
  if (!v) {
    shell(pageHead('Para estabelecimentos', 'Traga seu bar pro <em>LOCALMATCH’S</em>', 'Depois da aprovação você recebe QR Code de check-in, cardápio, painel de pedidos e acesso para o garçom.') +
      `<div class="card"><form class="form" data-form="apply-venue">${venueFields()}<button class="btn">Enviar para aprovação</button></form></div>`);
    return;
  }
  if (v.status === 'hidden') {
    shell(`<div class="card glow hero-card"><div class="pin-pulse">${icon('ban')}</div><div class="eyebrow">Estabelecimento</div><h1 class="title" style="margin-top:6px">${esc(v.name)}</h1>
      <div class="chips" style="justify-content:center;margin:12px 0"><span class="chip red">Oculto pela equipe</span></div>
      <p class="muted">Seu bar está oculto no app por enquanto e não aparece para os clientes. Fale com o suporte (botão Ajuda) para entender o motivo.</p></div>`, { wide: true });
    return;
  }
  if (v.status !== 'approved') {
    const rejected = v.status === 'rejected';
    shell(`<div class="card glow hero-card"><div class="pin-pulse">${icon(rejected ? 'info' : 'clock')}</div><div class="eyebrow">Cadastro do estabelecimento</div><h1 class="title" style="margin-top:6px">${esc(v.name)}</h1>
      <div class="chips" style="justify-content:center;margin:12px 0"><span class="chip ${rejected ? 'red' : 'yellow'}">${rejected ? 'Precisa de ajustes' : 'Em análise'}</span><span class="chip">Protocolo ${esc(String(v.id || '').slice(0, 8).toUpperCase())}</span></div>
      <p class="muted">${rejected ? 'O cadastro não foi aprovado. Revise os dados e envie uma nova solicitação.' : 'Recebemos seu cadastro. Esta tela atualiza sozinha quando o bar for aprovado.'}</p>
      <p class="tiny" style="margin-top:8px">${icon('pin', 'xs')} ${esc(v.address)}, ${esc(v.city)} - ${esc(v.state)}</p>
      <div class="btn-row" style="margin-top:16px"><button class="btn ghost" data-action="refresh-venue">${icon('refresh', 'sm')} Verificar</button></div></div>
      ${rejected ? `<div class="card"><h3>Nova solicitação</h3><form class="form" data-form="apply-venue">${venueFields(v)}<button class="btn">Enviar nova solicitação</button></form></div>` : ''}`, { wide: true });
    if (!rejected) startVenueStatusPolling();
    return;
  }
  if (uiRole() !== 'owner' && uiRole() !== 'admin') { const fresh = await vrpc('auth.me'); me = fresh.user; }
  const d = v.dashboard || {}, menu = v.menu || { categories: [], products: [] };
  const live = await vrpc('staff.panel').catch(() => null);
  nightReport = [`Relatório LOCALMATCH’S: ${v.name}`, `Gerado em ${fmtDate(new Date())}`, '',
    `Presentes agora: ${d.present || 0}`, `Check-ins em 24h: ${d.visits24h || 0}`, `Matches em 24h: ${d.matches24h || 0}`,
    `Pedidos pendentes: ${d.ordersPending || 0}`,
    `Avaliação: ${(d.rating && d.rating.average) || 'sem nota'} (${d.reviews || 0} avaliações)`].join('\n');
  const catName = id => (menu.categories.find(c => c.id === id) || {}).name || '';
  shell(`${pageHead('Painel do estabelecimento', esc(v.name))}
    <div class="chips" style="margin:-8px 0 16px"><span class="chip green">${icon('check')} Aprovado</span><span class="chip">${icon('star')} ${esc(d.rating ? d.rating.average || 0 : 0)} · ${esc(d.reviews || 0)} avaliações</span>${v.lat === '' || v.lat == null ? `<span class="chip red">${icon('gps')} Localização pendente</span>` : `<span class="chip">${icon('gps')} Localização salva</span>`}</div>
    <div class="stats"><div class="stat hot"><b>${esc(d.present || 0)}</b><span>Presentes agora</span></div><div class="stat"><b>${esc(d.visits24h || 0)}</b><span>Check-ins em 24h</span></div><div class="stat"><b>${esc(d.matches24h || 0)}</b><span>Matches em 24h</span></div><div class="stat"><b>${esc(d.ordersPending || 0)}</b><span>Pedidos pendentes</span></div></div>
    <button class="btn ghost" data-action="night-report" style="margin-top:14px">${icon('sparkle', 'sm')} Relatório da noite</button>
    ${live ? `<div style="margin-top:14px">${staffHelpHtml(live.help, 'data-help-staff')}</div><div class="cols" style="margin-top:14px">${staffNoticeHtml(live.notices)}${staffPollHtml(live.poll)}</div>` : ''}
    <div class="cols" style="margin-top:14px">
      <div class="card"><h3>${icon('qr', 'sm')} QR Code de check-in</h3><p>Exiba na entrada. O check-in só funciona a até 150 m do bar, então salve a localização estando no local.</p>
        <div id="qr-area" class="center"><button class="btn" data-action="show-qr">${icon('qr', 'sm')} Mostrar QR Code</button></div>
        <button class="btn ghost" data-action="venue-location">${icon('gps', 'sm')} Salvar localização do bar</button><p class="tiny" style="margin-top:8px">O QR é fixo: imprima uma vez e use sempre. Só troque se ele for copiado por alguém de fora.</p></div>
      <div class="card"><h3>${icon('users', 'sm')} Acesso do garçom</h3><p>Link privado para ver e atualizar os pedidos de bebida. Gerar outro invalida o anterior.</p>
        <button class="btn ghost" data-action="waiter-link">${icon('link', 'sm')} Gerar link privado</button><div id="waiter-link-area"></div>
        <button class="btn" data-view="waiter">${icon('glass', 'sm')} Abrir pedidos</button></div>
    </div>
    <div class="card" style="margin-top:14px"><div class="row between"><h3>Cardápio</h3><span class="tiny">${menu.products.length} itens</span></div>
      <form class="form" data-form="menu-product" id="product-form" style="margin-top:10px"><input type="hidden" name="productId">
        <div class="grid2"><div class="field"><label>Produto</label><input name="name" required maxlength="80"></div><div class="field"><label>Categoria</label><select name="categoryId">${menu.categories.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></div>
        <div class="field"><label>Preço (R$)</label><input name="price" type="number" min="0" step="0.01" required></div><div class="field"><label>Descrição</label><input name="description" maxlength="180"></div></div>
        <div class="chips"><label class="check"><input type="checkbox" name="sendable"> Pode ser enviado</label><label class="check"><input type="checkbox" name="soldOut"> Esgotado</label><label class="check"><input type="checkbox" name="active" checked> Ativo</label></div>
        <button class="btn">Salvar produto</button></form>
      <div class="list" style="margin-top:14px">${menu.products.map(x => `<div class="item"><div class="grow"><b>${esc(x.name)}</b><small>${esc(catName(x.categoryId))} · ${money(x.price)}${x.sendable ? ' · Enviável' : ''}${x.soldOut ? ' · Esgotado' : ''}${x.active === false || x.active === 'false' ? ' · Inativo' : ''}</small></div><button class="icon-btn" data-edit-product="${esc(x.id)}" aria-label="Editar">${icon('edit', 'sm')}</button><button class="icon-btn" data-delete-product="${esc(x.id)}" aria-label="Excluir">${icon('trash', 'sm')}</button></div>`).join('') || '<p class="tiny">Nenhum produto cadastrado.</p>'}</div>
      <form data-form="menu-category" class="row" style="margin-top:12px"><div class="input" style="flex:1">${icon('plus', 'sm')}<input name="name" placeholder="Nova categoria" required></div><button class="btn ghost sm">Adicionar</button></form></div>
    <div class="cols" style="margin-top:14px">
      <div class="card"><h3>Dados públicos</h3><form class="form" data-form="save-venue">${venueFields(v)}<button class="btn ghost">Salvar dados</button></form></div>
      <div class="card"><h3>Assinatura</h3><div class="chips" style="margin:6px 0 10px"><span class="chip">${esc(v.subscriptionStatus || 'não configurada')}</span></div><p>Valor mensal definido pela administração do LOCALMATCH’S.</p>
        <button class="btn" data-action="subscribe">Assinar / atualizar</button>${v.subscriptionId ? `<button class="btn danger" data-action="cancel-subscription">Cancelar assinatura</button>` : ''}</div>
    </div>
    <div class="card" style="margin-top:14px"><h3>Fotos do bar · ${(v.photos || []).length}/12</h3>
      <form class="form" data-form="venue-photo"><label class="file-drop" style="min-height:110px">${icon('image', 'lg')}<span>Adicionar foto</span><input type="file" name="photo" accept="image/*" required data-preview data-crop="venue"></label><button class="btn ghost">Enviar foto</button></form>
      <div class="photo-grid">${(v.photos || []).map((ph, i) => `<figure><img src="${esc(ph)}" alt=""><button class="icon-btn" data-remove-venue-photo="${i}" aria-label="Remover">${icon('trash', 'sm')}</button></figure>`).join('')}</div></div>`, { wide: true });
}
const ORDER_TOAST = { paid: 'Pagamento confirmado. Pode preparar.', unpaid: 'Pedido cancelado por falta de pagamento.', delivered: 'Entrega registrada.', not_found: 'Pedido marcado: pessoa não encontrada.' };
/* QR da entrada que muda a cada 5 minutos: foto do QR não serve para fazer check-in de longe. */
function qrDynHtml(q) {
  if (!q) return '';
  return `<div class="card qr-dyn" id="qr-dyn" style="margin-top:14px;text-align:left"><h3>${icon('qr', 'sm')} QR da entrada (antifraude)</h3>
    <p class="tiny" style="margin:4px 0 10px">Um QR que muda a cada ${q.minutes || 5} minutos, para mostrar numa tela na entrada. Foto do QR enviada para quem está fora do bar perde a validade.</p>
    <div class="btn-row"><button class="btn sm" data-action="qr-live">${icon('qr', 'sm')} Abrir tela do QR</button>
    ${q.dynamicOnly ? `<button class="btn ghost sm" data-action="qr-mode" data-on="0">Voltar a aceitar o QR impresso</button>` : `<button class="btn ghost sm" data-action="qr-mode" data-on="1">Exigir só o QR da tela</button>`}</div>
    <p class="tiny" style="margin-top:8px">${q.dynamicOnly ? '<b>Ativo:</b> só o QR da tela vale. O QR impresso não funciona.' : 'Hoje o QR impresso e o da tela valem.'}</p></div>`;
}
let qrTimer = null;
async function qrScreen() {
  const box = document.createElement('div'); box.className = 'qr-screen'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'QR Code da entrada');
  box.innerHTML = `<button class="icon-btn qr-close" aria-label="Fechar">${icon('x')}</button><div class="qr-in"><img class="qr-brand" src="img/logo-nome.webp" alt="LOCALMATCH’S"><h2 id="qr-venue">Carregando…</h2><div class="qr-frame"><img id="qr-live" alt="QR Code de check-in"></div><p class="qr-tip">Aponte a câmera do celular para fazer check-in</p><p class="tiny" id="qr-left"></p></div>`;
  document.body.appendChild(box);
  // Tela cheia e tela sempre acesa ajudam no tablet da entrada; se o aparelho não deixar, o QR aparece igual.
  try { const fs = document.documentElement.requestFullscreen && document.documentElement.requestFullscreen(); fs && fs.catch && fs.catch(() => {}); } catch (e) {}
  let wake = null; try { navigator.wakeLock && navigator.wakeLock.request('screen').then(w => { wake = w; }, () => {}); } catch (e) {}
  const close = () => { clearTimeout(qrTimer); qrTimer = null; box.remove(); try { wake && wake.release(); } catch (e) {} try { document.fullscreenElement && document.exitFullscreen(); } catch (e) {} };
  box.querySelector('.qr-close').addEventListener('click', close);
  const load = async () => {
    if (!document.body.contains(box)) return;
    try {
      const q = await rpc('venue.qrLive', waiterToken ? { waiterToken } : {});
      $('#qr-venue', box).textContent = q.venue;
      $('#qr-live', box).src = 'https://api.qrserver.com/v1/create-qr-code/?size=600x600&margin=0&data=' + encodeURIComponent(q.url);
      $('#qr-left', box).textContent = 'Este código muda sozinho a cada ' + (q.minutes || 5) + ' minutos.';
      qrTimer = setTimeout(load, Math.min(q.refreshInMs + 1500, 5 * 60000));
    } catch (e) { $('#qr-left', box).textContent = 'Sem conexão. Tentando de novo…'; qrTimer = setTimeout(load, 15000); }
  };
  load();
}
async function renderWaiter() {
  if (waiterTimer) clearInterval(waiterTimer);
  waiterTimer = null;
  const orderCard = (o, attr) => {
    const caixa = !o.payment || o.payment === 'caixa', due = caixa && !o.paid, photo = due ? o.fromPhoto : o.toPhoto;
    const pic = photo ? `<img src="${esc(photo)}" alt="" style="width:84px;height:84px;object-fit:cover;border-radius:16px;flex:none">` : `<span class="item-ic" style="width:84px;height:84px;border-radius:16px">${icon('user', 'lg')}</span>`;
    const pay = !caixa ? `<span class="chip green" style="margin-top:8px">${icon('check')} Pago pelo app</span>`
      : due ? `<span class="chip red" style="margin-top:8px">${icon('cash')} Cobrar ${money((o.chargeCents || 0) / 100)} de ${esc(o.fromName)} no caixa</span><p class="tiny" style="margin-top:6px">Na foto: ${esc(o.fromName)}, quem paga. Só prepare depois de receber.</p>`
      : `<span class="chip green" style="margin-top:8px">${icon('check')} Pago no caixa</span>`;
    const btns = due
      ? `<button class="btn sm" ${attr}="${esc(o.id)}" data-status="paid">${icon('check', 'sm')} Recebi o pagamento</button><button class="btn ghost sm" ${attr}="${esc(o.id)}" data-status="unpaid">Não pagou</button>`
      : `<button class="btn sm" ${attr}="${esc(o.id)}" data-status="delivered">${icon('check', 'sm')} Entregue</button><button class="btn ghost sm" ${attr}="${esc(o.id)}" data-status="not_found">Não achei</button>`;
    return `<div class="card"><div class="row">${pic}
      <div class="grow" style="flex:1;min-width:0"><span class="chip yellow">${due ? 'Aguardando pagamento' : 'Pendente'} · ${fmtTime(o.createdAt)}</span><h3 style="margin-top:8px">${esc(o.productName)}</h3><p>Para <b style="color:var(--text)">${esc(o.toName)}</b> · de ${esc(o.fromName)}</p>${pay}</div></div>
      <div class="btn-row">${btns}</div></div>`;
  };
  /* Duas listas com cores diferentes: amarela = a pessoa vem buscar no balcão (código, sem foto); vermelha = levar até quem recebe (com foto). */
  const lanes = (orders, attr, pickupOn) => {
    const pick = orders.filter(o => o.kind === 'pickup'), gifts = orders.filter(o => o.kind !== 'pickup');
    const pickRow = o => `<div class="pick-row"><b class="pick-code">${esc(o.code)}</b><span class="grow"><b>${esc(o.productName)}</b><small>A pessoa vem buscar · ${fmtTime(o.createdAt)}</small></span><button class="btn amber sm" ${attr}="${esc(o.id)}" data-status="delivered">Entregar</button></div>`;
    const pickLane = pickupOn || pick.length ? `<section class="lane amber"><div class="lane-head"><h3>🎟️ Retirada no balcão</h3><span class="lane-n">${pick.length}</span></div><p class="tiny">Já pago pelo app. Confira o código antes de entregar: cada código vale uma vez.</p>
      <div class="btn-row" style="margin:10px 0"><button class="btn amber sm" data-action="redeem-scan">${icon('qr', 'sm')} Ler QR do cliente</button><button class="btn ghost sm" data-action="redeem-type">Digitar código</button></div>
      <div class="list">${pick.map(pickRow).join('') || '<p class="tiny">Ninguém esperando no balcão.</p>'}</div></section>` : '';
    const giftLane = `<section class="lane red"><div class="lane-head"><h3>🍹 Levar até a pessoa</h3><span class="lane-n">${gifts.length}</span></div><div class="list">${gifts.map(o => orderCard(o, attr)).join('') || empty('glass', 'Nenhum pedido pendente', 'Os novos pedidos aparecem aqui.')}</div></section>`;
    return `<div class="lanes">${pickLane}${giftLane}</div>`;
  };
  if (waiterToken) {
    const [r, live] = await Promise.all([rpc('waiter.publicOrders', { waiterToken }), rpc('staff.panel', { waiterToken }).catch(() => null)]);
    paintedSeq = navSeq; app.innerHTML = `<div class="shell wide bare"><header class="topbar" style="grid-template-columns:1fr auto"><div class="mid" style="justify-content:flex-start;padding-left:8px"><img class="top-emblem" src="img/logo-emblema.webp" alt="">${WORDMARK('sm')}</div><button class="btn ghost sm" data-action="refresh-waiter">${icon('refresh', 'sm')} Atualizar</button></header>
      <main class="page">${pageHead('Equipe do bar', 'Pedidos · ' + esc(r.venue), 'Pedidos de ajuda, bebidas e enquete do DJ. Atualiza sozinho a cada 10 segundos.')}<button class="btn ghost sm" data-action="qr-live" style="margin-top:10px">${icon('qr', 'sm')} QR da entrada</button>${live ? staffHelpHtml(live.help, 'data-help-staff') : ''}${lanes(r.orders, 'data-waiter-order', r.modes && r.modes.pickup)}${live ? `<div style="margin-top:14px">${staffPollHtml(live.poll)}</div>` : ''}</main></div>`;
    startWaiterPolling();
    return;
  }
  const [orders, live, venue] = await Promise.all([rpc('waiter.orders'), rpc('staff.panel').catch(() => null), vrpc('venue.mine').catch(() => null)]);
  shell(pageHead('Fila de pedidos', 'Pedidos do <em>bar</em>', 'Atualiza sozinho a cada 10 segundos.') + (live ? staffHelpHtml(live.help, 'data-help-staff') : '') + lanes(orders, 'data-owner-order', venue && venue.drinkModes && venue.drinkModes.pickup), { wide: true });
  startWaiterPolling();
}
/* Botões do admin: liga/desliga cada modo de bebida do bar (depois de combinar com o bar). */
function venueModesBtns(v) {
  const m = v.modes || { delivery: true, pickup: false };
  const b = (which, on, label) => `<button class="btn ${on ? '' : 'ghost'} sm ${which === 'pickup' && on ? 'amber' : ''}" data-vmode="${esc(v.id)}" data-which="${which}" data-on="${on ? '0' : '1'}" data-name="${esc(v.name)}" title="${on ? 'Desligar' : 'Ligar'}">${on ? icon('check', 'sm') : ''} ${label}</button>`;
  return b('delivery', m.delivery, '🍹 Mesa') + b('pickup', m.pickup, '🎟️ Balcão');
}
/* Resgate no balcão: lê o QR (câmera) ou digita o código. */
function redeemTypeSheet(tip) {
  sheet(`<h2>🎟️ Código de retirada</h2><p class="lead">${tip ? 'Este aparelho não lê QR por aqui. Digite o código que aparece abaixo do QR, ou aponte a câmera do celular para o QR: o app abre e confere sozinho.' : 'Digite o código que aparece na tela do cliente, abaixo do QR.'}</p>
    <form class="form" data-form="redeem"><div class="field"><label>Código</label><input name="code" required maxlength="7" placeholder="A7K-29" autocomplete="off" autocapitalize="characters" spellcheck="false" style="font-size:26px;letter-spacing:4px;text-align:center;text-transform:uppercase"></div>
    <button class="btn amber">Conferir e entregar</button></form>`);
  setTimeout(() => { const i = $('#lm-sheet input[name=code]'); i && i.focus(); }, 80);
}
const codeFromQr = raw => { raw = String(raw || '').trim(); try { const c = new URL(raw).searchParams.get('resgate'); if (c) return c; } catch (e) {} return /^[A-Za-z0-9]{3}-?[0-9]{2}$/.test(raw) ? raw : ''; };
/* Leitor de QR da câmera. Usa o BarcodeDetector do navegador quando existe (Android/Chrome)
 * e, no iPhone, a biblioteca jsQR (js/jsQR.js, carregada só quando precisa). */
let jsQrLoad = null;
function loadJsQr() {
  if (window.jsQR) return Promise.resolve(window.jsQR);
  return jsQrLoad = jsQrLoad || new Promise((ok, fail) => { const sc = document.createElement('script'); sc.src = 'js/jsQR.js'; sc.onload = () => window.jsQR ? ok(window.jsQR) : fail(new Error('jsQR')); sc.onerror = () => { jsQrLoad = null; fail(new Error('jsQR')); }; document.head.appendChild(sc); });
}
/* Abre a câmera e chama onRaw(texto) a cada QR lido; se onRaw devolver true, fecha. Devolve false se não deu para abrir a câmera. */
async function openScanner({ title, hint = '', color = 'amber', extra = '', onExtra, onRaw }) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return false;
  let decode;
  try {
    if ('BarcodeDetector' in window && (await window.BarcodeDetector.getSupportedFormats()).includes('qr_code')) { const det = new window.BarcodeDetector({ formats: ['qr_code'] }); decode = async v => { const c = await det.detect(v); return c[0] ? c[0].rawValue : ''; }; }
  } catch (e) {}
  if (!decode) {
    let lib; try { lib = await loadJsQr(); } catch (e) { return false; }
    const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
    decode = async v => { const w = v.videoWidth, h = v.videoHeight; if (!w || !h) return ''; const k = Math.min(1, 640 / Math.max(w, h)); cv.width = Math.round(w * k); cv.height = Math.round(h * k); cx.drawImage(v, 0, 0, cv.width, cv.height); const r = lib(cx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: 'dontInvert' }); return r ? r.data : ''; };
  }
  let stream; try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }); } catch (e) { return false; }
  const box = document.createElement('div'); box.className = 'qr-screen scan'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', title);
  box.innerHTML = `<button class="icon-btn qr-close" aria-label="Fechar">${icon('x')}</button><div class="qr-in"><h2>${esc(title)}</h2>${hint ? `<p class="muted" style="margin:6px 0 0">${esc(hint)}</p>` : ''}<div class="scan-frame ${color}"><video playsinline muted autoplay></video></div>${extra ? `<button class="btn ghost sm" data-extra>${esc(extra)}</button>` : ''}</div>`;
  document.body.appendChild(box);
  const video = box.querySelector('video'); video.setAttribute('playsinline', ''); video.srcObject = stream;
  let done = false; const stop = () => { if (done) return; done = true; stream.getTracks().forEach(t => t.stop()); box.remove(); };
  box.querySelector('.qr-close').addEventListener('click', stop);
  const ex = box.querySelector('[data-extra]'); if (ex) ex.addEventListener('click', () => { stop(); onExtra && onExtra(); });
  const tick = async () => {
    if (done) return;
    try { const raw = await decode(video); if (raw && await onRaw(raw)) { try { navigator.vibrate && navigator.vibrate(60); } catch (e) {} return stop(); } } catch (e) {}
    setTimeout(tick, 200);
  };
  video.addEventListener('playing', tick, { once: true });
  try { await video.play(); } catch (e) {}
  return true;
}
async function scanRedeemQr() {
  const ok = await openScanner({ title: 'Aponte para o QR do cliente', extra: 'Digitar código', onExtra: () => redeemTypeSheet(), onRaw: raw => { const code = codeFromQr(raw); if (!code) return false; setTimeout(() => redeemCode(code)); return true; } });
  if (!ok) redeemTypeSheet(true);
}
/* Check-in: lê o QR LOCALMATCH’S da entrada do bar dentro do próprio app. */
const checkinFromQr = raw => { try { const u = new URL(String(raw || '').trim()), venueId = clean(u.searchParams.get('venue')), qrToken = clean(u.searchParams.get('qr')); return venueId && qrToken ? { venueId, qrToken } : null; } catch (e) { return null; } };
let badQrToast = 0;
async function scanCheckinQr() {
  closeSheet();
  const ok = await openScanner({ title: 'Escaneie o QR Code do bar', hint: 'Aponte para o QR Code LOCALMATCH’S da entrada.', color: 'red', onRaw: raw => {
    const q = checkinFromQr(raw);
    if (!q) { if (Date.now() - badQrToast > 3000) { badQrToast = Date.now(); toast('Esse não é um QR Code de check-in do LOCALMATCH’S.', true); } return false; }
    boot.venueId = q.venueId; boot.qrToken = q.qrToken; setTimeout(() => autoCheckin()); return true;
  } });
  if (!ok) toast('Não deu para abrir a câmera. Libere o acesso à câmera para o LOCALMATCH’S nas configurações do celular e tente de novo.', true);
}
async function redeemCode(code) {
  const refresh = () => view === 'waiter' ? renderWaiter().catch(() => {}) : null;
  try {
    const r = await rpc(waiterToken ? 'waiter.publicRedeem' : 'drink.redeem', waiterToken ? { waiterToken, code } : { code });
    await refresh();
    sheet(`<div class="redeem-ok"><div class="redeem-ic">${icon('check', 'lg')}</div><h2>Pode entregar</h2><p class="redeem-what">${esc(r.productName)}</p><p class="lead">Código ${esc(r.code)}${r.name ? ' · ' + esc(r.name) : ''}. Já está pago pelo app e agora não vale mais.</p><button class="btn" data-action="close-sheet">OK</button></div>`);
  } catch (e) {
    await refresh();
    sheet(`<div class="redeem-bad"><div class="redeem-ic">${icon('x', 'lg')}</div><h2>Não entregue</h2><p class="lead">${esc(e.message)}</p><div class="btn-row"><button class="btn ghost" data-action="redeem-type">Digitar outro código</button><button class="btn ghost" data-action="close-sheet">Fechar</button></div></div>`);
  }
}
/* "Meus pedidos": o vale amarelo de retirada (QR + código) e o acompanhamento vermelho da bebida mandada. */
async function renderOrders() {
  const [pk, all] = await Promise.all([rpc('drink.pickups'), rpc('drink.mine')]);
  const day = Date.now() - 12 * 3600000;
  const open = pk.filter(o => o.status === 'pending' || o.status === 'awaiting_payment'), used = pk.filter(o => o.status === 'delivered');
  const gifts = all.filter(o => o.kind !== 'pickup' && new Date(o.createdAt).getTime() > day && o.status !== 'cancelled' && o.status !== 'awaiting_payment');
  const qr = u => 'https://api.qrserver.com/v1/create-qr-code/?size=480x480&margin=0&data=' + encodeURIComponent(u);
  const ticket = o => !o.paid ? `<div class="ticket wait"><span class="eyebrow">🎟️ Retirada no balcão</span><h2>${esc(o.productName)}</h2><p class="muted">${esc(o.venue)}</p><p class="tiny" style="margin-top:8px">Aguardando o pagamento ser aprovado. O código aparece aqui assim que o Mercado Pago confirmar.</p><button class="btn ghost sm" data-view="pedidos" style="margin-top:10px">${icon('refresh', 'sm')} Atualizar</button></div>`
    : `<div class="ticket"><span class="eyebrow">🎟️ Retirada no balcão</span><h2>${esc(o.productName)}</h2><p class="muted">${esc(o.venue)}</p>
      <div class="ticket-qr"><img src="${esc(qr(o.redeemUrl))}" alt="QR de retirada"></div><div class="ticket-code">${esc(o.code)}</div>
      <ul class="ticket-facts"><li>${icon('check', 'xs')} Já está pago: não pague de novo no caixa</li><li>⏱ Vale até o fim da noite</li><li>👤 Mostre só no balcão: o código vale uma vez</li></ul></div>`;
  const steps = o => {
    const paid = o.paid || o.method !== 'caixa', done = o.status === 'delivered';
    const st = (on, txt) => `<li class="${on ? 'on' : ''}">${on ? icon('check', 'xs') : '<i></i>'} ${txt}</li>`;
    if (o.status === 'not_found') return `<span class="chip">O garçom não encontrou ${esc(o.toName)}</span>`;
    if (o.status === 'unpaid') return `<span class="chip">Cancelado: não foi pago no caixa</span>`;
    return `<ul class="gift-steps">${st(paid, o.method === 'caixa' ? (paid ? 'Pago no caixa' : 'Pague no caixa para o bar preparar') : 'Pagamento confirmado')}${st(paid, 'Garçom preparando e levando')}${st(done, 'Entregue para ' + esc(o.toName))}</ul>`;
  };
  const giftCard = o => `<div class="gift-track"><span class="eyebrow">🍹 Entrega na mesa</span><div class="dgift-to">${o.toPhoto ? `<img src="${esc(o.toPhoto)}" alt="">` : `<span class="item-ic">${icon('user')}</span>`}<span><b>${esc(o.productName)} para ${esc(o.toName)}</b><small>${esc(o.venue)} · ${fmtTime(o.createdAt)}</small></span></div>${steps(o)}${o.status === 'pending' ? `<p class="tiny" style="margin-top:8px">🪑 Pode ficar onde está. O aviso de entrega chega aqui.</p>` : ''}</div>`;
  shell(pageHead('Bebidas', 'Meus <em>pedidos</em>', 'Retiradas no balcão e bebidas que você mandou hoje.') +
    `<div class="orders">${open.map(ticket).join('')}${gifts.map(giftCard).join('')}
      ${!open.length && !gifts.length ? empty('glass', 'Nenhum pedido hoje', 'Quando você pedir uma bebida, ela aparece aqui.') : ''}
      ${used.length ? `<div class="card"><h3>Já retiradas</h3><div class="list" style="margin-top:8px">${used.map(o => `<div class="item"><span class="item-ic">${icon('check')}</span><span class="grow"><b>${esc(o.productName)}</b><small>${esc(o.venue)} · retirada às ${fmtTime(o.redeemedAt)}</small></span></div>`).join('')}</div></div>` : ''}</div>`);
}
const SUP_ST = { open: ['aberto', 'yellow'], answered: ['respondido', 'green'], closed: ['encerrado', ''] };
function adminTicketHtml(t) {
  const st = SUP_ST[t.status] || [t.status, ''], R = c => money((c || 0) / 100), r = t.ref;
  const ref = !r ? '' : r.kind === 'order' ? `<div class="tiny" style="margin-top:6px">${icon('glass', 'xs')} Pedido: ${esc(r.product)} · ${esc(r.venue)} · ${R(r.totalCents)} · ${{ pix: 'Pix', card: 'Cartão', caixa: 'Caixa' }[r.method] || esc(r.method)}${r.paid ? ' · pago' : ''} · ${{ pending: 'a entregar', delivered: 'entregue', not_found: 'não encontrado', unpaid: 'não pago (cancelado)' }[r.status] || esc(r.status)} · ${fmtDate(r.createdAt)}</div>`
    : r.kind === 'venue' ? `<div class="tiny" style="margin-top:6px">${icon('store', 'xs')} Bar: ${esc(r.name)} (${esc(r.city || '')}) · ${r.status === 'hidden' ? 'oculto' : esc(r.status)}</div>`
    : `<div class="tiny" style="margin-top:6px">${icon('user', 'xs')} Pessoa: ${esc(r.name)} · ${esc(r.status)} · ${r.warnings} aviso(s)</div>`;
  const acts = t.status === 'closed' ? '' : `<div class="btn-row" style="margin-top:10px"><button class="btn sm" data-sup-reply="${esc(t.id)}">${icon('chat', 'sm')} Responder</button>${r && r.kind === 'venue' && r.status === 'approved' ? `<button class="btn danger sm" data-admin-venue="${esc(r.id)}" data-status="hidden" data-name="${esc(r.name)}">${icon('eye', 'sm')} Ocultar bar</button>` : ''}${r && r.kind === 'user' && r.status === 'active' ? `<button class="btn danger sm" data-admin-user="${esc(r.id)}" data-status="suspended">Suspender conta</button>` : ''}<button class="btn ghost sm" data-sup-close-ticket="${esc(t.id)}">Encerrar</button></div>`;
  return `<div class="item" style="display:block"><div class="row between" style="gap:8px;flex-wrap:wrap"><span class="chips"><span class="chip ${t.priority === 'high' ? 'red' : ''}">${esc(t.categoryLabel)}</span><span class="chip ${st[1]}">${st[0]}</span></span><span class="tiny">#${esc(String(t.id).slice(0, 6).toUpperCase())} · ${fmtDate(t.createdAt)}</span></div>
    <b style="display:block;margin-top:8px">${esc(t.summary)}</b><small class="tiny" style="display:block">${esc(t.user.name)}${t.user.email ? ' · ' + esc(t.user.email) : ''}${t.user.role === 'owner' ? ' · dono de bar' : ''}</small>
    ${t.details ? `<p style="white-space:pre-wrap;margin-top:6px;font-size:14px">${esc(t.details)}</p>` : ''}${ref}
    ${t.reply ? `<div class="sup-reply-box"><b>Nossa resposta</b> · ${fmtDate(t.repliedAt)}<br>${esc(t.reply)}</div>` : ''}${acts}</div>`;
}
function adminSupportCard(tickets) {
  const open = tickets.filter(t => t.status !== 'closed'), closed = tickets.filter(t => t.status === 'closed');
  return `<div class="card" style="margin-top:14px"><h3>${icon('chat', 'sm')} Suporte</h3><p class="tiny" style="margin:4px 0 10px">O assistente automático responde as dúvidas comuns. Aqui só chegam financeiro, denúncias, contestação de aviso e parceria. Prazo de resposta: até 24 horas.</p>
    <div class="list">${open.map(adminTicketHtml).join('') || '<p class="tiny">Nenhum chamado aberto.</p>'}</div>
    ${closed.length ? `<details style="margin-top:10px"><summary class="tiny" style="cursor:pointer">Encerrados (${closed.length})</summary><div class="list" style="margin-top:8px">${closed.slice(0, 50).map(adminTicketHtml).join('')}</div></details>` : ''}</div>`;
}
const SUP_TEMPLATES = {
  finance: ['Analisamos seu pedido e o estorno foi aprovado. O valor volta em até 48 horas.', 'Conferimos com o bar e a bebida consta como entregue. Se precisar, responda aqui com mais detalhes.'],
  person_report: ['Recebemos sua denúncia e já tomamos as medidas necessárias. Obrigado por avisar.'],
  venue_report: ['Recebemos sua denúncia e já estamos conversando com o bar. Obrigado por avisar.'],
  appeal: ['Revisamos o caso e o aviso foi mantido.', 'Revisamos o caso e o aviso foi retirado. Desculpe o transtorno.'],
  partner: ['Obrigado pelo contato! Vamos te chamar no WhatsApp para combinar.']
};
function openSupportReply(id) {
  const t = adminTickets.find(x => x.id === id); if (!t) return;
  sheet(`<h2>Responder chamado</h2><p class="lead">${esc(t.summary)} · ${esc(t.user.name)}</p>
    <div class="chips" style="margin-bottom:10px;flex-wrap:wrap">${(SUP_TEMPLATES[t.category] || []).map(x => `<button type="button" class="chip" data-sup-template="${esc(x)}" style="white-space:normal;text-align:left">${esc(x)}</button>`).join('')}</div>
    <form class="form" data-form="sup-reply"><input type="hidden" name="ticketId" value="${esc(t.id)}"><div class="field"><label>Resposta (a pessoa recebe em Avisos)</label><textarea name="reply" maxlength="1500" required>${esc(t.reply || '')}</textarea></div>
    <label class="check"><input type="checkbox" name="close" checked> Encerrar o chamado depois de responder</label><button class="btn">Enviar resposta</button></form>`);
}
async function openReportReview(id) {
  const c = await rpc('admin.reportContext', { reportId: id });
  const t = c.target, who = m => m.from === 'target' ? esc(firstName(t.name)) : m.from === 'reporter' ? esc(firstName(c.reporter.name)) : '?';
  sheet(`<h2>Analisar denúncia</h2><p class="lead">${esc(c.report.reason)}${c.venue ? ' · ' + esc(c.venue) : ''} · ${fmtDate(c.report.createdAt)}</p>
    <div class="card" style="margin-bottom:10px"><div class="tiny">Denunciado</div><b>${esc(t.name)}</b> <span class="tiny">${esc(t.email)}</span>
      <div class="chips" style="margin-top:8px;flex-wrap:wrap"><span class="chip ${t.status === 'active' ? 'green' : 'red'}">${esc(t.status === 'active' ? 'ativa' : t.status)}</span><span class="chip ${t.warnings ? 'red' : ''}">${t.warnings} aviso(s)</span><span class="chip">${t.reportsTotal} denúncia(s) · ${t.reportsConfirmed} confirmada(s)</span></div>
      <div class="tiny" style="margin-top:10px">Quem denunciou: ${esc(c.reporter.name)}${c.blocked ? ' · já bloqueou a pessoa' : ''}</div>
      <p style="white-space:pre-wrap;margin-top:6px;font-size:14px">${esc(c.report.details || 'Sem detalhes.')}</p></div>
    <h3 style="margin:6px 0">Conversa entre os dois</h3>
    <div class="mod-chat">${c.messages.map(m => `<div class="mod-msg ${m.from}"><b>${who(m)}</b> <time>${fmtTime(m.createdAt)}</time><br>${esc(m.text)}</div>`).join('') || `<p class="tiny">${c.hadMatch ? 'Deram match, mas não trocaram mensagens.' : 'Os dois não deram match: não há conversa no app.'}</p>`}</div>
    <div class="field" style="margin-top:12px"><label>Mensagem da equipe para a pessoa (opcional)</label><textarea id="mod-note" maxlength="500" placeholder="Ex.: insistir depois de um não é assédio."></textarea></div>
    <div class="stack"><button class="btn" data-report-act="warn" data-id="${esc(id)}">${icon('flag', 'sm')} Confirmar e avisar a pessoa</button><button class="btn danger" data-report-act="suspend" data-id="${esc(id)}">${icon('ban', 'sm')} Confirmar e suspender a conta</button><button class="btn ghost" data-report-act="dismiss" data-id="${esc(id)}">Descartar (sem violação)</button></div>
    <p class="tiny" style="margin-top:10px">Quem denunciou recebe o resultado em Avisos. A pessoa denunciada recebe o aviso ou a suspensão com o motivo.</p>`);
}
async function renderAdmin() {
  if (me.role !== 'admin') { toast('Acesso administrativo restrito.', true); view = 'home'; return renderHome(); }
  const [ov, venues, reports, users, fin, tickets] = await Promise.all([vrpc('admin.overview'), vrpc('admin.venues'), vrpc('admin.reports'), vrpc('admin.users'), vrpc('admin.finance'), vrpc('admin.support').catch(() => [])]);
  adminFin = fin; adminTickets = tickets;
  const R = c => money((c || 0) / 100), PAY = { pix: 'Pix', card: 'Cartão', caixa: 'Caixa' }, ST = { pending: 'a entregar', delivered: 'entregue', not_found: 'não achou', unpaid: 'não pago' };
  const st = s => s === 'approved' ? '<span class="chip green">aprovado</span>' : s === 'pending' ? '<span class="chip yellow">em análise</span>' : s === 'rejected' ? '<span class="chip red">rejeitado</span>' : s === 'hidden' ? '<span class="chip red">oculto</span>' : `<span class="chip">${esc(s)}</span>`;
  shell(pageHead('Controle da plataforma', 'Administração') +
    `<div class="stats"><div class="stat"><b>${ov.users}</b><span>Contas</span></div><div class="stat"><b>${ov.activeUsers}</b><span>Ativas</span></div><div class="stat hot"><b>${ov.pendingVenues}</b><span>Bares em análise</span></div><div class="stat hot"><b>${ov.reports}</b><span>Denúncias abertas</span></div><div class="stat hot"><b>${ov.support || 0}</b><span>Chamados abertos</span></div></div>
    ${adminSupportCard(tickets)}
    <div class="card"><div class="row between"><h3>${icon('chart', 'sm')} Financeiro · taxa ${esc(fin.feeLabel || '')}</h3><button class="btn ghost sm" data-action="finance-csv">${icon('download', 'sm')} Baixar planilha</button></div>
      <p class="tiny" style="margin:4px 0 12px">Só a administração vê esta parte. O cliente vê o preço final e o bar vê o preço dele. ${fin.onlinePay ? 'Pix e cartão ativos.' : 'Pix e cartão desligados: falta configurar o Mercado Pago.'}</p>
      <div class="stats"><div class="stat"><b>${fin.totals.delivered}</b><span>Bebidas entregues</span></div><div class="stat"><b>${R(fin.totals.salesCents)}</b><span>Vendido pelo app</span></div><div class="stat hot"><b>${R(fin.totals.feeCents)}</b><span>Nossa parte</span></div><div class="stat"><b>${R(fin.totals.refundCents)}</b><span>A devolver a clientes</span></div></div>
      <div class="table-wrap" style="margin-top:12px"><table class="table"><thead><tr><th>Bar</th><th>Entregues</th><th>Nossa parte</th><th>Pago no app: repassar ao bar</th><th>No caixa: o bar nos deve</th><th>Saldo</th></tr></thead><tbody>${fin.venues.map(v => `<tr><td>${esc(v.name)}</td><td>${v.delivered}</td><td>${R(v.feeCents)}</td><td>${R(v.appBarCents)}</td><td>${R(v.counterFeeCents)}</td><td><b style="color:${v.balanceCents >= 0 ? 'var(--green)' : 'var(--red)'}">${v.balanceCents >= 0 ? 'Bar nos paga ' : 'Pagamos ao bar '}${R(Math.abs(v.balanceCents))}</b></td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nenhuma bebida entregue ainda.</td></tr>'}</tbody></table></div>
      <details style="margin-top:12px"><summary class="tiny" style="cursor:pointer">Últimos pedidos (${fin.orders.length})</summary><div class="table-wrap" style="margin-top:8px"><table class="table"><thead><tr><th>Data</th><th>Bar</th><th>Bebida</th><th>Preço do bar</th><th>Nossa parte</th><th>Cliente pagou</th><th>Pagamento</th><th>Status</th></tr></thead><tbody>${fin.orders.slice(0, 100).map(o => `<tr><td>${fmtDate(o.createdAt)}</td><td>${esc(o.venue)}</td><td>${esc(o.product)}</td><td>${R(o.barCents)}</td><td>${R(o.feeCents)}</td><td>${R(o.totalCents)}</td><td>${PAY[o.method] || esc(o.method)}${o.method !== 'caixa' ? (o.paid ? ' · pago' : ' · pendente') : ''}</td><td>${ST[o.status] || esc(o.status)}</td></tr>`).join('')}</tbody></table></div></details></div>
    <div class="card"><h3>Estabelecimentos</h3><div class="table-wrap"><table class="table"><thead><tr><th>Bar</th><th>Local</th><th>Status</th><th>Bebidas pelo app</th><th></th></tr></thead><tbody>${venues.map(v => `<tr><td>${esc(v.name)}${v.flagged ? ` <span class="chip red" title="Nome ou descrição com palavrão">Nome impróprio</span>` : ''}</td><td>${esc(v.city)} - ${esc(v.state)}</td><td>${st(v.status)}</td><td style="white-space:nowrap">${venueModesBtns(v)}</td><td style="white-space:nowrap">${v.status === 'pending' ? `<button class="btn sm" data-admin-venue="${esc(v.id)}" data-status="approved">Aprovar</button><button class="btn danger sm" data-admin-venue="${esc(v.id)}" data-status="rejected">Rejeitar</button>` : v.status === 'approved' ? `<button class="btn danger sm" data-admin-venue="${esc(v.id)}" data-status="hidden" data-name="${esc(v.name)}">${icon('eye', 'sm')} Ocultar</button>` : v.status === 'hidden' ? `<button class="btn sm" data-admin-venue="${esc(v.id)}" data-status="approved">${icon('refresh', 'sm')} Restaurar</button>` : v.status === 'rejected' ? `<button class="btn ghost sm" data-admin-venue="${esc(v.id)}" data-status="approved">Aprovar</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhum cadastro.</td></tr>'}</tbody></table></div></div>
    <div class="card"><h3>Denúncias</h3><div class="list" style="margin-top:8px">${reports.map(r => `<div class="item" style="flex-wrap:wrap"><span class="item-ic">${icon('flag')}</span><span class="grow"><b>${esc(r.reason)} · ${esc(r.targetName || 'conta')}</b><small style="white-space:normal">Denunciado por ${esc(firstName(r.reporterName) || 'alguém')} · ${esc(r.details || 'Sem detalhes')} · ${fmtDate(r.createdAt)}</small></span>${r.status === 'open' ? `<button class="btn sm" data-report-open="${esc(r.id)}">${icon('eye', 'sm')} Analisar</button>` : `<span class="chip ${r.status === 'resolved' ? 'red' : ''}">${{ warn: 'avisado', suspend: 'suspenso', dismiss: 'descartada' }[r.action] || esc(r.status)}</span>`}</div>`).join('') || '<p class="tiny">Nenhuma denúncia.</p>'}</div></div>
    <div class="card"><h3>Contas</h3><div class="table-wrap"><table class="table"><thead><tr><th>Nome</th><th>E-mail</th><th>Perfil</th><th>Status</th><th></th></tr></thead><tbody>${users.map(u => `<tr><td>${esc(u.name)}${u.flagged ? ` <span class="chip red" title="Nome ou bio com palavrão ou duplo sentido">Nome impróprio</span>` : ''}</td><td class="break">${esc(u.email)}</td><td>${esc(u.role)}</td><td>${esc(u.status)}</td><td>${u.role !== 'admin' && u.status !== 'deleted' ? `<button class="btn ${u.status === 'active' ? 'danger' : 'ghost'} sm" data-admin-user="${esc(u.id)}" data-status="${u.status === 'active' ? 'suspended' : 'active'}">${u.status === 'active' ? 'Suspender' : 'Reativar'}</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>`, { wide: true });
}

/* =========================================================================
 * Timers
 * ========================================================================= */
function stopChat() { if (chatTimer) clearInterval(chatTimer); chatTimer = null; if (chatTick) clearInterval(chatTick); chatTick = null; }
function clearViewTimers() { stopChat(); if (waiterTimer) clearInterval(waiterTimer); waiterTimer = null; if (venueStatusTimer) clearInterval(venueStatusTimer); venueStatusTimer = null; if (slideTimer) clearInterval(slideTimer); slideTimer = null; }
function clearTimers() { clearViewTimers(); if (notificationTimer) clearInterval(notificationTimer); notificationTimer = null; }
function startVenueStatusPolling() {
  if (venueStatusTimer) clearInterval(venueStatusTimer);
  venueStatusTimer = setInterval(async () => {
    if (view !== 'bar') { clearInterval(venueStatusTimer); venueStatusTimer = null; return; }
    try { const v = await rpc('venue.mine'); if (v && v.status === 'approved') { const d = await rpc('auth.me'); me = d.user; clearInterval(venueStatusTimer); venueStatusTimer = null; toast('Seu bar foi aprovado! Painel liberado.'); renderBar(); } } catch (e) {}
  }, 15000);
}
function startWaiterPolling() {
  if (waiterTimer) clearInterval(waiterTimer);
  const typing = () => [...document.querySelectorAll('form[data-form="poll-create"] input')].some(i => i === document.activeElement || (i.name !== 'question' && i.value));
  waiterTimer = setInterval(() => { if (view === 'waiter' && !document.hidden && !$('#lm-sheet') && !typing()) renderWaiter().catch(() => {}); else if (view !== 'waiter') { clearInterval(waiterTimer); waiterTimer = null; } }, 10000);
}
function startNotificationPolling() {
  if (notificationTimer) clearInterval(notificationTimer);
  const poll = async () => {
    if (!token || notificationPollLock || document.hidden) return;
    notificationPollLock = true;
    try {
      const ns = takePre('notifications') || await rpc('notification.list');
      const un = ns.filter(n => !n.read);
      const had = unread; unread = un.length;
      if (!!had !== !!unread) document.querySelectorAll('[data-view="notifications"]').forEach(b => { const dot = b.querySelector('.dot-badge'); if (unread && !dot) b.insertAdjacentHTML('beforeend', '<span class="dot-badge"></span>'); if (!unread && dot) dot.remove(); });
      const latest = un[0];
      const popped = me && uiRole() !== 'owner' && uiRole() !== 'admin' && maybeDrinkPopup(un);
      if (latest && lastNoticeId !== null && latest.id !== lastNoticeId && !popped) {
        if (navigator.vibrate) navigator.vibrate([100, 60, 100]);
        toast(latest.title + (latest.body ? ' — ' + latest.body : ''));
        if (/^(dj_poll|venue_notice|help_status)/.test(latest.type)) refreshNightExtras();
        if (latest.type === 'help' && (view === 'bar' || view === 'waiter') && !$('#lm-sheet')) renderView(view).catch(() => {});
        try { const ctx = new (window.AudioContext || window.webkitAudioContext)(), o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 740; g.gain.value = .045; o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + .12); } catch (e) {}
      }
      lastNoticeId = latest ? latest.id : '';
    } catch (e) { if (isAuthError(e)) forceLogout('Sua sessão expirou. Entre novamente.'); }
    finally { notificationPollLock = false; }
  };
  poll();
  notificationTimer = setInterval(poll, 18000);
}

/* =========================================================================
 * Check-in, imagens, sessão
 * ========================================================================= */
function geolocate() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Este navegador não oferece geolocalização.'));
    navigator.geolocation.getCurrentPosition(
      pos => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      e => reject(new Error(e.code === 1 ? 'Permita o acesso à localização para fazer check-in.' : 'Não foi possível obter sua localização. Tente em um local aberto.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  });
}
async function autoCheckin() {
  if (!boot.venueId || !boot.qrToken) return;
  const pending = { venueId: boot.venueId, qrToken: boot.qrToken };
  boot.venueId = boot.qrToken = '';
  sessionStorage.removeItem('lm_pending_qr');
  try {
    toast('Confirmando sua localização...');
    const geo = await geolocate();
    const r = await rpc('checkin.enter', Object.assign({}, pending, geo));
    toast(r.already ? 'Você já está com check-in neste bar.' : 'Check-in confirmado. Bem-vindo à festa!');
    await renderView('home');
  } catch (e) { toast(e.message, true); }
}
function uploadData(file, max = 1000) {
  if (!file) return Promise.resolve('');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Imagem inválida.'));
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', .82));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
/* Ajuste da foto antes de enviar: arrastar para enquadrar e zoom. Devolve a foto já recortada (JPEG) ou null se cancelar. */
const CROP = { profile: { aspect: 3 / 4, max: 900, round: true }, night: { aspect: 3 / 4, max: 1000, round: false }, venue: { aspect: 3 / 2, max: 1200, round: false } };
function cropImage(file, opt) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Imagem inválida.'));
      img.onload = () => openCropper(img, opt, resolve);
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
function openCropper(img, opt, done) {
  document.getElementById('lm-crop')?.remove();
  const box = document.createElement('div');
  box.className = 'crop-screen'; box.id = 'lm-crop';
  box.innerHTML = `<div class="crop-in"><h2>Ajustar foto</h2><p class="tiny">Arraste para enquadrar. Use o controle para aproximar.</p>
    <div class="crop-frame" style="aspect-ratio:${opt.aspect}"><img alt="" draggable="false">${opt.round ? '<span class="crop-ring"></span>' : ''}</div>
    <label class="crop-zoom">${icon('image', 'sm')}<input type="range" min="1" max="4" step="0.01" value="1" aria-label="Zoom"></label>
    <div class="row"><button class="btn ghost" data-crop="cancel">Cancelar</button><button class="btn" data-crop="ok">Usar foto</button></div></div>`;
  document.body.appendChild(box);
  const frame = box.querySelector('.crop-frame'), pic = frame.querySelector('img'), range = box.querySelector('input');
  pic.src = img.src;
  let zoom = 1, cx = .5, cy = .5; // centro visível, em fração da imagem
  const dims = () => {
    const fw = frame.clientWidth, fh = frame.clientHeight;
    const base = Math.max(fw / img.width, fh / img.height), sc = base * zoom;
    return { fw, fh, sc, w: img.width * sc, h: img.height * sc };
  };
  const clamp = () => {
    const d = dims();
    const hx = d.fw / d.w / 2, hy = d.fh / d.h / 2;
    cx = Math.min(1 - hx, Math.max(hx, cx)); cy = Math.min(1 - hy, Math.max(hy, cy));
    return d;
  };
  const paint = () => {
    const d = clamp();
    pic.style.width = d.w + 'px'; pic.style.height = d.h + 'px';
    pic.style.transform = `translate(${d.fw / 2 - cx * d.w}px,${d.fh / 2 - cy * d.h}px)`;
  };
  const pts = new Map(); let pinch = 0;
  frame.addEventListener('pointerdown', e => { frame.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); });
  frame.addEventListener('pointermove', e => {
    const prev = pts.get(e.pointerId); if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    if (pts.size === 2) {
      const other = [...pts.entries()].find(([k]) => k !== e.pointerId)[1];
      const dist = Math.hypot(cur.x - other.x, cur.y - other.y), was = Math.hypot(prev.x - other.x, prev.y - other.y);
      if (was) { zoom = Math.min(4, Math.max(1, zoom * dist / was)); range.value = zoom; }
    } else {
      const d = dims(); cx -= (cur.x - prev.x) / d.w; cy -= (cur.y - prev.y) / d.h;
    }
    pts.set(e.pointerId, cur); paint();
  });
  const up = e => pts.delete(e.pointerId);
  frame.addEventListener('pointerup', up); frame.addEventListener('pointercancel', up);
  frame.addEventListener('wheel', e => { e.preventDefault(); zoom = Math.min(4, Math.max(1, zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08))); range.value = zoom; paint(); }, { passive: false });
  range.addEventListener('input', () => { zoom = +range.value; paint(); });
  const onResize = () => paint(); window.addEventListener('resize', onResize);
  const close = val => { window.removeEventListener('resize', onResize); box.remove(); done(val); };
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-crop]'); if (!b) return;
    if (b.dataset.crop === 'cancel') return close(null);
    const d = dims();
    const sw = d.fw / d.sc, sh = d.fh / d.sc, sx = cx * img.width - sw / 2, sy = cy * img.height - sh / 2;
    const k = Math.min(1, opt.max / Math.max(sw, sh)), outW = Math.round(sw * k), outH = Math.round(sh * k);
    const c = document.createElement('canvas'); c.width = outW; c.height = outH;
    c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
    close(c.toDataURL('image/jpeg', .84));
  });
  requestAnimationFrame(paint);
}
const formObj = form => Object.fromEntries(new FormData(form).entries());
/** Cadastro novo (ou login de quem ainda não confirmou o e-mail): vai para a tela do código. */
function afterAuth(data) {
  if (data && data.verify) { verifyEmail = data.email || ''; authMode = 'verify'; authRender(); toast('Enviamos um código para o seu e-mail.'); return; }
  return loginComplete(data);
}
async function loginComplete(data) {
  token = data.token; localStorage.setItem('lm_token', token);
  unread = 0; lastNoticeId = null;
  me = data.user; authMode = 'login';
  try { pre = await rpc('app.home'); me = pre.user; } catch (e) { pre = null; }
  startNotificationPolling();
  if (await maybeAskLocation()) return locationAskRender(enterApp);
  return enterApp();
}
async function enterApp() {
  if (payReturn) setTimeout(() => toast(payReturn.status === 'approved' ? 'Pagamento aprovado! O bar já recebeu o pedido.' : payReturn.status === 'rejected' || payReturn.status === 'null' ? 'O pagamento não foi concluído. A bebida não foi enviada.' : 'Pagamento em análise. Assim que for aprovado, o bar recebe o pedido.', payReturn.status === 'rejected' || payReturn.status === 'null'), 600);
  if (await joinPendingGroup()) return;
  if (plusReturn) setTimeout(() => toast('Assinatura enviada! O Plus entra assim que o Mercado Pago aprovar a primeira cobrança.'), 600);
  if (payReturn && uiRole() === 'client') { await renderView('pedidos'); warmTabs(); return; }
  if (boot.resgate) { if (uiRole() === 'owner' || uiRole() === 'admin') { await renderView('waiter'); return redeemCode(boot.resgate); } setTimeout(() => toast('Este QR é para o bar ler na hora de entregar a bebida.'), 600); }
  await renderView(uiRole() === 'owner' ? 'bar' : uiRole() === 'admin' ? 'admin' : 'home');
  if (boot.venueId && boot.qrToken) await autoCheckin();
  warmTabs();
}
/* Depois que a primeira tela aparece, já busca as outras abas para o clique abrir na hora. */
function warmTabs() {
  setTimeout(() => {
    if (!me) return;
    const r = uiRole();
    const list = r === 'owner' ? ['waiter.orders', 'notification.list', 'auth.me', 'venue.mine']
      : r === 'admin' ? ['venue.mine', 'notification.list', 'auth.me', 'admin.overview', 'admin.support', 'admin.venues', 'admin.reports', 'admin.users', 'admin.finance', 'checkin.mine', 'venue.list']
      : ['venue.list', 'social.matches', 'auth.me', 'notification.list'].concat(checkin ? ['drink.sendable'] : []);
    list.forEach(a => warm(a));
  }, 700);
}
function forceLogout(msg) {
  token = ''; me = null; pre = null; localStorage.removeItem('lm_mode'); unread = 0; lastNoticeId = null; checkin = null; discovery = []; swiped.clear(); viewCache.clear(); supReset(); activeMatch = null; localStorage.removeItem('lm_token'); clearTimers(); authMode = 'login'; authRender(); if (msg) toast(msg, true);
}
function fatal(msg) {
  paintedSeq = navSeq; app.innerHTML = `<div class="scene"><div class="lights" style="opacity:.5"></div><div class="onb" style="justify-content:center;text-align:center">${LOGO}<h1 class="title" style="margin:18px 0 8px">Ops, algo deu errado</h1><p class="lead">${esc(msg)}</p><div class="stack" style="margin-top:24px"><button class="btn" data-action="reload">Tentar novamente</button></div></div></div>`;
}
function comingSoon() {
  console.warn('LOCALMATCH’S: API_URL vazia. Edite config.js e coloque a URL /exec da implantação do Apps Script.');
  app.innerHTML = `<div class="scene"><div class="lights"></div><div class="onb" style="justify-content:center;text-align:center"><div class="brand-stack">${LOGO}${WORDMARK()}</div><h1 class="title" style="margin:26px 0 8px">Chegando <em>em breve</em></h1><p class="lead">O LOCALMATCH’S está quase pronto para abrir. Logo você vai poder fazer check-in no seu bar favorito e dar match com quem está lá.</p></div></div>`;
}
async function init() {
  if (!HAS_GAS && !CFG.API_URL) return comingSoon();
  if (waiterToken) { view = 'waiter'; try { await renderWaiter(); if (boot.resgate) redeemCode(boot.resgate); return; } catch (e) { return fatal(e.message); } }
  splash();
  const minSplash = new Promise(r => setTimeout(r, 900));
  if (token) {
    try { const d = await rpc('app.home'); me = d.user; pre = d; await minSplash; }
    catch (e) {
      await minSplash;
      if (isAuthError(e)) { token = ''; localStorage.removeItem('lm_token'); authMode = 'login'; return localStorage.getItem('lm_onboarded') ? authRender() : onboardingRender(); }
      return fatal(e.message);
    }
    try { startNotificationPolling(); await enterApp(); } catch (e) { fatal(e.message); }
    return;
  }
  await minSplash;
  if (boot.venueId && boot.qrToken) { authMode = 'login'; return authRender(); }
  localStorage.getItem('lm_onboarded') ? authRender() : onboardingRender();
}

/* =========================================================================
 * Eventos
 * ========================================================================= */
async function withBusy(btn, fn) {
  if (btn) btn.classList.add('loading');
  try { return await fn(); } finally { if (btn && document.body.contains(btn)) btn.classList.remove('loading'); }
}
app.addEventListener('change', async e => {
  const sw = e.target.closest('[data-action="toggle-discreet"]'); if (!sw) return;
  sw.disabled = true;
  try { const r = await rpc('plus.discreet', { on: sw.checked }); viewCache.delete(cacheKey('billing.credits', {})); if (me) me.discreet = r.discreet; toast(r.discreet ? 'Modo discreto ligado: só vê seu perfil quem você curtir.' : 'Modo discreto desligado.'); }
  catch (err) { sw.checked = !sw.checked; toast(err.message); }
  finally { sw.disabled = false; }
});
app.addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b || b.hasAttribute('data-ok') || b.hasAttribute('data-cancel')) return;
  try {
    if (b.dataset.quick) {
      const f = $('form[data-form="message"]'); if (!f || b.disabled) return;
      const draft = f.text.value;
      b.disabled = true; setTimeout(() => { b.disabled = false; }, 3000);
      f.text.value = b.dataset.quick; f.requestSubmit(); f.text.value = draft;
      return;
    }
    if (b.dataset.mode) { localStorage.setItem('lm_onboarded', '1'); authMode = b.dataset.mode; return authRender(); }
    if (b.dataset.view) { $('.match-screen')?.remove(); return await renderView(b.dataset.view); }
    if (b.dataset.venue) { currentVenue = b.dataset.venue; return await renderView('venue'); }
    if (b.dataset.chat) { activeMatch = b.dataset.chat; $('.match-screen')?.remove(); return await renderView('chat'); }
    if (b.dataset.drinkProfile) return withBusy(b, () => drinkProfileSheet(b.dataset.drinkProfile));
    if (b.dataset.drinkMode) return drinkFormSync(b.closest('form'), b.dataset.drinkMode);
    if (b.dataset.vmode) return withBusy(b, async () => { const m = await rpc('admin.venueModes', { venueId: b.dataset.vmode, [b.dataset.which]: b.dataset.on === '1' }); toast(`${b.dataset.name}: entrega na mesa ${m.delivery ? 'ligada' : 'desligada'}, retirada no balcão ${m.pickup ? 'ligada' : 'desligada'}.`); return renderAdmin(); });
    if (b.dataset.inviteUser) return withBusy(b, async () => { const r = await rpc('group.invite', { groupId: activeGroup, userId: b.dataset.inviteUser }); b.textContent = 'Convidado'; b.disabled = true; b.classList.add('ghost'); toast('Convite enviado para ' + r.name + '.'); });
    if (b.dataset.joinInvite) return withBusy(b, async () => { const g = await rpc('group.join', { invite: b.dataset.joinInvite }); if (b.dataset.notice) { try { await rpc('notification.read', { notificationId: b.dataset.notice }); } catch (err) {} } activeGroup = g.id; toast('Você entrou no grupo ' + g.name + '.'); return renderView('group'); });
    if (b.dataset.group) { activeGroup = b.dataset.group; $('.match-screen')?.remove(); closeSheet(); return await renderView('group'); }
    if (b.dataset.gchat) { const [kind, id] = b.dataset.gchat.split(':'); groupChat = { kind, id }; $('.match-screen')?.remove(); closeSheet(); return await renderView('gchat'); }
    if (b.dataset.nightMode) { if (checkin && checkin.mode === b.dataset.nightMode) return; return withBusy(b, async () => { const r = await rpc('checkin.mode', { mode: b.dataset.nightMode }); toast('Modo ' + r.label + ': ' + MODE_TIP[r.mode]); return renderView('home'); }); }
    if (b.dataset.pollVote !== undefined) return withBusy(b, async () => { const p = await rpc('poll.vote', { pollId: b.dataset.poll, option: Number(b.dataset.pollVote) }); if (checkin) checkin.poll = p; const box = $('#night-extras'); if (box) box.outerHTML = nightExtras(); const pc = $('#lm-sheet .poll-card'); if (pc) pc.outerHTML = pollCard(p); toast('Voto registrado!'); });
    if (b.dataset.helpCancel) return withBusy(b, async () => { await rpc('help.cancel', { helpId: b.dataset.helpCancel }); if (checkin) checkin.help = null; closeSheet(); toast('Pedido cancelado.'); return renderView('home'); });
    if (b.dataset.helpStaff) return withBusy(b, async () => { await rpc('help.update', Object.assign({ helpId: b.dataset.helpStaff, status: b.dataset.status }, waiterToken ? { waiterToken } : {})); toast(b.dataset.status === 'on_way' ? 'A pessoa foi avisada de que você está indo.' : 'Pedido resolvido.'); return view === 'bar' ? renderBar() : renderWaiter(); });
    if (b.dataset.noticeEnd) return withBusy(b, async () => { await rpc('notice.end', { noticeId: b.dataset.noticeEnd }); toast('Aviso encerrado.'); return renderBar(); });
    const a = b.dataset.action;
    if (a) {
      switch (a) {
        case 'help': return helpSheet();
        case 'poll-open': return pollSheet();
        case 'night-recap': return withBusy(b, recapSheet);
        case 'recap-share': return withBusy(b, recapShare);
        case 'recap-save': if (recapBlob) { recapDownload(); toast('Imagem salva.'); } return;
        case 'poll-close': return withBusy(b, async () => { const p = await rpc('poll.close', waiterToken ? { waiterToken } : {}); toast(p.winner ? 'Deu ' + p.winner + '! Todo mundo no bar foi avisado.' : 'Enquete encerrada.'); return view === 'bar' ? renderBar() : renderWaiter(); });
        case 'peek': { const i = b.parentElement.querySelector('input'); i.type = i.type === 'password' ? 'text' : 'password'; return; }
        case 'to-onboarding': localStorage.removeItem('lm_onboarded'); return onboardingRender();
        case 'resend-code': return withBusy(b, async () => { await rpc('auth.resendCode', { email: verifyEmail }); toast('Se o cadastro estiver esperando confirmação, um novo código chega em instantes.'); });
        case 'reload': return location.reload();
        case 'geo-allow': localStorage.setItem('lm_geo_asked', '1'); try { await geolocate(); toast('Localização liberada.'); } catch (err) { toast(err.message, true); } return (locationAskRender.next || enterApp)();
        case 'geo-skip': localStorage.setItem('lm_geo_asked', '1'); return (locationAskRender.next || enterApp)();
        case 'mode-client': localStorage.setItem('lm_mode', 'client'); toast('Modo cliente: faça check-in no QR de um bar.'); warmTabs(); return renderView('home');
        case 'mode-admin': localStorage.removeItem('lm_mode'); warmTabs(); return renderView('admin');
        case 'logout': try { await rpc('auth.logout'); } catch (err) {} return forceLogout(), toast('Você saiu da conta.');
        case 'leave-checkin': if (!(await ask('Sair do bar?', 'Sua foto da noite será removida e você deixa de aparecer para as pessoas daqui.', 'Sair do bar', true))) return; await rpc('checkin.leave'); toast('Você saiu do bar.'); await renderView('home'); if (await ask('Sua noite acabou', 'Quer gerar o resumo da noite para postar nos Stories?', 'Gerar resumo')) await recapSheet(); return;
        case 'refresh-venue': return withBusy(b, async () => { const v = await rpc('venue.mine'); if (v && v.status === 'approved') { const d = await rpc('auth.me'); me = d.user; toast('Cadastro aprovado. Painel liberado.'); return renderBar(); } toast(v && v.status === 'rejected' ? 'O cadastro precisa de ajustes.' : 'Seu cadastro ainda está em análise.'); });
        case 'scan-help': return sheet(`<h2>Como fazer check-in</h2><div class="list" style="margin:14px 0 18px">${[['store', 'Vá até um bar participante'], ['qr', 'Toque em “Escanear QR Code” e aponte para o QR LOCALMATCH’S da entrada'], ['gps', 'Permita o acesso à localização (raio de 150 m)'], ['clock', 'Pronto: seu check-in vale por 6 horas']].map(([i, t], k) => `<div class="item"><span class="item-ic">${icon(i)}</span><span class="grow"><small>Passo ${k + 1}</small><b style="white-space:normal">${t}</b></span></div>`).join('')}</div><button class="btn" data-action="scan-checkin">${icon('qr', 'sm')} Escanear QR Code</button><button class="btn outline" data-view="venues" style="margin-top:10px">Ver bares participantes</button>`);
        case 'refresh-discover': return renderView('home');
        case 'swipe-left': closeSheet(); return swipe('left');
        case 'swipe-right': closeSheet(); return swipe('right');
        case 'swipe-super': closeSheet(); return swipe('super');
        case 'person-info': return personInfo();
        case 'send-drink': closeSheet(); return withBusy(b, () => sendDrinkUi(false));
        case 'drink-for-me': closeSheet(); return withBusy(b, async () => { await sendDrinkUi(true); if ($('#lm-sheet') && b.closest('.drink-strip')) b.classList.add('on'); });
        case 'redeem-scan': return scanRedeemQr();
        case 'scan-checkin': return scanCheckinQr();
        case 'redeem-type': return redeemTypeSheet();
        case 'close-match': $('.match-screen')?.remove(); return renderDeck();
        case 'night-photo': return nightPhotoSheet();
        case 'cookie-prefs': return consentBanner(true);
        case 'delete-account': return sheet(`<h2>Excluir conta</h2><p class="lead">Seus dados de identificação serão anonimizados. Mensagens e registros mínimos podem ser mantidos por segurança. Isso não pode ser desfeito.</p><form class="form" data-form="delete-account"><div class="field"><label>Digite EXCLUIR para confirmar</label><input name="confirm" required autocomplete="off"></div><button class="btn danger">Excluir minha conta</button></form>`);
        case 'qr-live': return qrScreen();
        case 'plus-pay': return plusPaySheet(b.dataset.price || '');
        case 'plus-pay-go': { const pix = ($('#lm-sheet input[name=plusPay]:checked') || {}).value === 'pix'; b.disabled = true; try { const r = await rpc(pix ? 'billing.buyPlus' : 'billing.plusSubscribe'); if (!r.url) throw new Error('Checkout não retornado.'); window.location.href = r.url; } finally { b.disabled = false; } return; }
        case 'sub-plus': { b.disabled = true; try { const r = await rpc('billing.plusSubscribe'); if (!r.url) throw new Error('Checkout não retornado.'); window.location.href = r.url; } finally { b.disabled = false; } return; }
        case 'cancel-plus-sub': { if (!(await ask('Cancelar a renovação?', 'O cartão não será mais cobrado. Seu Plus continua até o fim dos dias já pagos.', 'Cancelar renovação', true))) return; await rpc('billing.plusCancel'); viewCache.delete(cacheKey('billing.credits', {})); toast('Renovação cancelada. O Plus vale até o fim dos dias pagos.'); return renderPlus(); }
        case 'buy-plus': { b.disabled = true; try { const r = await rpc('billing.buyPlus'); if (!r.url) throw new Error('Checkout não retornado.'); window.location.href = r.url; } finally { b.disabled = false; } return; }
        case 'buy-likes': { b.disabled = true; try { const r = await rpc('billing.buyLikes'); if (!r.url) throw new Error('Checkout não retornado.'); window.location.href = r.url; } finally { b.disabled = false; } return; }
        case 'qr-mode': return withBusy(b, async () => { const on = b.dataset.on === '1'; if (on && !(await ask('Exigir o QR da tela?', 'O QR impresso para de funcionar. O check-in só vai funcionar com o QR da tela, que muda a cada 5 minutos. Deixe a tela ligada na entrada.', 'Exigir QR da tela'))) return; const r = await rpc('venue.qrMode', { dynamicOnly: on }); const box = $('#qr-dyn'); if (box) box.outerHTML = qrDynHtml(Object.assign(await rpc('venue.qrLive'), r)); toast(on ? 'Agora só o QR da tela vale para o check-in.' : 'O QR impresso voltou a valer.'); });
        case 'show-qr': case 'create-qr': return withBusy(b, async () => { if (b.dataset.action === 'create-qr' && !(await ask('Trocar o QR Code?', 'O QR impresso para de funcionar na hora. Use só se ele foi copiado por alguém de fora.', 'Trocar QR', true))) return; const q = await rpc(b.dataset.action === 'create-qr' ? 'venue.rotateQr' : 'venue.qr'); const area = $('#qr-area'); if (area) area.innerHTML = `<img class="qr-img" alt="QR Code de check-in" src="https://api.qrserver.com/v1/create-qr-code/?size=400x400&margin=0&data=${encodeURIComponent(q.url)}"><p class="tiny break">${esc(q.url)}</p><div class="btn-row"><button class="btn ghost sm" data-copy="${esc(q.url)}">${icon('copy', 'sm')} Copiar link</button><button class="btn ghost sm" data-action="create-qr">${icon('refresh', 'sm')} Trocar QR</button></div>${qrDynHtml(await rpc('venue.qrLive').catch(() => null))}`; });
        case 'venue-location': return withBusy(b, async () => { const g = await geolocate(); if (g.accuracy > 50) throw new Error('Precisão do GPS: ' + Math.round(g.accuracy) + ' m. Precisa ser até 50 m — tente perto da entrada, em local aberto.'); await rpc('venue.location', g); toast('Localização do bar salva.'); return renderBar(); });
        case 'waiter-link': return withBusy(b, async () => { const r = await rpc('waiter.link'); const area = $('#waiter-link-area'); if (area) area.innerHTML = `<p class="tiny break" style="margin-top:10px">${esc(r.url)}</p><button class="btn ghost sm" data-copy="${esc(r.url)}">${icon('copy', 'sm')} Copiar link</button>`; });
        case 'refresh-waiter': return renderWaiter();
        case 'finance-csv': { if (!adminFin) return; const c = x => (Number(x || 0) / 100).toFixed(2).replace('.', ','), q = x => '"' + String(x == null ? '' : x).replace(/"/g, '""') + '"'; const rows = [['Data', 'Bar', 'Bebida', 'Quem enviou', 'Quem recebeu', 'Preço do bar', 'Nossa parte (' + adminFin.feePct + '%)', 'Cliente pagou', 'Pagamento', 'Pago no app', 'Status']].concat(adminFin.orders.map(o => [new Date(o.createdAt).toLocaleString('pt-BR'), o.venue, o.product, o.from, o.to, c(o.barCents), c(o.feeCents), c(o.totalCents), o.method, o.paid ? 'sim' : 'não', o.status])); const blob = new Blob(['\ufeff' + rows.map(r => r.map(q).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'localmatchs-financeiro-' + new Date().toISOString().slice(0, 10) + '.csv'; document.body.appendChild(a); a.click(); a.remove(); return; }
        case 'subscribe': return withBusy(b, async () => { const r = await rpc('billing.subscription'); if (r.url) window.location.href = r.url; });
        case 'cancel-subscription': if (!(await ask('Cancelar assinatura?', 'A cobrança recorrente deste bar será cancelada no Mercado Pago.', 'Cancelar assinatura', true))) return; await rpc('billing.cancelSubscription'); toast('Cancelamento solicitado.'); return renderBar();
        case 'night-report': return sheet(`<h2>Relatório da noite</h2><p class="lead" style="white-space:pre-line">${esc(nightReport)}</p><button class="btn" data-action="share-report">Compartilhar</button>`);
        case 'share-report':
          try {
            if (navigator.share) await navigator.share({ text: nightReport });
            else { await navigator.clipboard.writeText(nightReport); toast('Relatório copiado.'); }
          } catch (err) { if (err.name !== 'AbortError') toast('Não foi possível compartilhar.', true); }
          return;
        case 'chat-menu': return chatMenu();
        case 'ig-ask': if (!chatIg || !chatIg.hasMine) return igAskSheet(); return withBusy(b, async () => { const g = await rpc('chat.instagram', { matchId: activeMatch, action: 'ask' }); paintIg(g); toast(g.both ? 'Pronto! Vocês trocaram Instagram.' : 'Pedido enviado.'); });
        case 'ig-cancel': return withBusy(b, async () => { paintIg(await rpc('chat.instagram', { matchId: activeMatch, action: 'cancel' })); toast('Pedido cancelado.'); });
        case 'ig-decline': return withBusy(b, async () => { paintIg(await rpc('chat.instagram', { matchId: activeMatch, action: 'decline' })); });
        case 'ig-copy': { const h = chatIg && chatIg.handle ? '@' + chatIg.handle : ''; if (!h) return; try { await navigator.clipboard.writeText(h); toast('Copiado: ' + h); } catch (_) { toast(h); } return; }
        case 'unmatch': closeSheet(); if (!(await ask('Desfazer match?', 'A conversa será encerrada para vocês dois.', 'Desfazer', true))) return; await rpc('social.unmatch', { matchId: activeMatch }); activeMatch = null; toast('Match desfeito.'); return renderView('matches');
        case 'block-from-chat': closeSheet(); if (!chatPerson || !chatPerson.id) throw new Error('Match indisponível.'); if (!(await ask('Bloquear ' + chatPerson.name + '?', 'Vocês não vão mais se ver no app e a conversa será encerrada.', 'Bloquear', true))) return; await rpc('social.block', { targetId: chatPerson.id }); activeMatch = null; toast('Usuário bloqueado.'); return renderView('matches');
        case 'report-from-chat': if (!chatPerson || !chatPerson.id) throw new Error('Match indisponível.'); return sheet(`<h2>Denunciar ${esc(chatPerson.name)}</h2><p class="lead">A equipe LOCALMATCH’S vai analisar. Se estiver em perigo, procure a segurança do bar ou ligue 190.</p><form class="form" data-form="report"><input type="hidden" name="targetId" value="${esc(chatPerson.id)}"><div class="field"><label>Motivo</label><select name="reason"><option>Assédio</option><option>Perfil falso</option><option>Conteúdo inadequado</option><option>Comportamento abusivo</option><option>Menor de idade</option><option>Outro</option></select></div><div class="field"><textarea name="details" maxlength="500" placeholder="Detalhes (opcional)"></textarea></div><button class="btn danger">Enviar denúncia</button></form>`);
        case 'install': if (installPrompt) { installPrompt.prompt(); installPrompt = null; } return;
        case 'group-new': return sheet(`<h2>Criar grupo</h2><p class="lead">Dê um nome que os outros grupos vão ver. O grupo é fechado: só entra quem você convidar.</p><form class="form" data-form="group-create"><div class="field"><label>Nome do grupo</label><input name="name" maxlength="40" placeholder="Ex.: Turma da faculdade" required autocomplete="off"></div><button class="btn">${icon('plus', 'sm')} Criar grupo</button></form>`);
        case 'group-add': { const g = currentGroup; if (!g) return; return withBusy(b, async () => { groupInvite = await rpc('group.inviteLink', { groupId: g.id }); sheet(`<h2>Convidar para o grupo</h2><p class="lead">O ${esc(g.name)} é fechado: só entra quem recebe convite de alguém do grupo.</p><div class="list" style="margin-bottom:6px">
          <button class="item" data-copy="${esc(groupInvite.url)}"><span class="item-ic">${icon('link')}</span><span class="grow"><b>Copiar link de convite</b><small>Mande no WhatsApp só para quem você quer no grupo</small></span></button>
          <button class="item" data-action="group-qr"><span class="item-ic">${icon('qr')}</span><span class="grow"><b>QR Code</b><small>Mostre para o amigo que está do seu lado</small></span></button>
          <button class="item" data-action="group-matches"><span class="item-ic">${iconFill('heart')}</span><span class="grow"><b>Quem você deu match</b><small>A pessoa recebe o convite e escolhe se entra</small></span></button></div><p class="tiny center">O link e o QR valem por ${groupInvite.hours} horas. Depois disso, gere outro aqui.</p>`); }); }
        case 'close-sheet': return closeSheet();
        case 'group-qr': { const g = currentGroup, inv = groupInvite; if (!g || !inv) return; return sheet(`<h2>Convite em QR Code</h2><p class="lead">Mostre só para quem você quer no ${esc(g.name)}. O amigo aponta a câmera e entra. Não poste em lugar público.</p><div class="qr-box"><img alt="QR Code de convite do grupo" src="https://api.qrserver.com/v1/create-qr-code/?size=480x480&margin=0&data=${encodeURIComponent(inv.url)}"></div><button class="btn ghost" data-copy="${esc(inv.url)}">${icon('copy', 'sm')} Copiar link</button>`); }
        case 'group-matches': return withBusy(b, async () => { const list = await rpc('group.matchFriends', { groupId: activeGroup }); sheet(`<h2>Quem você deu match</h2><p class="lead">A pessoa recebe o convite nas notificações e escolhe se quer entrar.</p><div class="list">${list.map(x => `<div class="item"><span class="avatar">${x.photo ? `<img src="${esc(x.photo)}" alt="">` : icon('user')}</span><span class="grow"><b>${esc(x.name)}</b></span><button class="btn sm ${x.invited ? 'ghost' : ''}" data-invite-user="${esc(x.id)}" ${x.invited ? 'disabled' : ''}>${x.invited ? 'Convidado' : 'Convidar'}</button></div>`).join('') || empty('heart', 'Ninguém por aqui ainda', 'Quando você der match com alguém, a pessoa aparece aqui para você chamar.')}</div>`); });
        case 'group-deck': return renderView('gdeck');
        case 'gswipe-left': return groupSwipe('left');
        case 'gswipe-right': return groupSwipe('right');
        case 'close-gmatch': $('.match-screen')?.remove(); return drawGroupDeck();
        case 'group-leave': if (!(await ask('Sair do grupo?', 'Você deixa de ver o chat e os matches deste grupo.', 'Sair do grupo', true))) return; await rpc('group.leave', { groupId: activeGroup }); activeGroup = null; toast('Você saiu do grupo.'); return renderView('groups');
      }
    }
    if (b.dataset.drinkResponse) return withBusy(b, async () => { const r = await rpc('drink.respond', { orderId: b.dataset.drinkResponse, response: b.dataset.response }); closeSheet(); if (r.match && r.person) return showMatch(r.person, r.match); toast(b.dataset.response === 'like' ? 'Curtida enviada.' : 'Bebida dispensada.'); if (view === 'notifications') return renderNotifications(); });
    if (b.dataset.removeVenuePhoto !== undefined) { if (!(await ask('Remover foto?', 'A foto sai da página pública do bar.', 'Remover', true))) return; await rpc('venue.photo.remove', { index: Number(b.dataset.removeVenuePhoto) }); toast('Foto removida.'); return renderBar(); }
    if (b.dataset.notification) { const row = b.closest('.item'); if (row) row.style.opacity = .6; b.remove(); unread = Math.max(0, unread - 1); rpc('notification.read', { notificationId: b.dataset.notification }).catch(err => toast(err.message, true)); return; }
    if (b.dataset.copy) { try { await navigator.clipboard.writeText(b.dataset.copy); toast('Link copiado.'); } catch (err) { toast('Não foi possível copiar. Selecione o link e copie manualmente.', true); } return; }
    if (b.dataset.waiterOrder) return withBusy(b, async () => { await rpc('waiter.publicUpdate', { waiterToken, orderId: b.dataset.waiterOrder, status: b.dataset.status }); toast(ORDER_TOAST[b.dataset.status] || 'Pedido atualizado.'); return renderWaiter(); });
    if (b.dataset.ownerOrder) return withBusy(b, async () => { await rpc('waiter.update', { orderId: b.dataset.ownerOrder, status: b.dataset.status }); toast(ORDER_TOAST[b.dataset.status] || 'Pedido atualizado.'); return renderWaiter(); });
    if (b.dataset.adminVenue) {
      if (b.dataset.status === 'hidden' && !(await ask('Ocultar ' + (b.dataset.name || 'este bar') + '?', 'O bar some do app para os clientes e os check-ins abertos lá são encerrados. Nada é apagado: dá para restaurar depois.', 'Ocultar', true))) return;
      return withBusy(b, async () => { await rpc('admin.venueReview', { venueId: b.dataset.adminVenue, status: b.dataset.status }); toast(b.dataset.status === 'hidden' ? 'Bar ocultado.' : 'Cadastro atualizado.'); return renderAdmin(); });
    }
    if (b.dataset.reportOpen) return withBusy(b, () => openReportReview(b.dataset.reportOpen));
    if (b.dataset.reportAct) {
      const act = b.dataset.reportAct, note = ($('#mod-note') || {}).value || '';
      return withBusy(b, async () => { await rpc('admin.reportAction', { reportId: b.dataset.id, action: act, note }); closeSheet(); toast({ warn: 'Aviso enviado à pessoa.', suspend: 'Conta suspensa.', dismiss: 'Denúncia descartada.' }[act]); return renderAdmin(); });
    }
    if (b.dataset.supReply) return openSupportReply(b.dataset.supReply);
    if (b.dataset.supTemplate) { const ta = $('#lm-sheet textarea[name=reply]'); if (ta) { ta.value = b.dataset.supTemplate; ta.focus(); } return; }
    if (b.dataset.supCloseTicket) return withBusy(b, async () => { await rpc('admin.supportReply', { ticketId: b.dataset.supCloseTicket, close: true }); toast('Chamado encerrado.'); return renderAdmin(); });
    if (b.dataset.adminReport) return withBusy(b, async () => { await rpc('admin.reportReview', { reportId: b.dataset.adminReport, status: b.dataset.status }); toast('Denúncia atualizada.'); return renderAdmin(); });
    if (b.dataset.adminUser) return withBusy(b, async () => { await rpc('admin.userStatus', { userId: b.dataset.adminUser, status: b.dataset.status }); toast('Conta atualizada.'); return renderAdmin(); });
    if (b.dataset.editProduct) {
      const m = await rpc('menu.owner'); const x = m.products.find(p => p.id === b.dataset.editProduct); const f = $('#product-form');
      if (!x || !f) return;
      f.productId.value = x.id; f.name.value = x.name; f.categoryId.value = x.categoryId; f.price.value = (Number(x.priceCents) / 100).toFixed(2); f.description.value = x.description || '';
      const t = v => v === true || String(v).toLowerCase() === 'true';
      f.sendable.checked = t(x.sendable); f.soldOut.checked = t(x.soldOut); f.active.checked = t(x.active);
      f.scrollIntoView({ behavior: 'smooth', block: 'center' }); return;
    }
    if (b.dataset.deleteProduct) { if (!(await ask('Excluir produto?', 'Ele sai do cardápio imediatamente.', 'Excluir', true))) return; await rpc('menu.delete', { productId: b.dataset.deleteProduct }); toast('Produto excluído.'); return renderBar(); }
  } catch (err) {
    if (isAuthError(err)) return forceLogout(err.message);
    toast(err.message, true);
  }
});

app.addEventListener('submit', async e => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  const type = f.dataset.form, b = formObj(f), btn = f.querySelector('button:not([type=button])');
  if (btn && btn.classList.contains('loading')) return;
  if (btn && type !== 'message' && type !== 'gmessage') btn.classList.add('loading');
  try {
    switch (type) {
      case 'login': return await afterAuth(await rpc('auth.login', { email: b.email, password: b.password, remember: f.remember.checked }));
      case 'register': if (!f.terms.checked) throw new Error('Aceite os termos para continuar.'); return await afterAuth(await rpc('auth.register', Object.assign({}, b, { birthDate: isoBirth(b.birthDate), remember: true })));
      case 'verify': return await loginComplete(await rpc('auth.verifyEmail', { email: verifyEmail, code: b.code, remember: true }));
      case 'forgot': await rpc('auth.requestReset', { email: b.email }); authMode = 'reset'; authRender(); return toast('Se o e-mail estiver cadastrado, o código chega em instantes.');
      case 'reset': await rpc('auth.resetPassword', b); authMode = 'login'; authRender(); return toast('Senha alterada. Entre com a nova senha.');
      case 'profile': {
        const photoData = f.photo.files[0] ? (f.photo.cropped || await uploadData(f.photo.files[0], 900)) : '';
        const { photo, ...data } = b;
        const d = await rpc('profile.save', Object.assign(data, { photoData }));
        me = Object.assign(me, d); toast('Perfil atualizado.'); return renderProfile();
      }
      case 'help': { const h = await rpc('help.request', { reason: b.reason, where: b.where }); if (checkin) checkin.help = h; closeSheet(); toast('Pronto. A equipe do bar foi avisada com discrição.'); return renderView('home'); }
      case 'poll-create': { const p = await rpc('poll.create', Object.assign({ question: b.question, options: [b.opt1, b.opt2, b.opt3, b.opt4].filter(Boolean), minutes: b.minutes }, waiterToken ? { waiterToken } : {})); toast('Enquete aberta para ' + p.sent + ' pessoas no bar.'); return view === 'bar' ? renderBar() : renderWaiter(); }
      case 'notice-create': { const r = await rpc('notice.create', b); toast('Aviso enviado para ' + r.sent + (r.sent === 1 ? ' pessoa' : ' pessoas') + ' no bar.'); return renderBar(); }
      case 'review': await rpc('review.save', b); toast('Avaliação enviada.'); return renderVenue();
      case 'report': await rpc('social.report', b); closeSheet(); return toast('Denúncia enviada para análise.');
      case 'sup-reply': await rpc('admin.supportReply', { ticketId: b.ticketId, reply: b.reply, close: f.close.checked }); closeSheet(); toast('Resposta enviada.'); return renderAdmin();
      case 'send-drink': {
        if (b.mode === 'pickup') { const r = await rpc('drink.pickup', { productId: b.productId, payment: b.payment }); toast('Abrindo o pagamento…'); location.href = r.payUrl; return; }
        const r = await rpc('drink.send', b); if (r.payUrl) { toast('Abrindo o pagamento…'); location.href = r.payUrl; return; } swiped.add(b.toId); closeSheet(); toast(`Bebida enviada! Pague ${money(r.totalCents / 100)} no caixa.`); discoverIndex++; return renderDeck(); }
      case 'redeem': { closeSheet(); return redeemCode(b.code); }
      case 'night-photo': {
        if (!f.photo.files[0]) throw new Error('Selecione uma imagem.');
        await rpc('checkin.photo', { photoData: f.photo.cropped || await uploadData(f.photo.files[0], 1000) });
        closeSheet(); toast('Foto da noite publicada.'); return renderView('home');
      }
      case 'delete-account': await rpc('profile.delete', { confirm: b.confirm }); closeSheet(); forceLogout(); return toast('Conta excluída.');
      case 'ig-handle': { const g = await rpc('chat.instagram', { matchId: activeMatch, action: 'ask', handle: b.handle }); closeSheet(); paintIg(g); return toast(g.both ? 'Pronto! Vocês trocaram Instagram.' : 'Pedido enviado. Agora é só esperar o aceite.'); }
      case 'message': {
        const text = b.text.trim(); if (!text) return;
        f.text.value = '';
        const box = $('#chat-box');
        if (box) { box.querySelector('.hello')?.remove(); box.insertAdjacentHTML('beforeend', bubbleHtml({ senderId: me.id, text, createdAt: new Date().toISOString(), pending: true })); box.scrollTop = box.scrollHeight; }
        try { await rpc('chat.send', { matchId: activeMatch, text }); await refreshChat(); }
        catch (err) { box?.querySelector('.bubble.pending:last-child')?.remove(); f.text.value = text; throw err; }
        return;
      }
      case 'group-create': { const g = await rpc('group.create', { name: b.name }); closeSheet(); activeGroup = g.id; toast('Grupo criado. Agora chame os amigos.'); return renderView('group'); }
      case 'group-venue': await rpc('group.venue', { groupId: activeGroup, venueId: b.venueId }); toast(b.venueId ? 'Bar da noite salvo. Agora vocês aparecem para os grupos de lá.' : 'Grupo sem bar por enquanto.'); return renderGroup();
      case 'gmessage': {
        const text = b.text.trim(); if (!text) return;
        f.text.value = '';
        const box = $('#chat-box');
        if (box) { box.insertAdjacentHTML('beforeend', gBubble({ senderId: me.id, text, createdAt: new Date().toISOString(), pending: true })); box.scrollTop = box.scrollHeight; }
        try { await rpc('group.send', Object.assign({ text }, groupChat)); await refreshGroupChat(); }
        catch (err) { box?.querySelector('.bubble.pending:last-child')?.remove(); f.text.value = text; throw err; }
        return;
      }
      case 'apply-venue': { const r = await rpc('venue.apply', b); toast(r && r.status === 'approved' ? 'Bar criado e já aprovado. Mesa e Balcão ligados.' : 'Cadastro enviado para aprovação.'); invalidate('venue.mine'); return renderBar(); }
      case 'save-venue': await rpc('venue.save', b); toast('Dados do bar salvos.'); return renderBar();
      case 'venue-photo': if (!f.photo.files[0]) throw new Error('Selecione uma foto.'); await rpc('venue.photo.add', { photoData: f.photo.cropped || await uploadData(f.photo.files[0], 1200) }); toast('Foto adicionada.'); return renderBar();
      case 'menu-category': await rpc('menu.category', b); toast('Categoria adicionada.'); return renderBar();
      case 'menu-product': await rpc('menu.product', Object.assign({}, b, { productId: b.productId || '', sendable: f.sendable.checked, soldOut: f.soldOut.checked, active: f.active.checked })); toast('Produto salvo.'); return renderBar();
      case 'buy-credits': { const r = await rpc('billing.buyCredits', { quantity: b.quantity }); if (!r.url) throw new Error('Checkout não retornado.'); window.location.href = r.url; return; }
    }
  } catch (err) {
    if (isAuthError(err) && type !== 'login') return forceLogout(err.message);
    toast(err.message, true);
  } finally {
    if (btn && document.body.contains(btn)) btn.classList.remove('loading');
  }
});

/* Pré-visualização de imagem e máscara de CPF */
app.addEventListener('change', e => {
  const input = e.target;
  if (input.name === 'productId' && input.closest('.drink-form')) return drinkFormSync(input.closest('.drink-form'));
  if (input.type === 'file' && input.files && input.files[0] && input.hasAttribute('data-preview')) {
    const target = input.dataset.preview ? $(input.dataset.preview) : input.closest('.file-drop');
    const show = src => { if (!target) return; if (target.classList.contains('avatar')) target.innerHTML = ''; target.querySelector('img')?.remove(); const img = document.createElement('img'); img.src = src; img.alt = ''; target.prepend(img); };
    input.cropped = '';
    if (input.dataset.crop && CROP[input.dataset.crop]) {
      cropImage(input.files[0], CROP[input.dataset.crop]).then(data => {
        if (!data) { input.value = ''; return; }
        input.cropped = data; show(data);
      }).catch(err => { input.value = ''; toast(err.message); });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => show(reader.result);
    reader.readAsDataURL(input.files[0]);
  }
});
app.addEventListener('input', e => {
  if (e.target.hasAttribute('data-venue-search')) { venueQuery = e.target.value; filterVenues(); }
  if (e.target.dataset && e.target.dataset.mask === 'date') {
    const d = e.target.value.replace(/\D/g, '').slice(0, 8);
    e.target.value = d.replace(/(\d{2})(\d)/, '$1/$2').replace(/(\d{2}\/\d{2})(\d)/, '$1/$2');
  }
  if (e.target.dataset && e.target.dataset.mask === 'cpf') {
    const d = e.target.value.replace(/\D/g, '').slice(0, 11);
    e.target.value = d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && view === 'chat' && activeMatch) refreshChat().catch(() => {}); });
window.addEventListener('beforeunload', clearTimers);

/* =========================================================================
 * PWA: service worker e instalação
 * ========================================================================= */
if (!HAS_GAS && 'serviceWorker' in navigator && location.protocol !== 'file:') {
  // Quando sai versão nova, o service worker novo assume e a página recarrega uma vez sozinha.
  const hadController = !!navigator.serviceWorker.controller; let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => {}));
}
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; setTimeout(installBanner, 4000); });
/** Onde a pessoa está: iPhone/iPad, navegador de dentro de outro app (Instagram, Facebook, TikTok) e se já abriu instalado. */
function installEnv() {
  const ua = navigator.userAgent || '';
  const ios = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const inApp = /Instagram|FBAN|FBAV|FB_IAB|FBIOS|musical_ly|TikTok|BytedanceWebview|Line\//i.test(ua);
  const standalone = window.navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
  return { ios, inApp, standalone };
}
function installSteps(env) {
  if (env.inApp) return env.ios ? 'Este navegador (Instagram, Facebook, TikTok) não instala apps. Toque em ••• ou ⋯ e escolha <b>“Abrir no navegador”</b>. No Safari, toque em Compartilhar e em <b>“Adicionar à Tela de Início”</b>.'
    : 'Este navegador (Instagram, Facebook, TikTok) não instala apps. Toque em ⋮ e escolha <b>“Abrir no Chrome”</b>.';
  return 'Toque em <b>Compartilhar</b> (o quadrado com a seta ↑) e depois em <b>“Adicionar à Tela de Início”</b>. No iPhone o app é instalado assim, sem App Store.';
}
/** Aviso de instalação: aparece no celular quando o app ainda não está na tela inicial. "Agora não" esconde por 7 dias. */
const INSTALL_KEY = 'lm_install_hide';
function installBanner() {
  if (HAS_GAS || $('#lm-install')) return;
  const env = installEnv();
  if (env.standalone) return;
  const phone = window.matchMedia && matchMedia('(pointer: coarse)').matches;
  if (!env.ios && !env.inApp && !(installPrompt && phone)) return;
  if (Date.now() < Number(localStorage.getItem(INSTALL_KEY) || 0)) return;
  if ($('#lm-consent')) return setTimeout(installBanner, 5000);
  const el = document.createElement('div'); el.id = 'lm-install'; el.className = 'consent install-card'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Instalar o app');
  const canPrompt = !!installPrompt && !env.ios;
  el.innerHTML = `<div class="install-row"><img src="icons/icon-192.png" alt="" width="44" height="44"><p><b>Instale o LOCALMATCH’S</b><br>${canPrompt ? 'Abra direto da tela inicial, como um app.' : installSteps(env)}</p></div>
    <div class="consent-btns"><button type="button" class="btn ghost sm" data-inst="later">Agora não</button>${canPrompt ? '<button type="button" class="btn sm" data-inst="go">Instalar</button>' : '<button type="button" class="btn sm" data-inst="ok">Entendi</button>'}</div>`;
  document.body.appendChild(el);
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-inst]'); if (!b) return;
    if (b.dataset.inst === 'go' && installPrompt) { installPrompt.prompt(); installPrompt = null; }
    localStorage.setItem(INSTALL_KEY, String(Date.now() + (b.dataset.inst === 'later' ? 7 : 2) * 86400000)); el.remove();
  });
}
setTimeout(installBanner, 6000);
window.addEventListener('appinstalled', () => { installPrompt = null; const ib = $('#lm-install'); if (ib) ib.remove(); toast('LOCALMATCH’S instalado!'); });

init();
/* =========================================================================
 * Suporte: assistente automático no canto da tela.
 * Responde sozinho as dúvidas comuns (respostas prontas + palavras-chave) e só abre
 * chamado para a equipe no que é importante: financeiro, denúncia de pessoa, denúncia
 * de bar, contestação de aviso e parceria. A equipe responde em até 24 horas.
 * ========================================================================= */
const SUP = { log: [], opts: [], input: null, placeholder: '', started: false, busy: false };
const supNorm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const supText = s => esc(s).replace(/\n/g, '<br>');
/* =========================================================================
 * Cookies de anúncio (LGPD): nada de rastreador sem aceite.
 * Para ativar, preencha ADS em config.js (META_PIXEL e/ou GOOGLE_TAG).
 * Sem IDs configurados, o aviso nem aparece.
 * ========================================================================= */
const ADS = (window.LM_CONFIG && window.LM_CONFIG.ADS) || {};
const adsOn = () => !!(ADS.META_PIXEL || ADS.GOOGLE_TAG);
const CONSENT_KEY = 'lm_cookie_consent';
let adsLoaded = false;
function loadAds() {
  if (adsLoaded || !adsOn()) return; adsLoaded = true;
  if (ADS.META_PIXEL && /^\d+$/.test(ADS.META_PIXEL)) {
    !function (f, b, e, v, n, t, s) { if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); }; if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = []; t = b.createElement(e); t.async = !0; t.src = v; s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s); }(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
    fbq('init', ADS.META_PIXEL); fbq('track', 'PageView');
  }
  if (ADS.GOOGLE_TAG && /^[A-Z]{1,3}-[A-Z0-9-]+$/.test(ADS.GOOGLE_TAG)) {
    const g = document.createElement('script'); g.async = true; g.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(ADS.GOOGLE_TAG); document.head.appendChild(g);
    window.dataLayer = window.dataLayer || []; window.gtag = function () { dataLayer.push(arguments); };
    gtag('js', new Date()); gtag('config', ADS.GOOGLE_TAG);
  }
}
function consentBanner(force) {
  if (!adsOn()) return;
  const saved = localStorage.getItem(CONSENT_KEY);
  if (saved === 'yes' && !force) return loadAds();
  if (saved && !force) return;
  let el = $('#lm-consent'); if (el) el.remove();
  el = document.createElement('div'); el.id = 'lm-consent'; el.className = 'consent'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Aviso de cookies');
  el.innerHTML = `<p><b>Cookies</b> Usamos o armazenamento essencial para o app funcionar. Com o seu aceite, também usamos cookies para medir nossos anúncios. <a href="privacidade.html#cookies" target="_blank" rel="noopener">Saiba mais</a></p>
    <div class="consent-btns"><button type="button" class="btn ghost sm" data-consent="no">Recusar</button><button type="button" class="btn sm" data-consent="yes">Aceitar</button></div>`;
  document.body.appendChild(el);
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-consent]'); if (!b) return;
    const yes = b.dataset.consent === 'yes', was = localStorage.getItem(CONSENT_KEY);
    localStorage.setItem(CONSENT_KEY, yes ? 'yes' : 'no'); el.remove();
    if (yes) loadAds(); else if (was === 'yes' && adsLoaded) location.reload();
    toast(yes ? 'Preferência salva: cookies aceitos.' : 'Preferência salva: cookies recusados.');
  });
}
consentBanner(false);

function supportFab() {
  if (!me || uiRole() === 'admin') return '';
  return `<button class="sup-fab" data-sup-open aria-label="Ajuda e suporte">${icon('chat')}<span>Ajuda</span></button>`;
}
function supMini() { return me && uiRole() !== 'admin' ? `<button class="sup-mini" data-sup-open aria-label="Ajuda e suporte">${icon('chat')}</button>` : ''; }
function supPanel() { return $('#lm-support'); }
function supOpen() {
  if (!me) return;
  let p = supPanel();
  if (!p) {
    p = document.createElement('div');
    p.id = 'lm-support'; p.className = 'sup';
    p.innerHTML = `<div class="sup-card" role="dialog" aria-modal="true" aria-label="Suporte LOCALMATCH’S">
      <header class="sup-head"><span class="sup-av"><img src="img/logo-emblema.webp" alt="" style="height:24px"></span><span class="grow"><b>Suporte LOCALMATCH’S</b><small>Assistente automático · a equipe responde em até 24h</small></span><button class="icon-btn" data-sup-close aria-label="Fechar">${icon('x')}</button></header>
      <div class="sup-log" id="sup-log" aria-live="polite"></div>
      <div class="sup-opts" id="sup-opts"></div>
      <form class="sup-input" id="sup-form" autocomplete="off"><input name="q" maxlength="600" placeholder="Escreva sua dúvida…" aria-label="Mensagem para o suporte"><button class="icon-btn" aria-label="Enviar">${icon('send')}</button></form>
    </div>`;
    p.addEventListener('click', e => { if (e.target === p || e.target.closest('[data-sup-close]')) supClose(); });
    p.querySelector('#sup-form').addEventListener('submit', e => { e.preventDefault(); const i = e.target.q, t = i.value.trim(); if (!t || SUP.busy) return; i.value = ''; supUser(t); });
    p.querySelector('#sup-opts').addEventListener('click', e => { const b = e.target.closest('[data-opt]'); if (!b || SUP.busy) return; const o = SUP.opts[Number(b.dataset.opt)]; if (!o) return; supUser(o.label, true); o.go(); });
    document.body.appendChild(p);
  }
  p.hidden = false; document.body.classList.add('sup-on');
  if (!SUP.started) { SUP.started = true; supMenu(true); } else supPaint();
  setTimeout(() => p.querySelector('input')?.focus({ preventScroll: true }), 50);
}
function supClose() { const p = supPanel(); if (p) p.hidden = true; document.body.classList.remove('sup-on'); }
function supReset() { SUP.log = []; SUP.opts = []; SUP.input = null; SUP.started = false; supPanel()?.remove(); document.body.classList.remove('sup-on'); }
function supPaint() {
  const log = $('#sup-log'), op = $('#sup-opts'), f = $('#sup-form');
  if (!log) return;
  log.innerHTML = SUP.log.map(m => `<div class="sup-msg ${m.me ? 'me' : 'bot'}">${m.html}</div>`).join('') + (SUP.busy ? '<div class="sup-msg bot typing"><i></i><i></i><i></i></div>' : '');
  op.innerHTML = SUP.busy ? '' : SUP.opts.map((o, i) => `<button class="sup-opt ${o.main ? 'main' : ''}" data-opt="${i}">${esc(o.label)}</button>`).join('');
  f.q.placeholder = SUP.input ? (SUP.placeholder || 'Escreva aqui…') : 'Escreva sua dúvida…';
  log.scrollTop = log.scrollHeight;
}
function supUser(text, fromOption) {
  SUP.log.push({ me: true, html: supText(text) });
  const handler = !fromOption && SUP.input;
  SUP.opts = []; if (fromOption) SUP.input = null;
  supPaint();
  if (fromOption) return;
  SUP.input = null;
  if (handler) handler(text); else supRoute(text);
}
/* fala do assistente: mostra "digitando" rapidinho para parecer conversa */
function supSay(lines, opts = [], input = null, placeholder = '') {
  SUP.busy = true; SUP.opts = []; supPaint();
  setTimeout(() => {
    SUP.busy = false;
    [].concat(lines).filter(Boolean).forEach(l => SUP.log.push({ me: false, html: supText(l) }));
    SUP.opts = opts; SUP.input = input; SUP.placeholder = placeholder;
    supPaint();
  }, 450);
}
async function supLoad(fn) {
  SUP.busy = true; supPaint();
  try { return await fn(); } catch (e) { if (isAuthError(e)) { supReset(); forceLogout(e.message); } SUP.busy = false; supSay('Não consegui carregar agora (' + e.message + '). Tente de novo em instantes.', supBack()); return null; } finally { SUP.busy = false; }
}
const supBack = () => [{ label: 'Voltar ao início', go: () => supMenu() }];
const supDone = () => [{ label: 'Resolveu, obrigado!', go: () => supSay('Que bom! Se precisar, é só chamar aqui no canto. Boa noite!', supBack()) }, { label: 'Não resolveu', go: supNotSolved }, ...supBack()];
function supNotSolved() {
  supSay('Tente fechar e abrir o app e conferir a internet e a localização do celular. Se o problema for com pagamento, com uma pessoa ou com um bar, escolha o assunto que eu passo direto para a nossa equipe.', [
    { label: 'Pagamento de bebida', go: supFinance }, { label: 'Denunciar uma pessoa', go: supReportPerson }, { label: 'Denunciar um bar', go: supReportVenue }, ...supBack()]);
}
function supMenu(first) {
  const owner = uiRole() === 'owner';
  const hi = first ? `Oi, ${firstName(me.name)}! Eu sou a assistente automática do LOCALMATCH’S.` : 'Posso ajudar em mais alguma coisa?';
  const o = owner ? [
    { label: 'Repasse e pagamentos do bar', go: supOwnerMoney, main: true }, { label: 'Garçom e pedidos', go: supOwnerWaiter }, { label: 'QR Code e check-in', go: supCheckin },
    { label: 'Falar com a equipe', go: () => supTicketAsk('partner', 'Dono de bar quer falar com a equipe', 'Conte o que você precisa (cardápio, contrato, repasse, outra coisa).') }]
    : [
      { label: 'Pagamento de bebida', go: supFinance, main: true }, { label: 'Denunciar uma pessoa', go: supReportPerson, main: true }, { label: 'Denunciar um bar', go: supReportVenue },
      { label: 'Check-in e QR Code', go: supCheckin }, { label: 'Match e Super Match', go: supMatch }, { label: 'Minha conta', go: supAccount }, { label: 'Dicas de segurança', go: supSafety }, { label: 'Sou dono de bar', go: supOwner }];
  o.push({ label: 'Meus chamados', go: supMine });
  supSay([hi, first ? 'Escolha um assunto ou escreva o que aconteceu.' : ''], o);
}

/* ---------- financeiro ---------- */
function supFinance() {
  supSay('Sobre qual situação?', [
    { label: 'Paguei e a bebida não chegou', go: supNotDelivered, main: true },
    { label: 'Fui cobrado duas vezes', go: () => supTicketAsk('finance', 'Cobrança em dobro', 'Me conta o valor, o horário e se foi Pix ou cartão.') },
    { label: 'O pagamento não foi concluído', go: () => supSay('Quando o Pix ou o cartão não é concluído, nada é cobrado e a bebida não é enviada. Dá para tentar de novo ou escolher "No caixa" na hora de enviar.', [{ label: 'Mas apareceu cobrança', go: () => supTicketAsk('finance', 'Cobrança de pagamento não concluído', 'Me conta o valor, o horário e se foi Pix ou cartão.') }, ...supDone()]) },
    { label: 'Quero cancelar um pedido', go: () => supSay('Depois que o bar recebe o pedido, não dá para cancelar pelo app. Se a pessoa não for encontrada, o garçom marca no sistema e o valor é estornado em até 48 horas, depois da análise do nosso setor financeiro.', supDone()) },
    { label: 'Comprei Super Match e não caiu', go: supCredits },
    ...supBack()]);
}
function supCredits() {
  supSay('Os créditos entram assim que o Mercado Pago aprova o pagamento, normalmente em poucos minutos. Abra Perfil → Super Match para atualizar.', [
    { label: 'Já passou mais de 1 hora', go: () => supTicketAsk('finance', 'Super Match pago e não creditado', 'Me conta o valor, o horário e se foi Pix ou cartão.') }, ...supDone()]);
}
async function supNotDelivered() {
  const list = await supLoad(() => rpc('drink.mine'));
  if (!list) return;
  const paid = list.filter(o => o.method !== 'caixa' && (o.paid || o.status === 'not_found' || o.status === 'delivered' || o.status === 'pending')).slice(0, 8);
  if (!paid.length) return supSay('Não achei bebidas pagas pelo app (Pix ou cartão) na sua conta. Se você escolheu "No caixa", o pagamento foi feito direto no bar.', [
    { label: 'Mesmo assim fui cobrado', go: () => supTicketAsk('finance', 'Cobrança sem pedido no app', 'Me conta o valor, o bar, o horário e se foi Pix ou cartão.') }, ...supBack()]);
  supSay('Qual destes pedidos?', paid.map(o => ({ label: `${o.productName} · ${o.venue || 'bar'} · ${fmtDate(o.createdAt)} · ${money(o.totalCents / 100)}`, go: () => supOrder(o) })).concat(supBack()));
}
function supOrder(o) {
  const ticket = [{ label: 'Abrir chamado no financeiro', go: () => supTicketAsk('finance', `Bebida paga: ${o.productName} (${money(o.totalCents / 100)})`, 'Quer contar mais algum detalhe? (ou toque em Enviar sem detalhes)', o.id), main: true }];
  if (o.status === 'not_found') return supSay(['O garçom não encontrou a pessoa, então esse valor vai ser estornado para você.', 'O estorno pode levar até 48 horas e passa pela análise do nosso setor financeiro.'], [{ label: 'Já passou de 48 horas', go: ticket[0].go, main: true }, ...supDone()]);
  if (o.status === 'pending') return supSay('Esse pedido ainda está com o bar, esperando a entrega. Se o garçom não encontrar a pessoa, ele marca "não encontrado" e o estorno entra para análise automaticamente (até 48 horas).', [{ label: 'Faz muito tempo e ninguém entregou', go: ticket[0].go, main: true }, { label: 'Ok, vou aguardar', go: () => supSay('Combinado! Você recebe um aviso assim que o bar atualizar o pedido.', supBack()) }]);
  if (o.status === 'delivered') return supSay(`No sistema essa bebida aparece como entregue${o.deliveredAt ? ' em ' + fmtDate(o.deliveredAt) : ''}. Se ela não chegou de verdade, eu abro um chamado para o nosso setor financeiro analisar junto com o bar.`, ticket.concat(supBack()));
  supSay('Esse pagamento não foi concluído, então nada foi cobrado.', [{ label: 'Mas apareceu cobrança', go: ticket[0].go }, ...supDone()]);
}

/* ---------- denúncias ---------- */
const REASONS_PERSON = ['Assédio ou insistência', 'Ofensas ou ameaças', 'Perfil falso', 'Parece menor de idade', 'Fotos ou conteúdo impróprio', 'Outro motivo'];
const REASONS_VENUE = ['Cobrança errada', 'Não entregou a bebida', 'Atendimento ou segurança', 'Vendeu álcool para menor', 'Outro motivo'];
async function supReportPerson() {
  SUP.log.push({ me: false, html: supText('Sinto muito que isso aconteceu. Se você estiver em perigo agora, ligue 190 ou procure a segurança do bar.') });
  const list = await supLoad(() => rpc('social.matches'));
  if (!list) return;
  const people = list.map(m => ({ label: m.person.name, go: () => supPersonReason({ id: m.person.id, name: m.person.name }) }));
  supSay(people.length ? 'Quem você quer denunciar?' : 'Você não tem matches abertos agora. Me conta quem é a pessoa:', people.concat([{ label: people.length ? 'Não está na lista' : 'Descrever a pessoa', go: () => supPersonReason(null) }, ...supBack()]));
}
function supPersonReason(person) {
  supSay('Qual foi o problema?', REASONS_PERSON.map(r => ({ label: r, go: () => supPersonDetails(person, r) })).concat(supBack()));
}
function supPersonDetails(person, reason) {
  const ask = person ? `Conte o que aconteceu com ${person.name}. Quanto mais detalhe, mais rápida a análise.` : 'Descreva a pessoa (nome que aparecia no app, bar e horário) e o que aconteceu.';
  supSay(ask, [], async text => {
    const r = await supLoad(() => person ? rpc('social.report', { targetId: person.id, reason, details: text }) : rpc('support.create', { category: 'person_report', summary: 'Denúncia: ' + reason, details: text }));
    if (!r) return;
    const after = ['Denúncia registrada. Nossa equipe vai analisar em até 24 horas' + (person ? ', lendo a conversa de vocês.' : '.'), 'Se a denúncia for confirmada, a pessoa recebe um aviso e a conta dela pode ser suspensa. O resultado chega para você em Avisos.'];
    supSay(after, person ? [{ label: `Bloquear ${person.name}`, go: () => supBlock(person), main: true }, { label: 'Dicas de segurança', go: supSafety }, ...supBack()] : [{ label: 'Dicas de segurança', go: supSafety }, ...supBack()]);
  }, 'Descreva o que aconteceu…');
}
async function supBlock(person) {
  const r = await supLoad(() => rpc('social.block', { targetId: person.id }));
  if (!r) return;
  if (view === 'matches' || view === 'home') renderView(view);
  supSay(`${person.name} foi bloqueado(a): vocês não se veem mais no app.`, supBack());
}
async function supReportVenue() {
  const list = await supLoad(() => rpc('venue.list'));
  if (!list) return;
  supSay('Qual bar?', list.slice(0, 12).map(v => ({ label: v.name, go: () => supVenueReason(v) })).concat([{ label: 'Outro bar', go: () => supVenueReason(null) }, ...supBack()]));
}
function supVenueReason(v) {
  supSay('Qual foi o problema?', REASONS_VENUE.map(r => ({ label: r, go: () => supTicketAsk('venue_report', `${v ? v.name : 'Bar'}: ${r}`, v ? 'Conte o que aconteceu, com dia e horário.' : 'Qual é o bar? Conte também o que aconteceu, com dia e horário.', v ? v.id : '') })).concat(supBack()));
}

/* ---------- respostas prontas ---------- */
function supCheckin() {
  supSay('O que está acontecendo?', [
    { label: 'O QR Code não funciona', go: () => supSay('Abra a câmera do celular e aponte para o QR Code do bar: ele abre o LOCALMATCH’S já no bar certo. Se pedir login, entre que o check-in continua sozinho.', supDone()) },
    { label: 'Diz que estou longe do bar', go: () => supSay('O check-in só vale perto do bar (até uns 150 metros). Ative a localização precisa do celular e permita a localização para o navegador. Em lugar fechado o GPS pode errar: chegue perto da entrada e tente de novo.', supDone()) },
    { label: 'Quanto tempo dura o check-in?', go: () => supSay('O check-in dura 6 horas ou até você sair do bar pelo app. Quando você sai, seu perfil some da lista das pessoas de lá.', supDone()) },
    { label: 'Não aparece ninguém', go: () => supSay('Só aparecem pessoas que fizeram check-in no mesmo bar e combinam com suas preferências (idade e interesse, em Perfil). Quem você já avaliou não aparece de novo.', supDone()) },
    ...supBack()]);
}
function supMatch() {
  supSay('Sobre o quê?', [
    { label: 'Como funciona o match?', go: () => supSay('Quando duas pessoas se curtem no mesmo bar, abre um chat de 30 minutos para vocês se encontrarem lá mesmo.', supDone()) },
    { label: 'O chat sumiu', go: () => supSay('O chat fica aberto por 30 minutos depois do match e depois fecha, para proteger os dois. Se você bloqueou a pessoa ou ela bloqueou você, a conversa também some.', supDone()) },
    { label: 'O que é Super Match?', go: () => supSay('O Super Match avisa a pessoa que você curtiu muito e coloca seu perfil em destaque. Os créditos ficam em Perfil → Super Match.', supDone()) },
    { label: 'Comprei Super Match e não caiu', go: supCredits },
    ...supBack()]);
}
function supAccount() {
  supSay('O que você precisa?', [
    { label: 'Esqueci minha senha', go: () => supSay('Saia da conta e, na tela de entrar, toque em "Esqueci minha senha". Enviamos um código para o seu e-mail.', supDone()) },
    { label: 'Trocar foto ou dados', go: () => supSay('Vá em Perfil e edite seus dados e sua foto.', [{ label: 'Abrir Perfil', go: () => { supClose(); renderView('profile'); }, main: true }, ...supBack()]) },
    { label: 'Excluir minha conta', go: () => supSay('Em Perfil → Excluir conta. Seus dados pessoais são apagados, como manda a LGPD.', [{ label: 'Abrir Perfil', go: () => { supClose(); renderView('profile'); } }, ...supBack()]) },
    { label: 'Recebi um aviso da equipe', go: () => supSay('A equipe manda um aviso quando confirma uma denúncia sobre a conta. Se acontecer de novo, a conta é suspensa.', [{ label: 'Acho que foi um erro', go: () => supTicketAsk('appeal', 'Contestação de aviso', 'Explique por que você acha que o aviso foi um erro.') }, ...supBack()]) },
    ...supBack()]);
}
function supSafety() {
  supSay(['Para curtir com segurança:', '• Converse e se encontre dentro do bar.\n• Não recomendamos sair do local com alguém que você acabou de conhecer pelo app. Se for sair, avise um amigo e vá por conta própria.\n• Nunca envie dinheiro, senhas ou documentos.\n• Cada pessoa é responsável pelas próprias escolhas: o LOCALMATCH’S só conecta quem está no mesmo bar.\n• Se algo te incomodar, bloqueie e denuncie. A equipe analisa em até 24 horas.'], [{ label: 'Denunciar uma pessoa', go: supReportPerson }, ...supBack()]);
}
function supOwner() {
  supSay('Legal! Como posso ajudar?', [
    { label: 'Quero colocar meu bar no app', go: () => supSay('Toque em Perfil → Tenho um bar e preencha os dados. A equipe aprova e libera o painel com QR Code, cardápio e link do garçom. Os 3 primeiros meses não têm mensalidade.', [{ label: 'Abrir o cadastro', go: () => { supClose(); renderView('bar'); }, main: true }, { label: 'Falar com a equipe', go: () => supTicketAsk('partner', 'Quer cadastrar o bar', 'Qual é o nome e a cidade do bar? Deixe também um telefone, se quiser.') }, ...supBack()]) },
    { label: 'Repasse e pagamentos do bar', go: supOwnerMoney }, { label: 'Garçom e pedidos', go: supOwnerWaiter }, ...supBack()]);
}
function supOwnerMoney() {
  supSay(['Como funciona o dinheiro:', '• Pago no app (Pix ou cartão): repassamos ao bar toda semana o preço cheio do seu cardápio.\n• Pago no caixa: o dinheiro fica com o bar, e o bar repassa semanalmente a taxa da plataforma.\n• O cliente paga o preço do bar + a taxa: 15% sobre os primeiros R$ 25, 10% sobre o que passa de R$ 25 até R$ 100 e 5% sobre o que passa de R$ 100. O bar nunca perde nada.', 'Os valores aparecem no relatório semanal.'], [
    { label: 'O repasse não caiu', go: () => supTicketAsk('finance', 'Repasse ao bar não recebido', 'Qual semana e qual valor você esperava?') }, ...supDone()]);
}
function supOwnerWaiter() {
  supSay('No Painel, gere o link do garçom e abra no celular dele. Os pedidos aparecem na hora; ele marca "Entregue" ou "Não encontrado". Se marcar "Não encontrado" numa bebida paga no app, o cliente recebe o estorno.', supDone());
}
async function supMine() {
  const list = await supLoad(() => rpc('support.mine'));
  if (!list) return;
  if (!list.length) return supSay('Você ainda não abriu nenhum chamado.', supBack());
  const ST = { open: 'aguardando a equipe', answered: 'respondido', closed: 'encerrado' };
  supSay(list.slice(0, 6).map(t => `#${String(t.id).slice(0, 6).toUpperCase()} · ${t.categoryLabel} · ${ST[t.status] || t.status}\n${t.summary}${t.reply ? '\nResposta da equipe: ' + t.reply : ''}`), supBack());
}

/* ---------- chamado para a equipe ---------- */
function supTicketAsk(category, summary, ask, refId = '') {
  const send = async details => {
    const r = await supLoad(() => rpc('support.create', { category, summary, details, refId }));
    if (!r) return;
    const n = '#' + String(r.id).slice(0, 6).toUpperCase();
    const lines = [r.duplicate ? `Você já tem um chamado aberto sobre isso (${n}). A equipe já está vendo.` : `Pronto! Abri o chamado ${n} para a nossa equipe.`, `A resposta chega aqui e em Avisos em até ${r.etaHours || 24} horas.`];
    if (category === 'finance') lines.push('Se for estorno, o valor pode levar até 48 horas para voltar depois da análise do nosso setor financeiro.');
    supSay(lines, supBack());
  };
  supSay(ask, [{ label: 'Enviar sem detalhes', go: () => send('') }, ...supBack()], send, 'Escreva os detalhes…');
}

/* ---------- texto livre: entende palavras-chave ---------- */
function supRoute(text) {
  const t = supNorm(text);
  const has = re => re.test(t);
  if (has(/super ?(match|like)|credito/) && has(/pag|compr|cobr|caiu|nao veio/)) return supCredits();
  if (has(/estorn|reembols|devolv|devoluc|cobra|cobrad|pagu|pagamento|\bpix\b|cartao|dinheiro|repasse|valor/)) { SUP.log.push({ me: false, html: 'Entendi, é sobre pagamento.' }); return supFinance(); }
  if (has(/assedi|abus|ameac|agred|violen|perfil falso|\bfake\b|menor de idade|ofend|ofens|xing|importun|persegu|nude|tarad/)) { SUP.log.push({ me: false, html: 'Entendi. Vamos registrar uma denúncia.' }); return supReportPerson(); }
  if (has(/denunc|reclam|problema|golpe/) && has(/\bbar\b|estabelecimento|garcom|balcao|seguranca do/)) return supReportVenue();
  if (has(/denunc/)) return supSay('Você quer denunciar uma pessoa ou um bar?', [{ label: 'Uma pessoa', go: supReportPerson, main: true }, { label: 'Um bar', go: supReportVenue }, ...supBack()]);
  if (has(/\bqr\b|check.?in|localiza|\bgps\b|longe|distanc/)) return supCheckin();
  if (has(/super ?(match|like)|credito/)) return supMatch();
  if (has(/match|curti|\bchat\b|conversa/)) return supMatch();
  if (has(/senha|login|entrar|excluir|apagar|deletar|\bfoto\b|perfil|e-?mail|aviso|suspens|bloquead/)) return supAccount();
  if (has(/segur|perigo|sair com|encontro|medo/)) return supSafety();
  if (has(/\bdono\b|meu bar|parceri|cardapio|garcom|cadastrar (o|meu) bar/)) return supOwner();
  if (has(/^(oi|ola|opa|e ai|bom dia|boa tarde|boa noite|ajuda|menu)\b/)) return supMenu();
  supSay('Não entendi direito. Pode escolher um dos assuntos?', [
    { label: 'Pagamento de bebida', go: supFinance }, { label: 'Denunciar uma pessoa', go: supReportPerson }, { label: 'Denunciar um bar', go: supReportVenue },
    { label: 'Check-in e QR Code', go: supCheckin }, { label: 'Match e Super Match', go: supMatch }, { label: 'Minha conta', go: supAccount }]);
}
document.addEventListener('click', e => { if (e.target.closest('[data-sup-open]')) { e.preventDefault(); e.stopPropagation(); supOpen(); } }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && supPanel() && !supPanel().hidden) supClose(); });

})();
