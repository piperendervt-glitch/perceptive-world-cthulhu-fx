// tools/test_fx_foghorn.js — cthulhu-fx.html のFX smoke test（要 jsdom + canvas）
// 検証: 起動・モード循環・投影影の幾何（松の裏）・灯台光源の存在・低SANスイープ安定性
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const target = process.argv[2] || path.join(__dirname, '..', 'cthulhu-fx.html');
const ANCHOR = "initMaps(); bindTouch(); show('title'); loop();";
let html = fs.readFileSync(target, 'utf8');
html = html.replace(ANCHOR, ANCHOR + "\nwindow.__T={get S(){return S;},get FX(){return FX;},get FXA(){return FXA;},onKey,setPos:(x,y)=>{const p=S.player;p.x=p.tx=x;p.y=p.ty=y;p.fx=x*16;p.fy=y*16;p.moving=false;centerCam();}};");
const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true });
const w = dom.window;
let pageErrors = 0;
w.addEventListener('error', e => { pageErrors++; console.error('PAGE ERROR:', e.message); });
const log = []; let fails = 0;
const chk = (n, c, note) => { log.push((c ? 'PASS ' : 'FAIL ') + n + (note ? `  [${note}]` : '')); if (!c) { fails++; process.exitCode = 1; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const lum = (ctx, x, y) => { const d = ctx.getImageData(x - 3, y - 3, 6, 6).data;
  let s = 0; for (let j = 0; j < d.length; j += 4) s += d[j] * .3 + d[j+1] * .6 + d[j+2] * .1; return s / (d.length / 4); };
(async () => {
  await sleep(1200);
  const T = w.__T, S = T.S, FX = T.FX;
  const key = k => { T.onKey(k, true); T.onKey(k, false); };
  chk('FXオブジェクトが存在', FX && typeof FX.mode === 'number');
  key('ok'); await sleep(800);
  for (let i = 0; i < 8; i++) { if (S.scene !== 'map') { key('ok'); await sleep(220); } }
  chk('タイトル→町マップへ遷移', S.scene === 'map' && S.map.kind === 'town');
  // 灯台G・建物・敵の光源がアダプタから供給される
  const Ls = T.FXA.lights();
  chk('光源リストの先頭がプレイヤー光', Ls.length > 0 && Ls[0].r > 60);
  chk('アダプタが複数の環境光源を供給', Ls.length >= 3, `${Ls.length}灯`);
  // 松(7,10)の裏へ: 歩行はイベントタイル（R岩場/X道標等）を踏み得るため、
  // テストでは直接テレポートして幾何だけを検証する
  T.setPos(7, 11); await sleep(300);
  chk('松の南 (7,11) に到達', S.player.x === 7 && S.player.y === 11, `実際 (${S.player.x},${S.player.y})`);
  const ctx = w.document.getElementById('cv').getContext('2d');
  const scr = (tx, ty) => [tx * 16 - Math.round(S.cam.x) + 8, ty * 16 - Math.round(S.cam.y) + 8];
  const [bx, by] = scr(7, 9);
  const avgAt = async (px2, py2) => { const A = []; for (let i = 0; i < 6; i++) { await sleep(70); A.push(lum(ctx, px2, py2)); } return A.reduce((a, b) => a + b) / A.length; };
  FX.mode = 1; const s1 = await avgAt(bx, by);
  FX.mode = 2; const s2 = await avgAt(bx, by);
  chk('mode1→2 で松の裏が暗くなる（投影影）', s1 - s2 > 15, `${s1.toFixed(1)}→${s2.toFixed(1)}`);
  // 低SANスイープ（sanMax=20 → sr<.7 は san<14 で色収差パスが走る）
  FX.mode = 3;
  const proto = Object.getPrototypeOf(ctx);
  const desc = Object.getOwnPropertyDescriptor(proto, 'globalAlpha');
  let bad = 0;
  Object.defineProperty(proto, 'globalAlpha', { configurable: true,
    get() { return desc.get.call(this); },
    set(v) { if (!(isFinite(v) && v >= 0 && v <= 1)) bad++; desc.set.call(this, v); } });
  for (const sanVal of [20, 13, 8, 3]) {
    S.san = sanVal;
    const seq = [];
    for (let i = 0; i < 60; i++) { await sleep(16); if (i % 2 === 0) seq.push(lum(ctx, 128, 112)); }
    let mj = 0; for (let i = 1; i < seq.length; i++) mj = Math.max(mj, Math.abs(seq[i] - seq[i - 1]));
    chk(`SAN=${sanVal}: 不正alpha代入ゼロ・輝度ジャンプ<25`, bad === 0 && mj < 25, `違反${bad} 最大${mj.toFixed(1)}`);
  }
  Object.defineProperty(proto, 'globalAlpha', desc);
  chk('全工程でページエラーなし', pageErrors === 0);
  console.log(log.join('\n'));
  console.log(fails ? `\n${fails} FAIL` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
})();
