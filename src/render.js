/*
 * Отрисовка слайдов «Город 24» на Canvas.
 *
 * Все размеры — в единицах макета Figma (пост 1440×1800, рилс 1080×1920)
 * и сняты с него один в один. Масштаб до реального размера картинки
 * задаётся снаружи через ctx.setTransform, поэтому переносы строк в превью
 * и в экспорте одинаковые.
 *
 * Координата «top» у текста — это верх прописных букв, а не верх строки:
 * в макете у всех текстов включён text-box-trim (cap height → baseline),
 * так что в Figma y текстового блока — это ровно линия прописных. Здесь
 * так же: baseline первой строки = top + высота прописных (capRatio).
 *
 * LAYOUTS — единственный источник правды для каждого макета: какие поля,
 * есть ли фото, стрелка, затемнение и сама функция отрисовки. Никаких
 * пиксельных значений вёрстки вне этого файла быть не должно.
 */

/* ------------------------------------------------------------- шрифты */

// Пользовательский шрифт (загружен в «Настройках») идёт первым, за ним
// вшитый при сборке. Букв, которых в нём нет (таджикские ҷ ӣ ӯ ҳ и т. п.,
// см. FONT_MISSING), берутся из Inter — одинаково на любом телефоне, а не
// системным шрифтом. Если ничего не загрузилось — системный sans-serif.
const FONT_FAMILY = {
  title: "'G24TitleUser', 'G24Title', 'G24Body', sans-serif",      // Bravo Pro
  display: "'G24DisplayUser', 'G24Display', 'G24Body', sans-serif", // Nauryz Red Keds
  body: "'G24Body', sans-serif",                        // Inter
  accent: "'G24Accent', 'G24Body', sans-serif",         // Raleway (WE project)
  // WE Sport (телеграм @wesportmedia)
  sport: "'G24Sport', 'G24Body', sans-serif",            // Bebas Neue Cyrillic
  sportLabel: "'G24SportLabel', 'G24Body', sans-serif",   // Unbounded Black
};

// Высота прописных в долях кегля — по макету (высоты текстовых блоков
// с text-box-trim): Bravo Pro 150px → 105, Nauryz 115px → 82, Inter 60px → 44.
// Реальная высота меряется в браузере (capRatio), эти числа — запас на
// случай, если measureText не отдаёт actualBoundingBoxAscent.
const CAP_DEFAULT = { title: 0.70, display: 0.713, body: 0.727, sport: 0.70, sportLabel: 0.75, accent: 0.71 };

// Сжатие по горизонтали для запасных шрифтов. Bravo Pro очень узкий, и
// запасной Oswald без сжатия ломал бы строки совсем не так, как в макете.
// Пока настоящий шрифт не добавлен, app.js ставит сюда < 1; с настоящим
// шрифтом всегда 1.
const FONT_STRETCH = { title: 1, display: 1, body: 1, sport: 1, sportLabel: 1, accent: 1 };
const INTER_LEAD = 1.21;   // «normal» межстрочный у Inter в Figma

const WHITE = '#ffffff';
// Фирменный кремовый: по переключателю «Фирменный цвет» им красятся светлый
// текст и стрелки на тёмных слайдах, плашки и белый фон карточек.
// Логотип остаётся белым/чёрным, как в макете.
const BRAND_CREAM = '#FEF3BD';

function brandTone(slide) { return Boolean(slide && slide.opts && slide.opts.tone === 'brand'); }
/* Светлый текст и стрелка поверх фото. */
/* Новогоднее оформление (slide.opts.theme === 'ny', макеты с `ny: true`):
   ветки, шар с бантом, звёзды и лента — прозрачные PNG из brand/ny-*.png. */
const NY_TOP = { x: 0, y: 0, w: 720, h: 340 };
const NY_BOTTOM = { x: 380, y: 1560, w: 1060, h: 240 };
function nyTheme(slide) { return Boolean(slide && slide.opts && slide.opts.theme === 'ny'); }
function drawNewYear(ctx, env) {
  const a = env.assets;
  if (a.nyTop) ctx.drawImage(a.nyTop, NY_TOP.x, NY_TOP.y, NY_TOP.w, NY_TOP.h);
  if (a.nyBottom) ctx.drawImage(a.nyBottom, NY_BOTTOM.x, NY_BOTTOM.y, NY_BOTTOM.w, NY_BOTTOM.h);
}

function ink(slide) { return brandTone(slide) ? brandColor(slide) : WHITE; }
/* Плашки и белый фон карточек (текст на них остаётся чёрным). */
function paper(slide) { return brandTone(slide) ? brandColor(slide) : WHITE; }
/* Фирменный цвет слайда: свой (opts.toneColor, «#rrggbb») или кремовый. */
function brandColor(slide) {
  const c = slide && slide.opts && slide.opts.toneColor;
  return typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : BRAND_CREAM;
}
const BLACK = '#000000';
const EVENT_RED = '#700004';

const capCache = new Map();
function resetCapCache() { capCache.clear(); }

function capRatio(ctx, font) {
  if (capCache.has(font)) return capCache.get(font);
  let ratio = CAP_DEFAULT[font];
  ctx.save();
  ctx.font = `400 100px ${FONT_FAMILY[font]}`;
  const m = ctx.measureText('НHЕ');
  ctx.restore();
  if (m && typeof m.actualBoundingBoxAscent === 'number' && m.actualBoundingBoxAscent > 20) {
    ratio = m.actualBoundingBoxAscent / 100;
  }
  capCache.set(font, ratio);
  return ratio;
}

/* ---------------------------------------------------- текст: перенос */

const HAS_LETTER_SPACING = typeof CanvasRenderingContext2D !== 'undefined' &&
  'letterSpacing' in CanvasRenderingContext2D.prototype;

/*
 * Короткие служебные слова не должны оставаться в конце строки —
 * такое слово переносится вместе со следующим.
 */
const GLUE_WORDS = new Set([
  'в', 'во', 'на', 'к', 'ко', 'с', 'со', 'у', 'о', 'об', 'обо', 'от', 'ото',
  'до', 'из', 'изо', 'за', 'по', 'под', 'над', 'при', 'про', 'для', 'без',
  'не', 'ни', 'и', 'а', 'но', 'да', 'же', 'ли', 'бы', 'то', 'как', 'что',
  'или', 'их', 'его', 'её', 'ее', 'мы', 'вы', 'он', 'она', 'они', 'я',
  'a', 'an', 'the', 'in', 'on', 'at', 'to', 'of', 'by', 'is', 'or', 'and',
]);

function isGlueWord(text) {
  const clean = text.replace(/[«»"'(„“]/g, '').toLowerCase();
  return clean.length > 0 && (clean.length <= 2 || GLUE_WORDS.has(clean));
}

const HYPHENS = '-‐–';

/* Слово с дефисами → куски, после каждого дефиса можно перенести строку
   (как в Figma: «Каракол-» / «Корумду»). */
function splitHyphens(word) {
  const out = [];
  let cur = '';
  for (let i = 0; i < word.length; i++) {
    cur += word[i];
    if (HYPHENS.includes(word[i]) && i > 0 && i < word.length - 1 && !HYPHENS.includes(word[i + 1])) {
      out.push(cur);
      cur = '';
    }
  }
  if (cur) out.push(cur);
  return out;
}

function setTracking(ctx, px) {
  if (HAS_LETTER_SPACING) ctx.letterSpacing = (px || 0).toFixed(2) + 'px';
}

function measureTracked(ctx, text, track, stretch = 1) {
  const w = ctx.measureText(text).width;
  return (HAS_LETTER_SPACING ? w : w + (track || 0) * [...text].length) * stretch;
}

function fillTracked(ctx, text, x, y, track) {
  if (HAS_LETTER_SPACING || !track) { ctx.fillText(text, x, y); return; }
  // старые браузеры без ctx.letterSpacing — посимвольно
  let cx = x;
  for (const ch of text) {
    ctx.fillText(ch, cx, y);
    cx += ctx.measureText(ch).width + track;
  }
}

/*
 * Жирный, курсив, цвет слов и маркер внутри текста (кнопки в форме, вставка
 * с форматированием). Хранятся рядом с текстом: slide.fmt[key] — отрезки
 * [длина, флаги] подряд, сумма длин = длина текста. Флаги: 1 — жирный,
 * 2 — курсив, 4 — красный, 8 — кремовый, 16 — маркер (кремовая плашка за
 * словами, текст на ней чёрный). Не сходится с текстом — игнорируем.
 */
const BOLD = 1, ITALIC = 2, RED = 4, CREAM = 8, MARK = 16;
/* Произвольный цвет слов: бит 32 «цвет задан», выше (с 6-го бита) — RGB.
   Это просто часть числа-флага, поэтому он копируется, склеивается и
   переносится вместе с остальными флагами. */
const CUSTOM = 32, CUSTOM_SHIFT = 6;
function customColor(f) {
  return f & CUSTOM ? '#' + ((f >>> CUSTOM_SHIFT) & 0xFFFFFF).toString(16).padStart(6, '0') : null;
}
function withCustomColor(f, hex) {
  f &= (1 << CUSTOM_SHIFT) - 1 & ~CUSTOM & ~(RED | CREAM);
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  return m ? f | CUSTOM | (parseInt(m[1], 16) << CUSTOM_SHIFT) : f;
}
const STYLE_BITS = BOLD | ITALIC;       // нужны начертания шрифта (есть только у Inter)
const ACCENT_RED = '#700004';           // фирменный красный (название события в макете)

function fieldRuns(slide, key, text) {
  const runs = slide && slide.fmt && slide.fmt[key];
  if (!Array.isArray(runs) || !runs.length) return null;
  let sum = 0;
  for (const r of runs) {
    if (!Array.isArray(r) || !(r[0] > 0)) return null;
    sum += r[0];
  }
  return sum === text.length && runs.some(r => r[1]) ? runs : null;
}

function expandRuns(runs, length) {
  const flags = new Int32Array(length);
  let i = 0;
  for (const [len, f] of runs) { flags.fill(f | 0, i, Math.min(length, i + len)); i += len; }
  return flags;
}

function fontSpec(st, size, f = 0) {
  const italic = st.italic || (f & ITALIC);
  return `${italic ? 'italic ' : ''}${f & BOLD ? 700 : (st.weight || 400)} ${size}px ${FONT_FAMILY[st.font]}`;
}

/* Ширина куска строки: без форматирования — одним замером, с ним — по
   отрезкам одного начертания. m = { ctx, fonts, track, stretch }. */
function measureSlice(m, text, flags, a = 0, b = text.length) {
  if (!flags) return measureTracked(m.ctx, text.slice(a, b), m.track, m.stretch);
  let w = 0;
  for (let i = a; i < b;) {
    let j = i + 1;
    while (j < b && flags[j] === flags[i]) j++;
    m.ctx.font = m.fonts[flags[i] & STYLE_BITS];
    w += measureTracked(m.ctx, text.slice(i, j), m.track, m.stretch);
    i = j;
  }
  m.ctx.font = m.fonts[0];
  return w;
}

/* Абзац: пробелы схлопнуты в один, по краям обрезаны (флаги — вместе с текстом). */
function normalizePara(raw, flags) {
  if (!flags) return { text: raw.split(/\s+/).filter(Boolean).join(' '), flags: null };
  let text = '';
  const out = [];
  let space = false;
  for (let i = 0; i < raw.length; i++) {
    if (/\s/.test(raw[i])) { space = text.length > 0; continue; }
    if (space) { text += ' '; out.push(flags[i - 1] || 0); space = false; }
    text += raw[i];
    out.push(flags[i]);
  }
  const f = Int32Array.from(out);
  return { text, flags: f.some(Boolean) ? f : null };
}

function sliceLine(para, a, b) {
  const flags = para.flags ? para.flags.slice(a, b) : null;
  return { text: para.text.slice(a, b), flags: flags && flags.some(Boolean) ? flags : null };
}

/* Абзац (без \n) → строки по ширине. */
function wrapLine(m, para, maxWidth) {
  const text = para.text;
  // неразрывные куски: слова и части слова через дефис (с позициями в тексте)
  const units = [];
  let pos = 0;
  for (const word of text.split(' ')) {
    let s = pos;
    splitHyphens(word).forEach((p, j) => {
      units.push({ text: p, start: s, end: s + p.length, sep: j === 0 ? ' ' : '' });
      s += p.length;
    });
    pos += word.length + 1;
  }
  // слово-«клей» переносится вместе со следующим
  const groups = [];
  for (let i = 0; i < units.length; i++) {
    const prev = groups[groups.length - 1];
    const prevUnit = units[i - 1];
    // в The Tech тире не уходит в начало строки
    const dash = prev && m.dash && (units[i].text === '—' || units[i].text === '–');
    const glued = dash || (prev && units[i].sep === ' ' && prevUnit && prevUnit.sep === ' ' &&
      !HYPHENS.includes(prevUnit.text.slice(-1)) && isGlueWord(prevUnit.text));
    if (glued) prev.end = units[i].end;
    else groups.push({ start: units[i].start, end: units[i].end });
  }
  const lines = [];
  let ls = -1, le = -1;
  const limit = maxWidth * 1.002;
  for (const g of groups) {
    if (ls < 0) { ls = g.start; le = g.end; continue; }
    if (measureSlice(m, text, para.flags, ls, g.end) <= limit) le = g.end;
    else { lines.push(sliceLine(para, ls, le)); ls = g.start; le = g.end; }
  }
  if (ls >= 0) lines.push(sliceLine(para, ls, le));
  return lines;
}

/*
 * Текстовый блок: раскладывает текст по строкам и считает высоту.
 * height — от верха прописных первой строки до базовой линии последней
 * (так же, как высоты текстов в макете с text-box-trim).
 * runs — жирный/курсив (см. fieldRuns), null — весь текст одним начертанием.
 */
function textBlock(ctx, text, st, scale = 1, maxWidth = 1e6, runs = null) {
  const size = st.size * scale;
  const lead = st.lead ? st.lead * scale : size * INTER_LEAD;
  const track = (st.track || 0) * scale;
  const fonts = [0, 1, 2, 3].map(f => fontSpec(st, size, f));
  const font = fonts[0];
  const stretch = (FONT_STRETCH[st.font] || 1) * (st.squeeze || 1);
  let str = String(text || '');
  // прописными (The Tech) — только если длина та же, иначе съедет форматирование
  if (st.upper && str.toUpperCase().length === str.length) str = str.toUpperCase();
  const flags = runs ? expandRuns(runs, str.length) : null;
  ctx.save();
  ctx.font = font;
  setTracking(ctx, track);
  const m = { ctx, fonts, track, stretch, dash: /^t(demi|cond|news|italic)$/.test(st.font) };
  const lines = [];
  let pos = 0;
  for (const raw of str.split('\n')) {
    const para = normalizePara(raw, flags ? flags.subarray(pos, pos + raw.length) : null);
    pos += raw.length + 1;
    if (!para.text) { lines.push({ text: '', width: 0, flags: null, last: true }); continue; }
    const wrapped = wrapLine(m, para, maxWidth);
    wrapped.forEach((l, i) => {
      l.width = measureSlice(m, l.text, l.flags);
      l.last = i === wrapped.length - 1;   // последняя строка абзаца — без растяжки по ширине
      lines.push(l);
    });
  }
  ctx.restore();
  // пустые строки по краям блока не рисуются и места не занимают
  while (lines.length && !lines[0].text) lines.shift();
  while (lines.length && !lines[lines.length - 1].text) lines.pop();
  const cap = capRatio(ctx, st.font) * size;
  const height = lines.length ? cap + (lines.length - 1) * lead : 0;
  const width = lines.reduce((mx, l) => Math.max(mx, l.width), 0);
  return { lines, size, lead, track, font, fonts, cap, height, width, maxWidth, st, stretch };
}

/*
 * Рисует блок: x — левый край колонки шириной boxW (по умолчанию ширина
 * переноса блока), align — left / center / right / justify (по ширине:
 * пробелы растягиваются, последняя строка абзаца — по левому краю).
 */
function drawBlock(ctx, b, x, capTop, color, align = 'left', alpha = 1, boxW = b && b.maxWidth) {
  if (!b || !b.lines.length) return;
  if (textHits && b.key) recordTextHit(b, x, capTop, align, boxW, color);
  if (skipText || (skipKey && b.key === skipKey)) return;
  ctx.save();
  ctx.font = b.font;
  setTracking(ctx, b.track);
  ctx.fillStyle = color;
  ctx.globalAlpha *= alpha;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  let base = capTop + b.cap;
  for (const line of b.lines) {
    if (line.text) {
      let lx = x, gap = 0;
      if (align === 'center') lx = x + (boxW - line.width) / 2;
      else if (align === 'right') lx = x + boxW - line.width;
      else if (align === 'justify' && !line.last) {
        const spaces = line.text.split(' ').length - 1;
        if (spaces) gap = Math.max(0, (boxW - line.width) / spaces);
      }
      if (line.flags || gap) drawRichLine(ctx, b, line, lx, base, gap, color);
      else drawPiece(ctx, b, line.text, lx, base);
    }
    base += b.lead;
  }
  ctx.restore();
}

function drawPiece(ctx, b, text, x, base) {
  if (b.stretch !== 1) {
    ctx.save();
    ctx.translate(x, 0);
    ctx.scale(b.stretch, 1);
    fillTracked(ctx, text, 0, base, b.track);
    ctx.restore();
  } else {
    fillTracked(ctx, text, x, base, b.track);
  }
}

/*
 * Где на слайде лежит текст каждого поля — для правки прямо на превью
 * (нажали на текст → редактируем это поле) и проверок (буквы, контраст).
 * renderSlide собирает их в res.texts: { key, x, y, w, h, font, size, color, ghost } в
 * единицах макета, по видимым строкам (с запасом на выносные элементы).
 */
let textHits = null;
let skipKey = null;     // env.skipKey: это поле правят прямо на слайде — его рисует поле ввода (ribbon.js)
let skipText = false;   // env.noText: всё, кроме текста (фон под ним — для проверки контраста)

function recordTextHit(b, x, capTop, align, boxW, color) {
  let x0 = Infinity, x1 = -Infinity;
  for (const line of b.lines) {
    if (!line.text) continue;
    let lx = x, w = line.width;
    if (align === 'center') lx = x + (boxW - w) / 2;
    else if (align === 'right') lx = x + boxW - w;
    else if (align === 'justify' && !line.last) w = Math.max(w, boxW);
    x0 = Math.min(x0, lx);
    x1 = Math.max(x1, lx + w);
  }
  const top = capTop - b.size * 0.12;
  const bottom = capTop + b.height + b.size * 0.24;
  textHits.push({ key: b.key, x: x0, y: top, w: Math.max(0, x1 - x0), h: bottom - top,
    font: b.st.font, size: b.size, lead: b.lead, group: b.group, color, ghost: Boolean(b.ghost),
    // для поля ввода поверх слайда (ribbon.js): колонка, строка прописных, стиль
    align, colX: x, colW: boxW, wrapW: b.maxWidth, capTop, cap: b.cap, track: b.track, stretch: b.stretch,
    st: b.st, alpha: b.alpha, asTyped: b.asTyped });
}

/* Строка по кускам: смена начертания / цвета, маркер и (при выравнивании
   по ширине) пробелы. Сначала раскладываем куски, потом рисуем плашки
   маркера (слитно через пробелы между выделенными словами), потом текст. */
function drawRichLine(ctx, b, line, x, base, gap, color) {
  const { text, flags } = line;
  const m = { ctx, fonts: b.fonts, track: b.track, stretch: b.stretch };
  const pieces = [];
  let cx = x;
  for (let i = 0; i < text.length;) {
    const f = flags ? flags[i] : 0;
    let j = i + 1;
    if (text[i] !== ' ' || !gap) {
      while (j < text.length && (flags ? flags[j] : 0) === f && !(gap && text[j] === ' ')) j++;
    }
    const piece = text.slice(i, j);
    ctx.font = b.fonts[f & STYLE_BITS];
    const w = measureSlice(m, piece, null) + (gap && piece === ' ' ? gap : 0);
    pieces.push({ text: piece, f, x: cx, w });
    cx += w;
    i = j;
  }
  // плашки маркера: от верха прописных с запасом до низа выносных
  const padX = b.size * 0.14, padTop = b.size * 0.2, padBottom = b.size * 0.26;
  ctx.save();
  ctx.fillStyle = b.markerColor || BRAND_CREAM;
  for (let k = 0; k < pieces.length; k++) {
    if (!(pieces[k].f & MARK)) continue;
    let e = k;
    while (e + 1 < pieces.length && pieces[e + 1].f & MARK) e++;
    // пробел по краю выделения плашку не продлевает
    let s0 = k, e0 = e;
    while (s0 < e0 && pieces[s0].text.trim() === '') s0++;
    while (e0 > s0 && pieces[e0].text.trim() === '') e0--;
    const x0 = pieces[s0].x - padX, x1 = pieces[e0].x + pieces[e0].w + padX;
    roundRect(ctx, x0, base - b.cap - padTop, x1 - x0, b.cap + padTop + padBottom, b.size * 0.12);
    ctx.fill();
    k = e;
  }
  ctx.restore();
  for (const p of pieces) {
    if (p.text.trim() === '') continue;
    ctx.font = b.fonts[p.f & STYLE_BITS];
    ctx.fillStyle = p.f & MARK ? BLACK : p.f & CUSTOM ? customColor(p.f) : p.f & RED ? ACCENT_RED : p.f & CREAM ? BRAND_CREAM : color;
    drawPiece(ctx, b, p.text, p.x, base);
  }
  ctx.font = b.font;
  ctx.fillStyle = color;
}

/*
 * Выравнивание и расположение текста — на слайде (opts.align / opts.valign,
 * переключатели в «Оформлении»), по умолчанию — как в макете (L.align /
 * L.valign). Каждый макет задаёт свою область для текста; placeIn ставит в
 * неё колонку высотой h.
 */
const ALIGNS = ['left', 'center', 'right', 'justify'];
const VALIGNS = ['top', 'middle', 'bottom'];

function textAlign(slide, L) {
  const v = slide && slide.opts && slide.opts.align;
  return ALIGNS.includes(v) ? v : (L.align || 'left');
}
function textVAlign(slide, L) {
  const v = slide && slide.opts && slide.opts.valign;
  return VALIGNS.includes(v) ? v : (L.valign || 'bottom');
}

/* Верх колонки высотой h в области [top, bottom]: сверху, снизу или по
   центру (center — своя середина, если она не посередине области). */
function placeIn(h, top, bottom, valign, center = (top + bottom) / 2) {
  if (valign === 'top') return top;
  if (valign === 'bottom') return bottom - h;
  return Math.min(Math.max(center - h / 2, top), Math.max(top, bottom - h));
}

/* Блок одной строкой в ряд (число + подпись) не растягиваем по ширине. */
function rowAlign(align) { return align === 'justify' ? 'left' : align; }

/* Псевдоблок для stackDown: плашка или ряд заданной высоты. */
function boxBlock(height, on = true) {
  return { lines: on ? [true] : [], height: on ? height : 0 };
}

/* ------------------------------------------------------- фон и детали */

// Сетка линий на белых карточках: группа «линии на фоне», повёрнута на 6°,
// линии 1px чёрные с прозрачностью 15%. Координаты начала каждой линии —
// из макета (relativeTransform).
const GRID = {
  cos: 0.9945176839828491, sin: 0.10456832498311996,
  hLen: 3160.97, vLen: 2366.05,
  h: [[-1087.96, -246.15], [-1014.62, 451.40], [-977.94, 800.18], [-941.27, 1148.95],
      [-904.60, 1497.72], [-867.93, 1846.51]],
  v: [[-531.63, -276.43], [-182.86, -313.11], [165.92, -349.78], [514.69, -386.45],
      [863.47, -423.12], [1212.24, -459.80], [1561.02, -496.47], [1909.80, -533.14]],
};

function drawGrid(ctx) {
  ctx.save();
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.15)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const [x, y] of GRID.h) {
    ctx.moveTo(x, y);
    ctx.lineTo(x + GRID.hLen * GRID.cos, y - GRID.hLen * GRID.sin);
  }
  for (const [x, y] of GRID.v) {
    ctx.moveTo(x, y);
    ctx.lineTo(x + GRID.vLen * GRID.sin, y + GRID.vLen * GRID.cos);
  }
  ctx.stroke();
  ctx.restore();
}

/* «Тень» — градиент от прозрачного к чёрному снизу карточки. */
function drawShade(ctx, W, H, top, strength) {
  if (!(strength > 0)) return;
  const g = ctx.createLinearGradient(0, top, 0, H);
  g.addColorStop(0, 'rgba(0, 0, 0, 0)');
  g.addColorStop(1, `rgba(0, 0, 0, ${Math.min(1, strength)})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, top, W, H - top);
}

/* Тень под текстом там, где он стоит: снизу — как в макете, сверху — то же
   зеркально, по центру — полоса с серединой на центре текста (мягче:
   чёрный во всю силу посреди кадра слишком тяжёлый). */
const SHADE_MIDDLE = 0.75;

function drawShadeFor(ctx, W, H, top, strength, valign, center) {
  if (!(strength > 0)) return;
  const a = Math.min(1, strength);
  const span = H - top;
  if (valign === 'bottom') { drawShade(ctx, W, H, top, strength); return; }
  if (valign === 'top') {
    const g = ctx.createLinearGradient(0, 0, 0, span);
    g.addColorStop(0, `rgba(0, 0, 0, ${a})`);
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, span);
    return;
  }
  const g = ctx.createLinearGradient(0, center - span, 0, center + span);
  g.addColorStop(0, 'rgba(0, 0, 0, 0)');
  g.addColorStop(0.5, `rgba(0, 0, 0, ${a * SHADE_MIDDLE})`);
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

// Логотип: в макете это маска 152×129 в правом верхнем углу (1198, 149),
// залитая белым или чёрным. Видимая часть знака — 1198…1350 × 148…278.
const LOGO_BOX = { x: 1198, y: 148, w: 152, h: 130 };
const LOGO_BOX_BOTTOM = { x: 1198, y: 1520, w: 152, h: 130 };

/*
 * Логотип можно поставить в одну из 8 точек (opts.logo, переключатель в
 * «Оформлении»): углы и середины сторон. По умолчанию — где в макете
 * (L.logo, его рамка — та, что передал макет). Точки — в рамке
 * L.logoFrame: у постов поля 90 по бокам, 148 сверху и 150 снизу (как
 * у логотипа и текста в макете), у рилс — безопасная зона обложки.
 */
const LOGO_SPOTS = ['tl', 'tc', 'tr', 'ml', 'mr', 'bl', 'bc', 'br'];
const LOGO_FRAME_POST = { x0: 90, x1: 1350, y0: 148, y1: 1650 };

function logoSpot(slide, L) {
  const v = slide && slide.opts && slide.opts.logo;
  return LOGO_SPOTS.includes(v) ? v : (L.logo || 'tr');
}

function logoBox(slide, L, def) {
  const spot = logoSpot(slide, L);
  if (spot === (L.logo || 'tr')) return def;   // как в макете — рамка из макета без пересчёта
  const f = L.logoFrame || LOGO_FRAME_POST;
  const x = spot[1] === 'l' ? f.x0 : spot[1] === 'c' ? (f.x0 + f.x1 - def.w) / 2 : f.x1 - def.w;
  const y = spot[0] === 't' ? f.y0 : spot[0] === 'm' ? (f.y0 + f.y1 - def.h) / 2 : f.y1 - def.h;
  return { x, y, w: def.w, h: def.h };
}

function drawLogo(ctx, env, box, color) {
  const logo = color === BLACK ? env.assets.logoBlack : env.assets.logoWhite;
  if (!logo) return;
  const iw = logo.width, ih = logo.height;
  const s = Math.min(box.w / iw, box.h / ih);
  const w = iw * s, h = ih * s;
  ctx.drawImage(logo, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h);
}

/*
 * Коллаборация (opts.collab — id партнёра; только обложки постов, L.collab):
 * наш логотип, разделитель и логотип партнёра в один ряд. Правила — раздел
 * «Ко-брендинг» бренд-кита WE media group (ehroz1/wemedia-group-branding,
 * edubridge-guide.pdf), пересчитанные на наш знак:
 *  - наш логотип первым, слева (в наших каналах — так);
 *  - разделитель — линия 2 px на 1080 (у нас 3 единицы), отступ до логотипов
 *    2X, X = 11 % ширины нашего логотипа; высота — 1× нашего знака (в гайде
 *    1,5×, но так линия слишком длинная);
 *  - в паре оба логотипа на 25 % меньше одиночного (COLLAB_SCALE);
 *  - баланс по оптической массе, знак партнёра не выше 1,6× нашего;
 *  - оба логотипа одного цвета: партнёр — такая же маска, как наш.
 * Ряд встаёт в ту же точку, что и одиночный логотип: по вертикали — центр
 * нашего знака на прежнем месте, по горизонтали — к тому же краю (или центру).
 * env.assets.partner(id) → { white, black, mass } или null (ещё грузится /
 * чужой логотип есть только на другом устройстве — тогда рисуем один наш).
 */
const COLLAB_LINE = 3;          // толщина разделителя
const COLLAB_LINE_K = 1;        // высота разделителя — в высотах нашего знака (в гайде 1,5 — у нас вышло слишком длинно)
const COLLAB_SCALE = 0.75;      // в паре оба логотипа на 25 % меньше одиночного — иначе ряд занимает много места
const COLLAB_X = 0.11;          // X — доля ширины нашего логотипа
const COLLAB_GAP_X = 2;         // отступ от разделителя до логотипов — 2X
const COLLAB_MAX_K = 1.6;       // партнёр не выше 1,6× нашего знака
const COLLAB_MIN_K = 0.45;      // и не мельче (очень плотный знак иначе превращается в точку)
const COLLAB_MAX_W = 3.6;       // ширина партнёра — не больше 3,6 высоты нашего знака
const COLLAB_LINE_ALPHA = 0.6;  // линия спокойнее логотипов (в гайде она серая)

function collabPartner(slide, L, env) {
  if (!L.collab || !env.assets.logoWhite) return null;
  const id = slide.opts && slide.opts.collab;
  return id && env.assets.partner ? env.assets.partner(id) : null;
}

/* Размеры ряда. «Оптическая масса» = площадь рамки знака × √(доля краски):
   тонкий контурный знак весит меньше такого же по размеру плотного, но не
   пропорционально краске — иначе тонкие надписи раздувались бы. */
function collabSizes(env, def, p) {
  const our = env.assets.logoWhite;
  const s = Math.min(def.w / our.width, def.h / our.height) * COLLAB_SCALE;
  const ow = our.width * s, oh = our.height * s;
  const a = p.white.width / p.white.height;
  const oMass = (ow * oh) * Math.sqrt(env.assets.logoMass || 0.5);
  let ph = Math.sqrt(oMass / (a * Math.sqrt(Math.max(p.mass, 0.02))));
  ph = Math.min(Math.max(ph, COLLAB_MIN_K * oh), COLLAB_MAX_K * oh);
  if (ph * a > COLLAB_MAX_W * oh) ph = COLLAB_MAX_W * oh / a;
  const gap = COLLAB_GAP_X * COLLAB_X * ow;
  const pw = ph * a;
  return { ow, oh, pw, ph, gap, lineH: COLLAB_LINE_K * oh, w: ow + 2 * gap + COLLAB_LINE + pw };
}

/* Логотип обложки: один наш или ряд «наш | партнёр». def — рамка логотипа в макете. */
function drawCoverLogo(ctx, env, slide, L, def, color) {
  const p = collabPartner(slide, L, env);
  if (!p) { drawLogo(ctx, env, logoBox(slide, L, def), color); return; }
  const g = collabSizes(env, def, p);
  const spot = logoSpot(slide, L);
  let x, cy;
  if (spot === (L.logo || 'tr')) {
    x = spot[1] === 'l' ? def.x : spot[1] === 'c' ? def.x + def.w / 2 - g.w / 2 : def.x + def.w - g.w;
    cy = def.y + def.h / 2;
  } else {
    const b = logoBox(slide, L, { x: 0, y: 0, w: g.w, h: def.h });
    x = b.x; cy = b.y + def.h / 2;
  }
  const black = color === BLACK;
  const our = black ? env.assets.logoBlack : env.assets.logoWhite;
  ctx.drawImage(our, x, cy - g.oh / 2, g.ow, g.oh);
  ctx.save();
  ctx.globalAlpha = COLLAB_LINE_ALPHA;
  ctx.fillStyle = color;
  ctx.fillRect(x + g.ow + g.gap, cy - g.lineH / 2, COLLAB_LINE, g.lineH);
  ctx.restore();
  ctx.drawImage(black ? p.black : p.white, x + g.ow + 2 * g.gap + COLLAB_LINE, cy - g.ph / 2, g.pw, g.ph);
}

// Стрелка «листай дальше»: линия 61px, толщина 10, скруглённые концы,
// наконечник-«галочка» под 45°.
const ARROW_X = 1285;   // левый край стрелки

function drawArrow(ctx, color, y = 1687) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(ARROW_X, y);
  ctx.lineTo(1346, y);
  ctx.moveTo(1346 - 32.5, y - 32.5);
  ctx.lineTo(1346, y);
  ctx.lineTo(1346 - 32.5, y + 32.5);
  ctx.stroke();
  ctx.restore();
}

/* ------------------------------------------------------------- фото */

function mediaSize(img) {
  return [img.naturalWidth || img.videoWidth || img.width, img.naturalHeight || img.videoHeight || img.height];
}

/*
 * Фото «по размеру области с обрезкой» (cover) с масштабом и сдвигом.
 * Сдвиг t.x/t.y — в единицах макета от центра, ограничивается так,
 * чтобы по краям области не было пустот. Возвращает применённый сдвиг.
 */
function drawCover(ctx, img, x, y, w, h, t = {}) {
  const [iw, ih] = mediaSize(img);
  if (!iw || !ih) return { x: 0, y: 0, scale: 1 };
  if (t.rot || t.tilt || t.flipH || t.flipV) return drawCoverTurned(ctx, img, iw, ih, x, y, w, h, t);
  const base = Math.max(w / iw, h / ih);
  const zoom = Math.min(Math.max(t.zoom || 1, 1), 5);
  const s = base * zoom;
  const dw = iw * s, dh = ih * s;
  const mx = (dw - w) / 2, my = (dh - h) / 2;
  const ox = Math.min(Math.max(t.x || 0, -mx), mx);
  const oy = Math.min(Math.max(t.y || 0, -my), my);
  ctx.drawImage(img, x + (w - dw) / 2 + ox, y + (h - dh) / 2 + oy, dw, dh);
  return { x: ox, y: oy, scale: s };
}

/*
 * То же с поворотом и отражением (вкладка «Фото»): t.rot — 0/90/180/270,
 * t.tilt — наклон ±45°, t.flipH / t.flipV — зеркально по горизонтали /
 * вертикали. Отражение — в осях экрана (кнопка «Зеркально» всегда
 * отражает то, что видно), поворот — вокруг центра области. Масштаб
 * подбирается так, чтобы повёрнутое фото закрывало область целиком, а
 * сдвиг ограничивается в осях фото — пустых углов не бывает.
 */
function drawCoverTurned(ctx, img, iw, ih, x, y, w, h, t) {
  const a = ((t.rot || 0) + (t.tilt || 0)) * Math.PI / 180;
  const ca = Math.cos(a), sa = Math.sin(a);
  const bw = w * Math.abs(ca) + h * Math.abs(sa);   // область в осях фото
  const bh = w * Math.abs(sa) + h * Math.abs(ca);
  const zoom = Math.min(Math.max(t.zoom || 1, 1), 5);
  const s = Math.max(bw / iw, bh / ih) * zoom;
  const mx = Math.max(0, (iw * s - bw) / 2), my = Math.max(0, (ih * s - bh) / 2);
  const fx = t.flipH ? -1 : 1, fy = t.flipV ? -1 : 1;
  // сдвиг экрана → оси фото (отразить, повернуть на −a), ограничить, обратно
  const px = (t.x || 0) * fx, py = (t.y || 0) * fy;
  const ix = Math.min(Math.max(ca * px + sa * py, -mx), mx);
  const iy = Math.min(Math.max(-sa * px + ca * py, -my), my);
  const ox = (ca * ix - sa * iy) * fx, oy = (sa * ix + ca * iy) * fy;
  ctx.save();
  ctx.translate(x + w / 2 + ox, y + h / 2 + oy);
  ctx.scale(fx, fy);
  ctx.rotate(a);
  ctx.drawImage(img, -iw * s / 2, -ih * s / 2, iw * s, ih * s);
  ctx.restore();
  return { x: ox, y: oy, scale: s };
}

function drawPhotoRect(ctx, env, x, y, w, h, fallback = BLACK) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  let applied = null;
  if (env.photo) applied = drawCover(ctx, env.photo, x, y, w, h, env.transform);
  else if (fallback) { ctx.fillStyle = fallback; ctx.fillRect(x, y, w, h); }
  ctx.restore();
  return { shape: 'rect', x, y, w, h, deg: 0, applied };
}

/* Фото в повёрнутой рамке (стопка фотографий, полароид). bleed — запас
   за край рамки, чтобы не просвечивал чёрный плейсхолдер под фото. */
function drawPhotoQuad(ctx, env, q, fallback = BLACK) {
  const b = q.bleed || 0;
  ctx.save();
  ctx.translate(q.cx, q.cy);
  ctx.rotate(q.deg * Math.PI / 180);
  ctx.beginPath();
  ctx.rect(-q.w / 2 - b, -q.h / 2 - b, q.w + 2 * b, q.h + 2 * b);
  ctx.clip();
  let applied = null;
  if (env.photo) applied = drawCover(ctx, env.photo, -q.w / 2 - b, -q.h / 2 - b, q.w + 2 * b, q.h + 2 * b, env.transform);
  else if (fallback) { ctx.fillStyle = fallback; ctx.fillRect(-q.w / 2 - b, -q.h / 2 - b, q.w + 2 * b, q.h + 2 * b); }
  ctx.restore();
  return { shape: 'quad', x: q.cx - q.w / 2, y: q.cy - q.h / 2, w: q.w, h: q.h, cx: q.cx, cy: q.cy, deg: q.deg, applied };
}

// Стопка фотографий («фотопленка не удалять!»): картинка стопки и
// повёрнутая на 5,65° область «фото ставить сюда» поверх неё.
const STACK = { x: 182.63, y: 382.83, w: 1069.46, h: 802.6 };
const STACK_PHOTO = { cx: 760.1, cy: 784.6, w: 865.43, h: 593.76, deg: 5.65, bleed: 2 };

/* Сдвиг и размер рамки под фото (стопка, полароид) на слайде:
   slide.opts.frame = {x, y, s} — смещение в единицах макета и масштаб вокруг
   центра рамки. Пусто / нули — как в макете (код рисует ровно то же, что раньше). */
const FRAME_SHIFT_MAX = 600;
const FRAME_SCALE_MIN = 0.6, FRAME_SCALE_MAX = 1.3;

function frameOf(slide) {
  const f = slide.opts && slide.opts.frame;
  if (!f) return null;
  const lim = (v, lo, hi) => Math.max(lo, Math.min(hi, Number(v) || 0));
  const x = lim(f.x, -FRAME_SHIFT_MAX, FRAME_SHIFT_MAX);
  const y = lim(f.y, -FRAME_SHIFT_MAX, FRAME_SHIFT_MAX);
  const s = f.s == null ? 1 : lim(f.s, FRAME_SCALE_MIN, FRAME_SCALE_MAX);
  return x || y || s !== 1 ? { x, y, s } : null;
}

/* Точка макета (px, py) после сдвига рамки с центром (cx, cy). */
function framePoint(f, cx, cy, px, py) {
  return f ? [cx + (px - cx) * f.s + f.x, cy + (py - cy) * f.s + f.y] : [px, py];
}

/* Повёрнутая область фото после сдвига рамки (размеры и поля — с масштабом). */
function frameQuad(f, cx, cy, q) {
  if (!f) return q;
  const [x, y] = framePoint(f, cx, cy, q.cx, q.cy);
  const out = Object.assign({}, q, { cx: x, cy: y, w: q.w * f.s, h: q.h * f.s });
  for (const k of ['side', 'top', 'bottom']) if (k in q) out[k] = q[k] * f.s;
  return out;
}

const STACK_CX = STACK.x + STACK.w / 2, STACK_CY = STACK.y + STACK.h / 2;
const STACK_TEXT_GAP = 1268 - (STACK.y + STACK.h);   // от низа стопки до текста

// Полароид мероприятий: фото 627×688 повёрнуто на 0,97°, вокруг рамка
// (#FCFCFC, поля 26 / 47 сверху / 131 снизу) с мягкой тенью вверх-вправо.
const POLAROID = { cx: 407.4, cy: 641.2, w: 627.62, h: 687.87, deg: 0.97, bleed: 0.5,
                   side: 26, top: 47, bottom: 131 };

function drawPolaroidFrame(ctx, env, q = POLAROID) {
  const k = env.k || 1;
  ctx.save();
  ctx.translate(q.cx, q.cy);
  ctx.rotate(q.deg * Math.PI / 180);
  const fx = -q.w / 2 - q.side, fy = -q.h / 2 - q.top;
  const fw = q.w + 2 * q.side, fh = q.h + q.top + q.bottom;
  // тень canvas задаётся в пикселях устройства — умножаем на масштаб
  ctx.shadowColor = 'rgba(0, 0, 0, 0.24)';
  ctx.shadowBlur = 22 * k;
  ctx.shadowOffsetX = 6 * k;
  ctx.shadowOffsetY = -6 * k;
  ctx.fillStyle = '#FCFCFC';
  ctx.fillRect(fx, fy, fw, fh);
  ctx.restore();
}

// Скрепка поверх полароида (в макете — картинка «Группа 3 1»):
// рисуется вектором, чтобы не мылилась при любом размере экспорта.
function drawPaperClip(ctx) {
  ctx.save();
  ctx.translate(718, 272);
  ctx.rotate(36 * Math.PI / 180);
  const path = new Path2D();
  path.moveTo(-24, -58);
  path.lineTo(-24, 85);
  path.arc(0, 85, 24, Math.PI, 0, true);
  path.lineTo(24, -89.5);
  path.arc(4.5, -89.5, 19.5, 0, -Math.PI, true);
  path.lineTo(-15, 55);
  path.arc(0, 55, 15, Math.PI, 0, true);
  path.lineTo(15, -52);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.18)';
  ctx.lineWidth = 9;
  ctx.save(); ctx.translate(2.5, 3); ctx.stroke(path); ctx.restore();
  ctx.strokeStyle = '#A3121D';
  ctx.lineWidth = 8;
  ctx.stroke(path);
  ctx.strokeStyle = '#E2454E';
  ctx.lineWidth = 5.2;
  ctx.stroke(path);
  ctx.strokeStyle = 'rgba(255, 214, 214, 0.9)';
  ctx.lineWidth = 1.8;
  ctx.save(); ctx.translate(-1.2, -0.8); ctx.stroke(path); ctx.restore();
  ctx.restore();
}

/* ----------------------------------------------------- стили текстов */

const T = {
  // Bravo Pro
  cover150: { font: 'title', size: 150, lead: 130, track: -3 },
  cover180: { font: 'title', size: 180, lead: 153, track: -3 },
  card150: { font: 'title', size: 150, lead: 130, track: -3 },
  card120: { font: 'title', size: 120, lead: 115, track: -2.4 },
  event120: { font: 'title', size: 120, lead: 110, track: -3 },
  event65: { font: 'title', size: 65, lead: 60, track: 0 },
  number500: { font: 'title', size: 500, lead: 430, track: -5 },
  number650: { font: 'title', size: 650, lead: 560, track: -6 },
  label180: { font: 'title', size: 180, lead: 165, track: -3 },
  post200: { font: 'title', size: 200, lead: 160, track: -6 },
  reels150: { font: 'title', size: 150, lead: 115, track: -4.5 },
  // Nauryz Red Keds
  display115: { font: 'display', size: 115, lead: 130, track: -2 },
  // Inter
  sub60: { font: 'body', size: 60, track: -3 },
  sub80: { font: 'body', size: 80, track: -4 },
  sub80i: { font: 'body', size: 80, track: -4, italic: true },
  body45: { font: 'body', size: 45, track: -2.25 },
  body50: { font: 'body', size: 50, track: -2.5 },
  body50t: { font: 'body', size: 50, track: -3 },
  address50: { font: 'body', size: 50, track: -3 },
  dates120: { font: 'body', size: 120, track: -3 },
  dates90i: { font: 'body', size: 90, track: -3, italic: true },
  // Киноафиша: кегли выведены из размеров текстовых блоков макета
  // (высота прописных и ширина строки при Bravo Pro / Inter)
  kino191: { font: 'title', size: 191, lead: 165, track: -3.8 },
  kino103: { font: 'title', size: 103, lead: 95, track: -2 },
  kino150: { font: 'title', size: 150, lead: 108, track: -3 },
  body42: { font: 'body', size: 42, track: -2.1 },
  // Погода (сторис): сняты с готовых сторис 1080×1920 (высота прописных и
  // ширина строк при Bravo Pro)
  wday168: { font: 'title', size: 168, lead: 150, track: 0 },
  wrow108: { font: 'title', size: 108, lead: 121, track: 4 },
  wrate110: { font: 'title', size: 110, lead: 121, track: 0 },
  wicon150: { font: 'body', size: 150 },
  // WE project — анонс статьи (Raleway): сняты с примеров сторис
  we64: { font: 'accent', size: 64, lead: 70, track: 0, weight: 700 },
  we43: { font: 'accent', size: 43, lead: 48, track: 0, weight: 500 },
  weMore43: { font: 'accent', size: 43, lead: 48, track: 0, weight: 700 },
};

/* ------------------------------------------------------- поля слайда */

/*
 * Значение поля: введённый текст или, в превью, бледная подсказка.
 * В экспорте (env.ghost = false) пустое поле просто не рисуется.
 */
function fieldText(slide, env, key, layout) {
  // строка выключена переключателем в форме — не рисуем ни текст, ни подсказку
  if (isHidden(slide, key)) return { text: '', ghost: false };
  const v = (slide.fields && slide.fields[key]) || '';
  if (v.trim()) return { text: v, ghost: false };
  if (env.ghost) return { text: placeholderFor(layout, key, env), ghost: true };
  return { text: '', ghost: false };
}

function isHidden(slide, key) {
  return Boolean(slide && slide.opts && slide.opts.hidden && slide.opts.hidden[key]);
}

/* Подсказка для пустого поля: у макета может быть своя (строка или функция).
   Для доп. блоков (title2, body3…) — ph.titleN / ph.bodyN, иначе как у основного. */
function placeholderFor(layout, key, env = {}) {
  const base = baseKey(key);
  const ph = layout.ph || {};
  const own = ph[key] || (base !== key ? ph[base + 'N'] : null);
  if (typeof own === 'function') return own(env);
  return own || PLACEHOLDERS[base] || '';
}

/* title2 → title: доп. поля берут подпись, кегль и подсказку основного. */
function baseKey(key) {
  return String(key).replace(/\d+$/, '');
}

/*
 * Доп. блоки «заголовок + текст» (карточка интервью): у макета sections —
 * сколько блоков можно, на слайде opts.sections — сколько сейчас. Поля
 * блоков: title/body, затем title2/body2, title3/body3…
 */
function sectionCount(slide, layout) {
  const max = (layout && layout.sections) || 1;
  const n = Math.round(Number(slide && slide.opts && slide.opts.sections) || 1);
  return Math.min(Math.max(n, 1), max);
}

function sectionKeys(k) {
  return k === 1 ? ['title', 'body'] : ['title' + k, 'body' + k];
}

/* Все поля слайда в порядке формы: поля макета + доп. блоки. */
function slideFields(slide, layout) {
  const keys = layout.fields.slice();
  for (let k = 2; k <= sectionCount(slide, layout); k++) keys.push(...sectionKeys(k));
  return keys;
}

const PLACEHOLDERS = {
  title: 'Заголовок',
  subtitle: 'подзаголовок',
  body: 'Текст карточки',
  address: 'Адрес',
  number: '11',
  label: 'мероприятий\nнедели в Астане',
  dates: '21.09-27.09',
  date: '2 октября в 19:00',
  place: 'Место проведения',
  price: '3000 тенге',
  badge: 'Премьера: 17 сентября',
};

const GHOST_ALPHA = 0.38;

function sizeScale(slide, group) {
  const s = slide.size && slide.size[group];
  return s ? Math.min(Math.max(s, 0.4), 1.6) : 1;
}

/* Межстрочный интервал (ползунок «Межстрочный»): множитель к интервалу
   макета, slide.size.titleLead / bodyLead; 1 — как в макете. */
function leadScale(slide, group) {
  const s = slide.size && slide.size[group + 'Lead'];
  return s ? Math.min(Math.max(s, 0.5), 2) : 1;
}

/* Стиль с изменённым межстрочным (st не трогаем — он общий). */
function withLead(st, mul) {
  return mul === 1 ? st : Object.assign({}, st, { lead: (st.lead || st.size * INTER_LEAD) * mul });
}

/* Блок + признак «подсказка» — чтобы рисовать бледным и не считать переполнение. */
function fieldBlock(ctx, slide, env, layout, key, st, group, maxWidth, transform) {
  const f = fieldText(slide, env, key, layout);
  let text = f.text;
  let runs = f.ghost ? null : fieldRuns(slide, key, text);
  // жирный и курсив есть только у Inter: у заголовков (Bravo Pro, Nauryz) и
  // полей из layout.plain остаются цвет и маркер
  if (runs && ((st.font !== 'body' && st.font !== 'accent') || (layout.plain && layout.plain.includes(baseKey(key))))) {
    runs = runs.map(([len, fl]) => [len, fl & ~STYLE_BITS]);
    if (!runs.some(r => r[1])) runs = null;
  }
  if (transform && text) {
    const t = transform(text);
    // эмодзи спереди сдвигает форматирование на свою длину
    if (runs && t !== text) runs = t.endsWith(text) ? [[t.length - text.length, 0], ...runs] : null;
    text = t;
  }
  const b = textBlock(ctx, text, withLead(st, leadScale(slide, group)), sizeScale(slide, group), maxWidth, runs);
  b.key = key;
  b.group = group;
  b.ghost = f.ghost;
  b.asTyped = !transform;   // на слайде ровно то, что набрали (без эмодзи и знаков)
  // маркер кремовый; если слайд уже кремовый (фирменный цвет) — белый
  b.markerColor = brandTone(slide) ? WHITE : BRAND_CREAM;
  b.alpha = f.ghost ? (typeof env.ghostAlpha === 'number' ? env.ghostAlpha : GHOST_ALPHA) : 1;
  return b;
}

function alphaOf(b) { return b ? b.alpha : 1; }
function real(b) { return b && !b.ghost && b.lines.length > 0; }

/* 📍 перед адресом и 📅 перед датой, если пользователь не поставил их сам. */
function withEmoji(emoji, spaced) {
  return text => {
    const t = text.trim();
    if (!t || /^\p{Extended_Pictographic}/u.test(t)) return text;
    return emoji + (spaced ? ' ' : '') + text;
  };
}

/*
 * Колонка текстов сверху вниз с зазорами (от базовой линии верхнего блока
 * до верха прописных нижнего; пустые блоки и их зазоры пропускаются).
 * Ставит items[i].top, возвращает низ колонки: stackDown(items, 0) — её высота.
 */
function stackDown(items, top) {
  let y = top;
  let bottom = top;
  let first = true;
  for (const it of items) {
    if (!it.block || !it.block.lines.length) continue;
    if (!first) y += it.gapAbove || 0;
    it.top = y;
    y += it.block.height;
    bottom = y;
    first = false;
  }
  return bottom;
}

/* ------------------------------------------------------------ макеты */

const COVER_BOTTOM = 1650;   // низ текста на всех обложках (отступ 150)
const MARGIN = 90;
const COL_W = 1260;
const LOGO_SAFE = 330;       // выше этой линии текст залезает на логотип
const CARD_TOP = 150;        // верх текста, когда логотип не сверху
const CARD_BOTTOM = 1480;    // низ текста, когда логотип внизу

/* Область для текста по высоте: логотип вверху — текст начинается под ним,
   внизу — заканчивается над ним (в макете: обложки — логотип вверху,
   белые карточки интервью — внизу). */
function textRegion(slide, L) {
  const row = logoSpot(slide, L)[0];
  if (L.H === 1920) return [row === 't' ? REELS_TOP : REELS_SAFE_TOP, row === 'b' ? REELS_LOGO_ABOVE : REELS_BOTTOM];
  return [row === 't' ? LOGO_SAFE : CARD_TOP, row === 'b' ? CARD_BOTTOM : COVER_BOTTOM];
}

/* Обложка: фото на весь слайд, тень, логотип, заголовок + подзаголовок
   (в макете — снизу; сверху текст начинается под логотипом). */
function renderCover(ctx, slide, env, L, spec) {
  const { W, H } = L;
  const align = textAlign(slide, L), valign = textVAlign(slide, L);
  const maxW = spec.maxW || COL_W;
  const x = spec.maxW ? (W - maxW) / 2 : MARGIN;
  const title = fieldBlock(ctx, slide, env, L, 'title', spec.title, 'title', maxW);
  const sub = fieldBlock(ctx, slide, env, L, 'subtitle', spec.sub, 'body', maxW);
  const items = [{ block: title }, { block: sub, gapAbove: spec.gap || 60 }];
  const h = stackDown(items, 0);
  const [rTop, rBottom] = textRegion(slide, L);
  const top = placeIn(h, rTop, rBottom, valign, H / 2);
  stackDown(items, top);

  const photo = drawPhotoRect(ctx, env, 0, 0, W, H);
  drawShadeFor(ctx, W, H, spec.shadeTop, shadeStrength(slide, L), valign, top + h / 2);
  drawCoverLogo(ctx, env, slide, L, spec.logo || LOGO_BOX, WHITE);
  if (arrowOn(slide, L)) drawArrow(ctx, ink(slide));
  drawBlock(ctx, title, x, items[0].top, ink(slide), align, alphaOf(title));
  drawBlock(ctx, sub, x, items[1].top, ink(slide), align, alphaOf(sub));
  const overflow = (real(title) || real(sub)) && (top < rTop || top + h > rBottom);
  return { overflow, photo };
}

function shadeStrength(slide, L) {
  if (!L.shade) return 0;
  const v = slide.opts && typeof slide.opts.shade === 'number' ? slide.opts.shade
    : typeof L.shadeDefault === 'number' ? L.shadeDefault : 1;
  return Math.min(Math.max(v, 0), 1);
}

function arrowOn(slide, L) {
  if (!L.arrow) return false;
  const v = slide.opts && slide.opts.arrow;
  return v === undefined ? L.arrow === 'on' : Boolean(v);
}

/* Интервью — карточка: белый фон с сеткой, заголовок и текст сверху,
   логотип внизу справа. Можно добавить ещё блоки «заголовок + текст»
   (sectionCount) — они идут ниже с зазором SECTION_GAP. */
const SECTION_GAP = 130;

function renderInterviewCard(ctx, slide, env, L) {
  const { W, H } = L;
  const align = textAlign(slide, L), valign = textVAlign(slide, L);
  ctx.fillStyle = paper(slide); ctx.fillRect(0, 0, W, H);
  drawGrid(ctx);
  drawLogo(ctx, env, logoBox(slide, L, LOGO_BOX_BOTTOM), BLACK);
  const items = [];
  for (let k = 1; k <= sectionCount(slide, L); k++) {
    const [tk, bk] = sectionKeys(k);
    const title = fieldBlock(ctx, slide, env, L, tk, T.card150, 'title', COL_W);
    const body = fieldBlock(ctx, slide, env, L, bk, T.body45, 'body', COL_W);
    // зазор между блоками — у первого непустого поля блока (stackDown
    // пропускает пустые, а зазор пустого блока не должен теряться)
    const gap = k > 1 ? SECTION_GAP : 0;
    const titleOn = title.lines.length > 0;
    items.push({ block: title, gapAbove: gap }, { block: body, gapAbove: titleOn ? 80 : gap });
  }
  const h = stackDown(items, 0);
  const [rTop, rBottom] = textRegion(slide, L);
  const top = placeIn(h, rTop, rBottom, valign, H / 2);
  stackDown(items, top);
  for (const it of items) drawBlock(ctx, it.block, MARGIN, it.top, BLACK, align, alphaOf(it.block));
  const overflow = items.some(it => real(it.block)) && (top < rTop || top + h > rBottom);
  return { overflow, photo: null };
}

/* Любимые места — карточка: стопка фотографий, под ней текст (по центру),
   стрелка. Расположение — внутри полосы под стопкой. */
const FAV_TITLE_GAP = 50;   // от заголовка до текста под стопкой

function renderFavoriteCard(ctx, slide, env, L) {
  const { W, H } = L;
  const align = textAlign(slide, L), valign = textVAlign(slide, L);
  ctx.fillStyle = paper(slide); ctx.fillRect(0, 0, W, H);
  drawGrid(ctx);
  drawLogo(ctx, env, logoBox(slide, L, { x: 1198, y: 149, w: 152, h: 130 }), BLACK);
  const f = frameOf(slide);
  if (env.assets.stack) {
    const [x, y] = framePoint(f, STACK_CX, STACK_CY, STACK.x, STACK.y);
    const s = f ? f.s : 1;
    ctx.drawImage(env.assets.stack, x, y, STACK.w * s, STACK.h * s);
  }
  const photo = drawPhotoQuad(ctx, env, frameQuad(f, STACK_CX, STACK_CY, STACK_PHOTO), env.assets.stack ? null : BLACK);
  if (arrowOn(slide, L)) drawArrow(ctx, BLACK);
  const maxW = 1253;
  // заголовок необязательный (в макете его нет): пустой не рисуется даже
  // подсказкой, чтобы карточка без него выглядела ровно как в макете
  const title = fieldBlock(ctx, slide, Object.assign({}, env, { ghost: false }), L, 'title', T.card120, 'title', maxW);
  const body = fieldBlock(ctx, slide, env, L, 'body', T.body45, 'body', maxW);
  const items = [{ block: title }, { block: body, gapAbove: FAV_TITLE_GAP }];
  const h = stackDown(items, 0);
  const logoBelow = logoSpot(slide, L)[0] === 'b';
  // текст — под стопкой: подвинули стопку — полоса текста едет за ней
  const textTop = f ? Math.max(LOGO_SAFE, framePoint(f, STACK_CX, STACK_CY, 0, STACK.y + STACK.h)[1] + STACK_TEXT_GAP) : 1268;
  const top = placeIn(h, textTop, logoBelow ? CARD_BOTTOM : COVER_BOTTOM, valign);
  stackDown(items, top);
  drawBlock(ctx, title, (W - maxW) / 2, items[0].top, BLACK, align, alphaOf(title));
  drawBlock(ctx, body, (W - maxW) / 2, items[1].top, BLACK, align, alphaOf(body));
  // последняя строка может заходить на уровень стрелки (центрирована, обычно короткая)
  return { overflow: (real(title) || real(body)) && (top < textTop || top + h > (logoBelow ? CARD_BOTTOM : 1700)), photo };
}

/* Новые места — карточка: фото, тень, название, адрес и белая плашка
   с описанием. В макете всё прижато к низу (плашка заканчивается на 1650). */
function renderNewPlaceCard(ctx, slide, env, L) {
  const { W, H } = L;
  const align = textAlign(slide, L), valign = textVAlign(slide, L);
  const title = fieldBlock(ctx, slide, env, L, 'title', T.card150, 'title', COL_W);
  const addr = fieldBlock(ctx, slide, env, L, 'address', T.address50, 'body', COL_W, withEmoji('📍', true));
  const body = fieldBlock(ctx, slide, env, L, 'body', T.body50, 'body', 1076);
  // плашка: текст с полями 75 сверху и снизу
  const plate = boxBlock(body.height + 150, body.lines.length > 0);
  const items = [{ block: title }, { block: addr, gapAbove: 25 }, { block: plate, gapAbove: 60 }];
  const h = stackDown(items, 0);
  const [rTop, rBottom] = textRegion(slide, L);
  const top = placeIn(h, rTop, rBottom, valign, H / 2);
  stackDown(items, top);

  const photo = drawPhotoRect(ctx, env, 0, 0, W, H);
  drawShadeFor(ctx, W, H, 882, shadeStrength(slide, L), valign, top + h / 2);
  drawLogo(ctx, env, logoBox(slide, L, LOGO_BOX), WHITE);
  if (body.lines.length) {
    const boxTop = items[2].top;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.25)';
    ctx.shadowBlur = 4 * (env.k || 1);
    ctx.shadowOffsetY = 4 * (env.k || 1);
    ctx.fillStyle = paper(slide);
    ctx.globalAlpha = body.ghost ? Math.min(1, body.alpha + 0.5) : 1;
    roundRect(ctx, MARGIN, boxTop, COL_W, plate.height, 35);
    ctx.fill();
    ctx.restore();
    drawBlock(ctx, body, 182, boxTop + 75, BLACK, align, alphaOf(body));
  }
  drawBlock(ctx, title, MARGIN, items[0].top, ink(slide), align, alphaOf(title));
  drawBlock(ctx, addr, MARGIN, items[1].top, ink(slide), align, alphaOf(addr));
  const any = real(title) || real(addr) || real(body);
  return { overflow: any && (top < rTop || top + h > rBottom), photo };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* Мероприятия — обложка: большое число, подпись справа от него и даты. */
function renderEventsCover(ctx, slide, env, L, v2) {
  const { W, H } = L;
  const align = textAlign(slide, L), valign = textVAlign(slide, L);
  // v2 («обложка 2»): число крупнее, подпись в три строки справа от него,
  // даты — курсивом под подписью, начало даты на одной линии с подписью
  const num = fieldBlock(ctx, slide, env, L, 'number', v2 ? T.number650 : T.number500, 'title', 900);
  const numW = num.lines.length ? num.width + (v2 ? 50 : 20) : 0;
  const dates = fieldBlock(ctx, slide, env, L, 'dates', v2 ? T.dates90i : T.dates120, 'body',
    v2 ? Math.max(300, 1350 - MARGIN - numW) : COL_W);
  const label = fieldBlock(ctx, slide, env, L, 'label', v2 ? T.label180 : T.cover150, 'title', Math.max(300, 1350 - MARGIN - numW));

  // число и подпись — один ряд (низы выровнены), под ним через 100 даты
  const rowH = Math.max(num.height, label.height);
  const row = boxBlock(rowH, rowH > 0);
  const items = [{ block: row }, { block: dates, gapAbove: v2 ? 85 : 100 }];
  const h = stackDown(items, 0);
  const [rTop, rBottom] = textRegion(slide, L);
  const top = placeIn(h, rTop, rBottom, valign, H / 2);
  stackDown(items, top);

  const photo = drawPhotoRect(ctx, env, 0, 0, W, H);
  drawShadeFor(ctx, W, H, 882, shadeStrength(slide, L), valign, top + h / 2);
  drawCoverLogo(ctx, env, slide, L, LOGO_BOX, WHITE);
  const colW = Math.max(label.width, v2 && dates.lines.length ? dates.width : 0);
  const rowW = numW + colW;
  const a0 = rowAlign(align);
  const rowX = a0 === 'center' ? MARGIN + (COL_W - rowW) / 2 : a0 === 'right' ? MARGIN + COL_W - rowW : MARGIN;
  if (v2) {
    if (dates.lines.length) drawBlock(ctx, dates, rowX + numW, items[1].top, ink(slide), a0, alphaOf(dates), colW);
    if (arrowOn(slide, L)) drawArrow(ctx, ink(slide), dates.lines.length ? items[1].top + dates.cap / 2 : undefined);
  } else if (dates.lines.length) {
    // стрелка стоит справа на уровне дат — по правому краю даты заканчиваются перед ней
    const datesW = arrowOn(slide, L) && rowAlign(align) === 'right' ? ARROW_X - 40 - MARGIN : COL_W;
    drawBlock(ctx, dates, MARGIN, items[1].top, ink(slide), rowAlign(align), alphaOf(dates), datesW);
    if (arrowOn(slide, L)) drawArrow(ctx, ink(slide), items[1].top + dates.cap / 2);
  } else if (arrowOn(slide, L)) {
    drawArrow(ctx, ink(slide));
  }
  if (rowH > 0) {
    const a = a0;
    const rowBottom = items[0].top + rowH;
    drawBlock(ctx, num, rowX, rowBottom - num.height, ink(slide), 'left', alphaOf(num));
    drawBlock(ctx, label, rowX + numW, rowBottom - label.height, ink(slide), a, alphaOf(label), v2 ? colW : label.width);
  }
  const any = real(num) || real(label) || real(dates);
  const tooWide = real(num) && num.width > 1260 - 300;
  return { overflow: any && (top < rTop || top + h > rBottom || tooWide), photo };
}

/* Мероприятия — карточка: полароид со скрепкой, справа название/дата/место,
   снизу описание. В макете колонка справа — по центру полароида. */
const POLAROID_MID = 682;      // центр полароида по высоте
const POLAROID_BOTTOM = 1116;  // низ рамки полароида

function renderEventCard(ctx, slide, env, L) {
  const { W, H } = L;
  const align = textAlign(slide, L), valign = textVAlign(slide, L);
  ctx.fillStyle = paper(slide); ctx.fillRect(0, 0, W, H);
  drawGrid(ctx);
  if (nyTheme(slide)) drawNewYear(ctx, env);
  drawLogo(ctx, env, logoBox(slide, L, LOGO_BOX), BLACK);
  const f = frameOf(slide);
  const pq = frameQuad(f, POLAROID.cx, POLAROID.cy, POLAROID);
  drawPolaroidFrame(ctx, env, pq);
  const photo = drawPhotoQuad(ctx, env, pq);
  if (f) {
    ctx.save();
    ctx.translate(POLAROID.cx + f.x, POLAROID.cy + f.y);
    ctx.scale(f.s, f.s);
    ctx.translate(-POLAROID.cx, -POLAROID.cy);
  }
  drawPaperClip(ctx);
  if (f) ctx.restore();

  const colX = 796, colW = 554;
  const title = fieldBlock(ctx, slide, env, L, 'title', T.event120, 'title', colW);
  // строки «когда / где / сколько стоит»: каждую можно выключить в форме,
  // тогда следующие поднимаются на её место
  const date = fieldBlock(ctx, slide, env, L, 'date', T.event65, 'body', colW, withEmoji('🗓️', true));
  const place = fieldBlock(ctx, slide, env, L, 'place', T.event65, 'body', 457, withEmoji('📍', true));
  const price = fieldBlock(ctx, slide, env, L, 'price', T.event65, 'body', colW, withEmoji('💵', true));
  const items = [{ block: title }, { block: date, gapAbove: 89 }, { block: place, gapAbove: 50 },
                 { block: price, gapAbove: 50 }];
  // первая строка после названия всегда отстоит на 89, как дата в макете
  const firstInfo = items.slice(1).find(i => i.block.lines.length);
  if (firstInfo) firstInfo.gapAbove = 89;
  // колонка: по центру полароида (не выше логотипа), сверху — под логотипом,
  // снизу — по низу рамки
  const h = stackDown(items, 0);
  const colTop = placeIn(h, LOGO_SAFE, valign === 'bottom' ? POLAROID_BOTTOM : 1240, valign, POLAROID_MID);
  stackDown(items, colTop);
  drawBlock(ctx, title, colX, items[0].top, EVENT_RED, align, alphaOf(title), colW);
  drawBlock(ctx, date, colX, items[1].top, BLACK, align, alphaOf(date), colW);
  drawBlock(ctx, place, colX, items[2].top, BLACK, align, alphaOf(place), colW);
  drawBlock(ctx, price, colX, items[3].top, BLACK, align, alphaOf(price), colW);

  // описание под полароидом: сверху полосы, «снизу» — прижато к низу
  const body = fieldBlock(ctx, slide, env, L, 'body', T.body50t, 'body', 1217);
  const bodyLimit = logoSpot(slide, L)[0] === 'b' ? CARD_BOTTOM : 1710;   // логотип внизу — описание над ним
  // описание держится под рамкой: подвинули полароид — верх полосы едет за ним
  const frameBottom = POLAROID.cy + POLAROID.h / 2 + POLAROID.bottom;
  const bodyMin = f ? Math.max(LOGO_SAFE, 1309 + framePoint(f, POLAROID.cx, POLAROID.cy, 0, frameBottom)[1] - frameBottom) : 1309;
  const bodyTop = valign === 'bottom' ? bodyLimit - body.height : bodyMin;
  drawBlock(ctx, body, 88, bodyTop, BLACK, align, alphaOf(body));
  const colOverflow = (real(title) || real(date) || real(place) || real(price)) &&
    (colTop < LOGO_SAFE || colTop + h > 1240);
  const bodyOverflow = real(body) && (bodyTop < bodyMin || bodyTop + body.height > bodyLimit);
  return { overflow: colOverflow || bodyOverflow, photo };
}

/* Коммерция — карточка с фото сверху. В макете полоса фото подстраивается
   под объём текста (текст прижат к низу, от фото до заголовка — 126).
   Сверху / по центру: фото как в макете (1151), текст — под ним. */
const COM_BAND = 1151;

function renderCommerceTop(ctx, slide, env, L) {
  const { W, H } = L;
  const align = textAlign(slide, L), valign = textVAlign(slide, L);
  ctx.fillStyle = paper(slide); ctx.fillRect(0, 0, W, H);
  drawGrid(ctx);
  const title = fieldBlock(ctx, slide, env, L, 'title', T.card120, 'title', COL_W);
  const body = fieldBlock(ctx, slide, env, L, 'body', T.body50, 'body', COL_W);
  const items = [{ block: title }, { block: body, gapAbove: 70 }];
  const h = stackDown(items, 0);
  const MIN = 640, MAX = 1420;
  // логотип внизу — текст заканчивается над ним
  const logoBelow = logoSpot(slide, L)[0] === 'b';
  const bottom = logoBelow ? CARD_BOTTOM : COVER_BOTTOM;
  let band = COM_BAND;
  let textTop = band + 126;
  if (h > 0) {
    const fits = h <= bottom - (COM_BAND + 126);
    if (valign !== 'bottom' && fits) textTop = placeIn(h, COM_BAND + 126, bottom, valign);
    else { textTop = bottom - h; band = textTop - 126; }
  }
  if (band < MIN) { band = MIN; textTop = band + 126; }
  band = Math.min(band, MAX);
  stackDown(items, textTop);
  const overflow = (real(title) || real(body)) && textTop + h > (logoBelow ? CARD_BOTTOM : 1720);
  const photo = drawPhotoRect(ctx, env, 0, 0, W, band);
  // на фото логотип белый, на белом поле — чёрный
  const logo = logoBox(slide, L, LOGO_BOX);
  drawLogo(ctx, env, logo, logo.y + logo.h / 2 < band ? WHITE : BLACK);
  drawBlock(ctx, title, MARGIN, items[0].top, BLACK, align, alphaOf(title));
  drawBlock(ctx, body, MARGIN, items[1].top, BLACK, align, alphaOf(body));
  return { overflow, photo };
}

/* Коммерция — карточка с фото снизу: текст сверху, под ним фото до низа
   (в макете фото начинается на 139 ниже текста). По центру / снизу: фото
   как в макете (с 649), текст — в полосе над ним. */
const COM_BAND_TOP = 649;

function renderCommerceBottom(ctx, slide, env, L) {
  const { W, H } = L;
  const align = textAlign(slide, L), valign = textVAlign(slide, L);
  ctx.fillStyle = paper(slide); ctx.fillRect(0, 0, W, H);
  drawGrid(ctx);
  const title = fieldBlock(ctx, slide, env, L, 'title', T.card120, 'title', COL_W);
  const body = fieldBlock(ctx, slide, env, L, 'body', T.body50, 'body', COL_W);
  const items = [{ block: title }, { block: body, gapAbove: 57 }];
  const h = stackDown(items, 0);
  // логотип вверху — текст начинается под ним
  const top0 = logoSpot(slide, L)[0] === 't' ? LOGO_SAFE : CARD_TOP;
  let bandTop = COM_BAND_TOP;
  let textTop = top0;
  if (h > 0) {
    const fits = h <= COM_BAND_TOP - 139 - top0;
    if (valign !== 'top' && fits) textTop = placeIn(h, top0, COM_BAND_TOP - 139, valign);
    else bandTop = top0 + h + 139;
  }
  stackDown(items, textTop);
  const MAX_TOP = 1160;
  const overflow = (real(title) || real(body)) && bandTop > MAX_TOP;
  bandTop = Math.min(Math.max(bandTop, 380), MAX_TOP);
  const photo = drawPhotoRect(ctx, env, 0, bandTop, W, H - bandTop);
  const logo = logoBox(slide, L, LOGO_BOX_BOTTOM);
  drawLogo(ctx, env, logo, logo.y + logo.h / 2 > bandTop ? WHITE : BLACK);
  drawBlock(ctx, title, MARGIN, items[0].top, BLACK, align, alphaOf(title));
  drawBlock(ctx, body, MARGIN, items[1].top, BLACK, align, alphaOf(body));
  return { overflow, photo };
}

/* Киноафиша — карточка фильма: кадр на весь слайд, тень, название,
   белая плашка («Премьера: 17 сентября») и описание (в макете — снизу). */
function renderKinoCard(ctx, slide, env, L) {
  const { W, H } = L;
  const align = textAlign(slide, L), valign = textVAlign(slide, L);
  const title = fieldBlock(ctx, slide, env, L, 'title', T.kino150, 'title', COL_W);
  const badge = fieldBlock(ctx, slide, env, L, 'badge', T.body42, 'body', COL_W - 120);
  const body = fieldBlock(ctx, slide, env, L, 'body', T.body42, 'body', COL_W);
  // плашка: поля 57 по бокам, 21 над прописными и 22 под строкой — как в макете
  const scale = badge.size / 42;
  const padX = 57 * scale, padTop = 21 * scale, padBottom = 22 * scale;
  const boxH = badge.height + padTop + padBottom;
  const boxW = badge.width + padX * 2 + 5 * scale;
  const pill = boxBlock(boxH, badge.lines.length > 0);
  const items = [{ block: title }, { block: pill, gapAbove: 60 }, { block: body, gapAbove: 38 }];
  const h = stackDown(items, 0);
  const [rTop, rBottom] = textRegion(slide, L);
  const top = placeIn(h, rTop, rBottom, valign, H / 2);
  stackDown(items, top);

  const photo = drawPhotoRect(ctx, env, 0, 0, W, H);
  drawShadeFor(ctx, W, H, 853, shadeStrength(slide, L), valign, top + h / 2);
  drawLogo(ctx, env, logoBox(slide, L, LOGO_BOX), WHITE);
  if (badge.lines.length) {
    const a = rowAlign(align);
    const pillX = a === 'center' ? MARGIN + (COL_W - boxW) / 2 : a === 'right' ? MARGIN + COL_W - boxW : MARGIN;
    const boxTop = items[1].top;
    ctx.save();
    ctx.globalAlpha = badge.ghost ? Math.min(1, badge.alpha + 0.5) : 1;
    ctx.fillStyle = paper(slide);
    roundRect(ctx, pillX, boxTop, boxW, boxH, boxH / 2);
    ctx.fill();
    ctx.restore();
    drawBlock(ctx, badge, pillX + padX, boxTop + padTop, BLACK, a, alphaOf(badge), badge.width);
  }
  drawBlock(ctx, title, MARGIN, items[0].top, ink(slide), align, alphaOf(title));
  drawBlock(ctx, body, MARGIN, items[2].top, ink(slide), align, alphaOf(body));
  const any = real(title) || real(badge) || real(body);
  return { overflow: any && (top < rTop || top + h > rBottom), photo };
}

/* Пост: заголовок крупно (в макете — по центру снизу). */
function renderPost(ctx, slide, env, L) {
  const { W, H } = L;
  const align = textAlign(slide, L), valign = textVAlign(slide, L);
  const maxW = 1135;
  const title = fieldBlock(ctx, slide, env, L, 'title', T.post200, 'title', maxW);
  const [rTop, rBottom] = textRegion(slide, L);
  const top = placeIn(title.height, rTop, rBottom, valign, H / 2);
  const photo = drawPhotoRect(ctx, env, 0, 0, W, H);
  drawShadeFor(ctx, W, H, 882, shadeStrength(slide, L), valign, top + title.height / 2);
  drawLogo(ctx, env, logoBox(slide, L, LOGO_BOX), WHITE);
  drawBlock(ctx, title, (W - maxW) / 2, top, ink(slide), align, alphaOf(title));
  return { overflow: real(title) && (top < rTop || top + title.height > rBottom), photo };
}

/* Рилс 1080×1920: логотип и заголовок в безопасной зоне обложки
   (по высоте 680…1493 — то, что видно в сетке профиля). */
const REELS_TOP = 680, REELS_BOTTOM = 1493;
const REELS_SAFE_TOP = 535;      // верх безопасной зоны (там логотип в макете)
const REELS_LOGO_ABOVE = 1348;   // низ текста, когда логотип внизу зоны
const REELS_LOGO = { x: 832, y: 535, w: 118, h: 100.14 };

function renderReels(ctx, slide, env, L) {
  const { W, H } = L;
  const align = textAlign(slide, L), valign = textVAlign(slide, L);
  const maxW = 741;
  const title = fieldBlock(ctx, slide, env, L, 'title', T.reels150, 'title', maxW);
  const [rTop, rBottom] = textRegion(slide, L);
  const top = placeIn(title.height, rTop, rBottom, valign);
  const photo = drawPhotoRect(ctx, env, 0, 0, W, H);
  drawShadeFor(ctx, W, H, 830, shadeStrength(slide, L), valign, top + title.height / 2);
  drawLogo(ctx, env, logoBox(slide, L, REELS_LOGO), WHITE);
  drawBlock(ctx, title, (W - maxW) / 2, top, ink(slide), align, alphaOf(title));
  return { overflow: real(title) && (top < rTop || top + title.height > rBottom), photo };
}

/*
 * Погода — сторис 1080×1920: дата, под ней две колонки — эмодзи погоды и
 * «Утром / Днем / Вечером» с температурой, эмодзи денег и курсы валют.
 * Подписи «Утром…» не редактируются; меняются дата, эмодзи, температура,
 * знаки валют и курсы. Координаты — с готовых сторис (по центру слайда:
 * верх даты 575, низ курсов 1402). Затемнение — ровное по всему фото.
 */
const WEATHER_ROWS = [['tMorn', 'Утром'], ['tDay', 'Днем'], ['tEve', 'Вечером']];
const WEATHER_RATES = [['curA', 'rateA'], ['curB', 'rateB'], ['curC', 'rateC']];
const WEATHER_LOGO = { x: 848, y: 119, w: 152, h: 130 };
const WEATHER_DIM = 0.6;   // затемнение при 100 %

/* Дата для сторис: «12 октября». */
function ruDayMonth(d = new Date()) {
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}

/* Температура: «12» → «+12», «-3» → «−3» (настоящий минус); с градусом,
   словами и т. п. — как набрано. */
function formatTemp(text) {
  const t = text.trim();
  const m = t.match(/^([+\-−–]?)\s*(\d+(?:[.,]\d+)?)$/);
  if (!m) return text;
  if (/^0+(?:[.,]0+)?$/.test(m[2])) return m[2];
  return (m[1] && m[1] !== '+' ? '−' : '+') + m[2];
}

function renderWeather(ctx, slide, env, L) {
  const { W, H } = L;
  const valign = textVAlign(slide, L);
  const sb = sizeScale(slide, 'body');
  const day = fieldBlock(ctx, slide, env, L, 'day', T.wday168, 'title', 980);
  const wicon = fieldBlock(ctx, slide, env, L, 'wicon', T.wicon150, 'body', 400);
  const ficon = fieldBlock(ctx, slide, env, L, 'ficon', T.wicon150, 'body', 400);
  const labels = WEATHER_ROWS.map(([, text]) => textBlock(ctx, text, T.wrow108, sb));
  const space = (() => {
    const b = labels[0];
    ctx.save(); ctx.font = b.font; setTracking(ctx, b.track);
    const w = measureTracked(ctx, ' ', b.track, b.stretch);
    ctx.restore();
    return w;
  })();
  const LEFT = 97, SYM_X = 637, SYM_W = 100, RATE_X = 762;
  const temps = WEATHER_ROWS.map(([key], i) =>
    fieldBlock(ctx, slide, env, L, key, T.wrow108, 'body', Math.max(60, 600 - labels[i].lines[0].width - space), formatTemp));
  const syms = WEATHER_RATES.map(([key]) => fieldBlock(ctx, slide, env, L, key, T.wrate110, 'body', 200));
  const rates = WEATHER_RATES.map(([, key]) => fieldBlock(ctx, slide, env, L, key, T.wrate110, 'body', W - RATE_X - 40));

  // колонка: дата, эмодзи (центр — 257 ниже низа даты), три строки
  // (прописные первой — 122 ниже центра эмодзи, курсы ещё на 12 ниже)
  const lead = T.wrow108.lead * sb * leadScale(slide, 'body');
  const iconC = day.height + 182 + 75 * sb;
  const rowsTop = iconC + 75 * sb + 47;
  const shift = 12 * sb;
  const rowH = i => Math.max(temps[i].height, labels[i].height);
  const h = rowsTop + 2 * lead + shift + Math.max(rowH(2), ...[syms[2], rates[2]].map(b => b.height));
  const row = logoSpot(slide, L)[0];
  const rTop = row === 't' ? 330 : 150, rBottom = row === 'b' ? 1500 : 1650;
  // по умолчанию (по центру) — как в макете: середина колонки на 988
  const top = placeIn(h, rTop, rBottom, valign, 575 + 827 / 2);

  const photo = drawPhotoRect(ctx, env, 0, 0, W, H);
  const dim = shadeStrength(slide, L) * WEATHER_DIM;
  if (dim > 0) { ctx.fillStyle = `rgba(0, 0, 0, ${dim})`; ctx.fillRect(0, 0, W, H); }
  drawLogo(ctx, env, logoBox(slide, L, WEATHER_LOGO), WHITE);

  const color = ink(slide);
  drawBlock(ctx, day, (W - 980) / 2, top, color, 'center', alphaOf(day));
  // эмодзи: середина картинки ≈ на 0,35 кегля выше базовой линии
  const iconTop = b => top + iconC + 0.35 * b.size - b.cap;
  drawBlock(ctx, wicon, 216 - 200, iconTop(wicon), color, 'center', alphaOf(wicon));
  drawBlock(ctx, ficon, 838 - 200, iconTop(ficon), color, 'center', alphaOf(ficon));
  WEATHER_ROWS.forEach((_, i) => {
    const y = top + rowsTop + i * lead;
    drawBlock(ctx, labels[i], LEFT, y, color);
    drawBlock(ctx, temps[i], LEFT + labels[i].lines[0].width + space, y, color, 'left', alphaOf(temps[i]));
    drawBlock(ctx, syms[i], SYM_X, y + shift, color, 'center', alphaOf(syms[i]), SYM_W);
    drawBlock(ctx, rates[i], RATE_X, y + shift, color, 'left', alphaOf(rates[i]));
  });
  const blocks = [day, wicon, ficon, ...temps, ...syms, ...rates];
  const wide = [...temps, ...rates].some(b => real(b) && b.lines.length > 1) || (real(day) && day.lines.length > 1);
  const overflow = blocks.some(real) && (wide || top < rTop || top + h > rBottom);
  return { overflow, photo };
}


/* ------------------------------------------------------------ WE Sport */
/*
 * Посты телеграм-канала @wesportmedia, 1280×720 (макет — 22 карточки
 * «Frame 2136139974», размеры сняты с SVG). Цветной фон, огромное слово
 * Bebas Neue (белое 10 %, на светлых фонах — тёмное 10 %), вырезанное фото
 * спортсмена, плашки «WE SPORT» (слева) и вид спорта (справа, белая с
 * чёрной обводкой 4). Слово начинается за левым краем и обрезается — так в
 * макете. Цвет и слово задаются видом спорта (SPORT_PRESETS) или вручную.
 */
const SPORT_W = 1280, SPORT_H = 720;
const SPORT_WORD = { font: 'sport', size: 787, lead: 700, track: 0 };    // прописные 551: 41 → 592
const SPORT_WORD_TOP = 41;
const SPORT_WORD_X = -120;          // слово уходит за левый край (свой цвет / неизвестный вид)
const SPORT_WORD_ALPHA = 0.1;
const SPORT_TAG = { font: 'sportLabel', size: 22, lead: 28.5, track: 0 };
const SPORT_PILL = { x: 50, y: 633, w: 186, h: 47 };   // «WE SPORT»
const SPORT_LABEL = { right: 1230, bottom: 680, padX: 18, padY: 15, border: 4, minH: 47 };
const SPORT_DARK = '#111111';

// где начинается слово в каждой карточке макета (подобрано по SVG до пикселя)
const SPORT_WORD_XS = {
  football: -136, tennis: -90, esports: -151, cricket: -144, hockey: -181, handball: -793,
  volleyball: -184, tabletennis: -122, basketball: -92, baseball: -125, rugby: -81, golf: -44,
  f1: -311, motorsport: -102, amfootball: -478, athletics: -141, chess: -170, boxing: -37,
  combat: -133, cycling: -52, swimming: -152, shooting: -109,
};
// фон, слово на фоне, подпись (с переносом, как в макете), цвет слова (на светлых
// фонах — тёмный) и его прозрачность, если не 10 %
const SPORT_PRESETS = [
  ['football', '#2FA05A', 'ФУТБОЛ', 'Футбол'],
  ['tennis', '#BFD03F', 'ТЕННИС', 'Теннис'],
  ['esports', '#7B5BD6', 'КИБЕРСПОРТ', 'Киберспорт', WHITE, 0.07],
  ['cricket', '#D8C27A', 'КРИКЕТ', 'Крикет'],
  ['hockey', '#8DD3FF', 'ХОККЕЙ', 'Хоккей'],
  ['handball', '#E72B80', 'ГАНДБОЛ', 'Гандбол'],
  ['volleyball', '#438EFF', 'ВОЛЕЙБОЛ', 'Волейбол'],
  ['tabletennis', '#FF5238', 'НАСТОЛЬНЫЙ', 'Настольный\nтеннис'],
  ['basketball', '#FF822F', 'БАСКЕТБОЛ', 'Баскетбол'],
  ['baseball', '#9E2B33', 'БЕЙСБОЛ', 'Бейсбол'],
  ['rugby', '#AC6513', 'РЕГБИ', 'Регби'],
  ['golf', '#A1E66A', 'ГОЛЬФ', 'Гольф'],
  ['f1', '#F81504', 'ФОРМУЛА-1', 'Формула-1'],
  ['motorsport', '#9AA3AD', 'АВТОСПОРТ', 'Автоспорт'],
  ['amfootball', '#5B3420', 'АМЕРИКАНСКИЙ', 'Американский\nфутбол'],
  ['athletics', '#F48C6E', 'ЛЁГКАЯ', 'Легкая\nатлетика'],
  ['chess', '#E8E2C8', 'ШАХМАТЫ', 'Шахматы', '#000000'],
  ['boxing', '#B32030', 'БОКС', 'Бокс'],
  ['combat', '#2B2B2B', 'СМЕШАННЫЕ', 'Единоборства'],
  ['cycling', '#FFCD35', 'ВЕЛОСПОРТ', 'Велоспорт', '#626262'],
  ['swimming', '#19C1D2', 'ПЛАВАНИЕ', 'Плавание'],
  ['shooting', '#DDDDDD', 'СТРЕЛЬБА', 'Стрельба', '#969696'],
].map(([id, color, word, label, ink, alpha]) => ({
  id, color, word, label, ink: ink || WHITE, alpha: alpha || SPORT_WORD_ALPHA, x: SPORT_WORD_XS[id] ?? SPORT_WORD_X }));
const SPORT_BY_ID = Object.fromEntries(SPORT_PRESETS.map(p => [p.id, p]));

function hexLuma(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}

/* Цвет фона и слова: вид спорта из opts.sport, цвет можно поменять (opts.bg). */
function sportStyle(slide) {
  const o = (slide && slide.opts) || {};
  const preset = SPORT_BY_ID[o.sport] || SPORT_PRESETS[0];
  const bg = /^#[0-9a-f]{6}$/i.test(o.bg || '') ? o.bg : preset.color;
  // свой цвет фона: на светлом слово тёмное, на тёмном — белое
  const wordColor = o.bg && o.bg !== preset.color ? (hexLuma(bg) > 0.6 ? '#000000' : WHITE) : preset.ink;
  return { preset, bg, wordColor, wordAlpha: o.bg && o.bg !== preset.color ? SPORT_WORD_ALPHA : preset.alpha };
}

/* Сдвиг слова по горизонтали (ползунок в форме), единицы макета. */
function sportWordX(slide) {
  const v = Number(slide && slide.opts && slide.opts.wordX);
  return sportStyle(slide).preset.x + (Number.isFinite(v) ? Math.max(-1200, Math.min(600, v)) : 0);
}

/*
 * Вырезанное фото: по высоте кадра, низом к низу, без обрезки по бокам
 * (вокруг — цвет фона). zoom увеличивает от низа, x — сдвиг центра
 * влево-вправо, y — только вниз (спортсмен не «висит» в воздухе).
 */
function drawSportPhoto(ctx, env, W, H) {
  const img = env.photo;
  const box = { shape: 'rect', x: 0, y: 0, w: W, h: H, deg: 0, applied: null };
  if (!img) return box;
  const [iw, ih] = mediaSize(img);
  if (!iw || !ih) return box;
  const t = env.transform || {};
  const zoom = Math.min(Math.max(t.zoom || 1, 1), 5);
  const s = H / ih * zoom;
  const dw = iw * s, dh = ih * s;
  const mx = W / 2 + dw / 2 - 80;     // от фото остаётся видно хотя бы 80
  const ox = Math.min(Math.max(t.x || 0, -mx), mx);
  const oy = Math.min(Math.max(t.y || 0, 0), dh * 0.8);
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
  if (t.flipH) {
    ctx.translate(W / 2 + ox, 0); ctx.scale(-1, 1);
    ctx.drawImage(img, -dw / 2, H - dh + oy, dw, dh);
  } else {
    ctx.drawImage(img, W / 2 + ox - dw / 2, H - dh + oy, dw, dh);
  }
  ctx.restore();
  box.applied = { x: ox, y: oy, scale: s };
  return box;
}

function renderSport(ctx, slide, env, L) {
  const { W, H } = L;
  const st = sportStyle(slide);
  ctx.fillStyle = st.bg;
  ctx.fillRect(0, 0, W, H);

  // слово на фоне: одна строка — как в макете; несколько — по центру того же места
  const word = fieldBlock(ctx, slide, env, L, 'word', SPORT_WORD, 'title', 1e6, t => t.toUpperCase());
  const wTop = SPORT_WORD_TOP - (word.height - word.cap) / 2;
  // подсказка (пустое поле) — тем же 10 %: слово и так фоновое
  drawBlock(ctx, word, sportWordX(slide), wTop, st.wordColor, 'left', st.wordAlpha);

  const photo = drawSportPhoto(ctx, env, W, H);

  // «WE SPORT»
  const p = SPORT_PILL;
  ctx.fillStyle = SPORT_DARK;
  ctx.fillRect(p.x, p.y, p.w, p.h);
  const we = textBlock(ctx, 'WE SPORT', SPORT_TAG);
  drawBlock(ctx, we, p.x, p.y + (p.h - we.cap) / 2, WHITE, 'center', 1, p.w);

  // вид спорта: белая плашка с обводкой, текст по правому краю
  const lab = fieldBlock(ctx, slide, env, L, 'tag', SPORT_TAG, 'body', 1e6, t => t.toUpperCase());
  let overflow = false;
  if (lab.lines.length) {
    const b = SPORT_LABEL;
    const bw = lab.width + 2 * b.padX;
    const bh = Math.max(b.minH, lab.height + 2 * b.padY);
    const bx = b.right - bw, by = b.bottom - bh + (bh > b.minH ? (bh - b.minH) / 2 : 0);
    ctx.fillStyle = SPORT_DARK;
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = paper(slide);
    ctx.fillRect(bx + b.border, by + b.border, bw - 2 * b.border, bh - 2 * b.border);
    drawBlock(ctx, lab, bx + b.padX, by + (bh - lab.height) / 2, SPORT_DARK, 'right', alphaOf(lab), lab.width);
    overflow = real(lab) && bx < p.x + p.w + 40;
  }
  return { overflow, photo };
}

/* ------------------------------------------------------- Вакансии ЦА */
/*
 * Телеграм-канал «Вакансии ЦА», пост 1080×1080 (макет «Frame 2136140013»,
 * размеры сняты с SVG: кривые текста → высота прописных и ширина строк при
 * Inter). Синий градиент, сверху белая плашка с компанией и «ВАКАНСИЯ»
 * справа, крупная должность, внизу слева строки «Доход / Формат / Город»
 * с линейками, справа белая волна с двумя полосками. Строки необязательные:
 * скрытые и пустые убираются, остальные прижимаются к низу.
 */
const JOB_W = 1080, JOB_H = 1080, JOB_X = 58;
const JOB_BG = ['#3C5BFF', '#182ABD'];
const JOB_TITLE = { font: 'body', size: 124, lead: 113, track: -9, weight: 700 };   // прописные 224 → 314
const JOB_TITLE_TOP = 224;
const JOB_COMPANY = { font: 'body', size: 39, track: -0.8, weight: 700 };
const JOB_PILL = { x: 58, y: 62.4, h: 62.2, padX: 43, minW: 140, maxW: 640 };
const JOB_PILL_TEXT = '#3856F8';
// логотип вместо названия (opts.companyMode = 'logo'): высота знака в плашке,
// у почти квадратных — побольше; ширина не больше maxW
const JOB_LOGO = { h: 34, hSquare: 42, maxW: 470, padX: 30 };
const JOB_KIND = { font: 'body', size: 29, track: 0.3, weight: 400 };
const JOB_KIND_RIGHT = 1021;
const JOB_VALUE = { font: 'body', size: 45.5, track: -1.8, weight: 700 };
const JOB_LABEL = { font: 'body', size: 18.5, track: 0, weight: 400 };
const JOB_ROWS = [['pay', 'Доход'], ['workFormat', 'Формат'], ['city', 'Город']];
const JOB_ROW = { right: 396, step: 75, lastLine: 961, base: 55, line: 2, gap: 24 };
const JOB_VALUE_COLOR = '#F2F0EA', JOB_LABEL_COLOR = '#D7DBFE', JOB_LINE_COLOR = '#6E7AD9';
const JOB_BLOB = 'M1200 638.7C1232.7 636.5 1261.3 660.5 1264.8 693.1L1267.5 718.7C1269.8 739.5 1282.5 757.7 1301.3 766.9L1324.5 778.3C1353.9 792.7 1366.7 827.8 1353.4 857.7L1343 881.3C1334.5 900.4 1336.5 922.6 1348.2 940L1362.5 961.4C1380.8 988.6 1374.3 1025.3 1347.9 1044.7L1327.1 1059.8C1310.1 1072.2 1300.7 1092.4 1302.2 1113.3L1303.9 1139C1306.2 1171.7 1282.2 1200.3 1249.6 1203.8L1224 1206.5C1203.1 1208.8 1184.9 1221.5 1175.7 1240.3L1164.4 1263.5C1150 1292.9 1114.9 1305.7 1084.9 1292.4L1061.4 1282C1042.2 1273.5 1020 1275.5 1002.6 1287.2L981.3 1301.5C954.1 1319.8 917.3 1313.3 898 1286.9L882.8 1266.1C870.5 1249.1 850.3 1239.7 829.4 1241.2L803.7 1242.9C771 1245.2 742.4 1221.2 738.9 1188.6L736.1 1163C733.9 1142.1 721.1 1123.9 702.3 1114.7L679.2 1103.4C649.7 1089 637 1053.9 650.2 1023.9L660.7 1000.4C669.1 981.2 667.2 959 655.5 941.7L641.1 920.3C622.8 893.1 629.3 856.3 655.8 837L676.6 821.8C693.5 809.5 702.9 789.3 701.5 768.4L699.7 742.7C697.5 710 721.5 681.4 754.1 677.9L779.7 675.1C800.5 672.9 818.7 660.1 827.9 641.3L839.3 618.2C853.7 588.7 888.8 576 918.7 589.2L942.3 599.7C961.4 608.1 983.6 606.2 1001 594.5L1022.4 580.1C1049.6 561.8 1086.3 568.3 1105.7 594.8L1120.8 615.6C1133.2 632.5 1153.4 641.9 1174.3 640.5L1200 638.7Z';
// полоски на волне: rect x, y, поворот −17.59° вокруг (x, y), градиент как у фона
const JOB_BARS = [[767.938, 847.072], [874.555, 808.391]];
const JOB_BAR = { w: 52.546, h: 148.853, deg: -17.5869, gx: 93.145, gy: 33.375 };
let jobBlobPath = null;

function drawJobDecor(ctx) {
  if (!jobBlobPath && typeof Path2D !== 'undefined') jobBlobPath = new Path2D(JOB_BLOB);
  ctx.save();
  ctx.fillStyle = WHITE;
  if (jobBlobPath) ctx.fill(jobBlobPath);
  for (const [x, y] of JOB_BARS) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(JOB_BAR.deg * Math.PI / 180);
    const g = ctx.createLinearGradient(0, 0, JOB_BAR.gx, JOB_BAR.gy);
    g.addColorStop(0, JOB_BG[0]); g.addColorStop(1, JOB_BG[1]);
    ctx.fillStyle = g;
    roundRect(ctx, 0, 0, JOB_BAR.w, JOB_BAR.h, JOB_BAR.w / 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function renderJob(ctx, slide, env, L) {
  const { W, H } = L;
  const bg = ctx.createLinearGradient(0, 0, 1064, 1080);
  bg.addColorStop(0, JOB_BG[0]); bg.addColorStop(1, JOB_BG[1]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  drawJobDecor(ctx);

  // компания — белая плашка-капсула
  const p = JOB_PILL;
  const o = slide.opts || {};
  const logoMode = o.companyMode === 'logo';
  const logo = logoMode && o.companyLogo && env.assets && env.assets.companyLogo ? env.assets.companyLogo(o.companyLogo) : null;
  // одной строкой (Enter в названии не переносит); с логотипом — пусто
  const company = logoMode ? textBlock(ctx, '', JOB_COMPANY)
    : fieldBlock(ctx, slide, env, L, 'company', JOB_COMPANY, 'body', 1e6, t => t.replace(/\s*\n\s*/g, ' '));
  if (logo) {
    const img = o.logoTint ? logo.mono : logo.color;
    const [iw, ih] = mediaSize(img);
    const a = iw / ih;
    let lh = a < 2 ? JOB_LOGO.hSquare : JOB_LOGO.h, lw = lh * a;
    if (lw > JOB_LOGO.maxW) { lw = JOB_LOGO.maxW; lh = lw / a; }
    const pw = Math.max(p.minW, lw + 2 * JOB_LOGO.padX);
    ctx.fillStyle = WHITE;
    roundRect(ctx, p.x, p.y, pw, p.h, p.h / 2);
    ctx.fill();
    ctx.save();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, p.x + (pw - lw) / 2, p.y + (p.h - lh) / 2, lw, lh);
    ctx.restore();
  } else if (logoMode && env.ghost) {
    // логотип ещё не выбран (или его нет на этом устройстве) — бледная подсказка
    const ph = textBlock(ctx, 'Логотип', JOB_COMPANY);
    const pw = Math.max(p.minW, ph.width + 2 * p.padX);
    ctx.save();
    ctx.globalAlpha = typeof env.ghostAlpha === 'number' ? env.ghostAlpha : GHOST_ALPHA;
    ctx.fillStyle = WHITE;
    roundRect(ctx, p.x, p.y, pw, p.h, p.h / 2);
    ctx.fill();
    ctx.restore();
    drawBlock(ctx, ph, p.x, p.y + (p.h - ph.cap) / 2, WHITE, 'center', 0.55, pw);
  }
  if (company.lines.length) {
    const pw = Math.max(p.minW, company.width + 2 * p.padX);
    ctx.fillStyle = WHITE;
    roundRect(ctx, p.x, p.y, pw, p.h, p.h / 2);
    ctx.fill();
    drawBlock(ctx, company, p.x, p.y + (p.h - company.cap) / 2, JOB_PILL_TEXT, 'center', alphaOf(company), pw);
  }
  // «ВАКАНСИЯ» справа, по центру плашки
  const kind = fieldBlock(ctx, slide, env, L, 'jobKind', JOB_KIND, 'body', 420, t => t.toUpperCase());
  drawBlock(ctx, kind, JOB_KIND_RIGHT - kind.width, p.y + p.h / 2 - kind.cap / 2, WHITE, 'right', alphaOf(kind), kind.width);

  // строки «Доход / Формат / Город»: видимые прижаты к низу
  const r = JOB_ROW;
  const rows = [];
  for (const [key, label] of JOB_ROWS) {
    const lab = textBlock(ctx, label, JOB_LABEL, sizeScale(slide, 'body'));
    const room = r.right - JOB_X - lab.width - r.gap;
    let val = fieldBlock(ctx, slide, env, L, key, JOB_VALUE, 'body', 1e6);
    // длинное значение — уменьшаем кегль, чтобы осталось в одну строку
    if (val.width > room && val.lines.length === 1) {
      const st = Object.assign({}, JOB_VALUE, { size: JOB_VALUE.size * room / val.width, track: JOB_VALUE.track * room / val.width });
      const v2 = fieldBlock(ctx, slide, env, L, key, st, 'body', 1e6);
      if (v2.size >= JOB_VALUE.size * 0.55) val = v2;
    }
    if (val.lines.length) rows.push({ lab, val, room });
  }
  let overflow = false;
  const firstLine = r.lastLine - (rows.length - 1) * r.step;
  rows.forEach((row, i) => {
    const y = firstLine + i * r.step;
    ctx.fillStyle = JOB_LINE_COLOR;
    ctx.fillRect(JOB_X, y - r.line / 2, r.right - JOB_X, r.line);
    const base = y + r.base;
    drawBlock(ctx, row.lab, JOB_X, base - row.lab.cap, JOB_LABEL_COLOR, 'left', 1, row.lab.width);
    const v = row.val;
    drawBlock(ctx, v, r.right - v.width, base - v.height, JOB_VALUE_COLOR, 'right', alphaOf(v), v.width);
    if (real(v) && (v.width > row.room + 1 || v.lines.length > 1)) overflow = true;
  });

  // должность — сверху, переносится по словам
  const title = fieldBlock(ctx, slide, env, L, 'title', JOB_TITLE, 'title', W - 2 * JOB_X);
  drawBlock(ctx, title, JOB_X, JOB_TITLE_TOP, WHITE, 'left', alphaOf(title));
  const limit = (rows.length ? firstLine : H) - 40;
  if (real(title) && JOB_TITLE_TOP + title.height + title.size * 0.22 > limit) overflow = true;
  if (real(company) && company.width + 2 * p.padX > p.maxW) overflow = true;
  return { overflow };
}

/*
 * Все макеты. fields — какие поля есть у слайда (порядок = порядок в форме),
 * photo — есть ли место под фото, shade — есть ли «тень» (затемнение),
 * arrow — 'on' (стрелка в макете есть) / 'off' (можно включить),
 * sections — сколько блоков «заголовок + текст» можно добавить (см. sectionCount),
 * align / valign — выравнивание и расположение текста в макете (их можно
 * поменять на слайде), plain — поля без жирного/курсива (шрифт без них),
 * logo — где логотип в макете (tr, если не указано; см. logoBox),
 * logoFrame — рамка для 8 точек логотипа, если не как у постов,
 * frame — у рамки под фото (стопка, полароид) можно менять место и размер
 * (slide.opts.frame, см. frameOf); значение — подпись раздела в форме.
 */
/*
 * WE project — анонс статьи, сторис 1080×1920 (не из Figma — сняты с
 * примеров владельца): фото сверху на всю ширину, под ним на белом
 * заголовок Raleway Bold 64/70 и текст Raleway Medium 43/48, внизу
 * «Подробнее ›». Текст прижат к низу (последняя строка — над кнопкой),
 * фото занимает всё, что выше, как в «Коммерции» (com-top). Без логотипа.
 */
const WE_X = 90, WE_W = 935;
const WE_TITLE_MIN = 55;      // заголовок можно уменьшить до этого кегля
const WE_TEXT_BOTTOM = 1620;   // базовая линия последней строки текста
const WE_PHOTO_GAP = 110;      // от низа фото до верха заголовка
const WE_MORE_TOP = 1703;      // верх прописных «Подробнее»
const WE_BAND_MIN = 560, WE_BAND_MAX = 1100;

function drawChevron(ctx, x, capTop, h, color) {
  ctx.save();
  ctx.strokeStyle = color; ctx.lineWidth = 4.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x, capTop - h * 0.06);
  ctx.lineTo(x + h * 0.48, capTop + h * 0.5);
  ctx.lineTo(x, capTop + h * 1.06);
  ctx.stroke();
  ctx.restore();
}

function renderWeArticle(ctx, slide, env, L) {
  const { W, H } = L;
  const align = textAlign(slide, L), valign = textVAlign(slide, L);
  ctx.fillStyle = paper(slide); ctx.fillRect(0, 0, W, H);
  // заголовок подгоняется: если кегль чуть меньше (до WE_TITLE_MIN)
  // экономит строку — берём его, чтобы строки заполняли ширину, как у текста
  let title = fieldBlock(ctx, slide, env, L, 'title', T.we64, 'title', WE_W);
  for (let sz = T.we64.size - 1; sz >= WE_TITLE_MIN && title.lines.length > 1; sz--) {
    const st = Object.assign({}, T.we64, { size: sz, lead: T.we64.lead * sz / T.we64.size });
    const b = fieldBlock(ctx, slide, env, L, 'title', st, 'title', WE_W);
    if (b.lines.length < title.lines.length) title = b;
  }
  const body = fieldBlock(ctx, slide, env, L, 'body', T.we43, 'body', WE_W);
  const more = fieldBlock(ctx, slide, env, L, 'more', T.weMore43, 'body', WE_W);
  const items = [{ block: title }, { block: body, gapAbove: 60 }];
  const h = stackDown(items, 0);
  const bottom = more.lines.length ? WE_TEXT_BOTTOM : WE_MORE_TOP + 40;
  let textTop = bottom - h;
  let band = textTop - WE_PHOTO_GAP;
  if (band > WE_BAND_MAX) {
    // мало текста: фото не больше WE_BAND_MAX, текст — сверху / по центру / снизу
    band = WE_BAND_MAX;
    textTop = placeIn(h, band + WE_PHOTO_GAP, bottom, valign);
  }
  if (band < WE_BAND_MIN) { band = WE_BAND_MIN; textTop = band + WE_PHOTO_GAP; }
  stackDown(items, textTop);
  const overflow = (real(title) || real(body)) && textTop + h > bottom + 4;
  const photo = drawPhotoRect(ctx, env, 0, 0, W, band);
  drawBlock(ctx, title, WE_X, items[0].top, BLACK, align, alphaOf(title));
  drawBlock(ctx, body, WE_X, items[1].top, BLACK, align, alphaOf(body));
  if (more.lines.length) {
    drawBlock(ctx, more, WE_X, WE_MORE_TOP, BLACK, 'left', alphaOf(more));
    const w = Math.max(...more.lines.map(l => l.width || 0));
    ctx.globalAlpha = alphaOf(more);
    drawChevron(ctx, WE_X + w + 26, WE_MORE_TOP, more.cap || 31, BLACK);
    ctx.globalAlpha = 1;
  }
  return { overflow, photo };
}

const POST = [1440, 1800];

const LAYOUTS = {
  'zav-cover': {
    name: 'Заведения — обложка', short: 'Обложка', size: POST,
    fields: ['title', 'subtitle'], photo: true, shade: true,
    align: 'center', valign: 'bottom',
    ph: { title: 'Заведения Душанбе', subtitle: 'где хочется начать вкусное утро' },
    render: (ctx, s, env, L) => renderCover(ctx, s, env, L, {
      shadeTop: 1093, maxW: 1300, title: T.display115, sub: T.sub60 }),
  },
  'int-cover': {
    name: 'Интервью — обложка', short: 'Обложка', size: POST,
    fields: ['title', 'subtitle'], photo: true, shade: true, align: 'left', valign: 'bottom',
    render: (ctx, s, env, L) => renderCover(ctx, s, env, L, {
      shadeTop: 882, title: T.cover150, sub: T.sub60 }),
  },
  'int-card': {
    name: 'Интервью — карточка', short: 'Вопрос-ответ', size: POST,
    fields: ['title', 'body'], photo: false, sections: 4, align: 'left', valign: 'top', logo: 'br',
    ph: { title: env => String(env.cardNo || 1).padStart(2, '0') + '. Заголовок',
          body: 'Текст ответа. Пустая строка — новый абзац.',
          titleN: 'Ещё заголовок', bodyN: 'Текст' },
    render: renderInterviewCard,
  },
  'fav-cover': {
    name: 'Любимые места — обложка', short: 'Обложка', size: POST,
    fields: ['title', 'subtitle'], photo: true, shade: true, arrow: 'on', align: 'left', valign: 'bottom',
    render: (ctx, s, env, L) => renderCover(ctx, s, env, L, {
      shadeTop: 882, title: T.cover180, sub: T.sub80 }),
  },
  'fav-card': {
    name: 'Любимые места — карточка', short: 'Стопка фото', size: POST,
    fields: ['title', 'body'], photo: true, arrow: 'on', align: 'center', valign: 'top', frame: 'Стопка фото',
    ph: { title: 'Название места', body: 'Пара предложений о месте — почему его любят жители.' },
    render: renderFavoriteCard,
  },
  'new-cover': {
    name: 'Новые места — обложка', short: 'Обложка', size: POST,
    fields: ['title', 'subtitle'], photo: true, shade: true, arrow: 'on', align: 'left', valign: 'bottom',
    ph: { title: 'НОВЫЕ МЕСТА\nВ АСТАНЕ', subtitle: 'Смотреть' },
    render: (ctx, s, env, L) => renderCover(ctx, s, env, L, {
      shadeTop: 935, title: T.display115, sub: T.sub80i }),
  },
  'new-card': {
    name: 'Новые места — карточка', short: 'Заведение', size: POST,
    fields: ['title', 'address', 'body'], photo: true, shade: true, align: 'left', valign: 'bottom',
    ph: { title: 'Заведение', body: 'Короткое описание: что за место, чем удивит, средний чек.' },
    render: renderNewPlaceCard,
  },
  'ev-cover': {
    name: 'Мероприятия — обложка', short: 'Обложка', size: POST,
    fields: ['number', 'label', 'dates'], photo: true, shade: true, arrow: 'on', align: 'left', valign: 'bottom',
    render: renderEventsCover,
  },
  'ev-cover2': {
    name: 'Мероприятия — обложка 2', short: 'Обложка 2', size: POST,
    fields: ['number', 'label', 'dates'], photo: true, shade: true, arrow: 'off', align: 'left', valign: 'bottom',
    render: (ctx, s, env, L) => renderEventsCover(ctx, s, env, L, true),
  },
  'ev-card': {
    name: 'Мероприятия — карточка', short: 'Событие', size: POST,
    fields: ['title', 'date', 'place', 'price', 'body'], photo: true, align: 'left', valign: 'middle', ny: true, frame: 'Полароид',
    ph: { title: 'Название\nсобытия', place: 'WE Kitchen', body: 'Описание события: что, где и почему стоит сходить.' },
    render: renderEventCard,
  },
  'com-cover': {
    name: 'Коммерция — обложка', short: 'Обложка', size: POST,
    fields: ['title', 'subtitle'], photo: true, shade: true, align: 'left', valign: 'bottom',
    render: (ctx, s, env, L) => renderCover(ctx, s, env, L, {
      shadeTop: 882, title: T.cover180, sub: T.sub60 }),
  },
  'com-top': {
    name: 'Коммерция — фото сверху', short: 'Фото сверху', size: POST,
    fields: ['title', 'body'], photo: true, align: 'left', valign: 'bottom',
    ph: { body: 'Текст карточки: пара-тройка предложений о товаре или услуге.' },
    render: renderCommerceTop,
  },
  'com-bottom': {
    name: 'Коммерция — фото снизу', short: 'Фото снизу', size: POST,
    fields: ['title', 'body'], photo: true, align: 'left', valign: 'top', logo: 'br',
    ph: { body: 'Текст карточки: пара-тройка предложений о товаре или услуге.' },
    render: renderCommerceBottom,
  },
  'kino-cover': {
    name: 'Киноафиша — обложка', short: 'Обложка', size: POST,
    fields: ['title', 'subtitle'], photo: true, shade: true, align: 'center', valign: 'bottom', logo: 'tc',
    plain: ['subtitle'],   // подзаголовок набран Bravo Pro — жирного/курсива у него нет
    ph: { title: 'Киноафиша Узбекистана', subtitle: 'Самые ожидаемые премьеры сентября' },
    render: (ctx, s, env, L) => renderCover(ctx, s, env, L, {
      shadeTop: 882, maxW: 1260, gap: 35,
      logo: { x: 644, y: 148, w: 152, h: 130 },   // логотип по центру
      title: T.kino191, sub: T.kino103 }),
  },
  'kino-card': {
    name: 'Киноафиша — фильм', short: 'Фильм', size: POST,
    fields: ['title', 'badge', 'body'], photo: true, shade: true, align: 'left', valign: 'bottom',
    ph: { title: 'Название фильма', body: 'Коротко о фильме: жанр, режиссёр, чем зацепит и для кого.' },
    render: renderKinoCard,
  },
  'post': {
    name: 'Пост', short: 'Пост', size: POST,
    fields: ['title'], photo: true, shade: true, align: 'center', valign: 'bottom',
    ph: { title: 'Заголовок новости крупно, в две-три строки' },
    render: renderPost,
  },
  'reels': {
    name: 'Рилс — обложка', short: 'Рилс', size: [1080, 1920],
    fields: ['title'], photo: true, shade: true, align: 'center', valign: 'bottom',
    logoFrame: { x0: 130, x1: 950, y0: REELS_SAFE_TOP, y1: REELS_BOTTOM },
    ph: { title: 'Заголовок рилс в две-три строки' },
    render: renderReels,
  },
  'weather': {
    name: 'Погода — сторис', short: 'Погода', size: [1080, 1920],
    fields: ['day', 'wicon', 'tMorn', 'tDay', 'tEve', 'ficon', 'curA', 'rateA', 'curB', 'rateB', 'curC', 'rateC'],
    photo: true, shade: true, shadeDefault: 0.4, valign: 'middle', fixedAlign: true,
    sizeKeys: { body: 'tMorn' },   // «Размер текста» в пунктах — по строкам погоды, не по эмодзи
    logoFrame: { x0: 80, x1: 1000, y0: 119, y1: 1650 },
    // при создании слайда: сегодняшняя дата, эмодзи и знаки валют как в макете
    defaults: () => ({ day: ruDayMonth(), wicon: '☀️', ficon: '💵', curA: '$', curB: '€', curC: '₽' }),
    ph: { day: () => ruDayMonth(), wicon: '☀️', ficon: '💵', tMorn: '+12', tDay: '+18', tEve: '+14',
          curA: '$', curB: '€', curC: '₽', rateA: '87,45', rateB: '102,16', rateC: '1,046' },
    render: renderWeather,
  },
  'we-article': {
    name: 'WE project — анонс статьи', short: 'Анонс', size: [1080, 1920],
    fields: ['title', 'body', 'more'], photo: true, align: 'left', valign: 'bottom', noLogo: true, project: 'weproject',   // логотипа в анонсе нет
    defaults: () => ({ more: 'Подробнее' }),
    ph: { title: 'Заголовок статьи в две-три строки', more: 'Подробнее',
          body: 'Пара предложений о том, о чём статья и почему её стоит прочитать.' },
    render: renderWeArticle,
  },
  'ws-post': {
    name: 'WE Sport — пост', short: 'Пост', size: [SPORT_W, SPORT_H],
    fields: ['word', 'tag'], photo: true, sport: true, project: 'wesport', fixedAlign: true, noLook: true,
    sizeKeys: { title: 'word', body: 'tag' },
    defaults: () => ({ word: SPORT_PRESETS[0].word, tag: SPORT_PRESETS[0].label }),
    ph: { word: 'ФУТБОЛ', tag: 'Футбол' },
    render: renderSport,
  },
  'job-post': {
    name: 'Вакансии ЦА — пост', short: 'Вакансия', size: [JOB_W, JOB_H],
    fields: ['title', 'company', 'jobKind', 'pay', 'workFormat', 'city'],
    project: 'vacancy', fixedAlign: true, noLogo: true, noLook: true, companyLogo: true,
    sizeKeys: { title: 'title', body: 'pay' },
    defaults: () => ({ jobKind: 'Вакансия' }),
    ph: { title: 'Специалист по внутреннему аудиту', company: 'Finka Bank', jobKind: 'Вакансия',
          pay: '5000 ₸', workFormat: 'Офис', city: 'Бишкек' },
    render: renderJob,
  },
};

/*
 * Коллажи для сайта («We project»): сетка равных ячеек без полей, размеры
 * кадров — как в файле «коллажи.svg». Вертикальные — для мобильной версии,
 * горизонтальные — для десктопа; отличаются числом фото. Текста и логотипа
 * нет, в каждой ячейке своё фото: slide.cells[i] (объект как slide.photo),
 * slide.cell — выбранная ячейка. env.cells[i] = {photo, transform}.
 */
function gridCells(W, H, cols, rows) {
  const out = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = Math.round(W * c / cols), x1 = Math.round(W * (c + 1) / cols);
      const y0 = Math.round(H * r / rows), y1 = Math.round(H * (r + 1) / rows);
      out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
  }
  return out;
}

/* Число ячеек 1…10 (slide.opts.count): сетка подбирается под рамку макета,
   ряды могут быть разной длины. Без count — сетка самого макета. */
const COLLAGE_MAX = 10;
const COLLAGE_ROWS = {
  tall: [[1], [2], [3], [2, 2], [2, 3], [2, 2, 2], [2, 2, 3], [2, 2, 2, 2], [3, 3, 3], [2, 2, 2, 2, 2]],
  wide: [[1], [2], [3], [4], [5], [3, 3], [3, 4], [4, 4], [3, 3, 3], [5, 5]],
};
function autoCells(W, H, n) {
  const rows = COLLAGE_ROWS[H >= W * 0.9 ? 'tall' : 'wide'][n - 1];
  const out = [];
  rows.forEach((cols, r) => {
    const y0 = Math.round(H * r / rows.length), y1 = Math.round(H * (r + 1) / rows.length);
    for (let c = 0; c < cols; c++) {
      const x0 = Math.round(W * c / cols), x1 = Math.round(W * (c + 1) / cols);
      out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
  });
  return out;
}
function collageCells(slide, L) {
  const n = Math.floor(Number(slide.opts && slide.opts.count));
  return n >= 1 && n <= COLLAGE_MAX ? autoCells(L.W, L.H, n) : L.cells;
}

const COLLAGE_EMPTY = '#2b2b2b';
const COLLAGE_MARK = '#3d8bff';

function collageActive(slide, L) {
  return Math.min(Math.max(Math.floor(Number(slide.cell) || 0), 0), collageCells(slide, L).length - 1);
}

function renderCollage(ctx, slide, env, L) {
  const active = collageActive(slide, L);
  const cellRects = collageCells(slide, L);
  const rects = cellRects.map((c, i) => {
    const ce = env.cells && env.cells[i];
    const ph = ce && ce.photo;
    const r = drawPhotoRect(ctx, { photo: ph || null, transform: (ce && ce.transform) || {} },
      c.x, c.y, c.w, c.h, env.ghost ? COLLAGE_EMPTY : BLACK);
    if (!ph && env.ghost) {
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.font = `600 ${Math.round(Math.min(c.w, c.h) * 0.3)}px ${FONT_FAMILY.body}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), c.x + c.w / 2, c.y + c.h / 2);
      ctx.restore();
    }
    r.index = i;
    return r;
  });
  if (env.cellMark && cellRects.length > 1) {
    const c = cellRects[active];
    ctx.save();
    ctx.strokeStyle = COLLAGE_MARK;
    ctx.lineWidth = 10;
    ctx.strokeRect(c.x + 5, c.y + 5, c.w - 10, c.h - 10);
    ctx.restore();
  }
  return { overflow: false, photo: rects[active], cells: rects };
}

// [id, W, H, колонок, рядов]; порядок — как в списке макетов
const COLLAGES = [
  ['col-2x2', 1000, 1220, 2, 2],
  ['col-v2', 1000, 1220, 2, 1],
  ['col-v3', 1134, 1220, 3, 1],
  ['col-v2x4', 1000, 1220, 2, 4],
  ['col-h2', 1000, 448, 2, 1],
  ['col-h3', 1000, 448, 3, 1],
  ['col-h4a', 1000, 506, 4, 1],
  ['col-h4b', 1000, 594, 4, 1],
  ['col-h5', 1000, 448, 5, 1],
  ['col-h4x2', 1000, 448, 4, 2],
];
const COLLAGE_IDS = COLLAGES.map(c => c[0]);
for (const [id, W, H, cols, rows] of COLLAGES) {
  const n = cols * rows;
  LAYOUTS[id] = {
    name: `${H > W * 0.9 ? 'Мобилка' : 'Десктоп'} ${rows === 1 ? n + ' фото' : cols + '×' + rows} · ${W}×${H}`,
    short: `Коллаж ${n}`,
    size: [W, H], fields: [], photo: true, collage: true, noLogo: true, project: 'weproject', cells: gridCells(W, H, cols, rows),
    ph: {}, render: renderCollage,
  };
}

for (const [id, L] of Object.entries(LAYOUTS)) {
  L.id = id;
  L.W = L.size[0];
  L.H = L.size[1];
  L.collab = L.H === 1800 && id.endsWith('-cover');   // коллаборация — только на обложках постов
}

/*
 * Рисует слайд. ctx уже отмасштабирован снаружи (setTransform) так, что
 * единица = пиксель макета; env.k — сколько пикселей устройства в единице
 * (нужно для теней, которые canvas не масштабирует).
 * env: { assets: {logoWhite, logoBlack, logoMass, stack, partner(id)}, photo, transform, ghost, k }
 * Возвращает { overflow, photo, texts } — photo описывает область фото для
 * UI (перетаскивание кадра, кнопка «Добавить фото»), texts — где тексты
 * полей (правка нажатием на превью).
 */
function renderSlide(ctx, slide, env) {
  const L = LAYOUTS[slide.layout] || LAYOUTS['post'];
  ctx.save();
  ctx.fillStyle = BLACK;
  ctx.fillRect(0, 0, L.W, L.H);
  let res;
  textHits = [];
  skipText = Boolean(env.noText);
  skipKey = env.skipKey || null;
  try {
    res = L.render(ctx, slide, env, L) || {};
    res.texts = textHits;
  } finally {
    textHits = null;
    skipText = false;
    skipKey = null;
    if (HAS_LETTER_SPACING) ctx.letterSpacing = '0px';
    ctx.restore();
  }
  return res;
}
