// tools/test_vault.js — Phase B「隠された魔導書庫」(B3) の配線テスト（stacks-assoc.html）
// 指示書: design/IMPL_ORDER_PHASE_B.md §6
// 規約: 移動はテレポート固定（入口の開通確認だけは実移動＝ワープ機構を通す必要があるため例外）／
//       UIテキスト検査は条件ポーリング／ゲーム内RNGに触れる検証は確率的前提を固定してから測る／
//       状態を汚染する lethal（即バッドエンド）の検証は最後に置く。
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const target = process.argv[2] || path.join(__dirname, '..', 'stacks-assoc.html');
const ANCHOR = "initMaps(); bindTouch(); show('title'); loop();";
let html = fs.readFileSync(target, 'utf8');
html = html.replace(ANCHOR, ANCHOR +
  "\nwindow.__T={get S(){return S;},get ASSOC(){return ASSOC;},get MAPS(){return MAPS;},onKey,"
  + "zin:_zoomIn,zout:_zoomOut,reset:()=>_resetZoom(),zspot:()=>_zoomableSpot(),"
  + "unlocked:()=>_vaultUnlocked(),move:d=>tryMove(d),go:(k,x,y)=>loadMap(k,x,y,'down'),"
  + "setPos:(x,y)=>{const p=S.player;p.x=p.tx=x;p.y=p.ty=y;p.fx=x*16;p.fy=y*16;p.moving=false;centerCam();}};");
// localStorage を有効にするため通常オリジンを与える（about:blank だと SecurityError）
const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://localhost/' });
const w = dom.window;
let pageErrors = 0;
w.addEventListener('error', e => { pageErrors++; console.error('PAGE ERROR:', e.message); });
const log = []; let fails = 0;
const chk = (n, c, note) => { log.push((c ? 'PASS ' : 'FAIL ') + n + (note ? `  [${note}]` : '')); if (!c) { fails++; process.exitCode = 1; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 4000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(60); } return fn(); };
(async () => {
  await sleep(1200);
  const T = w.__T, S = T.S, A = T.ASSOC;
  const key = k => { T.onKey(k, true); T.onKey(k, false); };
  // ダイアログを押し切って map へ戻す（発見/メモの排出も兼ねる）
  const clr = async () => { for (let i = 0; i < 20; i++) {
    if (S.scene === 'dialogue') { key('ok'); await sleep(160); continue; }
    await sleep(160);
    if (S.scene === 'map' && !A.pendingWordDlg && !A.pendingMemos.length) break;
  } };
  key('ok'); await sleep(800);
  for (let i = 0; i < 6; i++) { if (S.scene !== 'map') { key('ok'); await sleep(220); } }
  chk('マップ開始', S.scene === 'map');
  // 夜明け(S.time枯渇)による偶発的な結末を排除する（調査ごとに spendTime が走るため）
  S.time = 99;

  // === 1. 解禁前: 'C' はただの壁 — 隣接してもズームできない =====================
  T.go('b2', 2, 2); await sleep(400); await clr();
  chk('前提: 解禁条件を満たしていない', !T.unlocked(), `mad=${A.meta.mad} seal=${A.meta.seal}`);
  T.setPos(1, 4); await sleep(300);
  chk('解禁前: 隣接しても \'C\' はズーム対象にならない', T.zspot() === null);
  await until(() => w.document.getElementById('actHint').style.display === 'none');
  chk('解禁前: しょうてん窓が点かない',
    w.document.getElementById('actHint').style.display === 'none');
  chk('解禁前: B2の該当タイルは壁のまま', T.MAPS.b2.m[4][0] === 'C' && !S.flags.has('vault'));

  // === 2. 解禁後: 'C' が注視でき、調査で開通し、B3へ入れる ======================
  A.meta.mad = 1; A.meta.seal = 1;                 // ①バッド経験≥1 かつ ②封印経験≥1
  await sleep(200);
  chk('解禁後: \'C\' がズーム対象になる', (T.zspot() || {}).id === 'C');
  await until(() => w.document.getElementById('actHint').style.display === 'block');
  chk('解禁後: しょうてん窓が点く',
    w.document.getElementById('actHint').style.display === 'block');
  T.zin(); await sleep(400);                        // 注視深度1＝自動調査で開通
  chk('注視で隠し入口が開通する（flag: vault）', S.flags.has('vault'));
  chk('開通後は通行可能な入口へ変わる', T.MAPS.b2.m[4][0] === 'T');
  chk('開通後はB3行きのワープが登録される', !!(T.MAPS.b2.warps['0,4'] && T.MAPS.b2.warps['0,4'].to === 'b3'));
  await clr();
  chk('開通直後は注視が解除されている（消えたタイルに寄り続けない）', A.depth === 0 && !A.focus);
  // 開通タイルへ実際に踏み込む（ワープ機構を通す唯一の箇所）
  T.setPos(1, 4); await sleep(150);
  T.move('left');
  await until(() => S.mapKey === 'b3');
  chk('開通した入口からB3へ移動できる', S.mapKey === 'b3', `mapKey=${S.mapKey}`);
  await clr();
  chk('B3にマップ名が与えられている', /魔導書/.test(String(w.eval('ASSOC_MAP_NAMES.b3'))));

  // === 6. 写字台 'J': 記憶保持の魔法（手帳）====================================
  T.reset(); T.setPos(5, 5); await sleep(250);
  chk('写字台が注視対象になる', (T.zspot() || {}).id === 'J');
  T.zin(); await sleep(350); await clr();
  chk('写字台の調査で clue \'retain\' が立つ', S.clues.has('retain'));

  // === 5. 「やめておく」は完全無害（重SAN本 G で測る）===========================
  T.reset(); T.setPos(2, 5); await sleep(250);
  chk('書架が注視対象になる', (T.zspot() || {}).id === 'G');
  const san5 = S.san, my5 = S.mythos, cl5 = S.clues.size;
  T.zin(); await sleep(300);
  await until(() => S.scene === 'dialogue');
  key('ok'); await sleep(200);                      // 本文を出し切って選択肢を出す
  await until(() => w.document.getElementById('choices').style.display === 'block');
  key('down'); await sleep(120); key('ok');         // 2つ目＝「やめておく」
  // 「開いてしまう」バグを確実に網にかけるため、SANチェックが完走し得るだけ待って押し切る。
  // （clr() はダイス演出中 scene==='map' のため素通りしてしまい、喪失反映前に測ってしまう）
  for (let i = 0; i < 20; i++) { if (S.scene === 'dialogue') key('ok'); await sleep(200); }
  chk('「やめておく」でSAN・神話・手掛かりが動かない',
    S.san === san5 && S.mythos === my5 && S.clues.size === cl5, `SAN${san5}→${S.san} 神話${my5}→${S.mythos}`);
  chk('「やめておく」なら書架は未読のまま（再挑戦できる）', !S.used.has('G'));

  // === 4. heavy書架 'E': 重SANチェック＋神話+2（RNGを固定して測る）==============
  // 確率的前提の固定: Math.random()=0.15 → d10=1 → d100=11。SAN90に対して必ず「成功」
  // となり、喪失は spec.loss[0]=2 に確定する（失敗側の 1d10 を引かない）。
  T.reset(); T.setPos(5, 3); await sleep(250);
  chk('heavy書架が注視対象になる', (T.zspot() || {}).id === 'E');
  S.san = 90;                                       // 安全域に固定（即バッドエンドを排除）
  const my4 = S.mythos;
  const randOrig = w.Math.random;
  w.Math.random = () => 0.15;
  T.zin(); await sleep(300);
  await until(() => S.scene === 'dialogue');
  key('ok'); await sleep(200);
  await until(() => w.document.getElementById('choices').style.display === 'block');
  key('ok');                                        // 1つ目＝「……開く」
  // ダイス演出 → 結果ダイアログ「続ける」まで押し切る（神話+2の反映を待つ）
  for (let i = 0; i < 40; i++) {
    if (S.mythos >= my4 + 2) break;
    if (S.scene === 'dialogue') key('ok');
    await sleep(220);
  }
  w.Math.random = randOrig;
  chk('heavy書架でSANが2減る（成功側に固定）', S.san === 88, `SAN 90→${S.san}`);
  chk('heavy書架で神話技能が+2される', S.mythos === my4 + 2, `神話 ${my4}→${S.mythos}`);
  chk('heavy書架は即バッドエンドにならない', S.scene !== 'over', `scene=${S.scene}`);
  await clr();

  // === 3. lethal書架 'D': 即バッドエンド（状態を汚染するため最後）===============
  T.reset(); T.setPos(2, 3); await sleep(250);
  chk('lethal書架が注視対象になる', (T.zspot() || {}).id === 'D');
  const mad0 = A.meta.mad;
  T.zin(); await sleep(300);
  await until(() => S.scene === 'dialogue');
  key('ok'); await sleep(200);
  await until(() => w.document.getElementById('choices').style.display === 'block');
  key('ok');                                        // 1つ目＝「……開く」
  await sleep(300);
  for (let i = 0; i < 20; i++) {                    // 演出文 →「……」→ endGame('mad')
    if (S.scene === 'over') break;
    if (S.scene === 'dialogue') key('ok');
    await sleep(220);
  }
  chk('lethal書架で即バッドエンドに到達する', S.scene === 'over', `scene=${S.scene}`);
  chk('バッドエンド到達で周回メタ(mad)が加算される', A.meta.mad === mad0 + 1, `mad ${mad0}→${A.meta.mad}`);

  // === 7. ページエラーなし =====================================================
  chk('全工程でページエラーなし', pageErrors === 0, `errors=${pageErrors}`);

  console.log(log.join('\n'));
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
  dom.window.close();
})();
