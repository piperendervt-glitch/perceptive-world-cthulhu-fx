// test_structure.js — シナリオ非依存の構造テスト
//
//   NODE_PATH=/tmp/pw-test/node_modules node tools/test_structure.js <生成HTML> [...]
//
// build_scenario.py の検証と重複しない範囲を見る。検証器が確かめるのは
// 「参照が解決するか」「隣接するマスがあるか」であって、
// **実際に歩いて辿り着けるか** は見ていない。ここを埋めるのが本ファイル。
//
//   1. 到達可能性 … 開始位置から歩いて、全スポット・全ワープ・全遭遇に届くか
//   2. 連結性     … 最初のマップから、ワープと goto で全マップへ行けるか
//   3. 決定論     … 同じ seed なら乱数列が完全に一致するか
//   4. 起動       … タイトルから開始してマップに立てるか
const fs = require('fs');
const path = require('path');
let JSDOM;
try { ({ JSDOM } = require('jsdom')); }
catch (e) {
  console.error('jsdom が必要です:\n' +
    '  mkdir -p /tmp/pw-test && cd /tmp/pw-test && npm i jsdom\n' +
    '  NODE_PATH=/tmp/pw-test/node_modules node tools/test_structure.js <生成HTML>');
  process.exit(2);
}

function boot(html, seed) {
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
;window.__a={S,SCENARIO,MAPS,tileAt,blocked,onKey,tickRoll,updateMove,typeDialogue,
 startGame,d6,d100,rnd,applyGrade,gradeHex,hexToOklab,oklabToHex,paletteSnapshot,
 get SEED(){return SEED}, get dlg(){return dlgQ}};`;
  w.document.body.appendChild(el);
  return w.__a;
}

function testOne(file) {
  const html = fs.readFileSync(file, 'utf8');
  const a = boot(html, 999), S = a.S, SC = a.SCENARIO;
  const name = SC.meta.title;
  const log = []; let fails = 0;
  const chk = (n, c) => { log.push((c ? '  PASS ' : '  FAIL ') + n); if (!c) fails++; };

  // --- 1. 到達可能性 ---------------------------------------------------------
  const walk = new Set([...SC.tiles.walkable, ...(SC.tiles.passable_extra || [])]);
  const encTiles = new Set(
    Object.entries(SC.tiles.art || {}).filter(([, v]) => v === 'encounter').map(([k]) => k));

  function reachable(mk) {
    const m = SC.maps[mk], rows = m.rows;
    const seen = new Set(), q = [[m.start.x, m.start.y]];
    // 遭遇タイルは撃破・回避で開放されるので、通過できるものとして扱う
    const ok = (x, y) => {
      const r = rows[y]; if (!r) return false;
      const t = r[x]; return t !== undefined && (walk.has(t) || encTiles.has(t));
    };
    while (q.length) {
      const [x, y] = q.pop(), k = x + ',' + y;
      if (seen.has(k) || !ok(x, y)) continue;
      seen.add(k);
      q.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    return seen;
  }
  const reach = {};
  for (const mk of Object.keys(SC.maps)) reach[mk] = reachable(mk);

  const adjReached = (mk, x, y) => [[0, -1], [0, 1], [-1, 0], [1, 0]]
    .some(([dx, dy]) => reach[mk].has((x + dx) + ',' + (y + dy)));

  for (const [sid, sp] of Object.entries(SC.spots)) {
    const rows = SC.maps[sp.map].rows;
    let pos = null;
    rows.forEach((r, y) => { const x = r.indexOf(sid); if (x >= 0) pos = [x, y]; });
    if (!pos) { chk(`spot ${sid} が配置されている`, false); continue; }
    chk(`spot ${sid}（${sp.name}）まで歩いて行ける`, adjReached(sp.map, pos[0], pos[1]));
  }
  for (const [mk, m] of Object.entries(SC.maps)) {
    for (const key of Object.keys(m.warps || {})) {
      chk(`warp ${mk}:${key} まで歩いて行ける`, reach[mk].has(key));
    }
    for (const key of Object.keys(m.encounters || {})) {
      const [x, y] = key.split(',').map(Number);
      chk(`遭遇 ${mk}:${key} まで歩いて行ける`, adjReached(mk, x, y));
    }
  }

  // --- 2. マップ間の連結性 ---------------------------------------------------
  const first = Object.keys(SC.maps)[0];
  const linked = new Set([first]);
  const gotoTargets = [];
  for (const n of Object.values(SC.nodes || {})) {
    for (const c of n.choices || []) {
      if (c.goto) gotoTargets.push(c.goto.map);
      const ck = c.check || {};
      for (const br of [ck.on_success, ck.on_failure]) if (br && br.goto) gotoTargets.push(br.goto.map);
    }
  }
  let grew = true;
  while (grew) {
    grew = false;
    for (const mk of [...linked]) {
      for (const w of Object.values(SC.maps[mk].warps || {})) {
        if (!linked.has(w.to)) { linked.add(w.to); grew = true; }
      }
    }
    for (const t of gotoTargets) if (!linked.has(t)) { linked.add(t); grew = true; }
  }
  const orphan = Object.keys(SC.maps).filter(mk => !linked.has(mk));
  chk(`全マップが最初のマップから繋がっている${orphan.length ? '（孤立: ' + orphan.join(',') + '）' : ''}`,
    orphan.length === 0);

  // --- 3. 決定論 -------------------------------------------------------------
  const draws = (seed) => {
    const api = boot(html, seed), out = [];
    for (let i = 0; i < 60; i++) out.push(api.d6(), api.d100().v, Math.round(api.rnd() * 1e6));
    return { seed: api.SEED, out: out.join(',') };
  };
  const a1 = draws(31337), a2 = draws(31337), a3 = draws(31338);
  chk('seed が URL から読まれる', a1.seed === 31337);
  chk('同じ seed なら乱数列が完全に一致する', a1.out === a2.out);
  chk('異なる seed なら乱数列が変わる', a1.out !== a3.out);

  // --- 4. G1: パレットとグレーディング ---------------------------------------
  const snap = a.paletteSnapshot();
  chk(`パレットが 16〜32 色（${snap.base.length}色）`,
    snap.base.length >= 16 && snap.base.length <= 32);
  chk('パレットに重複がない', new Set(snap.base).size === snap.base.length);
  chk('全て #rrggbb 形式', snap.base.every(h => /^#[0-9a-f]{6}$/.test(h)));

  // 描画コードに直書きの色が残っていないこと（HUD の HTML 色は対象外）
  const inline = html.split('<script>')[1].split('</script>')[0];
  const stray = [...inline.matchAll(/fillStyle\s*=\s*'(#[0-9a-f]{6})'/gi)].map(m => m[1]);
  chk(`canvas 描画に直書きの色が残っていない${stray.length ? '（' + stray.join(',') + '）' : ''}`,
    stray.length === 0);

  // グレーディングは純粋関数（同じ指定なら同じ結果・ゲーム乱数を消費しない）
  const gr = { sat: 0.7, temp: -0.02, lift: 0.05, gamma: 1.1 };
  a.applyGrade(gr);
  const g1 = a.paletteSnapshot().cur.join(',');
  a.applyGrade(null); a.applyGrade(gr);
  chk('同じ指定なら同じパレットになる', a.paletteSnapshot().cur.join(',') === g1);

  const before = [];
  for (let i = 0; i < 20; i++) before.push(a.d6());
  const api2 = boot(html, 999);
  for (let i = 0; i < 200; i++) { api2.applyGrade({ sat: Math.random() }); }
  const after = [];
  for (let i = 0; i < 20; i++) after.push(api2.d6());
  // 別インスタンスの同 seed 同士で、グレーディングを何度掛けても乱数列は同じ
  const fresh = boot(html, 999); const base = [];
  for (let i = 0; i < 20; i++) base.push(fresh.d6());
  chk('グレーディングはゲーム乱数を消費しない', after.join(',') === base.join(','));

  a.applyGrade(null);
  chk('グレード無しならパレットは元のまま',
    a.paletteSnapshot().cur.join(',') === snap.base.join(','));

  // ?grade=0 で完全に無効化できる
  const off = boot(html, 999);
  off.applyGrade({ sat: 0.1, temp: 0.2 });
  const offSnap = off.paletteSnapshot();
  chk('?grade=0 を付けない場合はグレードが効く', offSnap.on === true);
  const off2 = (function () {
    const dom = new JSDOM(html.replace(/<script>[\s\S]*<\/script>/, ''),
      { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://x/?seed=999&grade=0' });
    const w = dom.window, noop = () => {};
    const c2 = new Proxy({}, { get: (t, k) => (k === 'createLinearGradient' || k === 'createRadialGradient')
      ? () => ({ addColorStop: noop }) : noop, set: () => true });
    w.HTMLCanvasElement.prototype.getContext = () => c2;
    w.requestAnimationFrame = () => 0;
    const el2 = w.document.createElement('script');
    el2.textContent = inline + ';window.__a={applyGrade,paletteSnapshot};';
    w.document.body.appendChild(el2);
    return w.__a;
  })();
  off2.applyGrade({ sat: 0.1, temp: 0.2 });
  const o2 = off2.paletteSnapshot();
  chk('?grade=0 でグレーディングが無効になる',
    o2.on === false && o2.cur.join(',') === o2.base.join(','));

  // 色変換の往復
  const rt = a.oklabToHex(...a.hexToOklab('#4a3524'));
  chk(`Oklab 往復で色がほぼ戻る (#4a3524 → ${rt})`,
    Math.abs(parseInt(rt.slice(1, 3), 16) - 0x4a) <= 1
    && Math.abs(parseInt(rt.slice(3, 5), 16) - 0x35) <= 1
    && Math.abs(parseInt(rt.slice(5, 7), 16) - 0x24) <= 1);

  // --- 5. 起動 ---------------------------------------------------------------
  chk('タイトルから始まる', S.scene === 'title');
  a.onKey('ok', true); a.onKey('ok', false);
  for (let i = 0; i < 40; i++) {
    for (let j = 0; j < 90; j++) {
      S.tick++; a.tickRoll();
      if (S.scene === 'map') a.updateMove();
      if (S.scene === 'dialogue') a.typeDialogue();
    }
    if (S.scene === 'dialogue') { a.onKey('ok', true); a.onKey('ok', false); } else break;
  }
  chk('開始するとマップに立つ', S.scene === 'map');
  chk('開始位置が通行可能', !a.blocked(S.player.x, S.player.y));

  return { name, file: path.basename(file), log, fails };
}

const files = process.argv.slice(2);
if (!files.length) {
  console.error('使い方: node tools/test_structure.js <生成HTML> [...]');
  process.exit(2);
}
let total = 0, bad = 0;
for (const f of files) {
  const r = testOne(f);
  console.log(`\n■ ${r.name}  (${r.file})`);
  console.log(r.log.join('\n'));
  total += r.log.length; bad += r.fails;
}
console.log(bad ? `\n${bad} FAILED / ${total}` : `\nSTRUCTURE OK (${total} checks)`);
if (bad) process.exitCode = 1;
