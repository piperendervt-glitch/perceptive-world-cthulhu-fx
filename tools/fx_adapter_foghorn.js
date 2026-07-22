// ============================== FXアダプタ: シナリオ2「霧笛の鳴る町」 =========
// コア(fx_core.js)が参照するシナリオ固有フック。
// 光の意味論: 灯台=回転灯（ゆっくり脈動する強い暖光）／建物=窓明かり／
//             敵タイル M/B=赤い眼（小さな赤光源）／地底の潮 W=燐光（青緑）
const FXA = {
  // 環境光: 霧の港町は薄暮の青灰、海蝕洞は深い闇
  ambient: () => S.map && S.map.kind === 'cave' ? 'rgb(12,14,28)' : 'rgb(36,42,66)',
  // 影を落とすタイル: T 松 / x 岩・洞壁 / R 岩場 / L 図書館 / C 教会 / G 灯台 / F 漁師小屋
  isOcc: (t) => t === 'T' || t === 'x' || t === 'R' || t === 'L' || t === 'C' || t === 'G' || t === 'F',
  lights() {
    const out = [], p = S.player, T = FX.tune;
    const pcx = Math.round(p.fx) - Math.round(S.cam.x) + 8, pcy = Math.round(p.fy) - Math.round(S.cam.y) + 8;
    const base = S.map.kind === 'cave' ? 68 : 105;
    const fl = .97 + T.flickAmp * Math.sin(S.tick * T.flickSpd) + (T.flickAmp * .4) * Math.sin(S.tick * T.flickSpd * 2.7 + 2);
    out.push({ x: pcx, y: pcy, r: base * fl, col: '255,206,140', core: .9 });
    const cx = Math.round(S.cam.x), cy = Math.round(S.cam.y);
    const x0 = Math.floor(cx / TILE), y0 = Math.floor(cy / TILE);
    for (let j = -1; j <= VH + 1; j++) for (let i = -1; i <= VW + 1; i++) {
      const tx = x0 + i, ty = y0 + j;
      if (tx < 0 || ty < 0 || tx >= S.map.W || ty >= S.map.H) continue;
      const t = S.map.m[ty][tx];
      const sx = tx * TILE - cx + 8, sy = ty * TILE - cy + 8;
      if (t === 'G') {                                  // 灯台: 回転灯の脈動
        const pulse = .75 + .25 * Math.sin(S.tick * .015);
        out.push({ x: sx, y: sy - 6, r: 64 * pulse, col: '255,230,160', core: .7 });
      } else if (t === 'L' || t === 'C' || t === 'F') { // 建物: 窓明かり
        out.push({ x: sx, y: sy + 3, r: 22, col: '255,196,120', core: .4 });
      } else if (t === 'M' || t === 'B') {              // 敵: 赤い眼
        const fe = .8 + .2 * Math.sin(S.tick * .05 + tx * 2.3 + ty * 1.1);
        out.push({ x: sx, y: sy - 2, r: (t === 'B' ? 20 : 14) * fe, col: t === 'B' ? '255,60,80' : '255,80,60', core: t === 'B' ? .6 : .5 });
      } else if (t === 'W') {                           // 地底の潮: 燐光
        out.push({ x: sx, y: sy, r: 20, col: '80,200,180', core: .2 + .06 * Math.sin(S.tick * .02 + tx) });
      }
    }
    return out;
  },
  sanRatio: () => Math.max(0, Math.min(1, S.sanMax > 0 ? S.san / S.sanMax : 0)),
  floorFn: null,   // cthulhu.html に汎用 floor 関数は無い（turf/cobble等）。床バリエーションは適用しない
};
