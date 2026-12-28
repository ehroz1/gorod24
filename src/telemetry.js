/*
 * Журнал для админки: действия, активное время, ошибки, отзывы, объявления.
 *
 * Что пишем (только факты, без текстов постов и фото):
 *   track(type, data) — событие в очередь (localStorage, переживает
 *   перезагрузку), раз в FLUSH_MS или при уходе со страницы уходит пачкой
 *   в g24_log. Типы: open, project_home, project_create, project_open,
 *   magic, photos, export, export_fail, bg_removed, load_error, active.
 *   «active» — раз в ACTIVE_STEP_MS, если вкладка видна и человек что-то
 *   делал за последние ACTIVE_STEP_MS: из них админка считает активное
 *   время (×5 минут) и тепловую карту часов.
 *
 * Хлебные крошки (crumb) — последние CRUMBS_MAX шагов: нажатия кнопок,
 * сообщения say(), события. Уходят только вместе с ошибкой или отчётом.
 *
 * Ошибки: window.onerror / unhandledrejection / captureError() → g24_error
 * (одинаковые за сеанс — одной строкой со счётчиком) + плашка «Что-то
 * пошло не так» с кнопкой «Отправить отчёт» (openFeedback).
 *
 * Объявления и «Что нового» (g24_news_list): после старта показываем те,
 * что ещё не видели на этом устройстве (NEWS_SEEN_KEY).
 */

const QUEUE_KEY = 'g24.queue.v1';
const DEVICE_KEY = 'g24.device.v1';
const NEWS_SEEN_KEY = 'g24.news.seen.v1';
const FLUSH_MS = 30 * 1000;
const ACTIVE_STEP_MS = 5 * 60 * 1000;
const CRUMBS_MAX = 40;
const ERR_TOAST_GAP_MS = 60 * 1000;

const tel = { queue: null, busy: false, lastInput: Date.now(), lastActive: 0, sentErrors: new Map(), recentErrors: [], toastAt: 0 };
const crumbs = [];

/* ---------------------------------------------------------- устройство */

function deviceId() {
  let id = lsGet(DEVICE_KEY);
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)).slice(0, 36);
    lsSet(DEVICE_KEY, id);
  }
  return id;
}

/* «iPhone · Safari · приложение» — для списка устройств */
function describeDevice() {
  const ua = navigator.userAgent || '';
  const os = /iPhone/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad'
    : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/.test(ua) ? 'Mac'
    : /CrOS/.test(ua) ? 'Chromebook'
    : /Linux/.test(ua) ? 'Linux' : 'Устройство';
  const br = /YaBrowser/.test(ua) ? 'Яндекс Браузер'
    : /Edg\//.test(ua) ? 'Edge'
    : /OPR\//.test(ua) ? 'Opera'
    : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /CriOS|Chrome\//.test(ua) ? 'Chrome'
    : /Safari/.test(ua) ? 'Safari' : 'браузер';
  const app = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone;
  return os + ' · ' + br + (app ? ' · приложение' : '');
}

function deviceInfo() {
  return { id: deviceId(), ua: (navigator.userAgent || '').slice(0, 400), platform: describeDevice(), build: BUILD_ID };
}

/* ---------------------------------------------------------- крошки и события */

function crumb(kind, text) {
  crumbs.push({ t: Date.now(), k: kind, m: String(text).slice(0, 200) });
  if (crumbs.length > CRUMBS_MAX) crumbs.shift();
}

function queue() {
  if (!tel.queue) tel.queue = lsGet(QUEUE_KEY) || [];
  return tel.queue;
}

function track(type, data) {
  try {
    crumb('event', type + (data ? ' ' + JSON.stringify(data).slice(0, 120) : ''));
    const q = queue();
    q.push(data ? { t: Date.now(), type, data } : { t: Date.now(), type });
    if (q.length > 500) q.splice(0, q.length - 500);
    lsSet(QUEUE_KEY, q);
    if (q.length >= 20) flushEvents();
  } catch (e) { /* журнал не должен ломать работу */ }
}

async function flushEvents() {
  const q = queue();
  if (tel.busy || !q.length || !auth.me || !auth.me.email || !navigator.onLine) return;
  tel.busy = true;
  const batch = q.slice(0, 200);
  try {
    await rpc('g24_log', { p_events: batch, p_device: deviceId(), p_build: BUILD_ID });
    q.splice(0, batch.length);
  } catch (e) {
    // нет сети — попробуем позже; сервер отверг — выбрасываем, чтобы не застрять
    if (!(e instanceof NetError) && e.status !== 401) q.splice(0, batch.length);
  } finally {
    lsSet(QUEUE_KEY, q);
    tel.busy = false;
  }
}

/* Уходим со страницы: отправляем без ожидания (keepalive), если токен свежий. */
function flushOnHide() {
  const q = queue();
  const s = auth.session;
  if (!q.length || !s || s.expires_at - 30 < Date.now() / 1000) return;
  const batch = q.slice(0, 200);
  try {
    fetch(SUPA_URL + '/rest/v1/rpc/g24_log', {
      method: 'POST', keepalive: true,
      headers: { apikey: SUPA_KEY, 'Content-Type': 'application/json', Authorization: 'Bearer ' + s.access_token },
      body: JSON.stringify({ p_events: batch, p_device: deviceId(), p_build: BUILD_ID }),
    }).catch(() => {});
    q.splice(0, batch.length);
    lsSet(QUEUE_KEY, q);
  } catch (e) { /* отправим в следующий раз */ }
}

function tickActive() {
  const now = Date.now();
  if (document.visibilityState !== 'visible') return;
  if (now - tel.lastInput > ACTIVE_STEP_MS) return;
  if (now - tel.lastActive < ACTIVE_STEP_MS) return;
  tel.lastActive = now;
  track('active');
}

function buttonLabel(b) {
  const t = (b.getAttribute('aria-label') || b.title || b.textContent || '').replace(/\s+/g, ' ').trim();
  return t.slice(0, 60);
}

/* ---------------------------------------------------------- ошибки */

function errorFingerprint(message, stack) {
  const line = String(stack || '').split('\n').find(l => /:\d+:\d+/.test(l)) || '';
  const src = String(message).replace(/\d+/g, '#') + '|' + line.replace(/\?[^:]*/, '').replace(/^\s*at\s+/, '').slice(0, 120);
  let hsh = 0;
  for (let i = 0; i < src.length; i++) hsh = (hsh * 31 + src.charCodeAt(i)) | 0;
  return (hsh >>> 0).toString(36) + '-' + String(message).slice(0, 40);
}

const IGNORE_ERRORS = /ResizeObserver loop|^Script error\.?$|AbortError|The user aborted|NotAllowedError: The request is not allowed|cancell?ed/i;

function captureError(err, where = '', { toast = true } = {}) {
  try {
    const message = (err && (err.message || err.reason)) ? String(err.message || err.reason) : String(err);
    if (!message || IGNORE_ERRORS.test(message) || (err && err.name === 'AbortError')) return;
    const stack = err && err.stack ? String(err.stack) : '';
    const fp = errorFingerprint(message, stack);
    crumb('error', message);
    const info = { message: message.slice(0, 1000), stack: stack.slice(0, 6000), where: (where || screenName()).slice(0, 300),
      fingerprint: fp, build: BUILD_ID, device: deviceId(), platform: describeDevice(), at: Date.now() };
    tel.recentErrors.push(info);
    if (tel.recentErrors.length > 10) tel.recentErrors.shift();
    const seen = tel.sentErrors.get(fp);
    if (seen) { seen.count++; } else {
      const rec = { count: 1, info };
      tel.sentErrors.set(fp, rec);
      sendError(info, rec);
    }
    if (toast) errorToast(info);
  } catch (e) { /* сама ловушка не должна падать */ }
}

async function sendError(info, rec) {
  if (!auth.me || !auth.me.email) { rec.pending = info; return; }
  try {
    await rpc('g24_error', { p: { ...info, crumbs: crumbs.slice(-25), count: rec.count } });
    rec.count = 0;
  } catch (e) { rec.pending = info; }
}

/* повторы одной ошибки и неотправленные — раз в минуту одним вызовом на ошибку */
function flushErrors() {
  if (!auth.me || !auth.me.email) return;
  for (const rec of tel.sentErrors.values()) {
    if (rec.pending) { const p = rec.pending; rec.pending = null; sendError(p, rec); }
    else if (rec.count > 0) sendError(rec.info, rec);   // повторы — тем же отпечатком, сервер прибавит
  }
}

function screenName() {
  if (typeof state === 'undefined') return 'старт';
  const s = state.screen || '';
  return s === 'editor' && state.project ? 'редактор · ' + ((RUBRIC_BY_ID[state.project.rubric] || {}).name || '')
    : s === 'home' ? 'проект · ' + ((PROJECTS[state.hubProject] || {}).name || '') : s || 'старт';
}

let errToastEl = null;
function errorToast(info) {
  if (!auth.started || Date.now() - tel.toastAt < ERR_TOAST_GAP_MS) return;
  tel.toastAt = Date.now();
  if (!errToastEl) {
    errToastEl = h('div', { class: 'err-toast', role: 'alert' });
    document.body.append(errToastEl);
  }
  const close = () => { errToastEl.hidden = true; };
  errToastEl.replaceChildren(
    iconSpan('warning'),
    h('span', { class: 'err-toast-text' }, h('b', { text: 'Что-то пошло не так' }), h('span', { text: 'Ошибка уже записана. Расскажите, что делали, — так её быстрее исправят.' })),
    h('button', { type: 'button', class: 'btn btn-sm btn-invert', onclick: () => { close(); openFeedback('problem', info); } }, 'Отправить отчёт'),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Скрыть', onclick: close }, iconSpan('x')));
  errToastEl.hidden = false;
  clearTimeout(errToastEl._t);
  errToastEl._t = setTimeout(close, 15000);
}

/* ---------------------------------------------------------- отзывы */

function openFeedback(kind = 'idea', error = null) {
  let current = kind;
  const area = h('textarea', { class: 'textarea fb-text', rows: 5, maxlength: 5000 });
  const logs = h('input', { type: 'checkbox', checked: true });
  const logsRow = h('label', { class: 'fb-logs' }, logs,
    h('span', {}, 'Приложить технический журнал', h('span', { class: 'muted', text: ' — последние действия, ошибки, версия и устройство; тексты постов и фото не уходят' })));
  const placeholders = {
    idea: 'Чего не хватает? Что сделать удобнее?',
    problem: 'Что делали, что ожидали и что получилось?',
    other: 'Напишите, что хотите передать',
  };
  const sync = () => {
    area.placeholder = placeholders[current];
    logsRow.hidden = current === 'idea' && !error;
  };
  const msg = h('p', { class: 'sheet-note' });
  const send = h('button', { type: 'button', class: 'btn btn-primary btn-lg btn-block' }, iconSpan('check'), 'Отправить');
  send.addEventListener('click', async () => {
    const text = area.value.trim();
    if (!text && !error) { msg.textContent = 'Напишите пару слов'; area.focus(); return; }
    send.disabled = true;
    msg.textContent = '';
    const withLogs = !logsRow.hidden && logs.checked;
    try {
      await rpc('g24_feedback_send', { p: {
        kind: current, text, device: deviceId(), build: BUILD_ID, platform: describeDevice(), where: screenName(),
        crumbs: withLogs ? crumbs.slice() : null,
        errors: withLogs ? (error ? [error] : []).concat(tel.recentErrors.filter(e => e !== error).slice(-5)) : null,
      } });
      closeSheet();
      say('Спасибо! Отправлено администратору');
    } catch (e) {
      msg.textContent = e instanceof NetError ? 'Нет интернета — попробуйте позже' : 'Не получилось: ' + e.message;
      send.disabled = false;
    }
  });
  const seg = segControl([['idea', 'Идея'], ['problem', 'Проблема'], ['other', 'Другое']], current,
    v => { current = v; sync(); }, 'Что это');
  sync();
  openSheet(error ? 'Отчёт об ошибке' : 'Идея или проблема', h('div', {},
    h('div', { class: 'sheet-group' }, seg),
    error ? h('div', { class: 'sheet-group fb-error' }, h('b', { text: 'Ошибка: ' }), error.message) : null,
    h('div', { class: 'sheet-group' }, area, logsRow),
    h('div', { class: 'sheet-group' }, send, msg)), null, { x: true });
  setTimeout(() => area.focus(), 60);
}

/* ---------------------------------------------------------- объявления */

async function showNews() {
  let list;
  try { list = await rpc('g24_news_list'); } catch (e) { return; }
  if (!Array.isArray(list) || !list.length) return;
  const seen = new Set(lsGet(NEWS_SEEN_KEY) || []);
  // первый вход на устройстве: старые новости (старше недели) не показываем
  const first = !lsGet(NEWS_SEEN_KEY);
  const fresh = list.filter(n => !seen.has(n.id) && !(first && Date.now() - Date.parse(n.at) > 7 * 864e5)).slice(0, 5);
  if (!fresh.length) { if (first) lsSet(NEWS_SEEN_KEY, list.map(n => n.id)); return; }
  const markSeen = () => lsSet(NEWS_SEEN_KEY, [...new Set([...seen, ...list.map(n => n.id)])].slice(-200));
  const show = () => {
    if (!el.sheet.hidden || state.screen === 'editor' && document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName)) {
      setTimeout(show, 4000);
      return;
    }
    const allUpdates = fresh.every(n => n.kind === 'update');
    openSheet(allUpdates ? 'Что нового' : 'Объявление', h('div', {},
      h('div', { class: 'news-hero' },
        h('span', { class: 'news-icon' }, iconSpan(allUpdates ? 'sparkle' : 'megaphone')),
        iconBtn('x', 'Закрыть', closeSheet)),
      h('div', { class: 'news' },
        ...fresh.map(n => h('article', { class: 'news-item ' + n.kind },
          h('div', { class: 'news-meta' },
            h('span', { class: 'news-chip', text: (n.kind === 'update' ? 'Что нового' : 'Объявление') + ' · ' +
              new Date(n.at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) })),
          n.title ? h('h4', { text: n.title }) : null,
          h('p', { text: n.body }))),
        h('button', { type: 'button', class: 'btn btn-lg btn-block', onclick: closeSheet }, 'Понятно'))), markSeen, { cls: 'news-card' });
  };
  setTimeout(show, 1200);
}

/* ---------------------------------------------------------- запуск */

function telemetryStart() {
  track('open', { screen: (typeof state !== 'undefined' && state.screen) || '' });
  flushEvents();
  flushErrors();
  setInterval(() => { tickActive(); flushEvents(); flushErrors(); }, FLUSH_MS);
  const touch = () => { tel.lastInput = Date.now(); };
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(t => window.addEventListener(t, touch, { passive: true, capture: true }));
  tickActive();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushOnHide();
    else tickActive();
  });
  window.addEventListener('pagehide', flushOnHide);
  showNews();
  uiStart();
}

/* Ловушки ставим сразу — ошибки старта тоже попадут в журнал (уйдут после входа). */
window.addEventListener('error', e => {
  if (e && e.target && e.target !== window) return;   // не загрузилась картинка и т. п.
  captureError(e.error || e.message, e.filename ? `${(e.filename || '').split('/').pop()}:${e.lineno}` : '');
});
window.addEventListener('unhandledrejection', e => captureError(e.reason || 'Promise rejected', 'promise'));
document.addEventListener('click', e => {
  const b = e.target && e.target.closest && e.target.closest('button, a, [role=button]');
  if (b) crumb('tap', buttonLabel(b) || b.id || b.className);
}, true);
