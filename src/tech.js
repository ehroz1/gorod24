/*
 * Макеты The Tech (страница «The tech» в том же Figma-файле). Рисуются теми же
 * примитивами, что и макеты «Город 24» (render.js). Координаты — единицы
 * макета The Tech: пост 1080×1350, сторис 720×1280 и т. д.
 *
 * Тексты в этом макете без text-box-trim: y из Figma — верх строки, а не
 * прописных. boxTop() переводит его в «top» (верх прописных) для drawBlock.
 */

Object.assign(FONT_FAMILY, {
  tdemi: "'G24TechDemi', 'G24Body', sans-serif",     // Franklin Gothic Demi
  tcond: "'G24TechCond', 'G24Body', sans-serif",     // Franklin Gothic Medium Cond
  tnews: "'G24TechNews', 'G24Body', sans-serif",     // Dela Gothic One
  titalic: "'G24TechItalic', 'G24Body', sans-serif", // Ubuntu Italic
});
Object.assign(CAP_DEFAULT, { tdemi: 0.66, tcond: 0.66, tnews: 0.72, titalic: 0.69 });
Object.assign(FONT_STRETCH, { tdemi: 1, tcond: 1, tnews: 1, titalic: 1 });

// ascent / descent шрифтов (hhea) — где в строке стоит базовая линия
const T_METRICS = {
  tdemi: [0.9165, 0.2173], tcond: [0.9165, 0.2173], tnews: [1.16, 0.288],
  titalic: [0.932, 0.189], body: [0.969, 0.242],
};

const TT = {
  cover:    { font: 'tdemi', size: 65, lead: 67 },
  coverUp:  { font: 'tdemi', size: 65, lead: 67, upper: true },
  coverSub: { font: 'titalic', size: 47, lead: 58 },
  name:     { font: 'tcond', size: 53, lead: 52 },
  bio:      { font: 'tcond', size: 46, lead: 45.5 },
  head:     { font: 'tcond', size: 58, lead: 57.4 },
  text:     { font: 'tcond', size: 47, lead: 46.5 },
  quoteName:{ font: 'tcond', size: 58, lead: 53.4 },
  // Demi Cond: у Franklin Gothic Demi сжатие по ширине (своего начертания нет)
  quoteHead:{ font: 'tdemi', size: 46, lead: 43.2, squeeze: 0.855 },
  quote:    { font: 'tcond', size: 46, lead: 43.2 },
  plateName:{ font: 'tcond', size: 51, lead: 50.5 },
  plateRole:{ font: 'tcond', size: 24, lead: 27.8 },
  air:      { font: 'tcond', size: 72, lead: 72.7, track: -1.44, upper: true },
  airTall:  { font: 'tcond', size: 76, lead: 77, track: -1.52, upper: true },
  airWide:  { font: 'tcond', size: 77, lead: 78, track: -1.54, upper: true },
  speaker:  { font: 'tcond', size: 44, lead: 43.6, track: -0.44 },
  speakerBig: { font: 'tcond', size: 45, lead: 45, track: -0.45 },
  pill:     { font: 'tcond', size: 39, lead: 38.6, track: -0.39 },
  news:     { font: 'tnews', size: 28, lead: 44, upper: true },
  newsBody: { font: 'body', size: 20, lead: 23 },
  newsSrc:  { font: 'body', size: 22, lead: 30 },
  story:    { font: 'tdemi', size: 46, lead: 45.5 },
  tg:       { font: 'tdemi', size: 44, lead: 43.6 },
  tgSide:   { font: 'tdemi', size: 52, lead: 51 },
  tgWide:   { font: 'tdemi', size: 54, lead: 53 },
  tgBody:   { font: 'tcond', size: 47, lead: 46.5 },
};

const TECH_DARK = '#121212';
const TECH_BLUE = '#3058d7';
const TECH_GREEN = '#067A12';
const TECH_RED = '#a93738';
const TECH_EMPTY = '#8f8f8f';   // пустое место под фото на макетах с несколькими фото

/* Верх прописных первой строки, если верх строки стоит на y. */
function boxTop(y, b) {
  const [a, d] = T_METRICS[b.st.font] || T_METRICS.body;
  return y + b.lead / 2 + (a - d) / 2 * b.size - b.cap;
}
/* Высота текстового блока в «строчных» единицах Figma. */
function boxH(b) { return b.lines.length * b.lead; }

function tBlock(ctx, slide, env, L, key, st, maxW) {
  return fieldBlock(ctx, slide, env, L, key, st, FIELD_INFO[baseKey(key)].group, maxW);
}

/* Рисует блок в прямоугольнике строк: y — верх первой строки. */
function tDraw(ctx, b, x, y, color, align = 'left', boxW) {
  drawBlock(ctx, b, x, boxTop(y, b), color, align, alphaOf(b), boxW);
}

/* Подчёркивание строк (обложка «новость»). */
function tUnderline(ctx, b, x, y, color, align, boxW = b.maxWidth) {
  if (!b.lines.length) return;
  ctx.save();
  ctx.globalAlpha *= alphaOf(b);
  ctx.fillStyle = color;
  let base = boxTop(y, b) + b.cap;
  for (const line of b.lines) {
    if (line.text) {
      const lx = align === 'center' ? x + (boxW - line.width) / 2 : align === 'right' ? x + boxW - line.width : x;
      const w = align === 'justify' && !line.last ? boxW : line.width;
      ctx.fillRect(lx, base + b.size * 0.08, w, b.size * 0.065);
    }
    base += b.lead;
  }
  ctx.restore();
}

function techLogo(ctx, env, x, y, w, h, color = WHITE) {
  const logo = color === BLACK ? env.assets.techBlack : env.assets.techWhite;
  if (!logo) return;
  const s = Math.min(w / logo.width, h / logo.height);
  ctx.drawImage(logo, x + (w - logo.width * s) / 2, y + (h - logo.height * s) / 2, logo.width * s, logo.height * s);
}

/* Прозрачное → цвет между y0 и y1, ниже — сплошной цвет до низа. */
function tFade(ctx, W, H, y0, y1, rgb, strength = 1) {
  if (!(strength > 0)) return;
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, `rgba(${rgb}, 0)`);
  g.addColorStop(1, `rgba(${rgb}, ${strength})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, y0, W, y1 - y0);
  ctx.fillStyle = `rgba(${rgb}, ${strength})`;
  ctx.fillRect(0, y1 - 0.5, W, H - y1 + 0.5);
}

// тень обложки: альфа снята с картинки градиента из макета
const T_SHADE = [[0, 0], [30, 0.01], [60, 0.03], [90, 0.08], [120, 0.16], [150, 0.27], [180, 0.42],
  [210, 0.58], [240, 0.73], [270, 0.85], [300, 0.93], [330, 0.97], [390, 1]];

function tCoverShade(ctx, W, H, top, strength) {
  if (!(strength > 0)) return;
  const g = ctx.createLinearGradient(0, top, 0, top + 390);
  for (const [dy, a] of T_SHADE) g.addColorStop(dy / 390, `rgba(18, 18, 18, ${a * strength})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, top, W, 390);
  ctx.fillStyle = `rgba(18, 18, 18, ${strength})`;
  ctx.fillRect(0, top + 389.5, W, Math.max(0, H - top - 389.5));
}

function tRound(ctx, x, y, w, h, r, fill, stroke, width = 1) {
  roundRect(ctx, x, y, w, h, r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
}

/* Фото в фигуре (скругление / круг). k — номер места под фото. */
function tPhoto(ctx, env, k, x, y, w, h, r = 0, fallback = BLACK) {
  const m = k ? (env.more && env.more[k - 1]) || {} : env;
  ctx.save();
  if (r) roundRect(ctx, x, y, w, h, r);
  else { ctx.beginPath(); ctx.rect(x, y, w, h); }
  ctx.clip();
  let applied = null;
  if (m.photo) applied = drawCover(ctx, m.photo, x, y, w, h, m.transform);
  else if (fallback) { ctx.fillStyle = fallback; ctx.fillRect(x, y, w, h); }
  ctx.restore();
  return { shape: 'rect', x, y, w, h, deg: 0, applied, round: r };
}

/* ------------------------------------------------------------ обложки */

/* Фото, тень, логотип, при желании зелёная плашка, заголовок и подзаголовок.
   opts: news — заголовок прописными с подчёркиванием по левому краю. */
function renderTechCover(ctx, slide, env, L, spec = {}) {
  const { W, H } = L;
  const align = textAlign(slide, L), valign = textVAlign(slide, L);
  const x = spec.news ? 77 : 76, maxW = 928;
  const title = tBlock(ctx, slide, env, L, 'title', spec.news ? TT.coverUp : TT.cover, maxW);
  const sub = L.fields.includes('subtitle') ? tBlock(ctx, slide, env, L, 'subtitle', TT.coverSub, maxW) : null;
  const badge = L.fields.includes('badge') ? tBlock(ctx, slide, env, L, 'badge', { font: 'tdemi', size: 31 }, 600) : null;
  const textH = boxH(title) + (sub ? boxH(sub) : 0);
  const badgeH = badge && badge.lines.length ? 45 + 13 : 0;
  const head = 35 + 27 + badgeH;            // логотип и плашка над заголовком
  const top = placeIn(head + textH, 148, 1196, valign, H / 2);
  const titleY = top + head;

  const photo = tPhoto(ctx, env, 0, 0, 0, W, H);
  const strength = shadeStrength(slide, L);
  if (valign === 'bottom') tCoverShade(ctx, W, H, top - 275, strength);
  else drawShadeFor(ctx, W, H, 600, strength, valign, top + (head + textH) / 2);
  techLogo(ctx, env, 463, top, 154, 35);
  if (badgeH) {
    const w = Math.max(258, badge.width + 60), bx = (W - w) / 2, by = top + 57;
    ctx.save();
    ctx.globalAlpha = badge.ghost ? 0.6 : 1;
    tRound(ctx, bx, by, w, 45, 22.5, TECH_GREEN);
    ctx.restore();
    drawBlock(ctx, badge, bx, by + (45 - badge.cap) / 2, WHITE, 'center', alphaOf(badge), w);
  }
  tDraw(ctx, title, x, titleY, WHITE, align);
  if (spec.news) tUnderline(ctx, title, x, titleY, WHITE, align);
  if (sub) tDraw(ctx, sub, x, titleY + boxH(title), WHITE, align);
  const any = real(title) || real(sub) || real(badge);
  return { overflow: any && (top < 148 || top + head + textH > 1270), photo };
}

/* ------------------------------------------------------------ карточки */

/* «Человек»: фото в скруглённой рамке с именем, под ним текст. */
function renderTechPerson(ctx, slide, env, L) {
  const { W, H } = L;
  const align = textAlign(slide, L);
  ctx.fillStyle = WHITE; ctx.fillRect(0, 0, W, H);
  const name = tBlock(ctx, slide, env, L, 'title', TT.name, 940);
  const body = tBlock(ctx, slide, env, L, 'body', TT.bio, 994);
  const photo = tPhoto(ctx, env, 0, 43, 126, 994, 559, 45);
  const g = ctx.createLinearGradient(0, 126, 0, 685);
  g.addColorStop(0.596, 'rgba(0, 0, 0, 0)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0.58)');
  tRound(ctx, 43, 126, 994, 559, 45, g);
  techLogo(ctx, env, 883, 59, 154, 34, BLACK);
  tDraw(ctx, name, 70, 666 - boxH(name), WHITE, rowAlign(align));
  tDraw(ctx, body, 43, 723, BLACK, align);
  return { overflow: (real(body) && 723 + boxH(body) > 1310) || (real(name) && 666 - boxH(name) < 140), photo };
}

/* Фото сверху уходит в белый, ниже — заголовки и текст. */
function renderTechText(ctx, slide, env, L, spec = {}) {
  const { W, H } = L;
  const align = textAlign(slide, L);
  ctx.fillStyle = WHITE; ctx.fillRect(0, 0, W, H);
  const top = spec.top || 593;
  const items = L.fields.map(key => tBlock(ctx, slide, env, L, key,
    key === 'body' ? TT.text : TT.head, 994));
  const photo = tPhoto(ctx, env, 0, 0, 0, W, 642);
  tFade(ctx, W, 642, spec.fade || 477, (spec.fade || 477) + 80, '255, 255, 255');
  techLogo(ctx, env, 883, 59, 154, 34);
  const slots = [photo];
  if (L.slots > 1) {
    const has = env.more && env.more[0] && env.more[0].photo;
    if (has || env.ghost) {
      slots.push(tPhoto(ctx, env, 1, 671, 189, 310, 310, 32, '#d6d6d6'));
      tRound(ctx, 671, 189, 310, 310, 32, null, WHITE, 4);
    }
  }
  let y = top, last = null;
  items.forEach(b => {
    if (!b.lines.length) return;
    if (last) y += spec.gap || (b.st === TT.text ? 47 : 30);
    tDraw(ctx, b, 43, y, BLACK, align);
    y += boxH(b);
    last = b;
  });
  return { overflow: items.some(real) && y > 1315, photo, slots };
}

/* Цитата: плашка с круглым фото и именем, под ней текст. */
function renderTechQuote(ctx, slide, env, L) {
  const { W, H } = L;
  const align = textAlign(slide, L);
  ctx.fillStyle = WHITE; ctx.fillRect(0, 0, W, H);
  const name = tBlock(ctx, slide, env, L, 'title', TT.quoteName, 715);
  const head = tBlock(ctx, slide, env, L, 'subtitle', TT.quoteHead, 994);
  const body = tBlock(ctx, slide, env, L, 'body', TT.quote, 994);
  techLogo(ctx, env, 883, 59, 154, 34, BLACK);
  tRound(ctx, 51, 141.65, 986, 216, 16, null, '#9e9e9e', 1);
  tCircleShadow(ctx, env, 74, 157.65, 183);
  const photo = tPhoto(ctx, env, 0, 74, 157.65, 183, 183, 91.5, '#ebebeb');
  tDraw(ctx, name, 291, 249.6 - 5 - boxH(name) / 2, BLACK, rowAlign(align));
  let y = 406;
  if (head.lines.length) { tDraw(ctx, head, 51, y, BLACK, align); y += boxH(head) + 43; }
  tDraw(ctx, body, 51, y, BLACK, align);
  const overflow = (real(body) && y + boxH(body) > 1310) || (real(name) && boxH(name) > 200);
  return { overflow, photo };
}

/* Четыре спикера: фото в четверти кадра, на каждом плашка с именем. */
const T_QUARTERS = [[0, 0, 24, 505], [540, 0, 564, 505], [0, 675, 24, 1179], [540, 675, 564, 1179]];

function renderTechSpeakers(ctx, slide, env, L) {
  const slots = T_QUARTERS.map(([x, y], k) => tPhoto(ctx, env, k, x, y, 540, 675, 0, TECH_EMPTY));
  ctx.fillStyle = WHITE;
  ctx.fillRect(539.5, 0, 1, L.H);
  ctx.fillRect(0, 674.5, L.W, 1);
  let overflow = false;
  T_QUARTERS.forEach(([, , px, py], k) => {
    const n = k + 1;
    const name = tBlock(ctx, slide, env, L, 'name' + n, TT.plateName, 447);
    const role = tBlock(ctx, slide, env, L, 'role' + n, TT.plateRole, 447);
    if (!name.lines.length && !role.lines.length) return;
    const h = Math.max(127, boxH(name) + boxH(role) + 34);
    const y = py + 127 - h;
    tRound(ctx, px, y, 492, h, 15, 'rgba(0, 0, 0, 0.2)');
    tDraw(ctx, name, px + 22, y + 17, WHITE, 'center');
    tDraw(ctx, role, px + 22, y + 17 + boxH(name), WHITE, 'center');
    if (h > 320 && (real(name) || real(role))) overflow = true;
  });
  techLogo(ctx, env, 883, 59, 154, 34);
  return { overflow, photo: slots[0], slots };
}

/* Мягкая тень под круглым фото (рисуется до фото). */
function tCircleShadow(ctx, env, x, y, d) {
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = 12 * (env.k || 1);
  ctx.shadowOffsetY = 5 * (env.k || 1);
  tRound(ctx, x, y, d, d, d / 2, '#ebebeb');
  ctx.restore();
}

/* ------------------------------------------------------------ прямой эфир */

const T_AIR = {
  post: { logo: [45, 89], title: [43, 171.7, 957, TT.air], circle: [45, 502, 410],
          pills: [537, [582, 679, 776]], speaker: [43, 997, 957] },
  tall: { logo: [47, 120], stacked: true, title: [47, 280, 998, TT.airTall], circle: [45.5, 668, 464],
          pills: [563.5, [775, 872, 969]], speaker: [47, 1256, 977, TT.speakerBig] },
  wide: { logo: [53, 59], title: [53, 146.5, 1808, TT.airWide], circle: [51, 420, 464],
          pills: [563, [469, 566, 663]], speaker: [53, 922, 1720, TT.speakerBig] },
};

const ICON_DATE = [
  'M3.17 11.92c0-1.89 0-2.83.59-3.42.58-.58 1.52-.58 3.41-.58h23.66c1.89 0 2.83 0 3.42.58.58.59.58 1.53.58 3.42v2.91c0 .47 0 .71-.15.86-.14.14-.38.14-.85.14H4.17c-.47 0-.71 0-.86-.14-.14-.15-.14-.39-.14-.86z',
  'M3.17 30.83c0 1.89 0 2.83.59 3.42.58.58 1.52.58 3.41.58h23.66c1.89 0 2.83 0 3.42-.58.58-.59.58-1.53.58-3.42V20c0-.47 0-.71-.15-.85-.14-.15-.38-.15-.85-.15H4.17c-.47 0-.71 0-.86.15-.14.14-.14.38-.14.85z',
];

function tIcon(ctx, kind, x, y) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = WHITE;
  if (kind === 'date') {
    for (const d of ICON_DATE) ctx.fill(new Path2D(d));
    ctx.strokeStyle = WHITE; ctx.lineWidth = 2; ctx.lineCap = 'round';
    ctx.stroke(new Path2D('M11.08 4.75v4.75M26.92 4.75v4.75'));
  } else if (kind === 'time') {
    ctx.beginPath(); ctx.arc(21, 21, 15.75, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = TECH_BLUE; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
    ctx.stroke(new Path2D('M21 8.8V21h12'));
  } else {
    ctx.beginPath(); ctx.arc(16, 16, 16, 0, Math.PI * 2); ctx.fill();
    ctx.translate(4, 4);
    ctx.fillStyle = TECH_BLUE;
    ctx.fill(new Path2D('M17.6399 4.63938C18.5844 4.40053 19.5686 4.34678 20.3893 4.99958C21.21 5.65238 21.3789 6.62344 21.3587 7.59753C21.3388 8.5504 21.1283 9.79222 20.8721 11.3034L20.0554 16.1222C19.8306 17.449 19.6438 18.5513 19.3772 19.3689C19.1005 20.2177 18.6637 20.9985 17.7767 21.3727C16.8896 21.7468 16.0255 21.5146 15.2245 21.1204C14.453 20.7407 13.5332 20.1052 12.4261 19.3402L10.0808 17.7198C9.94406 17.6253 8.74536 16.8257 9.70312 15.6999C12 13 15.8 10.3 15.3 9.8C14.8 9.3 10 13.5 7 15.3C6 15.9 5.5 16.1849 4.3727 15.6999C3.34246 15.2566 2.3295 14.6425 2.11054 13.5191C2.05849 13.2521 2.04352 12.9792 2.06606 12.7081C2.16087 11.5675 3.10062 10.8463 4.07621 10.2931C5.0994 9.71281 6.582 9.09514 8.4443 8.31928L14.1383 5.94699C15.5532 5.35747 16.7159 4.87303 17.6399 4.63938Z'), 'evenodd');
  }
  ctx.restore();
}

function renderTechAir(ctx, slide, env, L, g) {
  const { W, H } = L;
  const align = textAlign(slide, L);
  ctx.fillStyle = WHITE; ctx.fillRect(0, 0, W, H);
  if (env.assets.techAir) drawCover(ctx, env.assets.techAir, 0, 0, W, H);
  if (g.stacked && env.assets.techStack) ctx.drawImage(env.assets.techStack, g.logo[0], g.logo[1], 116, 116 * env.assets.techStack.height / env.assets.techStack.width);
  else techLogo(ctx, env, g.logo[0], g.logo[1], 154, 34, BLACK);
  const [tx, ty, tw, tst] = g.title;
  const title = tBlock(ctx, slide, env, L, 'title', tst, tw);
  tDraw(ctx, title, tx, ty, BLACK, align);
  const [cx, cy, d] = g.circle;
  tCircleShadow(ctx, env, cx, cy, d);
  const photo = tPhoto(ctx, env, 0, cx, cy, d, d, d / 2, '#e9e9e9');

  const [px, rows] = g.pills;
  // [поле, значок, сдвиг значка, сдвиг текста]
  const PILLS = [['airDay', 'date', 11, 9, 55], ['time', 'time', 7, 7, 49], ['channel', 'tg', 15, 13, 55]];
  PILLS.forEach(([key, icon, ix, iy, textX], i) => {
    const b = tBlock(ctx, slide, env, L, key, TT.pill, W - px - textX - 30);
    if (!b.lines.length) return;
    const y = rows[i];
    ctx.save();
    ctx.globalAlpha = b.ghost ? 0.7 : 1;
    tRound(ctx, px, y, textX + b.width + 15, 56 + (b.lines.length - 1) * b.lead, 16, TECH_BLUE);
    tIcon(ctx, icon, px + ix, y + iy);
    ctx.restore();
    tDraw(ctx, b, px + textX, y + 9, WHITE, 'left');
  });

  const [sx, sy, sw, sst = TT.speaker] = g.speaker;
  const speaker = tBlock(ctx, slide, env, L, 'subtitle', sst, sw);
  tDraw(ctx, speaker, sx, sy, BLACK, align);
  const overflow = (real(title) && ty + boxH(title) > cy - 10) || (real(speaker) && sy + boxH(speaker) > H - 30);
  return { overflow, photo };
}

/* ------------------------------------------------------------ сторис */

/* «Tech News»: тёмный фон, заголовок в рамке, фото, текст и источник. */
const TECHNEWS_PATHS = ["M19.548 0.323999V3.24H11.556V19.602H8.046V3.24H0V0.323999H19.548Z", "M36.1028 8.208V11.124H24.0068V16.686H36.6698V19.602H20.4968V0.323999H36.6698V3.24H24.0068V8.208H36.1028Z", "M58.2031 12.825C57.8251 17.091 53.9101 19.953 48.4561 19.953C41.9491 19.953 37.6291 15.957 37.6291 9.963C37.6291 3.996 41.8681 0 48.2401 0C53.9101 0 57.9871 2.862 58.4191 7.155H54.7741C54.4501 4.617 51.8851 2.916 48.3751 2.916C44.1091 2.916 41.2741 5.724 41.2741 9.963C41.2741 14.202 44.1361 17.037 48.4561 17.037C51.8581 17.037 54.2881 15.363 54.5581 12.825H58.2031Z", "M74.9855 0.323999H78.4955V19.602H74.9855V11.097H63.2675V19.602H59.7575V0.323999H63.2675V8.181H74.9855V0.323999Z", "M87.6836 0.323999L99.3476 14.283H99.4016V0.323999H102.912V19.602H99.4016L87.7376 5.616H87.6836V19.602H84.1736V0.323999H87.6836Z", "M120.267 8.208V11.124H108.171V16.686H120.834V19.602H104.661V0.323999H120.834V3.24H108.171V8.208H120.267Z", "M122.189 0.323999H125.888L129.83 14.688L134.933 0.323999H138.146L143.249 14.688L147.191 0.323999H150.89L145.598 19.602H141.764L136.553 4.887L131.315 19.602H127.481L122.189 0.323999Z", "M160.046 0C165.689 0 169.226 2.43 169.226 6.318H165.716C165.716 4.239 163.502 2.916 160.046 2.916C156.671 2.916 154.511 3.969 154.511 5.589C154.511 9.747 169.523 6.453 169.523 14.067C169.523 17.685 166.013 19.953 160.37 19.953C154.106 19.953 150.191 17.28 150.191 13.014H153.701C153.701 15.471 156.32 17.037 160.424 17.037C163.853 17.037 166.013 15.903 166.013 14.148C166.013 9.612 151.001 13.527 151.001 5.643C151.001 2.187 154.484 0 160.046 0Z"];

function renderTechNews(ctx, slide, env, L) {
  const { W, H } = L;
  const align = textAlign(slide, L);
  ctx.fillStyle = '#171516'; ctx.fillRect(0, 0, W, H);
  const g = ctx.createLinearGradient(434, 516.5, -265, 1567);
  g.addColorStop(0, 'rgba(0, 0, 0, 0)');
  g.addColorStop(1, 'rgba(205, 52, 52, 0.7)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

  tRound(ctx, 35, 93, 216, 47, 10, 'rgba(0, 0, 0, 0.2)');
  ctx.fillStyle = '#DB4748';
  ctx.beginPath(); ctx.arc(50.5, 116.5, 5.5, 0, Math.PI * 2); ctx.fill();
  ctx.save();
  ctx.translate(66.67, 106.4);
  ctx.fillStyle = WHITE;
  for (const d of TECHNEWS_PATHS) ctx.fill(new Path2D(d));
  ctx.restore();

  ctx.fillStyle = TECH_RED; ctx.fillRect(27, 188, 646, 234);
  ctx.fillStyle = '#171516'; ctx.fillRect(41, 172, 651, 234);
  ctx.strokeStyle = WHITE; ctx.lineWidth = 1; ctx.strokeRect(41.5, 172.5, 650, 233);
  const title = tBlock(ctx, slide, env, L, 'title', TT.news, 623);
  tDraw(ctx, title, 59, 225 - Math.max(0, title.lines.length - 3) * 22, WHITE, align);

  const photo = tPhoto(ctx, env, 0, 42, 454, 636, 351);
  ctx.strokeStyle = TECH_RED; ctx.lineWidth = 9; ctx.strokeRect(37.5, 449.5, 645, 360);

  ctx.fillStyle = '#171516'; ctx.fillRect(34, 835, 651, 299);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)'; ctx.lineWidth = 1; ctx.strokeRect(34.5, 835.5, 650, 298);
  const body = tBlock(ctx, slide, env, L, 'body', TT.newsBody, 624);
  tDraw(ctx, body, 48, 846, WHITE, align);

  const src = fieldBlock(ctx, slide, env, L, 'source', TT.newsSrc, 'body', 600, t => 'Источник: ' + t);
  if (src.lines.length) {
    const w = Math.max(356, src.width + 50);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.2)'; ctx.fillRect(34, 1155, w, 52);
    tDraw(ctx, src, 59, 1166, WHITE, 'left');
  }
  const overflow = (real(title) && title.lines.length > 4) || (real(body) && 846 + boxH(body) > 1128) ||
    (real(src) && src.lines.length > 1);
  return { overflow, photo };
}

/* Обложка видео-новости: кадр, чёрный снизу, заголовок и логотип. */
function renderTechStory(ctx, slide, env, L) {
  const { W, H } = L;
  const align = textAlign(slide, L);
  const title = tBlock(ctx, slide, env, L, 'title', TT.story, 641);
  ctx.fillStyle = BLACK; ctx.fillRect(0, 0, W, H);
  const photo = tPhoto(ctx, env, 0, 0, 0, W, 883);
  tFade(ctx, W, H, 704, 828, '0, 0, 0', shadeStrength(slide, L));
  tDraw(ctx, title, 40, 853, WHITE, align);
  techLogo(ctx, env, 306, Math.max(994, 853 + boxH(title) + 50), 108, 24);
  return { overflow: real(title) && 853 + boxH(title) > 1180, photo };
}

/* Экран в айфоне: скриншот под рамкой телефона, ниже — рамка под ссылку. */
function renderTechPhone(ctx, slide, env, L) {
  const { W, H } = L;
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#8EAFFB');
  bg.addColorStop(1, '#192C5A');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const photo = tPhoto(ctx, env, 0, 147, 135, 426, 924, 62, '#ebebeb');
  if (env.assets.techPhone) ctx.drawImage(env.assets.techPhone, 123.45, 115, 473.1, 963.7);
  tRound(ctx, 168.5, 1113.5, 386, 85, 20.5, '#192C5A', WHITE, 3);
  const b = tBlock(ctx, slide, env, L, 'button', TT.pill, 350);
  const y = 1156 - boxH(b) / 2;
  if (b.lines.length) tDraw(ctx, b, 186.5, y, WHITE, 'center');
  return { overflow: real(b) && boxH(b) > 80, photo };
}

/* ------------------------------------------------------------ телеграм */

/* Флаг — эмодзи из поля, под него макет отводит квадрат 78×78. */
function tFlag(ctx, slide, env, L, x, y) {
  const b = tBlock(ctx, slide, env, L, 'flag', { font: 'body', size: 60 }, 200);
  if (b.lines.length) drawBlock(ctx, b, x, y + (78 - b.cap) / 2, BLACK, 'left', alphaOf(b));
}

function renderTechTg(ctx, slide, env, L) {
  const { W, H } = L;
  const align = textAlign(slide, L);
  ctx.fillStyle = WHITE; ctx.fillRect(0, 0, W, H);
  tFlag(ctx, slide, env, L, 91, 87);
  techLogo(ctx, env, 463, 115, 168, 38, BLACK);
  const title = tBlock(ctx, slide, env, L, 'title', TT.tg, 540);
  tDraw(ctx, title, 91, 183.5, BLACK, align);
  const photo = tPhoto(ctx, env, 0, 91, 451, 540, 636, 15, '#e9e9e9');
  tRound(ctx, 91.5, 451.5, 539, 635, 15, null, BLACK, 1);
  return { overflow: real(title) && 183.5 + boxH(title) > 440, photo };
}

function renderTechTgText(ctx, slide, env, L) {
  const { W, H } = L;
  const align = textAlign(slide, L);
  ctx.fillStyle = WHITE; ctx.fillRect(0, 0, W, H);
  techLogo(ctx, env, 63, 59, 252, 57, BLACK);
  const body = tBlock(ctx, slide, env, L, 'body', TT.tgBody, 897);
  tDraw(ctx, body, 63, 202.5, BLACK, align);
  return { overflow: real(body) && 202.5 + boxH(body) > 1230, photo: null };
}

/* Широкие картинки: фото справа (side) или снизу. */
function renderTechTgWide(ctx, slide, env, L, side) {
  const { W, H } = L;
  const align = textAlign(slide, L);
  ctx.fillStyle = WHITE; ctx.fillRect(0, 0, W, H);
  const title = tBlock(ctx, slide, env, L, 'title', side ? TT.tgSide : TT.tgWide, side ? 501 : 1073);
  const photo = side ? tPhoto(ctx, env, 0, 639, 0, W - 639, H, 0, '#e9e9e9')
    : tPhoto(ctx, env, 0, 0, 390, W, H - 390, 0, '#e9e9e9');
  techLogo(ctx, env, 75, 72, 252, 57, BLACK);
  tFlag(ctx, slide, env, L, 342, 62);
  const x = side ? 72 : 75, y = side ? 176 : 174;
  tDraw(ctx, title, x, y, BLACK, align);
  return { overflow: real(title) && y + boxH(title) > (side ? 740 : 380), photo };
}

/* ------------------------------------------------------------ список */

/* brand: 'tech' — свой логотип и шрифты: без переключателей «Фирменный
   цвет» и места логотипа (noLogo). valignable — можно менять расположение текста;
   slots — сколько на макете мест под фото; outW — ширина картинки при
   экспорте (у постов 4:5 — настройка «Размер поста»). */
(function addTechLayouts() {
  const POST45 = [1080, 1350];
  const cover = { size: POST45, photo: true, shade: true, align: 'center', valign: 'bottom', valignable: true };
  const card = { size: POST45, photo: true, align: 'left', valign: 'top' };
  const air = g => ({ fields: ['title', 'airDay', 'time', 'channel', 'subtitle'], photo: true,
    align: 'left', valign: 'top', plain: ['subtitle'],
    ph: { title: 'Прямой эфир:\n«Тема эфира в две-три строки»', subtitle: 'Спикер: Имя Фамилия\nДолжность и компания' },
    render: (ctx, s, env, L) => renderTechAir(ctx, s, env, L, T_AIR[g]) });
  const list = {
    'tech-cover': Object.assign({ name: 'The Tech — обложка', short: 'Обложка', fields: ['title'],
      ph: { title: 'IT-афиша недели, 17–23 ноября: HR Forum и Google DevFest' },
      render: (ctx, s, env, L) => renderTechCover(ctx, s, env, L) }, cover),
    'tech-cover-news': Object.assign({ name: 'The Tech — обложка новости', short: 'Новость', fields: ['title'],
      ph: { title: 'Компания привлекла финансирование при оценке $35 миллиардов' },
      render: (ctx, s, env, L) => renderTechCover(ctx, s, env, L, { news: true }) }, cover, { align: 'left' }),
    'tech-cover-wit': Object.assign({ name: 'The Tech — обложка Women in Tech', short: 'WomenInTech',
      fields: ['badge', 'title', 'subtitle'], plain: ['subtitle'], hints: { badge: 'например «WomenInTech»' },
      ph: { badge: 'WomenInTech', title: '«Не нужно ждать полной уверенности, чтобы сделать следующий шаг», —',
        subtitle: 'Имя Фамилия о карьере в IT' },
      render: (ctx, s, env, L) => renderTechCover(ctx, s, env, L) }, cover),
    'tech-person': Object.assign({ name: 'The Tech — человек', short: 'Человек', fields: ['title', 'body'],
      plain: ['body'], ph: { title: 'Имя Фамилия', body: 'Кто это, где работает и чем занимается.' },
      render: renderTechPerson }, card),
    'tech-text': Object.assign({ name: 'The Tech — фото и текст', short: 'Фото и текст', fields: ['title', 'body'],
      plain: ['body'], ph: { title: 'О себе', body: 'Текст карточки. Пустая строка — новый абзац.' },
      render: (ctx, s, env, L) => renderTechText(ctx, s, env, L) }, card),
    'tech-app': Object.assign({ name: 'The Tech — приложение', short: 'Приложение', fields: ['label', 'title', 'body'],
      plain: ['body'], slots: 2,
      ph: { label: 'Узбекистан', title: 'Обновление приложения', body: 'Что появилось в приложении и зачем это пользователю.' },
      render: (ctx, s, env, L) => renderTechText(ctx, s, env, L, { top: 657, fade: 554, gap: 57.4 }) }, card),
    'tech-quote': Object.assign({ name: 'The Tech — интервью', short: 'Цитата', fields: ['title', 'subtitle', 'body'],
      plain: ['subtitle', 'body'],
      ph: { title: 'Имя Фамилия,\nоснователь компании', subtitle: 'Главная мысль карточки в одну-две строки',
        body: 'Текст ответа. Пустая строка — новый абзац.' },
      render: renderTechQuote }, card),
    'tech-speakers': Object.assign({ name: 'The Tech — кого ждать', short: '4 спикера',
      fields: ['name1', 'role1', 'name2', 'role2', 'name3', 'role3', 'name4', 'role4'],
      slots: 4, plain: ['role'],
      ph: { nameN: 'Имя Фамилия', roleN: 'должность и компания' },
      render: renderTechSpeakers }, card, { align: 'center', fixedAlign: true }),
    'tech-air': Object.assign({ name: 'The Tech — эфир, пост', short: 'Эфир', size: [1024, 1280] }, air('post')),
    'tech-air-story': Object.assign({ name: 'The Tech — эфир, сторис', short: 'Эфир 9:16', size: [1080, 1920] }, air('tall')),
    'tech-air-wide': Object.assign({ name: 'The Tech — эфир, 16:9', short: 'Эфир 16:9', size: [1920, 1080] }, air('wide')),
    'tech-news': { name: 'The Tech — сторис Tech News', short: 'Tech News', size: [720, 1280], outW: 1080,
      fields: ['title', 'body', 'source'], photo: true, align: 'left', valign: 'top', plain: ['body'],
      ph: { title: 'Заголовок новости в две-три строки', body: 'Коротко о новости: что произошло и почему это важно.',
        source: 'название издания' },
      render: renderTechNews },
    'tech-story': { name: 'The Tech — сторис с видео', short: 'Сторис', size: [720, 1280], outW: 1080,
      fields: ['title'], photo: true, shade: true, align: 'center', valign: 'top',
      ph: { title: 'Заголовок новости в две строки' },
      render: renderTechStory },
    'tech-phone': { name: 'The Tech — сторис с телефоном', short: 'Телефон', size: [720, 1280], outW: 1080,
      fields: ['button'], photo: true, align: 'center', valign: 'top', fixedAlign: true,
      ph: { button: 'место для ссылки' },
      render: renderTechPhone },
    'tech-tg': { name: 'The Tech — телеграм, вертикальная', short: 'ТГ 9:16', size: [720, 1280], outW: 1080,
      fields: ['flag', 'title'], photo: true, align: 'left', valign: 'top',
      ph: { flag: '🇰🇬', title: 'В Бишкеке пройдет фестиваль технологий и креативных индустрий' },
      render: renderTechTg },
    'tech-tg-text': { name: 'The Tech — телеграм, текст', short: 'ТГ текст', size: [1024, 1280],
      fields: ['body'], photo: false, align: 'left', valign: 'top', plain: ['body'],
      ph: { body: 'Текст на картинке. Пустая строка — новый абзац.' },
      render: renderTechTgText },
    'tech-tg-side': { name: 'The Tech — телеграм, фото справа', short: 'ТГ справа', size: [1280, 780],
      fields: ['flag', 'title'], photo: true, align: 'left', valign: 'top',
      ph: { flag: '🇰🇬', title: 'В Бишкеке пройдет фестиваль технологий и креативных индустрий' },
      render: (ctx, s, env, L) => renderTechTgWide(ctx, s, env, L, true) },
    'tech-tg-wide': { name: 'The Tech — телеграм, фото снизу', short: 'ТГ снизу', size: [1280, 780],
      fields: ['flag', 'title'], photo: true, align: 'left', valign: 'top',
      ph: { flag: '🇰🇬', title: 'В Бишкеке пройдет фестиваль технологий и креативных индустрий' },
      render: (ctx, s, env, L) => renderTechTgWide(ctx, s, env, L, false) },
  };
  for (const [id, L] of Object.entries(list)) {
    L.id = id;
    L.brand = 'tech';
    L.project = 'thetech';   // свой экран в хабе, свои макеты в «Макет»
    L.noLogo = true;         // логотип The Tech стоит по макету
    L.W = L.size[0];
    L.H = L.size[1];
    LAYOUTS[id] = L;
  }
})();
Object.assign(PLACEHOLDERS, { label: PLACEHOLDERS.label, airDay: '25 августа', time: '18:00', channel: 'Telegram-канал The Tech' });
