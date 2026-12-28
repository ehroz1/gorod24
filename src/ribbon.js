/*
 * «Лента» — новый интерфейс редактора на телефоне (<900px).
 *
 * Слайд занимает почти весь экран, под ним — миниатюры и один ряд
 * инструментов. Инструменты зависят от того, что выбрано: слайд, текст или
 * фото; настройки открываются полоской над инструментами (повторное нажатие
 * закрывает её). Текст правится прямо на слайде: нажали — курсор стоит в
 * тексте, над клавиатурой — панель оформления (fmtDock).
 *
 * Старый интерфейс (вкладки «Текст / Фото / Слайд») остался в app.js целиком
 * и включается в «Настройки и аккаунт». Всё здесь работает, только пока
 * useRibbon(); формы, экспорт, отмена и черновики — общие.
 *
 * Кто что видит (STORE_UI, на устройстве): новым пользователям — лента сразу;
 * тем, кто работал раньше, — старый интерфейс и окно «попробуйте новый»;
 * через REVIEW_AFTER_MS после пробы — окно с оценкой до 5 звёзд.
 */

const STORE_UI = 'g24.ui.v1';
const DAY_MS = 864e5;
const REVIEW_AFTER_MS = 7 * DAY_MS;
const OFFER_MAX = 3;          // сколько раз предлагаем (раз в день), дальше — только в настройках
const REVIEW_MAX = 2;         // закрыли окно с оценкой — напомним ещё раз через REVIEW_AGAIN_MS
const REVIEW_AGAIN_MS = 3 * DAY_MS;
const RB_PEEK = 24;           // сколько видно соседнего слайда с каждого края
const RB_GAP = 10;
const RB_LONG_PRESS_MS = 280;

/* Режим читаем при загрузке скрипта — до входа: вход сам пишет ключи,
   по которым мы узнаём, что здесь уже работали. */
const ui = loadUi();
function loadUi() {
  const saved = readJson(STORE_UI, null);
  if (saved && (saved.mode === 'new' || saved.mode === 'old')) return saved;
  const known = ['g24.access.v1', 'g24.email.v1', 'g24.device.v1', STORE_DRAFTS, STORE_PREFS].some(k => {
    try { return localStorage.getItem(k) !== null; } catch { return false; }
  });
  const fresh = { mode: known ? 'old' : 'new', known };
  writeJson(STORE_UI, fresh);
  return fresh;
}

function useRibbon() { return ui.mode === 'new' && !isWide(); }

function setUi(mode, from) {
  if (ui.mode === mode) return;
  ui.mode = mode;
  if (mode === 'new' && ui.known && !ui.triedAt) ui.triedAt = Date.now();
  writeJson(STORE_UI, ui);
  track('ui_mode', { mode, from });
  if (state.screen === 'editor') { ribbonReset(true); refreshEditor(true); }
}

const rb = {
  slideId: null,   // для какого слайда выбор ниже
  sel: null,       // { type: 'text', key } | { type: 'photo', slot, cell } | null — сам слайд
  tool: null,      // открытый инструмент
  edit: null,      // поле, которое правят на слайде
  ed: null,        // поле ввода поверх слайда
  hit: null,       // где это поле лежит (res.texts)
  lay: null,       // режим «Макет»: { ids, orig, from, pushed }
  layNext: false,  // режим «Макет» продолжается на другом слайде
  doc: null,       // «Весь текст»
  sizeGroup: 'title',
  sides: {},
  sidesSig: '',
  axis: null,
  draggedAt: 0,
};

/* ------------------------------------------------ состояние и выход */

/* Сбросить правку и режимы (отмена, выход на главный). */
function ribbonReset(all = false) {
  if (rb.edit) rbFinish(false);
  rb.lay = null;
  rb.layNext = false;
  rb.sidesSig = '';
  if (all) {
    rb.sel = null;
    rb.tool = null;
    rb.slideId = null;
    rbCloseDoc(false);
    el.editor.classList.remove('ribbon', 'rb-editing', 'rb-laying', 'rb-open');
    el.stageInner.style.marginLeft = '';
    el.stage.querySelectorAll('.stage-side').forEach(n => n.remove());
    sideSig = '';
  }
}

/* Переход на другой слайд: заканчиваем правку, режим «Макет» едет дальше. */
function ribbonLeaveSlide() {
  if (rb.edit) rbFinish(false);
  if (rb.lay) { rbLayoutEnd(); rb.layNext = true; }
}

/* «Назад» закрывает «Весь текст», а не проект. */
function ribbonBack() {
  if (!rb.doc) return false;
  rbCloseDoc();
  return true;
}

function ribbonSelectText(key) {
  if (!useRibbon()) return;
  rb.sel = { type: 'text', key };
  rb.tool = null;
}

function ribbonTextKey() {
  if (!useRibbon()) return null;
  return rb.edit || (rb.sel && rb.sel.type === 'text' ? rb.sel.key : null);
}

function ribbonPhotoAdded(slide, slot) {
  if (!useRibbon() || rb.doc) return;
  rb.slideId = slide.id;
  rb.sel = { type: 'photo', slot, cell: isCollage(slide) ? cellIndex(slide) : 0 };
  rb.tool = null;
}

function ribbonCanPan(slot) {
  return !useRibbon() || Boolean(state.quick) || Boolean(rb.sel && rb.sel.type === 'photo' && rb.sel.slot === slot);
}

function ribbonPinch(slot) {
  if (!useRibbon()) return;
  ribbonDragEnd(0, 0);
  const p = photoAt(currentSlide(), slot);
  if (!p || !media.has(p.id) || rb.edit || rb.lay || ribbonCanPan(slot)) return;
  rbSelectPhoto(slot);
}

function rbSelectPhoto(slot) {
  const slide = currentSlide();
  rb.sel = { type: 'photo', slot, cell: isCollage(slide) ? cellIndex(slide) : 0 };
  rb.tool = null;
  state.panHintAt = 0;
  renderPanel();
  scheduleRender();
}

function rbDeselect() {
  rb.sel = null;
  rb.tool = null;
  renderPanel();
  scheduleRender();
}

/* ------------------------------------------------ нажатия на слайд */

function ribbonTap(t) {
  if (rb.lay) return;
  const slide = currentSlide();
  const L = layoutOf(slide);
  const pt = toDesign(t.x, t.y);
  const p = photoAt(slide, t.slot);
  const hasPhoto = Boolean(p && media.has(p.id));
  let key = textAt(pt);
  // слово на фоне WE Sport лежит под спортсменом во весь кадр — нажимают на фото
  if (key === 'word' && L.sport && t.inside && hasPhoto) key = null;
  if (key) { rbEdit(key, pt); return; }
  if (rb.edit) { rbFinish(); return; }
  if (t.inside && L.photo) {
    if (!hasPhoto) { pickPhotos(state.current, t.slot); return; }
    const cell = isCollage(slide) ? cellIndex(slide) : 0;
    const same = rb.sel && rb.sel.type === 'photo' && rb.sel.slot === t.slot && rb.sel.cell === cell;
    if (same) rbDeselect(); else rbSelectPhoto(t.slot);
    return;
  }
  if (rb.sel) rbDeselect();
}

/* ------------------------------------------------ текст прямо на слайде */

/*
 * Поле ввода лежит поверх слайда ровно на месте текста: та же колонка,
 * шрифт, кегль, интервал и цвет; сам слайд это поле не рисует (env.skipKey).
 * Размеры — в единицах макета, масштаб — через transform: шрифт поля тогда
 * больше 16px, и iOS не увеличивает страницу при фокусе.
 * Строки, которые на слайде не равны набранному (эмодзи, «+», плашки в одну
 * строку), правятся полем над клавиатурой — как в старой быстрой правке.
 */
function rbEdit(key, pt = null) {
  if (rb.edit === key) return;
  if (rb.edit) rbFinish(false);
  const slide = currentSlide();
  const L = layoutOf(slide);
  const base = baseKey(key);
  if (L.id === 'weather') { rbWeatherField(key); return; }
  if (key === 'company' && L.companyLogo) { rbOpenField('company', key); return; }
  renderStage();
  const hit = rbHit(key);
  rb.sel = { type: 'text', key };
  rb.tool = null;
  rb.slideId = slide.id;
  if (!hit || !hit.asTyped || !FIELD_INFO[base].rich || L.sport) {
    state.quick = key;
    renderPanel();
    focusField(key);
    scheduleRender();
    return;
  }
  const label = (FIELD_LABELS[L.id] && FIELD_LABELS[L.id][base]) || FIELD_INFO[base].label;
  const ph = placeholderFor(L, key, { cardNo: cardNo(state.current) });
  const ed = richEditor(slide, key, label, ph, FIELD_INFO[base], fieldMode(L, base));
  ed.classList.remove('textarea', 'big');
  ed.classList.add('rb-text');
  rbGlue(ed);
  rb.edit = key;
  rb.ed = ed;
  rb.hit = hit;
  el.stageInner.append(ed);
  el.editor.classList.add('rb-editing');
  ed.addEventListener('input', e => { if (!e.isComposing) rbGlue(ed); requestAnimationFrame(rbKeepCaret); });
  ed.addEventListener('blur', () => setTimeout(rbBlurCheck, 180));
  renderPanel();
  renderStage();
  // нажатую точку оставляем на виду и ставим курсор туда, куда попали
  const r = state.lastRender;
  const y = (pt ? pt.y : hit.y) * r.scale;
  el.stage.scrollTop = Math.max(0, y - el.stage.clientHeight * 0.35);
  ed.focus({ preventScroll: true });
  rbCaret(ed, pt);
  scheduleFmtDock();
}

function rbHit(key) {
  const r = state.lastRender;
  return ((r && r.res.texts) || []).find(t => t.key === key) || null;
}

/* Короткие слова держим со следующим словом, как на слайде (GLUE_WORDS),
   иначе при нажатии на текст строки переломились бы иначе. */
function rbGlue(root) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const sel = window.getSelection();
  while (walk.nextNode()) {
    const node = walk.currentNode;
    // длина та же, меняем только сами пробелы — курсор возвращаем на место
    const next = node.data.replace(/(\S+)[ \u00a0](?=\S)/g, (m, w) => w + (isGlueWord(w) ? '\u00a0' : ' '));
    if (next === node.data) continue;
    const at = sel.rangeCount && sel.anchorNode === node && sel.focusNode === node ? [sel.anchorOffset, sel.focusOffset] : null;
    node.data = next;
    if (at) sel.setBaseAndExtent(node, at[0], node, at[1]);
  }
}

function rbCaret(ed, pt) {
  const sel = window.getSelection();
  let range = null;
  if (pt && ed.textContent) {
    const rect = el.stageCanvas.getBoundingClientRect();
    const x = rect.left + pt.x * state.lastRender.scale, y = rect.top + pt.y * state.lastRender.scale;
    if (document.caretRangeFromPoint) range = document.caretRangeFromPoint(x, y);
    else if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(x, y);
      if (pos) { range = document.createRange(); range.setStart(pos.offsetNode, pos.offset); }
    }
    if (range && !ed.contains(range.startContainer)) range = null;
  }
  if (!range) { range = document.createRange(); range.selectNodeContents(ed); range.collapse(false); }
  sel.removeAllRanges();
  sel.addRange(range);
}

/* Строка с курсором — в видимой части слайда (печатают, открылась клавиатура). */
function rbKeepCaret() {
  if (!rb.edit || document.activeElement !== rb.ed) return;
  const sel = window.getSelection();
  if (!sel.rangeCount || !rb.ed.contains(sel.anchorNode)) return;
  const range = sel.getRangeAt(0);
  let box = range.getClientRects()[0];
  if (!box) {
    const node = range.startContainer.nodeType === 1 ? range.startContainer.childNodes[Math.max(0, range.startOffset - 1)] : null;
    box = node && node.getBoundingClientRect ? node.getBoundingClientRect() : rb.ed.getBoundingClientRect();
  }
  const s = el.stage.getBoundingClientRect();
  const pad = Math.min(28, s.height / 5);
  if (box.bottom > s.bottom - pad) el.stage.scrollTop += box.bottom - s.bottom + pad;
  else if (box.top < s.top + pad) el.stage.scrollTop -= s.top + pad - box.top;
}

function rbBlurCheck() {
  if (!rb.edit) return;
  if (fmtDockPicking) { setTimeout(rbBlurCheck, 400); return; }   // открыта системная палитра
  if (document.activeElement === rb.ed) return;
  rbFinish();
}

function rbFinish(render = true) {
  if (!rb.edit) return;
  const ed = rb.ed;
  rb.edit = null;
  rb.ed = null;
  rb.hit = null;
  lastUndoKey = null;
  ed.remove();
  el.editor.classList.remove('rb-editing');
  el.stage.scrollTop = 0;
  el.stageInner.style.marginLeft = '';
  rb.sidesSig = '';
  scheduleFmtDock();
  if (render) { renderPanel(); scheduleRender(); }
}

function ribbonEditKey() { return rb.edit; }

/* Ширина слайда, пока правят текст: колонка текста — почти во весь экран. */
function ribbonEditWidth(box, L) {
  if (!rb.edit || !useRibbon()) return 0;
  const wrap = Math.min(L.W, (rb.hit ? rb.hit.wrapW : L.W) + L.W * 0.05);
  // боком экран низкий: строка не выше ~46px, иначе видно одну
  const low = window.innerHeight <= 500 && rb.hit ? L.W * 46 / rb.hit.lead : Infinity;
  return Math.floor(Math.min(box.w * L.W / wrap, box.w * 1.7, Math.max(low, box.h * L.W / L.H)));
}

/* После каждой отрисовки слайда: место поля ввода, рамка фото, название макета. */
function ribbonAfterRender() {
  if (!useRibbon()) return;
  rbPhotoMark();
  if (!rb.edit) return;
  const hit = rbHit(rb.edit);
  if (!hit) return;
  rb.hit = hit;
  const r = state.lastRender, k = r.scale;
  const cx = hit.align === 'center' ? hit.colX + hit.colW / 2
    : hit.align === 'right' ? hit.colX + hit.colW - hit.wrapW / 2 : hit.colX + hit.wrapW / 2;
  const view = el.stage.clientWidth;
  el.stageInner.style.marginLeft = -Math.round(clamp(cx * k - view / 2, 0, Math.max(0, r.cssW - view))) + 'px';
  const sq = hit.stretch || 1;
  const m = rbMetrics(hit);
  const top = hit.capTop + hit.cap - (hit.lead - (m.a + m.d)) / 2 - m.a;
  const s = rb.ed.style;
  s.width = hit.wrapW / sq + 2 + 'px';
  s.minHeight = hit.lead + 'px';
  s.font = fontSpec(hit.st, hit.size);
  s.lineHeight = hit.lead + 'px';
  s.letterSpacing = hit.track + 'px';
  s.textAlign = hit.align;
  s.color = hit.color;
  s.textTransform = hit.st.upper ? 'uppercase' : '';
  s.setProperty('--px', 1 / k + 'px');
  s.transform = `translate(${(cx - hit.wrapW / 2) * k}px, ${top * k}px) scale(${k * sq}, ${k})`;
}

const rbMetricsCache = new Map();
function rbMetrics(hit) {
  const spec = fontSpec(hit.st, 100);
  let m = rbMetricsCache.get(spec + state.fontsVersion);
  if (!m) {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = spec;
    const t = ctx.measureText('Нр');
    m = { a: t.fontBoundingBoxAscent || 95, d: t.fontBoundingBoxDescent || 25 };
    rbMetricsCache.set(spec + state.fontsVersion, m);
  }
  return { a: m.a * hit.size / 100, d: m.d * hit.size / 100 };
}

/* Рамка вокруг выбранного фото. */
function rbPhotoMark() {
  let mark = el.stageInner.querySelector('.rb-photo-mark');
  const a = rb.sel && rb.sel.type === 'photo' && !rb.edit && !state.quick ? slotArea(rb.sel.slot) : null;
  if (!a) { if (mark) mark.remove(); return; }
  if (!mark) { mark = h('div', { class: 'rb-photo-mark', 'aria-hidden': 'true' }); el.stageInner.append(mark); }
  const k = state.lastRender.scale;
  const quad = a.shape === 'quad';
  const x = quad ? a.cx - a.w / 2 : a.x, y = quad ? a.cy - a.h / 2 : a.y;
  mark.style.cssText = `left:${x * k}px;top:${y * k}px;width:${a.w * k}px;height:${a.h * k}px;` + (quad ? `transform:rotate(${a.deg}deg)` : '');
}

/* Кнопки, которые панель над клавиатурой показывает только при правке на слайде. */
const RB_ALIGNS = ['left', 'center', 'right', 'justify'];
const RB_ALIGN_NAMES = { left: 'по левому краю', center: 'по центру', right: 'по правому краю', justify: 'по ширине' };
function ribbonDockButtons() {
  const step = d => () => {
    if (!rb.hit) return;
    const g = rb.hit.group || 'body';
    setSize(g, Math.round(clamp(sizeScale(currentSlide(), g) + d, 0.5, 1.4) * 100) / 100);
    requestAnimationFrame(() => requestAnimationFrame(rbKeepCaret));
  };
  return [
    dockButton('dock-rb dock-smaller', 'А−', 'Мельче', step(-0.05)),
    dockButton('dock-rb dock-bigger', 'А+', 'Крупнее', step(0.05)),
    dockButton('dock-rb dock-align', null, 'Выравнивание', () => {
      const slide = currentSlide();
      const now = textAlign(slide, layoutOf(slide));
      setTextLayout('align', RB_ALIGNS[(RB_ALIGNS.indexOf(now) + 1) % RB_ALIGNS.length]);
      syncRibbonDock();
    }),
  ];
}
function syncRibbonDock() {
  if (!fmtDock) return;
  fmtDock.querySelectorAll('.dock-rb').forEach(b => { b.hidden = !rb.edit; });
  if (!rb.edit) return;
  const slide = currentSlide(), L = layoutOf(slide);
  const b = fmtDock.querySelector('.dock-align');
  const now = textAlign(slide, L);
  b.hidden = Boolean(L.fixedAlign);
  b.innerHTML = iconSvg('text-align-' + now);
  b.setAttribute('aria-label', 'Выравнивание: ' + RB_ALIGN_NAMES[now]);
}

/* ------------------------------------------------ листание */

function rbNeighbour(dir) {
  if (rb.lay) {
    const at = rb.lay.ids.indexOf(currentSlide().layout) + dir;
    const id = rb.lay.ids[at];
    if (!id) return null;
    return { slide: rbVariant(id), index: state.current, label: LAYOUTS[id].name, go: () => rbLayoutGo(id) };
  }
  const i = state.current + dir;
  const slide = state.project.slides[i];
  if (slide) return { slide, index: i, label: `Слайд ${i + 1}`, go: () => selectSlide(i) };
  return dir > 0 ? { add: true, label: 'Добавить слайд', go: () => openLayoutSheet('add') } : null;
}

function renderRibbonSides() {
  if (state.screen !== 'editor' || !state.project || !state.lastRender || rb.axis) return;
  const { cssW, cssH } = state.lastRender;
  const near = [-1, 1].map(dir => rbNeighbour(dir));
  const off = rb.edit || state.quick || rb.doc;
  const sig = off ? 'off' : JSON.stringify([cssW, cssH, state.current, Boolean(rb.lay),
    near.map(n => (!n ? '' : n.add ? 'add' : slideSig(n.slide, n.index)))]);
  if (sig === rb.sidesSig) return;
  rb.sidesSig = sig;
  el.stage.querySelectorAll('.stage-side').forEach(n => n.remove());
  rb.sides = {};
  if (off) return;
  const box = stageBox();
  near.forEach((n, i) => {
    if (!n) return;
    const dir = i ? 1 : -1;
    const L = layoutOf(n.slide || currentSlide());
    const w = Math.floor(Math.min(box.w - RB_PEEK * 2, box.h * L.W / L.H)), hh = Math.round(w * L.H / L.W);
    const side = h('button', { type: 'button', class: 'stage-side' + (n.add ? ' add' : ''), 'aria-label': n.label, onclick: n.go });
    side.style.width = w + 'px';
    side.style.height = hh + 'px';
    side.style.left = dir < 0 ? `calc(50% - ${cssW / 2 + RB_GAP + w}px)` : `calc(50% + ${cssW / 2 + RB_GAP}px)`;
    if (n.add) side.append(iconSpan('plus'));
    else {
      const canvas = h('canvas');
      side.append(canvas);
      paintSlide(canvas, n.slide, n.index, w);
    }
    el.stage.append(side);
    rb.sides[dir] = { go: n.go, add: n.add, shift: cssW / 2 + RB_GAP + w / 2 };
  });
}

/* Слайд едет за пальцем; отпустили за порогом — соседний. */
function ribbonDrag(dx, dy) {
  if (!useRibbon() || rb.edit || state.quick) return;
  if (!rb.axis) {
    if (Math.hypot(dx, dy) < 8) return;
    renderRibbonSides();
    rb.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
  }
  if (rb.axis !== 'x') return;
  const to = rb.sides[dx < 0 ? 1 : -1];
  el.stage.style.setProperty('--dx', Math.round(to && !to.add ? dx : dx * 0.3) + 'px');
}

function ribbonDragEnd(dx, dy) {
  const axis = rb.axis;
  rb.axis = null;
  if (axis !== 'x') return;
  const to = Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) ? rb.sides[dx < 0 ? 1 : -1] : null;
  const go = to && !to.add ? to : null;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const settle = () => {
    el.stage.classList.remove('rb-anim');
    el.stage.style.removeProperty('--dx');
    if (!go || state.screen !== 'editor') return;
    go.go();
    renderStage();
    renderRibbonSides();
  };
  if (still) { settle(); return; }
  el.stage.classList.add('rb-anim');
  el.stage.style.setProperty('--dx', go ? (dx < 0 ? -go.shift : go.shift) + 'px' : '0px');
  setTimeout(settle, 190);
}

/* ------------------------------------------------ режим «Макет» */

/*
 * На сцене — текущий слайд во всех макетах проекта: листаешь вбок или
 * нажимаешь название. Тексты и фото остаются, весь подбор — один шаг отмены.
 */
function rbLayoutIds() {
  const r = rubricOf();
  const cur = currentSlide().layout;
  const ids = [...r.layouts, ...Object.keys(LAYOUTS).filter(id => !r.layouts.includes(id) && layoutProject(LAYOUTS[id]) === rubricProject(r))];
  return ids.includes(cur) ? ids : [cur, ...ids];
}

function rbLayoutStart() {
  const slide = currentSlide();
  if (rb.edit) rbFinish(false);
  state.quick = null;
  rb.sel = null;
  rb.tool = null;
  rb.lay = { ids: rbLayoutIds(), orig: JSON.stringify(slide), from: slide.layout, pushed: false };
  rb.sidesSig = '';
  renderPanel();
  scheduleRender();
}

function rbVariant(id) {
  const s = JSON.parse(rb.lay.orig);
  if (s.layout === id) return s;
  s.layout = id;
  fillDefaults(s);
  return s;
}

function rbLayoutGo(id) {
  if (!rb.lay || currentSlide().layout === id) return;
  if (!rb.lay.pushed) { pushUndo(); rb.lay.pushed = true; }
  stopPlayback();
  state.project.slides[state.current] = rbVariant(id);
  commit({ structure: true });
}

/* Вернулись к тому же макету — шага отмены не остаётся. */
function rbLayoutEnd() {
  const lay = rb.lay;
  rb.lay = null;
  rb.sidesSig = '';
  if (lay && lay.pushed && currentSlide().layout === lay.from) { state.undo.pop(); syncUndoButtons(); }
}

function rbLayoutPanel() {
  const cur = currentSlide().layout;
  const row = h('div', { class: 'rb-row rb-lay-chips', role: 'radiogroup', 'aria-label': 'Макет' }, rb.lay.ids.map(id =>
    h('button', { type: 'button', role: 'radio', 'aria-checked': String(id === cur), class: 'chip-btn' + (id === cur ? ' on' : ''),
      text: LAYOUTS[id].name.replace(' — ', ' · '), onclick: () => rbLayoutGo(id) })));
  requestAnimationFrame(() => rbReveal(row));
  return row;
}

function rbReveal(row) {
  const on = row.querySelector('.on');
  if (on && row.isConnected) row.scrollLeft = Math.max(0, on.offsetLeft - row.offsetLeft - (row.clientWidth - on.offsetWidth) / 2);
}

/* ------------------------------------------------ инструменты */

const RB_WX = { wxday: 0, wxcity: 1, wxtemp: 2, wxrate: 3 };
function rbWeatherTool(key) {
  return key === 'day' ? 'wxday' : key === 'wicon' || /^t[A-Z]/.test(key) ? 'wxtemp' : 'wxrate';
}
/* Погода: открываем нужную группу, для чисел — сразу с курсором. */
function rbWeatherField(key) {
  rbOpenField(rbWeatherTool(key), key === 'wicon' || key === 'ficon' ? null : key);
}
function rbOpenField(tool, key) {
  rb.sel = null;
  rb.tool = tool;
  rb.slideId = currentSlide().id;
  renderPanel();
  if (key) focusField(key, true);
  scheduleRender();
}

function rbTools(slide) {
  const L = layoutOf(slide);
  const i = state.current;
  if (rb.sel && rb.sel.type === 'text') return rbTextTools(slide, L, rb.sel.key);
  if (rb.sel && rb.sel.type === 'photo') return rbPhotoTools(slide, L, rb.sel.slot);
  const look = L.collage || L.noLook || L.sport ? null : lookParts(slide);
  const has = Boolean(slide.photo && (media.has(slide.photo.id) || loadingMedia.has(slide.photo.id)));
  const t = [];
  if (L.sport) t.push({ id: 'sport', icon: 'soccer-ball', label: 'Спорт', panel: () => [buildSportPicker(slide),
    h('div', { class: 'card fields' }, L.fields.map(k => buildField(slide, k, i)))] });
  if (L.id === 'weather') {
    const part = id => () => [buildWeatherFields(slide)[RB_WX[id]]];
    t.push({ id: 'wxday', icon: 'calendar', label: 'Дата', panel: part('wxday') },
      { id: 'wxcity', icon: 'map-pin', label: 'Город', panel: part('wxcity') },
      { id: 'wxtemp', icon: 'weather', label: 'Погода', panel: part('wxtemp') },
      { id: 'wxrate', icon: 'currency', label: 'Курсы', panel: part('wxrate') });
  }
  if (L.companyLogo) t.push({ id: 'company', icon: 'briefcase', label: 'Компания', panel: () => [h('div', { class: 'card fields' }, buildCompanyField(slide, i))] });
  if (rbLayoutIds().length > 1) t.push({ id: 'layout', icon: 'layout', label: 'Макет', act: rbLayoutStart });
  if (L.collage) t.push({ id: 'cells', icon: 'grid', label: 'Ячейки', panel: () => [buildCellSection(slide)] });
  if (L.photo) t.push({ id: 'photo', icon: 'image', label: 'Фото', act: () => (has ? rbSelectPhoto(0) : pickPhotos()) });
  if (photoSlots(L) > 1) t.push({ id: 'slots', icon: 'images', label: 'Ещё фото', panel: () => [buildSlotRows(slide, L)] });
  if (look && look.shade.length) t.push({ id: 'shade', icon: 'contrast', label: 'Затемнение', panel: () => lookParts(slide).shade });
  if (rbHasLines(slide, L)) t.push({ id: 'lines', icon: 'checklist', label: 'Строки', panel: () => rbLinesPanel(slide, L) });
  if (!L.collage) t.push({ id: 'size', icon: 'format-size', label: 'Размер', panel: () => rbSizePanel(slide) });
  if (look && look.place.length) t.push({ id: 'place', icon: 'text-align-left', label: 'Место', panel: () => lookParts(slide).place });
  if (look && look.color.length) t.push({ id: 'color', icon: 'palette', label: 'Цвет', panel: () => lookParts(slide).color });
  if (L.sport) t.push({ id: 'sportlook', icon: 'palette', label: 'Фон', panel: () => [buildSportLook(slide)] });
  if (look && look.logo.length) t.push({ id: 'logo', icon: 'watermark', label: 'Логотип', panel: () => lookParts(slide).logo });
  if (L.frame) t.push({ id: 'frame', icon: 'photo-frame', label: L.frame === 'Полароид' ? 'Полароид' : 'Стопка', panel: () => [buildFrameSection(slide, L)] });
  if (look && look.extras.length) t.push({ id: 'extras', icon: 'sparkle', label: 'Детали', panel: () => lookParts(slide).extras });
  t.push({ id: 'dup', icon: 'copy', label: 'Дубль', act: () => duplicateSlide() });
  if (state.project.slides.some(x => MIX_LAYOUTS.includes(x.layout))) t.push({ id: 'mix', icon: 'shuffle', label: 'Перемешать', act: () => mixLayouts() });
  t.push({ id: 'del', icon: 'trash', label: 'Удалить', act: () => deleteSlide() },
    { id: 'project', icon: 'gear-six', label: 'Проект', panel: () => [buildSettingsForm(), buildFontsSection()] });
  return t;
}

const rbBackTool = () => ({ id: 'back', icon: 'arrow-left', label: 'Слайд', act: rbDeselect });

function rbTextTools(slide, L, key) {
  const base = baseKey(key);
  const look = L.collage || L.noLook || L.sport ? null : lookParts(slide);
  const t = [rbBackTool(), { id: 'edit', icon: 'pencil', label: 'Изменить', act: () => rbEdit(key) }];
  if (fieldMode(L, base) && (slide.fields[key] || '').trim()) {
    t.push({ id: 'style', icon: 'palette', label: 'Цвет', panel: () => rbStylePanel(slide, key, fieldMode(L, base)) });
  }
  t.push({ id: 'size', icon: 'format-size', label: 'Размер', panel: () => rbSizePanel(slide, FIELD_INFO[base].group) });
  if (look && look.place.length) t.push({ id: 'place', icon: 'text-align-left', label: 'Место', panel: () => lookParts(slide).place });
  if (look && look.shade.length) t.push({ id: 'shade', icon: 'contrast', label: 'Затемнение', panel: () => lookParts(slide).shade });
  if (rbHasLines(slide, L)) t.push({ id: 'lines', icon: 'checklist', label: 'Строки', panel: () => rbLinesPanel(slide, L) });
  if (FIELD_INFO[base].optional) t.push({ id: 'hide', icon: 'eye-off', label: 'Скрыть', act: () => {
    setHidden(key, true);
    rbDeselect();
    say('Строка скрыта — вернуть можно в «Строки»');
  } });
  const block = Number((key.match(/\d+$/) || [])[0]);
  if (block > 1) t.push({ id: 'unblock', icon: 'trash', label: 'Убрать блок', act: () => { rb.sel = null; rb.tool = null; removeSection(block); } });
  return t;
}

function rbPhotoTools(slide, L, slot) {
  const i = state.current;
  const t = [rbBackTool(), { id: 'replace', icon: 'image', label: 'Заменить', act: () => pickPhotos(i, slot) }];
  if (slot === 0) {
    const video = isVideoMedia(slideMedia(slide));
    const dials = keys => () => [buildDials(photoParams(slide, video).filter(p => (p.key.startsWith('adj-') ? 'adj' : 'crop') === keys))];
    if (video) t.push({ id: 'trim', icon: 'film-strip', label: 'Фрагмент', panel: () => [h('div', { class: 'trim' }, buildTrimRows(slide, slideMedia(slide)))] });
    t.push({ id: 'crop', icon: 'crop', label: 'Масштаб', panel: dials('crop') },
      { id: 'turn', icon: 'rotate-right', label: 'Поворот', panel: () => [rbTurnPanel(slide)] });
    if (!video) {
      t.push({ id: 'adj', icon: 'sun', label: 'Яркость', panel: () => [rbPresets(slide), ...dials('adj')(), rbAdjFoot(slide)] },
        { id: 'nobg', icon: 'magic-wand', label: 'Без фона', act: () => removeSlideBackground() });
    }
  }
  const look = L.collage || L.noLook || L.sport ? null : lookParts(slide);
  if (look && look.shade.length) t.push({ id: 'shade', icon: 'contrast', label: 'Затемнение', panel: () => lookParts(slide).shade });
  if (L.collage) t.push({ id: 'cells', icon: 'grid', label: 'Ячейки', panel: () => [buildCellSection(slide)] });
  if (photoSlots(L) > 1) t.push({ id: 'slots', icon: 'images', label: 'Ещё фото', panel: () => [buildSlotRows(slide, L)] });
  if (L.frame) t.push({ id: 'frame', icon: 'photo-frame', label: L.frame === 'Полароид' ? 'Полароид' : 'Стопка', panel: () => [buildFrameSection(slide, L)] });
  t.push({ id: 'remove', icon: 'trash', label: 'Убрать', act: () => { rb.sel = null; rb.tool = null; removePhoto(i, slot); } });
  return t;
}

/* ------------------------------------------------ полоски настроек */

/* Кегль и интервал одной группы; у слайда — переключатель «Заголовок / Текст». */
function rbSizePanel(slide, only = null) {
  const rows = buildSizeRows(slide, state.current);
  const names = { 'Заголовок': 'title', 'Текст': 'body' };
  const groups = {};
  for (let k = 0; k < rows.length; k += 3) groups[names[rows[k].textContent]] = rows.slice(k + 1, k + 3);
  const keys = Object.keys(groups);
  const cur = only && groups[only] ? only : groups[rb.sizeGroup] ? rb.sizeGroup : keys[0];
  const chips = only || keys.length < 2 ? [] : Object.entries(names).map(([label, g]) =>
    h('button', { type: 'button', class: 'chip-btn' + (g === cur ? ' on' : ''), 'aria-pressed': String(g === cur), text: label,
      onclick: () => { rb.sizeGroup = g; renderPanel(); } }));
  return [
    h('div', { class: 'rb-row' }, chips,
      btn('chip-btn', 'magic-wand', 'Уместить', () => autoFit()),
      btn('chip-btn', 'reset', 'Как в макете', () => { pushUndo(); slide.size = {}; commit({ panel: true }); })),
    ...(groups[cur] || []),
  ];
}

function rbHasLines(slide, L) {
  return L.sections > 1 || slideFields(slide, L).some(k => FIELD_INFO[baseKey(k)].optional);
}

/* Какие строки есть на слайде: необязательные включаются и выключаются. */
function rbLinesPanel(slide, L) {
  const row = h('div', { class: 'rb-row wrap' });
  for (const key of slideFields(slide, L)) {
    const info = FIELD_INFO[baseKey(key)];
    if (!info.optional) continue;
    const on = !isHidden(slide, key);
    row.append(btn('chip-btn' + (on ? ' on' : ''), on ? 'check' : 'plus', info.label, () => { setHidden(key, on); renderPanel(); }));
    row.lastChild.setAttribute('aria-pressed', String(on));
  }
  if (L.sections > 1) {
    const n = sectionCount(slide, L);
    for (let k = 2; k <= n; k++) row.append(btn('chip-btn', 'x', 'Убрать блок ' + k, () => removeSection(k)));
    if (n < L.sections) {
      row.append(btn('chip-btn', 'plus', 'Ещё заголовок и текст', () => {
        addSection();
        rbEdit('title' + (n + 1));
      }));
    }
  }
  return [row];
}

/* Цвет и начертание всего текста; отдельные слова — выделением при правке. */
function rbStylePanel(slide, key, mode) {
  const text = slide.fields[key] || '';
  const flags = Array.from(expandRuns(fieldRuns(slide, key, text) || [[text.length, 0]], text.length));
  const all = bit => flags.every((f, i) => /\s/.test(text[i]) || f & bit);
  const put = fn => {
    lastUndoKey = null;
    setRichField(key, text, flagsToRuns(flags.map(fn)));
    lastUndoKey = null;
    renderPanel();
  };
  const toggle = (bit, cls, label, title) => {
    const on = all(bit);
    const b = h('button', { type: 'button', class: 'fmt-btn ' + cls + (on ? ' on' : ''), text: label, title, 'aria-label': title, 'aria-pressed': String(on),
      onclick: () => put(f => (on ? f & ~bit : f | bit)) });
    return b;
  };
  const cur = customColor(flags.find((f, i) => !/\s/.test(text[i])) || 0);
  const picker = h('input', { type: 'color', value: cur || '#ff5a1f', 'aria-label': 'Любой цвет' });
  picker.addEventListener('change', () => put(f => withCustomColor(f, picker.value)));
  const known = cur && DOCK_COLORS.some(c => c.toLowerCase() === cur);
  return [h('div', { class: 'rb-row rb-style' },
    mode === 'full' ? toggle(BOLD, 'fmt-bold', 'Ж', 'Жирный') : null,
    mode === 'full' ? toggle(ITALIC, 'fmt-italic', 'К', 'Курсив') : null,
    toggle(MARK, 'fmt-marker', 'А', 'Маркер'),
    h('button', { type: 'button', class: 'swatch-btn rb-clear' + (cur ? '' : ' on'), title: 'Как в макете', 'aria-label': 'Цвет как в макете',
      onclick: () => put(f => withCustomColor(f, '')) }),
    DOCK_COLORS.map(c => h('button', { type: 'button', class: 'swatch-btn' + (cur === c.toLowerCase() ? ' on' : ''), style: `--sw:${c}`,
      'aria-label': 'Цвет ' + c, onclick: () => put(f => withCustomColor(f, c)) })),
    h('label', { class: 'swatch-btn any' + (cur && !known ? ' on' : ''), title: 'Любой цвет' }, picker))];
}

function rbTurnPanel(slide) {
  const turn = fn => { applyTurn(slide, fn); renderPanel(); };
  return h('div', { class: 'rb-row' },
    btn('chip-btn', 'rotate-left', 'Влево', () => turn(p => { p.rot = (p.rot || 0) - 90 * turnSign(p); p.x = 0; p.y = 0; }), 'Повернуть влево'),
    btn('chip-btn', 'rotate-right', 'Вправо', () => turn(p => { p.rot = (p.rot || 0) + 90 * turnSign(p); p.x = 0; p.y = 0; }), 'Повернуть на 90° вправо'),
    btn('chip-btn', 'swap', 'Отразить', () => turn(p => { p.flipH = !p.flipH; p.x = -(p.x || 0); }), 'Отразить зеркально'),
    btn('chip-btn', 'arrow-down', 'Вверх ногами', () => turn(p => { p.flipV = !p.flipV; p.y = -(p.y || 0); })),
    btn('chip-btn', 'reset', 'Сбросить кадр', () => resetFrame()),
    hasTurn(slide.photo) ? btn('chip-btn', 'x', 'Сбросить поворот', () => turn(p => { p.rot = 0; p.tilt = 0; p.flipH = false; p.flipV = false; })) : null);
}

function rbPresets(slide) {
  const sig = adjSig(slide.photo.adj || {});
  return h('div', { class: 'rb-row adj-presets' }, [['Оригинал', {}], ...ADJ_PRESETS].map(([name, p]) => {
    const on = adjSig(p) === sig;
    return h('button', { type: 'button', class: 'chip-btn' + (on ? ' on' : ''), text: name, 'aria-pressed': String(on),
      onclick: () => { setAdj(slide, Object.keys(p).length ? p : null); renderPanel(); } });
  }));
}

function rbAdjFoot(slide) {
  return h('div', { class: 'rb-row rb-foot' }, adjCompareRow(slide), adjAllRow(slide));
}

/* ------------------------------------------------ сама лента */

/* Вызывается из renderPanel. true — панель нарисовали здесь. */
function renderRibbon() {
  const on = useRibbon();
  el.editor.classList.toggle('ribbon', on);
  if (!on) {
    if (rb.slideId) ribbonReset(true);
    document.getElementById('rbTools').replaceChildren();
    el.panelBody.hidden = false;
    return false;
  }
  const slide = currentSlide();
  if (!slide) return false;
  if (rb.slideId !== slide.id) {
    rb.slideId = slide.id;
    rb.sel = null;
    // погода: сначала дата — от неё подтягиваются температура и курсы
    if (slide.layout === 'weather' && !rb.tool) rb.tool = 'wxday';
  }
  if (rb.layNext) { rb.layNext = false; rbLayoutStart(); return true; }
  if (rb.sel) {
    const p = rb.sel.type === 'photo' ? photoAt(slide, rb.sel.slot) : null;
    const alive = rb.sel.type === 'text' ? editableKeys(slide).includes(rb.sel.key)
      : Boolean(layoutOf(slide).photo && p && rb.sel.slot < photoSlots(layoutOf(slide)));
    if (!alive) { rb.sel = null; rb.tool = null; }
  }
  const L = layoutOf(slide);
  const pill = document.getElementById('rbLayout');
  document.getElementById('rbLayoutName').textContent = rb.doc ? 'Весь текст' : L.short;
  pill.disabled = Boolean(rb.doc) || rbLayoutIds().length < 2;
  pill.classList.toggle('on', Boolean(rb.lay));
  document.getElementById('rbDocBtn').hidden = !state.project.slides.some(s => layoutOf(s).fields.length);
  el.editor.classList.toggle('rb-laying', Boolean(rb.lay));
  if (state.quick) { el.panelBody.hidden = false; return false; }   // строка правится полем над клавиатурой (buildQuickForm)

  const body = el.panelBody;
  const bar = document.getElementById('rbTools');
  if (rb.lay) {
    body.hidden = false;
    body.dataset.for = 'layout';
    body.replaceChildren(rbLayoutPanel());
    bar.dataset.ctx = 'layout';
    bar.replaceChildren(
      btn('btn btn-outline rb-lay-grid', 'grid', 'Все сразу', () => { rb.layNext = false; rbLayoutEnd(); renderPanel(); openLayoutSheet('change'); }),
      btn('btn btn-primary rb-lay-done', 'check', 'Готово', () => { rbLayoutEnd(); renderPanel(); scheduleRender(); }));
    return true;
  }
  const tools = rbTools(slide);
  const cur = tools.find(t => t.id === rb.tool && t.panel);
  if (!cur) rb.tool = null;
  const forKey = (cur ? cur.id : '') + ':' + slide.id;
  const keepScroll = body.dataset.for === forKey ? body.scrollTop : 0;
  // ряды с прокруткой вбок (чипы, крутилки) не отскакивают в начало
  const rowsAt = keepSide(body, body.dataset.for === forKey);
  body.dataset.for = forKey;
  body.dataset.tool = cur ? cur.id : '';
  body.hidden = !cur;
  body.replaceChildren(...(cur ? cur.panel().filter(Boolean) : []));
  body.scrollTop = keepScroll;
  rowsAt(body);
  body.querySelectorAll('textarea').forEach(autoGrow);

  const ctx = rb.sel ? rb.sel.type : 'slide:' + slide.layout;
  const at = bar.dataset.ctx === ctx ? bar.scrollLeft : 0;
  bar.dataset.ctx = ctx;
  bar.replaceChildren(...tools.map(t => {
    const open = cur === t;
    return h('button', { type: 'button', class: 'rb-tool' + (open ? ' on' : '') + (t.id === 'back' ? ' back' : ''), 'data-tool': t.id,
      'aria-expanded': t.panel ? String(open) : null,
      onclick: () => {
        if (t.act) { t.act(); return; }
        rb.tool = open ? null : t.id;
        renderPanel();
        scheduleRender();
      } },
      h('span', { class: 'rb-ico' }, iconSpan(t.icon)), h('span', { class: 'rb-name', text: t.label }));
  }));
  bar.scrollLeft = at;
  // открытый инструмент виден целиком, соседние — чуть-чуть
  const openBtn = cur && bar.querySelector('.rb-tool.on');
  if (openBtn) {
    const b = bar.getBoundingClientRect(), r = openBtn.getBoundingClientRect();
    if (r.right > b.right - 28) bar.scrollLeft += r.right - b.right + 28;
    else if (r.left < b.left + (rb.sel ? 88 : 28)) bar.scrollLeft -= b.left + (rb.sel ? 88 : 28) - r.left;
  }
  el.editor.classList.toggle('rb-open', Boolean(cur));
  return true;
}

const RB_SIDE_ROWS = '.rb-row, .dials, .chips, .sport-chips';
function keepSide(body, same) {
  const old = same ? [...body.querySelectorAll(RB_SIDE_ROWS)].map(n => n.scrollLeft) : [];
  return root => root.querySelectorAll(RB_SIDE_ROWS).forEach((n, i) => { if (old[i]) n.scrollLeft = old[i]; });
}

/* ------------------------------------------------ весь текст */

/*
 * Все слайды списком: миниатюра и поля. Порядок, удаление, вставка слайда и
 * «Вставить готовый текст» — здесь же. Поля обычные (buildField), поэтому
 * прежде чем поле тронут, его слайд становится текущим.
 */
function rbOpenDoc() {
  if (rb.edit) rbFinish(false);
  if (rb.lay) rbLayoutEnd();
  state.quick = null;
  rb.sel = null;
  rb.tool = null;
  rb.doc = h('div', { class: 'rb-doc', 'aria-label': 'Весь текст' });
  document.querySelector('.editor .workspace').after(rb.doc);
  el.editor.classList.add('rb-docing');
  renderPanel();
  rbRenderDoc();
  const at = rb.doc.querySelector(`[data-doc="${state.current}"]`);
  if (at && state.current) at.scrollIntoView({ block: 'start' });
}

function rbCloseDoc(render = true) {
  if (!rb.doc) return;
  if (rb.doc.contains(document.activeElement)) document.activeElement.blur();
  rb.doc.remove();
  rb.doc = null;
  el.editor.classList.remove('rb-docing');
  rb.sidesSig = '';
  if (render) { renderPanel(); syncSlideSelection(true); scheduleRender(); }
}

function rbRenderDoc() {
  const slides = state.project.slides;
  const canPaste = MAGIC_RUBRICS.includes(state.project.rubric);
  const top = rb.doc.scrollTop;
  rb.doc.replaceChildren(
    h('div', { class: 'rb-doc-head' },
      canPaste ? btn('btn btn-outline', 'magic-wand', 'Вставить готовый текст', rbPasteSheet) : null,
      btn('btn btn-primary', 'check', 'Готово', () => rbCloseDoc())),
    ...slides.flatMap((slide, i) => [rbDocItem(slide, i, slides.length),
      btn('rb-doc-add', 'plus', 'Слайд', () => { rbPick(i); openLayoutSheet('add'); }, 'Вставить слайд сюда')]));
  rb.doc.querySelectorAll('textarea').forEach(autoGrow);
  rb.doc.scrollTop = top;
  rb.docSig = [];
  ribbonDocThumbs();
}

function rbPick(i) { if (i !== state.current) selectSlide(i, { scroll: false }); }

function rbDocItem(slide, i, n) {
  const L = layoutOf(slide);
  const canvas = h('canvas');
  canvas.style.aspectRatio = `${L.W} / ${L.H}`;
  const open = () => { rbPick(i); rbCloseDoc(); };
  const keys = L.id === 'weather' ? [] : slideFields(slide, L).filter(k => !(k === 'company' && slide.opts.companyMode === 'logo'));
  const at = d => () => moveSlide(i, i + d);
  const item = h('section', { class: 'rb-doc-item', 'data-doc': String(i), 'aria-label': `Слайд ${i + 1}` },
    h('div', { class: 'rb-doc-side' },
      h('button', { type: 'button', class: 'rb-doc-thumb', 'aria-label': `Открыть слайд ${i + 1}`, onclick: open }, canvas,
        h('span', { class: 'slide-dot', hidden: !state.overflow[i] }))),
    h('div', { class: 'rb-doc-main' },
      h('div', { class: 'rb-doc-bar' }, h('span', { class: 'rb-doc-num', text: `${i + 1} · ${L.short}` }),
        i > 0 ? iconBtn('arrow-up', 'Выше', at(-1), 'sm') : null,
        i < n - 1 ? iconBtn('arrow-down', 'Ниже', at(1), 'sm') : null,
        n > 1 ? iconBtn('trash', 'Удалить слайд', () => deleteSlide(i), 'sm') : null),
      keys.map(k => buildField(slide, k, i)),
      keys.length ? null : btn('btn btn-outline btn-sm', null, L.id === 'weather' ? 'Изменить погоду и курсы' : 'Открыть слайд', open)));
  // поле пишет в текущий слайд — делаем его текущим раньше, чем сработает нажатие
  for (const t of ['pointerdown', 'focusin']) item.addEventListener(t, () => rbPick(i), true);
  return item;
}

function ribbonDocThumbs() {
  if (!rb.doc) return;
  state.project.slides.forEach((slide, i) => {
    const canvas = rb.doc.querySelector(`[data-doc="${i}"] canvas`);
    const sig = slideSig(slide, i);
    if (!canvas || rb.docSig[i] === sig) return;
    rb.docSig[i] = sig;
    const res = paintSlide(canvas, slide, i, 64);
    state.overflow[i] = Boolean(res.overflow);
    canvas.nextSibling.hidden = !res.overflow;
  });
}

function ribbonSlidesChanged() { if (rb.doc) rbRenderDoc(); }

/* Готовый текст — по слайдам: тексты заменяются по порядку, фото и макеты
   остаются, лишним блокам добавляются карточки. Один шаг отмены. */
function rbPasteSheet() {
  const rubric = state.project.rubric;
  const area = h('div', { class: 'textarea rich magic-input', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true',
    'aria-label': 'Готовый текст', 'data-placeholder': MAGIC_EXAMPLE[rubric] || MAGIC_EXAMPLE.zav });
  const note = h('p', { class: 'sheet-note' });
  const plan = () => { const { text, runs } = readRich(area); return text.trim() ? parseCarouselText(text, runs, rubric, { number: false }) : null; };
  const go = btn('btn btn-primary btn-block', 'check', 'Разложить по слайдам', () => {
    const p = plan();
    if (!p) return;
    closeSheet();
    rbSpread(p);
  });
  const refresh = () => {
    area.classList.toggle('is-empty', !area.textContent);
    const p = plan();
    go.disabled = !p;
    const now = state.project.slides.length, need = p ? p.items.length + 1 : 0;
    note.textContent = !p ? 'Тексты слайдов заменятся по порядку, фото и макеты останутся.'
      : `Займёт ${need} ${pluralRu(need, 'слайд', 'слайда', 'слайдов')}` + (need > now ? ` — добавлю ${need - now}` : '') + '.';
  };
  area.addEventListener('input', refresh);
  area.addEventListener('paste', e => {
    const cd = e.clipboardData;
    const html = cd ? cd.getData('text/html') : '', plain = cd ? cd.getData('text/plain') : '';
    const r = html ? htmlToRich(html) : null;
    const rich = r && r.text.trim();
    if (!rich && !plain.trim()) return;
    e.preventDefault();
    e.stopPropagation();
    if (rich) document.execCommand('insertHTML', false, richToHtml(r.text, r.runs, true));
    else document.execCommand('insertText', false, plain.replace(/\r\n?/g, '\n'));
    refresh();
  });
  refresh();
  openSheet('Готовый текст', h('div', { class: 'magic-sheet' },
    h('div', { class: 'sheet-group' }, h('p', { class: 'sheet-note', text: MAGIC_SPLIT + ' ' + MAGIC_HINTS[rubric] }), area, note), go), null, { x: true });
  area.focus();
}

function rbSpread(plan) {
  const slides = state.project.slides;
  const first = rubricOf().slides[0];
  const parts = [{ layout: first, ...plan.cover }, ...plan.items];
  pushUndo();
  parts.forEach((part, i) => {
    const keys = Object.keys(part.fields);
    if (!keys.length) return;
    let slide = slides[i];
    if (!slide) { slide = newSlide(part.layout); slides.push(slide); }
    // в макете слайда нет места под эти строки — берём макет рубрики
    if (!keys.every(k => layoutOf(slide).fields.includes(k))) { slide.layout = part.layout; fillDefaults(slide); }
    for (const k of slideFields(slide, layoutOf(slide))) { delete slide.fields[k]; setFmt(slide, k, null); }
    Object.assign(slide.fields, part.fields);
    if (Object.keys(part.fmt).length) slide.fmt = Object.assign({}, slide.fmt, part.fmt);
  });
  syncAutoName();
  commit({ structure: true });
  say('Готово — если не то, нажмите «Отменить»');
}

/* ------------------------------------------------ порядок слайдов */

/* Удержали миниатюру — она едет за пальцем, соседи раздвигаются. */
function wireRibbon() {
  document.getElementById('rbLayout').addEventListener('click', () => {
    if (rb.lay) { rbLayoutEnd(); renderPanel(); scheduleRender(); } else rbLayoutStart();
  });
  document.getElementById('rbDocBtn').addEventListener('click', rbOpenDoc);
  // открылась клавиатура — строка с курсором остаётся на виду
  if ('ResizeObserver' in window) new ResizeObserver(() => { if (rb.edit) requestAnimationFrame(() => requestAnimationFrame(rbKeepCaret)); }).observe(el.stage);

  const list = el.slidesList;
  let d = null;
  const items = () => [...list.querySelectorAll('.slide-item')];
  const cancel = () => { if (d) clearTimeout(d.timer); d = null; };
  list.addEventListener('pointerdown', e => {
    const item = e.target.closest('.slide-item');
    if (!useRibbon() || !item || e.pointerType === 'mouse') return;
    cancel();
    d = { id: e.pointerId, item, x: e.clientX, y: e.clientY, from: Number(item.dataset.index), to: Number(item.dataset.index), on: false };
    d.timer = setTimeout(() => {
      if (!d || state.project.slides.length < 2) return;
      d.on = true;
      d.scroll = list.scrollLeft;
      d.step = item.offsetWidth + 7;
      item.classList.add('rb-lift');
      if (navigator.vibrate) navigator.vibrate(12);
    }, RB_LONG_PRESS_MS);
  });
  list.addEventListener('pointermove', e => {
    if (!d || e.pointerId !== d.id) return;
    if (!d.on) { if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) cancel(); return; }
    const box = list.getBoundingClientRect();
    if (e.clientX < box.left + 30) list.scrollLeft -= 8;
    else if (e.clientX > box.right - 30) list.scrollLeft += 8;
    const dx = e.clientX - d.x + list.scrollLeft - d.scroll;
    d.item.style.transform = `translateX(${dx}px) scale(1.08)`;
    d.to = clamp(d.from + Math.round(dx / d.step), 0, state.project.slides.length - 1);
    items().forEach((n, i) => {
      if (n === d.item) return;
      const s = i > d.from && i <= d.to ? -1 : i < d.from && i >= d.to ? 1 : 0;
      n.style.transform = s ? `translateX(${s * d.step}px)` : '';
    });
  });
  const drop = e => {
    if (!d || e.pointerId !== d.id) return;
    const { on, from, to } = d;
    cancel();
    if (!on) return;
    rb.draggedAt = Date.now();
    items().forEach(n => { n.style.transform = ''; n.classList.remove('rb-lift'); });
    if (e.type === 'pointerup' && to !== from) { ribbonLeaveSlide(); moveSlide(from, to); }
  };
  list.addEventListener('pointerup', drop);
  list.addEventListener('pointercancel', drop);
  list.addEventListener('touchmove', e => { if (d && d.on) e.preventDefault(); }, { passive: false });
  list.addEventListener('contextmenu', e => { if (useRibbon()) e.preventDefault(); });
  list.addEventListener('click', e => { if (Date.now() - rb.draggedAt < 400) { e.stopPropagation(); e.preventDefault(); } }, true);
}

/* ------------------------------------------------ предложить, спросить, переключить */

function uiSwitchGroup() {
  if (isWide()) return null;
  return h('div', { class: 'menu-group' }, h('div', { class: 'menu-row ui-switch' },
    h('span', { class: 'grow', text: 'Интерфейс редактора' }),
    segControl([['new', 'Новый'], ['old', 'Старый']], ui.mode, v => setUi(v, 'settings'), 'Интерфейс редактора')));
}

function uiStart() {
  setTimeout(uiPrompt, 2600);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(uiPrompt, 1500); });
}

let uiPromptTimer = 0;
function uiPrompt() {
  clearTimeout(uiPromptTimer);
  const now = Date.now();
  const review = ui.triedAt && !ui.reviewed && now - ui.triedAt >= REVIEW_AFTER_MS &&
    (ui.reviewShown || 0) < REVIEW_MAX && now >= (ui.reviewNext || 0);
  const offer = !review && ui.known && ui.mode === 'old' && !ui.triedAt && (ui.offers || 0) < OFFER_MAX && now >= (ui.offerNext || 0);
  if (isWide() || !(review || offer)) return;
  const adm = document.getElementById('admin');
  const busy = !el.sheet.hidden || !viewer.el.hidden || !auth.started || (adm && !adm.hidden) || document.hidden ||
    isEditable(document.activeElement) || rb.edit || !document.getElementById('gate').hidden;
  if (busy) { uiPromptTimer = setTimeout(uiPrompt, 4000); return; }
  if (review) uiReview(); else uiOffer();
}

const UI_NEWS = [
  ['image', 'Слайд крупнее', 'Настройки прячутся в полоску снизу'],
  ['text-t', 'Текст правится на слайде', 'Нажали и печатаете'],
  ['layout', 'Макеты листаются', 'Видно ваш слайд в каждом из них'],
  ['text-align-left', 'Весь текст сразу', 'Слайды списком: вычитать, переставить'],
];

function uiOffer() {
  let done = false;
  const later = () => {
    if (done) return;
    ui.offers = (ui.offers || 0) + 1;
    ui.offerNext = Date.now() + DAY_MS;
    writeJson(STORE_UI, ui);
  };
  openSheet('Новый интерфейс', h('div', { class: 'ui-offer' },
    h('div', { class: 'news-hero' }, h('span', { class: 'news-icon' }, iconSpan('sparkle')), iconBtn('x', 'Закрыть', closeSheet)),
    h('div', { class: 'news' },
      h('h4', { text: 'Попробуйте новый редактор' }),
      h('ul', { class: 'ui-points' }, UI_NEWS.map(([icon, title, text]) =>
        h('li', {}, iconSpan(icon), h('span', {}, h('b', { text: title }), h('span', { text }))))),
      h('p', { class: 'sheet-note', text: 'Черновики не изменятся. Старый интерфейс можно вернуть в настройках.' }),
      h('button', { type: 'button', class: 'btn btn-primary btn-lg btn-block', onclick: () => {
        done = true;
        closeSheet();
        setUi('new', 'offer');
        say('Новый интерфейс включён. Вернуть старый: «⋯» → «Настройки и аккаунт»', 5000);
      } }, 'Попробовать'),
      h('button', { type: 'button', class: 'btn btn-ghost btn-lg btn-block', onclick: closeSheet }, 'Не сейчас'))), later, { cls: 'news-card' });
}

const STAR_WORDS = ['', 'Плохо', 'Так себе', 'Нормально', 'Хорошо', 'Отлично'];
function uiReview() {
  let stars = 0, sent = false;
  const word = h('p', { class: 'star-word', 'aria-live': 'polite', text: 'Поставьте оценку' });
  const area = h('textarea', { class: 'textarea fb-text', rows: 3, maxlength: 2000, 'aria-label': 'Пара слов',
    placeholder: 'Пара слов: что удобно, а что мешает' });
  const msg = h('p', { class: 'sheet-note' });
  const row = h('div', { class: 'stars', role: 'radiogroup', 'aria-label': 'Оценка' }, [1, 2, 3, 4, 5].map(n =>
    h('button', { type: 'button', role: 'radio', 'aria-checked': 'false', 'aria-label': `${n} из 5`, text: '★', onclick: () => {
      stars = n;
      word.textContent = STAR_WORDS[n];
      send.disabled = false;
      [...row.children].forEach((b, i) => { b.classList.toggle('on', i < n); b.setAttribute('aria-checked', String(i + 1 === n)); });
    } })));
  const send = h('button', { type: 'button', class: 'btn btn-primary btn-lg btn-block', disabled: true }, 'Отправить');
  send.addEventListener('click', async () => {
    send.disabled = true;
    msg.textContent = '';
    const text = `Новый интерфейс: ${'★'.repeat(stars)}${'☆'.repeat(5 - stars)} (${stars} из 5)` +
      (area.value.trim() ? '\n' + area.value.trim() : '') + `\nСейчас включён: ${ui.mode === 'new' ? 'новый' : 'старый'}`;
    try {
      await rpc('g24_feedback_send', { p: { kind: 'other', text, device: deviceId(), build: BUILD_ID, platform: describeDevice(),
        where: 'Оценка интерфейса', crumbs: null, errors: null } });
      sent = true;
      ui.reviewed = Date.now();
      ui.stars = stars;
      writeJson(STORE_UI, ui);
      track('ui_review', { stars });
      closeSheet();
      say('Спасибо за отзыв!');
    } catch (e) {
      msg.textContent = e instanceof NetError ? 'Нет интернета — попробуйте позже' : 'Не получилось: ' + e.message;
      send.disabled = false;
    }
  });
  openSheet('Как вам новый интерфейс?', h('div', { class: 'ui-review' },
    h('div', { class: 'sheet-group' }, row, word), h('div', { class: 'sheet-group' }, area), send, msg), () => {
    if (sent) return;
    ui.reviewShown = (ui.reviewShown || 0) + 1;
    ui.reviewNext = Date.now() + REVIEW_AGAIN_MS;
    writeJson(STORE_UI, ui);
  }, { x: true });
}

/* ------------------------------------------------ справка */

const RB_HELP_STEPS = [
  ['Выберите рубрику', 'Откроется обложка и пара карточек по макету.'],
  ['Напишите текст', 'Нажмите на текст прямо на слайде и печатайте.'],
  ['Добавьте фото', 'Нажмите на фото и двигайте его пальцем, масштаб — щипком.'],
  ['Сохраните', 'Значок вверху → «Сохранить».'],
];

const RB_HELP = [
  ['text-t', 'Текст', 'Правка на слайде, цвет, размер', `
    <ul><li>Нажмите на текст — курсор встанет прямо в нём. Над клавиатурой: размер, выравнивание, «Ж», «К», маркер и цвет. Чтобы оформить отдельные слова, сначала выделите их.</li>
      <li>После «Готово» текст остаётся выбранным, а внизу — его инструменты: цвет, размер, место.</li>
      <li>«Строки» включают и выключают дату, адрес, цену и другие необязательные строки.</li>
      <li>«Весь текст» справа от миниатюр — все слайды списком. Там же можно вставить готовый текст: он сам разложится по слайдам.</li></ul>`],
  ['image', 'Фото и видео', 'Кадр, поворот, яркость, фрагмент', `
    <ul><li>Нажмите на фото — появится рамка: теперь его можно двигать пальцем, а внизу — масштаб, поворот, яркость, «Без фона», замена. Нажмите ещё раз, чтобы снять выбор и листать слайды.</li>
      <li>Щипок двумя пальцами меняет масштаб сразу, без выбора.</li>
      <li>У видео есть «Фрагмент» — начало и конец (в карусели Instagram до 60 с).</li></ul>`],
  ['cards', 'Слайды и макеты', 'Листать, переставить, сменить макет', `
    <ul><li>Листайте слайды пальцем или нажимайте на миниатюры. Удерживайте миниатюру, чтобы переставить слайд. «+» добавляет новый.</li>
      <li>«Макет» показывает ваш слайд во всех макетах: листайте и нажмите «Готово». «Все сразу» — макеты сеткой.</li>
      <li>«Место», «Цвет», «Логотип», «Затемнение» открываются полоской; ещё раз нажмите на инструмент — она закроется, слайд станет крупнее.</li>
      <li>«Проект» в конце ряда — название, файл проекта, шрифты и логотип.</li></ul>`],
  ['warning', 'Предупреждения на слайде', 'Не помещается, плохо читается', `
    <p>«Не помещается» — «Уместить» уменьшит текст. «Плохо читается» — «Затемнить» усилит затемнение, а если мало, сделает темнее само фото. «Нет букв: …» — таких букв нет в шрифте макета, на слайде они будут другим шрифтом.</p>`],
];
function ribbonHelp() {
  return [...RB_HELP, ...HELP_MORE.filter(t => t[0] === 'download-simple' || t[0] === 'device-mobile')
    .map(t => t.map(x => x.replace('«Слайд → Сохранить файл»', '«Проект → Сохранить файл»')))];
}
