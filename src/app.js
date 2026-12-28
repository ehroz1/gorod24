/*
 * Интерфейс конструктора «Город 24».
 * Фото и видео: в слот фото любого макета можно поставить и видео —
 * оно рисуется на canvas кадр за кадром тем же drawCover, а при экспорте
 * слайд записывается в MP4/WebM (раздел «видео» ниже).
 *
 * Два экрана в одной странице: стартовый (рубрики + черновики) и редактор
 * (превью, лента слайдов, форма слайда, экспорт). Вся вёрстка слайдов —
 * в render.js (LAYOUTS), здесь только состояние, формы и жесты.
 *
 * Данные проекта: { id, name, rubric, slides: [slide] }, где
 *   slide = { id, layout, fields: {title, body, …}, opts: {arrow, shade},
 *             size: {title, body}, photo: {id, zoom, x, y, start?, end?, adj?} | null }
 * Черновики (без фото) — в localStorage (STORE_DRAFTS), сами фото — в
 * IndexedDB под ключом «<id проекта>/<id фото>», поэтому после перезагрузки
 * вкладки (на iPhone это бывает при каждом переключении в «Фото») всё на
 * месте. В памяти держим только уменьшенную копию для превью; для экспорта
 * фото каждый раз заново раскодируется из Blob — так не упираемся в лимит
 * памяти canvas на iOS.
 */

const STORE_DRAFTS = 'g24.drafts.v1';
const STORE_THEME = 'g24.theme.v1';
const STORE_PREFS = 'g24.prefs.v1';
const STORE_INSTALL_DISMISSED = 'g24.installDismissed.v1';
const STORE_HINT_TAP = 'g24.hintTapText.v1';   // подсказку «нажмите на текст на превью» уже показали
const MAX_DRAFTS = 60;
const PHOTO_MAX = 3200;       // длинная сторона хранимого фото (1440×1800 + запас на зум)
const PREVIEW_MAX = 1400;     // для превью и миниатюр
const ZOOM_MAX = 4;
const FIT_MIN = 0.6;          // «Уместить» не уменьшает кегль ниже 60% макета
const UPSCALE_WARN = 1.3;     // фото растягивается больше чем на 30% — будет мыльным
// запасные шрифты шире настоящих — сжимаем, чтобы строки ломались как в макете
const FALLBACK_STRETCH = { title: 0.78, display: 0.82 };
const UNDO_LIMIT = 100;
const UNDO_COALESCE_MS = 800;

/*
 * Рубрики = наборы макетов. slides — с чего начинается новый проект,
 * card — какой слайд добавляет «+», layouts — макеты рубрики (показываются
 * первыми при выборе макета).
 */
const RUBRICS = [
  { id: 'zav', name: 'Заведения', desc: 'Подборка заведений: обложка и карточки с адресом',
    slides: ['zav-cover', 'new-card', 'new-card'], card: 'new-card', layouts: ['zav-cover', 'new-card'] },
  { id: 'int', name: 'Интервью', desc: 'Обложка и карточки «вопрос — ответ»',
    slides: ['int-cover', 'int-card', 'int-card'], card: 'int-card', layouts: ['int-cover', 'int-card'] },
  { id: 'fav', name: 'Любимые места', desc: 'Обложка и карточки со стопкой фото',
    slides: ['fav-cover', 'fav-card', 'fav-card'], card: 'fav-card', layouts: ['fav-cover', 'fav-card'] },
  { id: 'new', name: 'Новые места', desc: 'Обложка и карточки заведений',
    slides: ['new-cover', 'new-card', 'new-card'], card: 'new-card', layouts: ['new-cover', 'new-card'] },
  { id: 'ev', name: 'Мероприятия', desc: 'Афиша недели: обложка и события',
    slides: ['ev-cover', 'ev-card', 'ev-card'], card: 'ev-card', layouts: ['ev-cover', 'ev-cover2', 'ev-card'] },
  { id: 'kino', name: 'Киноафиша', desc: 'Премьеры: обложка и карточки фильмов',
    slides: ['kino-cover', 'kino-card', 'kino-card'], card: 'kino-card', layouts: ['kino-cover', 'kino-card'] },
  { id: 'com', name: 'Коммерция', desc: 'Рекламный пост: фото сверху или снизу',
    slides: ['com-cover', 'com-top', 'com-bottom'], card: 'com-top', layouts: ['com-cover', 'com-top', 'com-bottom'] },
  { id: 'post', name: 'Пост', desc: 'Одна картинка с крупным заголовком',
    slides: ['post'], card: 'post', layouts: ['post'] },
  { id: 'reels', name: 'Рилс', desc: 'Обложка для рилс, 1080×1920',
    slides: ['reels'], card: 'reels', layouts: ['reels'] },
  { id: 'weather', name: 'Погода', desc: 'Сторис: погода и курсы валют, 1080×1920',
    slides: ['weather'], card: 'weather', layouts: ['weather'] },
  // WeProject — свой экран в хабе
  { id: 'we', project: 'weproject', name: 'Анонс статьи', desc: 'Сторис: анонс статьи — фото, заголовок, текст, «Подробнее»',
    slides: ['we-article'], card: 'we-article', layouts: ['we-article'] },
  { id: 'wecollage', project: 'weproject', name: 'Коллажи для сайта', desc: 'Мобилка и десктоп: от 2 до 8 фото в кадре',
    slides: ['col-2x2', 'col-h4a'], card: 'col-2x2', layouts: COLLAGE_IDS },
  // WE Sport — телеграм-канал @wesportmedia (свой экран в хабе, project)
  { id: 'wesport', project: 'wesport', name: 'Пост в канал', desc: 'Карточка 1280×720: вид спорта, фото, плашки',
    slides: ['ws-post'], card: 'ws-post', layouts: ['ws-post'] },
  // Вакансии ЦА — телеграм-канал вакансий (свой экран в хабе)
  { id: 'vacancy', project: 'vacancy', name: 'Вакансия', desc: 'Карточка 1080×1080: должность, компания, доход, формат, город',
    slides: ['job-post'], card: 'job-post', layouts: ['job-post'] },

  // The Tech
  { id: 'tech-post', project: 'thetech', name: 'Новости', desc: 'Обложка и карточки «фото и текст»',
    slides: ['tech-cover', 'tech-text', 'tech-text'], card: 'tech-text', layouts: ['tech-cover', 'tech-cover-news', 'tech-text'] },
  { id: 'tech-people', project: 'thetech', name: 'Люди', desc: 'Обложка и карточки героев',
    slides: ['tech-cover', 'tech-person', 'tech-person'], card: 'tech-person', layouts: ['tech-cover', 'tech-person'] },
  { id: 'tech-wit', project: 'thetech', name: 'Women in Tech', desc: 'Обложка с цитатой и карточки',
    slides: ['tech-cover-wit', 'tech-text', 'tech-text'], card: 'tech-text', layouts: ['tech-cover-wit', 'tech-text'] },
  { id: 'tech-int', project: 'thetech', name: 'Интервью', desc: 'Обложка и карточки с цитатой',
    slides: ['tech-cover', 'tech-quote', 'tech-quote'], card: 'tech-quote', layouts: ['tech-cover', 'tech-quote'] },
  { id: 'tech-speakers', project: 'thetech', name: 'Кого ждать', desc: 'Обложка и по четыре спикера на карточке',
    slides: ['tech-cover', 'tech-speakers'], card: 'tech-speakers', layouts: ['tech-cover', 'tech-speakers'] },
  { id: 'tech-apps', project: 'thetech', name: 'Приложения', desc: 'Обновления приложений',
    slides: ['tech-cover', 'tech-app', 'tech-app'], card: 'tech-app', layouts: ['tech-cover', 'tech-app'] },
  { id: 'tech-air', project: 'thetech', name: 'Прямой эфир', desc: 'Анонс: пост, сторис и 16:9',
    slides: ['tech-air', 'tech-air-story', 'tech-air-wide'], card: 'tech-air', layouts: ['tech-air', 'tech-air-story', 'tech-air-wide'] },
  { id: 'tech-stories', project: 'thetech', name: 'Сторис', desc: 'Tech News и обложка видео',
    slides: ['tech-news', 'tech-story'], card: 'tech-news', layouts: ['tech-news', 'tech-story', 'tech-phone'] },
  { id: 'tech-tg', project: 'thetech', name: 'Телеграм', desc: 'Картинки для канала',
    slides: ['tech-tg', 'tech-tg-side', 'tech-tg-wide', 'tech-tg-text'], card: 'tech-tg',
    layouts: ['tech-tg', 'tech-tg-side', 'tech-tg-wide', 'tech-tg-text'] },
];
/* Проекты в хабе, у которых есть экран с рубриками и черновиками. */
const PROJECTS = {
  gorod24: { name: 'Город 24', sub: 'обложки и карусели', hash: '#gorod24', magic: true },
  weproject: { name: 'WeProject', sub: 'анонсы статей и коллажи для сайта', hash: '#weproject', magic: false },
  wesport: { name: 'WE Sport', sub: 'посты для @wesportmedia', hash: '#wesport', magic: false, mark: 'WE' },
  vacancy: { name: 'Вакансии ЦА', sub: 'карточки вакансий для канала', hash: '#vacancy', magic: false, mark: 'ЦА' },
  thetech: { name: 'TheTech', sub: 'посты, сторис и картинки для Телеграма', hash: '#thetech', magic: false, mark: 'TT' },
};
function rubricProject(r) { return (r && r.project) || 'gorod24'; }
function layoutProject(L) { return (L && L.project) || 'gorod24'; }
const RUBRIC_BY_ID = Object.fromEntries(RUBRICS.map(r => [r.id, r]));

/* Поля формы. group: какой ползунок кегля их масштабирует. */
const FIELD_INFO = {
  title: { label: 'Заголовок', multiline: true, group: 'title', rich: 'color', hint: 'Enter — перенос строки' },
  subtitle: { label: 'Подзаголовок', multiline: true, group: 'body', rich: true },
  body: { label: 'Текст', multiline: true, big: true, group: 'body', rich: true, hint: 'Пустая строка — новый абзац' },
  address: { label: 'Адрес', group: 'body', hint: '📍 добавится сам', optional: true },
  number: { label: 'Число', group: 'title', inputmode: 'numeric' },
  label: { label: 'Подпись к числу', multiline: true, group: 'title', rich: 'color' },
  dates: { label: 'Даты', group: 'body' },
  date: { label: 'Дата и время', group: 'body', hint: '🗓️ добавится сам', optional: true },
  place: { label: 'Место', multiline: true, group: 'body', hint: '📍 добавится сам', optional: true },
  price: { label: 'Цена', group: 'body', hint: '💵 добавится сам', optional: true },
  more: { label: 'Кнопка', group: 'body', hint: 'например «Подробнее»', optional: true },
  badge: { label: 'Плашка', group: 'body', hint: 'например «Премьера: 17 сентября»', optional: true },
  name: { label: 'Имя', group: 'title' },
  role: { label: 'Кто это', multiline: true, group: 'body', rich: true },
  airDay: { label: 'Дата', group: 'body', optional: true },
  time: { label: 'Время', group: 'body', optional: true },
  channel: { label: 'Где смотреть', group: 'body', optional: true },
  source: { label: 'Источник', group: 'body', hint: '«Источник:» добавится сам', optional: true },
  button: { label: 'Текст в рамке', group: 'body', hint: 'пусто — останется рамка под ссылку', optional: true },
  flag: { label: 'Флаг', group: 'title', hint: 'эмодзи флага, например 🇰🇿', optional: true },
  // погода (сторис)
  day: { label: 'Дата', group: 'title', hint: 'ставится сама, можно поправить' },
  wicon: { label: 'Эмодзи погоды', group: 'body' },
  tMorn: { label: 'Утром', group: 'body', hint: '«+» добавится сам' },
  tDay: { label: 'Днем', group: 'body', hint: '«+» добавится сам' },
  tEve: { label: 'Вечером', group: 'body', hint: '«+» добавится сам' },
  ficon: { label: 'Эмодзи курсов', group: 'body' },
  curA: { label: 'Валюта, строка 1', group: 'body' },
  rateA: { label: 'Курс, строка 1', group: 'body' },
  curB: { label: 'Валюта, строка 2', group: 'body' },
  rateB: { label: 'Курс, строка 2', group: 'body' },
  curC: { label: 'Валюта, строка 3', group: 'body' },
  rateC: { label: 'Курс, строка 3', group: 'body' },
  // WE Sport
  word: { label: 'Слово на фоне', group: 'title', hint: 'огромными буквами за спортсменом' },
  tag: { label: 'Плашка', multiline: true, group: 'body', hint: 'Enter — вторая строка' },
  // Вакансии ЦА
  company: { label: 'Компания', group: 'body', hint: 'в белой плашке', optional: true },
  jobKind: { label: 'Пометка справа', group: 'body', hint: '«Вакансия», «Стажировка»…' },
  pay: { label: 'Доход', group: 'body', hint: 'например «5000 ₸»', optional: true },
  workFormat: { label: 'Формат', group: 'body', hint: 'Офис, удалённо, гибрид', optional: true },
  city: { label: 'Город', group: 'body', optional: true },
};
// быстрый выбор эмодзи в форме погоды
const WEATHER_ICONS = ['☀️', '🌤️', '⛅', '🌥️', '☁️', '🌦️', '🌧️', '⛈️', '🌩️', '🌨️', '❄️', '🌫️', '💨', '🌈'];
const MONEY_ICONS = ['💵', '💰', '💸', '💶', '💱', '🏦'];
const FIELD_LABELS = {
  'int-card': { title: 'Вопрос или заголовок', body: 'Ответ' },
  'new-card': { title: 'Название заведения', body: 'Описание (белая плашка)' },
  'ev-card': { title: 'Название события', body: 'Описание' },
  'fav-card': { title: 'Заголовок (если нужен)', body: 'Текст под фото' },
  'kino-card': { title: 'Название фильма', body: 'Описание' },
  'tech-person': { title: 'Имя', body: 'О человеке' },
  'tech-quote': { title: 'Имя и должность', subtitle: 'Главная мысль' },
  'tech-app': { label: 'Страна', title: 'Что обновили' },
  'tech-air': { subtitle: 'Спикер' }, 'tech-air-story': { subtitle: 'Спикер' }, 'tech-air-wide': { subtitle: 'Спикер' },
  'tech-cover-wit': { badge: 'Зелёная плашка', subtitle: 'Кто говорит' },
  'job-post': { title: 'Должность', company: 'Название компании' },
};

const el = {};
['homeName', 'home', 'editor', 'draftsSection', 'draftsRow', 'rubricGrid', 'fontNoteHome', 'startSection', 'firstRun',
 'btnAllDrafts', 'btnMagic', 'btnMore', 'btnProfile', 'sideProjects', 'tabBar', 'backLabel',
 'docName', 'slidesList', 'stage', 'stageInner', 'stageCanvas', 'stageOverlay',
 'warnings', 'slideCounter', 'panel', 'panelBody', 'btnPrev', 'btnNext', 'btnUndo', 'btnRedo',
 'sheet', 'sheetTitle', 'sheetBody', 'status', 'filePicker', 'projectPicker', 'brandPicker', 'dropHint',
 'textMarks', 'toolsGrid']
  .forEach(id => { el[id] = document.getElementById(id); });

const state = {
  screen: 'home',        // home («рабочий стол») | editor
  hubProject: 'gorod24',  // чей экран открыт (PROJECTS)
  dial: 'zoom',           // вкладка «Фото» на телефоне: какой параметр крутит ползунок
  allSports: false,       // WE Sport: показаны все виды спорта, а не первые десять
  project: null,
  current: 0,
  tab: 'text',
  overflow: [],          // по индексу слайда — текст не помещается
  lastRender: null,      // результат отрисовки текущего слайда на превью
  quick: null,           // телефон: правим это поле с превью (быстрая правка), иначе null
  glyphs: {},            // поле → буквы, которых нет в его шрифте (glyphIssues)
  contrast: [],          // тексты, которые плохо видно на фото (contrastIssues)
  contrastFor: null,     // id слайда, для которого посчитан contrast
  exportFormat: 'png',
  exportWidth: 1440,
  wxCity: 'bishkek',   // город для погоды и курсов (WX_CITIES)
  wxSource: 'gismeteo', // откуда погода: gismeteo | openmeteo (WX_SOURCES)
  exportStory: false,    // окно «Сохранить»: посты сторис 9:16 (не запоминается)
  undo: [],
  redo: [],
  idbOk: true,
  userFonts: { title: false, display: false },
  userLogo: false,
  fontsVersion: 0,
  panHintAt: 0,          // когда показали подсказку «двигайте фото»
  adjOff: false,         // держат «оригинал» во вкладке «Фото» — превью без коррекции
  adjDrag: false,        // тянут ползунок коррекции — превью по уменьшенной копии
};

const media = new Map();   // id фото → { blob, prev (canvas), w, h }
const loadingMedia = new Map();

/* --------------------------------------------------------------- мелочи */

let statusTimer = null;
function say(text, ms = 3200) {
  crumb('say', text);
  el.status.textContent = text;
  el.status.classList.add('show');
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => el.status.classList.remove('show'), ms);
}

function iconSvg(name) {
  return (typeof ICONS !== 'undefined' && ICONS[name]) || '';
}

function paintIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach(node => {
    const svg = iconSvg(node.dataset.icon);
    if (svg && !node.dataset.painted) {
      node.insertAdjacentHTML('afterbegin', svg);
      node.dataset.painted = '1';
    }
  });
}

/* Короткий конструктор DOM-узлов. */
function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'icon') node.innerHTML = iconSvg(value);
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node && typeof value !== 'string') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function btn(cls, icon, label, onclick, title) {
  const b = h('button', { type: 'button', class: cls, title, onclick });
  if (icon) b.append(iconSpan(icon));
  if (label) b.append(document.createTextNode(label));
  return b;
}

function iconSpan(name) {
  return h('span', { 'data-icon': name, 'data-painted': '1', icon: name, 'aria-hidden': 'true' });
}

function iconBtn(icon, title, onclick, extra = '') {
  return h('button', { type: 'button', class: 'icon-btn ' + extra, title, 'aria-label': title, icon, onclick });
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function pluralRu(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function formatAgo(ts) {
  const diff = Math.max(0, Date.now() - ts) / 1000;
  if (diff < 60) return 'только что';
  if (diff < 3600) { const m = Math.round(diff / 60); return m + ' ' + pluralRu(m, 'минуту', 'минуты', 'минут') + ' назад'; }
  if (diff < 86400) { const hr = Math.round(diff / 3600); return hr + ' ' + pluralRu(hr, 'час', 'часа', 'часов') + ' назад'; }
  return new Date(ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}

// Имена файлов — латиницей: Chromium молча переименовывает скачивание
// с кириллицей в имени в «download».
const TRANSLIT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i',
  й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  ә: 'a', ғ: 'g', қ: 'k', ң: 'n', ө: 'o', ұ: 'u', ү: 'u', һ: 'h', і: 'i', ӣ: 'i', ӯ: 'u', ҳ: 'h', ҷ: 'j', ў: 'u' };
function fileSlug(text, fallback) {
  const slug = [...String(text || '').toLowerCase()].map(ch => (ch in TRANSLIT ? TRANSLIT[ch] : ch)).join('')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);
  return slug || fallback;
}

function isTouch() {
  return Boolean(window.matchMedia && window.matchMedia('(hover: none)').matches);
}
function isWide() {
  return window.matchMedia('(min-width: 900px)').matches;
}

function readJson(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || 'null');
    return v === null ? fallback : v;
  } catch { return fallback; }
}
function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

/* ----------------------------------------------------------------- тема */

function systemPrefersDark() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}
function isDarkActive() {
  const t = document.documentElement.dataset.theme;
  return t ? t === 'dark' : systemPrefersDark();
}
function syncThemeButton() {
  const dark = isDarkActive();
  document.querySelectorAll('.theme-btn').forEach(button => {
    button.title = dark ? 'Светлая тема' : 'Тёмная тема';
    button.innerHTML = iconSvg(dark ? 'sun' : 'moon');
  });
}
function toggleTheme() {
  const next = isDarkActive() ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem(STORE_THEME, next); } catch { /* не запомнится — не страшно */ }
  syncThemeButton();
}

/* ------------------------------------------------ установка на телефон */
/*
 * На Android перехватываем beforeinstallprompt и показываем свою кнопку
 * «Установить», на iOS программной установки нет — только подсказка про
 * «Поделиться → На экран «Домой»». Закрытый баннер больше не показывается.
 */
let deferredInstallPrompt = null;

function isStandaloneDisplay() {
  return Boolean((window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    window.navigator.standalone);
}
function isIosDevice() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
function hideInstallBanner() { document.getElementById('installBanner').hidden = true; }
function showInstallBanner(mode) {
  const text = document.getElementById('installBannerText');
  const action = document.getElementById('installBannerAction');
  if (mode === 'ios') {
    text.textContent = 'Поставьте на телефон: «Поделиться» внизу Safari → «На экран «Домой»».';
    action.hidden = true;
  } else {
    text.textContent = 'Установите конструктор на телефон — иконка на экране, работает без интернета.';
    action.hidden = false;
  }
  document.getElementById('installBanner').hidden = false;
}
function wireInstallBanner() {
  let dismissed = false;
  try { dismissed = localStorage.getItem(STORE_INSTALL_DISMISSED) === '1'; } catch { /* не критично */ }
  if (dismissed || isStandaloneDisplay()) return;
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (state.screen !== 'editor') showInstallBanner('android');
  });
  if (isIosDevice()) setTimeout(() => { if (state.screen !== 'editor') showInstallBanner('ios'); }, 1500);
  document.getElementById('installBannerAction').addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    hideInstallBanner();
  });
  document.getElementById('installBannerClose').addEventListener('click', () => {
    hideInstallBanner();
    try { localStorage.setItem(STORE_INSTALL_DISMISSED, '1'); } catch { /* не критично */ }
  });
  window.addEventListener('appinstalled', hideInstallBanner);
}

/* ------------------------------------------------------------ IndexedDB */
/*
 * Хранилище фото и загруженных шрифтов/логотипа. Если IndexedDB недоступна
 * (приватный режим старого Safari), всё продолжает работать в памяти —
 * просто фото не переживут перезагрузку, о чём предупредит beforeunload.
 */
let dbPromise = null;
function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise(resolve => {
    try {
      if (!('indexedDB' in window)) { resolve(null); return; }
      const req = indexedDB.open('g24-media', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('files');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  }).then(db => { state.idbOk = Boolean(db); return db; });
  return dbPromise;
}
async function idbRequest(mode, fn) {
  const db = await openDb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const tx = db.transaction('files', mode);
      const req = fn(tx.objectStore('files'));
      tx.oncomplete = () => resolve(req ? req.result : true);
      tx.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch { resolve(null); }
  });
}
const idbPut = (key, value) => idbRequest('readwrite', s => s.put(value, key));
const idbGet = key => idbRequest('readonly', s => s.get(key));
const idbDel = key => idbRequest('readwrite', s => s.delete(key));
const idbKeys = () => idbRequest('readonly', s => s.getAllKeys());

async function deleteProjectMedia(projectId, keepIds = null) {
  const keys = await idbKeys();
  if (!keys) return;
  const prefix = projectId + '/';
  for (const key of keys) {
    if (typeof key !== 'string' || !key.startsWith(prefix)) continue;
    if (keepIds && keepIds.has(key.slice(prefix.length))) continue;
    await idbDel(key);
  }
}

/* ------------------------------------------------------ бренд и шрифты */

const assets = { logoWhite: null, logoBlack: null, logoMass: 0.5, stack: null, nyTop: null, nyBottom: null, partner: id => partnerAsset(id),
  companyLogo: id => companyLogoAsset(id) };

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/* Обрезает прозрачные поля — логотип встаёт в рамку по видимой части.
   Маленькие картинки (SVG приходит в своих 123×105) сначала растеризуются
   крупнее, чтобы знак оставался чётким и в экспорте 1440×1800. */
function trimTransparent(img) {
  const [iw, ih] = mediaSize(img);
  const s = Math.max(iw, ih) < 900 ? 1000 / Math.max(iw, ih) : 1;
  const w = Math.max(1, Math.round(iw * s)), h = Math.max(1, Math.round(ih * s));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  let data;
  try { data = ctx.getImageData(0, 0, w, h).data; } catch { return c; }
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return c;
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext('2d').drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

/* Логотип — маска: красим её в белый и чёрный, как заливки в макете. */
function tint(src, color) {
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(src, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, c.width, c.height);
  return c;
}

let logoMaskUrl = '';   // белый знак Города 24 — маска для меню проектов
async function setLogoFrom(src) {
  const img = await loadImage(src);
  const trimmed = trimTransparent(img);
  assets.logoWhite = tint(trimmed, '#ffffff');
  assets.logoBlack = tint(trimmed, '#000000');
  assets.logoMass = inkMass(trimmed);
  logoMaskUrl = assets.logoWhite.toDataURL('image/png');
  renderNav();
}

async function loadBrand() {
  const jobs = [];
  for (const [key, set] of [['techLogo', img => {
    const trimmed = trimTransparent(img);
    assets.techWhite = tint(trimmed, '#ffffff');
    assets.techBlack = tint(trimmed, '#000000');
  }], ['techStack', img => { assets.techStack = tint(trimTransparent(img), '#000000'); }],
  ['techPhone', img => { assets.techPhone = img; }], ['techAir', img => { assets.techAir = img; }]]) {
    if (BUNDLED_BRAND[key]) jobs.push(loadImage(BUNDLED_BRAND[key]).then(set).catch(() => {}));
  }
  for (const [key, name] of [['nyTop', 'nyTop'], ['nyBottom', 'nyBottom']]) {
    if (BUNDLED_BRAND[key]) jobs.push(loadImage(BUNDLED_BRAND[key]).then(img => { assets[name] = img; }).catch(() => {}));
  }
  if (BUNDLED_BRAND.stack) jobs.push(loadImage(BUNDLED_BRAND.stack).then(img => { assets.stack = img; }).catch(() => {}));
  jobs.push((async () => {
    const custom = await idbGet('brand/logo');
    if (custom instanceof Blob) {
      const url = URL.createObjectURL(custom);
      try { await setLogoFrom(url); state.userLogo = true; return; } catch { /* битый файл — встроенный */ }
    }
    if (BUNDLED_BRAND.logo) await setLogoFrom(BUNDLED_BRAND.logo).catch(() => {});
  })());
  jobs.push(loadPartners());
  jobs.push(loadCompanyLogos().catch(() => {}));
  await Promise.all(jobs);
}

const USER_FONT_FAMILY = { title: 'G24TitleUser', display: 'G24DisplayUser' };
const userFontFaces = {};

async function applyUserFont(kind, blob) {
  if (userFontFaces[kind]) {
    try { document.fonts.delete(userFontFaces[kind]); } catch { /* уже нет */ }
    userFontFaces[kind] = null;
  }
  state.userFonts[kind] = false;
  if (!blob) return true;
  try {
    const face = new FontFace(USER_FONT_FAMILY[kind], await blob.arrayBuffer());
    await face.load();
    document.fonts.add(face);
    userFontFaces[kind] = face;
    state.userFonts[kind] = true;
    return true;
  } catch {
    return false;
  }
}

function syncFontStretch() {
  for (const kind of ['title', 'display']) {
    const real = (typeof BUNDLED_FONTS !== 'undefined' && BUNDLED_FONTS[kind]) || state.userFonts[kind];
    FONT_STRETCH[kind] = real ? 1 : FALLBACK_STRETCH[kind];
  }
  resetCapCache();
  state.fontsVersion++;
}

function missingFonts() {
  const out = [];
  if (!BUNDLED_FONTS.title && !state.userFonts.title) out.push('Bravo Pro');
  if (!BUNDLED_FONTS.display && !state.userFonts.display) out.push('Nauryz Red Keds');
  return out;
}

async function loadFonts() {
  const specs = ['400 40px G24Sport', '400 40px G24SportLabel', '400 40px G24Title', '400 40px G24Display', '400 40px G24Body', 'italic 400 40px G24Body',
    '700 40px G24Body', 'italic 700 40px G24Body', '500 40px G24Accent', '700 40px G24Accent',
    '400 40px G24TechDemi', '400 40px G24TechCond', '400 40px G24TechNews', '400 40px G24TechItalic'];
  if (document.fonts && document.fonts.load) {
    await Promise.all(specs.map(s => document.fonts.load(s).catch(() => null)));
  }
  for (const kind of ['title', 'display']) {
    const blob = await idbGet('brand/font-' + kind);
    if (blob instanceof Blob) await applyUserFont(kind, blob);
  }
  syncFontStretch();
}

function pickBrandFile(kind) {
  const picker = el.brandPicker;
  picker.accept = kind === 'logo' ? 'image/png,image/webp,image/svg+xml' : '.ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2';
  picker.value = '';
  picker.onchange = async () => {
    const file = picker.files && picker.files[0];
    if (!file) return;
    if (kind === 'logo') {
      const url = URL.createObjectURL(file);
      try {
        await setLogoFrom(url);
        await idbPut('brand/logo', file);
        state.userLogo = true;
        say('Логотип заменён');
      } catch { say('Не получилось открыть картинку'); }
    } else {
      const ok = await applyUserFont(kind, file);
      if (!ok) { say('Этот файл не читается как шрифт'); return; }
      await idbPut('brand/font-' + kind, file);
      say('Шрифт загружен');
    }
    afterBrandChange();
  };
  picker.click();
}

async function resetBrand(kind) {
  if (kind === 'logo') {
    await idbDel('brand/logo');
    state.userLogo = false;
    if (BUNDLED_BRAND.logo) await setLogoFrom(BUNDLED_BRAND.logo).catch(() => {});
  } else {
    await idbDel('brand/font-' + kind);
    await applyUserFont(kind, null);
  }
  afterBrandChange();
}

function afterBrandChange() {
  syncFontStretch();
  if (state.screen === 'home') renderHome();
  else { invalidateThumbs(); refreshEditor(); }
}

/* ------------------------------------------------- партнёры (коллаборация) */
/*
 * Логотипы для коллабораций на обложках (opts.collab, см. drawCoverLogo в
 * render.js). Встроенные — все логотипы бренд-кита WE media group
 * (BUNDLED_PARTNERS, brand/partners/), свои — загружаются в шторке и лежат
 * в IndexedDB под ключом partner/<id> как { name, blob }. Каждый логотип
 * превращается в маску (как наш): по правилам ко-брендинга оба знака одного
 * цвета. В проекте хранится только id: чужой логотип, загруженный на другом
 * устройстве, здесь не найдётся — обложка покажет один наш логотип.
 */
const partners = new Map();   // id → { id, name, user, asset: {white, black, mass, preview} | null }
const PARTNER_PREFIX = 'partner/';
const PARTNER_SIDE = 1000;    // длинная сторона растра маски

function partnerAsset(id) {
  const p = partners.get(id);
  return p ? p.asset : null;
}

/* Доля закрашенных пикселей знака (в его рамке) — «плотность» для баланса. */
function inkMass(canvas) {
  let data;
  try { data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data; } catch { return 0.5; }
  let sum = 0;
  for (let i = 3; i < data.length; i += 4) sum += data[i];
  return sum / 255 / (canvas.width * canvas.height);
}

/* Картинка → белая маска с обрезанными полями. У непрозрачной картинки
   (JPG, PNG на подложке) знак — всё, что отличается от цвета фона в углах. */
function logoMask(img) {
  let [iw, ih] = mediaSize(img);
  if (!iw || !ih) { iw = PARTNER_SIDE; ih = PARTNER_SIDE / 2; }
  const s = PARTNER_SIDE / Math.max(iw, ih);
  const w = Math.max(1, Math.round(iw * s)), hh = Math.max(1, Math.round(ih * s));
  const c = document.createElement('canvas');
  c.width = w; c.height = hh;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, hh);
  const id = ctx.getImageData(0, 0, w, hh);
  const d = id.data;
  let clear = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 200) clear++;
  if (clear < w * hh * 0.01) {
    const bg = [0, 0, 0];
    const corners = [0, w - 1, (hh - 1) * w, (hh - 1) * w + w - 1];
    for (const k of corners) for (let ch = 0; ch < 3; ch++) bg[ch] += d[k * 4 + ch] / corners.length;
    for (let i = 0; i < d.length; i += 4) {
      const diff = Math.max(Math.abs(d[i] - bg[0]), Math.abs(d[i + 1] - bg[1]), Math.abs(d[i + 2] - bg[2]));
      d[i + 3] = Math.round(Math.min(Math.max((diff - 30) / 90, 0), 1) * 255);
    }
  }
  for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = 255;
  ctx.putImageData(id, 0, 0);
  return trimTransparent(c);
}

async function partnerFrom(src) {
  const img = await loadImage(src);
  const white = logoMask(img);
  const mass = inkMass(white);
  if (mass < 0.005 || mass > 0.98) throw new Error('empty logo');
  return { white, black: tint(white, '#000000'), mass, preview: white.toDataURL('image/png') };
}

async function loadPartners() {
  const jobs = [];
  for (const b of (typeof BUNDLED_PARTNERS !== 'undefined' ? BUNDLED_PARTNERS : [])) {
    const p = { id: b.id, name: b.name, user: false, asset: null };
    partners.set(b.id, p);
    jobs.push(partnerFrom(b.src).then(a => { p.asset = a; }).catch(() => partners.delete(b.id)));
  }
  const keys = (await idbKeys()) || [];
  for (const key of keys) {
    if (typeof key !== 'string' || !key.startsWith(PARTNER_PREFIX)) continue;
    jobs.push(idbGet(key).then(async rec => {
      if (!rec || !(rec.blob instanceof Blob)) return;
      const url = URL.createObjectURL(rec.blob);
      try {
        partners.set(key.slice(PARTNER_PREFIX.length),
          { id: key.slice(PARTNER_PREFIX.length), name: rec.name || 'Партнёр', user: true, asset: await partnerFrom(url) });
      } catch { /* битый файл — пропускаем */ }
      URL.revokeObjectURL(url);
    }));
  }
  await Promise.all(jobs);
}

function setCollab(id) {
  const slide = currentSlide();
  pushUndo();
  if (id) slide.opts.collab = id;
  else delete slide.opts.collab;
  commit({ panel: true });
}

function uploadPartner() {
  const picker = el.brandPicker;
  picker.accept = 'image/png,image/webp,image/svg+xml,image/jpeg';
  picker.value = '';
  picker.onchange = async () => {
    const file = picker.files && picker.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    let asset;
    try { asset = await partnerFrom(url); } catch { asset = null; }
    URL.revokeObjectURL(url);
    if (!asset) { say('Не получилось выделить логотип — нужен PNG с прозрачным фоном, SVG или картинка на ровном фоне'); return; }
    const id = 'u-' + Date.now().toString(36);
    const name = (file.name || '').replace(/\.[^.]+$/, '').trim() || 'Партнёр';
    await idbPut(PARTNER_PREFIX + id, { name, blob: file });
    partners.set(id, { id, name, user: true, asset });
    closeSheet();
    setCollab(id);
    say('Логотип партнёра добавлен');
  };
  picker.click();
}

async function deletePartner(id) {
  const p = partners.get(id);
  if (!p || !p.user) return;
  await idbDel(PARTNER_PREFIX + id);
  partners.delete(id);
  // на слайдах этого проекта убираем ссылку на удалённый логотип
  let used = false;
  for (const slide of state.project.slides) if (slide.opts.collab === id) used = true;
  if (used) {
    pushUndo();
    for (const slide of state.project.slides) if (slide.opts.collab === id) delete slide.opts.collab;
    commit({ panel: true });
  }
  say('Логотип «' + p.name + '» удалён');
  openCollabSheet();
}

function partnerChip(p) {
  const chip = h('span', { class: 'partner-chip' });
  if (p && p.asset) chip.append(h('img', { src: p.asset.preview, alt: '' }));
  return chip;
}

function openCollabSheet() {
  const slide = currentSlide();
  const cur = slide.opts.collab || null;
  const opt = (p, label) => {
    const b = h('button', { type: 'button', class: 'partner-opt' + ((p ? p.id : null) === cur ? ' current' : ''),
      'aria-pressed': String((p ? p.id : null) === cur) },
      p ? partnerChip(p) : h('span', { class: 'partner-chip none', text: 'Только наш' }),
      h('span', { class: 'partner-name', text: label }));
    b.addEventListener('click', () => { closeSheet(); setCollab(p ? p.id : null); });
    if (!p || !p.user) return b;
    const del = iconBtn('trash', 'Удалить логотип «' + p.name + '»', e => { e.stopPropagation(); deletePartner(p.id); }, 'sm partner-del');
    return h('div', { class: 'partner-cell' }, b, del);
  };
  const list = [...partners.values()].filter(p => p.asset);
  const own = list.filter(p => !p.user), mine = list.filter(p => p.user);
  const body = h('div', {},
    h('div', { class: 'sheet-group' }, h('div', { class: 'partner-grid' },
      opt(null, 'Без партнёра'), own.map(p => opt(p, p.name)))),
    h('div', { class: 'sheet-group' }, h('h4', { text: 'Свои логотипы' }),
      mine.length ? h('div', { class: 'partner-grid' }, mine.map(p => opt(p, p.name))) : null,
      btn('btn btn-outline btn-sm', 'upload-simple', 'Загрузить логотип партнёра', () => uploadPartner()),
      h('p', { class: 'sheet-note', text: 'PNG с прозрачным фоном или SVG, подойдёт и картинка на ровном фоне. ' +
        'Логотип станет одноцветным, как наш, а размер подберётся сам: по правилам ко-брендинга ' +
        'наш логотип слева, между ними линия, знак партнёра не больше чем в 1,6 раза выше нашего. ' +
        'Свои логотипы хранятся только на этом устройстве.' })));
  openSheet('Коллаборация', body);
}

/* ------------------------------------------- логотипы компаний (вакансии) */
/*
 * «Вакансии ЦА»: в белой плашке вместо названия компании можно поставить
 * логотип (slide.opts.companyMode = 'logo', opts.companyLogo = id). Файлы —
 * в IndexedDB под ключом joblogo/<id> как { name, blob }, чтобы следующий
 * пост той же компании собрать в одно касание; в проекте хранится только
 * id (на другом устройстве логотипа не будет — плашка покажет подсказку).
 * Ровный фон картинки (JPG, PNG на подложке) вырезается, поля обрезаются.
 * asset: { color — в своих цветах, mono — синим (opts.logoTint), preview }.
 */
const companyLogos = new Map();   // id → { id, name, asset }
const COMPANY_LOGO_PREFIX = 'joblogo/';
const COMPANY_LOGO_SIDE = 900;
const COMPANY_LOGO_TINT = '#3856F8';   // как текст плашки (JOB_PILL_TEXT)

function companyLogoAsset(id) {
  const l = companyLogos.get(id);
  return l ? l.asset : null;
}

async function companyLogoFrom(src) {
  const img = await loadImage(src);
  let [iw, ih] = mediaSize(img);
  if (!iw || !ih) { iw = COMPANY_LOGO_SIDE; ih = COMPANY_LOGO_SIDE / 2; }
  const k = COMPANY_LOGO_SIDE / Math.max(iw, ih);
  const w = Math.max(1, Math.round(iw * k)), hh = Math.max(1, Math.round(ih * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = hh;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, hh);
  const id = ctx.getImageData(0, 0, w, hh);
  const d = id.data;
  // непрозрачная картинка: фон — цвет углов, знак — всё, что от него отличается
  let clear = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 200) clear++;
  if (clear < w * hh * 0.01) {
    const bg = [0, 0, 0];
    const corners = [0, w - 1, (hh - 1) * w, (hh - 1) * w + w - 1];
    for (const q of corners) for (let ch = 0; ch < 3; ch++) bg[ch] += d[q * 4 + ch] / corners.length;
    for (let i = 0; i < d.length; i += 4) {
      const diff = Math.max(Math.abs(d[i] - bg[0]), Math.abs(d[i + 1] - bg[1]), Math.abs(d[i + 2] - bg[2]));
      d[i + 3] = Math.round(Math.min(Math.max((diff - 30) / 90, 0), 1) * 255);
    }
  }
  let ink = 0;
  for (let i = 3; i < d.length; i += 4) ink += d[i];
  ink /= 255 * w * hh;
  if (ink < 0.003) throw new Error('empty logo');
  ctx.putImageData(id, 0, 0);
  const color = trimTransparent(c);
  // белый на белой плашке не виден — такой логотип сразу просится «одним цветом»
  const cd = color.getContext('2d').getImageData(0, 0, color.width, color.height).data;
  let light = 0, n = 0;
  for (let i = 0; i < cd.length; i += 4) {
    if (cd[i + 3] < 128) continue;
    n++;
    if (cd[i] > 225 && cd[i + 1] > 225 && cd[i + 2] > 225) light++;
  }
  const mono = tint(color, COMPANY_LOGO_TINT);
  const white = Boolean(n && light / n > 0.6);
  // превью белого логотипа — синим, иначе на белой плашке его не видно
  return { color, mono, white, preview: (white ? mono : color).toDataURL('image/png') };
}

async function loadCompanyLogos() {
  const keys = (await idbKeys()) || [];
  await Promise.all(keys.filter(key => typeof key === 'string' && key.startsWith(COMPANY_LOGO_PREFIX)).map(key =>
    idbGet(key).then(async rec => {
      if (!rec || !(rec.blob instanceof Blob)) return;
      const url = URL.createObjectURL(rec.blob);
      try {
        const lid = key.slice(COMPANY_LOGO_PREFIX.length);
        companyLogos.set(lid, { id: lid, name: rec.name || 'Логотип', asset: await companyLogoFrom(url) });
      } catch { /* битый файл — пропускаем */ }
      URL.revokeObjectURL(url);
    })));
}

function setCompanyLogo(id, white) {
  const slide = currentSlide();
  if (!slide) return;
  pushUndo();
  slide.opts.companyMode = 'logo';
  if (id) slide.opts.companyLogo = id;
  else delete slide.opts.companyLogo;
  // белый логотип на белой плашке пропал бы — сразу синим
  if (white) slide.opts.logoTint = true;
  commit({ panel: true });
}

function uploadCompanyLogo() {
  const picker = el.brandPicker;
  picker.accept = 'image/png,image/webp,image/svg+xml,image/jpeg';
  picker.value = '';
  picker.onchange = async () => {
    const file = picker.files && picker.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    let asset;
    try { asset = await companyLogoFrom(url); } catch { asset = null; }
    URL.revokeObjectURL(url);
    if (!asset) { say('Не получилось выделить логотип — нужен PNG с прозрачным фоном, SVG или картинка на ровном фоне'); return; }
    const id = 'c-' + Date.now().toString(36);
    const name = (file.name || '').replace(/\.[^.]+$/, '').trim() || 'Логотип';
    await idbPut(COMPANY_LOGO_PREFIX + id, { name, blob: file });
    companyLogos.set(id, { id, name, asset });
    closeSheet();
    setCompanyLogo(id, asset.white);
    say('Логотип добавлен');
  };
  picker.click();
}

async function deleteCompanyLogo(id) {
  const l = companyLogos.get(id);
  if (!l) return;
  await idbDel(COMPANY_LOGO_PREFIX + id);
  companyLogos.delete(id);
  if (state.project && state.project.slides.some(x => x.opts.companyLogo === id)) {
    pushUndo();
    for (const x of state.project.slides) if (x.opts.companyLogo === id) delete x.opts.companyLogo;
    commit({ panel: true });
  }
  say('Логотип «' + l.name + '» удалён');
  openCompanyLogoSheet();
}

function openCompanyLogoSheet() {
  const slide = currentSlide();
  const cur = slide && slide.opts.companyLogo;
  const list = [...companyLogos.values()];
  const cell = l => {
    const b = h('button', { type: 'button', class: 'partner-opt' + (l.id === cur ? ' current' : ''), 'aria-pressed': String(l.id === cur) },
      h('span', { class: 'partner-chip company' }, h('img', { src: l.asset.preview, alt: '' })),
      h('span', { class: 'partner-name', text: l.name }));
    b.addEventListener('click', () => { closeSheet(); setCompanyLogo(l.id, l.asset.white && !slide.opts.logoTint); });
    const del = iconBtn('trash', 'Удалить логотип «' + l.name + '»', e => { e.stopPropagation(); deleteCompanyLogo(l.id); }, 'sm partner-del');
    return h('div', { class: 'partner-cell' }, b, del);
  };
  const body = h('div', {},
    h('div', { class: 'sheet-group' },
      list.length ? h('div', { class: 'partner-grid' }, list.map(cell)) : null,
      btn('btn btn-outline btn-sm', 'upload-simple', 'Загрузить логотип', () => uploadCompanyLogo()),
      h('p', { class: 'sheet-note', text: 'PNG с прозрачным фоном или SVG, подойдёт и картинка на ровном фоне — ' +
        'фон уберётся, поля обрежутся. Логотипы хранятся только на этом устройстве и пригодятся для следующих вакансий.' })));
  openSheet('Логотип компании', body);
}

/* Форма: «Название / Логотип» над полем компании. */
function buildCompanyField(slide, index) {
  const logo = slide.opts.companyMode === 'logo';
  const mode = segControl([['text', 'Название'], ['logo', 'Логотип']], logo ? 'logo' : 'text', v => {
    pushUndo();
    if (v === 'logo') slide.opts.companyMode = 'logo';
    else delete slide.opts.companyMode;
    commit({ panel: true });
    if (v === 'logo' && !slide.opts.companyLogo) openCompanyLogoSheet();
  }, 'Компания: название или логотип');
  const head = h('div', { class: 'look-row' }, h('span', { class: 'lbl', text: 'Компания' }), mode);
  if (!logo) {
    return h('div', { class: 'company-field' }, head, buildField(slide, 'company', index));
  }
  const l = slide.opts.companyLogo && companyLogos.get(slide.opts.companyLogo);
  const pick = h('button', { type: 'button', class: 'btn btn-outline btn-sm collab-pick' },
    l ? h('span', { class: 'partner-chip company' }, h('img', { src: l.asset.preview, alt: '' })) : iconSpan('upload-simple'),
    l ? l.name : (slide.opts.companyLogo ? 'Логотипа нет на этом устройстве' : 'Выбрать логотип'));
  pick.addEventListener('click', () => openCompanyLogoSheet());
  return h('div', { class: 'company-field' }, head,
    h('div', { class: 'look-row' }, h('span', { class: 'lbl', text: 'Логотип' }), pick),
    switchRow('Одним цветом (синим)', Boolean(slide.opts.logoTint), v => setOpt('logoTint', v)));
}

/* ------------------------------------------------------------------ фото */

/* Раскодирование через <img>, а не createImageBitmap: <img> везде учитывает
   EXIF-поворот, а createImageBitmap в части версий Safari — нет, и
   вертикальные фото с iPhone ложились бы боком. */
function decodeBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => { img._url = url; resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
    img.src = url;
  });
}
function releaseImage(img) {
  if (!img) return;
  if (img._url) { URL.revokeObjectURL(img._url); img._url = null; img.removeAttribute('src'); }
  if (typeof img.close === 'function') img.close();
}

function downscale(src, max) {
  const [w, h] = mediaSize(src);
  const s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

/*
 * Коррекция фото (вкладка «Фото»): slide.photo.adj = {bright, contrast, sat,
 * warm}, каждое от −100 до 100, 0 — как есть (нули не храним). Считаем по
 * пикселям, а не через ctx.filter: в Safari фильтр у canvas появился поздно,
 * а «тепло» им не сделать. Превью берёт исправленную копию m.prev из кеша,
 * экспорт исправляет оригинал. Видео не правим: каждый кадр по пикселям —
 * слишком медленно для записи в реальном времени.
 */
const ADJ_KEYS = ['bright', 'contrast', 'sat', 'warm'];
const ADJ_CACHE_MAX = 6;
const ADJ_SMALL = 640;             // копия для миниатюр и для превью, пока тянут ползунок
const ADJ_BAND = 256;              // строк за один getImageData — меньше памяти на больших фото
const adjCache = new Map();        // `${photoId}|${сигнатура}` → canvas, по давности использования

function photoAdj(slide, ph = slide && slide.photo) {
  const a = ph && ph.adj;
  return a && ADJ_KEYS.some(k => a[k]) ? a : null;
}
function adjSig(a) { return ADJ_KEYS.map(k => a[k] || 0).join(','); }
function normalizeAdj(a) {
  if (!a || typeof a !== 'object') return null;
  const out = {};
  for (const k of ADJ_KEYS) {
    const v = Math.round(clamp(Number(a[k]) || 0, -100, 100));
    if (v) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

/* Яркость — гамма (светлеют средние тона, света не выбиваются; темнее —
   ещё и светлые места притушаются, иначе белое небо так и осталось бы
   белым), контраст —
   вокруг середины, насыщенность через яркость Rec. 709 (−100 = ч/б), тепло —
   усиление красного и ослабление синего (или наоборот). */
function adjustPixels(d, a) {
  const gamma = Math.pow(2, -(a.bright || 0) / 100 * 0.8);
  const dim = 1 + Math.min(0, a.bright || 0) / 100 * 0.35;
  const c = (a.contrast || 0) / 100;
  const ct = c >= 0 ? 1 + c * 0.6 : 1 + c * 0.5;
  const s = 1 + (a.sat || 0) / 100;
  const w = (a.warm || 0) / 100;
  const gr = 1 + 0.1 * w, gg = 1 + 0.02 * w, gb = 1 - 0.14 * w;
  const tone = new Float32Array(256);
  for (let i = 0; i < 256; i++) tone[i] = ((Math.pow(i / 255, gamma) * dim - 0.5) * ct + 0.5) * 255;
  for (let i = 0; i < d.length; i += 4) {
    let r = tone[d[i]], g = tone[d[i + 1]], b = tone[d[i + 2]];
    if (s !== 1) {
      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = y + (r - y) * s; g = y + (g - y) * s; b = y + (b - y) * s;
    }
    d[i] = r * gr; d[i + 1] = g * gg; d[i + 2] = b * gb;   // Uint8ClampedArray сам обрежет 0…255
  }
}

function adjustImage(src, a) {
  const [w, h] = mediaSize(src);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(src, 0, 0);
  for (let y = 0; y < h; y += ADJ_BAND) {
    const img = ctx.getImageData(0, y, w, Math.min(ADJ_BAND, h - y));
    adjustPixels(img.data, a);
    ctx.putImageData(img, 0, y);
  }
  return c;
}
function freeCanvas(c) { if (c) { c.width = 0; c.height = 0; } }

/* То, что рисуется в слоте фото на превью: оригинал или исправленная копия.
   small — хватит копии поменьше (миниатюра; превью, пока тянут ползунок:
   полный пересчёт на телефоне — заметная доля секунды). */
function slidePhoto(slide, m, small, ph = slide.photo) {
  if (!m) return null;
  const a = !isVideoMedia(m) && !state.adjOff && photoAdj(slide, ph);
  if (!a) return m.prev;
  const key = ph.id + (small ? '|s|' : '|') + adjSig(a);
  let c = adjCache.get(key);
  if (c) adjCache.delete(key);
  else c = adjustImage(small ? m.small || (m.small = downscale(m.prev, ADJ_SMALL)) : m.prev, a);
  adjCache.set(key, c);
  while (adjCache.size > ADJ_CACHE_MAX) {
    const [old, oc] = adjCache.entries().next().value;
    adjCache.delete(old);
    freeCanvas(oc);
  }
  return c;
}
function dropAdjCache() { adjCache.forEach(freeCanvas); adjCache.clear(); }

function canvasToBlob(canvas, type, quality) {
  return new Promise(resolve => canvas.toBlob(resolve, type, quality));
}

/*
 * HEIC/HEIF (фото с iPhone). Safari раскодирует их сам, Chrome, Firefox и
 * Edge — нет: для них декодер libheif (vendor/heic-to.js, ~3 МБ) грузится
 * отдельным файлом при первом таком фото, а не вшит в страницу. Дальше
 * сервис-воркер держит его в кеше. В проект фото всё равно ложится JPEG.
 */
const HEIC_LIB = 'vendor/heic-to.js';
const HEIC_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'];
let heicLib = null;

async function isHeicFile(file) {
  if (/hei[cf]/i.test(file.type || '') || /\.hei[cf]$/i.test(file.name || '')) return true;
  // тип у файла бывает пустым (Windows) — смотрим на заголовок ftyp
  try {
    const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const box = String.fromCharCode(...head.subarray(4, 8));
    const brand = String.fromCharCode(...head.subarray(8, 12));
    return box === 'ftyp' && HEIC_BRANDS.includes(brand);
  } catch { return false; }
}

function loadHeicLib() {
  if (!heicLib) {
    heicLib = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = HEIC_LIB;
      script.onload = () => (window.HeicTo ? resolve(window.HeicTo) : reject(new Error('heic-to')));
      script.onerror = () => reject(new Error('heic-to'));
      document.head.append(script);
    }).catch(err => { heicLib = null; throw err; });   // не загрузился — в следующий раз попробуем снова
  }
  return heicLib;
}

/* HEIC → ImageBitmap (поворот из файла libheif уже применил). */
async function decodeHeic(file) {
  let HeicTo;
  try { HeicTo = await loadHeicLib(); } catch {
    throw new Error(navigator.onLine === false
      ? 'Для HEIC нужен интернет: при первом таком фото загружается декодер'
      : 'Не получилось загрузить декодер HEIC — попробуйте ещё раз');
  }
  try { return await HeicTo({ blob: file, type: 'bitmap' }); } catch {
    throw new Error('Не получилось открыть HEIC — файл повреждён или это не фото');
  }
}

/*
 * Файл → фото проекта: уменьшаем до PHOTO_MAX (для хранения и экспорта) и
 * до PREVIEW_MAX (для превью), кладём в IndexedDB. Возвращает id фото.
 */
async function importPhoto(file) {
  let img, heic = false;
  try { img = await decodeBlob(file); } catch {
    if (!(await isHeicFile(file))) throw new Error('Не получилось открыть фото');
    img = await decodeHeic(file);
    heic = true;
  }
  const [w, h] = mediaSize(img);
  let blob = file;
  let fw = w, fh = h;
  // не JPEG/PNG/WebP (HEIC, GIF…) пересохраняем в JPEG — его откроет любой браузер
  const plain = !heic && /image\/(jpeg|png|webp)/.test(file.type);
  if (Math.max(w, h) > PHOTO_MAX || !plain) {
    const big = downscale(img, PHOTO_MAX);
    fw = big.width; fh = big.height;
    // PNG и WebP могут быть с прозрачностью (вырезанный фон) — остаются PNG
    const alpha = plain && /png|webp/.test(file.type);
    blob = await canvasToBlob(big, alpha ? 'image/png' : 'image/jpeg', 0.92) || file;
    big.width = big.height = 0;
  }
  const prev = downscale(img, PREVIEW_MAX);
  releaseImage(img);
  const id = newId();
  media.set(id, { blob, prev, w: fw, h: fh });
  if (state.project) await idbPut(state.project.id + '/' + id, blob);
  return id;
}

/* Подгружает из IndexedDB фото, которых ещё нет в памяти. */
function ensureMedia(projectId, ids) {
  const jobs = [];
  for (const id of ids) {
    if (!id || media.has(id) || loadingMedia.has(id)) continue;
    const job = (async () => {
      const blob = await idbGet(projectId + '/' + id);
      if (!(blob instanceof Blob)) return;
      try {
        if (/^video\//.test(blob.type)) {
          media.set(id, await createVideoMedia(blob));
          return;
        }
        const img = await decodeBlob(blob);
        const [w, h] = mediaSize(img);
        media.set(id, { blob, prev: downscale(img, PREVIEW_MAX), w, h });
        releaseImage(img);
      } catch { /* битый файл — просто без фото */ }
    })().finally(() => loadingMedia.delete(id));
    loadingMedia.set(id, job);
    jobs.push(job);
  }
  return Promise.all(jobs);
}

function freeMedia() {
  stopPlayback();
  for (const m of media.values()) {
    if (m.kind === 'video') releaseVideo(m.prev);
    else if (m.prev) { m.prev.width = 0; m.prev.height = 0; }
    freeCanvas(m.small);
  }
  media.clear();
  dropAdjCache();
}

/* ------------------------------------------------------------------ видео */
/*
 * Видео живёт как <video> на blob-URL (в DOM не вставляется): для превью и
 * миниатюр рисуем его текущий кадр, как картинку. Фрагмент задаётся на
 * слайде — slide.photo.start / end (секунды), так что у дубликатов слайда
 * с одним и тем же видео фрагменты могут быть разными.
 *
 * Звук при экспорте берём через Web Audio (createMediaElementSource →
 * MediaStreamDestination), а не video.captureStream(): его нет в Safari.
 * Узел-источник создаётся один раз на элемент, и после этого звук элемента
 * идёт только через граф — поэтому при записи его не слышно, а для
 * просмотра со звуком узел подключаем к динамикам (routeToSpeakers).
 */
const VIDEO_LIMIT = { carousel: 60, reels: 90 };   // Instagram: видео в карусели — до 60 с
const VIDEO_EXPORT_WIDTH = 1080;   // видео пишем в 1080 по ширине — Instagram всё равно ужмёт, телефону легче
const MIN_CLIP = 0.5;
const STOP_GRACE_MS = 350;          // MediaRecorder: stop() раньше onstart даёт пустой файл

function isVideoFile(file) {
  return /^video\//.test(file.type || '') || /\.(mp4|mov|m4v|webm|3gp)$/i.test(file.name || '');
}
function isVideoMedia(m) { return Boolean(m && m.kind === 'video'); }
function slideMedia(slide) { return slide && slide.photo ? media.get(slide.photo.id) : null; }

function waitEvent(target, name, ms) {
  return new Promise(resolve => {
    let timer = null;
    const done = ok => { clearTimeout(timer); target.removeEventListener(name, on); resolve(ok); };
    const on = () => done(true);
    target.addEventListener(name, on);
    timer = setTimeout(() => done(false), ms);
  });
}

function seekVideo(video, t) {
  if (Math.abs(video.currentTime - t) < 0.02 && video.readyState >= 2) return Promise.resolve(true);
  const p = waitEvent(video, 'seeked', 4000);
  video.currentTime = t;
  return p;
}

/* Blob → <video> с загруженным первым кадром и известной длительностью. */
async function createVideoMedia(blob) {
  const video = document.createElement('video');
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.muted = true;
  video.preload = 'auto';
  video._url = URL.createObjectURL(blob);
  const meta = waitEvent(video, 'loadedmetadata', 15000);
  const failed = waitEvent(video, 'error', 15000);
  video.src = video._url;
  const ok = await Promise.race([meta, failed.then(() => false)]);
  if (!ok || video.error || !video.videoWidth) { releaseVideo(video); throw new Error('video'); }
  // у записей MediaRecorder длительность бывает Infinity, пока не дойти до конца
  if (!isFinite(video.duration)) {
    const dur = waitEvent(video, 'durationchange', 3000);
    video.currentTime = 1e7;
    await dur;
    await seekVideo(video, 0);
  }
  // iOS не показывает кадр, пока видео хоть раз не проиграли (без звука можно)
  if (video.readyState < 2) {
    try { await video.play(); video.pause(); } catch { /* покажем, когда догрузится */ }
  }
  await seekVideo(video, Math.min(0.05, (video.duration || 1) / 2));
  video.addEventListener('seeked', () => { if (!playback) { thumbSig.clear(); scheduleRender(); } });
  video.addEventListener('loadeddata', () => { thumbSig.clear(); scheduleRender(); });
  return { kind: 'video', blob, prev: video, w: video.videoWidth, h: video.videoHeight,
           duration: isFinite(video.duration) ? video.duration : 0 };
}

function releaseVideo(video) {
  if (!video) return;
  try { video.pause(); } catch { /* уже нет */ }
  if (video._url) { URL.revokeObjectURL(video._url); video._url = null; }
  video.removeAttribute('src');
  try { video.load(); } catch { /* ок */ }
}

async function importVideo(file) {
  let entry;
  try { entry = await createVideoMedia(file); } catch {
    throw new Error('Не получилось открыть видео — этот формат браузер не проигрывает');
  }
  const id = newId();
  media.set(id, entry);
  if (state.project) {
    const saved = await idbPut(state.project.id + '/' + id, file);
    if (!saved) say('Видео не поместилось в память браузера — после перезагрузки его нужно будет добавить заново', 6000);
  }
  return id;
}

function importMedia(file) {
  return isVideoFile(file) ? importVideo(file) : importPhoto(file);
}

function videoLimit(slide) {
  const L = layoutOf(slide);
  return L.H / L.W > 1.5 ? VIDEO_LIMIT.reels : VIDEO_LIMIT.carousel;
}

/* Фрагмент видео на слайде, приведённый к длине ролика. */
function clipOf(slide, m = slideMedia(slide)) {
  const d = (m && m.duration) || 0;
  if (!d) return { start: 0, end: 0, length: 0 };
  const start = clamp(Number(slide.photo.start) || 0, 0, Math.max(0, d - MIN_CLIP));
  let end = Number(slide.photo.end) > 0 ? Number(slide.photo.end) : Math.min(d, videoLimit(slide));
  end = clamp(end, Math.min(d, start + MIN_CLIP), d);
  return { start, end, length: end - start };
}

function formatTime(t) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1).replace('.', ',');
}

/* Кадр начала фрагмента — чтобы превью и миниатюры показывали то, с чего начнётся видео. */
function showClipStart(slide) {
  const m = slideMedia(slide);
  if (!isVideoMedia(m) || playback) return;
  seekVideo(m.prev, clipOf(slide, m).start);
}

let audioCtx = null;
function getAudioCtx() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!audioCtx) { try { audioCtx = new AC(); } catch { return null; } }
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}
function audioSource(video) {
  if (video._src !== undefined) return video._src;
  const ctx = getAudioCtx();
  try { video._src = ctx ? ctx.createMediaElementSource(video) : null; } catch { video._src = null; }
  return video._src;
}

/* Вызывается прямо в обработчике нажатия «Сохранить»: iOS разрешает звук и
   AudioContext только из жеста пользователя. Узел создаём заранее — после
   этого пробный play() не слышно. */
function primeVideoAudio(slides) {
  const ctx = getAudioCtx();
  if (!ctx) return;
  for (const slide of slides) {
    const m = slideMedia(slide);
    if (!isVideoMedia(m)) continue;
    const v = m.prev;
    if (!audioSource(v)) continue;
    // play() внутри жеста «разрешает» элементу звук; сразу же pause() —
    // синхронно, без .then(): отложенная пауза прилетала уже во время записи
    // и замораживала видео на первом кадре
    v.muted = false;
    const p = v.play();
    v.pause();
    if (p && p.catch) p.catch(() => {});
  }
}

/* ---- просмотр видео на превью */
let playback = null;   // { slideId, video, raf, lastDraw, speakers }

function togglePlayback() {
  if (playback) { stopPlayback(); return; }
  const slide = currentSlide();
  const m = slideMedia(slide);
  if (!isVideoMedia(m)) return;
  const v = m.prev;
  const clip = clipOf(slide, m);
  if (v.currentTime < clip.start || v.currentTime >= clip.end - 0.05) v.currentTime = clip.start;
  playback = { slideId: slide.id, video: v, raf: 0, lastDraw: 0, speakers: false };
  if (v._src && audioCtx) { v._src.connect(audioCtx.destination); playback.speakers = true; getAudioCtx(); }
  v.muted = false;
  const p = v.play();
  if (p && p.catch) p.catch(() => { v.muted = true; v.play().catch(() => stopPlayback()); });
  const tick = now => {
    if (!playback) return;
    const cur = state.project && state.project.slides.find(x => x.id === playback.slideId);
    const c = cur ? clipOf(cur, m) : clip;
    if (v.currentTime >= c.end || v.ended) {
      v.currentTime = c.start;
      if (v.paused) v.play().catch(() => {});
    }
    if (now - playback.lastDraw > 33) { playback.lastDraw = now; renderStage(); }
    playback.raf = requestAnimationFrame(tick);
  };
  playback.raf = requestAnimationFrame(tick);
  renderOverlay();
  syncPlayButtons();
}

function stopPlayback() {
  if (!playback) return;
  const { video, raf, speakers } = playback;
  cancelAnimationFrame(raf);
  playback = null;
  video.pause();
  video.muted = true;
  if (speakers && video._src && audioCtx) { try { video._src.disconnect(audioCtx.destination); } catch { /* ок */ } }
  if (state.screen === 'editor') { thumbSig.clear(); scheduleRender(); }
  syncPlayButtons();
}

function syncPlayButtons() {
  document.querySelectorAll('[data-play-toggle]').forEach(b => {
    const on = Boolean(playback);
    b.replaceChildren(iconSpan(on ? 'pause' : 'play'), document.createTextNode(b.dataset.label === 'short' ? '' : (on ? 'Пауза' : 'Смотреть')));
    b.setAttribute('aria-label', on ? 'Пауза' : 'Смотреть');
  });
}

/* ---- запись видео-слайда */
const RECORDER_TYPES = {
  audio: ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4',
          'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'],
  silent: ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4',
           'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'],
};
function recorderType(withAudio) {
  if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return null;
  for (const t of RECORDER_TYPES[withAudio ? 'audio' : 'silent']) {
    try { if (MediaRecorder.isTypeSupported(t)) return t; } catch { /* дальше */ }
  }
  return null;
}
function canRecordVideo() {
  return Boolean(window.MediaRecorder && HTMLCanvasElement.prototype.captureStream && recorderType(false));
}
function videoExt() {
  const t = recorderType(false) || '';
  return t.startsWith('video/mp4') ? 'mp4' : 'webm';
}

/*
 * Проигрывает фрагмент и пишет canvas (+ звук ролика) через MediaRecorder.
 * Порядок как в Card Maker, проверенный замерами: запись стартует до
 * воспроизведения, а останавливается не раньше STOP_GRACE_MS после onstart
 * (иначе пустой файл или один кадр); всё это время рисуем последний кадр.
 */
async function recordVideoSlide(slide, index, onProgress, story = false) {
  const m = slideMedia(slide);
  const L = layoutOf(slide);
  const v = m.prev;
  const clip = clipOf(slide, m);
  // сторис: слайд карточкой на фоне, фон — один раз по первому кадру
  const k = story ? STORY_CARD.w / L.W : (L.H < L.W ? 1 : VIDEO_EXPORT_WIDTH / L.W);
  const canvas = document.createElement('canvas');
  canvas.width = story ? STORY_W : Math.round(L.W * k);
  canvas.height = story ? STORY_H : Math.round(L.H * k);
  const ctx = canvas.getContext('2d');
  const env = envFor(slide, index, { ghost: false, k, photo: v });
  let base = null;
  const draw = () => {
    if (base) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(base, 0, 0);
      ctx.save();
      storyCardPath(ctx);
      ctx.clip();
      ctx.setTransform(k, 0, 0, k, STORY_CARD.x, STORY_CARD.y);
      ctx.imageSmoothingQuality = 'high';
      renderSlide(ctx, slide, env);
      ctx.restore();
      return;
    }
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.imageSmoothingQuality = 'high';
    renderSlide(ctx, slide, env);
  };

  v.pause();
  await seekVideo(v, clip.start);
  if (story) {
    const small = document.createElement('canvas');
    const sk = 288 / L.W;
    small.width = 288;
    small.height = Math.round(L.H * sk);
    const sctx = small.getContext('2d');
    sctx.setTransform(sk, 0, 0, sk, 0, 0);
    renderSlide(sctx, slide, Object.assign({}, env, { k: sk }));
    const back = storyBackdrop(small);
    base = storyBase(back);
    freeCanvas(back);
    freeCanvas(small);
  }
  draw();

  const stream = canvas.captureStream(30);
  const src = audioSource(v);
  let dest = null;
  if (src && audioCtx) {
    try { dest = audioCtx.createMediaStreamDestination(); src.connect(dest); } catch { dest = null; }
  }
  const audioTracks = dest ? dest.stream.getAudioTracks() : [];
  const tracks = [...stream.getVideoTracks(), ...audioTracks];
  const type = recorderType(audioTracks.length > 0) || recorderType(false);
  let recorder;
  try {
    recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: type, videoBitsPerSecond: 10000000, audioBitsPerSecond: 160000 });
  } catch {
    recorder = new MediaRecorder(new MediaStream(tracks));
  }
  const chunks = [];
  recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  const stopped = new Promise(resolve => { recorder.onstop = resolve; });
  let startedAt = 0;
  recorder.onstart = () => { startedAt = performance.now(); };
  recorder.start(500);

  v.muted = !dest;
  try { await v.play(); } catch {
    v.muted = true;
    try { await v.play(); } catch { /* дорисуем кадр как есть */ }
  }

  await new Promise(resolve => {
    const hardStop = performance.now() + clip.length * 1000 + 8000;
    let endedAt = 0;
    let lastKick = performance.now();
    const tick = () => {
      draw();
      const now = performance.now();
      if (onProgress) onProgress(clamp((v.currentTime - clip.start) / clip.length, 0, 1));
      if (!endedAt && (v.currentTime >= clip.end - 0.01 || v.ended)) {
        endedAt = now;
        v.pause();
      } else if (!endedAt && v.paused && now - lastKick > 400) {
        // кто-то (система, другая вкладка) поставил на паузу — продолжаем
        lastKick = now;
        v.play().catch(() => {});
      }
      if (now > hardStop || (endedAt && startedAt && now - startedAt > STOP_GRACE_MS && now - endedAt > 120)) {
        v.pause();
        resolve();
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  recorder.stop();
  await stopped;
  if (dest) { try { src.disconnect(dest); } catch { /* ок */ } }
  v.muted = true;
  stream.getTracks().forEach(t => t.stop());
  canvas.width = canvas.height = 0;
  freeCanvas(base);
  const mime = (recorder.mimeType || type || 'video/webm').split(';')[0];
  return new Blob(chunks, { type: mime });
}

/* ------------------------------------------------------------- проекты */

function newSlide(layout) {
  const L = LAYOUTS[layout];
  return { id: newId(), layout, fields: L && L.defaults ? L.defaults() : {}, opts: {}, size: {}, photo: null };
}

/* Перешли на макет со значениями по умолчанию (погода) — заполняем пустые поля. */
function fillDefaults(slide) {
  const L = layoutOf(slide);
  if (!L.defaults) return;
  for (const [key, value] of Object.entries(L.defaults())) {
    if (!(slide.fields[key] || '').trim()) slide.fields[key] = value;
  }
}

function currentSlide() {
  return state.project ? state.project.slides[state.current] : null;
}
function layoutOf(slide) {
  return LAYOUTS[slide && slide.layout] || LAYOUTS.post;
}
function rubricOf(project = state.project) {
  return RUBRIC_BY_ID[project && project.rubric] || RUBRICS[0];
}

/* Номер карточки среди слайдов того же макета — для подсказки «02. Заголовок». */
function cardNo(index) {
  const slides = state.project.slides;
  const layout = slides[index].layout;
  let n = 0;
  for (let i = 0; i <= index; i++) if (slides[i].layout === layout) n++;
  return n;
}

/* Несколько мест под фото (макеты The Tech: спикеры, иконка приложения):
   первое — slide.photo, остальные — slide.more[k-1]. В них только картинки,
   без видео, коррекции и поворота. */
function photoSlots(L) { return L.photo ? L.slots || 1 : 0; }
function photoAt(slide, k = 0) { return k ? (slide.more && slide.more[k - 1]) || null : slide.photo; }
function setPhotoAt(slide, k, value) {
  if (!k) { slide.photo = value; return; }
  const more = slide.more ? slide.more.slice() : [];
  while (more.length < k) more.push(null);
  more[k - 1] = value;
  if (more.some(Boolean)) slide.more = more;
  else delete slide.more;
}

function readDrafts() {
  const list = readJson(STORE_DRAFTS, []);
  return Array.isArray(list) ? list.filter(d => d && d.id && d.data) : [];
}
function writeDrafts(list) {
  if (!writeJson(STORE_DRAFTS, list)) {
    say('Не удалось сохранить: память браузера заполнена — удалите старые черновики');
    return false;
  }
  return true;
}

function projectData(p = state.project) {
  return { v: 1, name: p.name, nameAuto: Boolean(p.nameAuto), rubric: p.rubric, slides: p.slides };
}

function normalizeSlides(slides) {
  return (Array.isArray(slides) ? slides : []).filter(s => s && LAYOUTS[s.layout]).map(s => ({
    id: String(s.id || newId()),
    layout: s.layout,
    fields: Object.assign({}, s.fields),
    ...(s.fmt && typeof s.fmt === 'object' && Object.keys(s.fmt).length ? { fmt: Object.assign({}, s.fmt) } : {}),
    opts: Object.assign({}, s.opts),
    size: Object.assign({}, s.size),
    photo: normalizePhotoData(s.photo),
    ...(Array.isArray(s.cells) ? { cells: s.cells.slice(0, 16).map(normalizePhotoData),
      cell: Math.max(0, Math.floor(Number(s.cell) || 0)) } : {}),
    ...(Array.isArray(s.more) && s.more.some(p => p && p.id) ? { more: s.more.slice(0, 3).map(p => p && p.id
      ? { id: String(p.id), zoom: Number(p.zoom) || 1, x: Number(p.x) || 0, y: Number(p.y) || 0 } : null) } : {}),
  })).map(syncCells);
}

function normalizePhotoData(p) {
  return p && p.id ? Object.assign({ id: String(p.id), zoom: Number(p.zoom) || 1,
    x: Number(p.x) || 0, y: Number(p.y) || 0 },
    p.end > 0 ? { start: Number(p.start) || 0, end: Number(p.end) } : {},
    normalizeAdj(p.adj) ? { adj: normalizeAdj(p.adj) } : {},
    normalizeTurn(p)) : null;
}

/*
 * Коллаж: slide.cells[i] — фото ячейки (объект того же вида, что slide.photo),
 * slide.cell — выбранная ячейка. slide.photo всегда = фото выбранной ячейки,
 * поэтому вкладка «Фото», жесты и коррекция работают как с одним фото;
 * syncCells переносит его в cells перед отрисовкой, сохранением и снимком.
 */
function isCollage(slide) { return Boolean(layoutOf(slide).collage); }
function cellIndex(slide) {
  const n = Math.max(layoutOf(slide).collage ? collageCells(slide, layoutOf(slide)).length : 1, 1);
  return clamp(Math.floor(Number(slide.cell) || 0), 0, n - 1);
}
function cellList(slide) {
  const n = collageCells(slide, layoutOf(slide)).length;
  const list = Array.from({ length: Math.max(n, (slide.cells || []).length) }, (_, i) => (slide.cells && slide.cells[i]) || null);
  list[cellIndex(slide)] = slide.photo || null;
  return list;
}
function syncCells(slide) {
  if (slide && isCollage(slide)) {
    slide.cells = cellList(slide);
    slide.cell = cellIndex(slide);
  }
  return slide;
}
function selectCell(slide, i) {
  syncCells(slide);
  slide.cell = clamp(i, 0, collageCells(slide, layoutOf(slide)).length - 1);
  slide.photo = slide.cells[slide.cell] || null;
}
/* Все фото слайда (для загрузки из хранилища и чистки неиспользуемых). */
function slidePhotoIds(slide) {
  const ids = new Set();
  if (slide.photo && slide.photo.id) ids.add(slide.photo.id);
  for (const p of [...(slide.cells || []), ...(slide.more || [])]) if (p && p.id) ids.add(p.id);
  return [...ids];
}

function autoName(p) {
  const r = rubricOf(p);
  const f = (p.slides[0] && p.slides[0].fields) || {};
  const t = [f.number, f.title || f.label].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  const date = new Date(p.createdAt || Date.now()).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  return t ? t.slice(0, 60) : r.name + ' · ' + date;
}

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveProject, 350);
}
function saveProject() {
  clearTimeout(saveTimer);
  const p = state.project;
  if (!p) return;
  p.updatedAt = Date.now();
  // читаем список заново перед записью — две вкладки с разными черновиками
  // не затирают друг друга
  const list = readDrafts().filter(d => d.id !== p.id);
  list.unshift({ id: p.id, name: p.name, rubric: p.rubric, createdAt: p.createdAt, updatedAt: p.updatedAt, data: projectData(p) });
  const trimmed = list.slice(0, MAX_DRAFTS);
  for (const old of list.slice(MAX_DRAFTS)) deleteProjectMedia(old.id);
  writeDrafts(trimmed);
}

function createProject(rubricId) {
  const r = RUBRIC_BY_ID[rubricId] || RUBRICS[0];
  const p = { id: newId(), rubric: r.id, name: '', nameAuto: true, createdAt: Date.now(), updatedAt: Date.now(),
              slides: r.slides.map(newSlide) };
  p.name = autoName(p);
  openProject(p);
  saveProject();
  track('project_create', { rubric: r.id, project: rubricProject(r) });
}

function openDraft(id) {
  const d = readDrafts().find(x => x.id === id);
  if (!d) { renderHome(); return; }
  const p = { id: d.id, rubric: d.data.rubric || d.rubric, name: d.data.name || d.name || '', nameAuto: Boolean(d.data.nameAuto),
              createdAt: d.createdAt || Date.now(), updatedAt: d.updatedAt || Date.now(),
              slides: normalizeSlides(d.data.slides) };
  if (!p.slides.length) p.slides = rubricOf(p).slides.map(newSlide);
  openProject(p);
  track('project_open', { rubric: p.rubric, slides: p.slides.length });
}

function openProject(p) {
  freeMedia();
  state.project = p;
  state.hubProject = rubricProject(rubricOf(p));   // «назад» из редактора — на экран этого проекта
  state.current = 0;
  state.undo = [];
  state.redo = [];
  state.overflow = [];
  state.tab = isCollage(p.slides[0]) ? 'photo' : 'text';
  sideSig = '';
  showEditor();
  const ids = p.slides.flatMap(slidePhotoIds);
  if (ids.length) ensureMedia(p.id, ids).then(() => { if (state.project === p) { invalidateThumbs(); refreshEditor(); } });
}

async function deleteDraft(id) {
  const d = readDrafts().find(x => x.id === id);
  if (!d) return false;
  if (!await askConfirm('Удалить черновик?', `«${d.name || 'Без названия'}» и фото из него удалятся из этого браузера. Вернуть будет нельзя.`, 'Удалить')) return false;
  writeDrafts(readDrafts().filter(x => x.id !== id));
  deleteProjectMedia(id);
  renderHome();
  return true;
}

/*
 * Подтверждение удаления: своё окно поверх всего (и шторки, и админки)
 * вместо confirm(). Escape, «Отмена» и фон — отказ; фокус на «Отмене».
 */
function askConfirm(title, text, okLabel) {
  return new Promise(resolve => {
    const before = document.activeElement;
    const done = ok => {
      box.remove();
      document.removeEventListener('keydown', onKey, true);
      if (before && before.isConnected && before.focus) before.focus({ preventScroll: true });
      resolve(ok);
    };
    const no = h('button', { type: 'button', class: 'btn btn-ghost', text: 'Отмена', onclick: () => done(false) });
    const yes = h('button', { type: 'button', class: 'btn btn-danger', text: okLabel, onclick: () => done(true) });
    const box = h('div', { class: 'dlg', onclick: e => { if (e.target === box) done(false); } },
      h('div', { class: 'dlg-card', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title },
        h('h3', { text: title }), h('p', { text }), h('div', { class: 'dlg-actions' }, no, yes)));
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
      else if (e.key === 'Tab') { e.stopPropagation(); trapTab(e, box); }
    };
    document.addEventListener('keydown', onKey, true);
    document.body.append(box);
    no.focus({ preventScroll: true });
  });
}

function exportProjectFile() {
  const p = state.project;
  const blob = new Blob([JSON.stringify(Object.assign({ app: 'gorod24' }, projectData(p)), null, 2)], { type: 'application/json' });
  downloadBlob(blob, fileSlug(p.name, 'gorod24') + '.g24.json');
  say('Файл проекта сохранён (без фото)');
}

function importProjectFile() {
  const picker = el.projectPicker;
  picker.value = '';
  picker.onchange = async () => {
    const file = picker.files && picker.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const slides = normalizeSlides(data.slides);
      if (!slides.length) throw new Error('empty');
      const p = { id: newId(), rubric: RUBRIC_BY_ID[data.rubric] ? data.rubric : RUBRICS[0].id,
                  name: String(data.name || 'Проект из файла'), createdAt: Date.now(), updatedAt: Date.now(),
                  slides: slides.map(s => Object.assign(s, { photo: null })) };
      openProject(p);
      saveProject();
      say('Проект открыт — фото нужно добавить заново');
    } catch {
      say('Это не файл проекта конструктора');
    }
  };
  picker.click();
}

/* ------------------------------------------------------------- отмена */

let lastUndoKey = null, lastUndoAt = 0;
function snapshot() {
  return JSON.stringify({ slides: state.project.slides, current: state.current });
}
function pushUndo(key = null) {
  const now = Date.now();
  if (key && key === lastUndoKey && now - lastUndoAt < UNDO_COALESCE_MS) { lastUndoAt = now; return; }
  state.undo.push(snapshot());
  if (state.undo.length > UNDO_LIMIT) state.undo.shift();
  state.redo = [];
  lastUndoKey = key;
  lastUndoAt = now;
  syncUndoButtons();
}
function restoreSnapshot(snap) {
  ribbonReset();
  const d = JSON.parse(snap);
  state.project.slides = normalizeSlides(d.slides);
  state.current = clamp(d.current || 0, 0, state.project.slides.length - 1);
  lastUndoKey = null;
  const ids = state.project.slides.flatMap(slidePhotoIds);
  ensureMedia(state.project.id, ids).then(() => { invalidateThumbs(); scheduleRender(); });
  refreshEditor(true);
  scheduleSave();
}
function undo() {
  if (!state.undo.length) return;
  state.redo.push(snapshot());
  restoreSnapshot(state.undo.pop());
  syncUndoButtons();
}
function redo() {
  if (!state.redo.length) return;
  state.undo.push(snapshot());
  restoreSnapshot(state.redo.pop());
  syncUndoButtons();
}
function syncUndoButtons() {
  el.btnUndo.disabled = !state.undo.length;
  el.btnRedo.disabled = !state.redo.length;
}

/* --------------------------------------------------- операции со слайдами */

function commit({ structure = false, panel = false } = {}) {
  if (structure) renderSlidesList();
  if (panel || structure) renderPanel();
  scheduleRender();
  scheduleSave();
}

function selectSlide(index, { scroll = true } = {}) {
  if (!state.project) return;
  index = clamp(index, 0, state.project.slides.length - 1);
  const changed = index !== state.current;
  if (changed) { stopPlayback(); ribbonLeaveSlide(); }
  state.current = index;
  state.panHintAt = 0;
  showClipStart(state.project.slides[index]);
  syncSlideSelection(scroll);
  if (changed && state.quick) {
    // быстрая правка продолжается на соседнем слайде: то же поле или первое
    const keys = editableKeys(state.project.slides[index]);
    if (!keys.includes(state.quick)) state.quick = keys[0] || null;
  }
  if (changed) renderPanel();
  if (changed && state.quick) focusField(state.quick);
  scheduleRender();
}

function addSlide(layout, after = state.current) {
  pushUndo();
  const slide = newSlide(layout);
  state.project.slides.splice(after + 1, 0, slide);
  state.current = after + 1;
  commit({ structure: true });
  return slide;
}

function duplicateSlide(index = state.current) {
  pushUndo();
  const src = state.project.slides[index];
  const copy = JSON.parse(JSON.stringify(src));
  copy.id = newId();
  state.project.slides.splice(index + 1, 0, copy);
  state.current = index + 1;
  commit({ structure: true });
  say('Слайд продублирован');
}

function moveSlide(from, to) {
  const slides = state.project.slides;
  if (to < 0 || to >= slides.length || from === to) return;
  pushUndo();
  const [s] = slides.splice(from, 1);
  slides.splice(to, 0, s);
  state.current = to;
  commit({ structure: true });
}

function deleteSlide(index = state.current) {
  const slides = state.project.slides;
  if (slides.length <= 1) { say('Последний слайд удалить нельзя'); return; }
  pushUndo();
  slides.splice(index, 1);
  state.current = clamp(state.current >= index ? state.current - 1 : state.current, 0, slides.length - 1);
  if (index === 0) state.current = 0;
  commit({ structure: true });
  say('Слайд удалён — ⌘Z или «Отменить» вернёт');
}

function changeLayout(layout, index = state.current) {
  const slide = state.project.slides[index];
  if (slide.layout === layout) return;
  pushUndo();
  slide.layout = layout;
  fillDefaults(slide);
  if (!LAYOUTS[layout].photo) { /* фото остаётся в данных — вернётся при смене обратно */ }
  commit({ structure: true });
}

/*
 * «Перемешать»: карточкам (не обложкам и не рилс) случайно подбираются
 * другие макеты-карточки — из тех, где поместится всё, что на карточке
 * видно. Заголовок, текст и доп. блоки интервью (они есть только у
 * int-card) должны быть в новом макете; короткие строки — адрес, место,
 * дата, цена, плашка — переезжают в его строки (MIX_INFO: адрес → «место»
 * у события, → плашка у фильма), лишь бы строк хватило. С фото — только
 * макеты с фото; без фото — любые (слот «Добавить фото» появится сам).
 * Соседние карточки по возможности разные, реже встречавшиеся макеты — в
 * приоритете, текущий — в последнюю очередь. Отмена — как обычно.
 */
const MIX_LAYOUTS = ['int-card', 'fav-card', 'new-card', 'ev-card', 'com-top', 'com-bottom', 'kino-card'];
const MIX_INFO = { 'new-card': ['address'], 'ev-card': ['place', 'date', 'price'], 'kino-card': ['badge'] };
// куда может переехать строка: адрес и место — друг в друга или в плашку, дата и цена — в плашку
const MIX_MOVES = { address: ['address', 'place', 'badge'], place: ['place', 'address', 'badge'],
  date: ['date', 'badge'], price: ['price', 'badge'], badge: ['badge', 'date'] };

/* Видимые на карточке поля: основные (заголовок, текст, блоки) и короткие строки. */
function mixContent(slide) {
  const cur = layoutOf(slide);
  const info = MIX_INFO[cur.id] || [];
  const shown = slideFields(slide, cur).filter(k => (slide.fields[k] || '').trim() && !isHidden(slide, k));
  return { main: shown.filter(k => !info.includes(k)), info: shown.filter(k => info.includes(k)) };
}

/* Что на самом деле в строке: адрес, переехавший в плашку, остаётся адресом
   (slide.opts.mixKind = {badge: 'address'}) — иначе дальше он ушёл бы в «дату». */
function infoKind(slide, key) { return (slide.opts.mixKind && slide.opts.mixKind[key]) || key; }

/* Куда переедут короткие строки в макете id: [[откуда, куда]] или null — не помещаются. */
function mixInfoMoves(slide, id, info) {
  const free = (MIX_INFO[id] || []).slice();
  const moves = [];
  // сначала строки, у которых есть «своё» место, потом остальные — в первую подходящую свободную
  const own = k => free.includes(infoKind(slide, k));
  for (const k of [...info].sort((a, b) => own(b) - own(a))) {
    const to = MIX_MOVES[infoKind(slide, k)].find(t => free.includes(t));
    if (!to) return null;
    free.splice(free.indexOf(to), 1);
    moves.push([k, to]);
  }
  return moves;
}

function mixFits(slide, id, content = mixContent(slide)) {
  const L = LAYOUTS[id];
  if (slide.photo && !L.photo) return false;
  const keys = slideFields(Object.assign({}, slide, { layout: id }), L);
  return content.main.every(k => keys.includes(k)) && Boolean(mixInfoMoves(slide, id, content.info));
}

/* Переносит короткие строки в строки нового макета. */
function mixMoveInfo(slide, id, content) {
  const moves = mixInfoMoves(slide, id, content.info) || [];
  const values = moves.map(([from]) => [slide.fields[from], slide.fmt && slide.fmt[from], infoKind(slide, from)]);
  const kinds = Object.assign({}, slide.opts.mixKind);
  moves.forEach(([from]) => { delete slide.fields[from]; setFmt(slide, from, null); delete kinds[from]; });
  moves.forEach(([, to], i) => {
    slide.fields[to] = values[i][0];
    if (values[i][2] !== to) kinds[to] = values[i][2];
    if (values[i][1]) setFmt(slide, to, values[i][1]);
    if (slide.opts.hidden && slide.opts.hidden[to]) setHiddenOn(slide, to, false);
  });
  if (Object.keys(kinds).length) slide.opts.mixKind = kinds;
  else delete slide.opts.mixKind;
}

function setHiddenOn(slide, key, hidden) {
  const map = Object.assign({}, slide.opts.hidden);
  if (hidden) map[key] = true;
  else delete map[key];
  if (Object.keys(map).length) slide.opts.hidden = map;
  else delete slide.opts.hidden;
}

function mixLayouts() {
  const slides = state.project.slides;
  const cards = slides.map((s, i) => i).filter(i => MIX_LAYOUTS.includes(slides[i].layout));
  if (!cards.length) { say('Карточек нет — перемешивать нечего'); return; }
  const used = {};
  const plan = slides.map(s => s.layout);
  let changed = 0;
  for (const i of cards) {
    const slide = slides[i];
    const content = mixContent(slide);
    const cands = MIX_LAYOUTS.filter(id => mixFits(slide, id, content));
    const prev = i > 0 ? plan[i - 1] : null;
    let pick = slide.layout;
    if (cands.length > 1) {
      const score = id => (used[id] || 0) * 10 + (id === prev ? 100 : 0) + (id === slide.layout ? 5 : 0) + Math.random() * 6;
      pick = cands.reduce((best, id) => (score(id) < score(best) ? id : best));
    }
    used[pick] = (used[pick] || 0) + 1;
    plan[i] = pick;
    if (pick !== slide.layout) changed++;
  }
  if (!changed) { say('Этим карточкам подходит только их макет — текст и фото не влезут в другие'); return; }
  pushUndo();
  plan.forEach((layout, i) => {
    const slide = slides[i];
    if (layout === slide.layout) return;
    mixMoveInfo(slide, layout, mixContent(slide));
    slide.layout = layout;
  });
  commit({ structure: true });
  say(`Новые макеты у ${changed} ${pluralRu(changed, 'карточки', 'карточек', 'карточек')} — нажмите ещё раз для другого варианта`, 4200);
}

function setField(key, value) {
  const slide = currentSlide();
  pushUndo('text:' + slide.id + ':' + key);
  slide.fields[key] = value;
  setFmt(slide, key, null);   // поле без форматирования — старые отрезки не к этому тексту
  syncAutoName();
  scheduleRender();
  scheduleSave();
}

/* Поле с форматированием: текст + отрезки жирного/курсива (см. fieldRuns в render.js). */
function setRichField(key, text, runs) {
  const slide = currentSlide();
  pushUndo('text:' + slide.id + ':' + key);
  slide.fields[key] = text;
  setFmt(slide, key, runs);
  syncAutoName();
  scheduleRender();
  scheduleSave();
}

function setFmt(slide, key, runs) {
  if (!slide.fmt && !(runs && runs.some(r => r[1]))) return;
  const fmt = Object.assign({}, slide.fmt);
  if (runs && runs.some(r => r[1])) fmt[key] = runs;
  else delete fmt[key];
  if (Object.keys(fmt).length) slide.fmt = fmt;
  else delete slide.fmt;
}

/* Пока название проекта не правили руками, оно повторяет заголовок обложки
   (по нему же называются файлы при экспорте). */
function syncAutoName() {
  const p = state.project;
  if (!p || !p.nameAuto) return;
  p.name = autoName(p);
  if (document.activeElement !== el.docName) el.docName.value = p.name;
}

function setOpt(key, value, undoKey) {
  const slide = currentSlide();
  pushUndo(undoKey || ('opt:' + slide.id + ':' + key));
  slide.opts[key] = value;
  scheduleRender();
  scheduleSave();
}

/* Выключенная строка (дата, место, цена…) не рисуется, но текст в ней сохраняется. */
function setHidden(key, hidden) {
  const slide = currentSlide();
  pushUndo();
  const map = Object.assign({}, slide.opts.hidden);
  if (hidden) map[key] = true;
  else delete map[key];
  if (Object.keys(map).length) slide.opts.hidden = map;
  else delete slide.opts.hidden;
  scheduleRender();
  scheduleSave();
}

/* Доп. блок «заголовок + текст» (см. sectionCount в render.js). */
function addSection() {
  const slide = currentSlide();
  const L = layoutOf(slide);
  const n = sectionCount(slide, L);
  if (n >= (L.sections || 1)) return;
  pushUndo();
  slide.opts.sections = n + 1;
  // текст мог остаться от удалённого раньше блока — новый начинается с чистого
  for (const key of sectionKeys(n + 1)) { delete slide.fields[key]; setFmt(slide, key, null); }
  commit({ panel: true });
  // сразу в поле заголовка: клик ещё идёт, так что на iOS откроется клавиатура
  const input = el.panelBody.querySelector(`[data-field="title${n + 1}"]`);
  if (input) {
    input.focus({ preventScroll: true });
    input.closest('.subblock').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

/* Убрать блок k: следующие блоки сдвигаются на его место. */
function removeSection(k) {
  const slide = currentSlide();
  const L = layoutOf(slide);
  const n = sectionCount(slide, L);
  if (k < 2 || k > n) return;
  pushUndo();
  for (let j = k; j < n; j++) {
    sectionKeys(j).forEach((key, idx) => {
      const from = sectionKeys(j + 1)[idx];
      if (slide.fields[from]) slide.fields[key] = slide.fields[from];
      else delete slide.fields[key];
      setFmt(slide, key, slide.fmt && slide.fmt[from]);
    });
  }
  for (const key of sectionKeys(n)) { delete slide.fields[key]; setFmt(slide, key, null); }
  if (n - 1 > 1) slide.opts.sections = n - 1;
  else delete slide.opts.sections;
  commit({ panel: true });
  say('Блок убран — вернуть можно кнопкой «Отменить»');
}

/* Выравнивание (opts.align) и расположение (opts.valign) текста. Выбрали то,
   что в макете, — настройку убираем: слайд снова следует макету (и при
   смене макета берёт его вариант). */
function setTextLayout(key, value) {
  const slide = currentSlide();
  pushUndo();
  putTextLayout(slide, key, value);
  commit({ panel: true });
}

function putTextLayout(slide, key, value) {
  const L = layoutOf(slide);
  const def = key === 'align' ? (L.align || 'left') : (L.valign || 'bottom');
  if (value === def) delete slide.opts[key];
  else slide.opts[key] = value;
}

function setTextLayoutAll() {
  const src = currentSlide();
  const a = textAlign(src, layoutOf(src)), v = textVAlign(src, layoutOf(src));
  pushUndo();
  for (const slide of state.project.slides) {
    putTextLayout(slide, 'align', a);
    putTextLayout(slide, 'valign', v);
  }
  commit({ panel: true });
  say('Выравнивание и расположение — как на этом слайде');
}

/* Логотип в одной из 8 точек (opts.logo); точка из макета — настройку убираем. */
function setLogoSpot(spot) {
  const slide = currentSlide();
  pushUndo();
  putLogoSpot(slide, spot);
  commit({ panel: true });
}

function putLogoSpot(slide, spot) {
  if (spot === (layoutOf(slide).logo || 'tr')) delete slide.opts.logo;
  else slide.opts.logo = spot;
}

function setLogoSpotAll() {
  const src = currentSlide();
  const spot = logoSpot(src, layoutOf(src));
  pushUndo();
  for (const slide of state.project.slides) putLogoSpot(slide, spot);
  commit({ panel: true });
  say('Логотип — ' + LOGO_SPOT_NAMES[spot].toLowerCase() + ' на всех слайдах');
}

/* Фирменный цвет #FEF3BD (см. brandTone в render.js) — на слайд или на все сразу. */
function setTone(on) {
  const slide = currentSlide();
  pushUndo();
  if (on) slide.opts.tone = 'brand';
  else delete slide.opts.tone;
  commit({ panel: true });
}

/* Свой фирменный цвет: включает тон; кремовый = без toneColor. */
function setToneColor(hex) {
  const slide = currentSlide();
  pushUndo('tone:' + slide.id);
  slide.opts.tone = 'brand';
  if (!hex || hex.toLowerCase() === BRAND_CREAM.toLowerCase()) delete slide.opts.toneColor;
  else slide.opts.toneColor = hex;
  scheduleRender();
  scheduleSave();
}

/* Новогоднее оформление (ветки, шар, лента) — на слайд. */
function setNewYear(on) {
  const slide = currentSlide();
  pushUndo();
  if (on) slide.opts.theme = 'ny';
  else delete slide.opts.theme;
  commit({ panel: true });
}

function setToneAll(on) {
  pushUndo();
  const color = currentSlide().opts.toneColor;
  for (const slide of state.project.slides) {
    if (on) {
      slide.opts.tone = 'brand';
      if (color) slide.opts.toneColor = color; else delete slide.opts.toneColor;
    } else delete slide.opts.tone;
  }
  commit({ panel: true });
  say(on ? 'Фирменный цвет — на всех слайдах' : 'Фирменный цвет убран со всех слайдов');
}

function setSize(group, value) {
  const slide = currentSlide();
  pushUndo('size:' + slide.id + ':' + group);
  slide.size[group] = value;
  scheduleRender();
  scheduleSave();
}

/* Фото: одно — на текущий слайд, несколько — по слайдам с местом под фото
   начиная с текущего; лишним фото создаются новые карточки рубрики. */
async function addPhotos(files, startIndex = state.current, startSlot = 0) {
  // HEIC с компьютера часто приходит без типа или как octet-stream — разберётся importPhoto
  const list = [...files].filter(f => f && (/^image\//.test(f.type || 'image/') || isVideoFile(f) ||
    /\.hei[cf]$/i.test(f.name || '') || f.type === 'application/octet-stream'));
  if (!list.length) return;
  track('photos', { n: list.length, videos: list.filter(isVideoFile).length });
  const slides = state.project.slides;
  // места под фото: [слайд, ячейка коллажа или -1]; в коллаже первое фото — в выбранную ячейку, остальные — в пустые
  const targets = [];
  for (let i = startIndex; i < slides.length && targets.length < list.length; i++) {
    const sl = slides[i], Ls = layoutOf(sl);
    if (!Ls.photo) continue;
    if (Ls.collage) {
      const cells = cellList(sl), act = cellIndex(sl);
      if (i === startIndex) targets.push([i, act]);
      cells.slice(0, collageCells(sl, Ls).length).forEach((c, ci) => { if (!c && !(i === startIndex && ci === act)) targets.push([i, ci]); });
    } else if (photoSlots(Ls) > 1) {
      for (let k = i === startIndex ? startSlot : 0; k < photoSlots(Ls); k++) {
        if ((i === startIndex && k === startSlot) || !photoAt(sl, k)) targets.push([i, -1, k]);
      }
    } else if (i === startIndex || !sl.photo) targets.push([i, -1]);
  }
  pushUndo();
  stopPlayback();
  say(list.length > 1 ? `Загружаю ${list.length} файла(ов)…` : (isVideoFile(list[0]) ? 'Загружаю видео…' : 'Загружаю фото…'), 60000);
  let done = 0, failed = 0, longVideo = 0;
  const cardLayout = rubricOf().card;
  for (const file of list) {
    let id;
    try { id = await importMedia(file); } catch (err) {
      failed++;
      track('load_error', { what: 'фото', msg: String(err.message || err).slice(0, 120) + ' · ' + (file.type || (file.name || '').split('.').pop() || '?') });
      say(err.message);
      continue;
    }
    let slot = targets.shift();
    if (!slot) {
      if (!LAYOUTS[cardLayout].photo) { failed++; continue; }
      const slide = newSlide(cardLayout);
      state.project.slides.push(slide);
      const at = state.project.slides.length - 1;
      if (LAYOUTS[cardLayout].collage) {
        for (let ci = 1; ci < collageCells(slide, LAYOUTS[cardLayout]).length; ci++) targets.push([at, ci]);
        slot = [at, 0];
      } else {
        for (let k = 1; k < photoSlots(LAYOUTS[cardLayout]); k++) targets.push([at, -1, k]);
        slot = [at, -1];
      }
    }
    const [idx, cell, place = 0] = slot;
    const target = state.project.slides[idx];
    const m = media.get(id);
    if (cell >= 0 && isVideoMedia(m)) { failed++; say('В коллаже только фото'); continue; }
    if (place && isVideoMedia(m)) { failed++; say('Видео можно поставить только в первое место под фото'); continue; }
    if (cell >= 0) selectCell(target, cell);
    setPhotoAt(target, place, { id, zoom: 1, x: 0, y: 0 });
    if (isVideoMedia(m)) {
      target.photo.start = 0;
      target.photo.end = Math.min(m.duration, videoLimit(target));
      if (m.duration > videoLimit(target) + 0.05) longVideo = videoLimit(target);
    }
    done++;
    if (idx === state.current) { state.panHintAt = Date.now(); ribbonPhotoAdded(target, place); }
    commit({ structure: true });
  }
  if (longVideo) say(`Видео длиннее ${longVideo} с — взял первые ${longVideo} с, фрагмент поправьте в блоке «Видео»`, 6000);
  else if (done > 1) say(`Добавлено: ${done}`);
  else if (done) el.status.classList.remove('show'); // фото и так видно на превью
  else if (!failed) say('Нет слайдов с местом под фото');
  showClipStart(currentSlide());
}

function removePhoto(index = state.current, slot = 0) {
  const slide = state.project.slides[index];
  if (!photoAt(slide, slot)) return;
  stopPlayback();
  pushUndo();
  setPhotoAt(slide, slot, null);
  commit({ panel: true });
  invalidateThumbs();
}

function resetFrame(index = state.current) {
  const slide = state.project.slides[index];
  if (!slide.photo) return;
  pushUndo();
  Object.assign(slide.photo, { zoom: 1, x: 0, y: 0 });
  commit({ panel: true });
}

function pickPhotos(index = state.current, slot = 0) {
  const picker = el.filePicker;
  picker.value = '';
  picker.onchange = () => {
    if (picker.files && picker.files.length) addPhotos(picker.files, index, slot);
  };
  picker.click();
}

/* «Уместить»: сначала уменьшаем текст до 80%, потом вместе с заголовком. */
function autoFit(index = state.current) {
  const slide = state.project.slides[index];
  const scratch = document.createElement('canvas');
  scratch.width = scratch.height = 4;
  const ctx = scratch.getContext('2d');
  const env = { assets, photo: null, transform: {}, ghost: false, k: 1, cardNo: cardNo(index) };
  const test = size => renderSlide(ctx, Object.assign({}, slide, { size }), env).overflow;
  let t = slide.size.title || 1, b = slide.size.body || 1;
  if (!test({ title: t, body: b })) return;
  pushUndo();
  while (test({ title: t, body: b }) && b > 0.8) b = Math.round((b - 0.02) * 100) / 100;
  while (test({ title: t, body: b }) && (t > FIT_MIN || b > FIT_MIN)) {
    t = Math.max(FIT_MIN, Math.round((t - 0.02) * 100) / 100);
    b = Math.max(FIT_MIN, Math.round((b - 0.02) * 100) / 100);
  }
  slide.size = Object.assign({}, slide.size, { title: t, body: b });
  if (test(slide.size)) say('Даже мельче не помещается — сократите текст или перенесите часть на новый слайд');
  else say('Готово: текст уменьшен до ' + Math.round(b * 100) + '% от макета');
  commit({ panel: true });
}

/* -------------------------------------------------------------- отрисовка */

function envFor(slide, index, extra = {}) {
  syncCells(slide);
  const env = Object.assign({
    assets,
    photo: null,
    transform: slide.photo || {},
    ghost: true,
    k: 1,
    cardNo: index >= 0 && state.project ? cardNo(index) : 1,
  }, extra);
  if (!('photo' in extra)) {
    const m = slide.photo && media.get(slide.photo.id);
    env.photo = slidePhoto(slide, m, state.adjDrag || env.k * layoutOf(slide).W < ADJ_SMALL);
  }
  if (!('more' in extra) && slide.more) {
    env.more = slide.more.map(p => {
      const m = p && media.get(p.id);
      return { photo: m ? m.prev : null, transform: p || {} };
    });
  }
  const L = layoutOf(slide);
  if (L.collage && !('cells' in extra)) {
    const small = state.adjDrag || env.k * L.W < ADJ_SMALL;
    env.cells = cellList(slide).slice(0, collageCells(slide, L).length).map(p => {
      const m = p && media.get(p.id);
      return { photo: m ? slidePhoto(slide, m, small, p) : null, transform: p || {} };
    });
  }
  return env;
}

/* Рисует слайд в canvas шириной cssWidth (в CSS-пикселях). */
function paintSlide(canvas, slide, index, cssWidth, extra = {}) {
  const L = layoutOf(slide);
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const w = Math.max(1, Math.round(cssWidth * dpr));
  const hgt = Math.max(1, Math.round(w * L.H / L.W));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== hgt) canvas.height = hgt;
  const ctx = canvas.getContext('2d');
  const k = w / L.W;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.imageSmoothingQuality = 'high';
  return renderSlide(ctx, slide, envFor(slide, index, Object.assign({ k }, extra)));
}

let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    if (state.screen !== 'editor' || !state.project) return;
    renderStage();
    scheduleThumbs();
  });
}

function stageBox() {
  const cs = getComputedStyle(el.stage);
  const w = el.stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const hh = el.stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  return { w: Math.max(40, w), h: Math.max(40, hh) };
}

/* текстовое описание холста для скринридеров: номер, макет и тексты слайда */
function describeStage(slide, L) {
  const n = state.project.slides.length;
  const parts = [];
  for (const k of slideFields(slide, L)) {
    const t = String(slide.fields[k] || '').replace(/\s+/g, ' ').trim();
    if (!t || (slide.opts && slide.opts.hidden && slide.opts.hidden[k])) continue;
    const info = FIELD_INFO[baseKey(k)];
    parts.push((info ? info.label + ': ' : '') + t);
  }
  const label = `Слайд ${state.current + 1} из ${n}, макет «${L.name}». ` +
    (parts.length ? parts.join('. ') : 'Текст пока не заполнен.') +
    (slide.photo ? ' Есть фото.' : '');
  if (el.stageCanvas.getAttribute('aria-label') !== label) {
    el.stageCanvas.setAttribute('role', 'img');
    el.stageCanvas.setAttribute('aria-label', label);
  }
}

function renderStage() {
  const slide = currentSlide();
  if (!slide) return;
  const L = layoutOf(slide);
  const box = stageBox();
  // телефон: по краям выглядывают соседние слайды — оставляем им место
  const peek = !isWide() && !state.quick ? (useRibbon() ? RB_PEEK : 40) : 0;
  const cssW = ribbonEditWidth(box, L) || Math.floor(Math.min(box.w - peek * 2, box.h * L.W / L.H));
  const cssH = Math.round(cssW * L.H / L.W);
  el.stageCanvas.style.width = cssW + 'px';
  el.stageCanvas.style.height = cssH + 'px';
  const res = paintSlide(el.stageCanvas, slide, state.current, cssW, { cellMark: true, skipKey: ribbonEditKey() });
  state.lastRender = { res, cssW, cssH, scale: cssW / L.W, layout: L };
  describeStage(slide, L);
  state.overflow[state.current] = Boolean(res.overflow);
  renderOverlay();
  renderTextMarks();
  ribbonAfterRender();
  state.glyphs = glyphIssues(slide, res.texts);
  syncGlyphWarnings();
  if (state.contrastFor !== slide.id) { state.contrast = []; state.contrastFor = slide.id; }
  renderWarnings();
  scheduleContrast();
  const n = state.project.slides.length;
  el.slideCounter.textContent = `${state.current + 1} из ${n}`;
  el.btnPrev.disabled = state.current === 0;
  el.btnNext.disabled = state.current >= n - 1;
  updateSlideDot(state.current);
  scheduleSides();
}

/* Соседние слайды по краям превью (телефон): приглушённые, нажатие — переход.
   У последнего слайда справа — пустая карточка «добавить». */
let sideSig = '';
let sideTimer = 0;
function scheduleSides() {
  clearTimeout(sideTimer);
  sideTimer = setTimeout(renderSides, 80);
}
function renderSides() {
  if (useRibbon()) { sideSig = ''; renderRibbonSides(); return; }
  if (state.screen !== 'editor' || !state.project || !state.lastRender) return;
  const slides = state.project.slides;
  const { cssW, cssH } = state.lastRender;
  const wide = isWide() || Boolean(state.quick);
  const sig = wide ? 'wide' : JSON.stringify([cssW, cssH, el.stage.clientWidth, state.current, slides.length,
    [state.current - 1, state.current + 1].map(i => slides[i] ? slideSig(slides[i], i) : '')]);
  if (sig === sideSig) return;
  sideSig = sig;
  el.stage.querySelectorAll('.stage-side').forEach(n => n.remove());
  if (wide) return;
  for (const [i, dir] of [[state.current - 1, -1], [state.current + 1, 1]]) {
    const slide = slides[i];
    if (!slide && !(dir > 0)) continue;
    const L = slide ? layoutOf(slide) : layoutOf(currentSlide());
    let h2 = Math.round(cssH * .92), w = Math.round(h2 * L.W / L.H);
    if (w > cssW) { w = Math.round(cssW * .92); h2 = Math.round(w * L.H / L.W); }
    const side = h('button', { type: 'button', class: 'stage-side' + (slide ? '' : ' add'),
      'aria-label': slide ? `Слайд ${i + 1}` : 'Добавить слайд',
      onclick: () => (slide ? selectSlide(i) : openLayoutSheet('add')) });
    side.style.width = w + 'px';
    side.style.height = h2 + 'px';
    side.style.left = dir < 0 ? `calc(50% - ${cssW / 2 + 10 + w}px)` : `calc(50% + ${cssW / 2 + 10}px)`;
    if (slide) {
      const canvas = h('canvas');
      side.append(canvas);
      paintSlide(canvas, slide, i, w);
    } else side.append(iconSpan('plus'));
    el.stage.append(side);
  }
}

const PAN_HINT_MS = 3400;
const PICTA_URL = 'https://picta.cc';

function renderOverlay() {
  const slide = currentSlide();
  const L = layoutOf(slide);
  const r = state.lastRender;
  const area = L.photo && r && r.res.photo;
  const hasPhoto = slide.photo && media.has(slide.photo.id);
  const loading = slide.photo && loadingMedia.has(slide.photo.id);
  let cx = 0, cy = 0;
  if (area) {
    cx = (area.cx !== undefined ? area.cx : area.x + area.w / 2) * r.scale;
    cy = (area.cy !== undefined ? area.cy : area.y + area.h / 2) * r.scale;
    // на обложке фото на весь слайд — кнопку ставим повыше, чтобы не спорить с текстом
    if (area.w >= L.W - 1 && area.h >= L.H - 1) cy = r.cssH * 0.4;
    // погода на телефоне: кнопки внизу, чтобы не закрывать дату и цифры
    if (L.id === 'weather' && !isWide()) cy = r.cssH * 0.86;
  }
  // Перерисовка идёт до 30 раз в секунду (видео играет) — пересоздавать кнопки
  // каждый кадр нельзя: по ним не попасть. Меняем DOM, только если что-то изменилось.
  const vm = slideMedia(slide);
  const key = JSON.stringify([slide.id, Boolean(area), hasPhoto, loading, Math.round(cx), Math.round(cy),
    isVideoMedia(vm) ? [Boolean(playback), clipOf(slide, vm).length.toFixed(1)] : 0,
    Date.now() - state.panHintAt < PAN_HINT_MS ? state.panHintAt : 0,
    ((r && r.res.slots) || []).map((a, k) => [Math.round(a.x * r.scale), Math.round(a.y * r.scale),
      Boolean(photoAt(slide, k) && media.has(photoAt(slide, k).id))])]);
  if (el.stageOverlay.dataset.key === key) return;
  el.stageOverlay.dataset.key = key;
  el.stageOverlay.replaceChildren();
  if (!area) return;
  // несколько мест под фото — по кнопке на каждое пустое
  const slots = r.res.slots;
  if (slots && slots.length > 1) {
    slots.forEach((a, k) => {
      const p = photoAt(slide, k);
      if (p && media.has(p.id)) return;
      const pill = btn('photo-pill', 'image', 'Фото ' + (k + 1), e => { e.stopPropagation(); pickPhotos(state.current, k); });
      const box = h('div', { class: 'photo-pills' }, pill);
      box.style.left = (a.x + a.w / 2) * r.scale + 'px';
      box.style.top = (a.y + a.h * (a.h > 500 ? 0.4 : 0.5)) * r.scale + 'px';
      el.stageOverlay.append(box);
    });
    return;
  }
  if (!hasPhoto) {
    // узкое превью (коллаж, высокий кадр на телефоне боком) — кнопка значком
    const tiny = (L.collage && area.w * r.scale < 220) || el.stageOverlay.clientWidth < 150 || (L.id === 'weather' && !isWide());
    const pill = btn('photo-pill', 'image', loading ? 'Загружаю…' : tiny ? '' : (L.collage ? 'Добавить фото' : useRibbon() && area.w * r.scale < 190 ? 'Фото' : isWide() ? 'Загрузить медиа' : 'Фото или видео'), e => {
      e.stopPropagation();
      pickPhotos();
    });
    pill.setAttribute('aria-label', 'Добавить фото');
    // рядом — ссылка на Picta.cc (там можно подобрать или сделать фото)
    const picta = h('a', { class: 'photo-pill picta-pill', href: PICTA_URL, target: '_blank', rel: 'noopener',
      onclick: e => e.stopPropagation() }, iconSpan('picta'), document.createTextNode('Picta.cc'));
    const pills = h('div', { class: 'photo-pills' + (L.id === 'weather' && !isWide() ? ' row' : '') }, pill, L.collage ? null : picta);
    pills.style.left = cx + 'px';
    pills.style.top = cy + 'px';
    el.stageOverlay.append(pills);
    // место под фото у края (круг, колонка) — кнопки не выезжают за превью
    const half = pills.offsetWidth / 2 + 6;
    const width = el.stageOverlay.clientWidth;
    if (half * 2 <= width) pills.style.left = clamp(cx, half, width - half) + 'px';
  } else if (isVideoMedia(media.get(slide.photo.id))) {
    const m = media.get(slide.photo.id);
    const play = h('button', { type: 'button', class: 'media-pill', 'data-play-toggle': '1',
      onclick: e => { e.stopPropagation(); togglePlayback(); } });
    const clip = clipOf(slide, m);
    play.append(iconSpan(playback ? 'pause' : 'play'), document.createTextNode(playback ? 'Пауза' : formatTime(clip.length)));
    play.setAttribute('aria-label', playback ? 'Пауза' : 'Смотреть видео');
    el.stageOverlay.append(play);
    if (Date.now() - state.panHintAt < PAN_HINT_MS) {
      const hint = h('div', { class: 'pan-hint', text: isTouch() ? 'Двигайте видео пальцем, щипок — масштаб' : 'Тяните видео мышью, колесо — масштаб' });
      hint.style.animationDelay = -(Date.now() - state.panHintAt) + 'ms';
      el.stageOverlay.append(hint);
    }
  } else if (Date.now() - state.panHintAt < PAN_HINT_MS) {
    // подсказка переживает перерисовки: анимация продолжается с того же места
    const hint = h('div', { class: 'pan-hint', text: isTouch() ? 'Двигайте фото пальцем, щипок — масштаб' : 'Тяните фото мышью, колесо — масштаб' });
    hint.style.animationDelay = -(Date.now() - state.panHintAt) + 'ms';
    el.stageOverlay.append(hint);
  }
}

function photoUpscale(slide) {
  const r = state.lastRender;
  const m = slide.photo && media.get(slide.photo.id);
  if (!m || !r || !r.res.photo || !r.res.photo.applied) return 0;
  // applied.scale — единиц макета на пиксель превью; переводим в пиксели оригинала
  const perFull = r.res.photo.applied.scale * mediaSize(m.prev)[0] / m.w;
  const L = layoutOf(slide);
  const exportK = isVideoMedia(m) ? VIDEO_EXPORT_WIDTH / L.W : exportScale(L);
  return perFull * exportK;
}

function renderWarnings() {
  const slide = currentSlide();
  const items = [];
  const wide = isWide();
  if (state.overflow[state.current]) {
    items.push(h('span', { class: 'warn' }, iconSpan('warning'), wide ? 'Текст не помещается' : 'Не помещается'),
      btn('btn btn-sm btn-outline', 'magic-wand', 'Уместить', () => autoFit()));
  }
  const up = photoUpscale(slide);
  if (up > UPSCALE_WARN) items.push(h('span', { class: 'warn' }, iconSpan('warning'), wide ? 'Фото мелковато — будет мыльным' : 'Фото мелковато'));
  const glyphKeys = Object.keys(state.glyphs || {});
  if (glyphKeys.length) {
    const chars = [...new Set(glyphKeys.flatMap(k => state.glyphs[k].chars))].join(' ');
    items.push(h('span', { class: 'warn' }, iconSpan('warning'), wide ? `Нет в шрифте: ${chars}` : `Нет букв: ${chars}`));
  }
  const low = state.contrast || [];
  if (low.length) {
    items.push(h('span', { class: 'warn' }, iconSpan('warning'), wide ? 'Текст плохо читается на фото' : 'Плохо читается'));
    if (low.some(x => x.light)) items.push(btn('btn btn-sm btn-outline', null, 'Затемнить', () => fixContrast()));
  }
  const vm = slideMedia(slide);
  if (isVideoMedia(vm) && clipOf(slide, vm).length > videoLimit(slide) + 0.05) {
    items.push(h('span', { class: 'warn' }, iconSpan('warning'), `Видео длиннее ${videoLimit(slide)} с`));
  }
  if (!items.length) items.push(h('span', { class: 'warn ok' }, iconSpan('check'), 'Всё помещается'));
  el.warnings.replaceChildren(...items);
}

/* ------------------------------------------------------------ миниатюры */

const thumbSig = new Map();
let thumbTimer = null;
function invalidateThumbs() { thumbSig.clear(); }
function scheduleThumbs() {
  clearTimeout(thumbTimer);
  thumbTimer = setTimeout(renderThumbs, 120);
}

function slideSig(slide, index) {
  const m = slidePhotoIds(slide).map(id => media.has(id) ? 1 : 0).join('');
  return JSON.stringify(slide) + '|' + m + '|' + state.fontsVersion + '|' + cardNo(index);
}

function renderThumbs() {
  if (!state.project) return;
  const items = el.slidesList.querySelectorAll('.slide-item');
  items.forEach(item => {
    const i = Number(item.dataset.index);
    const slide = state.project.slides[i];
    if (!slide) return;
    const sig = slideSig(slide, i);
    if (thumbSig.get(slide.id) === sig) return;
    const canvas = item.querySelector('canvas');
    const width = item.querySelector('.slide-thumb').clientWidth || 58;
    const res = paintSlide(canvas, slide, i, width);
    state.overflow[i] = Boolean(res.overflow);
    thumbSig.set(slide.id, sig);
    updateSlideDot(i);
  });
  ribbonDocThumbs();
}

function updateSlideDot(i) {
  const item = el.slidesList.querySelector(`.slide-item[data-index="${i}"]`);
  if (!item) return;
  const dot = item.querySelector('.slide-dot');
  if (dot) dot.hidden = !state.overflow[i];
}

/* ----------------------------------------------------------- лента слайдов */

let dragFrom = null;

function renderSlidesList() {
  const p = state.project;
  if (!p) return;
  const frag = document.createDocumentFragment();
  p.slides.forEach((slide, i) => frag.append(buildSlideItem(slide, i)));
  const add = btn('slide-add', 'plus', isWide() ? 'Слайд' : 'Слайд', () => openLayoutSheet('add'));
  add.title = 'Добавить слайд';
  frag.append(add);
  if (p.slides.some(s => MIX_LAYOUTS.includes(s.layout))) {
    const mix = btn('slide-add slide-mix', 'shuffle', 'Перемешать', () => mixLayouts());
    mix.title = 'Перемешать макеты карточек';
    mix.setAttribute('aria-label', 'Перемешать макеты карточек');
    frag.append(mix);
  }
  el.slidesList.replaceChildren(frag);
  invalidateThumbs();
  syncSlideSelection(true);
  scheduleThumbs();
  ribbonSlidesChanged();
}

function buildSlideItem(slide, i) {
  const L = layoutOf(slide);
  const canvas = h('canvas');
  canvas.style.aspectRatio = `${L.W} / ${L.H}`;
  const item = h('div', { class: 'slide-item', 'data-index': String(i), role: 'button', tabindex: '0',
    'aria-label': `Слайд ${i + 1}: ${L.name}` },
    h('span', { class: 'slide-thumb' }, canvas,
      h('span', { class: 'slide-num', text: String(i + 1) }),
      isVideoMedia(slideMedia(slide)) ? h('span', { class: 'slide-video', title: 'Видео' }, iconSpan('film-strip')) : null,
      h('span', { class: 'slide-dot', hidden: !state.overflow[i] })),
    h('span', { class: 'slide-label', text: L.short + (slideTitle(slide) ? ' · ' + slideTitle(slide) : '') }),
    h('span', { class: 'slide-tools' },
      h('button', { type: 'button', title: 'Выше', icon: 'arrow-up', onclick: e => { e.stopPropagation(); moveSlide(i, i - 1); } }),
      h('button', { type: 'button', title: 'Ниже', icon: 'arrow-down', onclick: e => { e.stopPropagation(); moveSlide(i, i + 1); } }),
      h('button', { type: 'button', title: 'Дублировать', icon: 'copy', onclick: e => { e.stopPropagation(); duplicateSlide(i); } }),
      h('button', { type: 'button', class: 'del', title: 'Удалить', icon: 'trash', onclick: e => { e.stopPropagation(); deleteSlide(i); } })));

  item.addEventListener('click', () => {
    if (i === state.current && !isWide()) openSlideMenu(i);
    else selectSlide(i);
  });
  item.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectSlide(i); } });

  // перетаскивание для порядка (мышь) и файлы с диска
  item.draggable = !isTouch();
  item.addEventListener('dragstart', e => {
    dragFrom = i;
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', String(i)); } catch { /* ок */ }
  });
  item.addEventListener('dragend', () => { dragFrom = null; clearDragMarks(); });
  item.addEventListener('dragover', e => {
    e.preventDefault();
    clearDragMarks();
    item.classList.add('drag-over');
  });
  item.addEventListener('dragleave', () => item.classList.remove('drag-over'));
  item.addEventListener('drop', e => {
    e.preventDefault();
    e.stopPropagation();
    hideDropHint();
    clearDragMarks();
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) { selectSlide(i); addPhotos(files, i); return; }
    if (dragFrom !== null) moveSlide(dragFrom, i);
    dragFrom = null;
  });
  return item;
}

function clearDragMarks() {
  el.slidesList.querySelectorAll('.drag-over').forEach(n => n.classList.remove('drag-over'));
}

function slideTitle(slide) {
  const f = slide.fields;
  return (f.title || f.label || f.body || '').replace(/\s+/g, ' ').trim().slice(0, 40);
}

function syncSlideSelection(scroll) {
  el.slidesList.querySelectorAll('.slide-item').forEach(item => {
    const on = Number(item.dataset.index) === state.current;
    item.classList.toggle('current', on);
    if (on && scroll) item.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
}

/* ------------------------------------------- буквы, которых нет в шрифте */

/*
 * В Bravo Pro нет, например, «ӣ ӯ», в Nauryz — «ӣ ӯ ҳ ҷ» и др. (FONT_MISSING
 * считает build.py по самим шрифтам). Такие буквы рисуются Inter (см.
 * FONT_FAMILY) и выбиваются из заголовка — предупреждаем под полем и в
 * плашке под превью. Шрифт, загруженный вручную, не проверяем.
 */
const FONT_NAMES = { title: 'Bravo Pro', display: 'Nauryz Red Keds', body: 'Inter', accent: 'Raleway',
  tdemi: 'Franklin Gothic', tcond: 'Franklin Gothic', tnews: 'Dela Gothic One', titalic: 'Ubuntu' };

function glyphIssues(slide, texts) {
  const out = {};
  if (typeof FONT_MISSING === 'undefined' || !texts) return out;
  for (const t of texts) {
    if (t.ghost || state.userFonts[t.font]) continue;
    const missing = FONT_MISSING[t.font] || '';
    const text = (slide.fields && slide.fields[t.key]) || '';
    const chars = [...new Set([...text].filter(ch => missing.includes(ch)))];
    if (chars.length) out[t.key] = { chars, font: t.font };
  }
  return out;
}

/* Подсказка под полем — без пересборки формы (её не трогаем, пока печатают). */
function syncGlyphWarnings() {
  const issues = state.glyphs || {};
  el.panelBody.querySelectorAll('[data-field]').forEach(node => {
    const field = node.closest('.field');
    if (!field) return;
    const issue = issues[node.dataset.field];
    let note = field.querySelector(':scope > .glyph-warn');
    if (!issue) { if (note) note.hidden = true; return; }
    if (!note) { note = h('span', { class: 'field-hint glyph-warn' }); field.append(note); }
    note.hidden = false;
    const text = `В шрифте ${FONT_NAMES[issue.font] || issue.font} нет ${issue.chars.length > 1 ? 'букв' : 'буквы'} ${issue.chars.join(' ')} — на слайде ${issue.chars.length > 1 ? 'они будут' : 'она будет'} шрифтом Inter`;
    if (note.textContent !== text) note.textContent = text;
  });
}

/* ------------------------------------------------- контраст текста на фото */
/*
 * После отрисовки (с паузой, не на каждый кадр) рисуем слайд без текста в
 * маленький canvas (env.noText) и смотрим фон под каждым текстом: контраст
 * по WCAG между цветом текста и каждой точкой фона, берём худшие 15 % точек
 * — светлые пятна под белым заголовком мешают, даже если в среднем темно.
 * Ниже порога — «Текст плохо читается» и «Затемнить»: сначала затемнение
 * макета, потом, если мало, яркость самого фото (вкладка «Фото»).
 */
const CONTRAST_W = 360;          // ширина проверочного canvas, px
const CONTRAST_MIN = 2.6;        // крупный текст
const CONTRAST_MIN_SMALL = 3.2;  // мелкий: кегль меньше CONTRAST_SMALL_SIZE
const CONTRAST_SMALL_SIZE = 70;
const CONTRAST_PART = 0.15;      // доля худших точек под текстом
const CONTRAST_DELAY_MS = 250;
const CONTRAST_DIM_MAX = -60;    // «Затемнить» не делает фото темнее этого (яркость во вкладке «Фото»)
const SRGB_LINEAR = new Float32Array(256).map((_, i) => {
  const c = i / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
});
let contrastCanvas = null, contrastTimer = null;

function colorLum(css) {
  const m = /^#([0-9a-f]{6})$/i.exec(css || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return 0.2126 * SRGB_LINEAR[n >> 16] + 0.7152 * SRGB_LINEAR[(n >> 8) & 255] + 0.0722 * SRGB_LINEAR[n & 255];
}

/* Тексты слайда, которые плохо видно: [{ key, ratio, light }]. over — временно
   подменить opts / photo.adj (подбор затемнения). Только слайды с фото. */
function contrastIssues(slide, index, over = null) {
  const L = layoutOf(slide);
  const m = L.photo && slideMedia(slide);
  // WE Sport: тексты на плашках, слово на фоне бледное нарочно
  if (!m || L.sport) return [];
  const s = over ? Object.assign({}, slide, {
    opts: Object.assign({}, slide.opts, over.opts),
    photo: Object.assign({}, slide.photo, over.adj ? { adj: over.adj } : {}),
  }) : slide;
  const c = contrastCanvas || (contrastCanvas = document.createElement('canvas'));
  const k = CONTRAST_W / L.W;
  c.width = CONTRAST_W;
  c.height = Math.round(L.H * k);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.setTransform(k, 0, 0, k, 0, 0);
  const res = renderSlide(ctx, s, envFor(s, index, { k, ghost: false, noText: true }));
  const data = ctx.getImageData(0, 0, c.width, c.height).data;
  const out = [];
  for (const t of res.texts || []) {
    const tl = colorLum(t.color);
    if (tl === null || t.ghost || !t.w || !t.h) continue;
    const x0 = clamp(Math.floor(t.x * k), 0, c.width), x1 = clamp(Math.ceil((t.x + t.w) * k), 0, c.width);
    const y0 = clamp(Math.floor(t.y * k), 0, c.height), y1 = clamp(Math.ceil((t.y + t.h) * k), 0, c.height);
    const ratios = [];
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * c.width + x) * 4;
        const bl = 0.2126 * SRGB_LINEAR[data[i]] + 0.7152 * SRGB_LINEAR[data[i + 1]] + 0.0722 * SRGB_LINEAR[data[i + 2]];
        ratios.push((Math.max(tl, bl) + 0.05) / (Math.min(tl, bl) + 0.05));
      }
    }
    if (!ratios.length) continue;
    ratios.sort((a, b) => a - b);
    const ratio = ratios[Math.floor(ratios.length * CONTRAST_PART)];
    const min = t.size < CONTRAST_SMALL_SIZE ? CONTRAST_MIN_SMALL : CONTRAST_MIN;
    if (ratio < min) out.push({ key: t.key, ratio: Math.round(ratio * 100) / 100, light: tl > 0.4 });
  }
  return out;
}

function scheduleContrast() {
  clearTimeout(contrastTimer);
  contrastTimer = setTimeout(() => {
    const slide = currentSlide();
    if (!slide || state.screen !== 'editor') return;
    let issues = [];
    try { issues = contrastIssues(slide, state.current); } catch { issues = []; }
    const sig = issues.map(x => x.key).join(',');
    if (sig === (state.contrast || []).map(x => x.key).join(',')) return;
    state.contrast = issues;
    renderWarnings();
  }, CONTRAST_DELAY_MS);
}

/* «Затемнить»: затемнение макета до максимума, потом — темнее само фото. */
function fixContrast() {
  const slide = currentSlide();
  const L = layoutOf(slide);
  const index = state.current;
  const ok = over => !contrastIssues(slide, index, over).some(x => x.light);
  const m = slideMedia(slide);
  const shade0 = shadeStrength(slide, L);
  const bright0 = (slide.photo.adj && slide.photo.adj.bright) || 0;
  pushUndo();
  let shade = shade0;
  let done = false;
  if (L.shade) {
    while (shade < 1 && !done) {
      shade = Math.min(1, Math.round((shade + 0.1) * 10) / 10);
      done = ok({ opts: { shade } });
    }
    slide.opts.shade = shade;
  }
  let bright = bright0;
  if (!done && m && !isVideoMedia(m)) {
    while (bright > CONTRAST_DIM_MAX && !done) {
      bright -= 10;
      done = ok({ opts: { shade }, adj: Object.assign({}, slide.photo.adj, { bright }) });
    }
    const adj = normalizeAdj(Object.assign({}, slide.photo.adj, { bright }));
    if (adj) slide.photo.adj = adj;
  }
  commit({ panel: true });
  const what = [shade > shade0 ? 'затемнение сильнее' : '', bright < bright0 ? useRibbon() ? 'фото темнее' : 'фото темнее (вкладка «Фото»)' : ''].filter(Boolean).join(', ');
  say(done ? 'Готово: ' + what : 'Затемнил, сколько можно — попробуйте сдвинуть фото или выбрать другое', 5000);
}

/* ------------------------------------------------------ правка на превью */

/*
 * Нажали на текст на превью — правим это поле (render.js отдаёт, где лежит
 * текст каждого поля: res.texts). На телефоне — быстрая правка: под
 * превью остаётся только это поле (с «Ж / К»), ‹ › — соседний текст (и
 * соседний слайд), «Готово» — обратно к форме. Превью при этом крупнее,
 * редактируемый текст обведён, остальные — пунктиром: на них тоже можно
 * нажать. На компьютере — фокус в поле справа и рамка на превью.
 */
let stageTap = null;   // нажатие без сдвига (pointerup) — его разбирает click

function textAt(pt) {
  const r = state.lastRender;
  const texts = r && r.res.texts;
  if (!texts || !texts.length) return null;
  const pad = Math.max(16, 14 / r.scale);   // ≈ 14 px экрана вокруг текста — под палец
  let best = null, bestD = Infinity;
  for (let i = texts.length - 1; i >= 0; i--) {
    const t = texts[i];
    const d = Math.hypot(Math.max(t.x - pt.x, 0, pt.x - t.x - t.w), Math.max(t.y - pt.y, 0, pt.y - t.y - t.h));
    if (d < bestD) { bestD = d; best = t; }
  }
  return bestD <= pad ? best.key : null;
}

/* Поля слайда, которые есть на превью (выключенные строки — нет). */
function editableKeys(slide) {
  return slideFields(slide, layoutOf(slide)).filter(k => !isHidden(slide, k));
}

function editText(key) {
  if (isWide()) {
    if (state.tab !== 'text') setTab('text');
    focusField(key, true);
    return;
  }
  state.quick = key;
  renderPanel();
  focusField(key);
  scheduleRender();
}

function finishTextEdit() {
  if (!state.quick) return;
  ribbonSelectText(state.quick);
  state.quick = null;
  renderPanel();
  scheduleRender();
}

/* Быстрая правка жива, только пока поле есть на слайде и экран узкий. */
function syncQuick() {
  if (state.quick && (isWide() || !state.project || !editableKeys(currentSlide()).includes(state.quick))) state.quick = null;
  el.editor.classList.toggle('quick', Boolean(state.quick));
}

function focusField(key, scroll = false) {
  const node = el.panelBody.querySelector(`[data-field="${key}"]`);
  if (!node) return;
  node.focus({ preventScroll: true });
  // курсор — в конец текста
  if (node.isContentEditable) {
    const r = document.createRange();
    r.selectNodeContents(node);
    r.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  } else if (node.setSelectionRange) {
    try { node.setSelectionRange(node.value.length, node.value.length); } catch { /* type без выделения */ }
  }
  if (scroll) (node.closest('.field') || node).scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/* ‹ › в быстрой правке: соседний текст, на краю — соседний слайд. */
function quickMove(dir) {
  const slides = state.project.slides;
  let i = state.current;
  let keys = editableKeys(slides[i]);
  let k = keys.indexOf(state.quick) + dir;
  while (k < 0 || k >= keys.length) {
    i += dir;
    if (i < 0 || i >= slides.length) return;
    keys = editableKeys(slides[i]);
    k = dir > 0 ? 0 : keys.length - 1;
  }
  state.quick = keys[k];
  if (i !== state.current) { selectSlide(i); return; }
  renderPanel();
  focusField(state.quick);
  scheduleRender();
}

function buildQuickForm() {
  const slide = currentSlide();
  const L = layoutOf(slide);
  const key = state.quick;
  const keys = editableKeys(slide);
  const k = keys.indexOf(key);
  const base = baseKey(key);
  const label = (FIELD_LABELS[L.id] && FIELD_LABELS[L.id][base]) || FIELD_INFO[base].label;
  const block = key.match(/\d+$/);
  const n = state.project.slides.length;
  const first = k <= 0 && !state.project.slides.slice(0, state.current).some(s => editableKeys(s).length);
  const last = k >= keys.length - 1 && !state.project.slides.slice(state.current + 1).some(s => editableKeys(s).length);
  const nav = (icon, title, dir, off) => {
    const b = h('button', { type: 'button', class: 'icon-btn sm', icon, title, 'aria-label': title, disabled: off });
    // нажатие не уводит фокус из поля — клавиатура не прячется
    b.addEventListener('pointerdown', e => e.preventDefault());
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', () => quickMove(dir));
    return b;
  };
  const field = buildField(slide, key, state.current);
  field.classList.add('quick-field');
  return h('div', { class: 'quick-form' },
    h('div', { class: 'quick-head' },
      nav('caret-left', 'Предыдущий текст', -1, first),
      h('div', { class: 'quick-title' },
        h('b', { text: label + (block ? ` · блок ${block[0]}` : '') }),
        h('span', { text: (n > 1 ? `слайд ${state.current + 1} из ${n} · ` : '') + `текст ${k + 1} из ${keys.length}` })),
      nav('caret-right', 'Следующий текст', 1, last),
      btn('btn btn-primary btn-sm quick-done', 'check', 'Готово', () => finishTextEdit())),
    field);
}

/* Рамки текстов на превью: в быстрой правке — все (пунктир) и текущий,
   иначе — только текст поля, в котором курсор. */
function renderTextMarks() {
  const r = state.lastRender;
  const box = el.textMarks;
  if (!box) return;
  const a = document.activeElement;
  const active = state.quick || ribbonTextKey() || (a && el.panelBody.contains(a) && a.dataset ? a.dataset.field : null);
  const texts = (r && r.res.texts) || [];
  const show = state.quick ? texts : texts.filter(t => t.key === active);
  while (box.children.length < show.length) box.append(h('div', { class: 'text-mark' }));
  [...box.children].forEach((node, i) => {
    const t = show[i];
    node.hidden = !t;
    if (!t) return;
    node.classList.toggle('on', t.key === active);
    const pad = 5;
    node.style.left = (t.x * r.scale - pad) + 'px';
    node.style.top = (t.y * r.scale - pad) + 'px';
    node.style.width = (t.w * r.scale + pad * 2) + 'px';
    node.style.height = (t.h * r.scale + pad * 2) + 'px';
  });
}

/* ---------------------------------------------------------- жесты превью */

const pointers = new Map();
let gesture = null;

function toDesign(clientX, clientY) {
  const rect = el.stageCanvas.getBoundingClientRect();
  const r = state.lastRender;
  return { x: (clientX - rect.left) / r.scale, y: (clientY - rect.top) / r.scale };
}

/* Номер места под фото под точкой (-1 — мимо). Верхнее — последнее. */
function photoSlotAt(pt) {
  const r = state.lastRender;
  if (!r) return -1;
  const areas = r.res.slots || [r.res.photo];
  for (let k = areas.length - 1; k >= 0; k--) if (inArea(areas[k], pt)) return k;
  return -1;
}
function slotArea(k) {
  const r = state.lastRender;
  return r && (r.res.slots ? r.res.slots[k] : k === 0 ? r.res.photo : null);
}
function inArea(a, pt) {
  if (!a) return false;
  if (a.shape === 'quad') {
    const ang = -a.deg * Math.PI / 180;
    const dx = pt.x - a.cx, dy = pt.y - a.cy;
    const lx = dx * Math.cos(ang) - dy * Math.sin(ang);
    const ly = dx * Math.sin(ang) + dy * Math.cos(ang);
    return Math.abs(lx) <= a.w / 2 + 20 && Math.abs(ly) <= a.h / 2 + 20;
  }
  return pt.x >= a.x && pt.x <= a.x + a.w && pt.y >= a.y && pt.y <= a.y + a.h;
}

/* Ячейка коллажа под точкой (в единицах макета) или -1. */
function cellAt(pt) {
  const r = state.lastRender;
  const cells = r && r.res.cells;
  if (!cells) return -1;
  return cells.findIndex(c => pt.x >= c.x && pt.x < c.x + c.w && pt.y >= c.y && pt.y < c.y + c.h);
}

function pinchDistance() {
  const pts = [...pointers.values()];
  return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
}

/* Сдвиг кадра приводим к тому, что реально применилось (с учётом краёв). */
function settleFrame(slot = 0) {
  // досчитываем кадр синхронно — иначе возьмём сдвиг из предыдущего кадра анимации
  if (state.screen === 'editor') renderStage();
  const slide = currentSlide();
  const p = slide && photoAt(slide, slot), a = slotArea(slot);
  if (p && a && a.applied) {
    p.x = Math.round(a.applied.x * 10) / 10;
    p.y = Math.round(a.applied.y * 10) / 10;
  }
  scheduleSave();
  syncFrameInputs();
}

function wireStage() {
  const stage = el.stage;
  stage.addEventListener('pointerdown', e => {
    // в новом интерфейсе листать можно и начав с кнопки «Фото или видео» — она посреди слайда
    const pill = useRibbon() && e.target.closest('.photo-pills');
    if (!pill && e.target.closest('button, a, .rb-text')) return;
    if (!state.lastRender) return;
    if (!pill) try { stage.setPointerCapture(e.pointerId); } catch { /* ок */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const slide = currentSlide();
    if (isCollage(slide) && pointers.size === 1) {
      // нажали на другую ячейку коллажа — она становится выбранной (дальше тянем/масштабируем её)
      const c = cellAt(toDesign(e.clientX, e.clientY));
      if (c >= 0 && c !== cellIndex(slide)) {
        selectCell(slide, c);
        renderStage();
        renderPanel();
      }
    }
    if (pointers.size === 2) {
      // щипок — то фото, на котором начали жест
      const k = gesture && gesture.slot > 0 ? gesture.slot : 0;
      ribbonPinch(k);
      const p = photoAt(slide, k);
      if (p && media.has(p.id)) gesture = { type: 'pinch', slot: k, d0: pinchDistance(), zoom0: p.zoom || 1, undone: false };
      return;
    }
    if (pointers.size > 1) return;
    const pt = toDesign(e.clientX, e.clientY);
    const slot = photoSlotAt(pt);
    const inside = slot >= 0;
    const p = photoAt(slide, Math.max(slot, 0));
    const hasPhoto = Boolean(p && media.has(p.id));
    gesture = {
      type: hasPhoto && inside && ribbonCanPan(slot) ? 'pan' : 'swipe',
      x0: e.clientX, y0: e.clientY, inside, slot: Math.max(slot, 0),
      tx: hasPhoto ? p.x : 0, ty: hasPhoto ? p.y : 0,
      moved: false, undone: false, mouse: e.pointerType === 'mouse',
    };
  });

  stage.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!gesture) return;
    const slide = currentSlide();
    if (gesture.type === 'pinch' && pointers.size === 2) {
      if (!gesture.undone) { pushUndo('frame'); gesture.undone = true; }
      photoAt(slide, gesture.slot).zoom = clamp(gesture.zoom0 * pinchDistance() / gesture.d0, 1, ZOOM_MAX);
      state.panHintAt = 0;
      scheduleRender();
      return;
    }
    const dx = e.clientX - gesture.x0, dy = e.clientY - gesture.y0;
    if (Math.hypot(dx, dy) > 5) gesture.moved = true;
    if (gesture.type === 'pan' && gesture.moved) {
      if (!gesture.undone) { pushUndo('frame'); gesture.undone = true; }
      const s = state.lastRender.scale;
      const p = photoAt(slide, gesture.slot);
      p.x = gesture.tx + dx / s;
      p.y = gesture.ty + dy / s;
      state.panHintAt = 0;
      scheduleRender();
    }
    if (gesture.type === 'swipe') ribbonDrag(dx, dy);
  });

  const end = e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (!gesture) return;
    const g = gesture;
    if (g.type === 'pinch') {
      if (pointers.size === 0) { gesture = null; settleFrame(g.slot); }
      return;
    }
    gesture = null;
    if (g.type === 'pan' && g.moved) { settleFrame(g.slot); return; }
    // нажатие без сдвига разбираем на click: там iOS разрешает открыть
    // клавиатуру и окно выбора файлов, и «лишний» click после перестройки
    // экрана не попадёт в поле, оказавшееся под пальцем
    if (!g.moved) { stageTap = { x: g.x0, y: g.y0, inside: g.inside, slot: g.slot, at: Date.now() }; return; }
    if (g.type === 'pan') return;
    if (useRibbon()) { ribbonDragEnd(e.clientX - g.x0, e.clientY - g.y0); return; }
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (!g.mouse && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      selectSlide(state.current + (dx < 0 ? 1 : -1));
    }
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('click', e => {
    const t = stageTap;
    stageTap = null;
    if (!t || Date.now() - t.at > 800 || e.target.closest('button, a, .rb-text')) return;
    if (useRibbon() && !state.quick) { ribbonTap(t); return; }
    // нажали на текст — правим его; мимо текста в быстрой правке — выходим
    const key = textAt(toDesign(t.x, t.y));
    if (key) { editText(key); return; }
    if (state.quick) { finishTextEdit(); return; }
    // по пустому месту под фото — выбрать фото
    const slide = currentSlide();
    const p = photoAt(slide, t.slot);
    if (t.inside && layoutOf(slide).photo && !(p && media.has(p.id))) pickPhotos(state.current, t.slot);
  });
  stage.addEventListener('pointercancel', e => { pointers.delete(e.pointerId); if (gesture && gesture.type === 'swipe') ribbonDragEnd(0, 0); gesture = null; });

  let wheelTimer = null;
  stage.addEventListener('wheel', e => {
    const slide = currentSlide();
    if (!slide || !state.lastRender) return;
    // на макете с несколькими фото колесо масштабирует то, что под курсором
    const slot = state.lastRender.res.slots ? Math.max(0, photoSlotAt(toDesign(e.clientX, e.clientY))) : 0;
    const p = photoAt(slide, slot);
    if (!p || !media.has(p.id)) return;
    e.preventDefault();
    pushUndo('frame');
    p.zoom = clamp((p.zoom || 1) * Math.exp(-e.deltaY * 0.0015), 1, ZOOM_MAX);
    state.panHintAt = 0;
    scheduleRender();
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => settleFrame(slot), 250);
  }, { passive: false });

  // файлы на превью
  stage.addEventListener('dragover', e => { e.preventDefault(); stage.classList.add('dragover'); });
  stage.addEventListener('dragleave', () => stage.classList.remove('dragover'));
  stage.addEventListener('drop', e => {
    e.preventDefault();
    stage.classList.remove('dragover');
    hideDropHint();
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) addPhotos(files, state.current);
  });

  if ('ResizeObserver' in window) new ResizeObserver(() => scheduleRender()).observe(stage);
  else window.addEventListener('resize', scheduleRender);
}

function hideDropHint() { el.dropHint.hidden = true; }

/* ------------------------------------------------------------ панель */

function renderPanel() {
  if (!state.project) return;
  syncQuick();
  if (renderRibbon()) return;
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.tab === state.tab));
  const body = el.panelBody;
  const keepScroll = body.dataset.for === state.tab + ':' + (currentSlide() || {}).id ? body.scrollTop : 0;
  body.replaceChildren(state.quick ? buildQuickForm() : state.tab === 'photo' ? buildPhotoForm()
    : state.tab === 'slide' ? buildSlideTab() : buildTextTab());
  body.dataset.for = state.tab + ':' + (currentSlide() || {}).id;
  body.scrollTop = keepScroll;
  body.querySelectorAll('textarea').forEach(autoGrow);
  wrapScrollers(body);
}

/* Компьютер: у рядов, что прокручиваются вбок, — стрелки ‹ › (мышью без колеса не пролистать). */
const SCROLLERS = '.adj-presets, .wx-cities, .wx-emojis, .sport-chips';
function wrapScrollers(root) {
  if (!isWide()) return;
  root.querySelectorAll(SCROLLERS).forEach(row => {
    const arrow = (dir, icon, label) => h('button', { type: 'button', class: 'hs-btn', icon, 'aria-label': label,
      onclick: () => { row.scrollLeft += dir * Math.max(80, row.clientWidth * .7); } });
    const prev = arrow(-1, 'caret-left', 'Прокрутить назад');
    const next = arrow(1, 'caret-right', 'Прокрутить дальше');
    const box = h('div', { class: 'hs' });
    row.before(box);
    box.append(prev, row, next);
    const sync = () => {
      const max = row.scrollWidth - row.clientWidth;
      box.classList.toggle('over', max > 1);
      prev.disabled = row.scrollLeft <= 1;
      next.disabled = row.scrollLeft >= max - 1;
    };
    row.addEventListener('scroll', sync, { passive: true });
    requestAnimationFrame(() => { sync(); requestAnimationFrame(sync); });
  });
}

function setTab(tab) {
  state.tab = tab;
  renderPanel();
}

function section(title, action, ...children) {
  return h('div', { class: 'section' },
    title ? h('div', { class: 'section-title' }, h('span', { text: title }), action || null) : null,
    ...children);
}

function autoGrow(ta) {
  ta.style.height = 'auto';
  ta.style.height = (ta.scrollHeight + 2) + 'px';
}

/* full — жирный, курсив, цвет, маркер (поля Inter); color — только цвет и
   маркер (заголовки: у Bravo Pro и Nauryz нет жирного и курсива); null — обычное поле. */
function fieldMode(L, base) {
  const rich = FIELD_INFO[base].rich;
  return rich === true && !(L.plain || []).includes(base) ? 'full' : rich ? 'color' : null;
}

function buildField(slide, key, index) {
  const L = layoutOf(slide);
  const base = baseKey(key);   // title2 → title
  // у макета может быть своя подсказка к полю
  const info = L.hints && L.hints[base] ? { ...FIELD_INFO[base], hint: L.hints[base] } : FIELD_INFO[base];
  const label = (FIELD_LABELS[L.id] && FIELD_LABELS[L.id][base]) || info.label;
  const ph = placeholderFor(L, key, { cardNo: cardNo(index) }).replace(/\n/g, ' ');
  const mode = fieldMode(L, base);
  if (mode) return buildRichField(slide, key, label, ph, info, mode);
  const value = slide.fields[key] || '';
  let control;
  if (info.multiline) {
    control = h('textarea', { class: 'textarea', rows: info.big ? 4 : 1, placeholder: ph, spellcheck: 'true',
      enterkeyhint: 'enter', autocapitalize: 'sentences' });
    control.value = value;
    control.addEventListener('input', () => { autoGrow(control); setField(key, control.value); });
  } else {
    control = h('input', { class: 'input', type: 'text', placeholder: ph, inputmode: info.inputmode || null,
      enterkeyhint: 'done', autocomplete: 'off' });
    control.value = value;
    control.addEventListener('input', () => setField(key, control.value));
    control.addEventListener('keydown', e => { if (e.key === 'Enter') control.blur(); });
  }
  control.dataset.field = key;
  const hint = info.hint ? h('span', { class: 'muted small', text: info.hint }) : null;
  if (!info.optional) {
    return h('label', { class: 'field' },
      h('span', { class: 'field-label' }, h('span', { text: label }), hint),
      control);
  }
  // необязательная строка: переключатель «показывать» рядом с подписью.
  // Обёртка — div, а не label: иначе нажатие на подпись щёлкало бы переключатель.
  const shown = !isHidden(slide, key);
  const toggle = h('input', { type: 'checkbox', checked: shown, 'aria-label': `Показывать «${label}» на слайде` });
  const wrap = h('div', { class: 'field optional' + (shown ? '' : ' off') },
    h('span', { class: 'field-label' },
      h('span', { text: label }),
      h('span', { class: 'field-tools' }, hint, h('span', { class: 'switch sm' }, toggle, h('span')))),
    control);
  toggle.addEventListener('change', () => {
    setHidden(key, !toggle.checked);
    wrap.classList.toggle('off', !toggle.checked);
  });
  return wrap;
}

/* ------------------------------------------- текст с жирным и курсивом */

/*
 * «Текст» и «Подзаголовок» — поле contenteditable: выделил слово, нажал
 * «Ж» / «К» (или ⌘B / ⌘I) — на слайде оно жирное / курсивом. Вставка из
 * Заметок, Google Docs, Word, Telegram, сайтов сохраняет жирный, курсив и
 * обычный текст, остальное оформление отбрасывается. На слайде хранятся
 * обычный текст (fields) и отрезки начертаний (fmt). Начертание читаем из
 * computed style — неважно, какими тегами браузер разметил жирный.
 */
const BLOCK_TAGS = /^(DIV|P|LI|UL|OL|DL|DT|DD|H[1-6]|BLOCKQUOTE|PRE|TR|TABLE|THEAD|TBODY|SECTION|ARTICLE|HEADER|FOOTER|ASIDE|FIGURE|FIGCAPTION|ADDRESS|HR)$/;
const SKIP_TAGS = /^(SCRIPT|STYLE|HEAD|TITLE|META|LINK|TEMPLATE|NOSCRIPT|IFRAME|OBJECT|SVG|IMG|VIDEO|AUDIO|CANVAS|BUTTON|SELECT|INPUT|TEXTAREA)$/;

function flagsToRuns(flags) {
  const runs = [];
  for (const f of flags) {
    const last = runs[runs.length - 1];
    if (last && last[1] === f) last[0]++;
    else runs.push([1, f]);
  }
  return runs;
}

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/* Текст + отрезки → HTML для поля. explicit — обычный текст тоже в span
   с явным начертанием: при вставке внутрь жирного слова он не станет жирным. */
function richToHtml(text, runs, explicit = false) {
  let html = '';
  let i = 0;
  for (const [len, f] of runs || [[text.length, 0]]) {
    const piece = escapeHtml(text.slice(i, i + len)).replace(/\n/g, '<br>');
    i += len;
    if (!piece) continue;
    if (explicit) {
      html += `<span style="font-weight:${f & BOLD ? 700 : 400};font-style:${f & ITALIC ? 'italic' : 'normal'}">${piece}</span>`;
    } else {
      // цвет и маркер в поле — «экранными» цветами (UI_*): кремовый на белом
      // поле не прочитать; на слайде они станут фирменными (см. render.js)
      const open = (f & MARK ? `<span style="background-color:${UI_MARK}">` : '') +
        (f & CUSTOM ? `<span style="color:${customColor(f)}">` : f & RED ? `<span style="color:${UI_RED}">` : f & CREAM ? `<span style="color:${UI_CREAM}">` : '') +
        (f & BOLD ? '<b>' : '') + (f & ITALIC ? '<i>' : '');
      const close = (f & ITALIC ? '</i>' : '') + (f & BOLD ? '</b>' : '') +
        (f & (RED | CREAM | CUSTOM) ? '</span>' : '') + (f & MARK ? '</span>' : '');
      html += open + piece + close;
    }
  }
  // пустая последняя строка видна в поле только с лишним <br>
  if (text.endsWith('\n') && !explicit) html += '<br>';
  return html;
}

/* Поле → { text, runs }. Строки: <br> и границы блоков (<div> от Enter). */
function readRich(root) {
  let text = '';
  const flags = [];
  let softBreak = false;   // последний \n — от <br>/конца блока: в конце поля он не виден
  const baseColor = getComputedStyle(root).color;
  const add = (str, f) => { text += str; for (let k = 0; k < str.length; k++) flags.push(f); };
  const flagsOf = node => {
    const cs = getComputedStyle(node);
    const w = parseInt(cs.fontWeight, 10) || (cs.fontWeight === 'bold' ? 700 : 400);
    let f = (w >= 600 ? BOLD : 0) | (/italic|oblique/.test(cs.fontStyle) ? ITALIC : 0);
    if (sameColor(cs.color, UI_RED)) f |= RED;
    else if (sameColor(cs.color, UI_CREAM)) f |= CREAM;
    else if (rgbOf(cs.color) && !sameColor(cs.color, baseColor)) f = withCustomColor(f, hexOf(cs.color));
    // фон не наследуется — ищем плашку маркера у предков до самого поля
    for (let n = node; n && n !== root; n = n.parentElement) {
      if (sameColor(getComputedStyle(n).backgroundColor, UI_MARK)) { f |= MARK; break; }
    }
    return f;
  };
  const walk = node => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const str = child.data.replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n');
        if (str) { add(str, flagsOf(child.parentElement)); softBreak = false; }
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.tagName === 'BR') { add('\n', 0); softBreak = true; continue; }
        const block = BLOCK_TAGS.test(child.tagName);
        if (block && text && !text.endsWith('\n')) add('\n', 0);
        walk(child);
        if (block && text && !text.endsWith('\n')) { add('\n', 0); softBreak = true; }
      }
    }
  };
  walk(root);
  if (softBreak && text.endsWith('\n')) { text = text.slice(0, -1); flags.pop(); }
  return { text, runs: flagsToRuns(flags) };
}

/*
 * HTML из буфера обмена → { text, runs }. Жирный/курсив — по тегам (b,
 * strong, h1–h6, i, em…), инлайн-стилям (Google Docs: <b style="font-weight:
 * normal"> + span с font-weight:700) и правилам из <style> по классам
 * (Pages, Word).
 */
function htmlToRich(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const rules = [];
  for (const st of doc.querySelectorAll('style')) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(st.textContent.replace(/@import[^;]*;/g, ''));
      for (const r of sheet.cssRules) {
        if (r.selectorText && r.style && (r.style.fontWeight || r.style.fontStyle)) {
          rules.push([r.selectorText, r.style.fontWeight, r.style.fontStyle]);
        }
      }
    } catch { /* стили не разобрались — только теги и инлайн-стили */ }
  }
  const weightOf = v => {
    if (!v) return null;
    if (/bold/.test(v)) return true;
    if (/normal|lighter/.test(v)) return false;
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n >= 600 : null;
  };
  const styleOf = v => (v ? /italic|oblique/.test(v) : null);
  const chars = [];
  const flags = [];
  const add = (str, f) => { for (const ch of str) { chars.push(ch); flags.push(f); } };
  // конец строки — пробелы после переноса не в счёт (между тегами блоков бывают пробелы и \n)
  const endsNl = () => {
    for (let k = chars.length - 1; k >= 0; k--) {
      if (chars[k] === '\n') return true;
      if (chars[k] !== ' ') return false;
    }
    return true;
  };
  const walk = (node, bold, italic, pre) => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        let str = child.data;
        if (!pre) str = str.replace(/[ \t\r\n\f]+/g, ' ');
        // неразрывный пробел пока оставляем: пустой абзац Word — это <p>&nbsp;</p>
        add(str, (bold ? BOLD : 0) | (italic ? ITALIC : 0));
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = child.tagName.toUpperCase();
      if (SKIP_TAGS.test(tag)) continue;
      if (tag === 'BR') { add('\n', 0); continue; }
      let b = bold, it = italic;
      if (/^(B|STRONG|H[1-6]|TH|DT)$/.test(tag)) b = true;
      if (/^(I|EM|CITE|DFN|VAR)$/.test(tag)) it = true;
      for (const [sel, w, fs] of rules) {
        let hit = false;
        try { hit = child.matches(sel); } catch { /* селектор не понимаем */ }
        if (!hit) continue;
        const wb = weightOf(w); if (wb !== null) b = wb;
        const si = styleOf(fs); if (si !== null) it = si;
      }
      if (child.style) {
        const wb = weightOf(child.style.fontWeight); if (wb !== null) b = wb;
        const si = styleOf(child.style.fontStyle); if (si !== null) it = si;
      }
      const block = BLOCK_TAGS.test(tag);
      if (block && !endsNl()) add('\n', 0);
      if (tag === 'TD' || tag === 'TH') add(' ', 0);
      walk(child, b, it, pre || tag === 'PRE');
      if (block && !endsNl()) add('\n', 0);
    }
  };
  walk(doc.body || doc.documentElement, false, false, false);
  // пробелы у переносов строк, больше одной пустой строки подряд, края
  const outC = [], outF = [];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i] === '\u00a0' ? ' ' : chars[i];
    if (ch === ' ' && (!outC.length || outC[outC.length - 1] === '\n' || outC[outC.length - 1] === ' ')) continue;
    if (ch === '\n') {
      while (outC.length && outC[outC.length - 1] === ' ') { outC.pop(); outF.pop(); }
      if (outC.length >= 2 && outC[outC.length - 1] === '\n' && outC[outC.length - 2] === '\n') continue;
      if (!outC.length) continue;
    }
    outC.push(ch); outF.push(flags[i]);
  }
  while (outC.length && /\s/.test(outC[outC.length - 1])) { outC.pop(); outF.pop(); }
  return { text: outC.join(''), runs: flagsToRuns(outF.map((f, i) => (outC[i] === '\n' ? 0 : f))) };
}

/* Само поле ввода с форматированием — в форме и поверх слайда (ribbon.js). */
function richEditor(slide, key, label, ph, info, mode) {
  const value = slide.fields[key] || '';
  let runs = fieldRuns(slide, key, value);
  if (runs && mode === 'color') runs = stripStyle(runs);
  const editor = h('div', { class: 'textarea rich' + (info.big ? ' big' : ''), contenteditable: 'true',
    role: 'textbox', 'aria-multiline': 'true', 'aria-label': label, 'data-placeholder': ph,
    spellcheck: 'true', autocapitalize: 'sentences', enterkeyhint: 'enter' });
  editor.dataset.field = key;
  editor.dataset.mode = mode;
  editor.innerHTML = richToHtml(value, runs);
  const syncEmpty = () => editor.classList.toggle('is-empty', !editor.textContent);
  syncEmpty();
  const save = () => {
    const r = readRich(editor);
    syncEmpty();
    setRichField(key, r.text, mode === 'color' ? stripStyle(r.runs) : r.runs);
  };
  editor.addEventListener('input', save);
  editor.addEventListener('keydown', e => {
    const k = e.key.toLowerCase();
    // подчёркивания на слайде нет — ⌘U не даём; у заголовков нет и ⌘B / ⌘I
    if ((e.metaKey || e.ctrlKey) && (k === 'u' || (mode === 'color' && (k === 'b' || k === 'i')))) e.preventDefault();
  });
  editor.addEventListener('paste', e => {
    const cd = e.clipboardData;
    const html = cd ? cd.getData('text/html') : '';
    const plain = cd ? cd.getData('text/plain') : '';
    const r = html ? htmlToRich(html) : null;
    const rich = Boolean(r && r.text.trim());
    // в буфере только картинка (или <img> со страницы) — её подхватит общий обработчик (фото)
    if (!rich && !plain.trim()) return;
    e.preventDefault();
    e.stopPropagation();
    lastUndoKey = null;            // вставка — отдельный шаг отмены
    if (rich) document.execCommand('insertHTML', false, richToHtml(r.text, r.runs, true));
    else document.execCommand('insertText', false, plain.replace(/\r\n?/g, '\n'));
    save();
  });
  return editor;
}

function buildRichField(slide, key, label, ph, info, mode = 'full') {
  const editor = richEditor(slide, key, label, ph, info, mode);
  const tools = h('span', { class: 'fmt-tools', role: 'toolbar', 'aria-label': 'Начертание' },
    mode === 'full' ? fmtButton(editor, 'bold', 'Ж', 'Жирный (⌘B)') : null,
    mode === 'full' ? fmtButton(editor, 'italic', 'К', 'Курсив (⌘I)') : null,
    fmtColorButton(editor),
    fmtButton(editor, 'marker', 'А', 'Маркер — кремовая плашка за словами'));
  // повторное нажатие на цвет / маркер / Ж / К снимает его — отдельной кнопки «Обычный» нет;
  // у заголовков подсказки под полем нет
  return h('div', { class: 'field rich-field' },
    h('span', { class: 'field-label' }, h('span', { text: label }), tools),
    editor,
    mode === 'full' ? h('span', { class: 'field-hint', text: 'Выделите слова и нажмите «Ж», «К», цвет или маркер.' }) : null);
}

/* Экранные цвета выделения в поле (на слайде — ACCENT_RED / BRAND_CREAM). */
const UI_RED = '#d1343a', UI_CREAM = '#c79a16', UI_MARK = '#fef3bd';

function rgbOf(color) {
  const m = String(color || '').match(/^#([0-9a-f]{6})$/i);
  if (m) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)).join(',');
  const r = String(color || '').match(/rgba?\(([^)]+)\)/);
  if (!r) return '';
  const parts = r[1].split(',').map(v => parseFloat(v));
  if (parts.length > 3 && parts[3] === 0) return '';   // прозрачный
  return parts.slice(0, 3).map(Math.round).join(',');
}
function hexOf(color) {
  const x = rgbOf(color);
  return x ? '#' + x.split(',').map(v => (+v).toString(16).padStart(2, '0')).join('') : '';
}
function sameColor(a, b) { const x = rgbOf(a); return Boolean(x) && x === rgbOf(b); }

/* Без жирного и курсива (поля заголовков). */
function stripStyle(runs) {
  return flagsToRuns(runs.flatMap(([len, f]) => Array(len).fill(f & ~(BOLD | ITALIC))));
}

/* Кнопка начертания: фокус и выделение остаются в поле. */
function fmtButton(editor, cmd, text, title) {
  const b = h('button', { type: 'button', class: 'fmt-btn fmt-' + cmd, text, title, 'aria-label': title,
    'data-cmd': cmd, 'aria-pressed': cmd === 'plain' ? null : 'false' });
  if (cmd === 'red' || cmd === 'cream') b.append(h('span', { class: 'fmt-dot', 'aria-hidden': 'true' }));
  const keep = e => e.preventDefault();
  b.addEventListener('mousedown', keep);
  b.addEventListener('pointerdown', keep);
  b.addEventListener('click', () => applyFormat(editor, cmd));
  return b;
}

/* Кнопка «любой цвет»: системная палитра (input type=color) поверх значка.
   Выделение запоминаем при нажатии — палитра забирает фокус у поля. */
function fmtColorButton(editor) {
  const input = h('input', { type: 'color', value: '#ff5a1f', tabindex: '-1', 'aria-label': 'Любой цвет' });
  const b = h('label', { class: 'fmt-btn fmt-custom', title: 'Любой цвет — выбрать из палитры (ещё раз — снять)' },
    h('span', { class: 'fmt-dot', 'aria-hidden': 'true' }), input);
  const keep = () => {
    const sel = window.getSelection();
    if (sel.rangeCount && editor.contains(sel.anchorNode)) {
      const r = sel.getRangeAt(0).cloneRange();
      editor._pick = r;
      if (!sel.isCollapsed) editor._sel = r;
    }
  };
  const restore = () => {
    const sel = window.getSelection();
    editor.focus({ preventScroll: true });
    if (editor._pick) { sel.removeAllRanges(); sel.addRange(editor._pick); }
  };
  input.addEventListener('pointerdown', keep);
  input.addEventListener('click', e => {
    keep();
    // цвет уже стоит — повторное нажатие снимает его, как у остальных кнопок
    if (b.classList.contains('on')) {
      e.preventDefault();
      restore();
      applyFormat(editor, 'color', false, getComputedStyle(editor).color);
    }
  });
  input.addEventListener('change', () => {
    restore();
    applyFormat(editor, 'color', false, input.value);
    b.style.setProperty('--picked', input.value);
  });
  return b;
}

/* fromPopup — нажали во всплывающей панели у выделения: если касание успело
   сбросить выделение, возвращаем последнее непустое (editor._sel). */
function applyFormat(editor, cmd, fromPopup = false, value = '') {
  const sel = window.getSelection();
  const lost = document.activeElement !== editor || !sel.rangeCount || !editor.contains(sel.anchorNode);
  if (lost || (fromPopup && sel.isCollapsed)) {
    if (document.activeElement !== editor) editor.focus({ preventScroll: true });
    const r = fromPopup ? editor._sel : editor._range;
    if (r) {
      sel.removeAllRanges();
      sel.addRange(r);
    }
  }
  lastUndoKey = null;   // смена начертания — отдельный шаг отмены
  const css = on => { try { document.execCommand('styleWithCSS', false, on); } catch { /* не везде есть */ } };
  const fore = () => document.queryCommandValue('foreColor');
  const back = () => document.queryCommandValue('hiliteColor') || document.queryCommandValue('backColor');
  const base = getComputedStyle(editor).color;
  css(false);
  if (cmd === 'plain') {
    document.execCommand('removeFormat');
    if (document.queryCommandState('bold')) document.execCommand('bold');
    if (document.queryCommandState('italic')) document.execCommand('italic');
    css(true);
    if (rgbOf(fore()) && !sameColor(fore(), base)) document.execCommand('foreColor', false, base);
    if (sameColor(back(), UI_MARK)) document.execCommand('hiliteColor', false, 'transparent');
    css(false);
  } else if (cmd === 'red' || cmd === 'cream') {
    // второе нажатие на тот же цвет — снимает его
    const want = cmd === 'red' ? UI_RED : UI_CREAM;
    css(true);
    document.execCommand('foreColor', false, sameColor(fore(), want) ? base : want);
    css(false);
  } else if (cmd === 'color') {
    // произвольный цвет из палитры (value — #rrggbb)
    css(true);
    document.execCommand('foreColor', false, value);
    css(false);
  } else if (cmd === 'marker') {
    css(true);
    document.execCommand('hiliteColor', false, sameColor(back(), UI_MARK) ? 'transparent' : UI_MARK);
    css(false);
  } else {
    document.execCommand(cmd);
  }
  editor.dispatchEvent(new Event('input'));
  syncFmtButtons();
}

/* Подсветка «Ж» / «К» по месту курсора; запоминаем выделение, чтобы
   вернуть его, если нажатие на кнопку всё-таки сняло фокус (iOS). */
function syncFmtButtons() {
  scheduleFmtDock();
  const ed = document.activeElement;
  if (!ed || !ed.classList || !ed.classList.contains('rich')) return;
  const sel = window.getSelection();
  if (sel.rangeCount && ed.contains(sel.anchorNode)) {
    ed._range = sel.getRangeAt(0).cloneRange();
    if (!sel.isCollapsed) ed._sel = ed._range;
  }
  syncFmtStates(ed);
}

/* «Ж», «К», цвет, маркер горят, если у курсора / выделения они есть. */
function syncFmtStates(ed) {
  const wrap = ed.closest('.rich-field');
  const val = c => { try { return document.queryCommandValue(c); } catch { return ''; } };
  const fore = val('foreColor');
  const custom = rgbOf(fore) && !sameColor(fore, getComputedStyle(ed).color) && !sameColor(fore, UI_RED) && !sameColor(fore, UI_CREAM);
  const cb = wrap && wrap.querySelector('.fmt-custom');
  if (cb) {
    cb.classList.toggle('on', Boolean(custom));
    if (custom) cb.querySelector('input').value = hexOf(fore);
  }
  if (fmtDock) {
    fmtDock._colorBtn.style.setProperty('--sw', custom ? hexOf(fore) : '');
    fmtDock._colorBtn.classList.toggle('has', Boolean(custom));
    fmtDock.querySelectorAll('.dock-swatch[data-color]').forEach(b => b.classList.toggle('on', Boolean(custom) && sameColor(fore, b.dataset.color)));
  }
  for (const cmd of ['bold', 'italic', 'marker']) {
    let on = false;
    try {
      if (cmd === 'marker') on = sameColor(val('hiliteColor') || val('backColor'), UI_MARK);
      else on = document.queryCommandState(cmd);
    } catch { /* нет */ }
    for (const b of [wrap && wrap.querySelector('.fmt-' + cmd), fmtDock && fmtDock.querySelector('.fmt-' + cmd)]) {
      if (b) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
    }
  }
}

/*
 * Панель форматирования на телефоне — полоса над клавиатурой, пока в поле с
 * форматированием стоит курсор (вместо кнопок в строке подписи: их закрывает
 * системное меню выделения). Она — последний ребёнок редактора, а редактор
 * по высоте равен видимой области, поэтому полоса сама встаёт над клавиатурой.
 * Кнопки срабатывают на pointerdown и отменяют касание — выделение и
 * клавиатура остаются. «Цвет» раскрывает второй ряд: готовые цвета,
 * «убрать цвет» и системная палитра (любой цвет).
 */
const DOCK_COLORS = ['#FFFFFF', '#000000', '#FF3B30', '#FF8A00', '#7D5260', '#4CD964', '#00B2FF', '#AF52DE', '#FF2D92'];
let fmtDock = null;
let fmtDockEditor = null;   // поле, к которому относится панель (и пока открыта системная палитра)
let fmtDockPicking = false;
let fmtDockFrame = 0;

function useFmtDock() { return (isTouch() || useRibbon()) && !isWide(); }

function dockButton(cls, content, title, act) {
  const b = h('button', { type: 'button', class: 'dock-btn ' + cls, title, 'aria-label': title }, content);
  b.addEventListener('pointerdown', e => { e.preventDefault(); act(); });
  // без этого касание снимает выделение и уводит фокус (Android, iOS)
  b.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
  b.addEventListener('mousedown', e => e.preventDefault());
  return b;
}

function buildFmtDock() {
  const ed = () => fmtDockEditor;
  const fmt = (cmd, value) => { if (ed()) applyFormat(ed(), cmd, false, value); };
  const colors = h('div', { class: 'dock-colors', hidden: true });
  const colorBtn = dockButton('dock-color', h('span', { class: 'dock-dot' }), 'Цвет текста', () => {
    colors.hidden = !colors.hidden;
    colorBtn.classList.toggle('open', !colors.hidden);
  });
  for (const c of DOCK_COLORS) {
    const b = dockButton('dock-swatch', null, 'Цвет ' + c, () => fmt('color', c));
    b.style.setProperty('--sw', c);
    b.dataset.color = c;
    colors.append(b);
  }
  colors.append(dockButton('dock-swatch dock-clear', null, 'Убрать цвет', () => {
    if (ed()) fmt('color', getComputedStyle(ed()).color);
  }));
  // любой цвет — системная палитра; она забирает фокус у поля, поэтому цвет
  // ставим не через execCommand, а прямо в сохранённые отрезки (pickColorInto)
  const input = h('input', { type: 'color', value: '#ff5a1f', 'aria-label': 'Любой цвет' });
  const any = h('label', { class: 'dock-swatch dock-any', title: 'Любой цвет' }, input);
  input.addEventListener('pointerdown', () => {
    const e = ed();
    const sel = window.getSelection();
    if (!e) return;
    const r = sel.rangeCount && e.contains(sel.anchorNode) && !sel.isCollapsed ? sel.getRangeAt(0) : e._sel;
    e._pick = r ? r.cloneRange() : null;
    fmtDockPicking = true;
  });
  input.addEventListener('change', () => {
    const e = fmtDockEditor;
    fmtDockPicking = false;
    if (e && e._pick) pickColorInto(e, e._pick, input.value);
    syncFmtDock();
  });
  input.addEventListener('blur', () => setTimeout(() => { fmtDockPicking = false; syncFmtDock(); }, 400));
  colors.append(any);
  const main = h('div', { class: 'dock-main' },
    ribbonDockButtons(),
    dockButton('dock-bold fmt-bold', 'Ж', 'Жирный', () => fmt('bold')),
    dockButton('dock-italic fmt-italic', 'К', 'Курсив', () => fmt('italic')),
    dockButton('dock-marker fmt-marker', 'А', 'Маркер', () => fmt('marker')),
    colorBtn,
    h('span', { class: 'dock-gap' }),
    dockButton('dock-done', 'Готово', 'Готово — убрать клавиатуру', () => {
      colors.hidden = true;
      colorBtn.classList.remove('open');
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    }));
  fmtDock = h('div', { class: 'fmt-dock', role: 'toolbar', 'aria-label': 'Оформление текста', hidden: true }, colors, main);
  fmtDock._colors = colors;
  fmtDock._colorBtn = colorBtn;
  el.editor.append(fmtDock);
}

function scheduleFmtDock() {
  if (fmtDockFrame) return;
  fmtDockFrame = requestAnimationFrame(() => { fmtDockFrame = 0; syncFmtDock(); });
}

function syncFmtDock() {
  const ed = document.activeElement;
  const focused = ed && ed.classList && ed.classList.contains('rich') && el.editor.contains(ed);
  const show = useFmtDock() && (focused || (fmtDockPicking && fmtDockEditor));
  if (!show) {
    if (fmtDock && !fmtDock.hidden) {
      fmtDock.hidden = true;
      fmtDock._colors.hidden = true;
      fmtDock._colorBtn.classList.remove('open');
    }
    if (!fmtDockPicking) fmtDockEditor = null;
    return;
  }
  if (!fmtDock) buildFmtDock();
  if (focused) fmtDockEditor = ed;
  // у заголовков нет «Ж» и «К»
  const colorOnly = fmtDockEditor.dataset.mode === 'color';
  fmtDock.querySelectorAll('.dock-bold, .dock-italic').forEach(b => { b.hidden = colorOnly; });
  syncRibbonDock();
  fmtDock.hidden = false;
  if (focused) syncFmtStates(ed);
}

/*
 * Цвет в отрезки по диапазону, без фокуса в поле (после системной палитры
 * iOS не отдаёт фокус обратно, и execCommand не срабатывает). Ставим в
 * границы диапазона метки, читаем поле, красим символы между ними и
 * перерисовываем поле из отрезков.
 */
function pickColorInto(editor, range, hex) {
  if (!editor.contains(range.startContainer) || !editor.contains(range.endContainer)) return;
  const A = '\uE000', B = '\uE001';
  const end = range.cloneRange(); end.collapse(false);
  end.insertNode(document.createTextNode(B));
  const start = range.cloneRange(); start.collapse(true);
  start.insertNode(document.createTextNode(A));
  const r = readRich(editor);
  const flags = (r.runs.length ? r.runs : [[r.text.length, 0]]).flatMap(([len, f]) => Array(len).fill(f));
  const chars = [...r.text];
  let i = chars.indexOf(A);
  chars.splice(i, 1); flags.splice(i, 1);
  const j = chars.indexOf(B);
  chars.splice(j, 1); flags.splice(j, 1);
  if (i < 0 || j < i) return;
  for (let k = i; k < j; k++) if (chars[k] !== '\n') flags[k] = withCustomColor(flags[k], hex);
  lastUndoKey = null;
  editor.innerHTML = richToHtml(chars.join(''), flagsToRuns(flags));
  editor.dispatchEvent(new Event('input'));
}

/* Залитая часть дорожки ползунка: от нуля (если он внутри диапазона), иначе слева. */
function paintRange(input) {
  const min = Number(input.min), max = Number(input.max);
  const at = v => (max > min ? (v - min) / (max - min) * 100 : 0);
  const v = at(Number(input.value)), zero = min < 0 && max > 0 ? at(0) : 0;
  input.style.setProperty('--a', Math.min(v, zero) + '%');
  input.style.setProperty('--b', Math.max(v, zero) + '%');
}

function rangeRow(label, { min, max, step = 1, value, unit = '', onInput, onChange, key }) {
  const out = h('output', { text: value + unit });
  const input = h('input', { type: 'range', min, max, step, value, 'data-key': key || null, 'aria-label': label });
  paintRange(input);
  input.addEventListener('input', () => { paintRange(input); out.textContent = input.value + unit; onInput(Number(input.value)); });
  if (onChange) input.addEventListener('change', () => onChange(Number(input.value)));
  return h('div', { class: 'range-row' }, h('label', { text: label }), input, out);
}

function switchRow(label, checked, onChange) {
  const input = h('input', { type: 'checkbox', checked, 'aria-label': label });
  input.addEventListener('change', () => onChange(input.checked));
  return h('div', { class: 'switch-row' }, h('span', { class: 'lbl', text: label }),
    h('span', { class: 'switch' }, input, h('span')));
}

const LOGO_SPOT_NAMES = {
  tl: 'Слева сверху', tc: 'По центру сверху', tr: 'Справа сверху',
  ml: 'Слева посередине', mr: 'Справа посередине',
  bl: 'Слева снизу', bc: 'По центру снизу', br: 'Справа снизу',
};

/* Схема слайда с 8 точками: углы и середины сторон (у рилс — повыше). */
function logoPicker(L, value, onPick) {
  const grid = h('div', { class: 'logo-pick' + (L.H > L.W * 1.5 ? ' tall' : ''), role: 'radiogroup', 'aria-label': 'Где логотип' });
  for (const spot of ['tl', 'tc', 'tr', 'ml', null, 'mr', 'bl', 'bc', 'br']) {
    if (!spot) { grid.append(h('span', { 'aria-hidden': 'true' })); continue; }
    const on = spot === value;
    const b = h('button', { type: 'button', role: 'radio', class: on ? 'on' : '', 'aria-checked': String(on),
      'aria-label': LOGO_SPOT_NAMES[spot], title: LOGO_SPOT_NAMES[spot] }, h('span'));
    b.addEventListener('click', () => onPick(spot));
    grid.append(b);
  }
  return grid;
}

function segControl(options, value, onPick, groupLabel) {
  const icons = options.some(o => o[2]);
  const seg = h('div', { class: 'seg' + (icons ? ' icons' : ''), role: 'radiogroup', 'aria-label': groupLabel || null });
  for (const [val, label, icon] of options) {
    // с иконкой подпись уходит в title / aria-label
    const b = h('button', { type: 'button', class: val === value ? 'on' : '', role: 'radio',
      text: icon ? null : label, icon: icon || null, title: icon ? label : null, 'aria-label': icon ? label : null,
      'aria-checked': String(val === value) });
    b.addEventListener('click', () => {
      seg.querySelectorAll('button').forEach(x => { x.classList.remove('on'); x.setAttribute('aria-checked', 'false'); });
      b.classList.add('on');
      b.setAttribute('aria-checked', 'true');
      onPick(val);
    });
    seg.append(b);
  }
  return seg;
}

/* Строка «Макет» — открывает выбор макета. */
function layoutRow(L) {
  return h('div', { class: 'card' }, menuRow('layout', 'Макет', { note: L.name, onclick: () => openLayoutSheet('change') }));
}

/* Вкладка «Текст»: поля и оформление, внизу — шрифты и логотип. */
function buildTextTab() {
  const root = buildTextForm();
  root.append(buildFontsSection());
  return root;
}

function buildTextForm() {
  const slide = currentSlide();
  const i = state.current;
  const L = layoutOf(slide);
  const root = h('div', { class: 'slide-form' });

  // тексты
  const fields = h('div', { class: L.id === 'weather' || L.sport ? 'section' : 'card fields' });
  if (L.sport) fields.append(buildSportPicker(slide));
  if (L.id === 'weather') fields.append(...buildWeatherFields(slide));
  else for (const key of L.fields) fields.append(key === 'company' && L.companyLogo ? buildCompanyField(slide, i) : buildField(slide, key, i));
  // доп. блоки «заголовок + текст» (карточка интервью)
  if (L.sections > 1) {
    const n = sectionCount(slide, L);
    for (let k = 2; k <= n; k++) {
      const remove = h('button', { type: 'button', class: 'icon-btn sm', icon: 'x',
        title: 'Убрать блок', 'aria-label': `Убрать блок ${k}` });
      remove.addEventListener('click', () => removeSection(k));
      fields.append(h('div', { class: 'subblock' },
        h('div', { class: 'subblock-head' }, h('span', { text: `Блок ${k}` }), remove),
        ...sectionKeys(k).map(key => buildField(slide, key, i))));
    }
    if (n < L.sections) {
      fields.append(btn('btn btn-outline btn-sm add-section', 'plus', 'Ещё заголовок и текст', () => addSection()));
    }
  }
  if (L.collage) root.append(h('p', { class: 'field-hint', text: 'В коллаже нет текста — фото добавляются во вкладке «Фото».' }));
  else root.append(fields);
  root.prepend(layoutRow(L));
  appendLook(root, slide);
  return root;
}

/*
 * Цвет текста и плашек (у карточек — фона): обычный выбор цвета. «Белый» —
 * как в макете; остальные включают тон (opts.tone = 'brand' + toneColor).
 */
const TONE_SWATCHES = [['#FFFFFF', 'Белый, как в макете'], ['#1A1C20', 'Чёрный'], ['#D6E3FF', 'Голубой'],
  ['#700004', 'Бордовый'], ['#1F5FA8', 'Синий'], ['#2E7D32', 'Зелёный']];

function buildColorRow(slide) {
  const current = brandTone(slide) ? brandColor(slide).toUpperCase() : '#FFFFFF';
  const known = TONE_SWATCHES.some(([hex]) => hex === current);
  const row = h('div', { class: 'swatches', role: 'group', 'aria-label': 'Цвет' }, TONE_SWATCHES.map(([hex, name]) =>
    h('button', { type: 'button', class: 'swatch-btn' + (hex === current ? ' on' : ''), style: `--sw:${hex}`, title: name,
      'aria-label': name, 'aria-pressed': String(hex === current),
      onclick: () => { if (hex === '#FFFFFF') setTone(false); else { setToneColor(hex); commit({ panel: true }); } } })));
  const picker = h('input', { type: 'color', value: current.toLowerCase(), 'aria-label': 'Любой цвет' });
  picker.addEventListener('input', () => setToneColor(picker.value));
  picker.addEventListener('change', () => commit({ panel: true }));
  row.append(h('label', { class: 'swatch-btn any' + (known ? '' : ' on'), title: 'Любой цвет' }, picker));
  return h('div', { class: 'look-row colors-row' }, h('span', { class: 'lbl', text: 'Цвет' }), row);
}

/* Ряды «Оформления» по частям: старая форма ставит их подряд, лента (ribbon.js) — по инструментам. */
function lookParts(slide) {
  const L = layoutOf(slide);
  const parts = { place: [], logo: [], color: [], extras: [], shade: [] };
  let look = parts.place;
  // выравнивание и расположение текста (по умолчанию — как в макете)
  const align = textAlign(slide, L), valign = textVAlign(slide, L);
  if (!L.fixedAlign) look.push(h('div', { class: 'look-row' }, h('span', { class: 'lbl', text: 'Выравнивание' }),
    segControl([['left', 'По левому краю', 'text-align-left'], ['center', 'По центру', 'text-align-center'],
      ['right', 'По правому краю', 'text-align-right'], ['justify', 'По ширине', 'text-align-justify']],
    align, v => setTextLayout('align', v), 'Выравнивание текста')));
  if (!L.brand || L.valignable) look.push(h('div', { class: 'look-row' }, h('span', { class: 'lbl', text: 'Место' }),
    segControl([['top', 'Сверху'], ['middle', 'Центр'], ['bottom', 'Снизу']],
      valign, v => setTextLayout('valign', v), 'Расположение текста')));
  // «на всех» — только если на этом слайде меняли вручную (у разных макетов свои умолчания)
  if ((slide.opts.align || slide.opts.valign) &&
      state.project.slides.some(x => textAlign(x, layoutOf(x)) !== align || textVAlign(x, layoutOf(x)) !== valign)) {
    look.push(btn('btn btn-ghost btn-sm look-all', null, 'Так же на всех слайдах', () => setTextLayoutAll()));
  }
  // логотип: одна из 8 точек на схеме слайда
  look = parts.logo;
  if (!L.noLogo) {
    const spot = logoSpot(slide, L);
    look.push(h('div', { class: 'look-row logo-row' },
      h('span', { class: 'lbl-col' }, h('span', { class: 'lbl', text: 'Логотип' }),
        h('span', { class: 'field-hint', text: LOGO_SPOT_NAMES[spot] })),
      logoPicker(L, spot, v => setLogoSpot(v))));
    if (slide.opts.logo && state.project.slides.some(x => logoSpot(x, layoutOf(x)) !== spot)) {
      look.push(btn('btn btn-ghost btn-sm look-all', null, 'Логотип так же на всех слайдах', () => setLogoSpotAll()));
    }
    // коллаборация: логотип партнёра рядом с нашим (только обложки постов)
  }
  if (!L.brand) {
    if (L.collab) {
      const id = slide.opts.collab;
      const p = id ? partners.get(id) : null;
      const pick = h('button', { type: 'button', class: 'btn btn-outline btn-sm collab-pick' },
        p && p.asset ? partnerChip(p) : iconSpan('plus'), p && p.asset ? p.name : 'Добавить партнёра');
      pick.addEventListener('click', () => openCollabSheet());
      look.push(h('div', { class: 'look-row' },
        h('span', { class: 'lbl-col' }, h('span', { class: 'lbl', text: 'Логотип партнёра' }),
          id && !(p && p.asset) ? h('span', { class: 'field-hint', text: 'Логотипа партнёра нет на этом устройстве' }) : null),
        pick));
    }
    look = parts.color;
    look.push(buildColorRow(slide));
    // предлагаем распространить выбор, только если другие слайды отличаются
    const on = brandTone(slide);
    if (state.project.slides.some(x => brandTone(x) !== on || (on && brandColor(x) !== brandColor(slide)))) {
      look.push(btn('btn btn-ghost btn-sm look-all', null, on ? 'Этот цвет на всех слайдах' : 'Белый на всех слайдах', () => setToneAll(on)));
    }
  }
  look = parts.extras;
  if (L.ny) look.push(switchRow('Новогоднее оформление', nyTheme(slide), v => setNewYear(v)));
  if (L.arrow) look.push(switchRow('Стрелка «листай»', arrowOn(slide, L), v => setOpt('arrow', v)));
  look = parts.shade;
  if (L.shade) {
    const v = Math.round(shadeStrength(slide, L) * 100);
    look.push(rangeRow('Затемнение', { min: 0, max: 100, value: v, unit: '%', key: 'shade',
      onInput: x => setOpt('shade', x / 100, 'shade:' + slide.id) }));
  }
  return parts;
}

/* Нижняя часть вкладки «Текст»: выравнивание, логотип, цвет, затемнение, размер текста. */
function appendLook(root, slide) {
  const i = state.current;
  const L = layoutOf(slide);
  if (L.collage) return;

  const p = lookParts(slide);
  const look = [...p.place, ...p.logo, ...p.color, ...p.extras, ...p.shade];
  if (L.sport) root.append(buildSportLook(slide));
  else if (look.length && !L.noLook) root.append(h('div', { class: 'card look' }, look));

  // кегль и межстрочный — в пунктах (единицах макета)
  const sizeRows = buildSizeRows(slide, i);
  const resetSize = btn('btn btn-ghost btn-sm', null, 'Как в макете', () => {
    pushUndo(); slide.size = {}; commit({ panel: true });
  });
  root.append(section('Размер текста', resetSize, ...sizeRows,
    btn('btn btn-outline btn-sm', 'magic-wand', 'Уместить, если не влезает', () => autoFit())));
}

/* Вкладка «Слайд»: макет, порядок, удаление и настройки проекта. */
function buildSlideTab() {
  const i = state.current;
  const L = layoutOf(currentSlide());
  const n = state.project.slides.length;
  const wide = isWide();
  const root = h('div', { class: 'slide-form' });
  root.append(h('p', { class: 'form-kicker', text: `Слайд ${i + 1} из ${n}` }), layoutRow(L));
  root.append(h('div', { class: 'card' },
    menuRow('plus', 'Новый слайд', { onclick: () => openLayoutSheet('add') }),
    menuRow('copy', 'Дублировать', { onclick: () => duplicateSlide() }),
    menuRow(wide ? 'arrow-up' : 'arrow-left', wide ? 'Передвинуть выше' : 'Передвинуть левее', { onclick: () => moveSlide(i, i - 1) }),
    menuRow(wide ? 'arrow-down' : 'arrow-right', wide ? 'Передвинуть ниже' : 'Передвинуть правее', { onclick: () => moveSlide(i, i + 1) }),
    state.project.slides.some(x => MIX_LAYOUTS.includes(x.layout))
      ? menuRow('shuffle', 'Перемешать макеты карточек', { onclick: () => mixLayouts() }) : null));
  const del = menuRow('trash', 'Удалить слайд', { onclick: () => deleteSlide() });
  del.classList.add('danger');
  root.append(h('div', { class: 'card' }, del), buildSettingsForm());
  return root;
}

/*
 * WE Sport: вид спорта (22 из макета) задаёт фон, слово и подпись. Слово
 * и подпись меняются, только если в них стояло значение другого вида
 * спорта или пусто — набранное вручную не трогаем.
 */
function buildSportPicker(slide) {
  const st = sportStyle(slide);
  // чипы в один ряд с прокруткой вбок: видно цвет и название
  const row = h('div', { class: 'sport-chips', role: 'group', 'aria-label': 'Вид спорта' }, SPORT_PRESETS.map(p => {
    const on = p.id === st.preset.id;
    return h('button', { type: 'button', class: 'sport-chip' + (on ? ' on' : ''), 'aria-pressed': String(on),
      onclick: () => setSport(p.id) },
      h('span', { class: 'sport-dot', style: `background:${p.color}` }), p.label.replace('\n', ' '));
  }));
  requestAnimationFrame(() => { const on = row.querySelector('.on'); if (on) row.scrollLeft = Math.max(0, on.offsetLeft - row.offsetLeft - 8); });
  return h('div', { class: 'field' }, h('span', { class: 'field-label', text: 'Вид спорта' }), row);
}

function setSport(id) {
  const slide = currentSlide();
  const p = SPORT_BY_ID[id];
  if (!slide || !p) return;
  pushUndo();
  const auto = (v, list) => !String(v || '').trim() || list.includes(String(v).trim());
  if (auto(slide.fields.word, SPORT_PRESETS.map(x => x.word))) slide.fields.word = p.word;
  if (auto(slide.fields.tag, SPORT_PRESETS.map(x => x.label))) slide.fields.tag = p.label;
  if (slide.fmt) { delete slide.fmt.word; delete slide.fmt.tag; }
  slide.opts.sport = id;
  delete slide.opts.bg;
  commit({ panel: true });
}

function buildSportLook(slide) {
  const st = sportStyle(slide);
  const color = h('input', { type: 'color', value: st.bg, class: 'sport-color', 'aria-label': 'Цвет фона' });
  color.addEventListener('input', () => setOpt('bg', color.value, 'bg:' + slide.id));
  const reset = slide.opts.bg ? btn('btn btn-ghost btn-sm', null, 'Как у вида спорта', () => {
    pushUndo(); delete slide.opts.bg; commit({ panel: true });
  }) : null;
  const shift = Math.round(Number(slide.opts.wordX) || 0);
  return section('Оформление', null,
    h('div', { class: 'look-row' }, h('span', { class: 'lbl', text: 'Цвет фона' }), h('span', { class: 'sport-color-row' }, reset, color)),
    rangeRow('Слово ↔', { min: -1200, max: 600, step: 10, value: shift, unit: '', key: 'wordX',
      onInput: x => setOpt('wordX', x, 'wordX:' + slide.id) }),
    h('p', { class: 'field-hint', text: 'Спортсмен лучше без фона — кнопка «Убрать фон» у фото.' }));
}

/*
 * Форма погоды (сторис): дата с «Сегодня / Завтра», эмодзи с быстрым
 * выбором, температура «Утром / Днем / Вечером» и курсы — знак валюты +
 * число. Подписи «Утром…» на слайде не меняются. Поля — обычные
 * (slide.fields), так что быстрая правка с превью работает как везде.
 */
function buildWeatherFields(slide) {
  const L = layoutOf(slide);
  const input = (key, cls = '') => {
    const c = h('input', { class: 'input ' + cls, type: 'text', placeholder: placeholderFor(L, key),
      enterkeyhint: 'done', autocomplete: 'off', 'aria-label': FIELD_INFO[key].label });
    c.value = slide.fields[key] || '';
    c.dataset.field = key;
    c.addEventListener('input', () => { setField(key, c.value); syncChips(); });
    c.addEventListener('keydown', e => { if (e.key === 'Enter') c.blur(); });
    return c;
  };
  const chipSets = [];
  const syncChips = () => chipSets.forEach(([key, list]) =>
    list.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.value === (slide.fields[key] || '').trim())));
  // кнопки-варианты: нажали — значение в поле и на слайд
  const chips = (key, control, options, cls = '') => {
    const list = h('div', { class: 'chips ' + cls });
    for (const [label, value] of options) {
      const b = h('button', { type: 'button', class: 'chip-btn', text: label });
      b.dataset.value = value;
      b.addEventListener('click', () => {
        control.value = value; setField(key, value); syncChips();
        if (key === 'day') autoWeather(slide);
      });
      list.append(b);
    }
    list.dataset.key = key;
    chipSets.push([key, list]);
    return list;
  };
  const tomorrow = new Date(Date.now() + 864e5);
  const day = input('day');
  // дату поменяли — через паузу подтягиваем погоду и курсы на неё
  let dayTimer = 0;
  day.addEventListener('input', () => {
    clearTimeout(dayTimer);
    dayTimer = setTimeout(() => autoWeather(slide), WX_TYPE_DELAY);
  });
  const wicon = input('wicon', 'wx-emoji');
  const ficon = input('ficon', 'wx-emoji');
  const out = [
    h('div', { class: 'field' },
      h('span', { class: 'field-label' }, h('span', { text: 'Дата' }),
        h('span', { class: 'muted small', text: FIELD_INFO.day.hint })),
      day,
      chips('day', day, [['Сегодня', ruDayMonth()], ['Завтра', ruDayMonth(tomorrow)]]),
      buildWxStatus(slide)),
    h('div', { class: 'field' },
      h('span', { class: 'field-label' }, h('span', { text: 'Город' }),
        h('span', { class: 'muted small', text: 'для погоды и курсов' })),
      cityChips(slide),
      h('span', { class: 'field-label' }, h('span', { text: 'Источник погоды' }),
        h('span', { class: 'muted small', text: 'Gismeteo — до 10 дней вперёд' })),
      segControl(WX_SOURCES, state.wxSource, v => { state.wxSource = v; savePrefs(); autoWeather(slide); }, 'Источник погоды'),
      wxBetaNote()),
    h('div', { class: 'field' },
      h('span', { class: 'field-label' }, h('span', { text: 'Погода' }),
        h('span', { class: 'muted small', text: FIELD_INFO.tMorn.hint })),
      h('div', { class: 'wx-pick' }, wicon, chips('wicon', wicon, WEATHER_ICONS.map(e => [e, e]), 'wx-emojis')),
      h('div', { class: 'wx-grid' }, WEATHER_ROWS.map(([key, label]) =>
        [h('span', { class: 'wx-lbl', text: label }), input(key)]).flat())),
    h('div', { class: 'field' },
      h('span', { class: 'field-label' }, h('span', { text: 'Курсы валют' })),
      h('div', { class: 'wx-pick' }, ficon, chips('ficon', ficon, MONEY_ICONS.map(e => [e, e]), 'wx-emojis')),
      h('div', { class: 'wx-grid wx-rates' }, WEATHER_RATES.map(([cur, rate]) =>
        [input(cur, 'wx-cur'), input(rate)]).flat())),
  ];
  syncChips();
  // новый слайд погоды (температура ещё не набрана) — заполняем сразу
  if (!WEATHER_ROWS.some(([key]) => (slide.fields[key] || '').trim())) setTimeout(() => autoWeather(slide), 0);
  return out;
}

/*
 * Погода и курсы из сети — по дате из поля «Дата» и городу из «Настроек».
 * Погода: Open-Meteo (без ключа, CORS): температура в WX_HOURS по местному
 * времени, эмодзи — по коду погоды за день (WMO). Курсы: открытый
 * currency-api (jsDelivr, запасной адрес — Cloudflare Pages) — сколько
 * местной валюты за 1 $ / € / ₽…; на прошедшую дату — архив того дня, на
 * сегодня и вперёд — последний известный. Сначала — официальный курс
 * нацбанка страны (fetchBankRates), рыночный — только если его нет.
 * Перезаписываются только пустые поля, значения по умолчанию и то, что
 * подставили в прошлый раз (slide.opts.wx.vals) — набранное руками не
 * трогаем; «Обновить» перезаписывает всё.
 */
const WX_CITIES = [
  { id: 'bishkek', name: 'Бишкек', lat: 42.8746, lon: 74.5698, tz: 'Asia/Bishkek', gm: 'bishkek-5327', base: 'kgs', bank: 'nbkr' },
  { id: 'tbilisi', name: 'Тбилиси', lat: 41.7151, lon: 44.8271, tz: 'Asia/Tbilisi', gm: 'tbilisi-5277', base: 'gel', bank: 'nbg' },
  { id: 'dushanbe', name: 'Душанбе', lat: 38.5598, lon: 68.787, tz: 'Asia/Dushanbe', gm: 'dushanbe-5358', base: 'tjs', bank: 'nbt' },
  { id: 'almaty', name: 'Алматы', lat: 43.2389, lon: 76.8897, tz: 'Asia/Almaty', gm: 'almaty-5205', base: 'kzt', bank: 'nbk' },
  { id: 'astana', name: 'Астана', lat: 51.1694, lon: 71.4491, tz: 'Asia/Almaty', gm: 'astana-5164', base: 'kzt', bank: 'nbk' },
  { id: 'baku', name: 'Баку', lat: 40.4093, lon: 49.8671, tz: 'Asia/Baku', gm: 'baku-5302', base: 'azn', bank: 'cbar' },
  { id: 'tashkent', name: 'Ташкент', lat: 41.2995, lon: 69.2401, tz: 'Asia/Tashkent', gm: 'tashkent-5331', base: 'uzs', bank: 'cbu' },
];
const WX_HOURS = { tMorn: 9, tDay: 14, tEve: 19 };
const WX_SOURCES = [['gismeteo', 'Gismeteo'], ['openmeteo', 'Open-Meteo']];
const GM_DAYS = 9;                  // Gismeteo: страницы дней — сегодня и ещё 9 вперёд
const WX_TYPE_DELAY = 800;          // пауза после ввода даты, мс
const WX_FORECAST_DAYS = 15;        // Open-Meteo: прогноз на 16 дней вперёд
const WX_PAST_DAYS = 90;            // старше — из архива
const CUR_CODES = { '$': 'usd', '€': 'eur', '₽': 'rub', '₸': 'kzt', '¥': 'cny', '£': 'gbp', '₺': 'try', '₩': 'krw', '₴': 'uah', 'сом': 'kgs' };
const RU_MONTHS = ['январ', 'феврал', 'март', 'апрел', 'ма[йя]', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];

/* Город — общий для всех сторис (запоминается в настройках браузера);
   сменили — сразу подтягиваем погоду и курсы для этого слайда. */
function cityChips(slide) {
  const list = h('div', { class: 'chips wx-cities' });
  for (const c of WX_CITIES) {
    const b = h('button', { type: 'button', class: 'chip-btn' + (c.id === wxCity().id ? ' on' : ''), text: c.name });
    b.addEventListener('click', () => {
      state.wxCity = c.id;
      savePrefs();
      list.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      autoWeather(slide);
    });
    list.append(b);
  }
  return list;
}

function wxCity() {
  return WX_CITIES.find(c => c.id === state.wxCity) || WX_CITIES[0];
}

/* «5 декабря», «5 дек», «05.12», «5.12.2026» → Date (год — ближайший к сегодня). */
function parseRuDate(text) {
  const t = String(text || '').toLowerCase().replace(/ё/g, 'е');
  let day, month, year = null;
  let m = t.match(/(\d{1,2})\s*([а-я]+)/);
  if (m) {
    month = RU_MONTHS.findIndex(r => new RegExp('^' + r).test(m[2]) || (r.length > 3 && m[2].length >= 3 && r.startsWith(m[2])));
    day = +m[1];
  } else if ((m = t.match(/(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?/))) {
    day = +m[1]; month = +m[2] - 1;
    if (m[3]) year = m[3].length === 2 ? 2000 + +m[3] : +m[3];
  }
  if (!(month >= 0 && month < 12) || !(day >= 1 && day <= 31)) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let d;
  if (year) d = new Date(year, month, day);
  else {
    // из трёх лет — ближайший к сегодня
    d = [-1, 0, 1].map(k => new Date(today.getFullYear() + k, month, day))
      .sort((a, b) => Math.abs(a - today) - Math.abs(b - today))[0];
  }
  return d.getDate() === day ? d : null;   // «31 ноября» и т. п.
}
function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function daysFromToday(d) {
  const now = new Date();
  return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
}

/* Код погоды WMO → эмодзи из WEATHER_ICONS. */
function wmoEmoji(code) {
  if (code === 0) return '☀️';
  if (code === 1) return '🌤️';
  if (code === 2) return '⛅';
  if (code === 3) return '☁️';
  if (code === 45 || code === 48) return '🌫️';
  if (code >= 51 && code <= 57) return '🌦️';
  if (code >= 61 && code <= 67) return '🌧️';
  if (code === 75 || code === 86) return '❄️';
  if ((code >= 71 && code <= 77) || code === 85) return '🌨️';
  if (code >= 80 && code <= 82) return '🌦️';
  if (code >= 95) return '⛈️';
  return null;
}

const wxCache = new Map();   // url → Promise<json>
function wxFetchJson(url) {
  if (!wxCache.has(url)) {
    const p = fetch(url, { cache: 'no-cache' }).then(r => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
    p.catch(() => wxCache.delete(url));
    wxCache.set(url, p);
  }
  return wxCache.get(url);
}

async function fetchOpenMeteo(city, date) {
  const off = daysFromToday(date);
  if (off > WX_FORECAST_DAYS) throw new Error(`прогноз — только на ${WX_FORECAST_DAYS + 1} дней вперёд`);
  const iso = isoDate(date);
  const host = off < -WX_PAST_DAYS ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast';
  const j = await wxFetchJson(`${host}?latitude=${city.lat}&longitude=${city.lon}&hourly=temperature_2m&daily=weather_code&timezone=auto&start_date=${iso}&end_date=${iso}`);
  const out = {};
  const icon = wmoEmoji(j.daily && j.daily.weather_code && j.daily.weather_code[0]);
  if (icon) out.wicon = icon;
  const times = (j.hourly && j.hourly.time) || [];
  for (const [key, hour] of Object.entries(WX_HOURS)) {
    const i = times.indexOf(`${iso}T${String(hour).padStart(2, '0')}:00`);
    const v = i >= 0 ? j.hourly.temperature_2m[i] : null;
    if (typeof v === 'number') out[key] = formatTemp(String(Math.round(v) || 0));
  }
  if (!out.tDay) throw new Error('нет данных на эту дату');
  return out;
}

/*
 * Gismeteo: у сайта нет открытого API, но страницы прогноза отдаются с
 * CORS «*» — читаем страницу дня напрямую: 8 отметок через 3 часа (время
 * в UTC, переводим в пояс города), температура между ближайшими отметками
 * считается линейно. Значок дня — по описанию погоды в 14:00. Только
 * сегодня и ещё GM_DAYS дней вперёд — дальше и в прошлом Gismeteo не
 * показывает (тогда падаем на Open-Meteo, см. fetchWeather).
 */
function gmSlug(off) { return off === 0 ? '' : off === 1 ? 'tomorrow/' : `${off + 1}-day/`; }

function gmEmoji(text) {
  const t = String(text || '').toLowerCase();
  if (/гроз/.test(t)) return '⛈️';
  if (/снег|метел|град/.test(t)) return /дожд/.test(t) ? '🌨️' : '❄️';
  if (/небольшой дождь|морос/.test(t)) return '🌦️';
  if (/дожд|ливень/.test(t)) return '🌧️';
  if (/туман|дымк/.test(t)) return '🌫️';
  if (/безоблач|ясно/.test(t)) return '☀️';
  if (/малооблач/.test(t)) return '🌤️';
  if (/пасмурн/.test(t)) return '☁️';
  if (/облачно/.test(t)) return '⛅';
  return null;
}

/* Местные часы (дробные) для метки времени в поясе tz → { day: 'YYYY-MM-DD', h }. */
function localParts(ts, tz) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const o = {};
  for (const p of f.formatToParts(new Date(ts * 1000))) o[p.type] = p.value;
  return { day: `${o.year}-${o.month}-${o.day}`, h: +o.hour + +o.minute / 60 };
}

async function fetchGismeteo(city, date) {
  const off = daysFromToday(date);
  if (off < 0 || off > GM_DAYS) throw new Error(`Gismeteo показывает только сегодня и ${GM_DAYS} дней вперёд`);
  const url = `https://www.gismeteo.ru/weather-${city.gm}/${gmSlug(off)}`;
  if (!wxCache.has(url)) {
    const p = fetch(url, { cache: 'no-cache' }).then(r => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    });
    p.catch(() => wxCache.delete(url));
    wxCache.set(url, p);
  }
  const doc = new DOMParser().parseFromString(await wxCache.get(url), 'text/html');
  const stamps = [...doc.querySelectorAll('.widget-row-datetime-time [timestamp]')].slice(0, 8).map(e => +e.getAttribute('timestamp'));
  const temps = [...doc.querySelectorAll('.widget-row-chart-temperature-air temperature-value')].map(e => parseFloat(e.getAttribute('value')));
  const tips = [...doc.querySelectorAll('.widget-row-icon .row-item')].map(e => e.getAttribute('data-tooltip'));
  const iso = isoDate(date);
  const pts = stamps.map((ts, i) => ({ ...localParts(ts, city.tz), t: temps[i], tip: tips[i] }))
    .filter(x => x.day === iso && Number.isFinite(x.t));
  if (pts.length < 3) throw new Error('Gismeteo: нет данных на эту дату');
  const at = hour => {
    let lo = null, hi = null;
    for (const x of pts) {
      if (x.h <= hour) lo = x;
      if (x.h >= hour && !hi) hi = x;
    }
    if (lo && hi && lo !== hi) return lo.t + (hi.t - lo.t) * (hour - lo.h) / (hi.h - lo.h);
    const x = lo || hi;
    return Math.abs(x.h - hour) <= 3 ? x.t : null;
  };
  const out = {};
  for (const [key, hour] of Object.entries(WX_HOURS)) {
    const v = at(hour);
    if (v != null) out[key] = formatTemp(String(Math.round(v) || 0));
  }
  if (!out.tDay) throw new Error('Gismeteo: нет данных на эту дату');
  const noon = pts.reduce((a, b) => (Math.abs(b.h - 14) < Math.abs(a.h - 14) ? b : a));
  const icon = gmEmoji(noon.tip);
  if (icon) out.wicon = icon;
  return out;
}

/* Выбранный источник; Gismeteo не ответил / нет даты → Open-Meteo. */
async function fetchWeather(city, date) {
  if (state.wxSource === 'gismeteo') {
    try {
      return { vals: await fetchGismeteo(city, date), source: 'Gismeteo' };
    } catch (e) {
      const vals = await fetchOpenMeteo(city, date);
      return { vals, source: 'Open-Meteo', note: wxErr(e) };
    }
  }
  return { vals: await fetchOpenMeteo(city, date), source: 'Open-Meteo' };
}

/*
 * Официальные курсы нацбанков (WX_BANKS, банк — у города в WX_CITIES).
 * НБКР, НБТ, НБК, ЦБ Азербайджана браузеру данные не отдают (нет CORS) — их раз в несколько
 * часов дописывает в rates/<банк>.json GitHub Actions (tools/rates.py),
 * курс на дату = последний установленный не позже неё (выходные —
 * пятничный). ЦБ Узбекистана и НБГ читаем напрямую, на любую дату.
 * Нет курса банка (дата раньше файла, сбой) → рыночный (currency-api).
 */
const WX_BANKS = {
  nbkr: { name: 'НБКР', file: 'rates/nbkr.json' },
  nbt: { name: 'НБТ', file: 'rates/nbt.json' },
  nbk: { name: 'НБК', file: 'rates/nbk.json' },
  cbar: { name: 'ЦБ Азербайджана', file: 'rates/cbar.json' },
  cbu: { name: 'ЦБ Узбекистана', direct: fetchCbu },
  nbg: { name: 'НБГ', direct: fetchNbg },
};
const bankFiles = new Map();   // файл → Promise<json|null>
function loadBankFile(file) {
  if (!bankFiles.has(file)) {
    const p = fetch(file, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
    p.then(j => { if (!j) bankFiles.delete(file); });             // не вышло — попробуем в следующий раз
    setTimeout(() => bankFiles.delete(file), 30 * 60e3);           // курс мог обновиться
    bankFiles.set(file, p);
  }
  return bankFiles.get(file);
}
async function fetchBankFile(bank, date) {
  const j = await loadBankFile(bank.file);
  const days = j && j.rates ? Object.keys(j.rates).sort() : [];
  const iso = isoDate(date);
  const day = days.filter(d => d <= iso).pop();
  if (!day) return null;
  const table = j.rates[day];
  return { date: day, rate: code => table[code.toUpperCase()] || null };
}
/* ЦБ Узбекистана: [{Ccy, Nominal, Rate, Date: «05.12.2026»}] */
async function fetchCbu(iso) {
  const j = await wxFetchJson(`https://cbu.uz/ru/arkhiv-kursov-valyut/json/all/${iso}/`);
  if (!Array.isArray(j) || !j.length) return null;
  const table = {};
  for (const c of j) table[c.Ccy.toUpperCase()] = parseFloat(c.Rate) / (parseFloat(c.Nominal) || 1);
  return { date: j[0].Date.split('.').reverse().join('-'), table };
}
/* НБГ: [{date, currencies: [{code, quantity, rate}]}] */
async function fetchNbg(iso) {
  const j = await wxFetchJson(`https://nbg.gov.ge/gw/api/ct/monetarypolicy/currencies/en/json/?date=${iso}`);
  const list = j && j[0] && j[0].currencies;
  if (!list || !list.length) return null;
  const table = {};
  for (const c of list) table[c.code.toUpperCase()] = c.rate / (c.quantity || 1);
  return { date: String(j[0].date).slice(0, 10), table };
}
async function fetchBankDirect(bank, date) {
  // на будущую дату курса ещё нет — берём сегодняшний
  const tries = [isoDate(date)];
  if (daysFromToday(date) > 0) tries.push(isoDate(new Date()));
  for (const iso of tries) {
    const got = await bank.direct(iso).catch(() => null);
    if (got && got.table.USD > 0) return { date: got.date, rate: code => got.table[code.toUpperCase()] || null };
  }
  return null;
}
async function fetchBankRates(city, date) {
  const bank = WX_BANKS[city.bank];
  if (!bank) return null;
  const got = bank.direct ? await fetchBankDirect(bank, date) : await fetchBankFile(bank, date);
  return got && Object.assign(got, { source: bank.name, official: true });
}

/* Курсы: { rate(code), date, source, official } — местной валюты за единицу. */
async function fetchRates(city, date) {
  const nb = await fetchBankRates(city, date);
  if (nb) return nb;
  const base = city.base;
  const tag = daysFromToday(date) >= 0 ? 'latest' : isoDate(date);
  const path = `/v1/currencies/${base}.json`;
  let j;
  try {
    j = await wxFetchJson(`https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${tag}${path}`);
  } catch {
    j = await wxFetchJson(`https://${tag}.currency-api.pages.dev${path}`);
  }
  const table = j && j[base];
  if (!table) throw new Error('нет курсов');
  return { date: j.date, source: 'рыночные', official: false, rate: code => (table[code] > 0 ? 1 / table[code] : null) };
}
/* 87,45 · 1,055 · 12 084,47 — запятая, тысячи через пробел. */
function formatRate(v) {
  const [int, frac] = v.toFixed(v >= 10 ? 2 : v >= 0.1 ? 3 : 4).split('.');
  return int.replace(/\B(?=(\d{3})+$)/g, ' ') + ',' + frac;
}
function curCode(sym) {
  const t = String(sym || '').trim().toLowerCase();
  return CUR_CODES[t] || (/^[a-z]{3}$/.test(t) ? t : null);
}

const wxStatus = new Map();   // slide.id → { busy, text, error }
const wxToken = new Map();    // slide.id → последний запрос (старые ответы отбрасываем)

/* Предупреждение о бете — закрывается крестиком и больше не показывается. */
const STORE_WX_BETA = 'g24.wxBetaClosed.v1';
function wxBetaNote() {
  if (readJson(STORE_WX_BETA, false)) return null;
  const note = h('div', { class: 'wx-beta' },
    'Нарооод! За автоматические данные не ручаюсь — всё на этапе бета-тестирования. Данные с сайтов Gismeteo / Open-Meteo и нацбанков. Проект держится на одном человеке и может перестать обновляться. С ошибками пишите ',
    h('a', { href: 'https://t.me/hhrrzz1', target: '_blank', rel: 'noopener', text: '@hhrrzz1' }), '.',
    iconBtn('x', 'Закрыть предупреждение', () => { writeJson(STORE_WX_BETA, true); note.remove(); }, 'sm'));
  return note;
}

function buildWxStatus(slide) {
  const box = h('div', { class: 'wx-status' });
  box.dataset.slide = slide.id;
  fillWxStatus(box, slide);
  return box;
}
function fillWxStatus(box, slide) {
  const st = wxStatus.get(slide.id) || {};
  // статус одной строкой; не влез — при наведении (касании) бежит
  const text = h('span', { class: 'wx-status-text muted small' + (st.error ? ' warn' : ''),
    text: st.busy ? `Загружаю погоду и курсы · ${wxCity().name}…` : st.text || 'Погода и курсы подтянутся по дате и городу' });
  const line = h('span', { class: 'wx-marquee', title: text.textContent }, text);
  box.replaceChildren(line,
    btn('btn btn-ghost btn-sm', 'arrow-clockwise', 'Обновить', () => autoWeather(slide, { force: true })));
  box.classList.toggle('busy', Boolean(st.busy));
  requestAnimationFrame(() => {
    const over = text.offsetWidth - line.clientWidth;
    line.classList.toggle('long', over > 0);
    line.style.setProperty('--mq', `-${Math.max(0, over)}px`);
  });
}
function setWxStatus(slide, st) {
  wxStatus.set(slide.id, st);
  document.querySelectorAll('.wx-status').forEach(box => {
    if (box.dataset.slide === slide.id) fillWxStatus(box, slide);
  });
}

async function autoWeather(slide, { force = false } = {}) {
  const date = parseRuDate(slide.fields.day);
  if (!date) {
    setWxStatus(slide, { error: true, text: 'Не понял дату — напишите, например, «5 декабря»' });
    return;
  }
  const city = wxCity();
  const key = isoDate(date) + '|' + city.id + '|' + state.wxSource;
  const prev = slide.opts.wx || {};
  if (!force && prev.key === key) return;
  const token = {};
  wxToken.set(slide.id, token);
  setWxStatus(slide, { busy: true });

  const codes = WEATHER_RATES.map(([cur]) => curCode(slide.fields[cur]));
  const [w, r] = await Promise.allSettled([fetchWeather(city, date), codes.some(Boolean) ? fetchRates(city, date) : Promise.reject(new Error('нет знаков валют'))]);
  if (wxToken.get(slide.id) !== token) return;
  wxToken.delete(slide.id);
  const vals = {};
  if (w.status === 'fulfilled') Object.assign(vals, w.value.vals);
  if (r.status === 'fulfilled') {
    WEATHER_RATES.forEach(([, rate], i) => {
      const v = codes[i] && r.value.rate(codes[i]);
      if (v) vals[rate] = formatRate(v);
    });
  }
  // слайд могли удалить или закрыть проект, пока ждали ответ
  const alive = state.project && state.project.slides.includes(slide);
  if (alive && Object.keys(vals).length) {
    const defs = layoutOf(slide).defaults ? layoutOf(slide).defaults() : {};
    const old = prev.vals || {};
    const keep = Object.assign({}, old);
    let changed = false;
    for (const [k, v] of Object.entries(vals)) {
      const cur = (slide.fields[k] || '').trim();
      const free = force || !cur || cur === old[k] || cur === defs[k];
      if (!free) continue;
      if (!changed) { pushUndo('wx:' + slide.id); changed = true; }
      slide.fields[k] = v;
      setFmt(slide, k, null);
      keep[k] = v;
    }
    slide.opts.wx = { key, vals: keep };
    if (changed) syncWxInputs(slide);
    scheduleRender();
    scheduleSave();
  } else if (alive) {
    slide.opts.wx = { key, vals: prev.vals || {} };
  }

  const parts = [];
  const errs = [];
  if (w.status === 'rejected') track('load_error', { what: 'погода', msg: wxErr(w.reason) + ' · ' + city.name });
  if (r.status === 'rejected' && codes.some(Boolean)) track('load_error', { what: 'курсы валют', msg: wxErr(r.reason) + ' · ' + city.name });
  if (w.status === 'fulfilled') parts.push(`погода ${city.name} · ${w.value.source}` + (w.value.note ? ` (Gismeteo недоступен: ${w.value.note})` : ''));
  else errs.push('погода: ' + wxErr(w.reason));
  if (r.status === 'fulfilled') {
    const rd = r.value.date ? parseRuDate(r.value.date.split('-').reverse().join('.')) : null;
    parts.push('курсы ' + (r.value.official ? r.value.source : '(рыночные)') + (rd && isoDate(rd) !== isoDate(date) ? ' на ' + ruDayMonth(rd) : ''));
  } else errs.push('курсы: ' + wxErr(r.reason));
  setWxStatus(slide, {
    error: errs.length > 0,
    text: (parts.length ? '✓ ' + parts.join(', ') : '') + (parts.length && errs.length ? ' · ' : '') + errs.join(' · '),
  });
}
function wxErr(e) {
  const m = e && e.message || '';
  return /HTTP|fetch|network|load/i.test(m) || e instanceof TypeError ? 'нет связи' : m || 'ошибка';
}

/* Подставили значения — обновляем поля формы (кроме того, где сейчас курсор). */
function syncWxInputs(slide) {
  if (currentSlide() !== slide) return;
  el.panel.querySelectorAll('[data-field]').forEach(c => {
    const k = c.dataset.field;
    if (c !== document.activeElement && 'value' in c && k in slide.fields) c.value = slide.fields[k] || '';
  });
  el.panel.querySelectorAll('.chips[data-key]').forEach(list => {
    const v = (slide.fields[list.dataset.key] || '').trim();
    list.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.value === v));
  });
}

/*
 * «Размер текста»: кегль и межстрочный интервал заголовка и текста — в
 * пунктах макета (как в Figma). Хранятся множителями к макету
 * (slide.size.title / body, titleLead / bodyLead), пункты считаем по
 * главному полю группы: title / body или L.sizeKeys, иначе первое поле
 * группы. Кегль и интервал берём из отрисовки (res.texts).
 */
const LEAD_MIN = 0.5, LEAD_MAX = 2;

function groupMetrics(slide, index) {
  const L = layoutOf(slide);
  const c = document.createElement('canvas');
  c.width = c.height = 4;
  const env = { assets, photo: null, transform: {}, ghost: true, noText: true, k: 1, cardNo: index >= 0 ? cardNo(index) : 1 };
  const texts = renderSlide(c.getContext('2d'), slide, env).texts || [];
  const out = {};
  for (const group of ['title', 'body']) {
    const keys = slideFields(slide, L).filter(k => FIELD_INFO[baseKey(k)].group === group);
    if (!keys.length) continue;
    const main = (L.sizeKeys && L.sizeKeys[group]) || (keys.includes(group) ? group : null);
    const t = texts.find(x => x.key === main) || keys.map(k => texts.find(x => x.key === k)).find(Boolean);
    if (!t) continue;
    const sc = sizeScale(slide, group), lm = leadScale(slide, group);
    out[group] = { size: t.size / sc, lead: t.lead / (sc * lm) };
  }
  return out;
}

function buildSizeRows(slide, index) {
  const m = groupMetrics(slide, index);
  const rows = [];
  for (const [group, title] of [['title', 'Заголовок'], ['body', 'Текст']]) {
    const g = m[group];
    if (!g) continue;
    const sc = () => sizeScale(slide, group);
    const leadPt = () => g.lead * sc() * leadScale(slide, group);
    const leadRow = rangeRow('Интервал', { min: Math.round(g.lead * sc() * LEAD_MIN), max: Math.round(g.lead * sc() * LEAD_MAX),
      value: Math.round(leadPt()), unit: ' пт', key: 'lead-' + group,
      onInput: x => setSize(group + 'Lead', x / (g.lead * sc())) });
    // кегль меняется — интервал в пунктах растёт вместе с ним (множитель тот же)
    const syncLead = () => {
      const input = leadRow.querySelector('input');
      input.min = Math.round(g.lead * sc() * LEAD_MIN);
      input.max = Math.round(g.lead * sc() * LEAD_MAX);
      input.value = Math.round(leadPt());
      paintRange(input);
      leadRow.querySelector('output').textContent = input.value + ' пт';
    };
    const sizeRow = rangeRow('Кегль', { min: Math.round(g.size * 0.5), max: Math.round(g.size * 1.4),
      value: Math.round(g.size * sc()), unit: ' пт', key: 'size-' + group,
      onInput: x => { setSize(group, x / g.size); syncLead(); } });
    rows.push(h('div', { class: 'size-sub', text: title }), sizeRow, leadRow);
  }
  return rows;
}

/* Коллаж: ячейки-кнопки (заполненные отмечены), выбранная — та, с которой работают вкладки и жесты. */
function buildCellSection(slide) {
  const L = layoutOf(slide);
  const list = cellList(slide);
  const act = cellIndex(slide);
  const total = collageCells(slide, L).length;
  // какую ячейку меняем — крупные плитки с подписью, чтобы не путать с числом фото
  const row = h('div', { class: 'cell-tiles' }, collageCells(slide, L).map((_, i) => {
    const b = h('button', { type: 'button', class: 'cell-tile' + (i === act ? ' active' : '') + (list[i] ? ' filled' : ''),
      'aria-label': `Ячейка ${i + 1}${list[i] ? '' : ' (пусто)'}`, 'aria-pressed': String(i === act) },
      iconSpan(list[i] ? 'image' : 'plus'), h('span', { text: `Ячейка ${i + 1}` }));
    b.addEventListener('click', () => { selectCell(slide, i); commit({ panel: true }); });
    return b;
  }));
  const step = (d, label) => h('button', { type: 'button', text: d < 0 ? '−' : '+', 'aria-label': label,
    disabled: total + d < 1 || total + d > COLLAGE_MAX, onclick: () => setCellCount(slide, total + d) });
  const countRow = h('div', { class: 'look-row' }, h('span', { class: 'lbl', text: 'Фото в кадре' }),
    h('div', { class: 'stepper' }, step(-1, 'Меньше фото'), h('output', { text: String(total) }), step(1, 'Больше фото')));
  const filled = list.slice(0, total).filter(Boolean).length;
  return section(`Коллаж · заполнена ${filled} ${pluralRu(filled, 'ячейка', 'ячейки', 'ячеек')} из ${total}`, null, countRow,
    h('div', { class: 'cell-title', text: 'Какую ячейку меняем' }), row,
    h('p', { class: 'field-hint', text: 'Нажмите на ячейку на превью или здесь. Несколько фото сразу — кнопкой «Загрузить медиа»: они займут пустые ячейки. Размер кадра: ' + L.W + '×' + L.H + ' px.' }));
}

/* Число ячеек 1…10: фото остаются в своих номерах (лишние прячутся, но не теряются). */
function setCellCount(slide, n) {
  pushUndo();
  syncCells(slide);
  slide.opts.count = n;
  slide.cell = Math.min(cellIndex(slide), n - 1);
  slide.photo = (slide.cells || [])[slide.cell] || null;
  commit({ panel: true });
  invalidateThumbs();
}

/* Где стоит рамка под фото (стопка, полароид) и какого она размера:
   slide.opts.frame = {x, y, s}; всё по нулям — настройку убираем. */
function setFrame(key, value) {
  const slide = currentSlide();
  pushUndo('frame-pos:' + slide.id);
  const f = Object.assign({ x: 0, y: 0, s: 1 }, slide.opts.frame, { [key]: value });
  if (!f.x && !f.y && f.s === 1) delete slide.opts.frame;
  else slide.opts.frame = f;
  scheduleRender();
  scheduleSave();
}

function buildFrameSection(slide, L) {
  const f = frameOf(slide) || { x: 0, y: 0, s: 1 };
  const rows = [
    rangeRow('Вбок', { min: -FRAME_SHIFT_MAX, max: FRAME_SHIFT_MAX, step: 5, value: Math.round(f.x), key: 'frame-x',
      onInput: v => setFrame('x', v), onChange: () => renderPanel() }),
    rangeRow('Вверх-вниз', { min: -FRAME_SHIFT_MAX, max: FRAME_SHIFT_MAX, step: 5, value: Math.round(f.y), key: 'frame-y',
      onInput: v => setFrame('y', v), onChange: () => renderPanel() }),
    rangeRow('Размер', { min: FRAME_SCALE_MIN * 100, max: FRAME_SCALE_MAX * 100, value: Math.round(f.s * 100), unit: '%', key: 'frame-s',
      onInput: v => setFrame('s', v / 100), onChange: () => renderPanel() }),
    h('p', { class: 'field-hint', text: 'Текст под рамкой едет вместе с ней.' }),
  ];
  const reset = slide.opts.frame ? btn('btn btn-ghost btn-sm', null, 'Как в макете', () => {
    pushUndo(); delete slide.opts.frame; commit({ panel: true });
  }) : null;
  return section(L.frame, reset, ...rows);
}

/* Начало и конец фрагмента: два ползунка с шагом 0,1 с. Пока тянешь —
   превью показывает кадр на границе, которую двигаешь. */
function buildTrimRows(slide, m) {
  const d = m.duration || 0;
  const clip = clipOf(slide, m);
  const limit = videoLimit(slide);
  const lengthNote = h('p', { class: 'field-hint' });
  const syncNote = () => {
    const c = clipOf(slide, m);
    lengthNote.textContent = `Фрагмент ${formatTime(c.length)} из ${formatTime(d)}` +
      (c.length > limit + 0.05 ? ` — для Instagram длиннее ${limit} с не получится` : '');
    lengthNote.classList.toggle('warn-text', c.length > limit + 0.05);
  };
  const row = (label, key, value) => {
    const out = h('output', { text: formatTime(value) });
    const input = h('input', { type: 'range', min: 0, max: d.toFixed(2), step: 0.1, value: value.toFixed(2), 'aria-label': label });
    input.addEventListener('input', () => {
      pushUndo('trim:' + slide.id);
      stopPlayback();
      let t = Number(input.value);
      if (key === 'start') {
        t = Math.min(t, d - MIN_CLIP);
        slide.photo.start = t;
        if (clipOf(slide, m).end - t < MIN_CLIP) slide.photo.end = Math.min(d, t + MIN_CLIP);
      } else {
        t = Math.max(t, MIN_CLIP);
        slide.photo.end = t;
        if (t - (slide.photo.start || 0) < MIN_CLIP) slide.photo.start = Math.max(0, t - MIN_CLIP);
      }
      out.textContent = formatTime(t);
      seekVideo(m.prev, key === 'start' ? clipOf(slide, m).start : Math.max(0, clipOf(slide, m).end - 0.05));
      syncNote();
      scheduleSave();
    });
    input.addEventListener('change', () => { showClipStart(slide); renderPanel(); });
    paintRange(input);
    input.addEventListener('input', () => paintRange(input));
    return h('div', { class: 'range-row' }, h('label', { text: label }), input, out);
  };
  syncNote();
  const play = h('button', { type: 'button', class: 'btn btn-outline btn-sm', 'data-play-toggle': '1', onclick: () => togglePlayback() });
  play.append(iconSpan(playback ? 'pause' : 'play'), document.createTextNode(playback ? 'Пауза' : 'Смотреть'));
  return [
    h('div', { style: 'height:14px' }),
    row('Начало', 'start', clip.start),
    row('Конец', 'end', clip.end),
    h('div', { class: 'trim-foot' }, play, lengthNote),
  ];
}

function syncFrameInputs() {
  const slide = currentSlide();
  const zoom = el.panelBody.querySelector('input[data-key="zoom"]');
  if (zoom && slide && slide.photo) {
    zoom.value = Math.round((slide.photo.zoom || 1) * 100);
    paintRange(zoom);
    const out = zoom.parentElement.querySelector('output');
    if (out) out.textContent = zoom.value + '%';
    const dial = el.panelBody.querySelector('.dial[data-dial="zoom"] .dial-val');
    if (dial) dial.textContent = zoom.value + '%';
  }
}

/* -------------------------------------------- вкладка «Фото»: коррекция */

const ADJ_ROWS = [['bright', 'Яркость'], ['contrast', 'Контраст'], ['sat', 'Насыщенность'], ['warm', 'Тепло']];
const ADJ_PRESETS = [
  ['Ч/б', { sat: -100, contrast: 15 }],
  ['Тёплое', { warm: 45, sat: 10 }],
  ['Холодное', { warm: -45 }],
  ['Сочное', { contrast: 20, sat: 30 }],
  ['Светлее', { bright: 30, contrast: -10 }],
  ['Мягкое', { bright: 10, contrast: -30, sat: -20 }],
];

function setAdj(slide, next, undoKey) {
  pushUndo(undoKey || null);
  const a = normalizeAdj(next);
  if (a) slide.photo.adj = a;
  else delete slide.photo.adj;
  scheduleRender();
  scheduleSave();
}

function isPhotoSlide(slide) {
  const m = layoutOf(slide).photo && slideMedia(slide);
  return Boolean(m && !isVideoMedia(m));
}

/*
 * Поворот и отражение: photo.rot (0/90/180/270), photo.tilt (наклон ±45°),
 * photo.flipH / photo.flipV. Рисует render.js (drawCoverTurned) — прямо при
 * отрисовке, поэтому работает и для видео. Отражение — в осях экрана; при
 * нечётном числе отражений поворот фото выглядит зеркально, поэтому
 * «повернуть вправо» и ползунок наклона учитывают знак (turnSign).
 */
const TILT_MAX = 45;

function normalizeTurn(ph) {
  const out = {};
  const rot = ((Math.round((Number(ph.rot) || 0) / 90) * 90) % 360 + 360) % 360;
  const tilt = Math.round(clamp(Number(ph.tilt) || 0, -TILT_MAX, TILT_MAX) * 10) / 10;
  if (rot) out.rot = rot;
  if (tilt) out.tilt = tilt;
  if (ph.flipH) out.flipH = true;
  if (ph.flipV) out.flipV = true;
  return out;
}
function turnSign(ph) { return (ph.flipH ? -1 : 1) * (ph.flipV ? -1 : 1); }
function hasTurn(ph) { return Boolean(ph && (ph.rot || ph.tilt || ph.flipH || ph.flipV)); }

/* Поворот, наклон, отражение — сразу на слайд. */
function applyTurn(slide, fn, key) {
  const ph = slide.photo;
  pushUndo(key || null);
  fn(ph);
  const turn = normalizeTurn(ph);
  for (const k of ['rot', 'tilt', 'flipH', 'flipV']) delete ph[k];
  Object.assign(ph, turn);
  scheduleRender();
  scheduleSave();
}

/* Крутилки «Фото»: масштаб, наклон, яркость… (у видео — только первые две). */
function photoParams(slide, video) {
  const ph = slide.photo;
  const list = [{ key: 'zoom', label: 'Масштаб', min: 100, max: ZOOM_MAX * 100, value: Math.round((ph.zoom || 1) * 100), unit: '%',
    onInput: x => { pushUndo('frame'); ph.zoom = x / 100; scheduleRender(); },
    onChange: () => settleFrame() },
  // наклон — как видно на экране (при отражении знак хранимого угла обратный)
  { key: 'tilt', label: 'Наклон', min: -TILT_MAX, max: TILT_MAX, step: 0.5, value: (ph.tilt || 0) * turnSign(ph), unit: '°',
    onInput: v => applyTurn(slide, p => { p.tilt = v * turnSign(p); }, 'tilt:' + slide.id),
    onChange: () => settleFrame() }];
  if (video) return list;
  const a = ph.adj || {};
  for (const [key, label] of ADJ_ROWS) {
    list.push({ key: 'adj-' + key, label: key === 'sat' ? 'Цвет' : label, min: -100, max: 100, value: a[key] || 0, unit: '',
      onInput: x => { state.adjDrag = true; setAdj(slide, Object.assign({}, slide.photo.adj, { [key]: x }), 'adj:' + slide.id + ':' + key); },
      onChange: () => { state.adjDrag = false; scheduleRender(); renderPanel(); } });
  }
  return list;
}

/* Телефон: круги с значениями и один ползунок; компьютер: ползунки списком. */
function buildDials(params) {
  if (isWide()) return h('div', { class: 'card ranges' }, params.map(p => rangeRow(p.label, p)));
  const cur = params.find(p => p.key === state.dial) || params[0];
  const text = p => (p.min < 0 && p.value > 0 ? '+' : '') + p.value + p.unit;
  const dials = h('div', { class: 'dials', role: 'radiogroup', 'aria-label': 'Что крутить' }, params.map(p =>
    h('button', { type: 'button', role: 'radio', 'aria-checked': String(p === cur), 'data-dial': p.key,
      class: 'dial' + (p === cur ? ' on' : ''), onclick: () => { state.dial = p.key; renderPanel(); } },
      h('span', { class: 'dial-val', text: text(p) }), h('span', { class: 'dial-name', text: p.label }))));
  const slider = rangeRow(cur.label, Object.assign({}, cur, {
    onInput: x => {
      const val = dials.querySelector('.dial.on .dial-val');
      if (val) val.textContent = text(Object.assign({}, cur, { value: x }));
      cur.onInput(x);
    } }));
  slider.classList.add('dial-slider');
  // выбранный круг — на виду, даже если он за краем
  requestAnimationFrame(() => { const on = dials.querySelector('.on'); if (on && dials.isConnected) dials.scrollLeft = Math.max(0, on.offsetLeft - dials.clientWidth + on.offsetWidth + 8); });
  return h('div', {}, dials, slider);
}

/* Вкладка «Фото». */
/* Остальные места под фото (макеты The Tech): спикеры, иконка приложения. */
function buildSlotRows(slide, L) {
  const rows = [];
  for (let k = 1; k < photoSlots(L); k++) {
    const p = photoAt(slide, k);
    const has = Boolean(p && media.has(p.id));
    rows.push(h('div', { class: 'card-row' }, h('span', { class: 'lbl', text: 'Фото ' + (k + 1) }),
      h('div', { class: 'photo-actions' },
        btn('btn btn-outline btn-sm', 'image', has ? 'Заменить' : 'Выбрать', () => pickPhotos(state.current, k)),
        has ? btn('btn btn-ghost btn-sm', 'x', 'Убрать', () => removePhoto(state.current, k)) : null)));
  }
  return rows.length ? h('div', { class: 'card slot-rows' }, rows) : null;
}

function adjCompareRow(slide) {
  // удерживаешь — на превью оригинал
  const cmp = menuRow('eye', 'Удерживайте — оригинал');
  cmp.classList.add('adj-compare');
  cmp.disabled = !photoAdj(slide);
  const hold = on => { if (state.adjOff === on) return; state.adjOff = on; cmp.classList.toggle('on', on); scheduleRender(); };
  cmp.addEventListener('pointerdown', e => { e.preventDefault(); hold(true); });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) cmp.addEventListener(t, () => hold(false));
  cmp.addEventListener('contextmenu', e => e.preventDefault());
  cmp.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); hold(true); } });
  cmp.addEventListener('keyup', () => hold(false));
  return cmp;
}

function adjAllRow(slide) {
  const sig = adjSig(slide.photo.adj || {});
  // те же настройки на остальные фото проекта
  const others = state.project.slides.filter(x => x !== slide && isPhotoSlide(x) && adjSig(x.photo.adj || {}) !== sig);
  if (!others.length) return null;
  return menuRow('copy', photoAdj(slide) ? 'Так же на всех фото' : 'Убрать коррекцию со всех фото', { onclick: () => {
    pushUndo();
    for (const x of others) {
      if (photoAdj(slide)) x.photo.adj = Object.assign({}, slide.photo.adj);
      else delete x.photo.adj;
    }
    commit({ panel: true });
    say(`Готово: ещё ${others.length} фото`);
  } });
}

function buildPhotoForm() {
  const slide = currentSlide();
  const L = layoutOf(slide);
  const root = h('div', { class: 'adjust-form' });
  const note = text => h('p', { class: 'field-hint', text });
  if (!L.photo) {
    root.append(note('На этом макете нет фото — выберите слайд с фото.'));
    return root;
  }
  if (L.collage) root.append(buildCellSection(slide));
  const m = slideMedia(slide);
  if (!m) {
    root.append(btn('btn btn-primary btn-lg btn-block', 'image', 'Загрузить медиа', () => pickPhotos()),
      note('Можно выбрать сразу несколько — разложатся по слайдам, лишним добавятся новые карточки.'));
    const empty = buildSlotRows(slide, L);
    if (empty) root.append(empty);
    if (L.frame) root.append(buildFrameSection(slide, L));
    return root;
  }
  const video = isVideoMedia(m);
  const act = (icon, label, fn, title) => {
    const b = btn('btn photo-act', icon, label, fn, title || label);
    b.setAttribute('aria-label', title || label);
    return b;
  };
  const turn = (fn) => { applyTurn(slide, fn); renderPanel(); };
  root.append(h('div', { class: 'photo-acts' },
    act('image', 'Заменить', () => pickPhotos()),
    video ? null : act('magic-wand', 'Без фона', () => removeSlideBackground(), 'Убрать фон'),
    act('rotate-right', 'Повернуть', () => turn(p => { p.rot = (p.rot || 0) + 90 * turnSign(p); p.x = 0; p.y = 0; }), 'Повернуть на 90° вправо'),
    act('swap', 'Отразить', () => turn(p => { p.flipH = !p.flipH; p.x = -(p.x || 0); }), 'Отразить зеркально'),
    act('trash', 'Убрать', () => removePhoto(), 'Убрать фото')));
  if (video) root.append(h('div', { class: 'trim' }, buildTrimRows(slide, m)));
  const sig = adjSig(slide.photo.adj || {});
  if (!video) {
    root.append(h('div', { class: 'chips adj-presets' }, [['Оригинал', {}], ...ADJ_PRESETS].map(([name, p]) => {
      const on = adjSig(p) === sig;
      return h('button', { type: 'button', class: 'chip-btn' + (on ? ' on' : ''), text: name, 'aria-pressed': String(on),
        onclick: () => { setAdj(slide, Object.keys(p).length ? p : null); renderPanel(); } });
    })));
  }
  root.append(buildDials(photoParams(slide, video)));
  const slots = buildSlotRows(slide, L);
  if (slots) root.append(slots);

  // реже нужное
  const more = h('div', { class: 'card' },
    menuRow('rotate-left', 'Повернуть влево', { onclick: () => turn(p => { p.rot = (p.rot || 0) - 90 * turnSign(p); p.x = 0; p.y = 0; }) }),
    menuRow('arrow-down', 'Вверх ногами', { onclick: () => turn(p => { p.flipV = !p.flipV; p.y = -(p.y || 0); }) }),
    menuRow('reset', 'Сбросить кадр', { onclick: () => resetFrame() }),
    hasTurn(slide.photo) ? menuRow('x', 'Сбросить поворот', { onclick: () => turn(p => { p.rot = 0; p.tilt = 0; p.flipH = false; p.flipV = false; }) }) : null);
  if (!video) {
    more.append(adjCompareRow(slide));
    const all = adjAllRow(slide);
    if (all) more.append(all);
  }
  if (L.frame) root.append(buildFrameSection(slide, L));
  root.append(more);
  root.append(note(video ? 'Яркость и цвет правятся только у фото: видео экспортируется как есть.'
    : isTouch() ? 'Кадр двигается пальцем прямо на превью, щипок двумя пальцами — масштаб.'
      : 'Кадр двигается мышью прямо на превью, колесо — масштаб. Фото можно вставить через ⌘V или перетащить.'));
  return root;
}

function buildFontsSection() {
  const fontLine = (kind, name) => {
    const bundled = BUNDLED_FONTS[kind];
    const user = state.userFonts[kind];
    const badge = user ? h('span', { class: 'badge ok', text: 'загружен' })
      : bundled ? h('span', { class: 'badge ok', text: 'вшит' })
        : h('span', { class: 'badge warn', text: 'запасной' });
    return h('div', { class: 'font-line' },
      h('div', { class: 'name' }, h('b', { text: name }),
        h('span', { class: 'muted', text: kind === 'title' ? 'заголовки' : 'рубрики «Заведения», «Новые места»' })),
      badge,
      user ? iconBtn('arrow-counter-clockwise', 'Вернуть встроенный', () => resetBrand(kind), 'sm') : null,
      iconBtn('upload-simple', 'Загрузить файл шрифта', () => pickBrandFile(kind), 'sm'));
  };
  const logoLine = h('div', { class: 'font-line' },
    h('div', { class: 'name' }, h('b', { text: 'Логотип' }),
      h('span', { class: 'muted', text: 'белый знак на прозрачном фоне (PNG)' })),
    h('span', { class: 'badge ok', text: state.userLogo ? 'загружен' : 'встроенный' }),
    state.userLogo ? iconBtn('arrow-counter-clockwise', 'Вернуть встроенный', () => resetBrand('logo'), 'sm') : null,
    iconBtn('upload-simple', 'Загрузить логотип', () => pickBrandFile('logo'), 'sm'));
  const missing = missingFonts();
  return section('Шрифты и логотип', null,
    h('div', { class: 'font-status' }, fontLine('title', 'Bravo Pro'), fontLine('display', 'Nauryz Red Keds'), logoLine),
    h('p', { class: 'field-hint', style: 'margin-top:10px', text: missing.length
      ? 'Пока нет шрифта макета, слайды рисуются похожим запасным. Загруженный файл хранится только в этом браузере — чтобы шрифт был у всех, положите его в brand/fonts и пересоберите (см. README).'
      : 'Загруженные файлы хранятся только в этом браузере.' }));
}

/* Проект и «О приложении» — низ вкладки «Слайд». */
function buildSettingsForm() {
  const root = h('div', { class: 'settings-form' });
  const nameInput = h('input', { class: 'input', type: 'text', value: state.project.name, autocomplete: 'off',
    enterkeyhint: 'done', 'aria-label': 'Название проекта' });
  nameInput.addEventListener('input', () => {
    state.project.name = nameInput.value;
    state.project.nameAuto = false;
    el.docName.value = nameInput.value;
    scheduleSave();
  });
  nameInput.addEventListener('keydown', e => { if (e.key === 'Enter') nameInput.blur(); });
  root.append(section('Проект', null,
    h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Название' }), nameInput,
      h('span', { class: 'field-hint', text: 'По нему называются файлы. Пока не меняли — повторяет заголовок обложки.' })),
    h('div', { class: 'actions-grid' },
    btn('btn btn-outline', 'file-arrow-down', 'Сохранить файл', exportProjectFile),
    btn('btn btn-outline', 'file-arrow-up', 'Открыть файл', importProjectFile)),
    h('p', { class: 'field-hint', style: 'margin-top:10px', text: 'Файл проекта — тексты и настройки без фото, чтобы продолжить на другом устройстве.' })));

  root.append(section('О приложении', null,
    btn('btn btn-ghost btn-sm', 'question', 'Как пользоваться', openHelp)));
  return root;
}

function savePrefs() {
  writeJson(STORE_PREFS, { exportFormat: state.exportFormat, exportWidth: state.exportWidth, wxCity: state.wxCity, wxSource: state.wxSource, project: state.hubProject });
}
function loadPrefs() {
  const p = readJson(STORE_PREFS, {});
  if (p.exportFormat === 'png' || p.exportFormat === 'jpeg') state.exportFormat = p.exportFormat;
  if (p.exportWidth === 1440 || p.exportWidth === 1080) state.exportWidth = p.exportWidth;
  if (WX_CITIES.some(c => c.id === p.wxCity)) state.wxCity = p.wxCity;
  if (WX_SOURCES.some(o => o[0] === p.wxSource)) state.wxSource = p.wxSource;
  if (PROJECTS[p.project]) state.hubProject = p.project;
}

/* ------------------------------------------------------------ шторка */

let sheetOnClose = null;
let dialogOpener = null;

/* пока открыто окно, остальная страница недоступна ни Tab-ом, ни скринридеру */
function setPageInert(on) {
  for (const id of ['home', 'editor', 'installBanner']) {
    const n = document.getElementById(id);
    if (n) n.inert = on;
  }
}
const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])';
function dialogFocusables(root) {
  return Array.from(root.querySelectorAll(FOCUSABLE)).filter(n => !n.closest('[hidden]') && n.offsetParent !== null);
}
/* фокус внутрь окна; на «поле ввода» не ставим — на iOS это открыло бы клавиатуру */
function enterDialog(card) {
  const a = document.activeElement;
  dialogOpener = a && a !== document.body ? a : dialogOpener;
  setPageInert(true);
  card.setAttribute('tabindex', '-1');
  card.focus({ preventScroll: true });
}
function leaveDialog() {
  setPageInert(false);
  const o = dialogOpener;
  dialogOpener = null;
  if (o && o.isConnected && !isEditable(o) && o.focus) o.focus({ preventScroll: true });
}
function trapTab(e, root) {
  const items = dialogFocusables(root);
  if (!items.length) { e.preventDefault(); root.focus(); return; }
  const first = items[0], last = items[items.length - 1];
  if (!root.contains(document.activeElement) || document.activeElement === root) {
    e.preventDefault(); (e.shiftKey ? last : first).focus(); return;
  }
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

/* opts.x — крестик вместо «Готово» (формы: «Готово» читается как «отправить»);
   opts.cls — свой вид окна (объявление). */
function openSheet(title, content, onClose = null, opts = {}) {
  el.status.classList.remove('show'); // подсказка не должна лежать поверх шторки
  const wasOpen = !el.sheet.hidden;
  el.sheetTitle.textContent = title;
  const close = document.getElementById('sheetClose');
  close.replaceChildren(opts.x ? iconSpan('x') : document.createTextNode('Готово'));
  if (opts.x) close.setAttribute('aria-label', 'Закрыть'); else close.removeAttribute('aria-label');
  el.sheet.querySelector('.sheet-card').className = 'sheet-card' + (opts.cls ? ' ' + opts.cls : '');
  el.sheetBody.replaceChildren(content);
  el.sheet.hidden = false;
  sheetOnClose = onClose;
  if (!wasOpen) enterDialog(el.sheet.querySelector('.sheet-card'));
  else if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
}
function closeSheet() {
  if (el.sheet.hidden) return;
  el.sheet.hidden = true;
  el.sheetBody.replaceChildren();
  const cb = sheetOnClose;
  sheetOnClose = null;
  leaveDialog();
  if (cb) cb();
}

/* Заглушка вместо фото в превью макетов: без неё все обложки — чёрные
   прямоугольники и их не отличить друг от друга. */
let previewPhotoCanvas = null;
function previewPhoto() {
  if (previewPhotoCanvas) return previewPhotoCanvas;
  const c = h('canvas');
  c.width = 480; c.height = 600;
  const x = c.getContext('2d');
  const sky = x.createLinearGradient(0, 0, 0, 600);
  sky.addColorStop(0, '#b9c3d0');
  sky.addColorStop(1, '#7d8797');
  x.fillStyle = sky;
  x.fillRect(0, 0, 480, 600);
  x.fillStyle = '#e8ecf2';
  x.beginPath(); x.arc(330, 190, 46, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#646e80';
  x.beginPath(); x.moveTo(0, 600); x.lineTo(0, 430); x.lineTo(150, 290); x.lineTo(300, 440);
  x.lineTo(380, 370); x.lineTo(480, 460); x.lineTo(480, 600); x.fill();
  previewPhotoCanvas = c;
  return c;
}

/*
 * Фото в превью макетов — настоящие снимки (BUNDLED_PREVIEWS из
 * brand/previews). Свои для макета; на плитке рубрики можно задать другие
 * (один макет карточки стоит в разных рубриках). Пока картинка не
 * раскодирована или её нет в списке — рисованная заглушка previewPhoto().
 */
const LAYOUT_PREVIEW = {
  'zav-cover': 'coffee', 'new-cover': 'terrace', 'new-card': 'restaurant',
  'int-cover': 'portrait', 'fav-cover': 'lake', 'fav-card': 'mountains',
  'ev-cover': 'confetti', 'ev-cover2': 'crowd', 'ev-card': 'crowd',
  'kino-cover': 'cinema', 'kino-card': 'popcorn',
  'com-cover': 'product', 'com-top': 'dish', 'com-bottom': 'cafe',
  post: 'city', reels: 'street', weather: 'winter',
  'we-article': 'city',
  'tech-cover': 'hall', 'tech-cover-news': 'chip', 'tech-cover-wit': 'woman',
  'tech-person': 'guy', 'tech-text': 'team', 'tech-app': 'phone', 'tech-quote': 'man', 'tech-speakers': 'portrait',
  'tech-air': 'talk', 'tech-air-story': 'talk', 'tech-air-wide': 'talk',
  'tech-news': 'code', 'tech-story': 'pair', 'tech-phone': 'phone',
  'tech-tg': 'laptop', 'tech-tg-side': 'team', 'tech-tg-wide': 'hall',
  'ws-post': 'sport-football',
};
const RUBRIC_PREVIEW = { zav: ['coffee', 'cafe'] };
const previewImages = new Map(); // имя → Promise<img | null>

/* Разные кадры для макетов с несколькими фото: коллажи и карточки людей. */
const PREVIEW_PEOPLE = ['portrait', 'man', 'woman', 'guy'];
const PREVIEW_MIX = ['lake', 'coffee', 'city', 'portrait', 'mountains', 'dish', 'terrace', 'crowd', 'street', 'cinema'];

/* Макеты без своего фото берут постоянное по id. */
function previewName(layoutId) {
  if (LAYOUT_PREVIEW[layoutId]) return LAYOUT_PREVIEW[layoutId];
  const names = Object.keys(BUNDLED_PREVIEWS).filter(n => !n.startsWith('sport-'));
  return names[[...layoutId].reduce((n, c) => n + c.charCodeAt(0), 0) % names.length];
}

function previewImage(name) {
  if (!previewImages.has(name)) {
    previewImages.set(name, BUNDLED_PREVIEWS[name]
      ? loadImage(BUNDLED_PREVIEWS[name]).catch(() => null) : Promise.resolve(null));
  }
  return previewImages.get(name);
}

/* Фото для всех мест макета. Только для превью: сам слайд остаётся пустым. */
async function previewExtra(slide, name) {
  const L = layoutOf(slide);
  const extra = { ghostAlpha: 1, cardNo: 1 };
  const load = async n => await previewImage(n) || previewPhoto();
  const cell = async n => ({ photo: await load(n), transform: {} });
  if (L.collage) {
    const shift = COLLAGE_IDS.indexOf(L.id);
    extra.cells = await Promise.all(collageCells(slide, L).map((c, i) => cell(PREVIEW_MIX[(shift + i) % PREVIEW_MIX.length])));
  } else if (L.photo) {
    const slots = photoSlots(L);
    const names = slots > 1 ? Array.from({ length: slots }, (v, i) => PREVIEW_PEOPLE[i % PREVIEW_PEOPLE.length]) : [name];
    extra.photo = await load(names[0]);
    if (slots > 1) extra.more = await Promise.all(names.slice(1).map(cell));
  }
  return extra;
}

function layoutPreview(layoutId, width = 150, name = previewName(layoutId)) {
  const slide = newSlide(layoutId);
  const c = h('canvas');
  const L = LAYOUTS[layoutId];
  c.style.aspectRatio = `${L.W} / ${L.H}`;
  requestAnimationFrame(async () => paintSlide(c, slide, -1, width, await previewExtra(slide, name)));
  return c;
}

function openLayoutSheet(mode) {
  const r = rubricOf();
  const slide = currentSlide();
  const own = r.layouts;
  const others = Object.keys(LAYOUTS).filter(id => !own.includes(id) && layoutProject(LAYOUTS[id]) === rubricProject(r));
  const pick = id => {
    closeSheet();
    if (mode === 'add') addSlide(id);
    else changeLayout(id);
  };
  const grid = ids => h('div', { class: 'layout-grid' }, ids.map(id => {
    const b = h('button', { type: 'button', class: 'layout-opt' + (mode === 'change' && slide && slide.layout === id ? ' current' : '') },
      layoutPreview(id), h('span', { text: LAYOUTS[id].name }));
    b.addEventListener('click', () => pick(id));
    return b;
  }));
  const body = h('div', {},
    h('div', { class: 'sheet-group' }, h('h4', { text: 'Рубрика «' + r.name + '»' }), grid(own)),
    others.length ? h('div', { class: 'sheet-group' }, h('h4', { text: 'Другие макеты' }), grid(others)) : null);
  openSheet(mode === 'add' ? 'Новый слайд' : 'Макет слайда', body);
}

function openSlideMenu(i) {
  const L = layoutOf(state.project.slides[i]);
  const act = fn => () => { closeSheet(); fn(); };
  const list = h('div', { class: 'sheet-list' },
    btn('btn', 'layout', 'Сменить макет', act(() => openLayoutSheet('change'))),
    L.photo ? btn('btn', 'image', 'Выбрать фото', act(() => pickPhotos(i))) : null,
    btn('btn', 'copy', 'Дублировать', act(() => duplicateSlide(i))),
    btn('btn', 'arrow-left', 'Переместить левее', act(() => moveSlide(i, i - 1))),
    btn('btn', 'arrow-right', 'Переместить правее', act(() => moveSlide(i, i + 1))),
    btn('btn btn-danger', 'trash', 'Удалить слайд', act(() => deleteSlide(i))));
  openSheet(`Слайд ${i + 1} · ${L.short}`, list);
}

/* -------------------------------------------------------------- экспорт */

function downloadBlob(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 20000);
}

function slideHasContent(slide) {
  const L = layoutOf(slide);
  return slideFields(slide, L).some(k => (slide.fields[k] || '').trim()) ||
    Boolean(L.photo && slidePhotoIds(slide).some(id => media.has(id)));
}

function isVideoSlide(slide) {
  return Boolean(layoutOf(slide).photo && isVideoMedia(slideMedia(slide)));
}

/* Пост 4:5 — сохраняется в размере из настройки; остальное — в своём
   (или outW макета). */
function isPost45(L) { return L.H / L.W === 1.25; }
function exportScale(L) { return isPost45(L) ? state.exportWidth / L.W : (L.outW || L.W) / L.W; }

/* Слайд в полном размере: фото раскодируется из оригинала только на время отрисовки. */
async function renderExport(slide, index, width = 0) {
  const L = layoutOf(slide);
  const k = width ? width / L.W : exportScale(L);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(L.W * k);
  canvas.height = Math.round(L.H * k);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.imageSmoothingQuality = 'high';
  if (L.collage) {
    // каждая ячейка: оригинал → (коррекция) → копия до 2400 px; по одной, чтобы не держать все оригиналы сразу
    const cellsEnv = [], temp = [];
    for (const p of cellList(slide).slice(0, collageCells(slide, L).length)) {
      const cm = p && media.get(p.id);
      let img = cm ? cm.prev : null;
      if (cm && !isVideoMedia(cm)) {
        let full = null;
        try { full = await decodeBlob(cm.blob); } catch { full = null; }
        const src = full || cm.prev;
        const a = photoAdj(slide, p);
        img = downscale(src, 2400);
        if (a) { const fixedCell = adjustImage(img, a); freeCanvas(img); img = fixedCell; }
        releaseImage(full);
        temp.push(img);
      }
      cellsEnv.push({ photo: img, transform: p || {} });
    }
    renderSlide(ctx, slide, envFor(slide, index, { ghost: false, k, cells: cellsEnv }));
    temp.forEach(freeCanvas);
    return canvas;
  }
  const m = L.photo && slide.photo && media.get(slide.photo.id);
  let full = null, fixed = null;
  if (m && !isVideoMedia(m)) { try { full = await decodeBlob(m.blob); } catch { full = null; } }
  const a = m && !isVideoMedia(m) && photoAdj(slide);
  if (a) { fixed = adjustImage(full || m.prev, a); releaseImage(full); full = null; }
  const extra = [];
  for (const p of (L.slots > 1 && slide.more) || []) {
    const mm = p && media.get(p.id);
    let img = null;
    if (mm) { try { img = await decodeBlob(mm.blob); } catch { img = null; } }
    extra.push({ full: img, photo: img || (mm ? mm.prev : null), transform: p || {} });
  }
  renderSlide(ctx, slide, envFor(slide, index, { ghost: false, k, photo: fixed || full || (m ? m.prev : null), more: extra }));
  extra.forEach(x => releaseImage(x.full));
  releaseImage(full);
  freeCanvas(fixed);
  return canvas;
}

function exportName(i, ext, suffix = '') {
  return `${fileSlug(state.project.name, 'gorod24')}-${String(i + 1).padStart(2, '0')}${suffix}.${ext}`;
}

/*
 * Сторис 9:16 из поста: слайд 4:5 ложится карточкой по центру кадра
 * 1080×1920 (поля 60, верх и низ — в безопасной зоне сторис), фон — тот же
 * слайд, сильно размытый и притемнённый. Рилс и так 9:16 — как есть.
 * Размытие — уменьшением ступенями и обратным растяжением: ctx.filter в
 * Safari появился поздно.
 */
const STORY_W = 1080, STORY_H = 1920;
const STORY_CARD = { x: 60, y: 360, w: 960, h: 1200, r: 28 };

function isPostSlide(slide) { return isPost45(layoutOf(slide)); }
function storyMode(slide) { return state.exportStory && isPostSlide(slide); }

/* Маленькая размытая копия слайда для фона (src — canvas слайда любого размера). */
function storyBackdrop(src) {
  let c = src, w = src.width, h = src.height;
  while (w > 48) {
    w = Math.max(24, Math.round(w / 2));
    h = Math.max(30, Math.round(h / 2));
    const n = document.createElement('canvas');
    n.width = w; n.height = h;
    const x = n.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(c, 0, 0, w, h);
    if (c !== src) freeCanvas(c);
    c = n;
  }
  return c;
}

function storyCardPath(ctx) {
  const C = STORY_CARD;
  roundRect(ctx, C.x, C.y, C.w, C.h, C.r);
}

/* Фон сторис с тенью под карточкой; s — пикселей на единицу 1080×1920. */
function storyBase(backdrop, s = 1) {
  const c = document.createElement('canvas');
  c.width = Math.round(STORY_W * s);
  c.height = Math.round(STORY_H * s);
  const ctx = c.getContext('2d');
  ctx.setTransform(s, 0, 0, s, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // с запасом, чтобы размытые края не попадали в кадр
  const bw = backdrop.width, bh = backdrop.height;
  const sc = Math.max(STORY_W / bw, STORY_H / bh) * 1.12;
  ctx.drawImage(backdrop, (STORY_W - bw * sc) / 2, (STORY_H - bh * sc) / 2, bw * sc, bh * sc);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
  ctx.fillRect(0, 0, STORY_W, STORY_H);
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 70 * s;
  ctx.shadowOffsetY = 18 * s;
  storyCardPath(ctx);
  ctx.fillStyle = '#000';
  ctx.fill();
  ctx.restore();
  return c;
}

function composeStory(card, s = 1) {
  const back = storyBackdrop(card);
  const out = storyBase(back, s);
  freeCanvas(back);
  const ctx = out.getContext('2d');
  ctx.setTransform(s, 0, 0, s, 0, 0);
  ctx.imageSmoothingQuality = 'high';
  ctx.save();
  storyCardPath(ctx);
  ctx.clip();
  const C = STORY_CARD;
  ctx.drawImage(card, C.x, C.y, C.w, C.h);
  ctx.restore();
  return out;
}

async function renderStoryExport(slide, index) {
  const card = await renderExport(slide, index, STORY_CARD.w);
  const out = composeStory(card);
  freeCanvas(card);
  return out;
}

/* Превью сторис в окне «Сохранить» (по фото из превью — быстро). */
function storyPreview(slide, index, cssW) {
  const card = document.createElement('canvas');
  paintSlide(card, slide, index, cssW * STORY_CARD.w / STORY_W, { ghost: false });
  const out = composeStory(card, cssW * Math.min(window.devicePixelRatio || 1, 2.5) / STORY_W);
  freeCanvas(card);
  out.style.width = cssW + 'px';
  out.style.height = Math.round(cssW * STORY_H / STORY_W) + 'px';
  return out;
}

/*
 * Новая версия: build.py пишет version.json с id сборки, тот же id вшит в
 * страницу (BUILD_ID). Окно «Сохранить» сверяет их: вкладка, открытая
 * давно, или приложение с экрана «Домой» иначе так и живут со старой
 * сборкой. Запрос без кеша (cache: no-store) — без ?t=…, иначе сервис-воркер
 * копил бы в кеше по копии на каждую проверку.
 */
const STORE_REOPEN = 'g24.reopen.v1';
let versionCheck = null;   // { at, build }

async function latestBuild() {
  if (!/^https?:$/.test(location.protocol) || !/^[0-9a-f]{12}$/.test(BUILD_ID)) return null;
  if (versionCheck && Date.now() - versionCheck.at < 60000) return versionCheck.build;
  try {
    const r = await fetch('version.json', { cache: 'no-store' });
    const d = await r.json();
    versionCheck = { at: Date.now(), build: String(d && d.build || '') };
    return versionCheck.build;
  } catch { return null; }
}

async function updateApp() {
  if (state.project) saveProject();
  rememberOpen();
  // свежая страница в HTTP-кеш и в кеш сервис-воркера, потом перезагрузка
  try { await fetch(location.pathname, { cache: 'reload' }); } catch { /* офлайн — перезагрузится как есть */ }
  location.reload();
}

/*
 * Где остановились: телефон выгружает вкладку из памяти, и при возвращении
 * страница стартует заново — открываем тот же пост на том же слайде. Обычная
 * вкладка помнит своё (sessionStorage: две вкладки не откроют один черновик),
 * приложение с экрана «Домой» окно одно, но sessionStorage теряет — там
 * localStorage. Пишем только при уходе со страницы: если пост уронил
 * браузер, следующий запуск попадёт на главный экран, а не упадёт по кругу.
 */
function reopenStore() {
  return isStandaloneDisplay() ? localStorage : sessionStorage;
}
function rememberOpen() {
  try {
    if (state.project) {
      reopenStore().setItem(STORE_REOPEN, JSON.stringify({ id: state.project.id, slide: state.current, tab: state.tab }));
    } else reopenStore().removeItem(STORE_REOPEN);
  } catch { /* откроют сами */ }
}
function reopenLast() {
  let last = null;
  try {
    const raw = reopenStore().getItem(STORE_REOPEN);
    reopenStore().removeItem(STORE_REOPEN);
    last = JSON.parse(raw);
  } catch { /* нет или старый формат */ }
  if (!last || !readDrafts().some(d => d.id === last.id)) return;
  openDraft(last.id);
  if (last.slide > 0) selectSlide(clamp(last.slide, 0, state.project.slides.length - 1));
  if (last.tab && last.tab !== state.tab) setTab(last.tab);
}

/*
 * Просим браузер не стирать вход, черновики и фото, когда ему не хватает
 * места. Chrome и Safari решают молча, Firefox показал бы вопрос — его не трогаем.
 */
function keepStorage() {
  if (/Firefox/.test(navigator.userAgent) || !navigator.storage || !navigator.storage.persist) return;
  navigator.storage.persist().catch(() => { /* не критично */ });
}

/*
 * Готовит файлы. only — индекс одного слайда или null (все). Слайды с видео
 * записываются в реальном времени, поэтому прогресс считаем по времени:
 * картинка ≈ 0,5 с, видео — длина фрагмента.
 */
async function buildFiles(only, onProgress) {
  stopPlayback();
  const slides = state.project.slides;
  const idx = only === null ? slides.map((_, i) => i).filter(i => slideHasContent(slides[i])) : [only];
  const mime = state.exportFormat === 'jpeg' ? 'image/jpeg' : 'image/png';
  const ext = state.exportFormat === 'jpeg' ? 'jpg' : 'png';
  const weight = i => (isVideoSlide(slides[i]) ? Math.max(0.5, clipOf(slides[i]).length) : 0.5);
  const total = idx.reduce((sum, i) => sum + weight(i), 0) || 1;
  const files = [];
  let doneWeight = 0;
  let videoSkipped = 0;
  for (const i of idx) {
    const slide = slides[i];
    if (isVideoSlide(slide) && canRecordVideo()) {
      const story = storyMode(slide);
      const blob = await recordVideoSlide(slide, i, f => onProgress && onProgress((doneWeight + f * weight(i)) / total), story);
      const vext = blob.type.includes('mp4') ? 'mp4' : 'webm';
      if (blob.size) files.push(new File([blob], exportName(i, vext, story ? '-story' : ''), { type: blob.type }));
      showClipStart(slide);
    } else {
      if (isVideoSlide(slide)) videoSkipped++;
      const story = storyMode(slide);
      const canvas = story ? await renderStoryExport(slide, i) : await renderExport(slide, i);
      const blob = await tagImage(await canvasToBlob(canvas, mime, 0.95));
      canvas.width = canvas.height = 0;
      if (blob) files.push(new File([blob], exportName(i, ext, story ? '-story' : ''), { type: mime }));
    }
    doneWeight += weight(i);
    if (onProgress) onProgress(doneWeight / total);
    await new Promise(r => setTimeout(r, 0));
  }
  if (videoSkipped) say('Этот браузер не умеет записывать видео — видео-слайды сохранены картинкой. Откройте в Chrome или Safari', 7000);
  return files;
}

/*
 * Метка конструктора в метаданных экспортированных картинок — видна в
 * «Свойствах» на Mac (Finder → Свойства, Просмотр → Инспектор), в интерфейсе
 * нигде не показывается. PNG: tEXt Software/Description + XMP (iTXt);
 * JPEG: EXIF (ImageDescription, Software) + XMP (APP1) сразу после JFIF.
 * Если формат не распознан — файл возвращается как есть.
 */
const EXPORT_TAG = '[gorod24]';
const XMP_PACKET = '<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>'
  + '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
  + '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/">'
  + `<xmp:CreatorTool>${EXPORT_TAG}</xmp:CreatorTool>`
  + `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${EXPORT_TAG}</rdf:li></rdf:Alt></dc:description>`
  + '</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="r"?>';

function joinBytes(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

function pngChunk(type, data) {
  const body = joinBytes([new TextEncoder().encode(type), data]);
  const out = new Uint8Array(body.length + 8);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(body, 4);
  dv.setUint32(body.length + 4, crc32(body));
  return out;
}

function jpegSegment(marker, data) {
  const out = new Uint8Array(data.length + 4);
  out[0] = 0xFF; out[1] = marker;
  new DataView(out.buffer).setUint16(2, data.length + 2);
  out.set(data, 4);
  return out;
}

/* EXIF: TIFF big-endian, IFD0 с двумя ASCII-тегами (0x010E ImageDescription, 0x0131 Software). */
function exifBytes(text) {
  const str = new TextEncoder().encode(text + '\0');
  const tags = [0x010E, 0x0131];
  const ifdSize = 2 + tags.length * 12 + 4;
  const tiff = new Uint8Array(8 + ifdSize + str.length * tags.length);
  const dv = new DataView(tiff.buffer);
  tiff.set([0x4D, 0x4D, 0, 42, 0, 0, 0, 8]);
  dv.setUint16(8, tags.length);
  tags.forEach((tag, i) => {
    const at = 10 + i * 12, data = 8 + ifdSize + i * str.length;
    dv.setUint16(at, tag);
    dv.setUint16(at + 2, 2);
    dv.setUint32(at + 4, str.length);
    dv.setUint32(at + 8, data);
    tiff.set(str, data);
  });
  return joinBytes([new TextEncoder().encode('Exif\0\0'), tiff]);
}

async function tagImage(blob) {
  if (!blob) return blob;
  try {
    const src = new Uint8Array(await blob.arrayBuffer());
    const enc = new TextEncoder();
    if (blob.type === 'image/png' && src[1] === 0x50 && src[12] === 0x49 && src[15] === 0x52) {
      const ihdrEnd = 8 + 12 + new DataView(src.buffer).getUint32(8);
      const text = (k, v) => pngChunk('tEXt', joinBytes([enc.encode(k), new Uint8Array(1), enc.encode(v)]));
      const xmp = pngChunk('iTXt', joinBytes([enc.encode('XML:com.adobe.xmp'), new Uint8Array(5), enc.encode(XMP_PACKET)]));
      return new Blob([src.subarray(0, ihdrEnd), text('Software', EXPORT_TAG), text('Description', EXPORT_TAG), xmp, src.subarray(ihdrEnd)], { type: blob.type });
    }
    if (blob.type === 'image/jpeg' && src[0] === 0xFF && src[1] === 0xD8) {
      let at = 2;
      if (src[2] === 0xFF && src[3] === 0xE0) at = 4 + ((src[4] << 8) | src[5]);
      const exif = jpegSegment(0xE1, exifBytes(EXPORT_TAG));
      const xmp = jpegSegment(0xE1, joinBytes([enc.encode('http://ns.adobe.com/xap/1.0/\0'), enc.encode(XMP_PACKET)]));
      return new Blob([src.subarray(0, at), exif, xmp, src.subarray(at)], { type: blob.type });
    }
  } catch { /* метка не обязательна */ }
  return blob;
}

/* ZIP без сжатия (store): PNG/JPG и так сжаты, а store — это пара десятков строк без библиотек. */
function crc32(bytes) {
  if (!crc32.table) {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    crc32.table = table;
  }
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) crc = crc32.table[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function buildZip(files) {
  const parts = [], central = [];
  let offset = 0;
  const d = new Date();
  const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
  const date = (((d.getFullYear() - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0xf) << 5) | (d.getDate() & 0x1f);
  for (const file of files) {
    const name = new TextEncoder().encode(file.name);
    const data = file.data;
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(4, 20, true);
    ch.setUint16(6, 20, true);
    ch.setUint16(12, time, true);
    ch.setUint16(14, date, true);
    ch.setUint32(16, crc, true);
    ch.setUint32(20, data.length, true);
    ch.setUint32(24, data.length, true);
    ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const centralSize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}

function canShareFiles() {
  try {
    const probe = new File([new Blob(['x'], { type: 'image/png' })], 'x.png', { type: 'image/png' });
    return Boolean(navigator.share && navigator.canShare && navigator.canShare({ files: [probe] }));
  } catch { return false; }
}

/* Отдаём системному окну только то, что оно согласно принять: WebM, например,
   iOS не шарит — такие файлы скачиваем. */
function shareable(files) {
  try { return navigator.canShare && navigator.canShare({ files }); } catch { return false; }
}

let exportBusy = false;

function openExportSheet() {
  if (!state.project) return;
  const slides = state.project.slides;
  stopPlayback();
  const count = slides.filter(slideHasContent).length;
  const videos = slides.filter(isVideoSlide).length;
  const videoSeconds = slides.filter(isVideoSlide).reduce((sum, sl) => sum + clipOf(sl).length, 0);
  const progress = h('div', { class: 'progress', hidden: true }, h('div'));
  const bar = progress.firstChild;
  const setProgress = f => { progress.hidden = false; bar.style.width = Math.round(f * 100) + '%'; };
  const list = h('div', { class: 'sheet-list' });
  const note = h('p', { class: 'sheet-note' });
  state.exportStory = false;
  const warns = buildExportWarns(slides);

  // вышла новая сборка — предложить обновиться (проверка в фоне)
  const update = h('div', { class: 'update-note', hidden: true },
    h('span', { class: 'update-text' }, h('b', { text: 'Доступна новая версия' }),
      h('span', { text: 'Черновик не пропадёт — откроется снова.' })),
    btn('btn btn-primary btn-sm', 'arrow-clockwise', 'Обновить', () => updateApp()));
  latestBuild().then(b => { if (b && b !== BUILD_ID) update.hidden = false; });

  // пост или сторис 9:16 (рилс и так 9:16)
  const posts = slides.map((sl, i) => i).filter(i => isPostSlide(slides[i]) && slideHasContent(slides[i]));
  const storyBox = h('div', { class: 'story-box', hidden: true });
  const syncStory = () => {
    storyBox.hidden = !state.exportStory;
    sizeRow.hidden = state.exportStory;
    if (!state.exportStory || storyBox.firstChild) return;
    const i = posts.includes(state.current) ? state.current : posts[0];
    storyBox.append(storyPreview(slides[i], i, 96), h('p', { class: 'sheet-note',
      text: 'Пост ляжет карточкой по центру сторис 1080×1920, фон — размытый слайд.' +
        (posts.length < count ? ' Рилс сохранятся как есть.' : '') }));
  };
  const modeGroup = posts.length ? h('div', { class: 'sheet-group export-mode' },
    segControl([['post', 'Пост 4:5'], ['story', 'Сторис 9:16']], 'post', v => { state.exportStory = v === 'story'; syncStory(); }, 'Что сохранить'),
    storyBox) : null;

  const run = async (label, fn) => {
    if (exportBusy) return;
    if (!count && label !== 'one') { say('Пока нечего сохранять — добавьте текст или фото'); return; }
    exportBusy = true;
    // звук видео и AudioContext на iOS разрешаются только прямо из нажатия
    if (videos) primeVideoAudio(slides);
    list.querySelectorAll('button').forEach(b => { b.disabled = true; });
    setProgress(0);
    try {
      await fn();
      // журнал админки: сколько, как и через сколько минут после создания проекта
      track('export', { how: label, slides: label === 'one' ? 1 : count, story: state.exportStory, format: state.exportFormat,
        width: state.exportWidth, videos, rubric: state.project.rubric, age: Date.now() - (state.project.createdAt || Date.now()) });
    } catch (err) {
      console.error(err);
      track('export_fail', { how: label, msg: String(err && err.message || err).slice(0, 200) });
      captureError(err, 'выгрузка · ' + label);
      say('Не получилось: ' + (err && err.message || 'ошибка'));
    }
    exportBusy = false;
    list.querySelectorAll('button').forEach(b => { b.disabled = false; });
    setTimeout(() => { progress.hidden = true; }, 600);
  };

  const share = async only => {
    const files = await buildFiles(only, setProgress);
    if (!files.length) return;
    if (!shareable(files)) {
      for (const f of files) { downloadBlob(f, f.name); await new Promise(r => setTimeout(r, 350)); }
      say('Система не принимает эти файлы для «Поделиться» — скачал их');
      return;
    }
    try {
      await navigator.share({ files });
      closeSheet();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      // Safari требует, чтобы share вызывался прямо из нажатия, а подготовка
      // файлов заняла время — даём вторую кнопку с уже готовыми файлами
      const again = btn('btn btn-primary btn-lg btn-block', 'share-network', `Отправить ${files.length} ${pluralRu(files.length, 'файл', 'файла', 'файлов')}`, async () => {
        try { await navigator.share({ files }); closeSheet(); } catch (e2) { if (!e2 || e2.name !== 'AbortError') say('Не получилось — скачайте файлы'); }
      });
      list.prepend(again);
      note.textContent = 'Файлы готовы — нажмите «Отправить».';
    }
  };

  if (canShareFiles()) {
    list.append(
      btn('btn btn-primary btn-lg', 'share-network', isIosDevice() ? 'Сохранить в Фото / отправить' : 'Поделиться',
        () => run('share', () => share(null))),
      btn('btn', 'share-network', 'Поделиться только этим слайдом', () => run('one', () => share(state.current))));
    note.textContent = isIosDevice()
      ? 'В окне «Поделиться» выберите «Сохранить» — слайды окажутся в Фото, оттуда в Instagram.'
      : 'Откроется системное окно: Telegram, Instagram, «Сохранить» и т. п.';
  }
  const addSub = (b, text) => { b.append(h('span', { class: 'sub', text })); return b; };
  list.append(
    addSub(btn('btn', 'file-zip', 'Скачать все одним ZIP', () => run('zip', async () => {
      const files = await buildFiles(null, setProgress);
      const entries = await Promise.all(files.map(async f => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })));
      downloadBlob(buildZip(entries), fileSlug(state.project.name, 'gorod24') + '.zip');
      say('Архив скачан');
    })), String(count)),
    btn('btn', 'files', 'Скачать по одному', () => run('files', async () => {
      const files = await buildFiles(null, setProgress);
      for (const f of files) { downloadBlob(f, f.name); await new Promise(r => setTimeout(r, 350)); }
      say('Скачано: ' + files.length);
    })),
    btn('btn', 'download-simple', 'Скачать только этот слайд', () => run('one', async () => {
      const files = await buildFiles(state.current, setProgress);
      if (files[0]) downloadBlob(files[0], files[0].name);
    })));
  if (!isTouch() && navigator.clipboard && window.ClipboardItem && !isVideoSlide(currentSlide())) {
    list.append(btn('btn', 'copy', 'Скопировать слайд в буфер', () => run('one', async () => {
      const canvas = storyMode(currentSlide()) ? await renderStoryExport(currentSlide(), state.current)
        : await renderExport(currentSlide(), state.current);
      const blob = await canvasToBlob(canvas, 'image/png');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      say('Слайд скопирован');
    })));
  }

  if (!canShareFiles()) list.firstElementChild.classList.add('btn-primary', 'btn-lg');
  const L = layoutOf(currentSlide());
  const videoNote = !videos ? null : h('p', { class: 'sheet-note video-note' },
    canRecordVideo()
      ? `Видео (${videos}) записываются в реальном времени — около ${Math.ceil(videoSeconds)} с, 1080 px, в ${videoExt().toUpperCase()}. Не сворачивайте вкладку, пока идёт запись.` +
        (videoExt() === 'webm' ? ' Instagram не принимает WEBM — для видео лучше Safari или Chrome.' : '')
      : 'Этот браузер не умеет записывать видео — видео-слайды сохранятся картинкой. Откройте конструктор в Chrome или Safari.');
  const sizeRow = h('div', { class: 'size-row' }, h('div', { style: 'height:10px' }),
    segControl([[1440, '1440×1800'], [1080, '1080×1350']], state.exportWidth, v => { state.exportWidth = v; savePrefs(); scheduleRender(); }));
  const body = h('div', {},
    warns,
    update,
    modeGroup,
    h('div', { class: 'sheet-group' }, list, progress, note, videoNote),
    h('div', { class: 'sheet-group' },
      h('h4', { text: 'Формат' }),
      segControl([['png', 'PNG'], ['jpeg', 'JPG']], state.exportFormat, v => { state.exportFormat = v; savePrefs(); }),
      sizeRow,
      h('p', { class: 'sheet-note', text: !isPost45(L)
        ? `Этот формат сохраняется в ${Math.round(L.W * exportScale(L))}×${Math.round(L.H * exportScale(L))}.`
        : `Слайдов с содержимым: ${count}. Пустые не сохраняются.` })));
  openSheet('Сохранить', body);
}


/* Что стоит поправить до сохранения: текст не помещается или фото мелкое —
   по каждому слайду с содержимым, с кнопкой к исправлению. */
function slideIssues(slide, i) {
  const canvas = h('canvas');
  const res = paintSlide(canvas, slide, i, 360, { ghost: false });
  const m = slide.photo && media.get(slide.photo.id);
  let up = 0;
  if (m && res.photo && res.photo.applied) {
    const L = layoutOf(slide);
    up = res.photo.applied.scale * mediaSize(m.prev)[0] / m.w * (isVideoMedia(m) ? VIDEO_EXPORT_WIDTH / L.W : exportScale(L));
  }
  return { overflow: Boolean(res.overflow), small: up > UPSCALE_WARN };
}

function buildExportWarns(slides) {
  const rows = [];
  const row = (text, action, fn) => rows.push(h('div', { class: 'export-warn' }, iconSpan('warning'),
    h('span', { class: 'grow', text }), btn('btn btn-sm', null, action, fn)));
  slides.forEach((slide, i) => {
    if (!slideHasContent(slide)) return;
    const issues = slideIssues(slide, i);
    if (issues.overflow) row(`Слайд ${i + 1}: текст не помещается`, 'Исправить', () => { closeSheet(); selectSlide(i); autoFit(); });
    // выбор файла на iOS открывается только прямо из нажатия — без пауз
    if (issues.small) row(`Слайд ${i + 1}: фото в низком разрешении`, 'Заменить', () => { closeSheet(); selectSlide(i); pickPhotos(i); });
  });
  return rows.length ? h('div', { class: 'export-warns', role: 'status' }, rows) : null;
}

/* --------------------------------------------------- просмотр карусели */
/*
 * Как пост увидят: макет Instagram (карусель листается свайпом) или
 * Telegram-канала (альбом и подпись) на экране телефона. Показываем только
 * то, что знаем из проекта, — без выдуманных лайков и чужих имён.
 * Закрытие возвращает в редактор на тот слайд, который смотрели.
 */
const viewer = { el: null, track: null, stage: null, tabs: null, count: null, mode: 'instagram' };
/* Предпросмотр — макет телефона из дизайна («Material»): разметка лежит в
   <template> index.template.html, здесь подставляются свои слайды и подписи.
   Лайки, подписчики и соседний пост — часть картинки, как в макете. */
const VIEW_ACCOUNTS = {
  gorod24: { handle: 'gorod24', title: 'Город 24', modes: ['instagram', 'telegram'], likes: 128, subs: '1 840', at: '@gorod24', prev: 'Выходные в городе: куда сходить с друзьями.' },
  weproject: { handle: 'we_project', title: 'WeProject', modes: ['instagram', 'telegram'], verified: true, likes: 167, subs: '3 120', at: '@we_project', prev: 'Собрали идеи подарков к Новому году.' },
  thetech: { handle: 'thetech', title: 'TheTech', modes: ['instagram', 'telegram'], likes: 76, subs: '1 215', at: '@thetech', prev: 'IT-афиша недели уже в канале.' },
  wesport: { handle: 'wesportmedia', title: 'WE Sport', modes: ['telegram'], subs: '290', at: '@wesportmedia', prev: 'признан его самым ценным игроком по версии HLTV.', avatar: ['WE', 'SPORT'] },
  vacancy: { handle: 'we_vacancy', title: 'Вакансии ЦА', modes: ['telegram'], subs: '760', at: '@we_vacancy', prev: 'Открыта стажировка для начинающих дизайнеров.', avatar: ['WE', 'JOBS'] },
};

function wireViewer() {
  viewer.el = document.getElementById('viewer');
  viewer.stage = document.getElementById('viewerStage');
  viewer.tabs = document.getElementById('viewerTabs');
  window.addEventListener('resize', fitViewer);
  document.getElementById('btnView').addEventListener('click', openViewer);
  document.getElementById('viewerClose').addEventListener('click', closeViewer);
}

function viewerIndex() {
  if (!viewer.track) return state.current;
  const w = viewer.track.clientWidth || 1;
  return clamp(Math.round(viewer.track.scrollLeft / w), 0, viewer.track.children.length - 1);
}

function viewerAccount() {
  return VIEW_ACCOUNTS[rubricProject(rubricOf())] || VIEW_ACCOUNTS.gorod24;
}

/* Подпись к посту из самого проекта: название и подзаголовок обложки. */
function viewerCaption() {
  const first = state.project.slides[0];
  const clean = v => String(v || '').replace(/\s+/g, ' ').trim();
  return { title: clean(state.project.name), text: clean(first.fields.subtitle || first.fields.body) };
}

function viewerCanvas(slide, i, cssW) {
  const c = h('canvas');
  paintSlide(c, slide, i, cssW, { ghost: false });
  return c;
}

/* Клон макета телефона и его «дырки» по data-slot. */
function viewerMock(id) {
  const root = document.getElementById(id).content.firstElementChild.cloneNode(true);
  const all = name => [...root.querySelectorAll(`[data-slot="${name}"]`)];
  const account = viewerAccount();
  const project = rubricProject(rubricOf());
  for (const a of all('avatar')) {
    a.replaceChildren(account.avatar
      ? h('span', { class: 'mock-word' }, account.avatar[0], h('br'), account.avatar[1])
      : navMark(project, false));
  }
  return { root, all, set: (name, text) => all(name).forEach(n => { n.textContent = text; }) };
}

function buildInstagram() {
  const account = viewerAccount();
  const slides = state.project.slides;
  const { root, all, set } = viewerMock('tplInstagram');
  const cap = viewerCaption();
  set('handle', account.handle);
  set('likes', account.likes);
  set('caption', [cap.title, cap.text].filter(Boolean).join('. '));
  if (!account.verified) all('verified').forEach(n => n.remove());
  const track = all('track')[0];
  track.replaceChildren(...slides.map((slide, i) => h('div', { class: 'viewer-slide' }, viewerCanvas(slide, i, 390))));
  const dots = slides.length > 1 ? slides.slice(0, 6).map((_, i, list) => h('span', { class: list.length > 2 && i === list.length - 1 ? 'small' : '' })) : [];
  all('dots')[0].replaceChildren(...dots);
  const sync = () => { const i = Math.min(viewerIndex(), dots.length - 1); dots.forEach((d, k) => d.classList.toggle('on', k === i)); };
  track.addEventListener('scroll', sync, { passive: true });
  viewer.track = track;
  return { node: root, ready: () => { track.scrollLeft = state.current * track.clientWidth; sync(); } };
}

/* Альбом Telegram: первый крупно и два столбиком, остальные — рядами по три. */
function telegramAlbum() {
  const slides = state.project.slides.slice(0, 10);
  const cell = (slide, i, w) => {
    const L = layoutOf(slide);
    return h('div', { class: 'tg-cell', style: `aspect-ratio:${L.W}/${L.H}` }, viewerCanvas(slide, i, w));
  };
  const row = (from, to, w) => h('div', { class: 'tg-row' }, slides.slice(from, to).map((s, k) => cell(s, from + k, w)));
  if (slides.length < 3) return [row(0, slides.length, slides.length === 1 ? 319 : 160)];
  const out = [h('div', { class: 'tg-row lead' }, cell(slides[0], 0, 212),
    h('div', { class: 'tg-col' }, cell(slides[1], 1, 106), cell(slides[2], 2, 106)))];
  for (let i = 3; i < slides.length; i += 3) out.push(row(i, i + 3, 106));
  return out;
}

function buildTelegram() {
  const account = viewerAccount();
  const { root, all, set } = viewerMock('tplTelegram');
  const cap = viewerCaption();
  viewer.track = null;
  set('name', account.title);
  set('subs', account.subs + ' подписчиков');
  set('at', account.at);
  set('prev', account.prev);
  set('title', cap.title);
  set('text', cap.text);
  if (!cap.text) all('text')[0].style.display = 'none';
  all('album')[0].replaceChildren(...telegramAlbum());
  return { node: root, ready() {} };
}

/* Телефон 390×844 целиком: уменьшаем, пока не влезет в окно. */
function fitViewer() {
  const phone = viewer.stage.firstElementChild;
  if (viewer.el.hidden || !phone) return;
  const wide = isWide();
  const W = viewer.stage.clientWidth, H = viewer.stage.clientHeight;
  const k = Math.min(1, (W - 32) / 390, (H - (wide ? 56 : 4)) / 844);
  phone.style.zoom = '';
  phone.firstElementChild.style.transform = `scale(${k})`;
  phone.style.width = 390 * k + 'px';
  phone.style.height = 844 * k + 'px';
}

function renderViewer() {
  const account = viewerAccount();
  if (!account.modes.includes(viewer.mode)) viewer.mode = account.modes[0];
  viewer.tabs.replaceChildren(account.modes.length > 1
    ? segControl([['instagram', 'Instagram'], ['telegram', 'Telegram']], viewer.mode,
      v => { viewer.mode = v; renderViewer(); }, 'Где смотреть')
    : '');
  const view = viewer.mode === 'telegram' ? buildTelegram() : buildInstagram();
  viewer.stage.replaceChildren(h('div', { class: 'mock-box ' + viewer.mode }, view.node));
  fitViewer();
  view.ready();
}

function openViewer() {
  if (!state.project) return;
  stopPlayback();
  viewer.el.hidden = false;
  enterDialog(viewer.el);
  renderViewer();
}

function closeViewer() {
  if (viewer.el.hidden) return;
  const i = viewerIndex();
  viewer.el.hidden = true;
  viewer.track = null;
  viewer.stage.replaceChildren();
  leaveDialog();
  selectSlide(i);
}

/* ---------------------------------------------------------------- помощь */

/* ---------------------------------------------------------------- помощь */

const HELP_MORE = [
  ['text-t', 'Оформление текста', 'Жирный, цвет, маркер, выравнивание', `
    <ul>
      <li>В полях «Текст» и «Подзаголовок» выделите слова и нажмите «Ж» (жирный) или «К» (курсив), повторное нажатие снимает. На компьютере — <kbd>⌘B</kbd> / <kbd>⌘I</kbd>.</li>
      <li>Там же (и в заголовках) — красный и кремовый цвет слов и маркер «А»: плашка под словами. Повторное нажатие снимает.</li>
      <li>Текст, скопированный из Заметок, Google Docs, Word или с сайта, вставляется с жирным и курсивом, остальное оформление отбрасывается.</li>
      <li>«Текст → Выравнивание»: по левому краю, по центру, по правому, по ширине. «Место»: сверху, по центру, снизу. Изначально — как в макете; «Так же на всех слайдах» применит выбор ко всей карусели.</li>
      <li>«Стопка фото» / «Полароид» (карточки «Любимых мест» и «Мероприятий»): ползунки двигают рамку под фото вбок и вверх-вниз и меняют её размер; текст под рамкой едет за ней. «Как в макете» — вернуть на место.</li>
      <li>«Текст → Логотип»: нажмите одну из 8 точек на схеме — углы или середины сторон. Текст сам отодвигается, чтобы не наезжать на логотип.</li>
      <li>На телефоне при выделении текста под ним всплывает панель «Ж · К», цвета и маркер.</li>
    </ul>`],
  ['image', 'Фото и видео', 'Кадр, поворот, яркость, фрагмент', `
    <ul><li>«Загрузить медиа» на превью или во вкладке «Фото». Можно выбрать сразу несколько — разложатся по слайдам, лишним добавятся новые карточки.</li><li>Кадр двигается пальцем (или мышью) прямо на превью, щипок или колесо — масштаб.</li><li>Видео ставится в то же место, что и фото. Ползунки «Начало» и «Конец» задают фрагмент (в карусели Instagram — до 60 с), «▶» на превью проигрывает его прямо в макете.</li></ul><p>Вкладка «Фото»: «Повернуть», «Отразить», «Вверх ногами» и наклон ±45° (выровнять горизонт; работает и для видео), а также яркость, контраст, цвет (влево до упора — ч/б), тепло и быстрые варианты. Держите «оригинал», чтобы сравнить. Оригинал фото не меняется.</p>`],
  ['cards', 'Слайды', 'Листать, добавить, переставить', `
    <ul><li>Пишите текст во вкладке «Текст»: слайд обновляется сразу. Бледный текст на слайде — подсказка, в готовую картинку он не попадёт.</li><li>Или нажмите на текст прямо на превью: на телефоне под слайдом останется только это поле, превью станет крупнее. ‹ › — соседний текст (и соседний слайд), «Готово» или нажатие мимо текста — обратно.</li><li>«Слайд → Перемешать макеты карточек» перемешивает макеты карточек — карусель становится разнообразнее; ещё раз — другой вариант, ⌘Z — вернуть.</li><li>«Слайд → Новый слайд» (на компьютере «+» слева) — любой макет, в том числе из другой рубрики. Там же: дублировать, переставить, удалить. На телефоне соседние слайды видны по краям превью — листайте или нажмите на них.</li></ul>`],
  ['warning', 'Текст не помещается', 'Что значат предупреждения', `
    <p>Под превью появится «Текст не помещается» и точка на миниатюре. «Уместить» уменьшит кегль, пока текст не влезет, или подвиньте ползунки «Текст → Размер текста».</p>
    <p>«Текст плохо читается на фото» — под текстом слишком светлое фото. «Затемнить» усилит затемнение, а если мало — сделает темнее само фото. «Нет букв: …» — таких букв нет в шрифте макета, на слайде они будут другим шрифтом.</p>`],
  ['download-simple', 'Сохранение и черновики', 'Сторис 9:16, видео, файлы', `
    <p>Значок скачивания вверху. На телефоне — «Сохранить в Фото / отправить»: в системном окне выберите «Сохранить» или сразу Instagram/Telegram. На компьютере — ZIP или по одному файлу, PNG или JPG, 1440×1800 (как в макете) или 1080×1350.</p>
    <p>«Сторис 9:16» вверху окна — посты сохранятся кадром 1080×1920 на размытом фоне. Если вышла новая версия конструктора, там же будет «Обновить».</p>
    <p>Слайды с видео сохраняются роликом MP4 1080 px со звуком (в Firefox — WEBM). Ролик записывается в реальном времени, поэтому 15-секундный фрагмент пишется 15 секунд — не сворачивайте вкладку.</p><p>Всё сохраняется само — и тексты, и фото — в этом браузере. Черновики видны на главном экране проекта, «Все» — полный список с удалением. «Слайд → Сохранить файл» — чтобы продолжить на другом устройстве (без фото).</p>`],
  ['device-mobile', 'Приложение на телефон', 'Работает без интернета', `
    <p>Конструктор ставится как приложение: в Safari «Поделиться → На экран «Домой»», в Chrome — «Установить приложение». Работает и без интернета.</p><p><kbd>⌘Z</kbd> отменить, <kbd>⌘⇧Z</kbd> повторить, <kbd>⌘S</kbd> сохранить, <kbd>⌘V</kbd> вставить фото, <kbd>⌘B</kbd> / <kbd>⌘I</kbd> жирный / курсив в поле, <kbd>PageUp</kbd>/<kbd>PageDown</kbd> соседний слайд. На Windows вместо ⌘ — Ctrl.</p>`],
];

const HELP_STEPS = [
  ['Выберите рубрику', 'Откроется обложка и пара карточек по макету.'],
  ['Напишите текст', 'Вкладка «Текст» или нажмите на текст прямо на слайде.'],
  ['Добавьте фото', 'Двигайте кадр пальцем или мышью, масштаб — щипком или колесом.'],
  ['Сохраните', 'Значок вверху → «Сохранить».'],
];

/* На компьютере вместо установки на телефон — горячие клавиши. */
const HELP_KEYS = ['info', 'Горячие клавиши', 'Отмена, сохранение, вставка фото', `
    <p><kbd>⌘Z</kbd> отменить, <kbd>⌘⇧Z</kbd> повторить, <kbd>⌘S</kbd> сохранить, <kbd>⌘V</kbd> вставить фото, <kbd>⌘B</kbd> / <kbd>⌘I</kbd> жирный / курсив в поле, <kbd>PageUp</kbd>/<kbd>PageDown</kbd> соседний слайд. На Windows вместо ⌘ — Ctrl.</p>`];

function openHelp() {
  const wide = isWide();
  const topics = wide ? HELP_MORE.map(t => t[0] === 'device-mobile' ? HELP_KEYS : t) : useRibbon() ? ribbonHelp() : HELP_MORE;
  const more = h('div', { class: 'help-more' }, topics.map(([icon, title, desc, html]) => {
    const text = h('div', {});
    text.innerHTML = html;
    return h('details', {}, h('summary', {}, h('span', { class: 'help-ico' }, iconSpan(icon)),
      h('span', { class: 'grow' }, title, h('small', { text: desc })), iconSpan('caret-right')), text);
  }));
  const body = h('div', { class: 'help' },
    h('div', { class: 'help-col' },
      h('h4', { text: 'Пост за 4 шага' }),
      h('ol', { class: 'help-steps' }, (useRibbon() ? RB_HELP_STEPS : HELP_STEPS).map(([title, text], i) => h('li', {},
        h('span', { class: 'help-num', 'aria-hidden': 'true', text: String(i + 1) }),
        h('span', {}, h('b', { text: title }), h('span', { class: 'help-sub', text }))))),
      h('div', { class: 'help-tip' }, iconSpan('sparkle'), h('div', {}, h('b', { text: 'Есть готовый текст?' }),
        '«Собрать карусель из текста» заполнит обложку и карточки сама.'))),
    h('div', { class: 'help-col' }, h('h4', { text: 'Подробнее' }), more));
  openSheet('Как пользоваться', body, null, { cls: wide ? 'help-wide' : '' });
}

/* ------------------------------------------- карусель из текста (главный) */

/*
 * «Собрать карусель из текста» — кнопка только на стартовом экране. Вставили
 * текст (из Заметок, Docs, Telegram — жирный сохраняется) → обложка и
 * карточки рубрики заполнены. Разбор:
 *  - слайды разделяют две пустые строки подряд или строка «//»
 *    (текст после «//» — уже начало следующей карточки);
 *  - первый блок — обложка (заголовок, подзаголовок);
 *  - в карточке первая строка — заголовок, дальше: адрес (📍, «ул.»…),
 *    дата и время, место, цена, «Премьера…» — по рубрике; остальное
 *    (одиночные пустые строки — абзацы) — текст карточки.
 */
const MAGIC_RUBRICS = ['int', 'zav', 'new', 'fav', 'ev', 'kino', 'com'];
const STORE_MAGIC = 'g24.magic.v1';   // последняя выбранная рубрика и «нумеровать»
const MAGIC_SPLIT = 'Слайды разделяйте двумя пустыми строками или строкой «//».';
const MAGIC_HINTS = {
  int: 'Первый блок — заголовок обложки. Дальше карточки: вопрос первой строкой, ниже ответ.',
  zav: 'Первый блок — обложка. Дальше заведения: название, строка с адресом (📍 или «ул.»), описание.',
  new: 'Первый блок — обложка. Дальше места: название, адрес (📍 или «ул.»), описание.',
  fav: 'Первый блок — обложка. Дальше места: название и пара предложений о нём.',
  ev: 'Первый блок — обложка (например, «мероприятий недели», даты 21.09-27.09). Дальше события: название, дата и время, место, цена, описание.',
  kino: 'Первый блок — обложка. Дальше фильмы: название, «Премьера: …», описание.',
  com: 'Первый блок — обложка. Дальше карточки: заголовок и текст.',
};
const MAGIC_EXAMPLE = {
  int: 'Шеф о своём первом ресторане\nИнтервью\n//\nКак всё началось?\nС маленькой кухни у друзей…\n//\nЧто дальше?\nВторой ресторан весной.',
  zav: 'Где позавтракать в Душанбе\nпять мест с лучшими сырниками\n//\nКофейня «Зерно»\n📍 ул. Рудаки, 45\nСырники с соленой карамелью и спешелти-кофе.\n//\nБулочная «Хлеб»\n📍 пр. Исмоили Сомони, 12\nТёплые круассаны с 8 утра.',
};
const MONTHS = 'январ|феврал|март|апрел|ма[яй]|июн|июл|август|сентябр|октябр|ноябр|декабр';
// \b в JS не видит кириллицу: слово — через \p{L}. Без lookbehind (?<…) —
// его нет в iOS до 16.4, и весь скрипт не загрузился бы.
const W0 = '(?:^|[^\\p{L}\\d])', W1 = '(?![\\p{L}\\d])';
const RE = {
  numbered: /^\s*(?:(\d{1,2})\s*[.)]|(\d)\uFE0F?\u20E3)\s*(?=\S)/u,
  bullet: /^\s*[•●▪◦*–—-]\s+/u,
  address: new RegExp(`^\\s*(?:📍|адрес${W1}|ул\\.|улица${W1}|пр\\.|просп|пр-т|мкр|микрорайон|бульвар|б-р|ш\\.|шоссе|пл\\.|площадь|пер\\.|переулок|наб\\.|набережная|тц${W1}|трц${W1})`, 'iu'),
  date: new RegExp(`^\\s*(?:🗓|📅|⏰|🕐|🕑|🕒|🕓|🕔|🕕|🕖|🕗|🕘|🕙|🕚|🕛)|${W0}\\d{1,2}\\s+(?:${MONTHS})|${W0}\\d{1,2}[:.]\\d{2}${W1}|${W0}(?:сегодня|завтра|понедельник|вторник|сред[ау]|четверг|пятниц[ау]|суббот[ау]|воскресенье)${W1}`, 'iu'),
  place: new RegExp(`^\\s*(?:📍|место${W1}|где${W1}|тц${W1}|трц${W1}|клуб${W1}|бар${W1}|парк${W1})`, 'iu'),
  price: new RegExp(`^\\s*(?:💵|💰|🎟|🎫)|тенге|${W0}тг${W1}|₸|${W0}сом${W1}|сомони|${W0}сум${W1}|руб|₽|\\$|бесплатн|${W0}вход${W1}|билет`, 'iu'),
  badge: /^\s*(?:премьер|в кино|в прокате|старт|с\s+\d{1,2}\s)/iu,
  range: /\d{1,2}\.\d{1,2}\s*[-–—]\s*\d{1,2}\.\d{1,2}/,
  emoji: /^\s*\p{Extended_Pictographic}\uFE0F?\s*/u,
  split: /^\/\/+\s*/,   // «//» в начале строки — новая карточка
};
/* Адрес — ключевое слово и номер дома («наб. Рудаки, 5»), а не просто «Набережная». */
const looksAddress = t => /^\s*📍/u.test(t) || (RE.address.test(t) && /\d/.test(t));

/* Текст с флагами (жирный из вставки) → строки { text, flags }. */
function magicLines(text, runs) {
  const flags = runs ? runs.flatMap(([len, f]) => Array(len).fill(f)) : Array(text.length).fill(0);
  const lines = [];
  let pos = 0;
  for (const raw of text.split('\n')) {
    let a = 0, b = raw.length;
    while (a < b && /\s/.test(raw[a])) a++;
    while (b > a && /\s/.test(raw[b - 1])) b--;
    lines.push({ text: raw.slice(a, b), flags: flags.slice(pos + a, pos + b) });
    pos += raw.length + 1;
  }
  return lines;
}

/* Убрать «1.» / маркер списка спереди (с флагами). */
function cutLead(l) {
  const m = l.text.match(RE.numbered) || l.text.match(RE.bullet);
  if (!m) return l;
  return { text: l.text.slice(m[0].length), flags: l.flags.slice(m[0].length) };
}

function joinLines(lines) {
  // абзацы через пустую строку, подряд идущие пустые — одна
  const parts = [];
  for (const l of lines) {
    if (!l.text) { if (parts.length && parts[parts.length - 1] !== null) parts.push(null); continue; }
    parts.push(l);
  }
  while (parts.length && parts[parts.length - 1] === null) parts.pop();
  let text = '';
  const flags = [];
  parts.forEach((l, i) => {
    if (i) { text += '\n'; flags.push(0); }   // null — пустая строка между абзацами
    if (l) { text += l.text; flags.push(...l.flags); }
  });
  return { text, flags };
}

/* «Название — описание» одной строкой. */
const DASH_HEAD = /^(.{2,50}?)\s+[—–-]\s+(.{12,})$/;

/* Строки → блоки-слайды: разделитель — две пустые строки подряд или «//».
   Одиночные пустые строки остаются внутри блока (абзацы). */
function magicBlocks(lines) {
  const blocks = [];
  let cur = [], blank = 0;
  const close = () => {
    while (cur.length && !cur[cur.length - 1].text) cur.pop();
    if (cur.length) blocks.push(cur);
    cur = []; blank = 0;
  };
  for (const l of lines) {
    const m = l.text.match(RE.split);
    if (m) {
      close();
      const t = { text: l.text.slice(m[0].length), flags: l.flags.slice(m[0].length) };
      if (t.text) cur.push(t);
      continue;
    }
    if (!l.text) {
      if (++blank >= 2) close();
      else if (cur.length) cur.push(l);
      continue;
    }
    blank = 0;
    cur.push(l);
  }
  close();
  return blocks;
}

/* Разбор текста под рубрику → { cover: {fields, fmt}, items: [{layout, fields, fmt}] }. */
function parseCarouselText(text, runs, rubricId, opts = {}) {
  const r = RUBRIC_BY_ID[rubricId] || RUBRICS[0];
  const blocks = magicBlocks(magicLines(text, runs));
  const filled = b => b.filter(l => l.text);
  // первый блок — обложка; один короткий блок — тоже обложка, длинный — карточка
  const coverLines = blocks.length > 1 || (blocks[0] && filled(blocks[0]).length <= 2)
    ? filled(blocks.shift() || []) : [];
  // первая строка — заголовок, если не слишком длинная; карточка из одной
  // строки — заголовок, только если короткая или «Название — описание»
  const headMax = rubricId === 'int' ? 160 : 80;
  const isHead = b => b[0].text.length <= headMax && (filled(b).length > 1 ||
    b[0].text.length <= 50 || DASH_HEAD.test(b[0].text));
  const items = blocks.map(b => (isHead(b)
    ? { head: cutLead(b[0]), rest: b.slice(1) }
    : { head: null, rest: b }));

  const cover = { fields: {}, fmt: {} };
  const coverKind = r.slides[0];
  if (coverKind === 'ev-cover' || coverKind === 'ev-cover2') {
    const all = coverLines.map(l => l.text).join('\n');
    const range = all.match(RE.range);
    if (range) cover.fields.dates = range[0].replace(/\s+/g, '');
    const label = coverLines.map(l => l.text.replace(RE.range, '').trim()).filter(Boolean).join('\n');
    if (label) cover.fields.label = label.replace(/^\d+\s+/, '');
  } else {
    if (coverLines[0]) cover.fields.title = coverLines[0].text;
    if (coverLines.length > 1) setRichValue(cover, 'subtitle', joinLines(coverLines.slice(1)));
  }

  const out = items.map((it, n) => {
    const card = { layout: r.card, fields: {}, fmt: {} };
    if (r.id === 'com') card.layout = n % 2 ? 'com-bottom' : 'com-top';
    let head = it.head ? { text: it.head.text.replace(/[:：]\s*$/, ''), flags: it.head.flags } : null;
    let rest = it.rest.slice();
    // «Название — описание» одной строкой
    if (head && rubricId !== 'int') {
      const m = head.text.match(DASH_HEAD);
      if (m) {
        const cut = head.text.length - m[2].length;
        rest.unshift({ text: m[2], flags: head.flags.slice(cut) });
        head = { text: m[1], flags: head.flags.slice(0, m[1].length) };
      }
    }
    // служебные строки: в первых строках пункта; эмодзи спереди убираем —
    // макет ставит свои (📍, 🗓️, 💵)
    const take = (test, maxLen = 90) => {
      const ok = typeof test === 'function' ? test : t => test.test(t);
      const i = rest.findIndex((l, k) => k < 5 && l.text && l.text.length <= maxLen && ok(l.text));
      if (i < 0) return '';
      return rest.splice(i, 1)[0].text.replace(RE.emoji, '');
    };
    const title = head ? head.text : '';
    if (rubricId === 'int') {
      const num = String(n + 1).padStart(2, '0') + '. ';
      card.fields.title = opts.number && title ? num + title.replace(/^\d{1,2}\s*[.)]\s*/, '') : title;
      setRichValue(card, 'body', joinLines(rest));
    } else if (rubricId === 'zav' || rubricId === 'new') {
      card.fields.title = title;
      const addr = take(looksAddress);
      if (addr) card.fields.address = addr.replace(/^\s*адрес[:\s]*/i, '');
      setRichValue(card, 'body', joinLines(rest));
    } else if (rubricId === 'fav') {
      card.fields.title = title;
      setRichValue(card, 'body', joinLines(rest));
    } else if (rubricId === 'ev') {
      card.fields.title = title;
      const date = take(RE.date, 60);
      const price = take(RE.price, 60);
      const place = take(RE.place, 80) || take(looksAddress, 80);
      if (date) card.fields.date = date;
      if (place) card.fields.place = place;
      if (price) card.fields.price = price;
      setRichValue(card, 'body', joinLines(rest));
    } else if (rubricId === 'kino') {
      card.fields.title = title;
      const badge = take(RE.badge, 60);
      if (badge) card.fields.badge = badge;
      setRichValue(card, 'body', joinLines(rest));
    } else {
      card.fields.title = title;
      setRichValue(card, 'body', joinLines(rest));
    }
    return card;
  }).filter(c => Object.values(c.fields).some(v => String(v).trim()));

  if (coverKind === 'ev-cover' && out.length) cover.fields.number = String(out.length);
  return { cover, items: out };
}

/* Поле с форматированием: текст + отрезки, только если есть выделение. */
function setRichValue(target, key, value) {
  if (!value.text) return;
  target.fields[key] = value.text;
  const runs = flagsToRuns(value.flags.map(f => f & (BOLD | ITALIC)));
  if (runs.some(r => r[1])) target.fmt[key] = runs;
}

function buildMagicProject(rubricId, plan) {
  const r = RUBRIC_BY_ID[rubricId] || RUBRICS[0];
  const make = (layout, part) => {
    const s = newSlide(layout);
    Object.assign(s.fields, part.fields);
    if (Object.keys(part.fmt).length) s.fmt = part.fmt;
    return s;
  };
  const slides = [make(r.slides[0], plan.cover), ...plan.items.map(it => make(it.layout, it))];
  // ни одной карточки — как обычная рубрика
  if (slides.length === 1) slides.push(...r.slides.slice(1).map(newSlide));
  return { id: newId(), rubric: r.id, name: '', nameAuto: true, createdAt: Date.now(), updatedAt: Date.now(), slides };
}

function openMagicSheet() {
  const saved = readJson(STORE_MAGIC, {});
  let rubric = MAGIC_RUBRICS.includes(saved.rubric) ? saved.rubric : 'int';
  let number = saved.number !== false;
  let files = [];
  const body = h('div', { class: 'magic-sheet' });

  const chips = h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Рубрика' });
  const hint = h('p', { class: 'sheet-note magic-hint' });
  const area = h('div', { class: 'textarea rich magic-input', contenteditable: 'true', role: 'textbox',
    'aria-multiline': 'true', 'aria-label': 'Текст для карусели', spellcheck: 'true' });
  const numberRow = switchRow('Нумеровать вопросы 01, 02…', number, v => { number = v; persist(); refresh(); });
  const summary = h('div', { class: 'magic-summary' });
  const photoNote = h('span', { class: 'muted small' });
  const photoInput = h('input', { type: 'file', accept: 'image/*,video/*,.heic,.heif', multiple: true, hidden: true });
  const go = btn('btn btn-primary btn-block magic-go', 'magic-wand', 'Собрать карусель', () => build());

  const persist = () => writeJson(STORE_MAGIC, { rubric, number });
  const read = () => readRich(area);
  const syncEmpty = () => area.classList.toggle('is-empty', !area.textContent);
  const setPlaceholder = () => { area.dataset.placeholder = MAGIC_EXAMPLE[rubric] || MAGIC_EXAMPLE.zav; };

  const renderChips = () => chips.replaceChildren(...MAGIC_RUBRICS.map(id => {
    const b = h('button', { type: 'button', role: 'radio', class: 'chip-btn' + (id === rubric ? ' on' : ''),
      'aria-checked': String(id === rubric), text: RUBRIC_BY_ID[id].name });
    b.addEventListener('click', () => { rubric = id; persist(); renderChips(); refresh(); });
    return b;
  }));

  let timer = 0;
  const refresh = () => {
    hint.textContent = MAGIC_SPLIT + ' ' + MAGIC_HINTS[rubric];
    numberRow.hidden = rubric !== 'int';
    setPlaceholder();
    syncEmpty();
    const { text, runs } = read();
    if (!text.trim()) {
      summary.replaceChildren(h('span', { class: 'muted small', text: 'Вставьте или напишите текст — тут появится, какие слайды получатся.' }));
      go.disabled = true;
      return;
    }
    const plan = parseCarouselText(text, runs, rubric, { number });
    const n = plan.items.length;
    const coverTitle = plan.cover.fields.title || plan.cover.fields.label || '(заголовок обложки — допишете)';
    const rows = [h('li', {}, h('b', { text: 'Обложка: ' }), coverTitle.split('\n')[0])];
    plan.items.slice(0, 8).forEach((it, i) => {
      const t = it.fields.title || (it.fields.body || '').split('\n')[0];
      rows.push(h('li', {}, h('b', { text: `${i + 1}. ` }), t.length > 60 ? t.slice(0, 58) + '…' : t));
    });
    if (n > 8) rows.push(h('li', { class: 'muted', text: `…и ещё ${n - 8}` }));
    const total = n + 1;
    summary.replaceChildren(
      h('div', { class: 'magic-total', text: `Получится ${total} ${pluralRu(total, 'слайд', 'слайда', 'слайдов')}` + (total > 20 ? ' — в карусели Instagram до 20' : '') }),
      h('ol', { class: 'magic-list' }, ...rows));
    go.disabled = false;
  };
  area.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(refresh, 120); syncEmpty(); });
  area.addEventListener('paste', e => {
    const cd = e.clipboardData;
    const html = cd ? cd.getData('text/html') : '';
    const plain = cd ? cd.getData('text/plain') : '';
    const r = html ? htmlToRich(html) : null;
    if (!(r && r.text.trim()) && !plain.trim()) return;
    e.preventDefault();
    if (r && r.text.trim()) document.execCommand('insertHTML', false, richToHtml(r.text, r.runs, true));
    else document.execCommand('insertText', false, plain.replace(/\r\n?/g, '\n'));
    refresh();
  });
  photoInput.addEventListener('change', () => {
    files = [...(photoInput.files || [])];
    photoNote.textContent = files.length ? `Выбрано: ${files.length}` : '';
  });

  const build = () => {
    const { text, runs } = read();
    if (!text.trim()) return;
    const plan = parseCarouselText(text, runs, rubric, { number });
    const p = buildMagicProject(rubric, plan);
    p.name = autoName(p);
    const picked = files;
    closeSheet();
    openProject(p);
    saveProject();
    track('magic', { rubric, slides: p.slides.length, photos: picked.length });
    if (picked.length) addPhotos(picked, 0);
    say(`Готово: ${p.slides.length} ${pluralRu(p.slides.length, 'слайд', 'слайда', 'слайдов')} — проверьте тексты`);
  };

  renderChips();
  body.append(
    h('div', { class: 'sheet-group' }, h('h4', { text: 'Рубрика' }), chips, hint),
    h('div', { class: 'sheet-group' }, h('h4', { text: 'Текст' }), area, numberRow),
    h('div', { class: 'sheet-group' }, summary),
    h('div', { class: 'sheet-group magic-photos' },
      btn('btn btn-outline btn-sm', 'images', 'Добавить фото (по желанию)', () => photoInput.click()), photoNote, photoInput),
    go);
  refresh();
  openSheet('Карусель из текста', body, null, { x: true });
  setTimeout(() => area.focus(), 250);
}

/* ------------------------------------------------------- удаление фона */
/*
 * BiRefNet 1024×1024 (onnx-community/BiRefNet-ONNX) прямо в браузере через
 * onnxruntime-web с WebGPU. Модель скачивается один раз по кнопке
 * («Дополнения» в хабе или «Убрать фон» у фото) и лежит в Cache Storage
 * (BG_CACHE). На WASM полная модель не помещается в 4 ГБ памяти движка
 * (std::bad_alloc), поэтому без WebGPU — только ссылка на Photoroom.
 * Видеокарта с shader-f16 получает fp16 (490 МБ), без неё — fp32 (973 МБ).
 * Вход: RGB 1024×1024, нормализация ImageNet; выход — логиты маски
 * 1×1×1024×1024 → сигмоида → альфа-канал фото в исходном размере.
 */
// 1.22 — последняя с JSEP (WebGPU на JS). В 1.31 новый WebGPU EP на C++ просит
// 10 storage-буферов на шейдер, а Safari/Mac дают 9 — «Too many storage buffers».
const ORT_URL = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
const BG_REPO = 'https://huggingface.co/onnx-community/BiRefNet-ONNX/resolve/534d3c82d3bb8b2f0867db6dfbc3a525b8e42f67/onnx/';
const BG_MODELS = {
  fp16: { file: 'model_fp16.onnx', size: 489666272, label: 'BiRefNet 1024 · fp16' },
  fp32: { file: 'model.onnx', size: 972666916, label: 'BiRefNet 1024 · fp32' },
};
const BG_CACHE = 'g24-models-v1';
const BG_SIZE = 1024;
const PHOTOROOM_URL = 'https://www.photoroom.com/ru/tools/background-remover';
const bg = { variant: null, session: null, loading: null, download: null, progress: 0, ort: null };

/* Какая версия модели подойдёт этому устройству: null — WebGPU нет. */
async function bgVariant() {
  if (bg.variant !== null) return bg.variant;
  let v = false;
  try {
    const a = navigator.gpu && await navigator.gpu.requestAdapter();
    if (a) v = a.features && a.features.has('shader-f16') ? 'fp16' : 'fp32';
  } catch { /* нет WebGPU */ }
  bg.variant = v;
  return v;
}

async function bgCached(variant) {
  if (!variant || !('caches' in window)) return null;
  try {
    const cache = await caches.open(BG_CACHE);
    return await cache.match(BG_REPO + BG_MODELS[variant].file);
  } catch { return null; }
}

/* Скачивает модель с прогрессом (onProgress(0…1)); можно прервать bgCancel(). */
async function bgDownload(onProgress) {
  const variant = await bgVariant();
  if (!variant) throw new Error('Нужен браузер с WebGPU');
  if (await bgCached(variant)) return;
  if (bg.download) return bg.download.promise;
  const ctrl = new AbortController();
  const job = { ctrl, listeners: new Set(onProgress ? [onProgress] : []) };
  bg.download = job;
  const tell = x => { bg.progress = x; job.listeners.forEach(f => f(x)); };
  job.promise = (async () => {
    const url = BG_REPO + BG_MODELS[variant].file;
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok || !res.body) throw new Error('Модель не скачалась (' + res.status + ')');
    const total = Number(res.headers.get('content-length')) || BG_MODELS[variant].size;
    const reader = res.body.getReader();
    const parts = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      tell(Math.min(got / total, 0.999));
    }
    const blob = new Blob(parts, { type: 'application/octet-stream' });
    parts.length = 0;
    const cache = await caches.open(BG_CACHE);
    await cache.put(url, new Response(blob, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(blob.size) } }));
    tell(1);
  })().finally(() => { bg.download = null; });
  return job.promise;
}

function bgCancel() { if (bg.download) bg.download.ctrl.abort(); }

async function bgDelete() {
  bg.session = null;
  bg.loading = null;
  try { await caches.delete(BG_CACHE); } catch { /* нет Cache Storage */ }
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = true; s.crossOrigin = 'anonymous';
    s.onload = resolve; s.onerror = () => reject(new Error('Не загрузилась библиотека ' + src));
    document.head.append(s);
  });
}

async function bgSession() {
  if (bg.session) return bg.session;
  if (bg.loading) return bg.loading;
  bg.loading = (async () => {
    const variant = await bgVariant();
    const cached = await bgCached(variant);
    if (!cached) throw new Error('Сначала скачайте модель');
    if (!window.ort) await loadScript(ORT_URL + 'ort.webgpu.min.js');
    const ort = window.ort;
    ort.env.wasm.wasmPaths = ORT_URL;
    ort.env.wasm.numThreads = 1;   // GitHub Pages без COOP/COEP — потоков всё равно нет
    // своё устройство с максимальными лимитами адаптера (по умолчанию WebGPU
    // даёт урезанные: 8 storage-буферов, 128 МБ на буфер — модели мало)
    try {
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      const lim = {};
      for (const k of ['maxStorageBuffersPerShaderStage', 'maxStorageBufferBindingSize', 'maxBufferSize',
        'maxComputeWorkgroupStorageSize', 'maxComputeInvocationsPerWorkgroup', 'maxComputeWorkgroupSizeX',
        'maxComputeWorkgroupSizeY', 'maxComputeWorkgroupSizeZ', 'maxComputeWorkgroupsPerDimension']) {
        if (adapter.limits[k]) lim[k] = adapter.limits[k];
      }
      const feats = ['shader-f16', 'timestamp-query'].filter(f => adapter.features.has(f));
      ort.env.webgpu.adapter = adapter;
      ort.env.webgpu.device = await adapter.requestDevice({ requiredLimits: lim, requiredFeatures: feats });
    } catch { /* пусть ORT создаст устройство сам */ }
    const buf = new Uint8Array(await cached.arrayBuffer());
    bg.session = await ort.InferenceSession.create(buf, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' });
    bg.ort = ort;
    return bg.session;
  })().catch(e => { bg.loading = null; throw e; });
  return bg.loading;
}

/* Картинка → canvas того же размера с прозрачным фоном. */
async function removeBackground(img) {
  const session = await bgSession();
  const ort = bg.ort;
  const [w, h] = mediaSize(img);
  const N = BG_SIZE * BG_SIZE;
  const inp = document.createElement('canvas');
  inp.width = inp.height = BG_SIZE;
  const ic = inp.getContext('2d', { willReadFrequently: true });
  ic.drawImage(img, 0, 0, BG_SIZE, BG_SIZE);
  const px = ic.getImageData(0, 0, BG_SIZE, BG_SIZE).data;
  const data = new Float32Array(3 * N);
  const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];
  for (let i = 0; i < N; i++) {
    for (let k = 0; k < 3; k++) data[k * N + i] = (px[i * 4 + k] / 255 - MEAN[k]) / STD[k];
  }
  freeCanvas(inp);
  const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', data, [1, 3, BG_SIZE, BG_SIZE]) });
  const t = out[session.outputNames[0]];
  const logits = t.data;
  const half = t.type === 'float16' && !(logits instanceof Float32Array);
  // маска 1024×1024 → в размер фото (сглаживание браузера) → альфа
  const mc = document.createElement('canvas');
  mc.width = mc.height = BG_SIZE;
  const mx = mc.getContext('2d');
  const mi = mx.createImageData(BG_SIZE, BG_SIZE);
  for (let i = 0; i < N; i++) {
    const v = half ? halfToFloat(logits[i]) : logits[i];
    mi.data[i * 4 + 3] = Math.round(255 / (1 + Math.exp(-v)));
  }
  mx.putImageData(mi, 0, 0);
  if (t.dispose) t.dispose();
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const cx = c.getContext('2d');
  cx.drawImage(mc, 0, 0, w, h);
  freeCanvas(mc);
  cx.globalCompositeOperation = 'source-in';
  cx.drawImage(img, 0, 0, w, h);
  return c;
}

function halfToFloat(h) {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
  if (!e) return s * m * Math.pow(2, -24);
  if (e === 31) return m ? NaN : s * Infinity;
  return s * Math.pow(2, e - 15) * (1 + m / 1024);
}

/* Кнопка «Убрать фон» у фото слайда. */
async function removeSlideBackground() {
  const slide = currentSlide();
  const m = slide && slideMedia(slide);
  if (!m || isVideoMedia(m)) return;
  const variant = await bgVariant();
  if (!variant) { openBgSheet(); return; }
  if (!(await bgCached(variant))) { openBgSheet(true); return; }
  const slideId = slide.id;
  say('Убираем фон… первый раз модель готовится дольше', 60000);
  try {
    const img = await decodeBlob(m.blob);
    const cut = await removeBackground(img);
    releaseImage(img);
    const blob = await canvasToBlob(cut, 'image/png');
    freeCanvas(cut);
    const file = new File([blob], 'cutout.png', { type: 'image/png' });
    const id = await importPhoto(file);
    const target = state.project && state.project.slides.find(x => x.id === slideId);
    if (!target || !target.photo) return;
    pushUndo();
    target.photo = Object.assign({}, target.photo, { id });
    delete target.photo.adj;
    commit({ panel: true });
    say('Фон убран');
    track('bg_removed');
  } catch (e) {
    captureError(e, 'удаление фона', { toast: false });
    say('Не получилось убрать фон: ' + ((e && e.message) || e), 6000);
  }
}

function bgSizeText(variant) {
  return Math.round(BG_MODELS[variant].size / 1048576) + ' МБ';
}

/* Окно «Удаление фона»: скачать / удалить модель, ссылка на Photoroom. */
async function openBgSheet(thenRemove = false) {
  const body = h('div', { class: 'bg-sheet' });
  openSheet('Удаление фона', body);
  const variant = await bgVariant();
  const link = h('a', { class: 'btn btn-outline btn-sm', href: PHOTOROOM_URL, target: '_blank', rel: 'noopener' },
    iconSpan('arrow-up-right'), 'Photoroom — онлайн');
  if (!variant) {
    body.replaceChildren(
      h('p', { text: 'Модель BiRefNet работает на видеокарте через WebGPU, а этот браузер его не поддерживает.' }),
      h('p', { class: 'field-hint', text: 'Подойдут Chrome или Edge на компьютере и Android, Safari 26 на iPhone и Mac. Пока можно убрать фон онлайн и загрузить PNG.' }),
      link);
    return;
  }
  const status = h('p', { class: 'field-hint' });
  const bar = h('div', { class: 'progress' }, h('div'));
  const actions = h('div', { class: 'bg-actions' });
  const paint = async () => {
    const have = Boolean(await bgCached(variant));
    const busy = Boolean(bg.download);
    bar.hidden = !busy;
    bar.firstChild.style.width = Math.round(bg.progress * 100) + '%';
    status.textContent = have ? 'Модель скачана и хранится в этом браузере.'
      : busy ? 'Скачивается… ' + Math.round(bg.progress * 100) + '% из ' + bgSizeText(variant)
      : 'Скачивается один раз, ' + bgSizeText(variant) + '. Дальше работает без интернета.';
    actions.replaceChildren(...[
      !have && !busy ? btn('btn btn-primary btn-sm', 'download-simple', 'Скачать модель', start) : null,
      busy ? btn('btn btn-ghost btn-sm', 'x', 'Отменить', () => bgCancel()) : null,
      have && thenRemove ? btn('btn btn-primary btn-sm', 'magic-wand', 'Убрать фон', () => { closeSheet(); removeSlideBackground(); }) : null,
      have ? btn('btn btn-ghost btn-sm', 'trash', 'Удалить модель', async () => { await bgDelete(); paint(); }) : null,
      link].filter(Boolean));
  };
  const start = () => {
    bgDownload(() => { if (body.isConnected) paint(); })
      .then(() => { say('Модель скачана'); if (body.isConnected) paint(); })
      .catch(e => { if (e && e.name === 'AbortError') say('Загрузка отменена'); else say((e && e.message) || 'Не получилось скачать модель', 5000); if (body.isConnected) paint(); });
    setTimeout(paint, 50);
  };
  if (bg.download) bg.download.listeners.add(() => { if (body.isConnected) paint(); });
  body.replaceChildren(
    h('div', { class: 'bg-model' }, h('b', { text: BG_MODELS[variant].label }),
      h('span', { class: 'field-hint', text: 'Вырезает человека или предмет, фон становится прозрачным. Фото не уходит в интернет.' })),
    status, bar, actions);
  paint();
}

/* ------------------------------------------------- главный экран (хаб) */
/*
 * Одна ссылка на все конструкторы. Пока работает только «Город 24»,
 * остальные плитки — заглушки («Скоро»). Логотипы проектов берём из
 * BUNDLED_PARTNERS (brand/partners/, белые версии). Вход в Город 24
 * пишет #gorod24 в адрес: ссылку можно сохранить, «Назад» в браузере
 * и на Android возвращает в хаб.
 */
const NAV_PROJECTS = ['gorod24', 'weproject', 'wesport', 'vacancy', 'thetech'];
const SITE_LINKS = [
  { name: 'Picta.cc', desc: 'Фотосток', url: 'https://picta.cc' },
  { name: 'Atlas', desc: 'Сборник креатора', url: 'https://atlas.ehroz.pro' },
  { name: 'Photoroom', desc: 'Удалить фон', url: 'https://www.photoroom.com/ru/tools/background-remover' },
  { name: 'Брендбук', desc: 'WE media group', url: 'https://wemedia-group-branding.picta.cc/' },
];
/* EduBridge — тоже конструктор, но на своём домене. */
const EDUBRIDGE_URL = 'https://edubridge.picta.cc';
function projectByHash(hash) {
  return Object.keys(PROJECTS).find(id => PROJECTS[id].hash === hash) || null;
}

function partnerSrc(id) {
  const p = (typeof BUNDLED_PARTNERS !== 'undefined' ? BUNDLED_PARTNERS : []).find(x => x.id === id);
  return p ? p.src : null;
}

/* Картинка-маска: белый логотип красится цветом текста (тема, выбранный пункт). */
function maskLogo(src, cls) {
  const n = h('span', { class: 'nav-logo ' + cls, 'aria-hidden': 'true' });
  n.style.setProperty('--logo', `url("${src}")`);
  return n;
}

function navMark(id, wide) {
  if (id === 'gorod24') return logoMaskUrl ? maskLogo(logoMaskUrl, 'gorod') : h('span', { class: 'nav-word', text: '24' });
  if (id === 'weproject') { const src = partnerSrc('weproject-media'); if (src) return maskLogo(src, 'we'); }
  if (id === 'thetech') { const src = partnerSrc('thetech-stacked'); if (src) return maskLogo(src, 'tech'); }
  return h('span', { class: 'nav-word', text: id === 'wesport' ? 'WE SPORT' : id === 'vacancy' ? (wide ? 'ВАКАНСИИ ЦА' : 'ВАКАНСИИ') : PROJECTS[id].name });
}

function renderNav() {
  if (!el.tabBar) return;
  const item = (id, wide) => h('button', { type: 'button', class: 'nav-item' + (id === state.hubProject ? ' on' : ''),
    'aria-label': PROJECTS[id].name, title: PROJECTS[id].name, 'aria-current': id === state.hubProject ? 'page' : null,
    onclick: () => openProjectHome(id) }, navMark(id, wide));
  // телефон: значок в «пилюле» и подпись под ним
  el.tabBar.replaceChildren(...NAV_PROJECTS.map(id => {
    const b = item(id, false);
    const mark = id === 'wesport' ? iconSpan('soccer-ball') : id === 'vacancy' ? iconSpan('briefcase') : b.firstChild;
    b.replaceChildren(h('span', { class: 'nav-pill' }, mark),
      h('span', { class: 'nav-label', text: id === 'vacancy' ? 'Вакансии' : PROJECTS[id].name }));
    return b;
  }));
  // компьютер: значок и название в строке; ссылки на сервисы — в «Инструментах»
  const icons = { wesport: 'soccer-ball', vacancy: 'briefcase' };
  const row = (node, ico, label) => {
    node.replaceChildren(h('span', { class: 'nav-ico' }, ico), h('span', { class: 'nav-label', text: label }));
    return node;
  };
  el.sideProjects.replaceChildren(...NAV_PROJECTS.map(id =>
    row(item(id, true), icons[id] ? iconSpan(icons[id]) : navMark(id, true), PROJECTS[id].name)),
    (() => {
      const a = row(h('a', { class: 'nav-item', href: EDUBRIDGE_URL, target: '_blank', rel: 'noopener', 'aria-label': 'EduBridge' }),
        iconSpan('school'), 'EduBridge');
      a.append(iconSpan('arrow-up-right'));
      return a;
    })());
}

function setHash(hash, push) {
  const url = location.pathname + location.search + hash;
  if ((location.hash || '') === hash) return;
  try { history[push ? 'pushState' : 'replaceState'](null, '', url); } catch { /* file:// и т.п. */ }
}

function showScreen(name) {
  el.home.hidden = name !== 'home';
  el.editor.hidden = name !== 'editor';
}

function openProjectHome(id) {
  state.hubProject = PROJECTS[id] ? id : 'gorod24';
  state.allSports = false;
  savePrefs();
  track('project_home', { project: state.hubProject });
  setHash(PROJECTS[state.hubProject].hash, true);
  showHome();
}

/* ------------------------------------------- меню «Ещё», профиль, настройки */

/* Строка списка в шторке и в меню профиля: кнопка или ссылка наружу. */
function menuRow(icon, label, { onclick, url, note, badge } = {}) {
  const row = url ? h('a', { class: 'menu-row', href: url, target: '_blank', rel: 'noopener' })
    : h('button', { type: 'button', class: 'menu-row', onclick });
  row.append(...[icon ? iconSpan(icon) : null, h('span', { class: 'grow', text: label }),
    note ? h('span', { class: 'menu-note', text: note }) : null,
    badge ? h('span', { class: 'adm-badge', text: String(badge) }) : null,
    url ? iconSpan('arrow-up-right') : null].filter(Boolean));
  return row;
}

function accountRows(after = () => {}) {
  const admin = auth.me && auth.me.admin;
  const b = auth.badge || {};
  const n = (b.requests || 0) + (b.errors || 0) + (b.feedback || 0);
  const dark = isDarkActive();
  return [
    admin ? menuRow('users', 'Админка', { badge: n, onclick: () => { after(); closeSheet(); openAdmin(); } }) : null,
    menuRow(dark ? 'sun' : 'moon', dark ? 'Светлая тема' : 'Тёмная тема', { onclick: () => { toggleTheme(); after(true); } }),
    menuRow('magic-wand', 'Удаление фона', { onclick: () => { after(); openBgSheet(); } }),
    menuRow('gear-six', 'Настройки и аккаунт', { onclick: () => { after(); openSettings(); } }),
  ];
}

function openMoreSheet() {
  openSheet('Ещё', h('div', { class: 'menu' },
    h('div', { class: 'menu-group' }, menuRow(null, 'EduBridge', { url: EDUBRIDGE_URL })),
    h('div', { class: 'menu-group' }, accountRows(again => { if (again) openMoreSheet(); }))));
}

function closeProfileMenu() {
  const m = document.getElementById('profileMenu');
  if (m) m.remove();
  el.btnProfile.classList.remove('on');
  el.btnProfile.setAttribute('aria-expanded', 'false');
}

function toggleProfileMenu() {
  if (document.getElementById('profileMenu')) { closeProfileMenu(); return; }
  const menu = h('div', { class: 'profile-menu', id: 'profileMenu' }, accountRows(closeProfileMenu).filter(Boolean));
  el.btnProfile.before(menu);
  el.btnProfile.classList.add('on');
  el.btnProfile.setAttribute('aria-expanded', 'true');
}

function openSettings() {
  const install = () => {
    closeSheet();
    if (deferredInstallPrompt) { deferredInstallPrompt.prompt(); deferredInstallPrompt = null; return; }
    if (isStandaloneDisplay()) say('Конструктор уже установлен');
    else showInstallBanner(isIosDevice() ? 'ios' : 'android');
  };
  openSheet('Настройки и аккаунт', h('div', { class: 'menu' },
    h('div', { class: 'menu-group' },
      menuRow('file-arrow-up', 'Открыть проект из файла', { onclick: () => { closeSheet(); importProjectFile(); } }),
      menuRow('upload-simple', 'Установить на телефон', { onclick: install }),
      menuRow('question', 'Как пользоваться', { onclick: openHelp })),
    h('div', { class: 'menu-group' },
      // аккаунт и список доступа — src/auth.js
      menuRow('info', 'Идея или проблема', { onclick: () => openFeedback('idea') }),
      menuRow('sign-out', 'Выйти', { onclick: () => { closeSheet(); confirmSignOut(); } })),
    uiSwitchGroup(),
    auth.me && auth.me.email ? h('p', { class: 'sheet-note', text: 'Вы вошли как ' + auth.me.email }) : null));
}

/* ------------------------------------------------------------ стартовый */

function projectDrafts() {
  return readDrafts().filter(d => rubricProject(RUBRIC_BY_ID[d.data.rubric] || RUBRICS[0]) === state.hubProject);
}

/* «4 слайда, 14:20» / «Сторис, вчера» / «18 декабря» */
function draftMeta(d) {
  const n = (d.data.slides || []).length;
  const date = new Date(d.updatedAt || Date.now());
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(new Date()) - day(date)) / 86400000);
  const when = ago === 0 ? date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
    : ago === 1 ? 'вчера' : date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  const what = n > 1 ? `${n} ${pluralRu(n, 'слайд', 'слайда', 'слайдов')}` : (RUBRIC_BY_ID[d.data.rubric] || {}).name;
  return (what ? what + ', ' : '') + when;
}

function draftCard(d) {
  const canvas = h('canvas');
  const card = h('div', { class: 'draft-card', role: 'button', tabindex: '0', onclick: () => { closeSheet(); openDraft(d.id); },
    onkeydown: e => { if (e.key === 'Enter') { closeSheet(); openDraft(d.id); } } },
    h('span', { class: 'draft-thumb' }, canvas),
    h('div', { class: 'draft-name', text: d.name || 'Без названия' }),
    h('div', { class: 'draft-meta', text: draftMeta(d) }));
    const first = normalizeSlides(d.data.slides)[0];
    if (first) {
      const L = layoutOf(first);
      if (L.W / L.H > 1.3) card.classList.add('wide');
      canvas.style.aspectRatio = `${L.W} / ${L.H}`;
      const paint = (photo, cells) => {
        const width = 200;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = width * dpr;
        canvas.height = Math.round(width * dpr * L.H / L.W);
        const ctx = canvas.getContext('2d');
        const k = canvas.width / L.W;
        ctx.setTransform(k, 0, 0, k, 0, 0);
        renderSlide(ctx, first, { assets, photo, transform: first.photo || {}, ghost: true, k, cardNo: 1, cells });
      };
      paint(null);
      if (L.collage) {
        // коллаж: все ячейки первого слайда
        const list = cellList(first).slice(0, collageCells(first, L).length);
        Promise.all(list.map(async p => {
          if (!p) return { photo: null, transform: {} };
          try {
            const blob = await idbGet(d.id + '/' + p.id);
            if (!(blob instanceof Blob) || /^video\//.test(blob.type)) return { photo: null, transform: p };
            const img = await decodeBlob(blob); const small = downscale(img, 600); releaseImage(img);
            const a = photoAdj(first, p);
            return { photo: a ? adjustImage(small, a) : small, transform: p };
          } catch { return { photo: null, transform: p }; }
        })).then(cells => paint(null, cells));
      } else if (first.photo) {
        idbGet(d.id + '/' + first.photo.id).then(async blob => {
          if (!(blob instanceof Blob)) return;
          try {
            if (/^video\//.test(blob.type)) {
              const vm = await createVideoMedia(blob);
              await seekVideo(vm.prev, Number(first.photo.start) || 0);
              const small = downscale(vm.prev, 600);
              releaseVideo(vm.prev);
              paint(small);
              return;
            }
            const img = await decodeBlob(blob); const small = downscale(img, 600); releaseImage(img);
            const a = photoAdj(first);
            paint(a ? adjustImage(small, a) : small);
          } catch { /* без фото */ }
        });
      }
    }
  return card;
}

/* «Все N»: все черновики проекта списком, здесь же удаление. */
function openDraftsSheet() {
  const drafts = projectDrafts();
  if (!drafts.length) { closeSheet(); return; }
  openSheet('Черновики', h('div', {},
    h('div', { class: 'drafts-grid' }, drafts.map(d => {
      const card = draftCard(d);
      card.append(h('button', { type: 'button', class: 'draft-del', title: 'Удалить черновик', 'aria-label': 'Удалить черновик', icon: 'trash',
        onclick: async e => { e.stopPropagation(); if (await deleteDraft(d.id)) openDraftsSheet(); } }));
      return card;
    })),
    h('p', { class: 'sheet-note', text: 'Черновики и фото хранятся в этом браузере.' })));
}

/* Миниатюра слайда рубрики, залитая в рамку плитки. */
function rubricArt(layoutId, cls, photo) {
  const L = LAYOUTS[layoutId];
  const c = layoutPreview(L.id, 150, photo);
  c.style.aspectRatio = `${L.W} / ${L.H}`;
  c.className = L.W / L.H > 0.8 ? 'fill-h' : 'fill-w';
  return h('span', { class: cls }, c);
}

/* Цвета плиток рубрик (RGB — прозрачность задаёт стиль, годится для обеих тем). */
const TILE_COLORS = ['#E3EBFA', '#E8DEF8', '#FBE4E2', '#E2F1E6', '#EEE6F8', '#DFF0F2', '#FAE7D9', '#E8EAF0', '#F6E3EE', '#DDEBFB'];
const TILE_TINTS = ['31,95,168', '111,66,193', '186,60,48', '46,125,50', '123,82,190', '0,121,128', '200,100,20', '90,95,110', '178,58,120', '40,110,200'];

/* Плитка вида спорта: квадратик цвета, название и миниатюра карточки. */
function sportTile(p) {
  const slide = newSlide('ws-post');
  Object.assign(slide.fields, { word: p.word, tag: p.label });
  slide.opts.sport = p.id;
  const c = h('canvas');
  // ghostAlpha здесь не нужен: слово и плашка уже заполнены
  requestAnimationFrame(async () => paintSlide(c, slide, -1, 160, { photo: (await previewExtra(slide, 'sport-' + p.id)).photo }));
  return h('button', { type: 'button', class: 'sport-tile', style: `--tint:${hexRgb(p.color)}`, onclick: () => createSport(p.id) },
    h('span', { class: 'sport-name' }, h('span', { class: 'sport-dot', style: `background:${p.color}` }), p.label.replace('\n', ' ')), c);
}
function hexRgb(hex) { return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) || 0).join(','); }

/* Инструменты — на главном экране каждого проекта. */
function renderTools() {
  el.toolsGrid.replaceChildren(...SITE_LINKS.map(l =>
    h('a', { class: 'tool-card', href: l.url, target: '_blank', rel: 'noopener' },
      h('span', { class: 'tool-text' }, h('b', { text: l.name }), h('small', { text: l.desc })), iconSpan('arrow-up-right'))));
}

/* WE Sport: сразу проект с выбранным видом спорта. */
function createSport(id) {
  createProject('wesport');
  setSport(id);
  state.undo = [];
  syncUndoButtons();
}

function renderStart() {
  const id = state.hubProject;
  const rubrics = RUBRICS.filter(r => rubricProject(r) === id);
  el.startSection.hidden = !rubrics.length;
  el.btnMagic.hidden = !(PROJECTS[id] || {}).magic;
  const sport = id === 'wesport';
  const big = !sport && rubrics.length > 0 && rubrics.length <= 2;
  el.rubricGrid.className = 'rubric-grid' + (sport ? ' sports' : big ? ' big' : '');
  if (sport) {
    const list = state.allSports ? SPORT_PRESETS : SPORT_PRESETS.slice(0, 10);
    el.rubricGrid.replaceChildren(...list.map(sportTile),
      h('button', { type: 'button', class: 'link-btn sports-all', text: state.allSports ? 'Свернуть' : `Все ${SPORT_PRESETS.length} вида спорта`,
        onclick: () => { state.allSports = !state.allSports; renderStart(); } }));
    return;
  }
  el.rubricGrid.replaceChildren(...rubrics.map(r => h('button', { type: 'button', class: 'rubric-tile', title: r.desc,
    style: `--tint:${TILE_TINTS[RUBRICS.indexOf(r) % TILE_TINTS.length]};--tile:${TILE_COLORS[RUBRICS.indexOf(r) % TILE_COLORS.length]}`, onclick: () => createProject(r.id) },
    h('span', { class: 'rubric-name', text: r.name }),
    h('span', { class: 'rubric-previews' }, r.slides.slice(0, 2).map((id, i) => rubricArt(id, 'rubric-art', (RUBRIC_PREVIEW[r.id] || [])[i]))))));
}

function renderHome() {
  const proj = PROJECTS[state.hubProject] || PROJECTS.gorod24;
  closeProfileMenu();
  el.homeName.textContent = proj.name;
  renderNav();
  // шрифты
  const missing = state.hubProject === 'gorod24' ? missingFonts() : [];
  el.fontNoteHome.hidden = !missing.length;
  if (missing.length) {
    el.fontNoteHome.replaceChildren(
      iconSpan('info'),
      h('div', {},
        h('div', {}, h('b', { text: 'Нет шрифтов макета: ' + missing.join(', ') + '. ' }),
          'Пока слайды рисуются похожими запасными шрифтами. Загрузите файлы шрифтов — они сохранятся в этом браузере.'),
        h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
          missing.includes('Bravo Pro') ? btn('btn btn-sm btn-outline', 'upload-simple', 'Bravo Pro', () => pickBrandFile('title')) : null,
          missing.includes('Nauryz Red Keds') ? btn('btn btn-sm btn-outline', 'upload-simple', 'Nauryz Red Keds', () => pickBrandFile('display')) : null)));
  }

  const drafts = projectDrafts();
  el.draftsSection.hidden = !drafts.length;
  el.btnAllDrafts.replaceChildren(document.createTextNode(`Все ${drafts.length}`), iconSpan('caret-right'));
  el.draftsRow.replaceChildren(...drafts.slice(0, 8).map(draftCard));

  const hasRubrics = RUBRICS.some(r => rubricProject(r) === state.hubProject);
  el.firstRun.hidden = Boolean(drafts.length);
  el.firstRun.replaceChildren(h('b', { text: hasRubrics ? 'Здесь появятся ваши посты' : 'Макетов пока нет' }),
    h('span', { text: hasRubrics ? 'Выберите рубрику ниже. Черновик сохраняется сам — тексты и фото остаются в этом браузере.'
      : `Когда они появятся, здесь можно будет собрать пост для ${proj.name}.` }));
  renderStart();
  renderTools();
}

function showHome() {
  stopPlayback();
  if (state.project) {
    saveProject();
    const keep = new Set(state.project.slides.flatMap(slidePhotoIds));
    deleteProjectMedia(state.project.id, keep);
  }
  closeSheet();
  ribbonReset(true);
  state.quick = null;
  el.editor.classList.remove('quick');
  state.screen = 'home';
  state.project = null;
  freeMedia();
  showScreen('home');
  setHash(PROJECTS[state.hubProject].hash, false);
  document.body.classList.remove('editing');
  renderHome();
  window.scrollTo(0, 0);
}

function showEditor() {
  state.screen = 'editor';
  hideInstallBanner();
  showScreen('editor');
  document.body.classList.add('editing');
  refreshEditor(true);
  // один раз: текст можно править нажатием прямо на превью
  if (!isWide() && !readJson(STORE_HINT_TAP, false) && !(currentSlide() && layoutOf(currentSlide()).collage)) {
    writeJson(STORE_HINT_TAP, true);
    setTimeout(() => say('Нажмите на текст на превью — его можно править прямо там', 4800), 600);
  }
}

function refreshEditor(structure = true) {
  if (!state.project) return;
  el.docName.value = state.project.name;
  el.backLabel.textContent = (PROJECTS[state.hubProject] || PROJECTS.gorod24).name;
  if (structure) renderSlidesList();
  else syncSlideSelection(false);
  renderPanel();
  syncUndoButtons();
  scheduleRender();
}

/* ------------------------------------------------ телефон: клавиатура */
/*
 * Высота редактора = видимая область (visualViewport), а не окно: иначе
 * на iPhone открытая клавиатура уводит превью за верх экрана. Пока в поле
 * печатают, превью уменьшается и лента прячется (.typing).
 */
function syncViewport() {
  const vv = window.visualViewport;
  const root = document.documentElement.style;
  root.setProperty('--app-h', (vv ? vv.height : window.innerHeight) + 'px');
  root.setProperty('--app-top', (vv && !isWide() ? vv.offsetTop : 0) + 'px');
}

function isEditable(node) {
  return node && (node.tagName === 'TEXTAREA' ||
    (node.tagName === 'INPUT' && /^(text|search|number|)$/.test(node.type || '')) || node.isContentEditable);
}

let typingTimer = null;
function wireTyping() {
  // рамка редактируемого текста на превью следует за фокусом
  el.panel.addEventListener('focusin', () => scheduleRender());
  el.panel.addEventListener('focusout', () => setTimeout(scheduleRender, 140));
  el.panel.addEventListener('focusin', e => {
    if (isWide() || !isEditable(e.target)) return;
    clearTimeout(typingTimer);
    el.editor.classList.add('typing');
    // поле целиком, с подписью: у полей с форматированием там кнопки «Ж» / «К»
    const target = e.target.closest('.field') || e.target;
    setTimeout(() => target.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 300);
  });
  el.panel.addEventListener('focusout', () => {
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => {
      if (!isEditable(document.activeElement)) el.editor.classList.remove('typing');
    }, 120);
  });
}

/* --------------------------------------------------------------- события */

function wireEvents() {
  paintIcons();
  el.btnMagic.addEventListener('click', openMagicSheet);
  el.btnMore.addEventListener('click', openMoreSheet);
  el.btnProfile.addEventListener('click', toggleProfileMenu);
  el.btnAllDrafts.addEventListener('click', openDraftsSheet);
  document.addEventListener('pointerdown', e => {
    if (e.target.closest && !e.target.closest('#profileMenu, #btnProfile')) closeProfileMenu();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeProfileMenu(); });
  document.getElementById('btnHome').addEventListener('click', () => { if (!ribbonBack()) showHome(); });
  // «Назад» браузера / Android и ссылки вида #weproject
  window.addEventListener('popstate', () => {
    const id = projectByHash(location.hash) || 'gorod24';
    if (state.screen === 'home') { state.hubProject = id; renderHome(); }
    else if (id !== state.hubProject) { state.hubProject = id; showHome(); }
  });
  document.getElementById('btnExport').addEventListener('click', openExportSheet);
  el.btnUndo.addEventListener('click', undo);
  el.btnRedo.addEventListener('click', redo);
  el.btnPrev.addEventListener('click', () => selectSlide(state.current - 1));
  el.btnNext.addEventListener('click', () => selectSlide(state.current + 1));
  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => setTab(t.dataset.tab)));
  document.getElementById('sheetClose').addEventListener('click', closeSheet);
  document.getElementById('sheetBackdrop').addEventListener('click', closeSheet);

  el.docName.addEventListener('input', () => {
    if (!state.project) return;
    state.project.name = el.docName.value;
    state.project.nameAuto = false;
    scheduleSave();
  });
  el.docName.addEventListener('change', () => {
    if (state.project && !el.docName.value.trim()) {
      state.project.nameAuto = true;
      state.project.name = autoName(state.project);
      el.docName.value = state.project.name;
      scheduleSave();
    }
  });
  el.docName.addEventListener('keydown', e => { if (e.key === 'Enter') el.docName.blur(); });

  wireStage();
  wireRibbon();
  wireTyping();
  wireViewer();
  // iOS Safari: щипок на превью — масштаб фото, а не страницы
  ['gesturestart', 'gesturechange'].forEach(t => el.stage.addEventListener(t, e => e.preventDefault()));

  document.addEventListener('keydown', e => {
    if (e.key === 'Tab') {
      if (!el.sheet.hidden) { trapTab(e, el.sheet.querySelector('.sheet-card')); return; }
      if (!viewer.el.hidden) { trapTab(e, viewer.el); return; }
    }
    if (e.key === 'Escape') {
      if (!el.sheet.hidden) { closeSheet(); e.preventDefault(); }
      else if (!viewer.el.hidden) { closeViewer(); e.preventDefault(); }
      return;
    }
    if (!viewer.el.hidden) {
      if (viewer.track && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        const i = clamp(viewerIndex() + (e.key === 'ArrowRight' ? 1 : -1), 0, viewer.track.children.length - 1);
        viewer.track.scrollTo({ left: i * viewer.track.clientWidth, behavior: 'smooth' });
      }
      return;
    }
    if (state.screen !== 'editor' || !el.sheet.hidden) return;
    const mod = e.metaKey || e.ctrlKey;
    const typing = isEditable(e.target);
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); openExportSheet(); return; }
    if (mod && !typing && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && !typing && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    // стрелки нужны самим ползункам и полям — листаем, только если фокус не в них
    if (typing || (e.target.closest && e.target.closest('input, select, textarea, [role="radiogroup"]'))) return;
    if (e.key === 'PageDown' || e.key === 'ArrowRight') { e.preventDefault(); selectSlide(state.current + 1); }
    if (e.key === 'PageUp' || e.key === 'ArrowLeft') { e.preventDefault(); selectSlide(state.current - 1); }
  });

  // «Ж» / «К» у поля с форматированием подсвечиваются по месту курсора
  document.addEventListener('selectionchange', syncFmtButtons);

  // ⌘V с картинкой — фото на текущий слайд
  document.addEventListener('paste', e => {
    if (state.screen !== 'editor') return;
    const cd = e.clipboardData;
    // в поле вставляют текст: Word и др. кладут в буфер ещё и картинку текста — это не фото
    if (cd && isEditable(e.target) && (cd.getData('text/plain') || '').trim()) return;
    const files = [...(cd && cd.files || [])].filter(f => /^image\//.test(f.type));
    if (!files.length) return;
    e.preventDefault();
    addPhotos(files, state.current);
  });

  // перетаскивание файлов в окно
  let dragDepth = 0;
  const hasFiles = e => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  window.addEventListener('dragenter', e => {
    if (state.screen !== 'editor' || !hasFiles(e)) return;
    dragDepth++;
    el.dropHint.hidden = false;
  });
  window.addEventListener('dragleave', e => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) hideDropHint();
  });
  window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', e => {
    dragDepth = 0;
    hideDropHint();
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (state.screen === 'editor' && e.dataTransfer.files.length) addPhotos(e.dataTransfer.files, state.current);
  });

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncViewport);
    window.visualViewport.addEventListener('scroll', syncViewport);
  }
  document.addEventListener('focusin', scheduleFmtDock);
  document.addEventListener('focusout', () => setTimeout(scheduleFmtDock, 60));
  window.addEventListener('resize', () => { syncViewport(); scheduleRender(); });
  const wideQuery = window.matchMedia('(min-width: 900px)');
  const onWide = () => { if (state.screen === 'editor') refreshEditor(true); };
  if (wideQuery.addEventListener) wideQuery.addEventListener('change', onWide);
  else if (wideQuery.addListener) wideQuery.addListener(onWide);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      stopPlayback();
      if (state.project) saveProject();
      rememberOpen();
    }
  });
  window.addEventListener('pagehide', () => { if (state.project) saveProject(); rememberOpen(); });
  window.addEventListener('beforeunload', e => {
    if (state.project) saveProject();
    // фото без IndexedDB после перезагрузки пропадут — переспросим
    if (!state.idbOk && media.size) { e.preventDefault(); e.returnValue = ''; }
  });
}

async function start() {
  syncViewport();
  loadPrefs();
  wireEvents();
  wireInstallBanner();
  openDb();
  await Promise.all([loadFonts(), loadBrand()]);
  // по ссылке — нужный проект, иначе тот, что был открыт в прошлый раз
  state.hubProject = projectByHash(location.hash) || state.hubProject;
  showHome();
  reopenLast();
  keepStorage();
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('service-worker.js').catch(() => { /* офлайна не будет — не страшно */ });
  }
}

// старт — в конце src/auth.js, только после проверки доступа
