// ============================== FX層（動的ライティング＋ポストプロセス） =====
// 方針: ゲーム本体の描画（256x224・手続きドット絵）には手を入れず、
//       draw() の後段に「光・霧・塵・ブルーム・グレーディング」を重ねる。
//       参照: Hyper Light Drifter / REPLACED 系の「低解像度ドット＋現代的ポスト処理」。
//       Vキー / FXボタンで ON/OFF 切替（比較用）。
const FX = { on: true, tune: {
  flickSpd: .04,    // ランプ明滅の速度（旧 .21 → 約1/5。ゆっくり呼吸する程度）
  flickAmp: .025,   // ランプ明滅の振れ幅（旧 .065）
  spotSpd:  .03,    // スポット明滅の速度（旧 .16）
  spotAmp:  .05,    // スポット明滅の振れ幅（旧 .16）
  glowAlpha:.5,     // グローの強さ（旧 .8。眩しさを抑制）
  spotCore: .55,    // 未調査スポットの光量（旧 .7）
  bloomAlpha:.18,   // ブルームの強さ（旧 .26）
  dustSpd:  .02,    // 塵の瞬き速度（旧 .07）
} };

// --- 元関数の退避と差し替え -------------------------------------------------
const _lampOrig = lampLight;                       // 旧・単純ビネットは FX OFF 時のみ使用
lampLight = function () { if (!FX.on) _lampOrig(); };

const _floorOrig = floor;                          // 床: タイル座標シードの染み・木目ゆらぎ
floor = function (x, y) {
  _floorOrig(x, y);
  if (!FX.on) return;
  const tx = Math.round((x + Math.round(S.cam.x)) / TILE), ty = Math.round((y + Math.round(S.cam.y)) / TILE);
  const h = (((tx * 73856093) ^ (ty * 19349663)) >>> 0);
  if (h % 7 === 0) { g.fillStyle = 'rgba(28,20,12,.35)'; g.fillRect(x + (h >> 3) % 10, y + (h >> 5) % 12, 3 + (h >> 7) % 3, 2); }
  if (h % 5 === 0) { g.fillStyle = 'rgba(96,78,56,.45)'; g.fillRect(x + (h >> 4) % 13, y + (h >> 6) % 14, 2, 1); }
  if (h % 13 === 0) { g.fillStyle = 'rgba(20,14,8,.3)'; g.fillRect(x + (h >> 6) % 12, y + 14, 3, 1); }
};

// --- オフスクリーンバッファ ---------------------------------------------------
const _mkcv = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const _Lcv = _mkcv(256, 224), _Lg = _Lcv.getContext('2d');   // ライトマップ(乗算)
const _Gcv = _mkcv(256, 224), _Gg = _Gcv.getContext('2d');   // グロー(加算)
const _Tcv = _mkcv(256, 224), _Tg = _Tcv.getContext('2d');   // ブルーム作業用
const _Ncv = _mkcv(256, 256), _Ng = _Ncv.getContext('2d');   // 霧ノイズ(タイル)
const _Rcv = _mkcv(128, 128), _Rg = _Rcv.getContext('2d');   // フィルムグレイン

// 霧: ソフト円ブロブの重ねで擬似バリューノイズを事前生成
(function () {
  _Ng.fillStyle = '#000'; _Ng.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 240; i++) {
    const x = Math.random() * 256, y = Math.random() * 256, r = 10 + Math.random() * 30;
    const gr = _Ng.createRadialGradient(x, y, 0, x, y, r);
    const a = .05 + Math.random() * .08;
    gr.addColorStop(0, 'rgba(255,255,255,' + a + ')'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    _Ng.fillStyle = gr; _Ng.beginPath(); _Ng.arc(x, y, r, 0, 7); _Ng.fill();
    // 端でも継ぎ目が出にくいようラップ複写
    if (x < 40) { _Ng.beginPath(); _Ng.arc(x + 256, y, r, 0, 7); _Ng.fill(); }
    if (y < 40) { _Ng.beginPath(); _Ng.arc(x, y + 256, r, 0, 7); _Ng.fill(); }
    if (x > 216) { _Ng.beginPath(); _Ng.arc(x - 256, y, r, 0, 7); _Ng.fill(); }
    if (y > 216) { _Ng.beginPath(); _Ng.arc(x, y - 256, r, 0, 7); _Ng.fill(); }
  }
})();
// グレイン: 一様ノイズ
(function () {
  const im = _Rg.createImageData(128, 128);
  for (let i = 0; i < im.data.length; i += 4) { const v = 100 + (Math.random() * 100 | 0); im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255; }
  _Rg.putImageData(im, 0, 0);
})();

// --- 塵（光の中を漂うパーティクル） ------------------------------------------
const _DUST = [];
for (let i = 0; i < 52; i++) _DUST.push({
  x: Math.random() * 256, y: Math.random() * 224,
  vx: (Math.random() - .5) * .12, vy: -.02 + (Math.random() - .5) * .08,
  ph: Math.random() * 6.28,
});

// --- 光源の収集 --------------------------------------------------------------
// プレイヤーの手提げランプ＋画面内の調査スポット（未調査は明るく、調査済みは暗く）＋階段の冷光
function _fxLights() {
  const out = [], p = S.player;
  const pcx = Math.round(p.fx) - Math.round(S.cam.x) + 8, pcy = Math.round(p.fy) - Math.round(S.cam.y) + 8;
  const base = S.mapKey === 'f1' ? 96 : (S.mapKey === 'b1' ? 78 : 66);
  const T = FX.tune;
  const fl = .97 + T.flickAmp * Math.sin(S.tick * T.flickSpd) + (T.flickAmp * .4) * Math.sin(S.tick * T.flickSpd * 2.7 + 2);
  out.push({ x: pcx, y: pcy, r: base * fl, warm: 1, core: .95 });
  const cx = Math.round(S.cam.x), cy = Math.round(S.cam.y);
  const x0 = Math.floor(cx / TILE), y0 = Math.floor(cy / TILE);
  for (let j = -1; j <= VH + 1; j++) for (let i = -1; i <= VW + 1; i++) {
    const tx = x0 + i, ty = y0 + j;
    if (tx < 0 || ty < 0 || tx >= S.map.W || ty >= S.map.H) continue;
    const t = S.map.m[ty][tx];
    const sx = tx * TILE - cx + 8, sy = ty * TILE - cy + 8;
    if (t === 'S' || t === 'T') { out.push({ x: sx, y: sy, r: 26, warm: 0, core: .35 }); continue; }
    if (!SPOT[t]) continue;
    const done = S.used.has(t);
    const f2 = (1 - T.spotAmp) + T.spotAmp * Math.sin(S.tick * T.spotSpd + tx * 3.1 + ty * 1.7);
    out.push({ x: sx, y: sy, r: (done ? 20 : 36) * f2, warm: 1, core: done ? .3 : T.spotCore });
  }
  return out;
}

function _wrapDraw(img, ox, oy, w, h) {           // タイル画像をスクロール込みで敷き詰め
  ox = ((ox % w) + w) % w; oy = ((oy % h) + h) % h;
  for (let y = -oy; y < 224; y += h) for (let x = -ox; x < 256; x += w) g.drawImage(img, x, y);
}

// --- ワールドFX（マップ描画の直後に実行） -------------------------------------
function _fxWorld() {
  const L = _fxLights();
  // 塵: 最寄り光源からの距離で減衰、明滅
  g.save();
  for (const d of _DUST) {
    d.x += d.vx + .05 * Math.sin(S.tick * .02 + d.ph); d.y += d.vy;
    if (d.x < 0) d.x += 256; else if (d.x > 256) d.x -= 256;
    if (d.y < 0) d.y += 224; else if (d.y > 224) d.y -= 224;
    let a = 0;
    for (const l of L) { const dx = d.x - l.x, dy = d.y - l.y, dd = dx * dx + dy * dy; if (dd < l.r * l.r) a = Math.max(a, (1 - Math.sqrt(dd) / l.r) * .55); }
    if (a > 0.02) { g.globalAlpha = a * (.65 + .35 * Math.sin(S.tick * FX.tune.dustSpd + d.ph * 5)); g.fillStyle = '#ffe9c0'; g.fillRect(d.x | 0, d.y | 0, 1, 1); }
  }
  g.restore();
  // ライトマップ: 青い闇の環境光に暖色光を加算 → 本画面へ乗算合成
  _Lg.globalCompositeOperation = 'source-over';
  _Lg.fillStyle = 'rgb(18,22,46)'; _Lg.fillRect(0, 0, 256, 224);
  _Lg.globalCompositeOperation = 'lighter';
  for (const l of L) {
    const gr = _Lg.createRadialGradient(l.x, l.y, l.r * .15, l.x, l.y, l.r);
    const c = l.warm ? 'rgba(255,214,150,' : 'rgba(150,190,255,';
    gr.addColorStop(0, c + l.core + ')'); gr.addColorStop(.6, c + (l.core * .45) + ')'); gr.addColorStop(1, c + '0)');
    _Lg.fillStyle = gr; _Lg.beginPath(); _Lg.arc(l.x, l.y, l.r, 0, 7); _Lg.fill();
  }
  g.save(); g.globalCompositeOperation = 'multiply'; g.drawImage(_Lcv, 0, 0); g.restore();
  // グロー: 光源コアをぼかして加算（CG的な滲み）
  _Gg.clearRect(0, 0, 256, 224);
  for (const l of L) {
    const rr = l.r * .55;
    const gr = _Gg.createRadialGradient(l.x, l.y, 0, l.x, l.y, rr);
    const c = l.warm ? 'rgba(255,190,110,' : 'rgba(140,180,255,';
    gr.addColorStop(0, c + (.5 * l.core) + ')'); gr.addColorStop(1, c + '0)');
    _Gg.fillStyle = gr; _Gg.beginPath(); _Gg.arc(l.x, l.y, rr, 0, 7); _Gg.fill();
  }
  g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = FX.tune.glowAlpha;
  try { g.filter = 'blur(3px)'; } catch (e) { }
  g.drawImage(_Gcv, 0, 0); g.filter = 'none'; g.restore();
  // 霧: 速度の異なる2層をスクリーン合成でスクロール
  g.save(); g.globalCompositeOperation = 'screen';
  g.globalAlpha = .09; _wrapDraw(_Ncv, S.tick * .18, S.tick * .06, 256, 256);
  g.globalAlpha = .06; _wrapDraw(_Ncv, -S.tick * .10 + 80, S.tick * .03 + 40, 256, 256);
  g.restore();
}

// --- ポストプロセス（毎フレーム最終段） ----------------------------------------
function _fxPost() {
  // ブルーム: 全画面をぼかし・彩度上げして加算
  _Tg.clearRect(0, 0, 256, 224);
  try { _Tg.filter = 'blur(2.2px) saturate(1.35) brightness(1.12)'; } catch (e) { }
  _Tg.drawImage(cv, 0, 0); _Tg.filter = 'none';
  g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = FX.tune.bloomAlpha; g.drawImage(_Tcv, 0, 0); g.restore();
  // SAN連動の色収差: 正気度が下がるほど世界の輪郭がずれる
  const sm = sanMax(), sr = Math.max(0, Math.min(1, sm > 0 ? S.san / sm : 0));
  if (sr < .7) {
    const k = (0.7 - sr) * 2.2;
    // 0 以上に必ずクランプ（負値は Canvas に無視され、直前の alpha=1 で全開描画されるバグの元）
    const a = Math.max(0, Math.min(.12, .04 * k * (.75 + .25 * Math.sin(S.tick * .05))));
    if (a > .004) {
      g.save(); g.globalCompositeOperation = 'screen'; g.globalAlpha = a;
      g.drawImage(cv, 1, 0); g.drawImage(cv, -1, 0);
      g.restore();
    }
  }
  // カラーグレーディング: 中心=暖 / 周辺=冷 のソフトライト
  g.save(); g.globalCompositeOperation = 'soft-light';
  let gr = g.createRadialGradient(128, 112, 24, 128, 112, 195);
  gr.addColorStop(0, 'rgba(255,196,120,.55)'); gr.addColorStop(1, 'rgba(30,50,110,.55)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 224); g.restore();
  // ビネット
  g.save();
  gr = g.createRadialGradient(128, 112, 92, 128, 112, 206);
  gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(2,4,14,.5)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 224); g.restore();
  // フィルムグレイン
  g.save(); g.globalCompositeOperation = 'overlay'; g.globalAlpha = .055;
  _wrapDraw(_Rcv, (Math.random() * 128) | 0, (Math.random() * 128) | 0, 128, 128);
  g.restore();
}

// --- draw() のラップ ----------------------------------------------------------
const _baseDraw = draw;
draw = function () {
  _baseDraw();
  if (!FX.on) return;
  const mapDrawn = S.scene !== 'battle' && S.scene !== 'title' && S.map;
  if (mapDrawn) _fxWorld();
  if (mapDrawn || S.scene === 'battle') _fxPost();
};

// --- 切替（Vキー / 画面ボタン） -----------------------------------------------
addEventListener('keydown', e => { if ((e.key === 'v' || e.key === 'V') && !e.repeat) { FX.on = !FX.on; _fxBadge(); } });
(function () {
  const b = document.createElement('button');
  b.id = 'fxBtn'; b.textContent = 'FX ON';
  b.style.cssText = 'position:absolute;right:8px;top:8px;z-index:40;font:inherit;font-size:10px;'
    + 'padding:3px 8px;background:rgba(20,30,60,.85);color:#cfe0ff;border:1px solid #4a5a8a;border-radius:4px;cursor:pointer;';
  b.addEventListener('click', e => { e.stopPropagation(); FX.on = !FX.on; _fxBadge(); });
  document.getElementById('screen').appendChild(b);
})();
function _fxBadge() { const b = document.getElementById('fxBtn'); if (b) b.textContent = FX.on ? 'FX ON' : 'FX OFF'; }
// ============================== FX層ここまで ==================================
