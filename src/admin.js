/*
 * Админка — только для строк g24_access.is_admin (сервер проверяет каждую
 * функцию g24_admin_*). Полноэкранный раздел поверх приложения (#admin,
 * создаётся при первом открытии) с вкладками:
 *
 *   Обзор       — активность команды, выгрузки, время до выгрузки,
 *                 тепловая карта часов, дни, рубрики, самые активные
 *   Люди        — список доступа, добавить (со сроком), карточка человека:
 *                 входы, действия, активные часы, устройства («Выйти на
 *                 устройстве»), ошибки, отзывы, срок доступа, удалить
 *   Заявки      — вошли через Google, а в списке нет (или срок вышел)
 *   Ошибки      — автоматически пойманные, с журналом шагов
 *   Отзывы      — «Идея или проблема» и отчёты об ошибках от людей
 *   Объявления  — объявления и «Что нового» (видят все при входе)
 *   Версии      — у кого старая сборка, что не загружалось
 *
 * Время — в часовом поясе браузера админа (Intl), сервер считает в нём же.
 */

const ADMIN_TABS = [
  ['overview', 'Обзор'], ['people', 'Люди'], ['requests', 'Заявки'], ['errors', 'Ошибки'],
  ['feedback', 'Отзывы'], ['news', 'Объявления'], ['health', 'Версии'],
];
const adm = { el: null, body: null, tabs: null, tab: 'overview', person: null, seq: 0 };

function admTz() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) { return 'UTC'; }
}

/* ---------------------------------------------------------- форматирование */

const DOW = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

function fmtWhen(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const now = new Date();
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return 'сегодня ' + time;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'вчера ' + time;
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' }) + ' ' + time;
}

function fmtAgo(ts) {
  if (!ts) return 'не заходил(а)';
  const m = Math.round((Date.now() - Date.parse(ts)) / 60000);
  if (m < 2) return 'только что';
  if (m < 60) return m + ' мин назад';
  if (m < 24 * 60) return Math.round(m / 60) + ' ч назад';
  return fmtWhen(ts);
}

function fmtDay(ts) {
  return new Date(ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

function fmtMin(min) {
  min = Math.round(min || 0);
  if (min < 60) return min + ' мин';
  const hh = Math.floor(min / 60), mm = min % 60;
  return hh + ' ч' + (mm ? ' ' + mm + ' мин' : '');
}

function rubricName(id) { return (typeof RUBRIC_BY_ID !== 'undefined' && RUBRIC_BY_ID[id] && RUBRIC_BY_ID[id].name) || id || '—'; }
function projectName(id) { return (typeof PROJECTS !== 'undefined' && PROJECTS[id] && PROJECTS[id].name) || id || '—'; }

const EXPORT_HOW = { share: 'поделиться', one: 'один слайд', zip: 'ZIP', files: 'файлами' };

function eventLabel(ev) {
  const d = ev.data || {};
  switch (ev.type) {
    case 'login': return 'Вход' + (d.platform ? ' · ' + d.platform : '');
    case 'open': return 'Открыт конструктор';
    case 'project_home': return 'Раздел «' + projectName(d.project) + '»';
    case 'project_create': return 'Новый проект · ' + rubricName(d.rubric);
    case 'project_open': return 'Открыт черновик · ' + rubricName(d.rubric) + (d.slides ? ` · ${d.slides} сл.` : '');
    case 'magic': return 'Карусель из текста · ' + rubricName(d.rubric) + (d.slides ? ` · ${d.slides} сл.` : '');
    case 'photos': return 'Добавлено фото: ' + (d.n || 1) + (d.videos ? ` (видео ${d.videos})` : '');
    case 'export': return `Выгрузка · ${d.slides || 1} сл. · ${EXPORT_HOW[d.how] || d.how || ''}` +
      (d.story ? ' · сторис' : '') + (d.format ? ' · ' + String(d.format).toUpperCase() : '') + (d.rubric ? ' · ' + rubricName(d.rubric) : '');
    case 'export_fail': return 'Выгрузка не удалась · ' + (d.msg || '');
    case 'bg_removed': return 'Убран фон с фото';
    case 'ui_mode': return d.mode === 'new' ? 'Включён новый интерфейс' : 'Возвращён старый интерфейс';
    case 'ui_review': return 'Оценка интерфейса: ' + (d.stars || '?') + ' из 5';
    case 'load_error': return 'Не загрузилось: ' + (d.what || '?') + (d.msg ? ' · ' + d.msg : '');
    default: return ev.type;
  }
}

/* ---------------------------------------------------------- кирпичики */

function admCard(title, ...children) {
  return h('section', { class: 'adm-card' }, title ? h('h3', { text: title }) : null, ...children);
}

function statTile(label, value, sub, onclick) {
  return h(onclick ? 'button' : 'div', { class: 'adm-tile' + (onclick ? ' link' : ''), type: onclick ? 'button' : null, onclick },
    h('span', { class: 'adm-tile-label', text: label }),
    h('b', { class: 'adm-tile-value', text: String(value) }),
    sub ? h('span', { class: 'adm-tile-sub', text: sub }) : null);
}

function admEmpty(text) { return h('p', { class: 'adm-empty', text }); }

function avatar(name, src) {
  if (src) return h('img', { class: 'adm-ava', src, alt: '', referrerpolicy: 'no-referrer', loading: 'lazy' });
  const letter = (name || '?').trim().charAt(0).toUpperCase() || '?';
  return h('span', { class: 'adm-ava', text: letter });
}

function tag(text, kind = '') { return h('span', { class: 'adm-tag ' + kind, text }); }

/* Тепловая карта «день недели × час»: cells = [[isodow 1..7, hour, n], …], n — шаги по 5 минут. */
function heatmap(cells) {
  const grid = Array.from({ length: 7 }, () => new Array(24).fill(0));
  let max = 0;
  for (const [d, hr, n] of cells || []) { grid[d - 1][hr] = n; max = Math.max(max, n); }
  const box = h('div', { class: 'adm-heat' });
  box.append(h('span'));
  for (let hr = 0; hr < 24; hr++) box.append(h('span', { class: 'adm-heat-h', text: hr % 3 === 0 ? String(hr) : '' }));
  grid.forEach((row, d) => {
    box.append(h('span', { class: 'adm-heat-d', text: DOW[d] }));
    row.forEach((n, hr) => {
      const c = h('span', { class: 'adm-heat-c', title: `${DOW[d]}, ${hr}:00–${hr + 1}:00 — ${fmtMin(n * 5)}` });
      if (n) c.style.setProperty('--a', String(0.15 + 0.85 * n / max));
      else c.classList.add('zero');
      box.append(c);
    });
  });
  if (!max) return h('div', {}, box, admEmpty('Пока нет данных — карта заполнится, когда люди поработают в конструкторе.'));
  // самые активные часы — словами
  const sums = new Array(24).fill(0);
  grid.forEach(row => row.forEach((n, hr) => { sums[hr] += n; }));
  const best = sums.map((n, hr) => [n, hr]).sort((a, b) => b[0] - a[0]).slice(0, 3).filter(x => x[0]).map(x => `${x[1]}:00`);
  return h('div', {}, box, h('p', { class: 'adm-note', text: 'Чаще всего работают в ' + best.join(', ') + '. Клетка — сколько активного времени приходится на этот час.' }));
}

/* Столбики по дням: days = [{day, people, active, exports}] */
function dayBars(days, key, label) {
  const max = Math.max(1, ...days.map(d => d[key] || 0));
  const total = days.reduce((s, d) => s + (d[key] || 0), 0);
  const box = h('div', { class: 'adm-bars' }, ...days.map(d => {
    const v = d[key] || 0;
    const dt = new Date(d.day + 'T12:00:00');
    const bar = h('span', { class: 'adm-bar' + (v ? '' : ' zero'), title: `${dt.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', weekday: 'short' })}: ${key === 'active' ? fmtMin(v * 5) : v}` });
    bar.style.setProperty('--h', String(v / max));
    if (dt.getDay() === 1) bar.classList.add('monday');
    return bar;
  }));
  const first = days[0] && new Date(days[0].day + 'T12:00:00');
  return h('div', { class: 'adm-chart' },
    h('div', { class: 'adm-chart-head' }, h('b', { text: label }), h('span', { class: 'muted', text: key === 'active' ? fmtMin(total * 5) : String(total) })),
    box,
    h('div', { class: 'adm-chart-foot muted' }, h('span', { text: first ? first.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) : '' }), h('span', { text: 'сегодня' })));
}

function rankList(rows, label, value, onclick, text = r => String(value(r))) {
  if (!rows.length) return admEmpty('Пока пусто');
  const max = Math.max(1, ...rows.map(value));
  return h('div', { class: 'adm-rank' }, ...rows.map(r => {
    const row = h(onclick ? 'button' : 'div', { class: 'adm-rank-row' + (onclick ? ' link' : ''), type: onclick ? 'button' : null, onclick: onclick ? () => onclick(r) : null },
      h('span', { class: 'adm-rank-label', text: label(r) }),
      h('span', { class: 'adm-rank-bar' }, h('span')),
      h('span', { class: 'adm-rank-val', text: text(r) }));
    row.querySelector('.adm-rank-bar span').style.width = (100 * value(r) / max) + '%';
    return row;
  }));
}

/* Срок доступа: бессрочно / неделя / месяц / 3 месяца / до даты */
function expiryPicker(current) {
  const sel = h('select', { class: 'input adm-select' },
    h('option', { value: '' }, 'Бессрочно'),
    h('option', { value: '7' }, 'На неделю'),
    h('option', { value: '30' }, 'На месяц'),
    h('option', { value: '90' }, 'На 3 месяца'),
    h('option', { value: 'date' }, 'До даты…'));
  const date = h('input', { class: 'input adm-date', type: 'date', hidden: true });
  if (current) {
    sel.value = 'date';
    date.hidden = false;
    date.value = new Date(current).toISOString().slice(0, 10);
  }
  sel.addEventListener('change', () => { date.hidden = sel.value !== 'date'; if (!date.hidden && !date.value) date.focus(); });
  const box = h('span', { class: 'adm-expiry' }, sel, date);
  box.value = () => {
    if (!sel.value) return null;
    if (sel.value === 'date') return date.value ? new Date(date.value + 'T23:59:59').toISOString() : null;
    return new Date(Date.now() + Number(sel.value) * 864e5).toISOString();
  };
  return box;
}

function expiryText(ts) {
  if (!ts) return null;
  const left = Date.parse(ts) - Date.now();
  if (left <= 0) return 'доступ истёк ' + fmtDay(ts);
  const days = Math.ceil(left / 864e5);
  return 'до ' + fmtDay(ts) + (days <= 7 ? ` (${days} дн.)` : '');
}

function crumbsList(list) {
  if (!Array.isArray(list) || !list.length) return admEmpty('Журнал не приложен');
  return h('ol', { class: 'adm-crumbs' }, ...list.map(c => h('li', { class: 'k-' + c.k },
    h('span', { class: 'muted', text: new Date(c.t).toLocaleTimeString('ru-RU') }),
    h('span', { class: 'adm-crumb-k', text: { tap: 'нажатие', say: 'сообщение', event: 'действие', error: 'ошибка' }[c.k] || c.k }),
    h('span', { text: c.m }))));
}

async function admCall(fn, args, okText) {
  try {
    const r = await rpc(fn, args);
    if (okText) say(okText);
    return r;
  } catch (e) {
    say(e instanceof NetError ? 'Нет интернета' : 'Не получилось: ' + e.message, 5000);
    throw e;
  }
}

/* ---------------------------------------------------------- каркас */

function buildAdmin() {
  adm.tabs = h('nav', { class: 'adm-tabs', role: 'tablist' }, ...ADMIN_TABS.map(([id, label]) =>
    h('button', { type: 'button', class: 'adm-tab', role: 'tab', 'data-tab': id, onclick: () => showAdminTab(id) },
      label, h('span', { class: 'adm-badge', hidden: true }))));
  adm.body = h('div', { class: 'adm-body' });
  adm.el = h('div', { class: 'adm', id: 'admin', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Админка', hidden: true },
    h('header', { class: 'adm-head' },
      h('div', { class: 'adm-head-row' },
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Закрыть админку', title: 'Закрыть', onclick: closeAdmin }, iconSpan('x')),
        h('h2', { text: 'Админка' }),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Обновить', title: 'Обновить', onclick: () => showAdminTab(adm.tab, true) }, iconSpan('arrow-clockwise'))),
      adm.tabs),
    adm.body);
  document.body.append(adm.el);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && adm.el && !adm.el.hidden && el.sheet.hidden) closeAdmin(); });
}

function openAdmin(tab) {
  if (!auth.me || !auth.me.admin) return;
  if (!adm.el) buildAdmin();
  adm.el.hidden = false;
  document.documentElement.classList.add('adm-open');
  syncAdminBadges();
  showAdminTab(tab || adm.tab, true);
}

function closeAdmin() {
  if (!adm.el || adm.el.hidden) return;
  adm.el.hidden = true;
  document.documentElement.classList.remove('adm-open');
}

function syncAdminBadges() {
  if (!adm.tabs) return;
  const b = auth.badge || {};
  const counts = { requests: b.requests, errors: b.errors, feedback: b.feedback };
  adm.tabs.querySelectorAll('.adm-tab').forEach(t => {
    const n = counts[t.dataset.tab] || 0;
    const badge = t.querySelector('.adm-badge');
    badge.textContent = String(n);
    badge.hidden = !n;
  });
}

/* после решений — обновить счётчики на кнопке и вкладках */
async function refreshBadges() {
  try { await checkAccess(); } catch (e) { return; }
  syncAccountButtons();
  syncAdminBadges();
}

async function showAdminTab(id, force = false) {
  if (adm.tab !== id) adm.person = null;
  adm.tab = id;
  adm.tabs.querySelectorAll('.adm-tab').forEach(t => {
    const on = t.dataset.tab === id;
    t.classList.toggle('on', on);
    t.setAttribute('aria-selected', String(on));
    if (on) t.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  const seq = ++adm.seq;
  adm.body.replaceChildren(h('p', { class: 'adm-loading', text: 'Загружаем…' }));
  adm.body.scrollTop = 0;
  try {
    const view = adm.tab === 'people' && adm.person ? await renderPerson(adm.person) : await ADMIN_VIEWS[id]();
    if (seq !== adm.seq) return;
    adm.body.replaceChildren(view);
    paintIcons(adm.body);
  } catch (e) {
    if (seq !== adm.seq) return;
    adm.body.replaceChildren(h('div', { class: 'adm-error' },
      h('p', { text: e instanceof NetError ? 'Нет интернета.' : 'Не удалось загрузить: ' + e.message }),
      btn('btn btn-outline', 'arrow-clockwise', 'Ещё раз', () => showAdminTab(id, true))));
  }
}

/* ---------------------------------------------------------- Обзор */

async function renderOverview() {
  const o = await rpc('g24_admin_overview', { p_tz: admTz() });
  auth.badge = { requests: o.requests, errors: o.errors_new, feedback: o.feedback_new };
  syncAdminBadges();
  syncAccountButtons();
  const people = await rpc('g24_admin_people');
  const byEmail = Object.fromEntries(people.map(p => [p.email, p]));
  return h('div', { class: 'adm-view' },
    h('div', { class: 'adm-tiles' },
      statTile('Сейчас в списке', o.people, 'человек с доступом', () => showAdminTab('people')),
      statTile('Были сегодня', o.active_today, `за 7 дней — ${o.active_7}, за 30 — ${o.active_30}`),
      statTile('Активное время', fmtMin(o.active_min_30), 'всей команды за 30 дней'),
      statTile('Выгрузки', o.exports_30, `за 30 дней · ${o.slides_30} слайдов · за 7 дней — ${o.exports_7}`),
      statTile('Новых проектов', o.projects_30, 'за 30 дней'),
      statTile('До выгрузки', o.export_min == null ? '—' : fmtMin(o.export_min), 'обычно от создания проекта до выгрузки'),
      statTile('Заявки', o.requests, o.requests ? 'ждут решения' : 'новых нет', () => showAdminTab('requests')),
      statTile('Ошибки', o.errors_new, `новых · за 7 дней случилось ${o.errors_7}`, () => showAdminTab('errors')),
      statTile('Отзывы', o.feedback_new, 'новых идей и проблем', () => showAdminTab('feedback'))),
    admCard('Активные часы · 30 дней', heatmap(o.heat)),
    admCard('По дням · 30 дней',
      dayBars(o.days, 'people', 'Сколько человек заходило'),
      dayBars(o.days, 'active', 'Активное время'),
      dayBars(o.days, 'exports', 'Выгружено слайдов')),
    h('div', { class: 'adm-two' },
      admCard('Самые активные · 30 дней',
        rankList(o.top, r => (byEmail[r.email] && byEmail[r.email].name) || r.name || r.email, r => r.min,
          r => { adm.person = r.email; showAdminTab('people'); },
          r => fmtMin(r.min) + (r.exports ? ` · ${r.exports} выгр.` : ''))),
      admCard('Рубрики · 30 дней', rankList(o.rubrics, r => rubricName(r.rubric), r => r.n))));
}

/* ---------------------------------------------------------- Люди */

async function renderPeople() {
  const rows = await rpc('g24_admin_people');
  const email = h('input', { class: 'input', type: 'email', placeholder: 'colleague@gmail.com', autocomplete: 'off', autocapitalize: 'off', inputmode: 'email' });
  const name = h('input', { class: 'input', type: 'text', placeholder: 'Имя (необязательно)', autocomplete: 'off' });
  const exp = expiryPicker(null);
  const msg = h('p', { class: 'adm-note' });
  const add = h('button', { type: 'submit', class: 'btn btn-primary' }, iconSpan('plus'), 'Добавить');
  const form = h('form', { class: 'adm-add', novalidate: true, onsubmit: async e => {
    e.preventDefault();
    const v = email.value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { msg.textContent = 'Проверьте адрес почты'; email.focus(); return; }
    add.disabled = true;
    try {
      await admCall('g24_add', { p_email: v, p_name: name.value.trim(), p_expires: exp.value() }, `Готово: ${v} может входить`);
      showAdminTab('people', true);
    } catch (err) { add.disabled = false; }
  } }, email, name, exp, add);

  const list = h('div', { class: 'adm-list' }, ...rows.map(p => {
    const expT = expiryText(p.expires_at);
    const expired = p.expires_at && Date.parse(p.expires_at) <= Date.now();
    return h('button', { type: 'button', class: 'adm-person', onclick: () => { adm.person = p.email; showAdminTab('people'); } },
      avatar(p.name || p.email),
      h('span', { class: 'adm-person-main' },
        h('span', { class: 'adm-person-name' }, h('b', { text: p.name || p.email }),
          p.is_admin ? tag('админ', 'blue') : null, expT ? tag(expT, expired ? 'red' : 'amber') : null),
        h('span', { class: 'muted', text: (p.name ? p.email + ' · ' : '') + (p.last_seen ? 'был(а) ' + fmtAgo(p.last_seen) : 'ещё не входил(а)') }),
        h('span', { class: 'adm-person-stats' },
          h('span', { text: '⏱ ' + fmtMin(p.active_min_30) }),
          h('span', { text: '⬇ ' + p.exports_30 + ' выгр.' }),
          p.platform ? h('span', { text: p.platform }) : null,
          p.errors_30 ? h('span', { class: 'red', text: '⚠ ' + p.errors_30 }) : null)),
      iconSpan('caret-right'));
  }));
  return h('div', { class: 'adm-view' },
    admCard('Добавить по Google-почте', form, msg,
      h('p', { class: 'adm-note', text: 'Можно и не добавлять заранее: кто войдёт через Google, попадёт во вкладку «Заявки».' })),
    admCard(`В списке · ${rows.length}`, h('p', { class: 'adm-note', text: 'Цифры — за 30 дней: активное время и выгрузки. Нажмите на человека — подробности.' }), list));
}

async function renderPerson(email) {
  const d = await rpc('g24_admin_person', { p_email: email, p_tz: admTz() });
  const p = d.person;
  const back = btn('btn btn-ghost btn-sm adm-back', 'caret-left', 'Все люди', () => { adm.person = null; showAdminTab('people'); });
  if (!p) return h('div', { class: 'adm-view' }, back, admEmpty('Этого адреса уже нет в списке.'));

  // ---- управление
  const name = h('input', { class: 'input', type: 'text', value: p.name || '', placeholder: 'Имя' });
  const exp = expiryPicker(p.expires_at);
  const save = btn('btn btn-primary btn-sm', 'check', 'Сохранить', async () => {
    try {
      await admCall('g24_admin_update', { p_email: p.email, p_name: name.value.trim(), p_expires: exp.value(), p_set_expires: !p.is_admin }, 'Сохранено');
      showAdminTab('people', true);
    } catch (e) { /* сказали */ }
  });
  const remove = p.is_admin ? null : btn('btn btn-danger btn-sm', 'trash', 'Закрыть доступ', async () => {
    if (!await askConfirm('Закрыть доступ?', `${p.name || p.email} больше не сможет открыть конструктор. Вернуть доступ можно в разделе «Люди».`, 'Закрыть доступ')) return;
    try {
      await admCall('g24_remove', { p_email: p.email }, `${p.email} больше не может входить`);
      adm.person = null;
      showAdminTab('people', true);
    } catch (e) { /* сказали */ }
  });
  const manage = admCard('Доступ',
    h('div', { class: 'adm-form-row' }, h('label', { class: 'adm-label', text: 'Имя' }), name),
    p.is_admin ? h('p', { class: 'adm-note', text: 'Администратор — без срока, удалить нельзя.' })
      : h('div', { class: 'adm-form-row' }, h('label', { class: 'adm-label', text: 'Срок' }), exp),
    h('div', { class: 'adm-actions' }, save, remove),
    h('p', { class: 'adm-note', text: `Добавлен(а) ${fmtDay(p.added_at)}${p.added_by && p.added_by !== 'setup' ? ' · ' + p.added_by : ''}` }));

  // ---- устройства
  const devices = d.devices.length ? h('div', { class: 'adm-list' }, ...d.devices.map(dv => h('div', { class: 'adm-row' },
    h('div', { class: 'adm-row-main' },
      h('b', { text: dv.platform || 'Устройство' }),
      h('span', { class: 'muted', text: `последний раз ${fmtAgo(dv.last_seen)} · впервые ${fmtWhen(dv.first_seen)}` }),
      h('span', { class: 'muted small', text: 'версия ' + (dv.build || '?') + (dv.build && dv.build !== BUILD_ID ? ' (не последняя)' : '') })),
    dv.live ? btn('btn btn-outline btn-sm', 'sign-out', 'Выйти на устройстве', async () => {
      if (!await askConfirm('Выйти на устройстве?', 'Сессия закроется, человеку придётся войти заново.', 'Выйти')) return;
      try { await admCall('g24_admin_revoke_device', { p_email: p.email, p_device: dv.id }, 'Сессия закрыта'); showAdminTab('people', true); } catch (e) { /* сказали */ }
    }) : tag(dv.revoked_at ? 'сессия закрыта' : 'не в сети', ''))))
    : admEmpty('Ещё не входил(а) ни с одного устройства.');

  // ---- лента действий по дням
  const feed = h('div', { class: 'adm-feed' });
  let lastDay = '';
  for (const ev of d.events) {
    const day = new Date(ev.at).toDateString();
    if (day !== lastDay) { feed.append(h('h4', { text: fmtDay(ev.at) })); lastDay = day; }
    feed.append(h('div', { class: 'adm-ev t-' + ev.type },
      h('span', { class: 'muted', text: new Date(ev.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) }),
      h('span', { text: eventLabel(ev) })));
  }

  return h('div', { class: 'adm-view' },
    back,
    h('div', { class: 'adm-person-head' }, avatar(p.name || p.email),
      h('div', {}, h('h2', { text: p.name || p.email }), h('p', { class: 'muted', text: p.email }),
        h('p', { class: 'adm-person-tags' }, p.is_admin ? tag('админ', 'blue') : null,
          expiryText(p.expires_at) ? tag(expiryText(p.expires_at), Date.parse(p.expires_at) <= Date.now() ? 'red' : 'amber') : tag('бессрочно', ''),
          tag(p.last_seen ? 'был(а) ' + fmtAgo(p.last_seen) : 'ещё не входил(а)', '')))),
    h('div', { class: 'adm-tiles' },
      statTile('Активное время', fmtMin(d.active_min_30), 'за 30 дней · всего ' + fmtMin(d.active_min_total)),
      statTile('Выгрузки', d.exports_30, `за 30 дней · всего ${d.exports_total} (${d.slides_total} слайдов)`),
      statTile('До выгрузки', d.export_min == null ? '—' : fmtMin(d.export_min), 'обычно от создания проекта'),
      statTile('Впервые', d.first_seen ? fmtDay(d.first_seen) : '—', 'первое действие в журнале')),
    admCard('Активные часы · 60 дней', heatmap(d.heat)),
    h('div', { class: 'adm-two' },
      admCard('По дням · 30 дней', dayBars(d.days, 'active', 'Активное время'), dayBars(d.days, 'exports', 'Выгружено слайдов')),
      admCard('Рубрики', rankList(d.rubrics, r => rubricName(r.rubric), r => r.n))),
    manage,
    admCard('Устройства', devices),
    admCard('Что делал(а) · последние 200 действий', d.events.length ? feed : admEmpty('Действий пока нет.')),
    d.errors.length ? admCard('Ошибки', ...d.errors.map(errorItem)) : null,
    d.feedback.length ? admCard('Отзывы', ...d.feedback.map(fb => feedbackItem(Object.assign({ email: p.email, name: p.name }, fb)))) : null);
}

/* ---------------------------------------------------------- Заявки */

async function renderRequests() {
  const rows = await rpc('g24_admin_requests');
  const pending = rows.filter(r => r.status === 'pending');
  const denied = rows.filter(r => r.status === 'denied');
  const item = r => {
    const exp = expiryPicker(null);
    const name = h('input', { class: 'input', type: 'text', value: r.name || '', placeholder: 'Имя' });
    const approve = btn('btn btn-primary btn-sm', 'check', 'Одобрить', async () => {
      try {
        await admCall('g24_admin_decide', { p_email: r.email, p_approve: true, p_name: name.value.trim(), p_expires: exp.value() },
          `${r.email} может входить — у него откроется само`);
        refreshBadges();
        showAdminTab('requests', true);
      } catch (e) { /* сказали */ }
    });
    const reject = r.status === 'pending' ? btn('btn btn-outline btn-sm', 'x', 'Отклонить', async () => {
      if (!await askConfirm('Отклонить запрос?', `${r.name || r.email} не получит доступ.`, 'Отклонить')) return;
      try { await admCall('g24_admin_decide', { p_email: r.email, p_approve: false }, 'Отклонено'); refreshBadges(); showAdminTab('requests', true); } catch (e) { /* сказали */ }
    }) : btn('btn btn-ghost btn-sm', 'trash', 'Убрать из списка', async () => {
      try { await admCall('g24_admin_request_delete', { p_email: r.email }); showAdminTab('requests', true); } catch (e) { /* сказали */ }
    });
    return h('div', { class: 'adm-req' },
      h('div', { class: 'adm-req-who' }, avatar(r.name || r.email, r.avatar),
        h('div', {},
          h('b', { text: r.name || r.email }),
          h('span', { class: 'muted', text: r.email }),
          h('span', { class: 'muted small', text: (r.reason === 'expired' ? 'срок доступа истёк · ' : '') +
            `впервые ${fmtWhen(r.first_at)}` + (r.attempts > 1 ? ` · попыток входа: ${r.attempts}, последняя ${fmtAgo(r.last_at)}` : '') +
            (r.status === 'denied' && r.decided_at ? ` · отклонено ${fmtWhen(r.decided_at)}` : '') }))),
      h('div', { class: 'adm-req-form' }, name, exp, h('div', { class: 'adm-actions' }, approve, reject)));
  };
  return h('div', { class: 'adm-view' },
    admCard(pending.length ? `Ждут решения · ${pending.length}` : 'Новых заявок нет',
      h('p', { class: 'adm-note', text: 'Сюда попадает каждый, кто вошёл через Google, но его нет в списке (или срок доступа вышел). После одобрения конструктор откроется у человека сам, без перезахода.' }),
      ...pending.map(item)),
    denied.length ? admCard(`Отклонённые · ${denied.length}`, ...denied.map(item)) : null);
}

/* ---------------------------------------------------------- Ошибки и отзывы */

function statusToggle(what, row) {
  const done = row.status === 'done';
  return btn('btn btn-sm ' + (done ? 'btn-ghost' : 'btn-outline'), done ? 'arrow-counter-clockwise' : 'check', done ? 'Вернуть в новые' : 'Разобрано', async () => {
    try {
      await admCall('g24_admin_set_status', { p_what: what, p_id: row.id, p_status: done ? 'new' : 'done' });
      refreshBadges();
      showAdminTab(adm.tab, true);
    } catch (e) { /* сказали */ }
  });
}

function errorItem(r) {
  const who = r.name || r.email;
  return h('article', { class: 'adm-item' + (r.status === 'done' ? ' done' : '') },
    h('div', { class: 'adm-item-head' },
      tag(r.count > 1 ? `×${r.count}` : '1 раз', 'red'),
      h('b', { class: 'adm-item-title', text: r.message || 'Без описания' })),
    h('p', { class: 'muted small', text: [who, fmtWhen(r.last_at), r.platform, r.where_, r.build ? 'версия ' + r.build : ''].filter(Boolean).join(' · ') }),
    (r.stack || r.crumbs) ? h('details', {}, h('summary', { text: 'Подробности и журнал шагов' }),
      r.stack ? h('pre', { class: 'adm-pre', text: r.stack }) : null,
      r.crumbs ? crumbsList(r.crumbs) : null) : null,
    r.id ? h('div', { class: 'adm-actions' }, statusToggle('error', r),
      r.email ? btn('btn btn-ghost btn-sm', 'users', 'Человек', () => { adm.tab = 'people'; adm.person = r.email; showAdminTab('people'); }) : null) : null);
}

const FB_KIND = { idea: ['Идея', 'blue'], problem: ['Проблема', 'red'], other: ['Другое', ''] };

function feedbackItem(r) {
  const [kname, kcls] = FB_KIND[r.kind] || FB_KIND.other;
  return h('article', { class: 'adm-item' + (r.status === 'done' ? ' done' : '') },
    h('div', { class: 'adm-item-head' }, tag(kname, kcls), h('b', { class: 'adm-item-title', text: r.name || r.email || '' })),
    h('p', { class: 'adm-item-text', text: r.text || '(без текста)' }),
    h('p', { class: 'muted small', text: [fmtWhen(r.at), r.platform, r.where_, r.build ? 'версия ' + r.build : ''].filter(Boolean).join(' · ') }),
    (r.crumbs || (r.errors && r.errors.length)) ? h('details', {}, h('summary', { text: 'Технический журнал' }),
      ...(r.errors || []).map(e => h('div', { class: 'adm-fb-err' }, h('b', { text: e.message }), e.stack ? h('pre', { class: 'adm-pre', text: e.stack }) : null)),
      r.crumbs ? crumbsList(r.crumbs) : null) : null,
    h('div', { class: 'adm-actions' }, statusToggle('feedback', r),
      r.email ? btn('btn btn-ghost btn-sm', 'users', 'Человек', () => { adm.person = r.email; showAdminTab('people'); }) : null));
}

let errFilter = 'new';
async function renderErrors() {
  const rows = await rpc('g24_admin_errors', { p_status: errFilter === 'new' ? 'new' : null });
  const seg = segControl([['new', 'Новые'], ['all', 'Все']], errFilter, v => { errFilter = v; showAdminTab('errors', true); }, 'Какие');
  return h('div', { class: 'adm-view' },
    h('div', { class: 'adm-toolbar' }, seg),
    rows.length ? h('div', { class: 'adm-items' }, ...rows.map(errorItem))
      : admEmpty(errFilter === 'new' ? 'Новых ошибок нет 🎉' : 'Ошибок пока не было.'),
    h('p', { class: 'adm-note', text: 'Ошибки ловятся сами: что сломалось, у кого, на какой версии и последние шаги перед ошибкой. Одинаковые за сутки — одной строкой со счётчиком.' }));
}

let fbFilter = 'new';
async function renderFeedback() {
  const rows = await rpc('g24_admin_feedback', { p_status: fbFilter === 'new' ? 'new' : null });
  const seg = segControl([['new', 'Новые'], ['all', 'Все']], fbFilter, v => { fbFilter = v; showAdminTab('feedback', true); }, 'Какие');
  return h('div', { class: 'adm-view' },
    h('div', { class: 'adm-toolbar' }, seg),
    rows.length ? h('div', { class: 'adm-items' }, ...rows.map(feedbackItem))
      : admEmpty(fbFilter === 'new' ? 'Новых отзывов нет.' : 'Отзывов пока не было.'),
    h('p', { class: 'adm-note', text: 'Люди пишут через «Настройки и аккаунт» → «Идея или проблема» или кнопку «Отправить отчёт» после ошибки.' }));
}

/* ---------------------------------------------------------- Объявления */

async function renderNews() {
  const rows = await rpc('g24_admin_news');
  let kind = 'announce';
  const title = h('input', { class: 'input', type: 'text', placeholder: 'Заголовок', maxlength: 200 });
  const body = h('textarea', { class: 'textarea', rows: 4, placeholder: 'Текст — его увидят все при следующем открытии конструктора', maxlength: 5000 });
  const seg = segControl([['announce', 'Объявление'], ['update', 'Что нового']], kind, v => { kind = v; }, 'Тип');
  const publish = btn('btn btn-primary', 'check', 'Опубликовать', async () => {
    if (!title.value.trim() && !body.value.trim()) { title.focus(); return; }
    try {
      await admCall('g24_admin_news_save', { p_id: null, p_kind: kind, p_title: title.value.trim(), p_body: body.value.trim(), p_active: true }, 'Опубликовано');
      showAdminTab('news', true);
    } catch (e) { /* сказали */ }
  });
  const list = rows.map(n => h('article', { class: 'adm-item' + (n.active ? '' : ' done') },
    h('div', { class: 'adm-item-head' }, tag(n.kind === 'update' ? 'Что нового' : 'Объявление', n.kind === 'update' ? 'blue' : 'amber'),
      h('b', { class: 'adm-item-title', text: n.title || '(без заголовка)' }), n.active ? null : tag('скрыто', '')),
    h('p', { class: 'adm-item-text', text: n.body }),
    h('p', { class: 'muted small', text: fmtWhen(n.at) }),
    h('div', { class: 'adm-actions' },
      btn('btn btn-outline btn-sm', n.active ? 'eye' : 'eye', n.active ? 'Скрыть' : 'Показать снова', async () => {
        try { await admCall('g24_admin_news_save', { p_id: n.id, p_kind: n.kind, p_title: n.title, p_body: n.body, p_active: !n.active }); showAdminTab('news', true); } catch (e) { /* сказали */ }
      }),
      btn('btn btn-ghost btn-sm', 'trash', 'Удалить', async () => {
        if (!await askConfirm('Удалить объявление?', `${n.title ? '«' + n.title + '»' : 'Объявление'} пропадёт у всей команды. Вернуть будет нельзя.`, 'Удалить')) return;
        try { await admCall('g24_admin_news_delete', { p_id: n.id }); showAdminTab('news', true); } catch (e) { /* сказали */ }
      }))));
  return h('div', { class: 'adm-view' },
    admCard('Новое объявление', seg, title, body, h('div', { class: 'adm-actions' }, publish),
      h('p', { class: 'adm-note', text: '«Объявление» — важное для команды. «Что нового» — что изменилось в конструкторе. Каждый увидит его один раз, при следующем открытии.' })),
    admCard('Опубликованные', ...(list.length ? list : [admEmpty('Пока ничего не публиковали.')])));
}

/* ---------------------------------------------------------- Версии */

async function renderHealth() {
  const [hl, latest] = await Promise.all([rpc('g24_admin_health'), latestBuild().catch(() => null)]);
  const current = latest || BUILD_ID;
  const devs = hl.devices;
  const old = devs.filter(d => d.build && d.build !== current);
  const recentOld = old.filter(d => Date.now() - Date.parse(d.last_seen) < 7 * 864e5);
  return h('div', { class: 'adm-view' },
    h('div', { class: 'adm-tiles' },
      statTile('Последняя версия', current, BUILD_ID === current ? 'у вас она же' : 'у вас старая — обновите страницу'),
      statTile('Устройств за 30 дней', devs.length, `на последней версии — ${devs.length - old.length}`),
      statTile('На старой версии', old.length, recentOld.length ? `${recentOld.length} заходили на этой неделе` : 'активных нет')),
    admCard('Устройства и версии',
      devs.length ? h('div', { class: 'adm-list' }, ...devs.map(d => h('div', { class: 'adm-row' },
        h('div', { class: 'adm-row-main' },
          h('b', { text: (d.name || d.email) + ' · ' + (d.platform || 'устройство') }),
          h('span', { class: 'muted', text: 'был(а) ' + fmtAgo(d.last_seen) })),
        d.build === current ? tag('последняя', 'green') : tag('старая · ' + (d.build || '?'), 'amber'))))
        : admEmpty('Пока никто не заходил.'),
      h('p', { class: 'adm-note', text: 'Старая версия обновится сама при следующем открытии с интернетом; приложение на телефоне — после перезапуска.' })),
    admCard('Что не загружалось · 14 дней',
      hl.loads.length ? h('div', { class: 'adm-list' }, ...hl.loads.map(l => h('div', { class: 'adm-row' },
        h('div', { class: 'adm-row-main' }, h('b', { text: l.what }),
          h('span', { class: 'muted', text: `${l.n} раз у ${l.people} чел. · последний ${fmtAgo(l.last_at)}` + (l.msg ? ' · ' + l.msg : '') })))))
        : admEmpty('Всё загружалось — погода, курсы и фото без сбоев.')),
    admCard('Ошибки по версиям · 30 дней',
      hl.errors_by_build.length ? rankList(hl.errors_by_build, r => (r.build === current ? '★ ' : '') + r.build, r => r.n) : admEmpty('Ошибок не было.')));
}

const ADMIN_VIEWS = {
  overview: renderOverview,
  people: renderPeople,
  requests: renderRequests,
  errors: renderErrors,
  feedback: renderFeedback,
  news: renderNews,
  health: renderHealth,
};
