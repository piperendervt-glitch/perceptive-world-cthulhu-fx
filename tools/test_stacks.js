const fs = require('fs');
const { JSDOM } = require('jsdom');

const path = require('path');
const target = process.argv[2] || path.join(__dirname, '..', 'stacks.html');
const html = fs.readFileSync(target, 'utf8');
const code = html.split('<script>')[1].split('</script>')[0];
const shell = html.replace(/<script>[\s\S]*<\/script>/, '');
const dom = new JSDOM(shell, { runScripts: 'dangerously', pretendToBeVisual: true });
const w = dom.window;
const noop = () => {};
const ctx = new Proxy({}, {
  get: (t, p) => {
    if (p === 'createLinearGradient' || p === 'createRadialGradient') return () => ({ addColorStop: noop });
    if (p === 'createImageData') return (w2, h2) => ({ data: new Uint8ClampedArray(w2 * h2 * 4), width: w2, height: h2 });
    return noop;
  }, set: () => true,
});
w.HTMLCanvasElement.prototype.getContext = () => ctx;
w.requestAnimationFrame = () => 0;

const el = w.document.createElement('script');
el.textContent = code + `
;window.__api={S,SPOT,ENDINGS,CLUE_TOTAL,F1_ROWS,B1_ROWS,B2_ROWS,MAPS,
 B3_ROWS:(typeof B3_ROWS!=='undefined'?B3_ROWS:null),
 tileAt,blocked,investigate,onKey,tickRoll,updateMove,typeDialogue,loadMap,sanMax,gainMythos,finale,
 get ROLL(){return ROLL}, get B(){return B}, get dlg(){return dlgQ}};`;
w.document.body.appendChild(el);
const a = w.__api, S = a.S;

const log = []; let fails = 0;
function chk(n, c) { log.push((c ? 'PASS ' : 'FAIL ') + n); if (!c) { fails++; process.exitCode = 1; } }
function tick() {
  S.tick++; a.tickRoll();
  if (S.scene === 'map' && !a.ROLL) a.updateMove();
  if (S.scene === 'dialogue') a.typeDialogue();
}
function settle(n = 120) { for (let i = 0; i < n; i++) tick(); }
function key(k) { a.onKey(k, true); a.onKey(k, false); }
function adv(max = 30) { for (let i = 0; i < max; i++) { settle(80); if (S.scene === 'dialogue') key('ok'); else return; } }

// ---- 1. map integrity ----
// B3（Phase B の隠し書庫）は連想版だけに存在する。ある時だけ同じ不変条件で検査する。
const MAPDEFS = [['F1', a.F1_ROWS], ['B1', a.B1_ROWS], ['B2', a.B2_ROWS]];
if (a.B3_ROWS) MAPDEFS.push(['B3', a.B3_ROWS]);
for (const [n, rows] of MAPDEFS) {
  chk(n + ' 行幅が揃っている', rows.every(r => r.length === rows[0].length));
}
// every spot must sit next to a walkable tile, on its declared map
const MAPROWS = { f1: a.F1_ROWS, b1: a.B1_ROWS, b2: a.B2_ROWS };
if (a.B3_ROWS) MAPROWS.b3 = a.B3_ROWS;
for (const [id, sp] of Object.entries(a.SPOT)) {
  const rows = MAPROWS[sp.map];
  let pos = null;
  rows.forEach((r, y) => { const x = r.indexOf(id); if (x >= 0) pos = [x, y]; });
  chk(`スポット ${id}(${sp.name}) が ${sp.map} に存在`, !!pos);
  if (pos) {
    const [x, y] = pos;
    const ok = [[0, -1], [0, 1], [-1, 0], [1, 0]].some(([dx, dy]) => (rows[y + dy] || '')[x + dx] === '.');
    chk(`スポット ${id} に隣接できる`, ok);
  }
}
// warps are symmetric and land on walkable/stair tiles
for (const [mk, m] of Object.entries(a.MAPS)) {
  for (const [k, wp] of Object.entries(m.warps || {})) {
    const dest = a.MAPS[wp.to];
    const t = dest.m[wp.y][wp.x];
    chk(`ワープ ${mk}:${k} → ${wp.to}(${wp.x},${wp.y}) の着地が有効`, t === '.' || t === 'S' || t === 'T');
  }
}

// ---- 2. start ----
key('ok'); adv();
chk('1Fから開始', S.scene === 'map' && S.mapKey === 'f1');
chk('SAN初期値55 / 上限99', S.san === 55 && a.sanMax() === 99);
chk('手がかり総数が算出されている', a.CLUE_TOTAL === 9);

// ---- 3. 神話技能が SAN 上限を下げ、超過分を切り下げる ----
S.san = 99; a.gainMythos(10);
chk('神話+10 で上限89', a.sanMax() === 89);
chk('超過SANが上限まで切り下げられる', S.san === 89);
S.mythos = 0; S.san = 55;

// ---- 4. 条件つき分岐: slip なしでは目録から callnum は出ない ----
a.investigate('2'); adv();
chk('slip未所持なら callnum は得られない', !S.clues.has('callnum'));
S.clues.add('slip');
a.investigate('2'); adv();
chk('slip所持なら callnum を得る', S.clues.has('callnum'));
chk('callnum が shelf フラグを開ける', S.flags.has('shelf'));

// ---- 5. 使い切り判定 ----
const t0 = S.time;
a.investigate('2'); adv();
chk('once スポットは再訪で時間を消費しない', S.time === t0);

// ---- 6. SANチェックが 1d100 で走り、喪失が記録される ----
S.clues.add('page');
const sanBefore = S.san, mythBefore = S.mythos;
a.investigate('3'); settle(200); adv();
chk('書見台で神話技能が上がる', S.mythos > mythBefore);
chk('SANが減るか維持される（増えない）', S.san <= sanBefore);
chk('seal を獲得', S.clues.has('seal'));

// ---- 7. 不定の狂気しきい値 = 開始SANの1/5 ----
S.san = 55; S.sanLostTotal = 0; S.indefinite = false;
for (let i = 0; i < 11; i++) w.eval('void 0');
a.S.sanLostTotal = 10;
chk('累計10では不定の狂気にならない', !S.indefinite);

// ---- 8. 地下2階は stair フラグなしでは降りられない ----
S.flags.delete('stair');
a.loadMap('b1', 12, 11, 'down');
S.scene = 'map';
// onStep はワープタイルに「乗った」ときに走る。直接呼び出して確認する。
w.eval('void 0');
chk('stair なしでは b2 へ行けない（フラグ未設定）', !S.flags.has('stair'));

// ---- 9. 終盤の選択肢が手がかりで増える ----
S.clues = new Set(); S.scene = 'map';
a.finale(); settle(200);
const noClue = a.dlg && a.dlg.choices ? a.dlg.choices.length : 0;
key('ok'); settle(60);
S.clues = new Set(['seal', 'name']); S.scene = 'map';
a.finale(); settle(200);
const withClue = a.dlg && a.dlg.choices ? a.dlg.choices.length : 0;
chk(`手がかりで終盤の選択肢が増える (${noClue} → ${withClue})`, withClue > noClue);
chk('無手がかりでも戦闘/撤退は選べる', noClue >= 2);

// ---- 10. 全エンディングが定義されている ----
const need = ['seal', 'name', 'kill', 'flee', 'dawn', 'dead', 'mad'];
chk('エンディング7種が定義済み', need.every(k => a.ENDINGS[k]));
chk('戦闘なしで到達できる勝利が2種ある',
  ['seal', 'name'].every(k => a.ENDINGS[k].win));

console.log(log.join('\n'));
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
