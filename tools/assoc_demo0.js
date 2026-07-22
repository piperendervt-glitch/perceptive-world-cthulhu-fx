// ============================== ASSOC層 — Demo 0「連想で部屋が変わる」 =========
// ズーム＝LODの視覚言語:
//   ＋ズームイン … 隣接スポットへ滑らかに寄る。寄れる深さ = 1 + そのスポットのLOD
//   深く寄ると「刻まれた語」が現れ、発見語に加わる
//   疑似バッチ(30秒周期) … 発見語の組が連想エッジと一致すると、対象スポットのLODが上がり、
//   波紋が走って灯りが強くなる。→ そこへ行けばさらに深く寄れる
// 判定はハードコードの共起ルールのみ（LLMなし・サーバ不要・単一HTML維持）
const ASSOC = {
  zoom: 1, zoomTarget: 1, depth: 0,          // 現在の倍率と注視深度
  focus: null,                                // 注視中のスポットid
  found: [],                                  // 発見語（順序付き）
  lod: {},                                    // スポットid → LOD（初期0）
  fired: new Set(),                           // 発火済みエッジ
  ripples: [],                                // {x,y,t0,mapKey}
  batchEvery: 1800,                           // 30秒 @60fps
  lastBatch: 0, note: '',
};

// --- 連想ミニツリー（ハードコード・Demo 0用） --------------------------------
// spots: スポットid → 深度ごとの隠し語（depth1 は素で見える。depth2+ はLODが必要）
// edges: [語A, 語B, 対象スポット, 通知文]  … 両方発見済みで発火し対象LOD+1
const ASSOC_TREE = {
  spots: {
    '1': { words: { 1: '古語' } },                       // 司書の机(F1)
    '2': { words: { 1: '禁帯出' } },                     // 目録カード棚(F1)
    '3': { words: { 1: '頁の湿り', 2: '潮の匂い' } },     // 書見台(F1)
    '5': { words: { 1: '深夜の署名' } },                  // 貸出記録(B1)
    '7': { words: { 1: '欠けた一句', 2: '封じの一句' } },  // 破れた頁(B1)
    '8': { words: { 2: '写本の題' } },                    // 施錠書棚(B1) …LODが上がるまで語なし
    '9': { words: { 2: 'увは 読めない', 3: '真名の断片' } }, // 石扉の刻印(B2)
  },
  edges: [
    ['古語', '禁帯出', '8', '施錠書棚の錠が、ひどく古い形式だと気づく。'],
    ['古語', '深夜の署名', '3', '書見台に残る湿りが、ただの水ではない気がしてくる。'],
    ['潮の匂い', '写本の題', '9', '地下の石扉——刻印の意味が、少し輪郭を持ち始めた。'],
    ['欠けた一句', '写本の題', '7', '破れた頁の欠落が、写本の題と噛み合う。'],
    ['封じの一句', '真名の断片', '9', 'B2の空気が変わった。石扉が、こちらを覚えた。'],
  ],
};
for (const k in ASSOC_TREE.spots) ASSOC.lod[k] = 0;

// --- UI: ズームUIの復活＋発見語パネル ----------------------------------------
(function () {
  const z = document.getElementById('zoom');
  z.style.display = 'flex';
  document.getElementById('zlvlLbl').textContent = 'しょうてん';
  const panel = document.createElement('div');
  panel.id = 'wordsPanel'; panel.className = 'win';
  panel.style.cssText = 'position:absolute;left:3%;bottom:4%;z-index:6;display:block;'
    + 'max-width:44%;font-size:clamp(9px,2.4vmin,13px);padding:6px 10px;';
  panel.innerHTML = '<span style="color:#ffd97a">発見語</span> <span id="wordsList">—</span>';
  document.getElementById('screen').appendChild(panel);
})();
function _assocUI() {
  const n = document.getElementById('zlvlN');
  if (ASSOC.focus) {
    const cap = 1 + (ASSOC.lod[ASSOC.focus] || 0);
    n.textContent = ASSOC.depth + '/' + cap;
  } else n.textContent = '0';
  const wl = document.getElementById('wordsList');
  wl.textContent = ASSOC.found.length ? ASSOC.found.join('・') : '—';
  document.getElementById('zoomIn').disabled = !_zoomableSpot() && !ASSOC.focus ? true : (ASSOC.focus && ASSOC.depth >= 1 + (ASSOC.lod[ASSOC.focus] || 0));
  document.getElementById('zoomOut').disabled = ASSOC.depth <= 0;
}

// --- 隣接スポットの検出 --------------------------------------------------------
function _zoomableSpot() {
  if (S.scene !== 'map' || !S.map) return null;
  const p = S.player;
  for (const [dx, dy] of [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0]]) {
    const t = (S.map.m[p.y + dy] || [])[p.x + dx];
    if (t && ASSOC_TREE.spots[t] && SPOT[t] && SPOT[t].map === S.mapKey) return { id: t, x: p.x + dx, y: p.y + dy };
  }
  return null;
}

// --- ズーム操作 ----------------------------------------------------------------
function _zoomIn() {
  const cur = ASSOC.focus ? { id: ASSOC.focus } : _zoomableSpot();
  if (!cur) return;
  const cap = 1 + (ASSOC.lod[cur.id] || 0);
  if (ASSOC.depth >= cap) return;
  if (!ASSOC.focus) { const s = _zoomableSpot(); ASSOC.focus = s.id; ASSOC.fx = s.x; ASSOC.fy = s.y; }
  ASSOC.depth++;
  ASSOC.zoomTarget = [1, 2.5, 4.5, 7][ASSOC.depth] || 7;
  // 語の発見（この深度に語があり未発見なら）
  const w = (ASSOC_TREE.spots[ASSOC.focus].words || {})[ASSOC.depth];
  if (w && !ASSOC.found.includes(w)) {
    ASSOC.found.push(w);
    ASSOC.note = '「' + w + '」を見つけた';
    ASSOC.noteT = S.tick;
  }
  _assocUI();
}
function _zoomOut() {
  if (ASSOC.depth <= 0) return;
  ASSOC.depth--;
  ASSOC.zoomTarget = [1, 2.5, 4.5, 7][ASSOC.depth] || 1;
  if (ASSOC.depth === 0) ASSOC.focus = null;
  _assocUI();
}
document.getElementById('zoomIn').addEventListener('click', e => { e.stopPropagation(); _zoomIn(); });
document.getElementById('zoomOut').addEventListener('click', e => { e.stopPropagation(); _zoomOut(); });
addEventListener('keydown', e => {
  if (e.repeat) return;
  if (e.key === '+' || e.key === ';') _zoomIn();
  if (e.key === '-') _zoomOut();
});

// --- 疑似バッチ（30秒周期の共起判定） ------------------------------------------
function _assocBatch() {
  for (const [a, b, target, msg] of ASSOC_TREE.edges) {
    const key = a + '|' + b;
    if (ASSOC.fired.has(key)) continue;
    if (!ASSOC.found.includes(a) || !ASSOC.found.includes(b)) continue;
    ASSOC.fired.add(key);
    ASSOC.lod[target] = (ASSOC.lod[target] || 0) + 1;
    // 対象スポットの位置を全マップから探して波紋を登録
    for (const [mk, rowsName] of [['f1', 'F1'], ['b1', 'B1'], ['b2', 'B2']]) {
      const m = (typeof MAPS !== 'undefined' && MAPS[mk]) ? MAPS[mk].m : null;
      if (!m) continue;
      for (let y = 0; y < m.length; y++) { const x = m[y].indexOf(target); if (x >= 0) ASSOC.ripples.push({ mapKey: mk, tx: x, ty: y, t0: S.tick }); }
    }
    ASSOC.note = msg; ASSOC.noteT = S.tick;
    return;                                    // 1バッチ1エッジ（じわり感を保つ）
  }
}

// --- 注視カード: (spot,深度) ごとにプロシージャル生成してキャッシュ ------------
// フレームバッファ拡大は「移動中の演出」だけに使い、静止時は素材から高精細に再描画する。
// 生成は数百マイクロ秒・キャッシュ済みなら0コスト（=事前用意した高解像度画像と等価）。
const _cardCache = new Map();
function _makeCard(id, depth) {
  const key = id + ':' + depth;
  if (_cardCache.has(key)) return _cardCache.get(key);
  // 1) 素材採取: タイル本来の描画をcv左上で一度実行し16x16を吸い出す
  //    （この後カードが全面を覆うため画面には見えない）
  drawTile(id, 0, 0, 0);
  const src = document.createElement('canvas'); src.width = 16; src.height = 16;
  const sg = src.getContext('2d'); sg.drawImage(cv, 0, 0, 16, 16, 0, 0, 16, 16);
  const px16 = sg.getImageData(0, 0, 16, 16).data;
  // 2) カード本体 256x224
  const c = document.createElement('canvas'); c.width = 256; c.height = 224;
  const q = c.getContext('2d'); q.imageSmoothingEnabled = false;
  q.fillStyle = '#0a0806'; q.fillRect(0, 0, 256, 224);
  let gr = q.createRadialGradient(128, 100, 18, 128, 100, 170);
  gr.addColorStop(0, 'rgba(126,96,54,.4)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  q.fillStyle = gr; q.fillRect(0, 0, 256, 224);
  // 3) ドット絵を整数倍で拡大（にじまない大ドット）。深度で寄りが深くなる
  const K = [0, 7, 9, 11][depth] || 11;
  const w0 = 16 * K, x0 = Math.round(128 - w0 / 2), y0 = Math.round(96 - w0 / 2);
  q.drawImage(src, 0, 0, 16, 16, x0, y0, w0, w0);
  // 4) 高精細層: 1px精度のマイクロディテール（LOD+2の思想。シード決定論）
  //    各ドットのブロック上辺に微光・下辺に微影 → 彫られたような立体ドット
  for (let yy = 0; yy < 16; yy++) for (let xx = 0; xx < 16; xx++) {
    const i4 = (yy * 16 + xx) * 4;
    if (px16[i4 + 3] === 0) continue;
    const lum = px16[i4] * .3 + px16[i4 + 1] * .6 + px16[i4 + 2] * .1;
    if (lum < 8) continue;
    const bx = x0 + xx * K, by = y0 + yy * K;
    q.fillStyle = 'rgba(255,240,210,.10)'; q.fillRect(bx, by, K, 1);
    q.fillStyle = 'rgba(0,0,0,.14)'; q.fillRect(bx, by + K - 1, K, 1);
  }
  //    素材面のヘアライン（木目/石目）と埃 — スポットidシードで決定論
  let rs = (id.charCodeAt(0) * 2654435761 + depth * 97) >>> 0;
  const rnd = () => (rs = (rs * 1664525 + 1013904223) >>> 0) / 4294967296;
  q.save(); q.beginPath(); q.rect(x0, y0, w0, w0); q.clip();
  for (let i = 0; i < 26; i++) {
    const yy = y0 + rnd() * w0, dx = rnd() * 40 - 20;
    q.strokeStyle = rnd() < .5 ? 'rgba(0,0,0,.08)' : 'rgba(255,235,200,.06)';
    q.lineWidth = 1; q.beginPath(); q.moveTo(x0, yy); q.lineTo(x0 + w0, yy + dx * .1); q.stroke();
  }
  for (let i = 0; i < 14; i++) { q.fillStyle = 'rgba(255,240,210,' + (.05 + rnd() * .08).toFixed(3) + ')'; q.fillRect(x0 + rnd() * w0, y0 + rnd() * w0, 1, 1); }
  q.restore();
  //    枠と名札
  q.strokeStyle = 'rgba(200,168,74,.55)'; q.strokeRect(x0 - 2.5, y0 - 2.5, w0 + 5, w0 + 5);
  q.font = '10px DotGothic16, monospace'; q.textAlign = 'center';
  q.fillStyle = 'rgba(255,232,160,.85)'; q.fillText(SPOT[id].name, 128, y0 - 8 < 12 ? 12 : y0 - 8);
  // 5) 深度の語: 刻印（彫りの影 + 金の面）
  const w = (ASSOC_TREE.spots[id].words || {})[depth];
  if (w) {
    q.font = 'bold 15px DotGothic16, monospace';
    const tw = q.measureText(w).width + 22;
    q.fillStyle = 'rgba(8,6,3,.85)'; q.fillRect(128 - tw / 2, 190, tw, 22);
    q.strokeStyle = 'rgba(200,168,74,.9)'; q.strokeRect(128 - tw / 2 + .5, 190.5, tw - 1, 21);
    q.fillStyle = 'rgba(30,20,6,.9)'; q.fillText(w, 129, 206.5);
    q.fillStyle = '#ffe8a0'; q.fillText(w, 128, 206);
  }
  _cardCache.set(key, c);
  return c;
}

// --- 描画: 走行ズーム→カードへのクロスフェード・波紋・通知 --------------------
const _Zcv = (() => { const c = document.createElement('canvas'); c.width = 256; c.height = 224; return c; })();
const _Zg = _Zcv.getContext('2d');
function _spotScreen() {
  return [ASSOC.fx * TILE - Math.round(S.cam.x) + 8, ASSOC.fy * TILE - Math.round(S.cam.y) + 8];
}
function _assocDraw() {
  // 波紋（対象スポットから拡がる輪＋灯りの一時ブースト感）
  const now = S.tick;
  ASSOC.ripples = ASSOC.ripples.filter(r => now - r.t0 < 150);
  for (const r of ASSOC.ripples) {
    if (r.mapKey !== S.mapKey) continue;
    const sx = r.tx * TILE - Math.round(S.cam.x) + 8, sy = r.ty * TILE - Math.round(S.cam.y) + 8;
    const t = (now - r.t0) / 150, rad = 6 + t * 90;
    g.save(); g.globalCompositeOperation = 'lighter';
    g.strokeStyle = 'rgba(255,220,150,' + (0.5 * (1 - t)).toFixed(3) + ')';
    g.lineWidth = 2; g.beginPath(); g.arc(sx, sy, rad, 0, 7); g.stroke();
    g.strokeStyle = 'rgba(255,220,150,' + (0.25 * (1 - t)).toFixed(3) + ')';
    g.beginPath(); g.arc(sx, sy, rad * .6, 0, 7); g.stroke();
    g.restore();
  }
  // ズーム: 走行中はフレーム拡大（移動の演出）、到達に近づくと高精細カードへクロスフェード
  ASSOC.zoom += (ASSOC.zoomTarget - ASSOC.zoom) * 0.14;
  if (ASSOC.zoom > 1.01 && ASSOC.focus) {
    const [sx, sy] = _spotScreen();
    _Zg.clearRect(0, 0, 256, 224); _Zg.drawImage(cv, 0, 0);
    g.save();
    g.imageSmoothingEnabled = false;
    g.fillStyle = '#000'; g.fillRect(0, 0, 256, 224);
    g.translate(128, 100);
    g.scale(ASSOC.zoom, ASSOC.zoom);
    g.translate(-sx, -sy);
    g.drawImage(_Zcv, 0, 0);
    g.restore();
    // カード合成: ズーム進捗 55%→100% でフェードイン（差し替えの継ぎ目を隠す）
    if (ASSOC.depth > 0) {
      const span = Math.max(ASSOC.zoomTarget - 1, .01);
      const prog = Math.max(0, Math.min(1, (ASSOC.zoom - 1) / span));
      const a = Math.max(0, Math.min(1, (prog - .55) / .35));
      if (a > 0) {
        const card = _makeCard(ASSOC.focus, ASSOC.depth);
        g.save(); g.globalAlpha = a * a * (3 - 2 * a);   // smoothstep
        g.drawImage(card, 0, 0); g.restore();
      }
    }
  }
  // 通知テキスト（数秒で消える）
  if (ASSOC.note && now - (ASSOC.noteT || 0) < 260) {
    g.save();
    const a = Math.min(1, (260 - (now - ASSOC.noteT)) / 60);
    g.font = '9px DotGothic16, monospace'; g.textAlign = 'center';
    g.fillStyle = 'rgba(6,8,16,' + (0.8 * a).toFixed(2) + ')'; g.fillRect(28, 18, 200, 14);
    g.fillStyle = 'rgba(255,232,160,' + a.toFixed(2) + ')'; g.fillText(ASSOC.note, 128, 28);
    g.restore();
  } else if (ASSOC.note && now - ASSOC.noteT >= 260) ASSOC.note = '';
}

// --- 灯りのLOD連動: LODが上がったスポットは常時明るく ---------------------------
const _lightsBase = FXA.lights.bind(FXA);
FXA.lights = function () {
  const L = _lightsBase();
  if (S.scene !== 'map' || !S.map) return L;
  const cx = Math.round(S.cam.x), cy = Math.round(S.cam.y);
  for (const id in ASSOC.lod) {
    const lv = ASSOC.lod[id]; if (!lv || SPOT[id].map !== S.mapKey) continue;
    const m = S.map.m;
    for (let y = 0; y < m.length; y++) {
      const x = m[y].indexOf(id); if (x < 0) continue;
      const sx = x * TILE - cx + 8, sy = y * TILE - cy + 8;
      for (const l of L) if (Math.abs(l.x - sx) < 9 && Math.abs(l.y - sy) < 9) { l.r *= 1 + .3 * lv; l.core = Math.min(1, l.core + .18 * lv); }
    }
  }
  return L;
};

// --- draw / loop への接続（移動はズーム中は無効） -------------------------------
const _assocBaseDraw = draw;
draw = function () {
  _assocBaseDraw();
  if (S.scene !== 'battle' && S.scene !== 'title' && S.map) _assocDraw();
  if (S.scene === 'map' && S.tick - ASSOC.lastBatch >= ASSOC.batchEvery) { ASSOC.lastBatch = S.tick; _assocBatch(); }
  if ((S.tick & 15) === 0) _assocUI();
};
const _tryMoveOrig = tryMove;
tryMove = function (dir) { if (ASSOC.depth > 0) return; _tryMoveOrig(dir); };
// ============================== ASSOC層ここまで ================================
