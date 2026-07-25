// tools/test_tree_v2.js — 本格ツリー「名無しの都市の写し」の配線テスト（stacks-assoc.html）
// 機構の網羅は test_assoc.js（フィクスチャ）が担い、ここでは v2 固有の契約だけを見る
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const target = process.argv[2] || path.join(__dirname, '..', 'stacks-assoc.html');
const ANCHOR = "initMaps(); bindTouch(); show('title'); loop();";
let html = fs.readFileSync(target, 'utf8');
html = html.replace(ANCHOR, ANCHOR +
  "\nwindow.__T={get S(){return S;},get ASSOC(){return ASSOC;},get TREE(){return ASSOC_TREE;},get KIND(){return ASSOC_KIND;},onKey,"
  + "zin:_zoomIn,zout:_zoomOut,checkSets:_checkSets,reach:_treeReachability,go:(k,x,y)=>loadMap(k,x,y,'down'),"
  + "setPos:(x,y)=>{const p=S.player;p.x=p.tx=x;p.y=p.ty=y;p.fx=x*16;p.fy=y*16;p.moving=false;centerCam();}};");
// localStorage を有効にするため通常オリジンを与える（about:blank だと SecurityError）
const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://localhost/' });
const w = dom.window;
let pageErrors = 0;
w.addEventListener('error', e => { pageErrors++; console.error('PAGE ERROR:', e.message); });
const log = []; let fails = 0;
const chk = (n, c, note) => { log.push((c ? 'PASS ' : 'FAIL ') + n + (note ? `  [${note}]` : '')); if (!c) { fails++; process.exitCode = 1; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(60); } return fn(); };
(async () => {
  await sleep(1200);
  const T = w.__T, S = T.S, A = T.ASSOC;
  const key = k => { T.onKey(k, true); T.onKey(k, false); };
  const clr = async () => { for (let i = 0; i < 16; i++) {
    if (S.scene === 'dialogue') { key('ok'); await sleep(170); continue; }
    await sleep(180);                                    // 発見ダイアログの排出待ち
    if (S.scene === 'map' && !A.pendingWordDlg) break;
  } };
  key('ok'); await sleep(800);
  for (let i = 0; i < 6; i++) { if (S.scene !== 'map') { key('ok'); await sleep(220); } }
  chk('マップ開始', S.scene === 'map');
  // v2ツリーが注入されている
  chk('v2ツリーが有効（断片・水が祭壇③）', T.TREE.spots['A'] && T.TREE.spots['A'].words[3] === '断片・水');
  chk('系統マップが構築される', T.KIND['увは 読めない'] === 'd' && T.KIND['封じの一句'] === 's' && T.KIND['断片・声'] === 'h');
  chk('ランタイム到達可能性も合格', T.reach(T.TREE).unreachable.length === 0);
  // 危険語: 発見でSANチェックが走り、SANが減り得る＋神話値+1（ダイアログを進めて確認）
  const findSpot = id => { const m = S.map.m; for (let y = 0; y < m.length; y++) { const x = m[y].indexOf(id); if (x >= 0) return [x, y]; } return null; };
  T.go('b2', 2, 2); await sleep(400);
  const [ax, ay] = findSpot('A');
  T.setPos(ax, ay + 1); await sleep(250);
  A.lod['A'] = 1;                              // 深度2（彼らの祀り方=危険）を解禁
  T.zin(); await sleep(300); await clr();      // 統一: 初回注視で祭壇の調査イベントが走る
  chk('統一: 注視が調査を実行する（S.usedに記録）', S.used.has('A'));
  const san0 = S.san, myth0 = S.mythos;        // 基準は調査イベント後・危険語の前に取る
  T.zin(); await sleep(600);
  chk('危険語を発見する', A.found.includes('彼らの祀り方'));
  // 発見ダイアログ「……読む」→ダイス演出→結果ダイアログ「続ける」まで押し切る
  let sanMoved = false;
  for (let i = 0; i < 30; i++) {
    if (S.mythos > myth0) { sanMoved = true; break; }
    if (S.scene === 'dialogue') key('ok');
    await sleep(280);
  }
  chk('危険語で神話値が上がる（SANチェック接続）', sanMoved, `SAN ${san0}→${S.san} 神話 ${myth0}→${S.mythos}`);
  T.zout(); T.zout(); await sleep(300);
  // === 進行条件ゲート: 施錠書棚の語は callnum を得るまで取得できない ===
  T.go('b1', 2, 2); await sleep(400);
  const [hx, hy] = findSpot('8');
  T.setPos(hx, hy + 1); await sleep(250);
  A.lod['8'] = 1;                              // 深度2（写本の題）を水面上に
  const f0 = A.found.length;
  T.zin(); await sleep(300); await clr();      // 初回調査（施錠されている…）
  T.zin(); await sleep(500); await clr();      // 深度2: ゲートされているはず
  chk('進行条件未達では語を取得できない', !A.found.includes('写本の題'), A.found.slice(f0).join(','));
  chk('ゲート文が一度提示される', A.gateShown && A.gateShown.has('写本の題'));
  T.zout(); T.zout(); await sleep(300); await clr();
  // 手掛かり callnum を得ると、同じ深度で取得できるようになる
  S.clues.add('callnum');
  T.zin(); await sleep(300); await clr(); T.zin(); await sleep(500); await clr();
  chk('条件を満たすと同じ深度で取得できる', A.found.includes('写本の題'));
  T.zout(); T.zout(); await sleep(300); await clr();
  T.go('b2', 2, 2); await sleep(400);
  // 封印セット完成 → sealReady と通知
  for (const w2 of ['欠けた一句', '封じの一句', '白紙の最終頁']) if (!A.found.includes(w2)) A.found.push(w2);
  T.checkSets(); await sleep(100);
  chk('封印語完集で sealReady', A.sealReady === true);
  // エンディングはダイアログ中には開幕しない（渋滞防止）
  A.endingAt = S.tick + 1; A.endingType = 'seal';
  S.scene = 'dialogue'; await sleep(500);
  chk('ダイアログ中はエンディングが開幕しない', !A.ending);
  S.scene = 'map'; await sleep(500);
  chk('マップへ戻ると開幕する', !!A.ending && A.ending.type === 'seal');
  chk('結末種別ラベルを持つ', /ノーマルエンド/.test((w.eval('ASSOC_ENDINGS').seal.tier || '')));
  w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'z' }));
  // ↑まだ ready でないため解除されないはず
  await sleep(150);
  chk('本文表示前はZで閉じない', !!A.ending);
  const r0 = await until(() => A.ending && A.ending.ready, 40000);
  chk('本文が流れ切る', r0);
  w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'z' }));
  await sleep(200);
  chk('Zで解除', A.ending === null);
  A.endingSeen = null;
  // 石扉を注視 → 封印エンディング開幕 → Zで解除
  const [gx, gy] = findSpot('9');
  T.setPos(gx, gy + 1); await sleep(250);
  // 統一ショートカット: Zキーでも注視が始まる
  w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'z' }));
  await sleep(400);
  chk('Zキーで注視が始まる（統一ショートカット）', A.focus === '9' && A.depth === 1);
  await clr();                                  // 石扉の調査ダイアログを消化 → エンディング解禁
  const opened = await until(() => !!A.ending, 6000);
  chk('石扉注視でノーマルエンド開幕', opened && A.ending.type === 'seal');
  const ready = await until(() => A.ending && A.ending.ready, 40000);
  chk('エンディング本文が流れ切る', ready);
  w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'z' }));
  await sleep(200);
  chk('Zで夜明けへ（解除・記録）', A.ending === null && A.endingSeen === 'seal');
  // 三片完集＋正気維持（前提を明示的に設定）→ トゥルー予約
  for (const w2 of ['断片・水', '断片・石', '断片・声']) if (!A.found.includes(w2)) A.found.push(w2);
  // else枝（器が保たない側）を先に見る: 一度 endingAt が立つと _checkSets は素通りするため、
  // 予約前のこの位置でしか観測できない。
  S.indefinite = true; A.note = ''; T.checkSets(); await sleep(100);
  chk('正気が保たないとトゥルーは予約されない', A.endingAt === 0 && A.endingType !== 'true',
    `at=${A.endingAt} type=${A.endingType}`);
  chk('代わりに器が保たない旨が語られる', /もう保たない/.test(A.note || ''), A.note);
  S.indefinite = false; S.san = Math.max(S.san, 1);   // 前提「正気維持」を明示（RNG非依存化）
  A.endingSeen = null; T.checkSets(); await sleep(100);
  chk('三片完集でトゥルーが予約される', A.endingType === 'true' && A.endingAt > 0);
  // 開幕遅延150tickは遅いrAF下で6〜10秒相当になるため長めに待つ
  const trueOpen = await until(() => A.ending && A.ending.type === 'true', 20000);
  chk('トゥルーエンド開幕', trueOpen);
  // === ループ骨格（v4）: メタ状態・忘却幕間・ヒント解禁・MP ===
  chk('周回メタ状態が初期化される', A.meta && typeof A.meta.loop === 'number');
  chk('MPが初期値から欠けている（12中8）', S.mp === 8 && S.mpMax === 12);
  chk('HUDにMPが表示される', /MP 8\/12/.test(w.document.getElementById('prepN').textContent),
    w.document.getElementById('prepN').textContent);
  const hu = w.eval('_hintsUnlocked');
  chk('ヒント閾値 1/3/5/7/9 の段階解禁', hu(0) === 0 && hu(1) === 1 && hu(2) === 1 && hu(3) === 2
    && hu(5) === 3 && hu(7) === 4 && hu(9) === 5 && hu(20) === 5);
  // 狂気の結末で周回が刻まれ、忘却の一文が添えられ、localStorageに永続する
  const mad0 = A.meta.mad, loop0 = A.meta.loop;
  w.eval("endGame('mad')"); await sleep(300);
  chk('狂気の結末で周回メタが進む', A.meta.mad === mad0 + 1 && A.meta.loop === loop0 + 1);
  chk('結末画面に忘却の幕間（魔法の発動）', /忘れることで、元に戻る魔法/.test(w.document.getElementById('overSub').textContent),
    w.document.getElementById('overSub').textContent.slice(-40));
  const persisted = JSON.parse(w.localStorage.getItem('pwcAssocLoop') || '{}');
  chk('周回メタがlocalStorageへ永続', persisted.mad === mad0 + 1);
  // 新しい周回でヒントメモが配達される（配達キュー→物語チャンネル）
  S.scene = 'map'; A._memoBoot = false; A.meta.hintsSeen = 0;
  w.eval('_deliverMemos.call(null)');
  chk('解禁済みヒントが配達キューに載る', A.pendingMemos.length >= 1, A.pendingMemos.length + '枚');
  const memoShown = await until(() => S.scene === 'dialogue', 3000);
  chk('メモが物語チャンネルで届く', memoShown);
  await clr();
  chk('全工程でページエラーなし', pageErrors === 0);
  console.log(log.join('\n'));
  console.log(fails ? `\n${fails} FAIL` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
})();
