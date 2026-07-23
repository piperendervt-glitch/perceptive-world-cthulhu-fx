// tools/test_fx.js — FX層の描画 smoke test（実キャンバスで検証）
// 依存: npm i jsdom canvas   ※ test_stacks.js と異なり本物の 2D コンテキストで描画する
// 使い方: node tools/test_fx.js [対象html]   既定: ../stacks-fx.html
//
// 検証項目:
//   1. FX.mode の4段階サイクル（ボタン/Vキー）と DoF トグル（ボタン/Bキー）
//   2. 投影影の幾何: mode1(影なし)→mode2(影あり) で「書架裏」だけ暗くなる
//   3. スペキュラの寸法: 光源直下には寄与し、34px 下方には寄与しない
//   4. 【negative】低SAN状態で 120 フレーム描画し、
//      a) globalAlpha への不正代入（負・NaN・>1）がゼロであること
//      b) フレーム間の輝度ジャンプが閾値未満であること（鋸歯状発光の検出網）
//      → cbece64 で修正した「負alpha→全画面発光」級のバグを機械的に捕まえる

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const target = process.argv[2] || path.join(__dirname, '..', 'stacks-fx.html');
const ANCHOR = "initMaps(); bindTouch(); show('title'); loop();";
let html = fs.readFileSync(target, 'utf8');
if (!html.includes(ANCHOR)) { console.error('anchor not found in ' + target); process.exit(1); }
html = html.replace(ANCHOR, ANCHOR +
  "\nwindow.__T={get S(){return S;},get FX(){return FX;},onKey,"
  + "setPos:(x,y)=>{const p=S.player;p.x=p.tx=x;p.y=p.ty=y;p.fx=x*16;p.fy=y*16;p.moving=false;centerCam();}};");

const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true });
const w = dom.window;
let pageErrors = 0;
w.addEventListener('error', e => { pageErrors++; console.error('PAGE ERROR:', e.message); });

const log = []; let fails = 0;
function chk(n, c, note) {
  log.push((c ? 'PASS ' : 'FAIL ') + n + (note ? `  [${note}]` : ''));
  if (!c) { fails++; process.exitCode = 1; }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const lum = (ctx, x, y, ww, hh) => {
  const d = ctx.getImageData(x, y, ww, hh).data;
  let s = 0; for (let j = 0; j < d.length; j += 4) s += d[j] * .3 + d[j + 1] * .6 + d[j + 2] * .1;
  return s / (d.length / 4);
};

(async () => {
  await sleep(1200);
  const T = w.__T, S = T.S, FX = T.FX;
  const key = k => { T.onKey(k, true); T.onKey(k, false); };

  // ---- 起動と FX 層の存在 ----
  chk('FXオブジェクトが存在し mode を持つ', FX && typeof FX.mode === 'number');
  key('ok'); await sleep(900);
  for (let i = 0; i < 6; i++) { key('ok'); await sleep(220); }
  chk('タイトル→マップへ遷移', S.scene === 'map' || S.scene === 'dialogue');

  // ---- 1. モードサイクルと DoF トグル ----
  const btn = w.document.getElementById('fxBtn');
  chk('FXボタンが存在', !!btn);
  const m0 = FX.mode; btn.click();
  chk('FXボタンで mode が循環', FX.mode === (m0 + 1) % 4);
  w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'v' }));
  chk('Vキーで mode が循環', FX.mode === (m0 + 2) % 4);
  FX.mode = 3;
  const dof = w.document.getElementById('dofBtn');
  chk('DoFボタンが存在', !!dof);
  const t0 = FX.tune.tiltOn; dof.click();
  chk('DoFボタンで tiltOn が反転', FX.tune.tiltOn === !t0);
  w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'b' }));
  chk('Bキーで tiltOn が反転', FX.tune.tiltOn === t0);

  // ---- 位置合わせ: 書架列の直下 (4,5) へ ----
  // タイマー依存の歩行は着地位置がぶれてプローブがずれる（flake要因）ためテレポートで固定
  T.setPos(4, 5); await sleep(300);
  const ctx = w.document.getElementById('cv').getContext('2d');
  const cx = () => Math.round(S.cam.x), cy = () => Math.round(S.cam.y);
  const scr = (tx, ty) => [tx * 16 - cx() + 8, ty * 16 - cy() + 8];
  const avgAt = async (px2, py2, n = 6) => {
    const A = []; for (let i = 0; i < n; i++) { await sleep(70); A.push(lum(ctx, px2 - 3, py2 - 3, 6, 6)); }
    return A.reduce((a, b) => a + b) / A.length;
  };

  // ---- 2. 投影影の幾何 ----
  const [shx, shy] = scr(S.player.x, S.player.y - 2);        // 書架(y-1)の裏の床
  const [opx, opy] = scr(S.player.x + 2, S.player.y);        // 同距離・遮蔽なし
  FX.mode = 1; const s1 = await avgAt(shx, shy), o1 = await avgAt(opx, opy);
  FX.mode = 2; const s2 = await avgAt(shx, shy), o2 = await avgAt(opx, opy);
  chk('mode1→2 で書架裏が暗くなる（投影影）', s1 - s2 > 25, `${s1.toFixed(1)}→${s2.toFixed(1)}`);
  chk('遮蔽なしの床は影の影響を受けない', Math.abs(o1 - o2) < 8, `${o1.toFixed(1)}→${o2.toFixed(1)}`);

  // ---- 3. スペキュラの寸法 ----
  FX.mode = 3;
  const plx = () => Math.round(S.player.fx) - cx() + 8, ply = () => Math.round(S.player.fy) - cy() + 8;
  const band = async (dy) => { const A = []; for (let i = 0; i < 5; i++) { await sleep(70); A.push(lum(ctx, plx() - 2, ply() + dy, 4, 6)); } return A.reduce((a, b) => a + b) / A.length; };
  // 飽和ガード: ランプ直下はブルーム＋明滅位相で白飛び(255)し得る。加算合成は飽和画素に
  // 差を作れないため、スペキュラOFFで輝度<232 となる最初の高さを測定点に選ぶ（flake対策）
  FX.tune.specAlpha = 0;
  let dyProbe = 10, n2 = 255;
  for (const dy of [10, 13, 16, 19]) { n2 = await band(dy); if (n2 < 232) { dyProbe = dy; break; } }
  FX.tune.specAlpha = .16; const n1 = await band(dyProbe);
  const f1 = await band(34);
  FX.tune.specAlpha = 0; const f2 = await band(34);
  FX.tune.specAlpha = .16;
  chk('スペキュラは光源直下に寄与する', n1 - n2 > 3, `+${(n1 - n2).toFixed(1)} @+${dyProbe}px (基準${n2.toFixed(0)})`);
  chk('スペキュラは34px下方に届かない', Math.abs(f1 - f2) < 3, `Δ${(f1 - f2).toFixed(1)}`);

  // ---- 4.【negative】低SAN状態での安定性 ----
  // globalAlpha の不正代入を全コンテキスト（プロトタイプ）で監視
  const proto = Object.getPrototypeOf(ctx);
  const desc = Object.getOwnPropertyDescriptor(proto, 'globalAlpha');
  let badAlpha = 0;
  if (desc && desc.set) {
    Object.defineProperty(proto, 'globalAlpha', {
      configurable: true,
      get() { return desc.get.call(this); },
      set(v) { if (!(isFinite(v) && v >= 0 && v <= 1)) badAlpha++; desc.set.call(this, v); },
    });
  }
  // SAN を複数帯でスイープする。検出網の妥当性検証（2026-07-22）で、旧バグ(41e6c66)は
  // SAN=55（開始値・alpha計算がゼロを跨ぐ帯）でのみ発症し、SAN=5 では発症しないことを確認済み。
  // 単一値のテストでは泳層を外す——境界近傍を含む複数帯を必ず流すこと。
  for (const sanVal of [55, 35, 20, 5]) {
    S.san = sanVal;
    const seq = [];
    for (let i = 0; i < 60; i++) { await sleep(16); if (i % 2 === 0) seq.push(lum(ctx, 64, 60, 128, 100)); }
    let maxJump = 0;
    for (let i = 1; i < seq.length; i++) maxJump = Math.max(maxJump, Math.abs(seq[i] - seq[i - 1]));
    chk(`SAN=${sanVal}: globalAlpha への不正代入がゼロ`, badAlpha === 0, `累計違反 ${badAlpha} 件`);
    chk(`SAN=${sanVal}: フレーム間輝度ジャンプ < 25`, maxJump < 25, `最大 ${maxJump.toFixed(1)}`);
  }
  if (desc && desc.set) Object.defineProperty(proto, 'globalAlpha', desc);
  chk('全工程でページエラーなし', pageErrors === 0);

  console.log(log.join('\n'));
  console.log(fails ? `\n${fails} FAIL` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
})();
