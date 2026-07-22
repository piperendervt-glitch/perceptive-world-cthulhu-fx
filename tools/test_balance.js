// test_balance.js — シナリオ2の勝率帯が保存されているかを見る
//
//   NODE_PATH=/tmp/pw-test/node_modules node tools/test_balance.js [foghorn-gen.html]
//
// フェーズC（手書き cthulhu.html）の実測:
//   弱点を無視して物理連打  … 6回中5回 敗北
//   弱点を見て使い分ける    … 8回中8回 勝利（残HP 4〜14）
// 生成版でも同じ帯に収まることを確認する。手書き版は Math.random() なので
// 1対1の比較はできないが、「バランスが保存されたこと」はこれで示せる。
const fs = require('fs');
const path = require('path');
let JSDOM;
try { ({ JSDOM } = require('jsdom')); }
catch (e) {
  console.error('jsdom が必要です:\n' +
    '  mkdir -p /tmp/pw-test && cd /tmp/pw-test && npm i jsdom\n' +
    '  NODE_PATH=/tmp/pw-test/node_modules node tools/test_balance.js');
  process.exit(2);
}

const target = process.argv[2] || path.join(__dirname, '..', 'foghorn-gen.html');
const html = fs.readFileSync(target, 'utf8');
const code = html.split('<script>')[1].split('</script>')[0];
const shell = html.replace(/<script>[\s\S]*<\/script>/, '');

function boot(seed) {
  const dom = new JSDOM(shell, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: `https://x/?seed=${seed}`,
  });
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
;window.__a={S,SCENARIO,MAPS,tileAt,blocked,investigate,onKey,tickRoll,updateMove,typeDialogue,
 loadMap,startGame,actions,actionUsable,livingFoes,
 get B(){return B}, get ROLL(){return ROLL}, get dlg(){return dlgQ}};`;
  w.document.body.appendChild(el);
  return w.__a;
}

// --- 1回のプレイ ------------------------------------------------------------
// strategy: 'naive'（常に先頭コマンド＝こうげき） / 'smart'（弱点と消耗を見る）
function play(seed, strategy, prep) {
  const a = boot(seed), S = a.S;
  const tick = () => {
    S.tick++; a.tickRoll();
    if (S.scene === 'map' && !a.ROLL) a.updateMove();
    if (S.scene === 'dialogue') a.typeDialogue();
  };
  const settle = (n) => { for (let i = 0; i < n; i++) tick(); };
  const key = (k) => { a.onKey(k, true); a.onKey(k, false); };
  const clearDlg = (max = 30) => {
    for (let i = 0; i < max; i++) {
      settle(90);
      if (S.scene !== 'dialogue') return;
      if (a.dlg && a.dlg.choices) return;
      key('ok');
    }
  };

  a.startGame(); clearDlg();
  for (const sid of prep) { a.investigate(sid); clearDlg(); }

  // 岬へ: headland ノード → 崖上の小径（選択肢0）
  a.investigate('X'); settle(200);
  if (a.dlg && a.dlg.choices) { a.dlg.sel = 0; key('ok'); }
  clearDlg();
  if (S.mapKey !== 'cave') return { result: 'stuck', hp: S.hp, san: S.san };

  // 洞窟を最奥まで進む
  const NB = [[0, -1, 'up'], [0, 1, 'down'], [-1, 0, 'left'], [1, 0, 'right']];
  function bfs(gx, gy) {
    const seen = new Set([S.player.x + ',' + S.player.y]), prev = new Map();
    const q = [[S.player.x, S.player.y]];
    while (q.length) {
      const [x, y] = q.shift();
      if (x === gx && y === gy) break;
      for (const [dx, dy, dir] of NB) {
        const nx = x + dx, ny = y + dy, k = nx + ',' + ny;
        if (seen.has(k)) continue;
        const t = a.tileAt(nx, ny);
        if (!'fMB'.includes(t)) continue;
        seen.add(k); prev.set(k, [x + ',' + y, dir]); q.push([nx, ny]);
      }
    }
    let cur = gx + ',' + gy, out = [];
    while (prev.has(cur)) { const [pp, dd] = prev.get(cur); out.unshift(dd); cur = pp; }
    return out;
  }

  for (let step = 0; step < 500; step++) {
    settle(60);
    if (S.scene === 'win' || S.scene === 'over') break;

    if (S.scene === 'battle') {
      const B = a.B;
      if (!B) continue;
      if (B.state === 'msg') { key('ok'); continue; }
      if (B.state === 'target') { key('ok'); continue; }
      if (B.state === 'menu') {
        const list = a.actions();
        let sel = 0;
        if (strategy === 'smart') {
          const f = a.livingFoes()[0];
          const unclean = f && (f.tags || []).includes('unclean');
          const med = list.findIndex(x => x.consumes);
          const rit = list.findIndex(x => x.key === 'ritual');
          if (S.hp <= 7 && med >= 0 && a.actionUsable(list[med])) sel = med;
          else if (unclean && rit >= 0 && a.actionUsable(list[rit])) sel = rit;
          else sel = 0;
        }
        B.sel = sel; key('ok');
        continue;
      }
      continue;
    }

    if (S.scene === 'dialogue') {
      if (a.dlg && a.dlg.choices && a.dlg.done) { a.dlg.sel = 0; key('ok'); }
      else key('ok');
      continue;
    }

    if (S.scene === 'map') {
      if (S.mapKey !== 'cave') return { result: 'lost_map', hp: S.hp, san: S.san };
      const pathTo = bfs(9, 12);
      if (!pathTo.length) return { result: 'nopath', hp: S.hp, san: S.san };
      key(pathTo[0]); settle(20);
      continue;
    }
  }
  return {
    result: S.scene === 'win' ? 'win' : (S.scene === 'over' ? 'over' : S.scene),
    hp: S.hp, san: S.san,
  };
}

// --- 実行 -------------------------------------------------------------------
const PREP_SMART = ['C', 'L', 'G'];   // 教会（鎮静剤）+ 分館（儀式強化）+ 灯台（命中）
const PREP_NAIVE = ['F', 'G', 'R'];   // 物理寄り
const N = 8;

function run(strategy, prep) {
  const out = [];
  for (let i = 0; i < N; i++) out.push(play(1000 + i * 7, strategy, prep));
  return out;
}
const smart = run('smart', PREP_SMART);
const naive = run('naive', PREP_NAIVE);

const wins = (r) => r.filter(x => x.result === 'win').length;
const hps = (r) => r.filter(x => x.result === 'win').map(x => x.hp);

const log = []; let fails = 0;
function chk(n, c) { log.push((c ? 'PASS ' : 'FAIL ') + n); if (!c) { fails++; process.exitCode = 1; } }

const sw = wins(smart), nw = wins(naive);
log.push(`弱点を見るボット : ${sw}/${N} 勝利   残HP ${hps(smart).join(',') || '—'}`);
log.push(`物理連打ボット   : ${nw}/${N} 勝利`);
log.push(`  smart 内訳: ${smart.map(x => x.result).join(', ')}`);
log.push(`  naive 内訳: ${naive.map(x => x.result).join(', ')}`);

chk(`弱点を見るボットはほぼ勝つ（${sw}/${N} ≥ 6）`, sw >= 6);
chk(`物理連打ボットは勝ちにくい（${nw}/${N} ≤ 3）`, nw <= 3);
chk('弱点を見るほうが明確に強い', sw > nw);
chk('勝利時も余裕は残らない（残HP ≤ 18）', hps(smart).every(h => h <= 18));
chk('進行不能（stuck / nopath）が出ない',
  [...smart, ...naive].every(x => x.result !== 'stuck' && x.result !== 'nopath'));

// 決定論: 同じ seed と同じ戦略なら同じ結末になる
const r1 = play(4242, 'smart', PREP_SMART);
const r2 = play(4242, 'smart', PREP_SMART);
const r3 = play(4243, 'smart', PREP_SMART);
chk('同じ seed なら同じ結末', JSON.stringify(r1) === JSON.stringify(r2));
log.push(`  seed 4242 → ${r1.result} / HP ${r1.hp} / SAN ${r1.san}`);
log.push(`  seed 4243 → ${r3.result} / HP ${r3.hp} / SAN ${r3.san}`);

console.log(log.join('\n'));
console.log(fails ? `\n${fails} FAILED` : '\nBALANCE OK');
