// ============================== FXアダプタ: シナリオ3「閉架書庫の夜」 =========
// コア(fx_core.js)が参照するシナリオ固有フック。他シナリオはこのファイルだけ差し替える。
const FXA = {
  // 環境光（青い闇）
  ambient: () => 'rgb(18,22,46)',
  // 影を落とすタイル: # 壁 / b 書架 / 9 帳簿棚 / 4 柱時計 / 8 陳列ケース / B 黒い机 / A 金庫
  isOcc: (t) => t === '#' || t === 'b' || t === '9' || t === '4' || t === '8' || t === 'B' || t === 'A',
  // 光源収集。先頭要素がプレイヤー光（影のキャスター）
  lights() {
    const out = [], p = S.player, T = FX.tune;
    const pcx = Math.round(p.fx) - Math.round(S.cam.x) + 8, pcy = Math.round(p.fy) - Math.round(S.cam.y) + 8;
    const base = S.mapKey === 'f1' ? 96 : (S.mapKey === 'b1' ? 78 : 66);
    const fl = .97 + T.flickAmp * Math.sin(S.tick * T.flickSpd) + (T.flickAmp * .4) * Math.sin(S.tick * T.flickSpd * 2.7 + 2);
    out.push({ x: pcx, y: pcy, r: base * fl, col: '255,214,150', core: .95 });
    const cx = Math.round(S.cam.x), cy = Math.round(S.cam.y);
    const x0 = Math.floor(cx / TILE), y0 = Math.floor(cy / TILE);
    for (let j = -1; j <= VH + 1; j++) for (let i = -1; i <= VW + 1; i++) {
      const tx = x0 + i, ty = y0 + j;
      if (tx < 0 || ty < 0 || tx >= S.map.W || ty >= S.map.H) continue;
      const t = S.map.m[ty][tx];
      const sx = tx * TILE - cx + 8, sy = ty * TILE - cy + 8;
      if (t === 'S' || t === 'T') { out.push({ x: sx, y: sy, r: 26, col: '150,190,255', core: .35 }); continue; }
      if (!SPOT[t]) continue;
      const done = S.used.has(t);
      const f2 = (1 - T.spotAmp) + T.spotAmp * Math.sin(S.tick * T.spotSpd + tx * 3.1 + ty * 1.7);
      out.push({ x: sx, y: sy, r: (done ? 20 : 36) * f2, col: '255,214,150', core: done ? .3 : T.spotCore });
    }
    return out;
  },
  // 正気度比（1=健全）。SAN連動色収差に使う
  sanRatio: () => { const m = sanMax(); return Math.max(0, Math.min(1, m > 0 ? S.san / m : 0)); },
  // 床バリエーション: ラップ対象の関数名（存在しない場合は null）
  floorFn: 'floor',
};
