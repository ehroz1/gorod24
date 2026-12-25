/*
 * Вход по Google и список доступа.
 *
 * Конструктор открывается только тем, чей Google-адрес есть в таблице
 * public.g24_access в Supabase (проект atlas). Проверка — на сервере:
 * функция g24_me() смотрит адрес из токена Google-входа, в обход её
 * список не прочитать и не поменять (RLS, функции security definer).
 * Кого нет в списке (или срок доступа вышел), g24_me записывает в заявки
 * (g24_requests) — админ одобряет их в админке (src/admin.js), а экран
 * входа сам проверяет раз в REQUEST_POLL_MS и открывается, как одобрят.
 *
 * Без supabase-js: вход — PKCE-поток GoTrue (redirect на Google, назад с
 * ?code=, обмен на токены), запросы — обычный fetch. Сессия лежит в
 * localStorage, обновляется refresh-токеном.
 *
 * Офлайн: если сети нет, а этот же адрес подтверждён не раньше
 * OFFLINE_DAYS назад, приложение открывается (оно и так работает без
 * сети). С сетью такой человек тоже не ждёт: конструктор открывается
 * сразу, а доступ проверяется в фоне (при запуске и раз в RECHECK_MS) —
 * удалённого из списка выкинет на экран входа.
 */

const SUPA_URL = 'https://uqfsxipvbccporjtsfoi.supabase.co';
const SUPA_KEY = 'sb_publishable_RWIWeSUBKWz4dGs35_b96w_pAT-HjV9';
const AUTH_KEY = 'g24.auth.v1';        // {access_token, refresh_token, expires_at}
const ACCESS_KEY = 'g24.access.v1';    // {email, name, admin, checked}
const LAST_EMAIL_KEY = 'g24.email.v1';  // последний вошедший адрес — Google не переспрашивает аккаунт
const VERIFIER_KEY = 'g24.pkce.v1';
const OFFLINE_DAYS = 14;
const RECHECK_MS = 10 * 60 * 1000;
const REQUEST_POLL_MS = 20 * 1000;

const auth = { session: null, me: null, started: false, lastCheck: 0 };

/* ---------------------------------------------------------- хранилище */

function lsGet(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
}
function lsSet(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch (e) { /* приватный режим — сессия проживёт до закрытия вкладки */ }
}

/* ---------------------------------------------------------- сеть */

class NetError extends Error {}

async function supa(path, { method = 'POST', body, token } = {}) {
  let res;
  try {
    res = await fetch(SUPA_URL + path, {
      method,
      headers: {
        apikey: SUPA_KEY,
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
  } catch (e) {
    throw new NetError('нет сети');
  }
  // сервер перегружен или лежит — это не отказ: вход не трогаем, повторим позже
  if (res.status >= 500 || res.status === 408 || res.status === 429) {
    throw new NetError('сервер не отвечает (HTTP ' + res.status + ')');
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
  if (!res.ok) {
    const err = new Error((data && (data.message || data.msg || data.error_description || data.error)) || ('HTTP ' + res.status));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function b64url(bytes) {
  let s = '';
  bytes.forEach(b => { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function saveSession(data) {
  auth.session = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
  };
  lsSet(AUTH_KEY, auth.session);
}

function dropSession() {
  auth.session = null;
  auth.me = null;
  lsSet(AUTH_KEY, null);
  lsSet(ACCESS_KEY, null);
}

/*
 * Сессия из памяти или из localStorage — та, что новее: другая вкладка могла
 * уже обменять refresh-токен, а старый сервер второй раз не примет и закроет
 * вход целиком.
 */
function latestSession() {
  const mem = auth.session;
  const saved = lsGet(AUTH_KEY);
  return saved && (!mem || saved.expires_at >= mem.expires_at) ? saved : mem;
}

async function freshToken() {
  const s = latestSession();
  if (!s || !s.refresh_token) return null;
  auth.session = s;
  if (s.expires_at - 60 > Date.now() / 1000) return s.access_token;
  try {
    saveSession(await supa('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: s.refresh_token } }));
    return auth.session.access_token;
  } catch (e) {
    if (![400, 401, 403].includes(e.status)) throw e;
    // пока ждали ответ, токен обменяла другая вкладка (без Web Locks)
    const other = lsGet(AUTH_KEY);
    if (other && other.refresh_token !== s.refresh_token) { auth.session = other; return other.access_token; }
    dropSession();
    return null;
  }
}

/*
 * Свежий access-токен; null — сессии нет или она отозвана. NetError — нет
 * связи с сервером. Обновляем по очереди: и внутри вкладки, и между ними.
 */
let tokenWait = null;
function accessToken() {
  if (!tokenWait) {
    const run = navigator.locks ? navigator.locks.request('g24.auth', freshToken) : freshToken();
    tokenWait = Promise.resolve(run).finally(() => { tokenWait = null; });
  }
  return tokenWait;
}

async function rpc(name, args = {}) {
  const token = await accessToken();
  if (!token) { const e = new Error('Войдите заново'); e.status = 401; throw e; }
  return supa('/rest/v1/rpc/' + name, { body: args, token });
}

/* ---------------------------------------------------------- вход / выход */

/* pick — показать выбор аккаунта; иначе Google сразу берёт прошлый адрес */
async function signInWithGoogle(pick = false) {
  const last = pick ? null : lsGet(LAST_EMAIL_KEY);
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  lsSet(VERIFIER_KEY, verifier);
  const back = location.origin + location.pathname;
  const q = new URLSearchParams({
    provider: 'google',
    redirect_to: back,
    code_challenge: b64url(digest),
    code_challenge_method: 's256',
    ...(last ? { login_hint: last } : { prompt: 'select_account' }),
  });
  location.assign(SUPA_URL + '/auth/v1/authorize?' + q);
}

/* Вернулись от Google: ?code=… → токены. Возвращает текст ошибки или ''. */
async function finishRedirect() {
  const q = new URLSearchParams(location.search);
  const hashQ = new URLSearchParams(location.hash.replace(/^#/, ''));
  const code = q.get('code');
  const error = q.get('error_description') || hashQ.get('error_description') || q.get('error') || hashQ.get('error');
  if (!code && !error) return '';
  history.replaceState(null, '', location.pathname);
  if (error) return 'Google не пустил: ' + error.replace(/\+/g, ' ');
  const verifier = lsGet(VERIFIER_KEY);
  lsSet(VERIFIER_KEY, null);
  if (!verifier) return 'Вход начали в другом окне — нажмите «Войти» ещё раз';
  try {
    saveSession(await supa('/auth/v1/token?grant_type=pkce', { body: { auth_code: code, code_verifier: verifier } }));
    return '';
  } catch (e) {
    return e instanceof NetError ? 'Нет связи с сервером — не удалось войти' : 'Не удалось войти: ' + e.message;
  }
}

async function signOut() {
  const token = auth.session && auth.session.access_token;
  if (typeof state !== 'undefined' && state.project && typeof saveProject === 'function') saveProject();
  dropSession();
  lsSet(LAST_EMAIL_KEY, null);
  if (token) supa('/auth/v1/logout', { token }).catch(() => {});
  showGate('signin');
}

function confirmSignOut() {
  if (confirm('Выйти из аккаунта? Черновики останутся в этом браузере.')) signOut();
}

/* ---------------------------------------------------------- проверка доступа */

/* Доступ, подтверждённый на этом устройстве недавно (и срок не вышел), или null. */
function knownAccess() {
  const me = lsGet(ACCESS_KEY);
  const s = lsGet(AUTH_KEY);
  if (!me || !me.email || !s || !s.refresh_token) return null;
  if (!(Date.now() - me.checked < OFFLINE_DAYS * 864e5)) return null;
  if (me.expires && Date.parse(me.expires) <= Date.now()) return null;
  return me;
}

/* 'ok' | 'request' | 'expired' | 'rejected' | 'signin' | 'offline' */
async function checkAccess() {
  let me;
  try {
    me = await rpc('g24_me', { p_device: deviceInfo() });
  } catch (e) {
    if (e instanceof NetError) {
      const known = knownAccess();
      if (known) { auth.me = known; return 'ok'; }
      return 'offline';
    }
    if (e.status === 401 || e.status === 403) { dropSession(); return 'signin'; }
    throw e;
  }
  auth.lastCheck = Date.now();
  if (!me || !me.allowed) {
    lsSet(ACCESS_KEY, null);
    // сессию закрыли (выход на устройстве из админки) или её нет
    if (!me || me.reason === 'signin') { dropSession(); return 'signin'; }
    auth.me = { email: me.email };
    if (me.status === 'denied') return 'rejected';
    return me.reason === 'expired' ? 'expired' : 'request';
  }
  auth.me = { email: me.email, name: me.name, admin: !!me.admin, expires: me.expires_at, checked: Date.now() };
  auth.badge = me.badge || null;
  lsSet(ACCESS_KEY, auth.me);
  lsSet(LAST_EMAIL_KEY, me.email);
  return 'ok';
}

/* ---------------------------------------------------------- экран входа */

function gateEls() {
  return {
    gate: document.getElementById('gate'),
    text: document.getElementById('gateText'),
    actions: document.getElementById('gateActions'),
  };
}

function gateButton(cls, icon, label, onclick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn ' + cls;
  if (icon) {
    const s = document.createElement('span');
    s.setAttribute('aria-hidden', 'true');
    s.className = 'gate-ico';
    s.innerHTML = (typeof ICONS !== 'undefined' && ICONS[icon]) || '';
    b.append(s);
  }
  b.append(document.createTextNode(label));
  b.addEventListener('click', onclick);
  return b;
}

let gatePoll = null;
function showGate(mode, detail = '') {
  const g = gateEls();
  document.documentElement.classList.remove('known');
  g.gate.hidden = false;
  document.documentElement.classList.add('gated');
  if (auth.started && typeof closeSheet === 'function') closeSheet();
  if (typeof closeAdmin === 'function') closeAdmin();
  const email = auth.me && auth.me.email;
  const signIn = gateButton('btn-primary btn-lg btn-block', 'google', 'Войти через Google', e => {
    e.currentTarget.disabled = true;
    signInWithGoogle().catch(err => showGate('signin', 'Не получилось: ' + err.message));
  });
  const other = gateButton('btn-outline btn-lg btn-block', 'sign-out', 'Войти другим аккаунтом', () => {
    dropSession();
    signInWithGoogle(true).catch(err => showGate('signin', 'Не получилось: ' + err.message));
  });
  const retry = gateButton('btn-outline btn-lg btn-block', 'arrow-clockwise', 'Проверить ещё раз', () => runGate());
  const who = email ? ` (${email})` : '';
  const texts = {
    checking: 'Проверяем доступ…',
    signin: 'Войдите через Google, чтобы открыть конструктор.',
    request: `Запрос на доступ${who} отправлен администратору. Как только его одобрят, конструктор откроется сам — эту страницу можно не закрывать.`,
    expired: `Срок доступа${who} закончился. Запрос на продление отправлен администратору — как только одобрят, конструктор откроется сам.`,
    rejected: `Администратор отклонил запрос на доступ${who}.`,
    offline: 'Нет связи с сервером. Чтобы проверить доступ, нужно подключение — потом можно работать и офлайн.',
    error: 'Не удалось проверить доступ.',
  };
  g.text.textContent = texts[mode] || '';
  if (detail) {
    const p = document.createElement('span');
    p.className = 'gate-err';
    p.textContent = detail;
    g.text.append(document.createElement('br'), p);
  }
  const acts = {
    checking: [],
    signin: lsGet(LAST_EMAIL_KEY) ? [signIn, other] : [signIn],
    request: [retry, other],
    expired: [retry, other],
    rejected: [other],
    offline: [retry],
    error: [retry, other],
  }[mode] || [signIn];
  g.actions.replaceChildren(...acts);
  // ждём одобрения — проверяем сами
  clearInterval(gatePoll);
  gatePoll = (mode === 'request' || mode === 'expired' || mode === 'offline')
    ? setInterval(() => { if (document.visibilityState === 'visible') runGate(true); }, REQUEST_POLL_MS)
    : null;
}

function hideGate() {
  clearInterval(gatePoll);
  gatePoll = null;
  gateEls().gate.hidden = true;
  document.documentElement.classList.remove('gated');
  syncAccountButtons();
}

/* счётчик для админа — на «⋯» (телефон) и на «Профиль» (компьютер) */
function syncAccountButtons() {
  const b = auth.badge || {};
  const admin = Boolean(auth.me && auth.me.admin);
  const n = admin ? (b.requests || 0) + (b.errors || 0) + (b.feedback || 0) : 0;
  for (const id of ['btnMore', 'btnProfile']) {
    const node = document.getElementById(id);
    const dot = node && node.querySelector('.adm-badge');
    if (!dot) continue;
    dot.textContent = n > 99 ? '99+' : String(n);
    dot.hidden = !n;
  }
}

let gateStart = null;
let gateBusy = false;
async function runGate(quiet = false) {
  if (gateBusy) return;
  gateBusy = true;
  try {
    if (!quiet) showGate('checking');
    const err = await finishRedirect();
    if (err) { showGate('signin', err); return; }
    let status;
    try {
      status = await checkAccess();
    } catch (e) {
      if (!quiet) showGate('error', e.message);
      return;
    }
    if (status !== 'ok') {
      // тихая проверка не перерисовывает тот же экран (кнопки не мигают)
      if (!quiet || gateEls().text.dataset.mode !== status) showGate(status);
      gateEls().text.dataset.mode = status;
      return;
    }
    gateEls().text.dataset.mode = '';
    hideGate();
    if (!auth.started) {
      auth.started = true;
      wireAccount();
      await gateStart();
      telemetryStart();
    }
  } finally {
    gateBusy = false;
  }
}

/* Повторная проверка, пока приложение открыто: удалённого из списка — на выход. */
async function recheck() {
  if (!auth.started || document.visibilityState !== 'visible') return;
  if (Date.now() - auth.lastCheck < RECHECK_MS / 2) return;
  let status;
  try { status = await checkAccess(); } catch (e) { return; }
  if (status === 'ok' || status === 'offline') { syncAccountButtons(); return; }
  if (typeof state !== 'undefined' && state.project && typeof saveProject === 'function') saveProject();
  showGate(status);
  gateEls().text.dataset.mode = status;
}

function wireAccount() {
  syncAccountButtons();
  setInterval(recheck, RECHECK_MS);
  document.addEventListener('visibilitychange', recheck);
}

/* ---------------------------------------------------------- запуск */

/* Знакомое устройство: открываемся сразу, сервер спрашиваем в фоне. */
async function openKnown(me) {
  auth.me = me;
  auth.started = true;
  wireAccount();
  try { await gateStart(); } finally { hideGate(); }
  await recheck();
  telemetryStart();
}

function authGate(start) {
  gateStart = start;
  const known = /[?&#](code|error|error_description)=/.test(location.search + location.hash) ? null : knownAccess();
  if (known) { openKnown(known); return; }
  // логотип WE media group (как на главном экране), если он вшит в сборку
  const we = typeof partnerSrc === 'function' && partnerSrc('wemedia');
  const logo = document.getElementById('gateLogo');
  if (we && logo) { logo.classList.add('we'); logo.querySelector('img').src = we; }
  runGate();
}

// app.js, telemetry.js, admin.js и этот файл — один <script>: стартуем здесь, когда всё объявлено
authGate(start);
