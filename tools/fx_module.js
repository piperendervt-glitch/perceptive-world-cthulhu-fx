// ============================== FX層（動的ライティング＋投影影＋ポストプロセス） =====
// 方針: ゲーム本体の描画（256x224・手続きドット絵）には手を入れず、
//       draw() の後段に「光・影・霧・塵・ブルーム・グレーディング」を重ねる。
//       v3: プレイヤーのランプを遮蔽光源化し、本棚・壁・什器から動的な投影影を落とす（疑似3D）。
//       Vキー / FXボタンで ON/OFF 切替（比較用）。
const FX = { mode: 3, get on() { return this.mode > 0; }, tune: {
  flickSpd: .04,    // ランプ明滅の速度（周期 約3秒）
  flickAmp: .025,   // ランプ明滅の振れ幅
  spotSpd:  .03,    // スポット明滅の速度
  spotAmp:  .05,    // スポット明滅の振れ幅
  glowAlpha:.5,     // グローの強さ
  spotCore: .55,    // 未調査スポットの光量
  bloomAlpha:.18,   // ブルームの強さ
  dustSpd:  .02,    // 塵の瞬き速度
  shadowSoft: 1.5,  // 影のぼかし(px)。0で硬い影
  shadowLeak: .85,  // 影がプレイヤー光を遮る率（1=完全遮断。少し漏らすと柔らかい）
  rimAlpha: .3,     // 光を向いた面の縁光（リムライト）の強さ。0で無効
  tiltOn: true,     // チルトシフト単独トグル（DoFボタン / Bキー）
  tiltAmount: .9,   // チルトシフト（ぼけ）の最大不透明度。0で無効
  tiltBlur: 3.2,    // チルトシフトのぼかし量(px)
  tiltBand: 26,     // ピント帯の半値幅(px)。プレイヤー画面Yを中心に±この範囲はシャープ
  tiltFall: 34,     // ピント帯からボケ最大までの遷移幅(px)。小さいほど境界が急峻
  aoAlpha: .4,      // 接地AO（遮蔽物の根元の暗がり）の濃さ。0で無効
  specAlpha: .16,   // 濡れ床スペキュラ（光源下の縦ハイライト）の強さ。0で無効
  specLenMax: 20,   // スペキュラ条の最大長(px)。光源半径に比例させず上限で抑える
  specWMax: 2,      // スペキュラ条の幅の可変分上限(px)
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
const _Pcv = _mkcv(256, 224), _Pg = _Pcv.getContext('2d');   // プレイヤー光（影マスク適用後）
const _Scv = _mkcv(256, 224), _Sg = _Scv.getContext('2d');   // 投影影マスク
const _Gcv = _mkcv(256, 224), _Gg = _Gcv.getContext('2d');   // グロー(加算)
const _Tcv = _mkcv(256, 224), _Tg = _Tcv.getContext('2d');   // ブルーム作業用
const _Ncv = _mkcv(256, 256), _Ng = _Ncv.getContext('2d');   // 霧ノイズ(タイル)
const _Rcv = _mkcv(128, 128), _Rg = _Rcv.getContext('2d');   // フィルムグレイン
const _Dcv = _mkcv(256, 224), _Dg = _Dcv.getContext('2d');   // チルトシフト作業用
// チルトシフトの縦マスク（ピント帯=透明・外側=不透明）。焦点Yに追従して毎フレーム生成
const _Mcv = _mkcv(1, 224), _Mg = _Mcv.getContext('2d');
function _tiltMask(fy) {
  const T = FX.tune, c = (v) => Math.max(0, Math.min(1, v / 224));
  _Mg.clearRect(0, 0, 1, 224);
  const gr = _Mg.createLinearGradient(0, 0, 0, 224);
  const s0 = c(fy - T.tiltBand - T.tiltFall), s1 = c(fy - T.tiltBand);
  const s2 = c(fy + T.tiltBand), s3 = c(fy + T.tiltBand + T.tiltFall);
  gr.addColorStop(0, 'rgba(0,0,0,1)');
  gr.addColorStop(s0, 'rgba(0,0,0,1)'); gr.addColorStop(s1, 'rgba(0,0,0,0)');
  gr.addColorStop(s2, 'rgba(0,0,0,0)'); gr.addColorStop(s3, 'rgba(0,0,0,1)');
  gr.addColorStop(1, 'rgba(0,0,0,1)');
  _Mg.fillStyle = gr; _Mg.fillRect(0, 0, 1, 224);
}

// 霧: ソフト円ブロブの重ねで擬似バリューノイズを事前生成（四辺ラップ）
(function () {
  _Ng.fillStyle = '#000'; _Ng.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 240; i++) {
    const x = Math.random() * 256, y = Math.random() * 256, r = 10 + Math.random() * 30;
    const gr = _Ng.createRadialGradient(x, y, 0, x, y, r);
    const a = .05 + Math.random() * .08;
    gr.addColorStop(0, 'rgba(255,255,255,' + a + ')'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    _Ng.fillStyle = gr; _Ng.beginPath(); _Ng.arc(x, y, r, 0, 7); _Ng.fill();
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

// --- 遮蔽タイル（影を落とすもの） ---------------------------------------------
// # 壁 / b 書架 / 9 帳簿棚 / 4 柱時計 / 8 陳列ケース / B 黒い机 / A 金庫
const _OCC = new Set(['#', 'b', '9', '4', '8', 'B', 'A']);

// --- 光源の収集 --------------------------------------------------------------
function _fxLights() {
  const out = [], p = S.player, T = FX.tune;
  const pcx = Math.round(p.fx) - Math.round(S.cam.x) + 8, pcy = Math.round(p.fy) - Math.round(S.cam.y) + 8;
  const base = S.mapKey === 'f1' ? 96 : (S.mapKey === 'b1' ? 78 : 66);
  const fl = .97 + T.flickAmp * Math.sin(S.tick * T.flickSpd) + (T.flickAmp * .4) * Math.sin(S.tick * T.flickSpd * 2.7 + 2);
  out.push({ x: pcx, y: pcy, r: base * fl, warm: 1, core: .95, caster: true });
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

// --- 投影影: プレイヤー光から遮蔽タイルの「裏側の辺」を遠方へ射影 ---------------
function _castShadows(lx, ly, r) {
  _Sg.clearRect(0, 0, 256, 224);
  _Sg.fillStyle = '#000';
  const cx = Math.round(S.cam.x), cy = Math.round(S.cam.y);
  const x0 = Math.floor(cx / TILE), y0 = Math.floor(cy / TILE);
  const EXT = r * 2.2, RR = (r + 26) * (r + 26);
  for (let j = -1; j <= VH + 1; j++) for (let i = -1; i <= VW + 1; i++) {
    const tx = x0 + i, ty = y0 + j;
    if (tx < 0 || ty < 0 || tx >= S.map.W || ty >= S.map.H) continue;
    if (!_OCC.has(S.map.m[ty][tx])) continue;
    const sx = tx * TILE - cx, sy = ty * TILE - cy;
    const dx = sx + 8 - lx, dy = sy + 8 - ly;
    if (dx * dx + dy * dy > RR) continue;                       // 光の届かない遮蔽物は無視
    // 4辺 [x1,y1,x2,y2,法線nx,ny] — 光から見て裏側の辺だけ射影する
    const E = [[sx, sy, sx + 16, sy, 0, -1], [sx + 16, sy, sx + 16, sy + 16, 1, 0],
               [sx + 16, sy + 16, sx, sy + 16, 0, 1], [sx, sy + 16, sx, sy, -1, 0]];
    for (const [x1, y1, x2, y2, nx, ny] of E) {
      const ex = (x1 + x2) / 2 - lx, ey = (y1 + y2) / 2 - ly;
      if (ex * nx + ey * ny <= 0) continue;                     // 光を向いた辺はスキップ
      let v1x = x1 - lx, v1y = y1 - ly, d1 = Math.hypot(v1x, v1y) || 1;
      let v2x = x2 - lx, v2y = y2 - ly, d2 = Math.hypot(v2x, v2y) || 1;
      _Sg.beginPath();
      _Sg.moveTo(x1, y1); _Sg.lineTo(x2, y2);
      _Sg.lineTo(x2 + v2x / d2 * EXT, y2 + v2y / d2 * EXT);
      _Sg.lineTo(x1 + v1x / d1 * EXT, y1 + v1y / d1 * EXT);
      _Sg.closePath(); _Sg.fill();
    }
  }
}

// --- リムライト: 光を向いた面の縁を 1px の暖色で照らす（疑似3Dの立体感） ---------
function _rimLight(lx, ly, r) {
  const T = FX.tune; if (T.rimAlpha <= 0) return;
  const cx = Math.round(S.cam.x), cy = Math.round(S.cam.y);
  const x0 = Math.floor(cx / TILE), y0 = Math.floor(cy / TILE);
  g.save(); g.globalCompositeOperation = 'lighter';
  for (let j = -1; j <= VH + 1; j++) for (let i = -1; i <= VW + 1; i++) {
    const tx = x0 + i, ty = y0 + j;
    if (tx < 0 || ty < 0 || tx >= S.map.W || ty >= S.map.H) continue;
    if (!_OCC.has(S.map.m[ty][tx])) continue;
    const sx = tx * TILE - cx, sy = ty * TILE - cy;
    const E = [[sx, sy + .5, sx + 16, sy + .5, 0, -1], [sx + 15.5, sy, sx + 15.5, sy + 16, 1, 0],
               [sx, sy + 15.5, sx + 16, sy + 15.5, 0, 1], [sx + .5, sy, sx + .5, sy + 16, -1, 0]];
    for (const [x1, y1, x2, y2, nx, ny] of E) {
      const ex = (x1 + x2) / 2 - lx, ey = (y1 + y2) / 2 - ly;
      if (ex * nx + ey * ny >= 0) continue;                     // 光を向いた辺だけ
      const d = Math.hypot(ex, ey);
      const a = Math.max(0, 1 - d / r) * T.rimAlpha;
      if (a < .02) continue;
      g.strokeStyle = 'rgba(255,214,150,' + a.toFixed(3) + ')'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    }
  }
  g.restore();
}

function _wrapDraw(img, ox, oy, w, h) {           // タイル画像をスクロール込みで敷き詰め
  ox = ((ox % w) + w) % w; oy = ((oy % h) + h) % h;
  for (let y = -oy; y < 224; y += h) for (let x = -ox; x < 256; x += w) g.drawImage(img, x, y);
}

// --- ワールドFX（マップ描画の直後に実行） -------------------------------------
function _fxWorld() {
  const T = FX.tune, L = _fxLights(), pl = L[0], M = FX.mode;
  // 投影影マスク（プレイヤー光のみが遮蔽される）… mode>=2
  if (M >= 2) _castShadows(pl.x, pl.y, pl.r);
  // 塵: 最寄り光源からの距離で減衰、明滅 … mode>=3
  if (M >= 3) {
  g.save();
  for (const d of _DUST) {
    d.x += d.vx + .05 * Math.sin(S.tick * .02 + d.ph); d.y += d.vy;
    if (d.x < 0) d.x += 256; else if (d.x > 256) d.x -= 256;
    if (d.y < 0) d.y += 224; else if (d.y > 224) d.y -= 224;
    let a = 0;
    for (const l of L) { const dx = d.x - l.x, dy = d.y - l.y, dd = dx * dx + dy * dy; if (dd < l.r * l.r) a = Math.max(a, (1 - Math.sqrt(dd) / l.r) * .55); }
    if (a > 0.02) { g.globalAlpha = a * (.65 + .35 * Math.sin(S.tick * T.dustSpd + d.ph * 5)); g.fillStyle = '#ffe9c0'; g.fillRect(d.x | 0, d.y | 0, 1, 1); }
  }
  g.restore();
  }
  // プレイヤー光: 単体で描いてから影マスクで削る
  _Pg.globalCompositeOperation = 'source-over';
  _Pg.clearRect(0, 0, 256, 224);
  {
    const gr = _Pg.createRadialGradient(pl.x, pl.y, pl.r * .15, pl.x, pl.y, pl.r);
    gr.addColorStop(0, 'rgba(255,214,150,' + pl.core + ')');
    gr.addColorStop(.6, 'rgba(255,214,150,' + (pl.core * .45) + ')');
    gr.addColorStop(1, 'rgba(255,214,150,0)');
    _Pg.fillStyle = gr; _Pg.beginPath(); _Pg.arc(pl.x, pl.y, pl.r, 0, 7); _Pg.fill();
    if (M >= 2) {
      _Pg.globalCompositeOperation = 'destination-out';
      _Pg.globalAlpha = Math.max(0, Math.min(1, T.shadowLeak));
      try { _Pg.filter = 'blur(' + T.shadowSoft + 'px)'; } catch (e) { }
      _Pg.drawImage(_Scv, 0, 0);
      _Pg.filter = 'none'; _Pg.globalAlpha = 1; _Pg.globalCompositeOperation = 'source-over';
    }
  }
  // ライトマップ: 青い闇の環境光 ＋ 影付きプレイヤー光 ＋ その他の小光源 → 乗算
  _Lg.globalCompositeOperation = 'source-over';
  _Lg.fillStyle = 'rgb(18,22,46)'; _Lg.fillRect(0, 0, 256, 224);
  _Lg.globalCompositeOperation = 'lighter';
  _Lg.drawImage(_Pcv, 0, 0);
  for (let k = 1; k < L.length; k++) {
    const l = L[k];
    const gr = _Lg.createRadialGradient(l.x, l.y, l.r * .15, l.x, l.y, l.r);
    const c = l.warm ? 'rgba(255,214,150,' : 'rgba(150,190,255,';
    gr.addColorStop(0, c + l.core + ')'); gr.addColorStop(.6, c + (l.core * .45) + ')'); gr.addColorStop(1, c + '0)');
    _Lg.fillStyle = gr; _Lg.beginPath(); _Lg.arc(l.x, l.y, l.r, 0, 7); _Lg.fill();
  }
  // 接地AO: 遮蔽物の直下が床なら、その上端に暗がりを敷く（静的・光源非依存）
  if (M >= 2 && T.aoAlpha > 0) {
    g.save(); g.globalCompositeOperation = 'multiply';
    const ax0 = Math.floor(Math.round(S.cam.x) / TILE), ay0 = Math.floor(Math.round(S.cam.y) / TILE);
    const acx = Math.round(S.cam.x), acy = Math.round(S.cam.y);
    for (let j = -1; j <= VH + 1; j++) for (let i = -1; i <= VW + 1; i++) {
      const tx = ax0 + i, ty = ay0 + j;
      if (tx < 0 || ty < 0 || tx >= S.map.W || ty + 1 >= S.map.H) continue;
      if (!_OCC.has(S.map.m[ty][tx]) || _OCC.has(S.map.m[ty + 1][tx])) continue;
      const sx = tx * TILE - acx, sy = (ty + 1) * TILE - acy;
      const gr = g.createLinearGradient(0, sy, 0, sy + 6);
      gr.addColorStop(0, 'rgba(60,60,72,' + T.aoAlpha + ')'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(sx, sy, 16, 6);
    }
    g.restore();
  }
  g.save(); g.globalCompositeOperation = 'multiply'; g.drawImage(_Lcv, 0, 0); g.restore();
  // 濡れ床スペキュラ: 各光源の下に縦のハイライト条（床材の艶）
  if (M >= 3 && T.specAlpha > 0) {
    g.save(); g.globalCompositeOperation = 'lighter';
    for (const l of L) {
      const len = Math.min(l.r * .3, T.specLenMax), w2 = 2 + Math.min(l.r * .03, T.specWMax);
      const gr = g.createLinearGradient(0, l.y + 6, 0, l.y + 6 + len);
      const c = l.warm ? 'rgba(255,214,150,' : 'rgba(150,190,255,';
      const a = T.specAlpha * l.core;
      gr.addColorStop(0, c + a + ')'); gr.addColorStop(1, c + '0)');
      g.fillStyle = gr;
      g.beginPath(); g.moveTo(l.x - w2, l.y + 6); g.lineTo(l.x + w2, l.y + 6);
      g.lineTo(l.x + w2 * .3, l.y + 6 + len); g.lineTo(l.x - w2 * .3, l.y + 6 + len);
      g.closePath(); g.fill();
    }
    g.restore();
  }
  // リムライト（乗算の後に加算 → 光を向いた面の縁だけ持ち上がる）
  if (M >= 2) _rimLight(pl.x, pl.y, pl.r);
  // グロー: 光源コアをぼかして加算。プレイヤー影の内側は削る
  _Gg.globalCompositeOperation = 'source-over';
  _Gg.clearRect(0, 0, 256, 224);
  for (const l of L) {
    const rr = l.r * .55;
    const gr = _Gg.createRadialGradient(l.x, l.y, 0, l.x, l.y, rr);
    const c = l.warm ? 'rgba(255,190,110,' : 'rgba(140,180,255,';
    gr.addColorStop(0, c + (.5 * l.core) + ')'); gr.addColorStop(1, c + '0)');
    _Gg.fillStyle = gr; _Gg.beginPath(); _Gg.arc(l.x, l.y, rr, 0, 7); _Gg.fill();
  }
  if (M >= 2) {
    _Gg.globalCompositeOperation = 'destination-out';
    _Gg.globalAlpha = .5; _Gg.drawImage(_Scv, 0, 0);
    _Gg.globalAlpha = 1; _Gg.globalCompositeOperation = 'source-over';
  }
  g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = T.glowAlpha;
  try { g.filter = 'blur(3px)'; } catch (e) { }
  g.drawImage(_Gcv, 0, 0); g.filter = 'none'; g.restore();
  // 霧: 速度の異なる2層をスクリーン合成でスクロール … mode>=3
  if (M >= 3) {
  g.save(); g.globalCompositeOperation = 'screen';
  g.globalAlpha = .09; _wrapDraw(_Ncv, S.tick * .18, S.tick * .06, 256, 256);
  g.globalAlpha = .06; _wrapDraw(_Ncv, -S.tick * .10 + 80, S.tick * .03 + 40, 256, 256);
  g.restore();
  }
}

// --- ポストプロセス（毎フレーム最終段） ----------------------------------------
function _fxPost() {
  const T = FX.tune;
  // ブルーム: 全画面をぼかし・彩度上げして加算
  _Tg.clearRect(0, 0, 256, 224);
  try { _Tg.filter = 'blur(2.2px) saturate(1.35) brightness(1.12)'; } catch (e) { }
  _Tg.drawImage(cv, 0, 0); _Tg.filter = 'none';
  g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = T.bloomAlpha; g.drawImage(_Tcv, 0, 0); g.restore();
  // SAN連動の色収差: 正気度が下がるほど世界の輪郭がずれる（alpha は必ず 0 以上にクランプ）
  const sm = sanMax(), sr = Math.max(0, Math.min(1, sm > 0 ? S.san / sm : 0));
  if (sr < .7) {
    const k = (0.7 - sr) * 2.2;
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
  // チルトシフト（疑似被写界深度）: ピント帯をプレイヤーの画面Yに追従させ、外側をぼかす
  if (T.tiltOn && T.tiltAmount > 0) {
    let fy = 112;                                          // 既定=画面中央（戦闘など）
    if (S.scene !== 'battle' && S.map && S.player)
      fy = Math.round(S.player.fy) - Math.round(S.cam.y) + 8;
    _tiltMask(Math.max(40, Math.min(184, fy)));
    _Dg.globalCompositeOperation = 'source-over';
    _Dg.clearRect(0, 0, 256, 224);
    try { _Dg.filter = 'blur(' + T.tiltBlur + 'px)'; } catch (e) { }
    _Dg.drawImage(cv, 0, 0); _Dg.filter = 'none';
    _Dg.globalCompositeOperation = 'destination-in';       // マスクでぼけをピント帯の外に限定
    _Dg.drawImage(_Mcv, 0, 0, 256, 224);
    _Dg.globalCompositeOperation = 'source-over';
    g.save(); g.globalAlpha = Math.max(0, Math.min(1, T.tiltAmount));
    g.drawImage(_Dcv, 0, 0); g.restore();
  }
}

// --- draw() のラップ ----------------------------------------------------------
const _baseDraw = draw;
draw = function () {
  _baseDraw();
  if (!FX.on) return;
  const mapDrawn = S.scene !== 'battle' && S.scene !== 'title' && S.map;
  if (mapDrawn) _fxWorld();
  if (FX.mode >= 3 && (mapDrawn || S.scene === 'battle')) _fxPost();
};

// --- 切替（Vキー / 画面ボタン） -----------------------------------------------
const _FX_LABELS = ['FX OFF', 'FX ライト', 'FX +影', 'FX 全部'];
function _fxCycle() { FX.mode = (FX.mode + 1) % 4; _fxBadge(); }
addEventListener('keydown', e => {
  if ((e.key === 'v' || e.key === 'V') && !e.repeat) _fxCycle();
  if ((e.key === 'b' || e.key === 'B') && !e.repeat) { FX.tune.tiltOn = !FX.tune.tiltOn; _fxBadge(); }
});
(function () {
  const b = document.createElement('button');
  b.id = 'fxBtn'; b.textContent = _FX_LABELS[FX.mode];
  b.style.cssText = 'position:absolute;right:8px;top:8px;z-index:40;font:inherit;font-size:10px;'
    + 'padding:3px 8px;background:rgba(20,30,60,.85);color:#cfe0ff;border:1px solid #4a5a8a;border-radius:4px;cursor:pointer;';
  b.addEventListener('click', e => { e.stopPropagation(); _fxCycle(); });
  document.getElementById('screen').appendChild(b);
  const d = document.createElement('button');
  d.id = 'dofBtn'; d.textContent = 'DoF ON';
  d.style.cssText = 'position:absolute;right:8px;top:32px;z-index:40;font:inherit;font-size:10px;'
    + 'padding:3px 8px;background:rgba(20,30,60,.85);color:#cfe0ff;border:1px solid #4a5a8a;border-radius:4px;cursor:pointer;';
  d.addEventListener('click', e => { e.stopPropagation(); FX.tune.tiltOn = !FX.tune.tiltOn; _fxBadge(); });
  document.getElementById('screen').appendChild(d);
})();
function _fxBadge() {
  const b = document.getElementById('fxBtn'); if (b) b.textContent = _FX_LABELS[FX.mode];
  const d = document.getElementById('dofBtn'); if (d) d.textContent = FX.tune.tiltOn ? 'DoF ON' : 'DoF OFF';
}
// ============================== FX層ここまで ==================================
