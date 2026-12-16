/*
 * Вход по Google и список доступа.
 *
 * Конструктор открывается только тем, чей Google-адрес есть в таблице
 * public.g24_access в Supabase (проект atlas). Проверка — на сервере:
 * функция g24_me() смотрит адрес из токена Google-входа, в обход её
 * список не прочитать и не поменять (RLS, функции security definer).
 * Админка (кнопка «Доступ» на главном экране) — только для строк с
 * is_admin; добавлять и убирать коллег можно только через функции
 * g24_add / g24_remove, которые сами проверяют, что зовёт админ.
 *
 * Без supabase-js: вход — PKCE-поток GoTrue (redirect на Google, назад с
 * ?code=, обмен на токены), запросы — обычный fetch. Сессия лежит в
 * localStorage, обновляется refresh-токеном.
 *
 * Офлайн: если сети нет, а этот же адрес подтверждён не раньше
 * OFFLINE_DAYS назад, приложение открывается (оно и так работает без
 * сети). При каждом запуске с сетью и раз в RECHECK_MS доступ
 * проверяется заново — удалённого из списка выкинет на экран входа.
 */

const SUPA_URL = 'https://uqfsxipvbccporjtsfoi.supabase.co';
const SUPA_KEY = 'sb_publishable_RWIWeSUBKWz4dGs35_b96w_pAT-HjV9';
const AUTH_KEY = 'g24.auth.v1';        // {access_token, refresh_token, expires_at}
const ACCESS_KEY = 'g24.access.v1';    // {email, name, admin, checked}
const VERIFIER_KEY = 'g24.pkce.v1';
const OFFLINE_DAYS = 14;
const ACCESS_CONTACT = 'hhrrzz1';   // Telegram — у кого просить доступ
const RECHECK_MS = 10 * 60 * 1000;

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

/* Свежий access-токен; null — сессии нет или она отозвана. NetError — нет сети. */
async function accessToken() {
  const s = auth.session || lsGet(AUTH_KEY);
  if (!s || !s.refresh_token) return null;
  auth.session = s;
  if (s.expires_at - 60 > Date.now() / 1000) return s.access_token;
  try {
    saveSession(await supa('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: s.refresh_token } }));
    return auth.session.access_token;
  } catch (e) {
    if (e instanceof NetError) throw e;
    dropSession();
    return null;
  }
}

async function rpc(name, args = {}) {
  const token = await accessToken();
  if (!token) { const e = new Error('Войдите заново'); e.status = 401; throw e; }
  return supa('/rest/v1/rpc/' + name, { body: args, token });
}

/* ---------------------------------------------------------- вход / выход */

async function signInWithGoogle() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  lsSet(VERIFIER_KEY, verifier);
  const back = location.origin + location.pathname;
  const q = new URLSearchParams({
    provider: 'google',
    redirect_to: back,
    code_challenge: b64url(digest),
    code_challenge_method: 's256',
    prompt: 'select_account',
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
    return e instanceof NetError ? 'Нет интернета — не удалось войти' : 'Не удалось войти: ' + e.message;
  }
}

async function signOut() {
  const token = auth.session && auth.session.access_token;
  if (typeof state !== 'undefined' && state.project && typeof saveProject === 'function') saveProject();
  dropSession();
  if (token) supa('/auth/v1/logout', { token }).catch(() => {});
  showGate('signin');
}

function confirmSignOut() {
  if (confirm('Выйти из аккаунта? Черновики останутся в этом браузере.')) signOut();
}

/* ---------------------------------------------------------- проверка доступа */

/* 'ok' | 'denied' | 'signin' | 'offline' */
async function checkAccess() {
  let me;
  try {
    me = await rpc('g24_me');
  } catch (e) {
    if (e instanceof NetError) {
      const cached = lsGet(ACCESS_KEY);
      const fresh = cached && Date.now() - cached.checked < OFFLINE_DAYS * 864e5;
      if (fresh && (auth.session || lsGet(AUTH_KEY))) { auth.me = cached; return 'ok'; }
      return 'offline';
    }
    if (e.status === 401 || e.status === 403) { dropSession(); return 'signin'; }
    throw e;
  }
  auth.lastCheck = Date.now();
  if (!me || !me.allowed) {
    auth.me = { email: me && me.email };
    lsSet(ACCESS_KEY, null);
    return 'denied';
  }
  auth.me = { email: me.email, name: me.name, admin: !!me.admin, checked: Date.now() };
  lsSet(ACCESS_KEY, auth.me);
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

function showGate(mode, detail = '') {
  const g = gateEls();
  g.gate.hidden = false;
  document.documentElement.classList.add('gated');
  if (auth.started && typeof closeSheet === 'function') closeSheet();
  const email = auth.me && auth.me.email;
  const signIn = gateButton('btn-primary btn-lg btn-block', 'google', 'Войти через Google', e => {
    e.currentTarget.disabled = true;
    signInWithGoogle().catch(err => showGate('signin', 'Не получилось: ' + err.message));
  });
  const other = gateButton('btn-outline btn-lg btn-block', 'sign-out', 'Войти другим аккаунтом', () => {
    dropSession();
    signInWithGoogle();
  });
  const ask = document.createElement('a');
  ask.className = 'gate-ask';
  ask.href = 'https://t.me/' + ACCESS_CONTACT;
  ask.target = '_blank';
  ask.rel = 'noopener';
  ask.textContent = 'Запросить доступ @' + ACCESS_CONTACT;
  const retry = gateButton('btn-outline btn-lg btn-block', 'arrow-clockwise', 'Проверить ещё раз', () => runGate());
  const texts = {
    checking: 'Проверяем доступ…',
    signin: 'Войдите через Google, чтобы открыть конструктор.',
    denied: (email ? `У адреса ${email} нет доступа. ` : 'Нет доступа. ')
      + 'Попросите доступ — вас добавят в список.',
    offline: 'Нет интернета. Чтобы проверить доступ, нужно подключение — потом можно работать и офлайн.',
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
    signin: [signIn, ask],
    denied: [other, ask],
    offline: [retry],
    error: [retry, other],
  }[mode] || [signIn];
  g.actions.replaceChildren(...acts);
}

function hideGate() {
  gateEls().gate.hidden = true;
  document.documentElement.classList.remove('gated');
  syncAccountButtons();
}

function syncAccountButtons() {
  const admin = document.getElementById('btnAdmin');
  const out = document.getElementById('btnSignOut');
  if (admin) admin.hidden = !(auth.me && auth.me.admin);
  if (out) out.title = auth.me && auth.me.email ? `Выйти (${auth.me.email})` : 'Выйти';
}

let gateStart = null;
async function runGate() {
  showGate('checking');
  const err = await finishRedirect();
  if (err) { showGate('signin', err); return; }
  let status;
  try {
    status = await checkAccess();
  } catch (e) {
    showGate('error', e.message);
    return;
  }
  if (status !== 'ok') { showGate(status); return; }
  hideGate();
  if (!auth.started) {
    auth.started = true;
    wireAccount();
    await gateStart();
  }
}

/* Повторная проверка, пока приложение открыто: удалённого из списка — на выход. */
async function recheck() {
  if (!auth.started || document.visibilityState !== 'visible') return;
  if (Date.now() - auth.lastCheck < RECHECK_MS / 2) return;
  let status;
  try { status = await checkAccess(); } catch (e) { return; }
  if (status === 'denied' || status === 'signin') {
    if (typeof state !== 'undefined' && state.project && typeof saveProject === 'function') saveProject();
    showGate(status);
  } else if (status === 'ok') {
    syncAccountButtons();
  }
}

function wireAccount() {
  const out = document.getElementById('btnSignOut');
  const admin = document.getElementById('btnAdmin');
  if (out) out.addEventListener('click', confirmSignOut);
  if (admin) admin.addEventListener('click', openAdmin);
  syncAccountButtons();
  setInterval(recheck, RECHECK_MS);
  document.addEventListener('visibilitychange', recheck);
}

/* ---------------------------------------------------------- админка */

function fmtSeen(ts) {
  if (!ts) return 'ещё не входил(а)';
  const d = new Date(ts);
  const days = Math.floor((Date.now() - d) / 864e5);
  if (days < 1) return 'был(а) сегодня';
  if (days < 2) return 'был(а) вчера';
  return 'был(а) ' + d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: days > 300 ? 'numeric' : undefined });
}

function openAdmin() {
  const list = h('div', { class: 'acc-list' }, h('p', { class: 'muted', text: 'Загружаем…' }));
  const email = h('input', { class: 'input', type: 'email', placeholder: 'colleague@gmail.com',
    autocomplete: 'off', autocapitalize: 'off', spellcheck: false, inputmode: 'email', required: true });
  const name = h('input', { class: 'input', type: 'text', placeholder: 'Имя (необязательно)', autocomplete: 'off' });
  const msg = h('p', { class: 'sheet-note' });
  const add = h('button', { type: 'submit', class: 'btn btn-primary' }, iconSpan('plus'), 'Добавить');
  const form = h('form', { class: 'acc-form', novalidate: true,
    onsubmit: async e => {
      e.preventDefault();
      const value = email.value.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) { msg.textContent = 'Проверьте адрес почты'; email.focus(); return; }
      add.disabled = true;
      msg.textContent = '';
      try {
        await rpc('g24_add', { p_email: value, p_name: name.value.trim() });
        email.value = '';
        name.value = '';
        msg.textContent = `Готово: ${value} может входить.`;
        await load();
      } catch (err) {
        msg.textContent = err instanceof NetError ? 'Нет интернета' : 'Не получилось: ' + err.message;
      } finally {
        add.disabled = false;
      }
    } },
    h('div', { class: 'acc-inputs' }, email, name), add);

  async function remove(row) {
    if (!confirm(`Закрыть доступ для ${row.email}? Человек не сможет открыть конструктор.`)) return;
    try {
      await rpc('g24_remove', { p_email: row.email });
      msg.textContent = `${row.email} больше не может входить.`;
      await load();
    } catch (err) {
      msg.textContent = err instanceof NetError ? 'Нет интернета' : 'Не получилось: ' + err.message;
    }
  }

  async function load() {
    let rows;
    try {
      rows = await rpc('g24_list');
    } catch (err) {
      list.replaceChildren(h('p', { class: 'muted', text: err instanceof NetError ? 'Нет интернета' : 'Не удалось загрузить: ' + err.message }));
      return;
    }
    count.textContent = rows.length ? String(rows.length) : '';
    list.replaceChildren(...rows.map(row => h('div', { class: 'acc-row' },
      h('div', { class: 'acc-who' },
        h('b', { text: row.name || row.email }),
        h('span', { class: 'muted', text: (row.name ? row.email + ' · ' : '') + (row.is_admin ? 'администратор' : fmtSeen(row.last_seen)) })),
      row.is_admin ? null
        : h('button', { type: 'button', class: 'icon-btn acc-del', title: 'Убрать доступ', 'aria-label': 'Убрать доступ ' + row.email,
          onclick: () => remove(row) }, iconSpan('trash')))));
  }

  const count = h('span', { class: 'acc-count' });
  openSheet('Доступ коллег', h('div', { class: 'acc' },
    h('div', { class: 'sheet-group' },
      h('h4', { text: 'Добавить по Google-почте' }),
      form, msg),
    h('div', { class: 'sheet-group' },
      h('h4', {}, 'Кто может входить ', count),
      list,
      h('p', { class: 'sheet-note', text: 'Убрали человека из списка — при следующем открытии (или в течение 10 минут, если конструктор открыт) он увидит экран входа.' }))));
  load();
}

/* ---------------------------------------------------------- запуск */

function authGate(start) {
  gateStart = start;
  // логотип WE media group (как на главном экране), если он вшит в сборку
  const we = typeof partnerSrc === 'function' && partnerSrc('wemedia');
  const logo = document.getElementById('gateLogo');
  if (we && logo) { logo.classList.add('we'); logo.querySelector('img').src = we; }
  runGate();
}

// app.js и этот файл — один <script>: стартуем здесь, когда всё объявлено
authGate(start);
