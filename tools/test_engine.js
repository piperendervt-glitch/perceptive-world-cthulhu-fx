// test_engine.js — フェーズA 生成物の検証
//
//   node tools/test_engine.js [stacks-gen.html]
//
// 確認するのは3系統:
//   1. フェーズC（手書き stacks.html）と同じ構造検査に通ること
//   2. 構造化条件 evalWhen が仕様どおりに評価されること
//   3. 同じ seed なら同じ結果になること（決定論的リプレイ）
const fs = require('fs');
const path = require('path');
let JSDOM;
try {
  ({ JSDOM } = require('jsdom'));
} catch (e) {
  console.error('jsdom が必要です。リポジトリを汚さずに実行するには:\n' +
    '  mkdir -p /tmp/pw-test && cd /tmp/pw-test && npm i jsdom\n' +
    '  NODE_PATH=/tmp/pw-test/node_modules node tools/test_engine.js');
  process.exit(2);
}

const target = process.argv[2] || path.join(__dirname, '..', 'stacks-gen.html');
const html = fs.readFileSync(target, 'utf8');

function boot(seed) {
  const code = html.split('<script>')[1].split('</script>')[0];
  const shell = html.replace(/<script>[\s\S]*<\/script>/, '');
  const url = seed === undefined ? 'https://x/' : `https://x/?seed=${seed}`;
  const dom = new JSDOM(shell, { runScripts: 'dangerously', pretendToBeVisual: true, url });
  const w = dom.window, noop = () => {};
  const ctx = new Proxy({}, {
    get: (t, p) => (p === 'createLinearGradient' || p === 'createRadialGradient')
      ? () => ({ addColorStop: noop }) : noop,
    set: () => true,
  });
  w.HTMLCanvasElement.prototype.getContext = () => ctx;
  w.requestAnimationFrame = () => 0;
  const el = w.document.createElement('script');
  el.textContent = code + `
;window.__a={S,SCENARIO,MAPS,evalWhen,tileAt,blocked,investigate,onKey,tickRoll,updateMove,
 typeDialogue,loadMap,sanMax,gainMythos,clueTotal,toggleClues,startGame,
 enterNode,runCheck,resolveText,outcome,nodeIds,
 varGet,varSum,addVars,addItems,itemCount,useItem,applyEffects,gainNote,
 varsSnapshot,itemsSnapshot,
 startBattle,actions,actionUsable,rollFormula,vsMod,livingFoes,chooseMenu,mkFoe,
 get Bt(){return B},
 encounterAt,clearEncounter,triggerEncounter,onStep,initMaps,
 get MAPS_(){return MAPS},
 sanCheck,sanMode,sanLossAmount,applySanLoss,applyResolution,applyRevive,
 get SANR_(){return SANR},
 cluePanelOpen,cluePanelCount,cluePanelText,
 get SEED(){return SEED}, get ROLL(){return ROLL}, get B(){return B}, get dlg(){return dlgQ}};`;
  w.document.body.appendChild(el);
  return w.__a;
}

const log = []; let fails = 0;
function chk(n, c) { log.push((c ? 'PASS ' : 'FAIL ') + n); if (!c) { fails++; process.exitCode = 1; } }

const a = boot(12345), S = a.S, SC = a.SCENARIO;
function tick() {
  S.tick++; a.tickRoll();
  if (S.scene === 'map' && !a.ROLL) a.updateMove();
  if (S.scene === 'dialogue') a.typeDialogue();
}
function settle(n = 120) { for (let i = 0; i < n; i++) tick(); }
function key(k) { a.onKey(k, true); a.onKey(k, false); }
function adv(max = 30) { for (let i = 0; i < max; i++) { settle(80); if (S.scene === 'dialogue') key('ok'); else return; } }

// ---- 1. 構造検査（フェーズCと同一の観点） ----
for (const [name, m] of Object.entries(SC.maps)) {
  chk(`map ${name} 行幅が揃っている`, m.rows.every(r => r.length === m.rows[0].length));
}
const walk = new Set([...SC.tiles.walkable, ...(SC.tiles.passable_extra || [])]);
for (const [id, sp] of Object.entries(SC.spots)) {
  const rows = SC.maps[sp.map].rows;
  let pos = null;
  rows.forEach((r, y) => { const x = r.indexOf(id); if (x >= 0) pos = [x, y]; });
  chk(`spot ${id}(${sp.name}) が ${sp.map} に存在`, !!pos);
  if (pos) {
    const [x, y] = pos;
    chk(`spot ${id} に隣接できる`, [[0, -1], [0, 1], [-1, 0], [1, 0]]
      .some(([dx, dy]) => walk.has((rows[y + dy] || '')[x + dx])));
  }
}
for (const [mk, m] of Object.entries(SC.maps)) {
  for (const [k, wp] of Object.entries(m.warps || {})) {
    const rows = SC.maps[wp.to].rows;
    chk(`warp ${mk}:${k} → ${wp.to} の着地が有効`, walk.has(rows[wp.y][wp.x]));
  }
}

// ---- 2. 構造化条件 evalWhen ----
const ctx = { clues: new Set(['slip', 'page']), flags: new Set(['stair']), mythos: 5, time: 3 };
const W = a.evalWhen;
chk('when: 未指定は真', W(undefined, ctx) === true && W(null, ctx) === true);
chk('when: has', W({ has: 'slip' }, ctx) === true && W({ has: 'name' }, ctx) === false);
chk('when: flag', W({ flag: 'stair' }, ctx) === true && W({ flag: 'x' }, ctx) === false);
chk('when: mythos_gte', W({ mythos_gte: 5 }, ctx) === true && W({ mythos_gte: 6 }, ctx) === false);
chk('when: clues_gte', W({ clues_gte: 2 }, ctx) === true && W({ clues_gte: 3 }, ctx) === false);
chk('when: time_lte', W({ time_lte: 3 }, ctx) === true && W({ time_lte: 2 }, ctx) === false);
chk('when: not', W({ not: { has: 'name' } }, ctx) === true);
chk('when: all', W({ all: [{ has: 'slip' }, { flag: 'stair' }] }, ctx) === true
  && W({ all: [{ has: 'slip' }, { has: 'name' }] }, ctx) === false);
chk('when: any', W({ any: [{ has: 'name' }, { has: 'page' }] }, ctx) === true
  && W({ any: [{ has: 'name' }, { has: 'seal' }] }, ctx) === false);
chk('when: 入れ子', W({ all: [{ any: [{ has: 'slip' }] }, { not: { mythos_gte: 9 } }] }, ctx) === true);

// ---- 3. データ駆動の実挙動 ----
key('ok'); adv();
chk('最初のマップから開始', S.scene === 'map' && S.mapKey === Object.keys(SC.maps)[0]);
chk('SAN初期値がYAMLどおり', S.san === SC.rules.san.start);
chk('SAN上限 = cap_base − 神話技能', a.sanMax() === SC.rules.san.cap_base);
chk('時間予算がYAMLどおり', S.timeMax === SC.rules.time.budget);
chk('手がかり総数を実データから算出', a.clueTotal() === Object.keys(SC.clues).length);

S.san = 99; a.gainMythos(10);
chk('神話+10 で上限が10下がる', a.sanMax() === SC.rules.san.cap_base - 10);
chk('超過SANが上限まで切り下げられる', S.san === SC.rules.san.cap_base - 10);
S.mythos = 0; S.san = SC.rules.san.start;

a.investigate('2'); adv();
chk('条件未達なら callnum は得られない', !S.clues.has('callnum'));
S.clues.add('slip'); a.investigate('2'); adv();
chk('条件成立で callnum を得る', S.clues.has('callnum'));
chk('unlocks が flags に入る', S.flags.has('shelf'));
const t0 = S.time; a.investigate('2'); adv();
chk('once スポットの再訪は時間を消費しない', S.time === t0);

// 手がかり一覧 UI: 実際に開閉と中身を確認する
S.clues.add('page');
a.toggleClues();
chk('手がかり一覧: 開くと表示される', a.cluePanelOpen());
chk('手がかり一覧: 所持数が反映される', a.cluePanelCount() === S.clues.size);
chk('手がかり一覧: 説明文が入る', a.cluePanelText().includes('請求番号'));
a.toggleClues();
chk('手がかり一覧: 再呼び出しで閉じる', !a.cluePanelOpen());
S.clues.delete('page');

S.clues = new Set(); S.scene = 'map'; a.enterNode('finale'); settle(200);
const n0 = a.dlg && a.dlg.choices ? a.dlg.choices.length : 0;
key('ok'); settle(60);
S.clues = new Set(['seal', 'name']); S.scene = 'map'; a.enterNode('finale'); settle(200);
const n1 = a.dlg && a.dlg.choices ? a.dlg.choices.length : 0;
chk(`手がかりで終盤の選択肢が増える (${n0} → ${n1})`, n1 > n0);
chk('無手がかりでも詰まない', n0 >= 2);

// ---- 3b. 段1: 汎用ノードと判定 ----
chk('finale が汎用ノードになっている', a.nodeIds().includes('finale'));
chk('spot B が node 経由になっている', SC.spots['B'].node === 'finale' && !SC.spots['B'].finale);
chk('旧トップレベル finale が消えている', SC.finale === undefined);

// text: [{when,text}] の解決
S.clues = new Set(['a', 'b', 'c', 'd', 'e']);
const tKnown = a.resolveText(SC.nodes.finale.text);
S.clues = new Set();
const tUnknown = a.resolveText(SC.nodes.finale.text);
chk('node text が when で切り替わる', tKnown !== tUnknown && tKnown.includes('見当'));
chk('node text の既定は最後の要素', tUnknown.includes('分からない'));
chk('resolveText は文字列もそのまま返す', a.resolveText('素の文字列') === '素の文字列');

// 判定ノードを注入して分岐を確認する
SC.nodes.t_ok = { name: 'OK', text: '成功先に着いた。' };
SC.nodes.t_ng = { name: 'NG', text: '失敗先に着いた。' };
SC.nodes.t_start = {
  name: 'START', text: '分かれ道。',
  choices: [
    { label: '判定する', check: { stat: 'wil', target: 8, label: 'テスト判定',
        on_success: { text: '通った。', gives: 'seal', next: 't_ok' },
        on_failure: { text: '滑った。', next: 't_ng' } } },
    { label: '自動成功する', check: { stat: 'wil', target: 8, label: 'テスト判定',
        auto_when: { flag: 'recon' },
        on_success: { text: '偵察のおかげで。', next: 't_ok' },
        on_failure: { text: '', next: 't_ng' } } },
    { label: '戻る', back: true },
  ],
};
function runNode(pick) {
  S.scene = 'map'; S.clues = new Set(); S.flags = new Set();
  if (pick === 1) S.flags.add('recon');
  a.enterNode('t_start'); settle(200);
  if (!a.dlg || !a.dlg.choices) return { err: 'no choices' };
  a.dlg.sel = pick; key('ok');
  for (let i = 0; i < 12; i++) { settle(120); if (S.scene === 'dialogue' && a.dlg && a.dlg.name !== 'OK' && a.dlg.name !== 'NG') key('ok'); else break; }
  return { name: a.dlg ? a.dlg.name : null, clues: [...S.clues] };
}
const landings = new Set();
let branchOk = true, gaveOnSuccess = true;
for (let i = 0; i < 12; i++) {
  const r = runNode(0);
  if (r.name !== 'OK' && r.name !== 'NG') { branchOk = false; break; }
  landings.add(r.name);
  if (r.name === 'OK' && !r.clues.includes('seal')) gaveOnSuccess = false;
  if (r.name === 'NG' && r.clues.includes('seal')) gaveOnSuccess = false;
}
chk('check ノードは必ず on_success / on_failure のどちらかへ着く', branchOk);
chk('12回の試行で両方の分岐が出る', landings.size === 2);
chk('outcome の gives は成功側だけに適用される', gaveOnSuccess);
chk('auto_when が成立すると判定せず成功する', runNode(1).name === 'OK');
S.flags = new Set();
S.scene = 'map'; a.enterNode('t_start'); settle(200);
a.dlg.sel = 2; key('ok'); settle(60);
chk('back: true でマップに戻る', S.scene === 'map');
delete SC.nodes.t_ok; delete SC.nodes.t_ng; delete SC.nodes.t_start;
S.clues = new Set();

// ---- 3c. 段2: 修正値（vars）と持ち物（items） ----
SC.vars = { hit: { name: '命中' }, dmg: { name: 'ダメージ' }, stealth: { name: '隠密' } };
SC.scopes = ['priest', 'physical'];
SC.items = { sedative: { name: '鎮静剤', desc: '戦闘中に使用' } };

S.vars = {}; S.items = {};
a.addVars({ hit: 1, 'hit@priest': 2, 'dmg@physical': 2 });
chk('varGet: スコープ無しは base のみ', a.varGet('hit', []) === 1);
chk('varGet: スコープ有効時は合算', a.varGet('hit', ['priest']) === 3);
chk('varGet: 無関係なスコープは加算されない', a.varGet('hit', ['physical']) === 1);
chk('varGet: 未設定キーは0', a.varGet('nothing', ['priest']) === 0);
chk('varSum: 複数キーの合計', a.varSum(['hit', 'dmg'], ['physical']) === 3);
a.addVars({ hit: 1 });
chk('addVars は加算される（上書きでない）', a.varGet('hit', []) === 2);

a.addItems({ sedative: 2 });
chk('addItems で個数が入る', a.itemCount('sedative') === 2);
chk('useItem で1減る', a.useItem('sedative') === true && a.itemCount('sedative') === 1);
a.useItem('sedative');
chk('在庫0で useItem は false', a.useItem('sedative') === false && a.itemCount('sedative') === 0);

// 条件はキー完全一致（スコープ合成をしない）
const vctx = { clues: new Set(), flags: new Set(), vars: { hit: 1, 'hit@priest': 2 }, items: { sedative: 1 } };
chk('when: var_gte', W({ var_gte: { hit: 1 } }, vctx) === true && W({ var_gte: { hit: 2 } }, vctx) === false);
chk('when: var_gte はスコープ付きキーを合成しない', W({ var_gte: { hit: 3 } }, vctx) === false);
chk('when: var_gte はスコープ付きキーを完全一致で見る', W({ var_gte: { 'hit@priest': 2 } }, vctx) === true);
chk('when: item_gte', W({ item_gte: { sedative: 1 } }, vctx) === true && W({ item_gte: { sedative: 2 } }, vctx) === false);
chk('when: 未所持の持ち物は0扱い', W({ item_gte: { nothing: 1 } }, vctx) === false);

// applyEffects が spot / outcome の両方で同じ意味を持つ
S.vars = {}; S.items = {}; S.clues = new Set(); S.flags = new Set(); S.mythos = 0;
a.applyEffects({ gives: 'seal', unlocks: 'stair', mythos: 1, vars: { hit: 1 }, items: { sedative: 2 } });
chk('applyEffects: 手がかり', S.clues.has('seal'));
chk('applyEffects: フラグ', S.flags.has('stair'));
chk('applyEffects: 神話技能', S.mythos === 1);
chk('applyEffects: 修正値', a.varGet('hit', []) === 1);
chk('applyEffects: 持ち物', a.itemCount('sedative') === 2);
const note = a.gainNote({ gives: 'seal', items: { sedative: 2 }, vars: { 'hit@priest': 2 } });
chk('gainNote: 持ち物を名前と個数で示す', note.includes('鎮静剤 ×2'));
chk('gainNote: スコープ付き修正値を示す', note.includes('命中（対priest） +2'));
chk('gainNote: 手がかりは説明つきで示す', note.includes('封じの一句'));
chk('gainNote: 何も無ければ空文字', a.gainNote({}) === '');

// check の修正値が判定に効く
SC.nodes.v_ok = { name: 'VOK', text: '' };
SC.nodes.v_ng = { name: 'VNG', text: '' };
SC.nodes.v_start = {
  name: 'VSTART', text: '',
  choices: [{ label: '隠密判定', check: { stat: 'wil', target: 12, label: 'v', mod_from: ['stealth'], scopes: ['priest'],
    on_success: { next: 'v_ok' }, on_failure: { next: 'v_ng' } } }],
};
function vRun() {
  S.scene = 'map'; a.enterNode('v_start'); settle(200);
  a.dlg.sel = 0; key('ok');
  for (let i = 0; i < 12; i++) { settle(120); if (S.scene === 'dialogue' && a.dlg && !['VOK', 'VNG'].includes(a.dlg.name)) key('ok'); else break; }
  return a.dlg ? a.dlg.name : null;
}
S.vars = {}; let winsLow = 0;
for (let i = 0; i < 14; i++) if (vRun() === 'VOK') winsLow++;
S.vars = {}; a.addVars({ stealth: 4, 'stealth@priest': 4 });
let winsHigh = 0;
for (let i = 0; i < 14; i++) if (vRun() === 'VOK') winsHigh++;
chk(`check.mod_from が成功率を上げる (${winsLow}/14 → ${winsHigh}/14)`, winsHigh > winsLow);
delete SC.nodes.v_ok; delete SC.nodes.v_ng; delete SC.nodes.v_start;
S.vars = {}; S.items = {}; S.clues = new Set(); S.flags = new Set(); S.mythos = 0;

// シナリオ3は vars / items を使っていない（段2で挙動が変わっていないことの確認）
chk('シナリオ3は修正値も持ち物も持たない', a.varsSnapshot && Object.keys(a.varsSnapshot()).length === 0);

// ---- 3d. 段3: 戦闘の一般化 ----
chk('旧 combat.foe が消えている', SC.combat.foe === undefined);
chk('enemies 図鑑がある', !!SC.enemies && !!SC.enemies.shelf_thing);
chk('on_win が構造化されている', SC.combat.on_win && SC.combat.on_win.ending === 'kill');

// 構造化式
S.vars = {};
a.addVars({ dmg: 3, 'dmg@unclean': 2 });
chk('rollFormula: 数値はそのまま', a.rollFormula(5) === 5);
chk('rollFormula: flat のみ', a.rollFormula({ flat: 4 }) === 4);
chk('rollFormula: stat 修正が乗る', a.rollFormula({ stat: 'wil' }) === SC.character.attributes.wil - 8);
chk('rollFormula: mod_from がスコープ合成される',
  a.rollFormula({ mod_from: ['dmg'] }, ['unclean']) === 5
  && a.rollFormula({ mod_from: ['dmg'] }, []) === 3);
let lo = 99, hi = -99;
for (let i = 0; i < 200; i++) { const v = a.rollFormula({ dice: [2, 6], flat: 1 }); lo = Math.min(lo, v); hi = Math.max(hi, v); }
chk(`rollFormula: 2d6+1 が 3〜13 に収まる (${lo}〜${hi})`, lo >= 3 && hi <= 13);
S.vars = {};

// タグ別補正
const foeU = { tags: ['unclean'] }, foeH = { tags: ['human'] };
chk('vsMod: タグ一致で加算', a.vsMod({ vs: { unclean: -1 } }, foeU) === -1);
chk('vsMod: 不一致は0', a.vsMod({ vs: { unclean: -1 } }, foeH) === 0);
chk('vsMod: 複数タグを合算', a.vsMod({ vs: { unclean: -1, human: -3 } }, { tags: ['unclean', 'human'] }) === -4);

// 使用条件
SC.items = SC.items || {}; SC.items.sedative = { name: '鎮静剤', desc: '' };
const aRit = { label: 'ぎしき', cost: { san: 3 }, hit: {}, damage: { flat: 1 } };
const aMed = { label: '薬', consumes: 'sedative', heal: { hp: 3 } };
S.san = 2; chk('cost: SAN不足なら使えない', a.actionUsable(aRit) === false);
S.san = 3; chk('cost: SANが足りれば使える', a.actionUsable(aRit) === true);
S.items = {}; chk('consumes: 在庫0なら使えない', a.actionUsable(aMed) === false);
a.addItems({ sedative: 1 }); chk('consumes: 在庫があれば使える', a.actionUsable(aMed) === true);
S.san = SC.rules.san.start; S.items = {};

// 複数の敵とターゲット選択
SC.enemies.mob_a = { name: '敵A', hp: 4, atk: 0, dmg: [1, 1], target: 6, tags: ['human'], art: 'cultist' };
SC.enemies.mob_b = { name: '敵B', hp: 4, atk: 0, dmg: [1, 1], target: 6, tags: ['unclean'], art: 'deep' };
S.scene = 'map'; S.hp = S.hpMax;
a.startBattle(['mob_a', 'mob_b']);
chk('複数の敵で戦闘が始まる', S.scene === 'battle' && a.Bt.foes.length === 2);
chk('敵は図鑑から生成される', a.Bt.foes[0].name === '敵A' && a.Bt.foes[0].hpMax === 4);
chk('tags が引き継がれる', a.Bt.foes[1].tags.includes('unclean'));
a.Bt.sel = 0; a.chooseMenu();
chk('敵が複数ならターゲット選択に入る', a.Bt.state === 'target');
const t0sel = a.Bt.tsel; key('right');
chk('←→ でターゲットが変わる', a.Bt.tsel !== t0sel);
key('cancel');
chk('cancel でコマンドに戻る', a.Bt.state === 'menu');
chk('livingFoes は生存のみ返す（2体）', a.livingFoes().length === 2);
a.Bt.foes[1].alive = false;
chk('livingFoes は撃破済みを除く（1体）',
  a.livingFoes().length === 1 && a.livingFoes()[0].name === '敵A');
a.Bt.sel = 0; a.chooseMenu();
chk('残り1体ならターゲット選択を飛ばす', a.Bt.state !== 'target');
for (let i = 0; i < 60; i++) { settle(80); if (S.scene !== 'battle') break; if (a.Bt && a.Bt.state === 'msg') key('ok'); }
delete SC.enemies.mob_a; delete SC.enemies.mob_b;

// 決着の遷移: 勝利で on_win.ending へ、敗北で on_death.ending へ
function battleTo(outcomeKind) {
  S.scene = 'map'; S.hp = S.hpMax; S.san = SC.rules.san.start;
  a.startBattle(['shelf_thing']);
  if (outcomeKind === 'win') a.Bt.foes[0].hp = 1; else S.hp = 1;
  for (let i = 0; i < 120; i++) {
    settle(80);
    if (S.scene === 'win' || S.scene === 'over') break;
    if (!a.Bt) break;
    if (a.Bt.state === 'msg') key('ok');
    else if (a.Bt.state === 'menu') { a.Bt.sel = 0; key('ok'); }
    else if (a.Bt.state === 'target') key('ok');
  }
  return { scene: S.scene };
}
let winReached = false, deathReached = false;
for (let i = 0; i < 6 && !winReached; i++) winReached = battleTo('win').scene === 'win';
for (let i = 0; i < 6 && !deathReached; i++) deathReached = battleTo('lose').scene === 'over';
chk('勝利で combat.on_win のエンディングへ遷移する', winReached);
chk('敗北で combat.on_death のエンディングへ遷移する', deathReached);
S.hp = S.hpMax; S.san = SC.rules.san.start; S.scene = 'map';

// ---- 3e. 段4: マップ遭遇と回避 ----
SC.enemies.guard = { name: '見張り', hp: 3, atk: 0, dmg: [1, 1], target: 6, tags: ['human'], art: 'cultist' };
// b1 の (2,2) は書架 'b'（通行不可）。隣の (1,2) は床。
SC.maps.b1.encounters = {
  '2,2': {
    name: '気配', intro: '何かがこちらを探っている。', foes: ['guard'],
    fight_label: 'たたかう',
    avoid: {
      label: '身を潜める',
      check: { stat: 'agi', target: 8, mod_from: ['stealth'] },
      on_success: { text: 'すり抜けた。' },
      on_failure: { text: '気づかれた。' },
    },
  },
};
SC.vars = SC.vars || {}; SC.vars.stealth = { name: '隠密' };
SC.character.attributes.agi = 9;
a.initMaps();

function goEnc() {
  // clearEncounter は MAPS のタイルを書き換えるので、毎回マップごと作り直す
  a.initMaps();
  S.cleared = new Set(); S.vars = {}; S.hp = S.hpMax; S.san = SC.rules.san.start;
  a.loadMap('b1', 1, 2, 'right'); S.scene = 'map';
  a.onStep(); settle(200);
}
goEnc();
chk('隣接すると遭遇が発火する', S.scene === 'dialogue' && a.dlg && a.dlg.name === '気配');
chk('戦う／回避の2択が出る', a.dlg.choices && a.dlg.choices.length === 2);
chk('遭遇タイルは通行不可', a.blocked(2, 2) === true);

// 「たたかう」→ 撃破 → タイルが開放される
a.dlg.sel = 0; key('ok'); settle(120);
chk('たたかうで戦闘に入る', S.scene === 'battle' && a.Bt.foes[0].name === '見張り');
chk('戦闘が遭遇を覚えている', a.Bt.enc && a.Bt.enc.key === '2,2');
for (let i = 0; i < 80; i++) {
  settle(80);
  if (S.scene !== 'battle') break;
  if (!a.Bt) break;
  if (a.Bt.state === 'msg') key('ok');
  else if (a.Bt.state === 'menu') { a.Bt.sel = 0; key('ok'); }
}
chk('遭遇に勝つとエンディングではなくマップへ戻る', S.scene === 'map');
chk('撃破後にタイルが開放される', a.blocked(2, 2) === false);
chk('撃破済みは再発火しない', a.encounterAt(2, 2) === null);
// 新規ゲームで盤面と撃破記録の両方が戻ること（clearEncounter は MAPS を書き換えるため）
a.initMaps(); S.cleared = new Set(); a.loadMap('b1', 1, 2, 'right');
chk('やり直すと遭遇タイルが復活する', a.blocked(2, 2) === true && a.encounterAt(2, 2) !== null);

// 回避判定: 隠密が高いほど成功しやすい
function avoidRun(stealth) {
  goEnc();
  if (stealth) a.addVars({ stealth });
  a.dlg.sel = 1; key('ok');
  for (let i = 0; i < 20; i++) {
    settle(120);
    if (S.scene === 'battle') return 'battle';
    if (S.scene === 'map') return 'avoided';
    if (S.scene === 'dialogue' && a.dlg) key('ok');
  }
  return S.scene;
}
let avoidLow = 0, avoidHigh = 0;
let clearedOnAvoid = true, blockedOnFail = true;
for (let i = 0; i < 14; i++) {
  if (avoidRun(0) === 'avoided') { avoidLow++; if (a.blocked(2, 2)) clearedOnAvoid = false; }
  else if (!a.blocked(2, 2)) blockedOnFail = false;   // 失敗＝戦闘中はまだ塞がっている
}
for (let i = 0; i < 14; i++) if (avoidRun(6) === 'avoided') avoidHigh++;
chk(`回避判定に mod_from が効く (${avoidLow}/14 → ${avoidHigh}/14)`, avoidHigh > avoidLow);
chk('回避成功でタイルが開放される', avoidLow > 0 && clearedOnAvoid);
chk('回避失敗の時点ではタイルは塞がったまま', blockedOnFail);

// gate: 条件を満たさなければ遭遇しない
SC.maps.b1.encounters['2,2'].gate = { when: { has: 'nonexistent_clue' }, text: '近づけない。' };
a.initMaps(); goEnc();
chk('gate 不成立なら戦闘にも回避判定にも入らない',
  S.scene === 'dialogue' && (!a.dlg.choices || a.dlg.choices.length === 0));
chk('gate 不成立ならタイルは開放されない', a.blocked(2, 2) === true);
delete SC.maps.b1.encounters['2,2'].gate;

delete SC.maps.b1.encounters; delete SC.enemies.guard;
a.initMaps(); S.cleared = new Set(); S.vars = {}; S.scene = 'map';
S.hp = S.hpMax; S.san = SC.rules.san.start;

// ---- 3f. 段5: SANモードと敗北復帰 ----
chk('シナリオ3は coc モード', a.sanMode() === 'coc');
chk('coc の上限は神話技能で下がる', a.sanMax() === SC.rules.san.cap_base - S.mythos);

// coc: loss[1] はダイスの面数（1dN）
S.san = 55; S.mythos = 0;
let lo2 = 99, hi2 = -99;
for (let i = 0; i < 300; i++) { const v = a.sanLossAmount({ loss: [1, 6] }, false); lo2 = Math.min(lo2, v); hi2 = Math.max(hi2, v); }
chk(`coc: 失敗時の喪失が 1d6 の範囲 (${lo2}〜${hi2})`, lo2 === 1 && hi2 === 6);
chk('coc: 成功時は loss[0]', a.sanLossAmount({ loss: [1, 6] }, true) === 1);
chk('loss_kind: flat を明示すると固定値', a.sanLossAmount({ loss: [0, 3], loss_kind: 'flat' }, false) === 3);

// bar モードに切り替えて挙動が変わることを確認する
const savedSan = JSON.parse(JSON.stringify(SC.rules.san));
Object.keys(SC.rules.san).forEach(k => delete SC.rules.san[k]);
Object.assign(SC.rules.san, {
  mode: 'bar', start: 20, max: 20, check: { stat: 'wil' },
  on_zero: { ending: 'mad' },
});
S.san = 20; S.sanStart = 20; S.mythos = 5;
chk('bar の上限は固定（神話技能の影響を受けない）', a.sanMax() === 20);
chk('bar: 失敗時の喪失は既定で固定値', a.sanLossAmount({ loss: [0, 3] }, false) === 3);
chk('bar: 成功時は loss[0]', a.sanLossAmount({ loss: [0, 3] }, true) === 0);
chk('loss_kind: dice を明示すればダイスになる',
  [1, 2, 3].includes(a.sanLossAmount({ loss: [0, 3], loss_kind: 'dice' }, false)));

// bar モードのチェックが 2D6 で走る（d100 ではない）
function barCheck(target) {
  S.scene = 'map'; S.san = 20;
  a.sanCheck({ target, loss: [0, 3] }, 'テスト', '本文', null);
  for (let i = 0; i < 20; i++) { settle(120); if (S.scene === 'dialogue' && a.dlg && a.dlg.done) break; }
  const txt = a.dlg ? a.dlg.text : '';
  for (let i = 0; i < 10; i++) { settle(120); if (S.scene !== 'dialogue') break; key('ok'); }
  return txt;
}
const barTxt = barCheck(8);
chk('bar: 判定表記が 2D6 になる', barTxt.includes('2D6') && !barTxt.includes('1d100'));
let barLost = 0;
for (let i = 0; i < 10; i++) { const t = barCheck(20); if (t.includes('3 減った')) barLost++; }
chk('bar: 目標が高ければ固定値3を失う', barLost >= 8);

// 一時的狂気・不定の狂気は宣言がなければ働かない
S.san = 20; S.sanLostTotal = 0; S.indefinite = false; S.pendingTemp = false;
a.applySanLoss(9);
chk('temp_threshold 未宣言なら一時的狂気は起きない', S.pendingTemp === false);
chk('indefinite_ratio 未宣言なら不定の狂気にならない', S.indefinite === false);

// 元に戻す
Object.keys(SC.rules.san).forEach(k => delete SC.rules.san[k]);
Object.assign(SC.rules.san, savedSan);
S.san = SC.rules.san.start; S.sanStart = SC.rules.san.start; S.mythos = 0;
S.sanLostTotal = 0; S.indefinite = false; S.pendingTemp = false;
chk('coc に戻ると上限が神話技能に追従する', a.sanMode() === 'coc' && a.sanMax() === 99);

// 敗北からの復帰
S.hp = 0; S.scene = 'battle';
a.applyResolution({ revive: { hp: { ratio: 0.5 }, map: 'f1', x: 8, y: 11, dir: 'up', name: '教会', text: '目を覚ました。' } });
settle(120);
chk('revive: HPが割合で戻る', S.hp === Math.floor(S.hpMax * 0.5));
chk('revive: 指定マップの座標へ移動する', S.mapKey === 'f1' && S.player.x === 8 && S.player.y === 11);
chk('revive: マップに復帰しテキストが出る', S.scene === 'dialogue' && a.dlg.name === '教会');
key('ok'); settle(60);
chk('revive 後はマップ操作に戻る', S.scene === 'map');
S.hp = S.hpMax; S.scene = 'map';

const need = ['seal', 'name', 'kill', 'flee', 'dawn', 'dead', 'mad'];
chk('エンディングが全て定義済み', need.every(k => SC.endings[k]));
chk('戦闘なしで到達できる勝利が2種', ['seal', 'name'].every(k => SC.endings[k].win));

// ---- 4. 決定論的リプレイ ----
function run(seed) {
  const api = boot(seed);
  const st = api.S;
  const T = () => {
    st.tick++; api.tickRoll();
    if (st.scene === 'map' && !api.ROLL) api.updateMove();
    if (st.scene === 'dialogue') api.typeDialogue();
  };
  const set = (n) => { for (let i = 0; i < n; i++) T(); };
  const k = (x) => { api.onKey(x, true); api.onKey(x, false); };
  api.onKey('ok', true); api.onKey('ok', false);
  for (let i = 0; i < 30; i++) { set(80); if (st.scene === 'dialogue') k('ok'); else break; }
  // 決まった順に、SANチェックを含むスポットを踏む
  for (const id of ['5', '7', '6', '2', '8', '9', 'A', '3']) {
    api.investigate(id);
    for (let i = 0; i < 40; i++) { set(80); if (st.scene === 'dialogue') k('ok'); else break; }
  }
  return {
    seed: api.SEED, san: st.san, mythos: st.mythos, time: st.time,
    lost: st.sanLostTotal, indef: st.indefinite,
    clues: [...st.clues].sort().join(','),
  };
}
const r1 = run(777), r2 = run(777), r3 = run(778);
chk('seed が URL から読まれる', r1.seed === 777);
chk('同じ seed なら同じ結果', JSON.stringify(r1) === JSON.stringify(r2));
chk('異なる seed では結果が変わりうる',
  r3.san !== r1.san || r3.lost !== r1.lost || r3.mythos !== r1.mythos);
log.push(`   seed 777 → SAN ${r1.san} / 神話 ${r1.mythos} / 累計喪失 ${r1.lost} / 手がかり ${r1.clues}`);
log.push(`   seed 778 → SAN ${r3.san} / 神話 ${r3.mythos} / 累計喪失 ${r3.lost}`);

console.log(log.join('\n'));
console.log(fails ? `\n${fails} FAILED` : `\nALL PASS (${log.filter(l => l.startsWith('PASS')).length} checks)`);
