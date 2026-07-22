"use strict";
// ============================================================================
//  perceptive-world — scenario runtime（フェーズA）
//
//  本ファイルはシナリオ固有の記述を一切持たない。すべての内容は
//  design/scenario-*.yaml から SCENARIO として注入される。
//  生成は tools/build_scenario.py が行う（YAML → JSON 埋め込み → 単一HTML）。
//
//  フェーズC（手書きの stacks.html）との違いは2点だけ:
//    1. シナリオがデータであること
//    2. 乱数がシード付きであること（決定論的リプレイ）
//  判定規約・SAN仕様・バランスはフェーズCと同一に保たれている。
// ============================================================================
const SCENARIO = /*__SCENARIO_JSON__*/ null;

// ---------------------------------------------------------------------------
//  G1: パレット固定とカラーグレーディング（表示層のみ・Canvas2D で完結）
//
//  描画コードは色を直接持たず、P[i] を参照する。P は PAL0（固定パレット）に
//  グレーディングを適用した派生配列で、マップ切替時などに一度だけ作り直す。
//  ピクセル単位の後処理をしないので費用は「32色ぶんの計算」で済み、
//  60fps を脅かさない。
//
//  * ゲームロジックには一切触れない。P は描画にしか使われない
//  * 乱数を使わないため、決定論的リプレイに影響しない（純粋関数）
//  * ?grade=0 で無効化でき、そのとき P は PAL0 と完全一致する
//
//  PAL0 は既存の描画色 99 種を Oklab 空間で 32 色へ量子化したもの。
//  知覚的に孤立した色（金・警告の赤・霧の青など 7 色）は独立枠として保護してある。
//  最大ずれ ΔOklab=0.053 / 使用頻度で重みづけした平均 0.019。
// ---------------------------------------------------------------------------
const PAL0 = [
  '#101018', '#141a26', '#2a231c', '#2c2438',
  '#3a3128', '#3c3644', '#2f4a2c', '#54453a',
  '#4a4a56', '#7a3428', '#3a5a7a', '#3c6240',
  '#5a5854', '#6a4a8a', '#a8322c', '#7a6a4a',
  '#4e7a52', '#5d7a50', '#787672', '#4a7f92',
  '#8a7a30', '#c8503c', '#5c8a5e', '#8d8b86',
  '#9aa88a', '#8fa8b8', '#c8a84a', '#c8bc98',
  '#d8d4cc', '#ffd24a', '#e8e0a0', '#cfe8f0',
];
const P = PAL0.slice();

// sRGB <-> Oklab。グレーディングは知覚空間で行う（RGB で弄ると色相が転ぶ）
function srgb2lin(v) { return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
function lin2srgb(v) { return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; }
function hexToOklab(h) {
  const r = srgb2lin(parseInt(h.slice(1, 3), 16) / 255);
  const gg = srgb2lin(parseInt(h.slice(3, 5), 16) / 255);
  const b = srgb2lin(parseInt(h.slice(5, 7), 16) / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * gg + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * gg + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * gg + 0.6299787005 * b);
  return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
          1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
          0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
}
function oklabToHex(L, A, B) {
  const l = Math.pow(L + 0.3963377774 * A + 0.2158037573 * B, 3);
  const m = Math.pow(L - 0.1055613458 * A - 0.0638541728 * B, 3);
  const s = Math.pow(L - 0.0894841775 * A - 1.2914855480 * B, 3);
  const to = v => {
    const n = Math.round(Math.min(1, Math.max(0, lin2srgb(v))) * 255);
    return n.toString(16).padStart(2, '0');
  };
  return '#' + to(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)
             + to(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)
             + to(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);
}
// grade: {sat, temp, lift, gain, gamma} すべて省略可
function gradeHex(h, gr) {
  let [L, A, B] = hexToOklab(h);
  const sat = gr.sat === undefined ? 1 : gr.sat;
  A *= sat; B *= sat;
  if (gr.temp) { B += gr.temp; A += gr.temp * 0.35; }   // + で暖色、- で寒色
  const lift = gr.lift || 0, gain = gr.gain === undefined ? 1 : gr.gain;
  const gam = gr.gamma === undefined ? 1 : gr.gamma;
  L = lift + (1 - lift) * L;
  L = Math.pow(Math.min(1, Math.max(0, L)), gam) * gain;
  return oklabToHex(Math.min(1, Math.max(0, L)), A, B);
}
let GRADE_ON = !/[?&]grade=0/.test(location.search);
let GRADE_CUR = null;
function applyGrade(gr) {
  const key = GRADE_ON ? JSON.stringify(gr || null) : 'off';
  if (key === GRADE_CUR) return;          // 同じ指定なら作り直さない
  GRADE_CUR = key;
  for (let i = 0; i < PAL0.length; i++) {
    P[i] = (GRADE_ON && gr) ? gradeHex(PAL0[i], gr) : PAL0[i];
  }
}

const cv = document.getElementById('cv'), g = cv.getContext('2d');
g.imageSmoothingEnabled = false;
const TILE = 16, VW = 16, VH = 14;
document.getElementById('zoom').style.display = 'none';

// ---------------------------------------------------------------------------
// 決定論的リプレイ: mulberry32。?seed=12345 で固定、無指定なら起動時に採番。
// 同じ seed・同じ操作列なら、必ず同じ結果になる。
// ---------------------------------------------------------------------------
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
let RNG = null, SEED = 0;
function seedFromUrl() {
  const m = /[?&]seed=(\d+)/.exec(location.search);
  return m ? (parseInt(m[1], 10) >>> 0) : (Math.floor(Math.random() * 4294967295) >>> 0);
}
function setSeed(s) { SEED = s >>> 0; RNG = mulberry32(SEED); }
function rnd() { return RNG(); }
function dN(n) { return 1 + Math.floor(rnd() * n); }
function d6() { return dN(6); }
function d10() { return Math.floor(rnd() * 10); }
function d100() { const t = d10(), o = d10(); let v = t * 10 + o; if (v === 0) v = 100; return { v, t, o }; }
function modOf(v) { return v - 8; }

// ---------------------------------------------------------------------------
// 構造化条件の評価（式言語ではない）
//   {has: clue} {flag: name} {mythos_gte: n} {clues_gte: n} {time_lte: n}
//   {not: cond} {all: [cond...]} {any: [cond...]}
// ---------------------------------------------------------------------------
function evalWhen(c, ctx) {
  if (c === undefined || c === null) return true;
  if (c.all) return c.all.every(x => evalWhen(x, ctx));
  if (c.any) return c.any.some(x => evalWhen(x, ctx));
  if (c.not !== undefined) return !evalWhen(c.not, ctx);
  if (c.has !== undefined) return ctx.clues.has(c.has);
  if (c.flag !== undefined) return ctx.flags.has(c.flag);
  if (c.mythos_gte !== undefined) return ctx.mythos >= c.mythos_gte;
  if (c.clues_gte !== undefined) return ctx.clues.size >= c.clues_gte;
  if (c.time_lte !== undefined) return ctx.time <= c.time_lte;
  if (c.battle_first !== undefined) return !!ctx.battleFirst === !!c.battle_first;
  // 修正値・持ち物はキー完全一致で見る（スコープ合成はしない）。
  // 条件で "hit" と書いたら "hit@priest" は数えない、という予測可能さを優先する。
  if (c.var_gte !== undefined)
    return Object.entries(c.var_gte).every(([k, v]) => ((ctx.vars || {})[k] || 0) >= v);
  if (c.item_gte !== undefined)
    return Object.entries(c.item_gte).every(([k, v]) => ((ctx.items || {})[k] || 0) >= v);
  return false;
}

// ============================== 状態 ========================================
const R = SCENARIO.rules, SANR = R.san;
const S = {
  scene: 'title', tick: 0,
  player: { x: 0, y: 0, fx: 0, fy: 0, tx: 0, ty: 0, dir: 'down', moving: false },
  cam: { x: 0, y: 0 }, map: null, mapKey: null,
  hp: 0, hpMax: 0, san: 0, sanStart: 0, mythos: 0,
  sanLostTotal: 0, indefinite: false, shaken: 0, pendingTemp: false,
  clues: new Set(), flags: new Set(), used: new Set(),
  vars: {}, items: {}, cleared: new Set(), battleFirst: false,
  time: 0, timeMax: 0,
};
// SAN上限。coc モードは神話技能で下がり、bar モードは固定。
function sanMode() { return SANR.mode || 'coc'; }
function sanMax() {
  if (sanMode() === 'bar') return SANR.max || SANR.start;
  return SANR.cap_base - S.mythos;
}
function clueTotal() {
  return Object.values(SCENARIO.spots)
    .reduce((n, sp) => n + (sp.states || []).filter(st => st.gives).length, 0);
}
function resetParty() {
  S.hp = S.hpMax = SCENARIO.character.hp;
  S.san = S.sanStart = SANR.start;
  S.mythos = 0; S.sanLostTotal = 0; S.indefinite = false; S.shaken = 0; S.pendingTemp = false;
  S.clues = new Set(); S.flags = new Set(); S.used = new Set();
  S.vars = {}; S.items = {}; S.pendingTemp = false; S.cleared = new Set();
  S.time = S.timeMax = R.time.budget;
}
const WALK = new Set(SCENARIO.tiles.walkable);
const PASS = new Set(SCENARIO.tiles.passable_extra || []);
let MAPS;
function initMaps() {
  MAPS = {};
  for (const [k, d] of Object.entries(SCENARIO.maps)) {
    MAPS[k] = { key: k, m: d.rows.map(r => r.split('')), W: d.rows[0].length, H: d.rows.length, def: d };
  }
}
function loadMap(key, x, y, dir) {
  S.mapKey = key; S.map = MAPS[key];
  // シーン別グレーディング。マップ固有 > シナリオ既定 の順で解決する
  applyGrade(S.map.def.grade || (SCENARIO.rules || {}).grade || null);
  const st = S.map.def.start, p = S.player;
  p.x = p.tx = (x !== undefined ? x : st.x);
  p.y = p.ty = (y !== undefined ? y : st.y);
  p.fx = p.x * TILE; p.fy = p.y * TILE;
  p.dir = dir || st.dir; p.moving = false;
  centerCam();
}
function tileAt(x, y) { const m = S.map.m; if (y < 0 || x < 0 || y >= S.map.H || x >= S.map.W) return '#'; return m[y][x]; }
function blocked(x, y) { const t = tileAt(x, y); return !(WALK.has(t) || PASS.has(t)); }
function centerCam() {
  const p = S.player, mw = S.map.W * TILE, mh = S.map.H * TILE;
  S.cam.x = mw <= 256 ? -(256 - mw) / 2 : Math.max(0, Math.min(mw - 256, p.fx + 8 - 128));
  S.cam.y = mh <= 224 ? -(224 - mh) / 2 : Math.max(0, Math.min(mh - 224, p.fy + 8 - 112));
}

// ============================== 描画 ========================================
function px(x, y, w, h, c) { g.fillStyle = c; g.fillRect(x | 0, y | 0, w | 0, h | 0); }
const ART = SCENARIO.tiles.art || {};
const BASE = {
  wall: (x, y) => wall(x, y),
  water: (x, y, tk) => sea(x, y, tk),
  pier: (x, y) => pier(x, y),
  stone: (x, y) => cobble(x, y),
  turf: (x, y) => turf(x, y),
  tree: (x, y) => turf(x, y),
  rock: (x, y) => turf(x, y),
  cavefloor: (x, y) => cfloor(x, y),
  tide: (x, y, tk) => tideWater(x, y, tk),
};
function drawTile(t, x, y, tk) {
  const kind = ART[t];
  if (kind === 'wall') { wall(x, y); return; }
  if (kind === 'water') { sea(x, y, tk); return; }
  if (kind === 'tide') { tideWater(x, y, tk); return; }
  (BASE[kind] || floor)(x, y, tk);
  if (kind === 'shelf') shelf(x, y);
  else if (kind === 'stair') stair(x, y);
  else if (kind === 'tree') pine(x, y);
  else if (kind === 'rock') boulder(x, y);
  else if (kind === 'encounter') encMark(x, y, tk);
  else if (SCENARIO.spots[t]) spotMark(x, y, t, tk);
}
function wall(x, y) {
  px(x, y, 16, 16, P[4]);
  g.fillStyle = P[7]; g.fillRect(x + 1, y + 1, 6, 6); g.fillRect(x + 9, y + 8, 6, 6);
  g.fillStyle = P[2]; g.fillRect(x, y + 7, 16, 1);
}
function floor(x, y) {
  px(x, y, 16, 16, P[7]);
  g.fillStyle = P[12]; g.fillRect(x, y + 4, 16, 3); g.fillRect(x, y + 11, 16, 2);
  g.fillStyle = P[7]; g.fillRect(x + 7, y, 1, 16);
}
function shelf(x, y) {
  px(x, y + 1, 16, 15, P[4]);
  g.fillStyle = P[2]; g.fillRect(x, y + 6, 16, 2); g.fillRect(x, y + 12, 16, 2);
  const cols = [P[9], P[10], P[15], P[15], P[12]];
  for (let i = 0; i < 7; i++) { g.fillStyle = cols[(x + y + i) % 5]; g.fillRect(x + 1 + i * 2, y + 2, 2, 4); }
  for (let i = 0; i < 7; i++) { g.fillStyle = cols[(x + y + i + 2) % 5]; g.fillRect(x + 1 + i * 2, y + 8, 2, 4); }
}
function sea(x, y, tk) {
  px(x, y, 16, 16, P[5]);
  g.fillStyle = P[10]; const o = (tk >> 4) % 2 ? 0 : 6;
  g.fillRect(x + o, y + 4, 6, 1); g.fillRect(x + 9 - o, y + 10, 5, 1);
  g.fillStyle = P[19]; g.fillRect(x + 3 + o, y + 13, 4, 1);
}
function pier(x, y) {
  px(x, y, 16, 16, P[7]);
  g.fillStyle = P[12]; for (let i = 0; i < 16; i += 5) g.fillRect(x, y + i, 16, 3);
  g.fillStyle = P[4]; g.fillRect(x + 7, y, 1, 16);
}
function cobble(x, y) {
  px(x, y, 16, 16, P[18]);
  g.fillStyle = P[18]; g.fillRect(x + 1, y + 1, 6, 6); g.fillRect(x + 9, y + 4, 6, 5);
  g.fillStyle = P[12]; g.fillRect(x + 2, y + 9, 5, 5); g.fillRect(x + 10, y + 11, 5, 4);
}
function turf(x, y) {
  px(x, y, 16, 16, P[11]);
  g.fillStyle = P[17]; g.fillRect(x + 3, y + 5, 2, 1); g.fillRect(x + 11, y + 2, 2, 1);
  g.fillStyle = P[11]; g.fillRect(x + 7, y + 11, 3, 1);
}
function pine(x, y) {
  px(x + 7, y + 10, 3, 6, P[4]);
  g.fillStyle = P[6]; g.fillRect(x + 3, y + 6, 11, 5); g.fillRect(x + 4, y + 3, 9, 4); g.fillRect(x + 6, y + 1, 5, 3);
  g.fillStyle = P[11]; g.fillRect(x + 5, y + 4, 3, 1); g.fillRect(x + 8, y + 7, 3, 1);
}
function boulder(x, y) {
  g.fillStyle = P[18]; g.fillRect(x + 2, y + 5, 12, 10);
  g.fillStyle = P[23]; g.fillRect(x + 4, y + 3, 8, 5);
  g.fillStyle = P[12]; g.fillRect(x + 3, y + 12, 11, 3);
}
function cfloor(x, y) {
  px(x, y, 16, 16, P[8]);
  g.fillStyle = P[8]; g.fillRect(x + 2, y + 3, 5, 3); g.fillRect(x + 9, y + 9, 5, 3);
  g.fillStyle = P[5]; g.fillRect(x + 10, y + 2, 4, 3);
}
function tideWater(x, y, tk) {
  px(x, y, 16, 16, P[1]);
  g.fillStyle = P[5]; const o = (tk >> 4) % 2 ? 0 : 5;
  g.fillRect(x + o, y + 6, 7, 1); g.fillRect(x + 8 - o, y + 12, 6, 1);
  g.fillStyle = P[11]; g.fillRect(x + 4 + o, y + 3, 3, 1);
}
function encMark(x, y, tk) {
  g.fillStyle = P[1]; g.fillRect(x + 2, y + 2, 12, 13);
  g.fillStyle = P[3]; g.fillRect(x + 4, y + 4, 8, 10);
  const on = (tk >> 4) % 2;
  g.fillStyle = on ? P[21] : P[9];
  g.fillRect(x + 5, y + 6, 2, 2); g.fillRect(x + 9, y + 6, 2, 2);
}
function stair(x, y) {
  px(x, y, 16, 16, P[2]);
  g.fillStyle = P[7]; g.fillRect(x + 2, y + 11, 12, 3); g.fillRect(x + 4, y + 7, 8, 3); g.fillRect(x + 6, y + 3, 4, 3);
}
function spotMark(x, y, t, tk) {
  const sp = SCENARIO.spots[t], icon = sp.icon || 'book', done = S.used.has(t);
  if (icon === 'dark') { g.fillStyle = P[0]; g.fillRect(x + 2, y + 2, 12, 12); g.fillStyle = (tk >> 4) % 2 ? P[10] : P[5]; g.fillRect(x + 5, y + 5, 6, 6); return; }
  if (icon === 'altar') { g.fillStyle = P[18]; g.fillRect(x + 2, y + 5, 12, 9); g.fillStyle = P[10]; g.fillRect(x + 4, y + 6, 8, 3); return; }
  if (icon === 'carving') { g.fillStyle = P[18]; g.fillRect(x + 1, y + 1, 14, 14); g.fillStyle = P[7]; for (let i = 0; i < 4; i++) g.fillRect(x + 3, y + 3 + i * 3, 10, 1); return; }
  if (icon === 'tower') {
    g.fillStyle = P[28]; g.fillRect(x + 5, y + 3, 6, 13);
    g.fillStyle = P[14]; g.fillRect(x + 5, y + 7, 6, 3); g.fillRect(x + 5, y + 13, 6, 3);
    g.fillStyle = P[8]; g.fillRect(x + 4, y + 1, 8, 3);
    g.fillStyle = (tk >> 4) % 2 ? P[29] : P[20]; g.fillRect(x + 6, y + 1, 4, 2); return;
  }
  if (icon === 'signpost') {
    g.fillStyle = P[4]; g.fillRect(x + 7, y + 5, 2, 11);
    g.fillStyle = P[23]; g.fillRect(x + 2, y + 4, 12, 4);
    g.fillStyle = P[4]; g.fillRect(x + 4, y + 6, 7, 1); return;
  }
  if (icon === 'door') { g.fillStyle = P[4]; g.fillRect(x + 1, y, 14, 16); g.fillStyle = P[26]; g.fillRect(x + 11, y + 8, 2, 2); return; }
  if (icon === 'locked') { g.fillStyle = P[4]; g.fillRect(x, y + 1, 16, 15); g.fillStyle = P[25]; g.globalAlpha = .5; g.fillRect(x + 2, y + 3, 12, 10); g.globalAlpha = 1; g.fillStyle = P[26]; g.fillRect(x + 7, y + 8, 2, 2); return; }
  g.fillStyle = done ? P[12] : P[20]; g.fillRect(x + 3, y + 6, 10, 7);
  g.fillStyle = done ? P[7] : P[27]; g.fillRect(x + 4, y + 4, 8, 4);
  if (!done && (tk >> 4) % 2) { g.fillStyle = P[30]; g.fillRect(x + 7, y + 2, 2, 2); }
}
const PAL = { coat: P[8], coatd: P[5], hair: P[4], skin: P[27], boot: P[2] };
function drawHero(x, y, dir, step) {
  const oy = y + (step ? 1 : 0);
  px(x + 4, oy + 1, 8, 4, PAL.hair); px(x + 5, oy + 4, 6, 3, PAL.skin);
  if (dir !== 'up') { px(x + 6, oy + 5, 1, 1, '#221'); px(x + 9, oy + 5, 1, 1, '#221'); }
  px(x + 4, oy + 7, 8, 6, PAL.coat); px(x + 4, oy + 10, 8, 3, PAL.coatd);
  px(x + 3, oy + 8, 1, 4, PAL.coatd); px(x + 12, oy + 8, 1, 4, PAL.coatd);
  const s = step ? 1 : -1;
  px(x + 5, oy + 13, 2, 3 - (s > 0 ? 1 : 0), PAL.boot);
  px(x + 9, oy + 13, 2, 3 - (s < 0 ? 1 : 0), PAL.boot);
}
function drawFog(tk) {
  g.globalAlpha = 0.16; px(0, 0, 256, 224, P[28]); g.globalAlpha = 1;
  g.globalAlpha = 0.12; g.fillStyle = P[31];
  for (let i = 0; i < 4; i++) {
    const yy = 30 + i * 52, off = ((tk * (0.25 + i * 0.08)) % 320) - 40;
    g.fillRect(off, yy, 180, 12); g.fillRect(off - 200, yy + 18, 140, 8);
  }
  g.globalAlpha = 1;
}
function lampLight() {
  const r = S.map.def.light;
  if (!r) return;                       // light: 0 / 省略 なら暗転しない
  const p = S.player, cx = Math.round(p.fx) - S.cam.x + 8, cy = Math.round(p.fy) - S.cam.y + 8;
  const gr = g.createRadialGradient(cx, cy, r * 0.35, cx, cy, r);
  gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,6,0.82)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 224);
}
function draw() {
  g.fillStyle = '#000'; g.fillRect(0, 0, 256, 224);
  if (S.scene === 'battle') { drawBattle(); return; }
  if (S.scene === 'title' || !S.map) return;
  const cx = Math.round(S.cam.x), cy = Math.round(S.cam.y);
  const x0 = Math.floor(cx / TILE), y0 = Math.floor(cy / TILE);
  for (let j = -1; j <= VH + 1; j++) for (let i = -1; i <= VW + 1; i++) {
    const tx = x0 + i, ty = y0 + j;
    if (tx < 0 || ty < 0 || tx >= S.map.W || ty >= S.map.H) continue;
    drawTile(S.map.m[ty][tx], tx * TILE - cx, ty * TILE - cy, S.tick);
  }
  const p = S.player;
  drawHero(Math.round(p.fx) - cx, Math.round(p.fy) - cy, p.dir, p.moving ? ((S.tick >> 3) % 2) : 0);
  lampLight();
  if (S.map.def.fog) drawFog(S.tick);
}
// 敵の姿。enemies[].art で切り替える。アセットは持たずプロシージャル描画。
function drawFoeArt(kind, cx, base, s2) {
  const w = (a, b, c, d, col) => px(cx + a * s2, base + b * s2, c * s2, d * s2, col);
  if (kind === 'cultist') {
    w(-4, -14, 8, 4, P[5]); w(-3, -15, 6, 2, P[3]);
    w(-2, -13, 4, 2, P[27]); w(-1.6, -12.4, 1, 1, '#221'); w(0.6, -12.4, 1, 1, '#221');
    w(-5, -10, 10, 10, P[8]); w(-5, -3, 10, 3, P[3]);
    w(-6, -8, 2, 5, P[5]); w(4, -8, 2, 5, P[5]);
  } else if (kind === 'deep') {
    w(-4, -16, 8, 6, P[16]);
    w(-5, -14, 2, 3, P[11]); w(3, -14, 2, 3, P[11]);
    w(-3, -14, 2.4, 2.4, P[30]); w(0.6, -14, 2.4, 2.4, P[30]);
    w(-2.4, -13.4, 1.2, 1.2, '#101'); w(1.2, -13.4, 1.2, 1.2, '#101');
    w(-2, -10.5, 4, 1.5, P[6]);
    w(-5, -10, 10, 8, P[22]); w(-5, -4, 10, 2, P[11]);
    w(-7, -9, 2, 6, P[16]); w(5, -9, 2, 6, P[16]);
  } else if (kind === 'priest') {
    w(-5, -22, 10, 5, P[3]); w(-4, -23, 8, 2, P[1]);
    w(-3, -20, 6, 3, P[24]); w(-2.2, -19.2, 1.4, 1.4, P[29]); w(0.8, -19.2, 1.4, 1.4, P[29]);
    for (let i = 0; i < 4; i++) w(-3 + i * 1.8, -17, 1.2, 3 + (i % 2), P[17]);
    w(-7, -15, 14, 15, P[3]); w(-7, -5, 14, 5, P[1]);
    w(-9, -13, 2, 9, P[3]); w(7, -13, 2, 9, P[3]);
    g.globalAlpha = .35; w(-9, -24, 18, 24, P[13]); g.globalAlpha = 1;
  } else {  // dark: 形の定まらないもの
    w(-8, -26, 16, 22, P[1]);
    g.globalAlpha = .45; w(-11, -30, 22, 30, P[5]); g.globalAlpha = 1;
    w(-5, -22, 3, 3, P[31]); w(2, -22, 3, 3, P[31]);
    w(-4.2, -21.2, 1.4, 1.4, P[0]); w(2.8, -21.2, 1.4, 1.4, P[0]);
    for (let i = 0; i < 5; i++) w(-7 + i * 3, -6, 2, 6 + (i % 3) * 2, P[3]);
    g.globalAlpha = .3; w(-13, -34, 26, 36, P[10]); g.globalAlpha = 1;
  }
}
function drawBattle() {
  const gr = g.createLinearGradient(0, 0, 0, 224);
  gr.addColorStop(0, P[0]); gr.addColorStop(1, P[1]);
  g.fillStyle = gr; g.fillRect(0, 0, 256, 224);
  if (!B) return;
  const n = B.foes.length;
  B.foes.forEach((f, i) => {
    if (!f.alive) return;
    const cx = 128 - (n * 56) / 2 + i * 56 + 28;
    drawFoeArt(f.art || 'dark', cx, 140, n > 1 ? 1.8 : 2.6);
  });
}

// ============================== 会話 ========================================
let dlgQ = null;
function dialogue(name, text, choices) {
  S.scene = 'dialogue'; dlgQ = { name, text, choices, typed: 0, done: false, sel: 0 };
  const el = document.getElementById('dlg'); el.style.display = 'block';
  const dn = document.getElementById('dName');
  dn.textContent = name || ''; dn.style.display = name ? 'block' : 'none';
  document.getElementById('dText').textContent = '';
  document.getElementById('choices').style.display = 'none';
}
function typeDialogue() {
  if (!dlgQ || dlgQ.done) return;
  if (dlgQ.typed < dlgQ.text.length) {
    dlgQ.typed += 1;
    document.getElementById('dText').textContent = dlgQ.text.slice(0, dlgQ.typed);
    if (dlgQ.typed >= dlgQ.text.length) { dlgQ.done = true; showChoices(); }
  }
}
function showChoices() {
  if (!dlgQ || !dlgQ.choices) return;
  const el = document.getElementById('choices'); el.innerHTML = ''; dlgQ.sel = 0;
  dlgQ.choices.forEach((c, i) => {
    const d = document.createElement('div'); d.className = 'opt' + (i === 0 ? ' on' : '');
    d.textContent = c.label;
    d.onclick = () => { dlgQ.sel = i; renderChoices(); chooseDialogue(); };
    el.appendChild(d);
  });
  el.style.display = 'block';
}
function renderChoices() {
  const el = document.getElementById('choices');
  [...el.children].forEach((c, i) => c.className = 'opt' + (i === dlgQ.sel ? ' on' : ''));
}
function advanceDialogue() {
  if (!dlgQ) return;
  if (!dlgQ.done) { dlgQ.typed = dlgQ.text.length; document.getElementById('dText').textContent = dlgQ.text; dlgQ.done = true; showChoices(); return; }
  if (dlgQ.choices) { chooseDialogue(); return; }
  closeDialogue();
}
function chooseDialogue() { const c = dlgQ.choices[dlgQ.sel]; closeDialogue(); c.go && c.go(); }
function closeDialogue() {
  document.getElementById('dlg').style.display = 'none';
  document.getElementById('choices').style.display = 'none';
  dlgQ = null; if (S.scene === 'dialogue') S.scene = 'map';
}

// ============================== ダイス ======================================
let ROLL = null;
function showPips(el, n) {
  el.innerHTML = '';
  const pos = { 1: [[50, 50]], 2: [[25, 25], [75, 75]], 3: [[25, 25], [50, 50], [75, 75]], 4: [[25, 25], [75, 25], [25, 75], [75, 75]], 5: [[25, 25], [75, 25], [50, 50], [25, 75], [75, 75]], 6: [[25, 22], [75, 22], [25, 50], [75, 50], [25, 78], [75, 78]] }[n];
  pos.forEach(([x, y]) => { const p = document.createElement('div'); p.className = 'p'; p.style.left = (x - 9) + '%'; p.style.top = (y - 9) + '%'; el.appendChild(p); });
}
function showNum(el, n, label) {
  el.innerHTML = '';
  const d = document.createElement('div'); d.className = 'n'; d.textContent = n; el.appendChild(d);
  if (label) { const l = document.createElement('div'); l.className = 'lbl'; l.textContent = label; el.appendChild(l); }
}
function renderDice(v) {
  document.getElementById('dice').style.display = 'flex';
  const e1 = document.getElementById('d1'), e2 = document.getElementById('d2');
  if (v.kind === 'd100') { showNum(e1, v.t * 10, '10の位'); showNum(e2, v.o, '1の位'); }
  else { showPips(e1, v.dc[0]); showPips(e2, v.dc[1]); }
}
function hideDice() {
  const w = document.getElementById('dice'); w.style.display = 'none'; w.classList.remove('shake');
  document.getElementById('d1').classList.remove('roll'); document.getElementById('d2').classList.remove('roll');
}
function animateDice(final, onDone) {
  const w = document.getElementById('dice'); w.style.display = 'flex'; w.classList.add('shake');
  document.getElementById('d1').classList.add('roll'); document.getElementById('d2').classList.add('roll');
  ROLL = { t: 0, dur: 24, settle: 16, final, onDone };
  renderDice(final);
}
function tickRoll() {
  if (!ROLL) return;
  ROLL.t++;
  if (ROLL.t === ROLL.dur) {
    renderDice(ROLL.final);
    document.getElementById('dice').classList.remove('shake');
    document.getElementById('d1').classList.remove('roll'); document.getElementById('d2').classList.remove('roll');
  } else if (ROLL.t >= ROLL.dur + ROLL.settle) { const cb = ROLL.onDone; ROLL = null; cb && cb(); }
}
function roll2d6(mod, target) {
  const dc = [d6(), d6()], sum = dc[0] + dc[1];
  const crit = sum === R.crit, fumble = sum === R.fumble, total = sum + mod;
  return { kind: 'd6', dc, sum, crit, fumble, total, success: crit || (!fumble && total >= target), mod, target };
}

// ============================== SAN =========================================
// ---------------------------------------------------------------------------
// 正気度チェック（段5でモード分岐）
//
//   mode: coc … 1d100 ロールアンダー。現在SAN以下で成功。
//               loss[1] は「ダイスの面数」で、失敗すると 1dN を失う（CoC の 1/1D6）。
//               上限が神話技能で下がるため、ロールアンダーでなければ意味を持たない。
//   mode: bar … 2D6 + 能力値修正 vs spec.target。
//               loss[1] は「固定値」。上限は固定で、神話技能の概念を使わない。
//
//   loss[1] の解釈がモードで変わるので、明示したいときは loss_kind: dice|flat を書く。
// ---------------------------------------------------------------------------
function sanLossAmount(spec, ok) {
  if (ok) return spec.loss[0] || 0;
  const raw = spec.loss[1] || 0;
  if (raw <= 0) return 0;
  const kind = spec.loss_kind || (sanMode() === 'bar' ? 'flat' : 'dice');
  return kind === 'flat' ? raw : dN(raw);
}
function sanCheck(spec, headline, body, after) {
  const before = S.san;
  const pen = S.shaken ? (SANR.shaken_penalty || 0) : 0;
  let ok, roll, line;
  if (sanMode() === 'bar') {
    const st = SCENARIO.character.attributes[(SANR.check || {}).stat || 'wil'];
    const mod = modOf(st === undefined ? 8 : st) - pen;
    const r = roll2d6(mod, spec.target);
    ok = r.success; roll = r;
    const sign = mod >= 0 ? '+' : '';
    line = `2D6${sign}${mod} = ${r.sum}${sign}${mod} = ${r.total}（目標${spec.target}）→ ${ok ? '成功' : '失敗'}`;
  } else {
    const eff = Math.max(1, before - pen);
    const r = d100();
    ok = r.v <= eff; roll = { kind: 'd100', t: r.t, o: r.o };
    const note = pen ? `（震え -${pen} → 目標${eff}）` : '';
    line = `1d100 = ${r.v} ／ 目標 SAN ${before}${note} → ${ok ? '成功' : '失敗'}`;
  }
  const lost = sanLossAmount(spec, ok);
  animateDice(roll, () => {
    S.shaken = 0;
    applySanLoss(lost);
    const tail = lost ? ` 正気度が ${lost} 減った。（SAN ${S.san}/${sanMax()}）` : ' 正気度は削られなかった。';
    const nxt = S.san <= 0
      ? [{ label: '……', go: () => { hideDice(); applyResolution(SANR.on_zero); } }]
      : [{ label: '続ける', go: () => { hideDice(); afterSan(after); } }];
    dialogue(headline, `${body} ${line}。${tail}`, nxt);
  });
}
function applySanLoss(n) {
  if (!n) return;
  S.san = Math.max(0, S.san - n);
  S.sanLostTotal += n;
  // どちらもシナリオが宣言したときだけ働く（bar モードは通常使わない）
  if (SANR.temp_threshold && n >= SANR.temp_threshold) S.pendingTemp = true;
  if (SANR.indefinite_ratio && !S.indefinite
    && S.sanLostTotal >= Math.floor(S.sanStart / SANR.indefinite_ratio)) S.indefinite = true;
}
function afterSan(after) {
  if (S.pendingTemp) {
    S.pendingTemp = false;
    const list = SCENARIO.temp_madness || [];
    const m = list[Math.floor(rnd() * list.length)];
    const e = m.effect || {};
    if (e.time) S.time = Math.max(0, S.time + e.time);
    if (e.shaken) S.shaken = e.shaken;
    if (e.flag) S.flags.add(e.flag);
    updateHud();
    dialogue('一時的狂気：' + m.name, m.text, [{ label: '続ける', go: () => { after && after(); } }]);
    return;
  }
  after && after();
}
function gainMythos(n) {
  if (!n) return;
  S.mythos += n;
  if (S.san > sanMax()) S.san = sanMax();
}

// ---------------------------------------------------------------------------
// 修正値（vars）と持ち物（items）— 段2
//
// vars のキーは "base" または "base@scope"。base は scenario.vars に、
// scope は scenario.scopes に宣言されている必要がある（ビルド時に検証）。
// 参照時は base とその時点で有効な scope の合計を取る:
//   varGet('hit', ['priest'])  →  vars['hit'] + vars['hit@priest']
// これで「全命中+1」と「祭司への命中+2」を同じ仕組みで表現できる。
// ---------------------------------------------------------------------------
function varGet(base, scopes) {
  let v = S.vars[base] || 0;
  for (const sc of (scopes || [])) v += S.vars[base + '@' + sc] || 0;
  return v;
}
function varSum(keys, scopes) {
  return (keys || []).reduce((n, k) => n + varGet(k, scopes), 0);
}
function addVars(o) { for (const [k, v] of Object.entries(o || {})) S.vars[k] = (S.vars[k] || 0) + v; }
function addItems(o) { for (const [k, v] of Object.entries(o || {})) S.items[k] = (S.items[k] || 0) + v; }
function itemCount(id) { return S.items[id] || 0; }
function useItem(id) { if (itemCount(id) <= 0) return false; S.items[id] -= 1; return true; }

// スポットの状態と判定の分岐で共通に使う副作用の適用
function applyEffects(o) {
  if (!o) return null;
  if (o.unlocks) S.flags.add(o.unlocks);
  if (o.mythos) gainMythos(o.mythos);
  if (o.vars) addVars(o.vars);
  if (o.items) addItems(o.items);
  if (o.gives) { S.clues.add(o.gives); return o.gives; }
  return null;
}
// 獲得したものを本文の末尾に示す（手がかりの可視化と同じ方針）
function gainNote(o) {
  const parts = [];
  const c = o.gives && (SCENARIO.clues || {})[o.gives];
  if (c) parts.push(`${c.name}を得た — ${c.note}`);
  for (const [k, v] of Object.entries(o.items || {})) {
    const it = (SCENARIO.items || {})[k];
    parts.push(`${it ? it.name : k} ×${v}`);
  }
  for (const [k, v] of Object.entries(o.vars || {})) {
    const base = k.split('@')[0], sc = k.split('@')[1];
    const dv = (SCENARIO.vars || {})[base];
    parts.push(`${dv ? dv.name : base}${sc ? `（対${sc}）` : ''} ${v >= 0 ? '+' : ''}${v}`);
  }
  return parts.length ? `　【${parts.join(' ／ ')}】` : '';
}

// ============================== 探索 ========================================
function pickState(sp) {
  const states = sp.states || [];
  for (const st of states) { if (evalWhen(st.when, S)) return st; }
  return states[states.length - 1];
}
function investigate(t) {
  const sp = SCENARIO.spots[t]; if (!sp) return;
  if (sp.node) { enterNode(sp.node); return; }
  const st = pickState(sp);
  if (st.once && S.used.has(t)) {
    const alt = sp.states[sp.states.length - 1];
    dialogue(sp.name, alt.text || '……ここで得るものは、もうない。'); return;
  }
  // 予算を使い切っていたら、使い切りスポットは調べられない
  if (st.once && S.time <= 0) {
    dialogue(sp.name, (R.time || {}).exhausted_text || '（もう時間がない。）'); return;
  }
  let applied = false;
  if (st.once) {
    S.used.add(t);
    applyEffects(st);
    applied = true;
    S.time = Math.max(0, S.time - 1);
  }
  let body = st.text;
  if (S.flags.has('hallu') && st.once) body += (SCENARIO.hallucination_suffix || '');
  // 可視化: 何を得て、それが何の役に立つのかをその場で示す
  if (applied) body += gainNote(st);
  updateHud();
  if (st.san) { sanCheck(st.san, sp.name, body, null); return; }
  dialogue(sp.name, body);
}
function updateHud() {
  const parts = [`${S.time}`, `SAN ${S.san}/${sanMax()}`];
  if (sanMode() === 'coc') parts.push(`神話 ${S.mythos}`);
  const ct = clueTotal();
  if (ct) parts.push(`手がかり ${S.clues.size}/${ct}`);
  document.getElementById('prepN').textContent = parts.join(' ／ ');
}
// 手がかり一覧（X / B）
function toggleClues() {
  const el = document.getElementById('cluepanel');
  if (el.style.display === 'block') { el.style.display = 'none'; return; }
  const list = document.getElementById('clueList'); list.innerHTML = '';
  document.getElementById('clueN').textContent = `${S.clues.size}/${clueTotal()}`;
  if (!S.clues.size) list.innerHTML = '<div style="opacity:.6">まだ何も掴んでいない。</div>';
  for (const id of S.clues) {
    const c = (SCENARIO.clues || {})[id] || { name: id, note: '' };
    const d = document.createElement('div');
    d.style.marginBottom = '.55em';
    d.innerHTML = `<span style="color:var(--sel)">◆ ${c.name}</span><br><span style="opacity:.8">${c.note}</span>`;
    list.appendChild(d);
  }
  const held = Object.entries(S.items).filter(([, n]) => n > 0);
  if (held.length) {
    const h = document.createElement('div');
    h.style.marginTop = '.8em';
    h.innerHTML = '<span style="color:var(--sel)">■ 持ち物</span><br>' + held.map(([k, n]) => {
      const it = (SCENARIO.items || {})[k] || { name: k, desc: '' };
      return `${it.name} ×${n}<span style="opacity:.7"> — ${it.desc || ''}</span>`;
    }).join('<br>');
    list.appendChild(h);
  }
  const mods = Object.entries(S.vars).filter(([, n]) => n !== 0);
  if (mods.length) {
    const h = document.createElement('div');
    h.style.marginTop = '.8em';
    h.innerHTML = '<span style="color:var(--sel)">■ 修正</span><br>' + mods.map(([k, n]) => {
      const base = k.split('@')[0], sc = k.split('@')[1];
      const dv = (SCENARIO.vars || {})[base] || { name: base };
      return `${dv.name}${sc ? `（対${sc}）` : ''} ${n >= 0 ? '+' : ''}${n}`;
    }).join('<br>');
    list.appendChild(h);
  }
  el.style.display = 'block';
}

// テスト用の観測子。ゲーム挙動には影響しない。
function varsSnapshot() { return JSON.parse(JSON.stringify(S.vars)); }
function itemsSnapshot() { return JSON.parse(JSON.stringify(S.items)); }
function paletteSnapshot() { return { base: PAL0.slice(), cur: P.slice(), on: GRADE_ON }; }
function nodeIds() { return Object.keys(SCENARIO.nodes || {}); }
function cluePanelOpen() { return document.getElementById('cluepanel').style.display === 'block'; }
function cluePanelCount() { return document.getElementById('clueList').childElementCount; }
function cluePanelText() { return document.getElementById('clueList').textContent; }

// ============================== 移動 ========================================
const DIRV = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
function tryMove(dir) {
  const p = S.player; if (p.moving) return; p.dir = dir;
  const [dx, dy] = DIRV[dir], nx = p.x + dx, ny = p.y + dy;
  if (blocked(nx, ny)) return;
  p.tx = nx; p.ty = ny; p.moving = true;
}
function updateMove() {
  const p = S.player; if (!p.moving) return;
  const gx = p.tx * TILE, gy = p.ty * TILE, spd = 2;
  p.fx += Math.sign(gx - p.fx) * spd; p.fy += Math.sign(gy - p.fy) * spd;
  if (Math.abs(gx - p.fx) < spd) p.fx = gx;
  if (Math.abs(gy - p.fy) < spd) p.fy = gy;
  centerCam();
  if (p.fx === gx && p.fy === gy) { p.x = p.tx; p.y = p.ty; p.moving = false; onStep(); }
}
function onStep() {
  const p = S.player;
  for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
    const hit = encounterAt(p.x + dx, p.y + dy);
    if (hit) { triggerEncounter(hit); return; }
  }
  const warps = S.map.def.warps || {};
  const w = warps[p.x + ',' + p.y];
  if (!w) return;
  if (w.requires && !evalWhen(w.requires, S)) { dialogue(w.denied_name || '', w.denied || '通れない。'); return; }
  loadMap(w.to, w.x, w.y, w.dir);
  const d = S.map.def;
  dialogue(d.caption || '', d.enter_text || '');
}
// ---------------------------------------------------------------------------
// マップ遭遇（段4）
//
//   maps[].encounters["x,y"] = {name, intro, foes, avoid, gate, cleared_tile}
//   遭遇タイルは通行不可であり、隣接すると発火する。撃破または回避で
//   cleared_tile（既定は最初の walkable）に書き換わり、通れるようになる。
//   スポットと分けたのは、発火条件（隣接）と消滅の挙動が違うため。
// ---------------------------------------------------------------------------
function encKeyOf(mapKey, key) { return mapKey + ':' + key; }
function encounterAt(x, y) {
  const key = x + ',' + y;
  const e = (S.map.def.encounters || {})[key];
  if (!e) return null;
  if (S.cleared.has(encKeyOf(S.mapKey, key))) return null;
  return { e, enc: { map: S.mapKey, key } };
}
function clearEncounter(enc) {
  if (!enc) return;
  S.cleared.add(encKeyOf(enc.map, enc.key));
  const mp = MAPS[enc.map]; if (!mp) return;
  const [x, y] = enc.key.split(',').map(Number);
  const e = (mp.def.encounters || {})[enc.key] || {};
  mp.m[y][x] = e.cleared_tile || SCENARIO.tiles.walkable[0];
}
function triggerEncounter(hit) {
  const e = hit.e, enc = hit.enc;
  if (e.gate && !evalWhen(e.gate.when, S)) {
    dialogue(e.gate.name || e.name || '', e.gate.text || '通れない。');
    return;
  }
  const opts = [{ label: e.fight_label || 'たたかう', go: () => startBattle(e.foes, enc) }];
  if (e.avoid) {
    const av = e.avoid;
    opts.push({
      label: av.label || 'やり過ごす',
      go: () => runCheck({
        ...(av.check || {}),
        label: e.name || '',
        // 成功で回避（タイル開放）、失敗はそのまま戦闘に入る
        on_success: { ...(av.on_success || {}), clear: enc },
        on_failure: { ...(av.on_failure || {}), battle: e.foes, enc },
      }),
    });
  }
  dialogue(e.name || '', e.intro || '', opts);
}

function interact() {
  const p = S.player, [dx, dy] = DIRV[p.dir], tx = p.x + dx, ty = p.y + dy;
  const t = tileAt(tx, ty);
  if (SCENARIO.spots[t]) { investigate(t); return; }
  if ((ART[t]) === 'shelf') { dialogue('書架', '請求番号順。目当てが分からなければ、ただの壁だ。'); return; }
}

// ============================== 終盤・戦闘 ==================================
// ---------------------------------------------------------------------------
// 汎用ノード
//   nodes[id] = {name, text, choices[]}
//   text は文字列、または [{when, text}, ...]（上から評価し最初の一致を採用）
//   choices[] = {label, when, next|ending|battle|back|check}
// ---------------------------------------------------------------------------
function resolveText(t) {
  if (typeof t === 'string') return t;
  if (Array.isArray(t)) { for (const e of t) if (evalWhen(e.when, S)) return e.text || ''; }
  return '';
}
function enterNode(id) {
  const n = (SCENARIO.nodes || {})[id];
  if (!n) { closeDialogue(); return; }
  if (n.ending) { endGame(n.ending); return; }
  const opts = [];
  for (const c of (n.choices || [])) {
    if (!evalWhen(c.when, S)) continue;
    opts.push({ label: c.label, go: () => doChoice(c) });
  }
  dialogue(n.name || '', resolveText(n.text), opts.length ? opts : null);
}
function doChoice(c) {
  if (c.check) { runCheck(c.check); return; }
  if (c.goto || c.san) { outcome(c); return; }
  if (c.ending) { endGame(c.ending); return; }
  if (c.battle) { startBattle(Array.isArray(c.battle) ? c.battle : null); return; }
  if (c.next) { enterNode(c.next); return; }
  // back: true / 指定なし → マップへ戻る（closeDialogue 済み）
}
// 汎用判定ノード。2D6 + 能力値修正 vs 目標値。SANチェック(1d100)とは別系統。
function runCheck(spec) {
  const stat = SCENARIO.character.attributes[spec.stat];
  const mod = modOf(stat === undefined ? 8 : stat) + (spec.mod || 0)
    + varSum(spec.mod_from, spec.scopes);
  const label = spec.label || '';
  if (spec.auto_when && evalWhen(spec.auto_when, S)) {
    const o = spec.on_success || {};
    dialogue(label, `${o.text || ''} ${spec.auto_text || '（自動成功）'}`,
      [{ label: '続ける', go: () => outcome(o) }]);
    return;
  }
  const r = roll2d6(mod, spec.target);
  animateDice(r, () => {
    const o = (r.success ? spec.on_success : spec.on_failure) || {};
    const sign = mod >= 0 ? '+' : '';
    const extra = r.crit ? ' 会心！' : (r.fumble ? ' ファンブル！' : '');
    const line = `2D6${sign}${mod} = ${r.sum}${sign}${mod} = ${r.total}（目標${spec.target}）→ ${r.success ? '成功' : '失敗'}${extra}`;
    dialogue(label, `${o.text || ''} ${line}`,
      [{ label: '続ける', go: () => { hideDice(); outcome(o); } }]);
  });
}
// 判定結果ノード。副作用を適用してから遷移する。
function outcome(o) {
  applyEffects(o);
  updateHud();
  // 遷移の前に正気度チェックを挟める（遭遇時の「目撃」など）。
  // when で一度きりにし、unlocks で既視フラグを立てる。
  if (o.san && evalWhen(o.san.when, S)) {
    const sp = o.san;
    if (sp.unlocks) S.flags.add(sp.unlocks);
    const rest = Object.assign({}, o); delete rest.san;
    sanCheck(sp, sp.name || '', sp.text || '', () => outcomeGo(rest));
    return;
  }
  outcomeGo(o);
}
function outcomeGo(o) {
  if (o.clear) clearEncounter(o.clear);
  if (o.goto) { doGoto(o.goto); return; }
  if (o.ending) { endGame(o.ending); return; }
  if (o.battle) { startBattle(Array.isArray(o.battle) ? o.battle : null, o.enc); return; }
  if (o.next) { enterNode(o.next); return; }
  closeDialogue();
}
// マップ間の移動（ノードの選択肢や判定の結果から）
function doGoto(gt) {
  loadMap(gt.map, gt.x, gt.y, gt.dir);
  S.scene = 'map'; updateHud();
  const d = S.map.def;
  if (gt.text || d.enter_text) dialogue(gt.name || d.caption || '', gt.text || d.enter_text);
}
let B = null;

// ---------------------------------------------------------------------------
// 戦闘（段3）
//
//   enemies: 図鑑。tags でコマンドの属性補正を受ける
//   combat.actions[]: コマンド。キーの有無で種別を判別する
//     hit + damage  → 攻撃      cost/consumes → 使用条件と消費
//     heal          → 回復      ending        → 離脱
//   命中・ダメージは構造化式（dice / flat / stat / mod_from）で書く。
//   式言語を入れないのは when と同じ理由（パーサという失敗点を持ち込まない）。
// ---------------------------------------------------------------------------
function mkFoe(id) {
  const d = (SCENARIO.enemies || {})[id];
  if (!d) return null;
  return { ...d, id, tags: d.tags || [], hpMax: d.hp, alive: true };
}
function livingFoes() { return B ? B.foes.filter(f => f.alive) : []; }
function actions() { return (SCENARIO.combat && SCENARIO.combat.actions) || []; }
function actionUsable(a) {
  if (a.cost && a.cost.san !== undefined && S.san < a.cost.san) return false;
  if (a.consumes && itemCount(a.consumes) <= 0) return false;
  if (a.when && !evalWhen(a.when, S)) return false;
  return true;
}
// 構造化式: {dice:[本数,面],flat:n,stat:'str',mod_from:['dmg']}
function rollFormula(f, scopes) {
  if (f === undefined || f === null) return 0;
  if (typeof f === 'number') return f;
  let v = f.flat || 0;
  if (f.dice) { const [n, faces] = f.dice; for (let i = 0; i < n; i++) v += dN(faces); }
  if (f.stat) {
    const st = SCENARIO.character.attributes[f.stat];
    v += modOf(st === undefined ? 8 : st);
  }
  v += varSum(f.mod_from, scopes);
  return v;
}
// タグ別補正の合計。vs: {unclean: -1} を敵の tags に照らす。
function vsMod(a, foe) {
  let v = 0;
  for (const [tag, n] of Object.entries(a.vs || {})) if (foe.tags.includes(tag)) v += n;
  return v;
}

function startBattle(ids, enc) {
  const list = (ids && ids.length) ? ids : ((SCENARIO.combat || {}).default_encounter || []);
  const foes = list.map(mkFoe).filter(Boolean);
  if (!foes.length) { closeDialogue(); return; }
  S.scene = 'battle';
  B = { foes, state: 'menu', sel: 0, tsel: 0, msgQ: [], onMsgEnd: null, pend: null, enc: enc || null };
  S.battleFirst = true;
  hideAll();
  document.getElementById('bStatus').style.display = 'block';
  document.getElementById('foes').style.display = 'block';
  renderFoes(); showMenu(); renderStatus();
}
function renderFoes() {
  const c = document.getElementById('foes'); c.innerHTML = '';
  const n = B.foes.length;
  B.foes.forEach((f, i) => {
    const cx = 128 - (n * 56) / 2 + i * 56 + 28;
    const d = document.createElement('div'); d.className = 'foe'; d.dataset.i = i;
    d.style.left = (cx / 256 * 100) + '%'; d.style.top = '22%';
    d.innerHTML = `<div class="fn">${f.name}</div><div class="fbar"><i></i></div><div class="fhp"></div>`;
    d.onclick = () => { if (B.state === 'target' && f.alive) { B.tsel = i; confirmTarget(); } };
    c.appendChild(d);
  });
  updateFoes();
}
function updateFoes() {
  const c = document.getElementById('foes'); if (!B) return;
  c.classList.toggle('picking', B.state === 'target');
  [...c.children].forEach(d => {
    const f = B.foes[+d.dataset.i], p = Math.max(0, f.hp / f.hpMax * 100);
    d.querySelector('.fbar i').style.width = p + '%';
    d.querySelector('.fhp').textContent = `HP ${Math.max(0, f.hp)}/${f.hpMax}`;
    d.classList.toggle('sel', B.state === 'target' && +d.dataset.i === B.tsel);
    d.style.opacity = f.alive ? 1 : 0.2;
  });
}
function showMenu() {
  B.state = 'menu'; B.pend = null;
  document.getElementById('bMenu').style.display = 'block';
  document.getElementById('bMsg').style.display = 'none';
  document.getElementById('dice').style.display = 'none';
  const list = actions();
  B.sel = list.findIndex(actionUsable);
  if (B.sel < 0) B.sel = 0;
  const alive = livingFoes();
  if (alive.length && (!B.foes[B.tsel] || !B.foes[B.tsel].alive)) B.tsel = B.foes.indexOf(alive[0]);
  updateFoes(); renderMenu();
}
function renderMenu() {
  const el = document.getElementById('bMenu'); el.innerHTML = '';
  actions().forEach((m, i) => {
    const ok = actionUsable(m), d = document.createElement('div');
    d.className = 'opt' + (i === B.sel ? ' on' : '') + (ok ? '' : ' dis');
    let tail = '';
    if (m.cost && m.cost.san) tail = ` <span style="color:#9ad">SAN${m.cost.san}</span>`;
    else if (m.consumes) tail = ` <span style="color:#9ad">×${itemCount(m.consumes)}</span>`;
    d.innerHTML = m.label + tail;
    d.onclick = () => { if (!ok) return; B.sel = i; renderMenu(); chooseMenu(); };
    el.appendChild(d);
  });
}
function renderStatus() {
  const el = document.getElementById('bStatus');
  const hpp = Math.max(0, S.hp / S.hpMax * 100), sp = Math.max(0, S.san / sanMax() * 100);
  el.innerHTML = `<div class="cap">H（調査員）</div>` +
    `HP ${S.hp}/${S.hpMax}<div class="bar"><i style="width:${hpp}%;background:${hpp < 30 ? '#e05050' : '#40c040'}"></i></div>` +
    `SAN ${S.san}/${sanMax()}<div class="bar"><i style="width:${sp}%;background:${sp < 30 ? '#b060e0' : '#4080e0'}"></i></div>` +
    `神話技能 ${S.mythos}`;
}
function chooseMenu() {
  const a = actions()[B.sel];
  if (!a || !actionUsable(a)) return;
  if (a.ending) { battleMsg([a.text || ''], () => { hideBattleUI(); B = null; endGame(a.ending); }); return; }
  if (a.heal) { doHeal(a); return; }
  const alive = livingFoes();
  if (alive.length > 1) { startTarget(a); return; }
  doAttack(a, B.foes.indexOf(alive[0]));
}
function startTarget(a) {
  B.state = 'target'; B.pend = a;
  const alive = livingFoes();
  if (!B.foes[B.tsel] || !B.foes[B.tsel].alive) B.tsel = B.foes.indexOf(alive[0]);
  document.getElementById('bMenu').style.display = 'none';
  document.getElementById('bMsg').style.display = 'block';
  showTargetLine();
}
function showTargetLine() {
  document.getElementById('bMsgT').textContent = `▶ ${B.foes[B.tsel].name} を狙う（←→で選択）`;
  updateFoes();
}
function confirmTarget() {
  const a = B.pend, t = B.tsel;
  document.getElementById('bMsg').style.display = 'none';
  B.state = 'menu'; B.pend = null;
  doAttack(a, t);
}
function payCost(a) {
  if (a.cost && a.cost.san) { S.san = Math.max(0, S.san - a.cost.san); }
  if (a.consumes) useItem(a.consumes);
  renderStatus(); updateHud();
}
function doAttack(a, ti) {
  document.getElementById('bMenu').style.display = 'none';
  const f = B.foes[ti];
  payCost(a);
  const scopes = [...(f.tags || []), f.id];
  const hitmod = rollFormula(a.hit, scopes);
  const r = roll2d6(hitmod, f.target);
  const auto = a.auto_when && evalWhen(a.auto_when, S);
  S.battleFirst = false;
  const hit = auto || r.success;
  const sign = hitmod >= 0 ? '+' : '';
  const msgs = [`H の${a.label}！ 2D6${sign}${hitmod} = ${r.sum}${sign}${hitmod} = ${r.total}（目標${f.target}）${auto ? ' ※必中' : ''}`];
  let dmg = 0, kill = false;
  if (!auto && r.fumble) msgs.push(a.fumble_text || 'ファンブル！');
  else if (hit) {
    dmg = Math.max(1, rollFormula(a.damage, scopes) + vsMod(a, f));
    if (r.crit) { dmg *= 2; msgs.push(a.crit_text || '会心！'); }
    msgs.push(`${f.name}に ${dmg} のダメージ！`);
    kill = (f.hp - dmg) <= 0;
    if (kill) msgs.push(`${f.name}は ${a.kill_text || '倒れた'}。`);
  } else msgs.push(a.miss_text || '手応えがない。');
  animateDice(r, () => {
    if (dmg) { f.hp -= dmg; if (kill) f.alive = false; updateFoes(); }
    battleMsg(msgs, () => { hideDice(); afterPlayer(); });
  });
}
function doHeal(a) {
  document.getElementById('bMenu').style.display = 'none';
  payCost(a);
  const parts = [];
  if (a.heal.hp) { const n = rollFormula(a.heal.hp); S.hp = Math.min(S.hpMax, S.hp + n); parts.push(`HP が ${n} 回復`); }
  if (a.heal.san) { const n = rollFormula(a.heal.san); S.san = Math.min(sanMax(), S.san + n); parts.push(`SAN が ${n} 戻る`); }
  renderStatus();
  battleMsg([`${a.label}。${parts.join('、')}。`], () => afterPlayer());
}
function afterPlayer() {
  renderStatus();
  if (!livingFoes().length) { battleMsg(['場は静まった。'], () => finishBattle('win')); return; }
  enemyTurn();
}
function enemyTurn() {
  const acts = [], et = (SCENARIO.combat || {}).enemy_target || 8;
  for (const f of livingFoes()) {
    const r = roll2d6(f.atk || 0, et);
    if (r.success) {
      const lo = f.dmg[0], hi = f.dmg[1];
      const dmg = lo + Math.floor(rnd() * (hi - lo + 1));
      S.hp -= dmg; acts.push(`${f.name}の攻撃！ H は ${dmg} のダメージ！`);
      if (f.san_on_crit && r.crit) { applySanLoss(f.san_on_crit); acts.push(`その動きは人のものではない。SAN が ${f.san_on_crit} 減った。`); }
      if (S.hp <= 0) { S.hp = 0; break; }
    } else acts.push(`${f.name}の攻撃！ H は かわした。`);
  }
  battleMsg(acts.length ? acts : ['相手はようすを見ている。'], () => {
    renderStatus();
    if (S.hp <= 0) { battleMsg(['H は倒れた……'], () => finishBattle('death')); return; }
    if (S.san <= 0) { battleMsg(['……もう、何も正しく見えない。'], () => finishBattle('insane')); return; }
    showMenu();
  });
}
// 決着後の遷移。{ending:...} / {node:...} / {return:true} のいずれか。
function finishBattle(how) {
  const enc = B && B.enc;
  hideBattleUI(); B = null;
  const C = SCENARIO.combat || {};
  // 遭遇に勝った場合はシナリオ全体の on_win ではなく、その場のタイル開放で終わる
  if (how === 'win' && enc) {
    clearEncounter(enc);
    // 遭遇ごとに決着を持てる（最奥の戦闘だけエンディングへ、など）
    const mp = MAPS[enc.map];
    const ed = (mp && (mp.def.encounters || {})[enc.key]) || {};
    if (ed.on_win) { applyResolution(ed.on_win); return; }
    S.scene = 'map'; return;
  }
  const r = how === 'win' ? C.on_win : (how === 'insane' ? (C.on_insane || C.on_death) : C.on_death);
  applyResolution(r);
}
// 決着の共通解決。{ending} / {node} / {revive} / 省略（マップへ戻る）。
function applyResolution(r) {
  if (!r) { S.scene = 'map'; return; }
  if (r.ending) { endGame(r.ending); return; }
  if (r.revive) { applyRevive(r.revive); return; }
  if (r.node) { S.scene = 'map'; enterNode(r.node); return; }
  S.scene = 'map';
}
// 敗北からの再挑戦。HPを一部戻して指定地点に復帰する。
function applyRevive(v) {
  if (v.hp) {
    S.hp = (v.hp.ratio !== undefined)
      ? Math.max(1, Math.floor(S.hpMax * v.hp.ratio))
      : Math.max(1, rollFormula(v.hp));
  }
  if (v.san) {
    S.san = (v.san.ratio !== undefined)
      ? Math.max(1, Math.floor(S.sanStart * v.san.ratio))
      : Math.min(sanMax(), S.san + rollFormula(v.san));
  }
  if (v.map) loadMap(v.map, v.x, v.y, v.dir);
  S.scene = 'map'; updateHud();
  if (v.text) dialogue(v.name || '', v.text);
}
function battleMsg(list, done) {
  B.msgQ = list.slice(); B.onMsgEnd = done; B.state = 'msg';
  document.getElementById('bMsg').style.display = 'block'; nextMsg();
}
function nextMsg() {
  if (!B) return;
  if (!B.msgQ.length) { const cb = B.onMsgEnd; B.onMsgEnd = null; document.getElementById('bMsg').style.display = 'none'; cb && cb(); return; }
  document.getElementById('bMsgT').textContent = B.msgQ.shift();
}


// ============================== エンディング ================================
function endGame(key) {
  hideAll(); hideDice();
  const e = SCENARIO.endings[key] || SCENARIO.endings.dawn;
  const note = S.indefinite ? '（不定の狂気）' : '';
  const stat = `　手がかり ${S.clues.size}/${clueTotal()} ・ 神話技能 ${S.mythos} ${note}　seed=${SEED}`;
  if (e.win) {
    S.scene = 'win';
    document.getElementById('winTtl').textContent = e.title;
    document.getElementById('winSub').textContent = e.text + stat;
    show('win');
  } else {
    S.scene = 'over';
    document.getElementById('overTtl').textContent = e.title;
    document.getElementById('overSub').textContent = e.text + stat;
    show('over');
  }
}

// ============================== 入力 ========================================
const keys = {};
function onKey(k, down) { if (down) { if (keys[k]) return; keys[k] = true; keyPress(k); } else keys[k] = false; }
function keyPress(k) {
  if (ROLL) return;
  const cp = document.getElementById('cluepanel');
  if (cp.style.display === 'block') { if (k === 'cancel' || k === 'ok') cp.style.display = 'none'; return; }
  if (S.scene === 'title') { if (k === 'ok') startGame(); return; }
  if (S.scene === 'win' || S.scene === 'over') { if (k === 'ok') { // タイトル表記はシナリオ由来
document.title = 'Perceptive World — ' + SCENARIO.meta.title;
document.getElementById('ttlA').textContent = '— ' + SCENARIO.meta.title + ' —';
document.getElementById('ttlB').textContent = SCENARIO.meta.subtitle || '';
document.getElementById('prepLbl').textContent = (R.time || {}).label || 'のこり';
setSeed(seedFromUrl()); startGame(); } return; }
  if (S.scene === 'dialogue') {
    if (dlgQ && dlgQ.choices && dlgQ.done) {
      if (k === 'up') { dlgQ.sel = (dlgQ.sel - 1 + dlgQ.choices.length) % dlgQ.choices.length; renderChoices(); return; }
      if (k === 'down') { dlgQ.sel = (dlgQ.sel + 1) % dlgQ.choices.length; renderChoices(); return; }
    }
    if (k === 'ok') advanceDialogue();
    return;
  }
  if (S.scene === 'battle') {
    if (!B) return;
    const list = actions(), n = list.length;
    if (B.state === 'menu') {
      if (k === 'up' || k === 'down') {
        const d = k === 'up' ? -1 : 1;
        for (let i = 0; i < n; i++) { B.sel = (B.sel + d + n) % n; if (actionUsable(list[B.sel])) break; }
        renderMenu();
      } else if (k === 'ok') chooseMenu();
    } else if (B.state === 'target') {
      const alive = B.foes.map((f, i) => i).filter(i => B.foes[i].alive);
      const p = alive.indexOf(B.tsel);
      if (k === 'left' || k === 'up') { B.tsel = alive[(p - 1 + alive.length) % alive.length]; showTargetLine(); }
      else if (k === 'right' || k === 'down') { B.tsel = alive[(p + 1) % alive.length]; showTargetLine(); }
      else if (k === 'ok') confirmTarget();
      else if (k === 'cancel') { document.getElementById('bMsg').style.display = 'none'; showMenu(); }
    } else if (B.state === 'msg' && k === 'ok') nextMsg();
    return;
  }
  if (S.scene === 'map') {
    if (k === 'cancel') { toggleClues(); return; }
    if (k === 'ok') { interact(); return; }
    if (['up', 'down', 'left', 'right'].includes(k)) tryMove(k);
  }
}
function hideAll() { ['dlg', 'choices', 'bStatus', 'bMenu', 'bMsg', 'dice', 'prep', 'foes', 'cluepanel'].forEach(id => document.getElementById(id).style.display = 'none'); }
function hideBattleUI() { ['bStatus', 'bMenu', 'bMsg', 'dice', 'foes'].forEach(id => document.getElementById(id).style.display = 'none'); }
function show(id) { document.getElementById(id).style.display = 'flex'; }
function hideFull(id) { document.getElementById(id).style.display = 'none'; }

// ============================== boot ========================================
function startGame() {
  hideFull('title'); hideFull('over'); hideFull('win');
  resetParty(); initMaps();
  const first = Object.keys(SCENARIO.maps)[0];
  loadMap(first); S.scene = 'map';
  document.getElementById('prep').style.display = 'block'; updateHud();
  dialogue(SCENARIO.meta.intro_name, SCENARIO.meta.intro);
}
const KMAP = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  w: 'up', s: 'down', a: 'left', d: 'right', z: 'ok', Z: 'ok', Enter: 'ok', ' ': 'ok', x: 'cancel', X: 'cancel', Escape: 'cancel'
};
addEventListener('keydown', e => { const k = KMAP[e.key]; if (k) { e.preventDefault(); onKey(k, true); } });
addEventListener('keyup', e => { const k = KMAP[e.key]; if (k) onKey(k, false); });
function bindTouch() {
  document.querySelectorAll('#pad .k,#btns .b').forEach(el => {
    const k = el.dataset.k;
    const dn = e => { e.preventDefault(); onKey(k, true); }, up = e => { e.preventDefault(); onKey(k, false); };
    el.addEventListener('touchstart', dn, { passive: false }); el.addEventListener('touchend', up, { passive: false });
    el.addEventListener('mousedown', dn); el.addEventListener('mouseup', up); el.addEventListener('mouseleave', up);
  });
  if ('ontouchstart' in window) { document.getElementById('pad').style.display = 'block'; document.getElementById('btns').style.display = 'flex'; }
}
document.getElementById('screen').addEventListener('click', e => {
  if (e.target.closest('#pad') || e.target.closest('#btns') || e.target.closest('.opt') || e.target.closest('a') || e.target.closest('#cluepanel')) return;
  if (['title', 'win', 'over', 'dialogue', 'battle'].includes(S.scene)) { onKey('ok', true); onKey('ok', false); }
});
function loop() {
  S.tick++; tickRoll();
  if (S.scene === 'map' && !ROLL) {
    updateMove();
    if (!S.player.moving) for (const d of ['up', 'down', 'left', 'right']) if (keys[d]) { tryMove(d); break; }
    const tz = (R.time || {}).on_zero;
    if (S.time <= 0 && tz && !S.flags.has('__timeout')) { S.flags.add('__timeout'); applyResolution(tz); }
  }
  if (S.scene === 'dialogue') typeDialogue();
  draw();
  requestAnimationFrame(loop);
}
setSeed(seedFromUrl());
initMaps(); bindTouch(); show('title'); loop();
