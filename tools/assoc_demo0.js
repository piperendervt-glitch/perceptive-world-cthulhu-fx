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
  // 画面レイアウト定数（キャンバス座標）。帯が重ならないよう縦に住み分ける:
  //   HUD(DOM,上端) / 名札 y4-26 / 通知 y36-52 / シーン本体 / 刻印語 y168-190 / 発見語(DOM,下端)
  ui: { nameY: 16, noteY: 40, wordY: 168 },
  lastMapKey: '', mapBannerT: -9999,
  grewUnseen: {},                             // LODが上がったがまだ覗いていないスポット
  focusWord: null,                            // 焦点語: いま追いかけている語（バッチが優先する）
  judge: 'stub',                              // 判定モード: 'off' | 'stub' | 'llm'
  judgeUrl: 'http://127.0.0.1:8787',          // サイドカー（Demo 2）
  llmPending: false, llmDown: false,          // LLM往復中フラグ / 直近の接続失敗
  devLog: [],                                 // 開発者向け: 判定の採否履歴（直近20件）
  pendingMemos: [],                           // 周回ヒントメモの配達キュー
};
ASSOC.meta = Object.assign({ loop: 0, mad: 0, seal: 0, hintsSeen: 0 }, _metaLoad());
// MP: 忘却魔法の代価として、初期値から既に欠けている（プレイヤーはこれが初期値だと思う）
if (S.mp === undefined) { S.mpMax = 12; S.mp = 8; }
const _updateHudOrig = updateHud;
updateHud = function () {
  _updateHudOrig();
  const el = document.getElementById('prepN');
  if (el && S.mp !== undefined) el.textContent += ` ／ MP ${S.mp}/${S.mpMax}`;
};
updateHud();
// 忘却の幕間: 狂気の結末で周回メタを刻み、結末画面に忘却の一文を添える
const _endGameOrig = endGame;
endGame = function (key) {
  if (key === 'mad' && !ASSOC._looped) {
    ASSOC._looped = true;
    ASSOC.meta.mad++; ASSOC.meta.loop++;
    // 何を読んで堕ちたかを記録（次周のメモが「どの行動が心を削るか」を教える材料になる）
    const dws = ASSOC.found.filter(w2 => _kindOf(w2) === 'd');
    if (dws.length) ASSOC.meta.lastBadCause = dws[dws.length - 1];
    _metaSave();
    // 忘却の幕間: 結末文へ差し込む（裏設定——忘却魔法の発動）
    if (typeof ENDINGS !== 'undefined' && ENDINGS.mad && !ENDINGS.mad._loopPatched) {
      ENDINGS.mad._loopPatched = true;
      ENDINGS.mad.sub += '　……最後の正気で、Hは禁書のあの頁を開く。忘れることで、元に戻る魔法。'
        + '視界が白む。何かを手放した感触だけが残り——そして朝、Hは初めて図書館の扉をくぐる。';
    }
  }
  _endGameOrig(key);
};
function _devLog(entry) { entry.tick = S.tick; ASSOC.devLog.push(entry); if (ASSOC.devLog.length > 20) ASSOC.devLog.shift(); }
const ASSOC_MAP_NAMES = { f1: '一階 閲覧室', b1: '地下一階 閉架書庫', b2: '地下二階' };

// --- 連想ミニツリー（ハードコード・Demo 0用） --------------------------------
// spots: スポットid → 深度ごとの隠し語（depth1 は素で見える。depth2+ はLODが必要）
// edges: [語A, 語B, 対象スポット, 通知文]  … 両方発見済みで発火し対象LOD+1
// ============ ループ構造（v4骨格）: 周回メタ状態・忘却幕間・ヒントメモ ============
const ASSOC_META_KEY = 'pwcAssocLoop';
function _metaLoad() { try { return JSON.parse((typeof localStorage !== 'undefined' && localStorage.getItem(ASSOC_META_KEY)) || '{}'); } catch (e) { return {}; } }
function _metaSave() { try { if (typeof localStorage !== 'undefined') localStorage.setItem(ASSOC_META_KEY, JSON.stringify(ASSOC.meta)); } catch (e) { } }
// ヒント: バッドエンド（狂気）の累計 1/3/5/7/9 回で段階解禁（ユーザー確定仕様）
const ASSOC_HINTS = [
  { at: 1, text: '床にメモが落ちている。見覚えのない、急いた筆跡——\n「読みすぎるな。頁の奥の、彼らについての記述。あれを読むたび、心が減る。」' },
  { at: 3, text: '棚の隙間にメモ。同じ筆跡だ——\n「欠けた一句。写せなかった頁。栓はまだ作れる。読まずに、集めろ。」' },
  { at: 5, text: '書見台の下にメモ。少し、自分の字に似ている気がする。悪戯だろうか——\n「石扉は蓋だ。開けるな。刻め。」' },
  { at: 7, text: 'メモ。この字に見覚えがある。認めたくないだけで——\n「この字に見覚えがあるか。私にはある。認めたくないだけだ。」' },
  { at: 9, text: '几帳面に折られたメモ。もう、疑いようがない——\n「封じても、また此処に立っている。なら、出口は封印の外だ。探せ。書庫は、まだ全部を見せていない。」' },
];
function _hintsUnlocked(madCount) { return ASSOC_HINTS.filter(h => madCount >= h.at).length; }
function _deliverMemos() {
  // 新しい周回の開始時、未読の解禁ヒントを一枚ずつ物語チャンネルで届ける。
  // 加えて、直前のバッドエンドの原因語があれば小ヒントとして添える（バッドエンドを
  // 重ねるほど「どの行動が心を削るか」が分かっていく——ユーザー確定仕様）
  ASSOC.pendingMemos = ASSOC.pendingMemos || [];
  if (ASSOC.meta.lastBadCause) {
    ASSOC.pendingMemos.push('挟まれていた紙片——\n「『' + ASSOC.meta.lastBadCause + '』。それを読んだ夜は、帰れなかった。」');
    ASSOC.meta.lastBadCause = null;
  }
  const un = _hintsUnlocked(ASSOC.meta.mad);
  if (un > ASSOC.meta.hintsSeen) {
    ASSOC.pendingMemos.push(...ASSOC_HINTS.slice(ASSOC.meta.hintsSeen, un).map(h => h.text));
    ASSOC.meta.hintsSeen = un;
  }
  _metaSave();
}
const ASSOC_KIND = {};                        // 語 → 系統 n=通常 s=封印 d=危険 h=隠し
const ASSOC_FTEXT = {};                       // 語 → 発見文（調査の流れに続く一文）
const ASSOC_REQ = {};                         // 語 → 進行条件 'flag:x'|'clue:x'|'used:x'
const ASSOC_GATE = {};                        // 語 → 条件未達時のゲート文
const _kindOf = w => ASSOC_KIND[w] || 'n';
function _reqMet(w) {
  const r = ASSOC_REQ[w]; if (!r) return true;
  const i = r.indexOf(':'), k = r.slice(0, i), v = r.slice(i + 1);
  if (k === 'flag') return S.flags.has(v);
  if (k === 'clue') return S.clues.has(v);
  if (k === 'used') return S.used.has(v);
  return true;
}
const ASSOC_TREE = (typeof ASSOC_TREE_DATA !== 'undefined') ? (function () {
  // ビルド注入されたツリー（design/assoc-tree-stacks.yaml → tree_compile.py → JSON）
  const t = { spots: {}, edges: ASSOC_TREE_DATA.edges };
  for (const id in ASSOC_TREE_DATA.spots) {
    const src2 = ASSOC_TREE_DATA.spots[id].words || {}, ws = {};
    for (const d in src2) { ws[d] = src2[d].t; ASSOC_KIND[src2[d].t] = src2[d].k;
      if (src2[d].f) ASSOC_FTEXT[src2[d].t] = src2[d].f;
      if (src2[d].req) ASSOC_REQ[src2[d].t] = src2[d].req;
      if (src2[d].gf) ASSOC_GATE[src2[d].t] = src2[d].gf; }
    t.spots[id] = { words: ws };
  }
  return t;
})() : {
  // テストフィクスチャ: ミニツリー（機構テストはこちらで回る。恒久保存）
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
    ['欠けた一句', 'увは 読めない', '9', '欠けた一句が、読めない刻印の欠落とぴたりと重なった。'],
    ['封じの一句', '真名の断片', '9', 'B2の空気が変わった。石扉が、こちらを覚えた。'],
  ],
};
for (const k in ASSOC_TREE.spots) ASSOC.lod[k] = 0;

// --- UI: ズームUIの復活＋発見語パネル ----------------------------------------
(function () {
  // デバッグボタン（FX/DoF）を左側HUD直下へ移動（右上のしょうてん窓との被りを解消）
  const fb = document.getElementById('fxBtn'), db = document.getElementById('dofBtn');
  if (fb) { fb.style.right = 'auto'; fb.style.left = '3%'; fb.style.top = '14%'; }
  if (db) { db.style.right = 'auto'; db.style.left = '3%'; db.style.top = '19.5%'; }
  const jb = document.createElement('button');
  jb.id = 'judgeBtn'; jb.textContent = '判定:スタブ';
  jb.style.cssText = 'position:absolute;left:3%;top:25%;z-index:40;font:inherit;font-size:10px;'
    + 'padding:3px 8px;background:rgba(20,30,60,.85);color:#cfe0ff;border:1px solid #4a5a8a;border-radius:4px;cursor:pointer;';
  jb.addEventListener('click', e => {
    e.stopPropagation();
    ASSOC.judge = ASSOC.judge === 'stub' ? 'llm' : (ASSOC.judge === 'llm' ? 'off' : 'stub');
    ASSOC.llmDown = false; _assocUI();
  });
  document.getElementById('screen').appendChild(jb);
  const z = document.getElementById('zoom');
  z.style.display = 'flex';
  document.getElementById('zlvlLbl').textContent = 'しょうてん';
  const ah = document.createElement('div');
  ah.id = 'actHint'; ah.className = 'win';
  ah.style.cssText = 'position:absolute;right:3%;top:24%;z-index:6;display:none;'
    + 'font-size:clamp(9px,2.2vmin,12px);padding:4px 8px;color:#cfd8f0;';
  ah.innerHTML = '<span style="color:#ffd97a">＋ / Z</span> 注視して調べる';
  document.getElementById('screen').appendChild(ah);
  const panel = document.createElement('div');
  panel.id = 'wordsPanel'; panel.className = 'win';
  panel.style.cssText = 'position:absolute;left:3%;bottom:4%;z-index:6;display:block;'
    + 'max-width:52%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:clamp(9px,2.4vmin,13px);padding:6px 10px;';
  panel.innerHTML = '<span style="color:#ffd97a">発見語</span> <span id="wordsList">—</span>';
  document.getElementById('screen').appendChild(panel);
})();
// --- 開発者グラフ: 連想ツリーの構造と状態をライブ表示（プレイヤー向けではない） ----
// ノードリンク図: 左列=語 / 右列=場所(LODゲージ) / 語ペアは結節点で束ねて対象へ矢印。
// 色の意味: 金=発火済み / 明滅=発火可能 / 淡=未成立 / 紫=LLM生成 / 青=共鳴 / ◎=焦点語
(function () {
  const gb = document.createElement('button');
  gb.id = 'graphBtn'; gb.textContent = 'グラフ';
  gb.style.cssText = 'position:absolute;left:3%;top:30.5%;z-index:40;font:inherit;font-size:10px;'
    + 'padding:3px 8px;background:rgba(20,30,60,.85);color:#cfe0ff;border:1px solid #4a5a8a;border-radius:4px;cursor:pointer;';
  const gw = document.createElement('div');
  gw.id = 'graphWin'; gw.className = 'win';
  gw.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:31;'
    + 'display:none;padding:8px;';
  // 注意: ベースCSSの canvas{position:absolute;inset:0;width:100%;height:100%} を
  // インラインで打ち消す（打ち消さないと親窓が潰れ、canvasが薄片になる）
  gw.innerHTML = '<canvas id="graphCv" width="620" height="470" '
    + 'style="position:static;inset:auto;display:block;width:min(84vmin,620px);height:auto;image-rendering:auto"></canvas>';
  document.getElementById('screen').appendChild(gb);
  document.getElementById('screen').appendChild(gw);
  let timer = null;
  const toggle = () => {
    const on = gw.style.display === 'none';
    gw.style.display = on ? 'block' : 'none';
    if (on) { _graphDraw(); timer = setInterval(_graphDraw, 400); }
    else if (timer) { clearInterval(timer); timer = null; }
  };
  gb.addEventListener('click', e => { e.stopPropagation(); toggle(); });
  addEventListener('keydown', e => { if ((e.key === 'g' || e.key === 'G') && !e.repeat) toggle(); });
})();
// 到達可能性チェッカ: 著述ツリーのみで（LLMなしで）各語が取得可能かを固定点計算する。
// 「取得に自分自身が要る」等の循環・孤立をコンテンツバグとして検出する（Demo 3 著述検証層の原型）
function _treeReachability(tree) {
  const lod = {}; for (const id in tree.spots) lod[id] = 0;
  const wordAt = [];
  for (const id in tree.spots) { const ws = tree.spots[id].words || {}; for (const d in ws) wordAt.push({ w: ws[d], spot: id, d: +d }); }
  const words = new Set(), firedK = new Set();
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of wordAt) if (!words.has(e.w) && e.d <= 1 + (lod[e.spot] || 0)) { words.add(e.w); changed = true; }
    for (const [a, b, t] of tree.edges) {
      const k = a + '|' + b;
      if (firedK.has(k)) continue;
      if (!words.has(a) || !words.has(b)) continue;
      firedK.add(k); lod[t] = Math.min(3, (lod[t] || 0) + 1); changed = true;
    }
  }
  const all = wordAt.map(e => e.w);
  return { reachable: words, unreachable: all.filter(w2 => !words.has(w2)), lod };
}

function _authoredKeySet() {
  const s = new Set();
  for (const [a, b] of ASSOC_TREE.edges) { s.add(a + '|' + b); s.add(b + '|' + a); }
  return s;
}
function _graphDraw() {
  const cv2 = document.getElementById('graphCv'); if (!cv2) return;
  const q = cv2.getContext('2d');
  q.fillStyle = '#0a0e1a'; q.fillRect(0, 0, 620, 470);
  q.font = '11px DotGothic16, monospace';
  const reso = _resonantSpots();
  const unreach = new Set(_treeReachability(ASSOC_TREE).unreachable);
  // --- レイアウト: フロア3列 × スポット箱（語を深度順に内包） ---
  const COLS = { f1: 16, b1: 222, b2: 428 }, BW = 186;
  const colY = { f1: 26, b1: 26, b2: 26 };
  const wpos = {};                                       // 語 → {x,y}（エッジ端点）
  const bpos = {};                                       // スポット → {x,y}（箱ヘッダ）
  const spotIds = Object.keys(SPOT).sort((a, b) => (SPOT[a].map + a).localeCompare(SPOT[b].map + b));
  for (const id of spotIds) {
    const mp = SPOT[id].map, bx = COLS[mp], by = colY[mp];
    const ws = ASSOC_TREE.spots[id] ? ASSOC_TREE.spots[id].words || {} : {};
    const depths = Object.keys(ws).map(Number).sort((a, b) => a - b);
    const bh = 17 + depths.length * 13 + (depths.length ? 3 : 0);
    bpos[id] = { x: bx, y: by };
    // 箱
    q.fillStyle = 'rgba(18,24,44,.9)'; q.fillRect(bx, by, BW, bh);
    q.strokeStyle = reso.has(id) ? 'rgba(120,170,255,.95)' : 'rgba(70,80,120,.8)';
    q.lineWidth = reso.has(id) ? 1.6 : 1;
    q.strokeRect(bx + .5, by + .5, BW - 1, bh - 1);
    // ヘッダ: 名前 + LODゲージ（●=現LOD）。金=未確認の成長
    const lv = ASSOC.lod[id] || 0;
    q.fillStyle = ASSOC.grewUnseen[id] ? '#ffd97a' : '#cfd4e8';
    q.fillText(SPOT[id].name, bx + 5, by + 12);
    for (let k = 0; k < 3; k++) {
      q.fillStyle = k < lv ? '#ffc860' : '#3a4160';
      q.beginPath(); q.arc(bx + BW - 34 + k * 10, by + 8, 3, 0, 7); q.fill();
    }
    // 内包語: 深度バッジ付き。取得可能水面 = 深度 <= 1+LOD
    depths.forEach((d, i) => {
      const wname = ws[d], y = by + 25 + i * 13;
      const reachable = d <= 1 + lv, found = ASSOC.found.includes(wname);
      wpos[wname] = { x: bx + 10, y };
      const dead = unreach.has(wname);
      q.fillStyle = dead ? '#e06868' : (found ? '#ffe8a0' : (reachable ? '#aeb6d6' : '#4a5170'));
      const badge = ['', '①', '②', '③', '④'][d] || d;
      q.fillText((ASSOC.focusWord === wname ? '◎' : '') + badge + wname
        + (dead ? ' ✖' : (found ? ' ✓' : (reachable ? '' : ' …'))), bx + 10, y);
    });
    colY[mp] += bh + 8;
  }
  // --- エッジ: 語×語 → 結節点 → 対象箱ヘッダへ矢印 ---
  const drawEdge = (a, b, target, state, llm) => {
    const pa = wpos[a], pb = wpos[b], pt = bpos[target];
    if (!pa || !pb || !pt) return;
    const jx = (pa.x + pb.x) / 2 + 46, jy = (pa.y + pb.y) / 2 - 4;
    const col = llm ? (state === 'fired' ? 'rgba(200,140,255,.95)' : 'rgba(200,140,255,.4)')
      : state === 'fired' ? 'rgba(255,200,110,.9)'
      : state === 'ready' ? 'rgba(255,240,180,' + (.5 + .4 * Math.sin(S.tick * .1)).toFixed(2) + ')'
      : 'rgba(120,130,160,.28)';
    q.strokeStyle = col; q.lineWidth = state === 'fired' ? 1.6 : 1;
    q.setLineDash(state === 'idle' ? [3, 3] : []);
    q.beginPath();
    q.moveTo(pa.x + 62, pa.y - 4); q.lineTo(jx, jy);
    q.moveTo(pb.x + 62, pb.y - 4); q.lineTo(jx, jy);
    q.lineTo(pt.x + (pt.x > jx ? -2 : BW + 2), pt.y + 8);
    q.stroke(); q.setLineDash([]);
    q.fillStyle = col;
    q.beginPath(); q.arc(jx, jy, 2.5, 0, 7); q.fill();
    const ax = pt.x + (pt.x > jx ? -2 : BW + 2), dir = pt.x > jx ? 1 : -1;
    q.beginPath(); q.moveTo(ax, pt.y + 8);
    q.lineTo(ax - 7 * dir, pt.y + 4); q.lineTo(ax - 7 * dir, pt.y + 12); q.closePath(); q.fill();
  };
  for (const [a, b, target] of ASSOC_TREE.edges) {
    const state = _edgeFired(a, b) ? 'fired'
      : (ASSOC.found.includes(a) && ASSOC.found.includes(b)) ? 'ready' : 'idle';
    drawEdge(a, b, target, state, false);
  }
  const authored = _authoredKeySet();
  for (const k of ASSOC.fired) {
    if (authored.has(k)) continue;
    const [a, b] = k.split('|');
    const rec = ASSOC.devLog.find(e => e.a === a && e.b === b && e.ok);
    if (rec) drawEdge(a, b, rec.target, 'fired', true);
  }
  // --- 判定ログ（直近5件） ---
  q.fillStyle = '#8a93b8';
  q.fillText(`周回 ${ASSOC.meta.loop} ／ 狂気 ${ASSOC.meta.mad} ／ 封印 ${ASSOC.meta.seal} ／ ヒント ${ASSOC.meta.hintsSeen}/5`, 400, 384);
  q.fillText('判定ログ（新しい順）:', 12, 384);
  ASSOC.devLog.slice(-5).reverse().forEach((e, i) => {
    q.fillStyle = e.ok ? (e.src === 'llm' ? '#c88cff' : '#ffc860') : '#e07070';
    const txt = e.ok ? `[${e.src}] ${e.a}×${e.b} → ${SPOT[e.target] ? SPOT[e.target].name : e.target}`
      : `[${e.src}] 却下: ${e.reason}` + (e.a ? ` (${e.a}×${e.b}→${e.target})` : '');
    q.fillText(txt.slice(0, 70), 12, 400 + i * 13);
  });
  q.fillStyle = '#6a7390';
  q.fillText('箱=場所(●=LOD) 語:金✓=発見済 白=取得可能圏 暗…=まだ届かない 赤✖=著述ツリーで到達不能(要修正)', 12, 452);
  q.fillText('線: 金=著述発火 紫=LLM生成 明滅=発火可能 破線=未成立 青枠=共鳴 ◎=焦点語', 12, 464);
}

// --- 発見語オーバーレイ: 全リスト表示・焦点語の選択・セーブ/ロード -------------
(function () {
  const ov = document.createElement('div');
  ov.id = 'wordsOverlay'; ov.className = 'win';
  ov.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:30;'
    + 'display:none;min-width:56%;max-width:82%;max-height:70%;overflow:auto;padding:10px 14px;'
    + 'font-size:clamp(10px,2.6vmin,14px);';
  ov.innerHTML = '<div style="color:#ffd97a;margin-bottom:2px">発見語 — タップで焦点語◎を切替</div>'
    + '<div style="color:#9ab;font-size:.85em;margin-bottom:6px">焦点語に関係する場所は青く共鳴し、連想はその語から優先して結ばれる</div>'
    + '<div id="wordsAll" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px"></div>'
    + '<div style="display:flex;gap:8px;flex-wrap:wrap">'
    + '<button id="assocSaveBtn" class="zb" style="position:static">セーブ(書出)</button>'
    + '<button id="assocLoadBtn" class="zb" style="position:static">ロード(読込)</button>'
    + '<button id="wordsClose" class="zb" style="position:static">閉じる</button></div>'
    + '<input id="assocLoadFile" type="file" accept=".json,application/json" style="display:none">';
  document.getElementById('screen').appendChild(ov);
  document.getElementById('wordsClose').addEventListener('click', e => { e.stopPropagation(); ov.style.display = 'none'; });
  document.getElementById('wordsPanel').style.cursor = 'pointer';
  document.getElementById('wordsPanel').addEventListener('click', e => { e.stopPropagation(); _wordsOverlayOpen(); });
  document.getElementById('assocSaveBtn').addEventListener('click', e => { e.stopPropagation(); _assocExport(); });
  document.getElementById('assocLoadBtn').addEventListener('click', e => { e.stopPropagation(); document.getElementById('assocLoadFile').click(); });
  document.getElementById('assocLoadFile').addEventListener('change', ev => {
    const f = ev.target.files && ev.target.files[0]; if (!f) return;
    const rd = new FileReader();
    rd.onload = () => { try { _assocImport(String(rd.result)); ov.style.display = 'none'; } catch (err) { ASSOC.note = 'ロード失敗: 形式が不正'; ASSOC.noteT = S.tick; } };
    rd.readAsText(f); ev.target.value = '';
  });
})();
function _wordsOverlayOpen() {
  const box = document.getElementById('wordsAll');
  box.innerHTML = '';
  if (!ASSOC.found.length) box.textContent = '（まだ何も見つけていない）';
  for (const w of ASSOC.found) {
    const b = document.createElement('button');
    b.className = 'zb'; b.style.position = 'static';
    b.textContent = (ASSOC.focusWord === w ? '◎ ' : '') + w;
    if (ASSOC.focusWord === w) b.style.borderColor = '#ffd97a';
    b.addEventListener('click', e => {
      e.stopPropagation();
      ASSOC.focusWord = (ASSOC.focusWord === w) ? null : w;
      if (ASSOC.focusWord) { ASSOC.note = '「' + w + '」を心に留めた——関係のある場所が応える'; ASSOC.noteT = S.tick; }
      _wordsOverlayOpen(); _assocUI();
    });
    box.appendChild(b);
  }
  document.getElementById('wordsOverlay').style.display = 'block';
}

// --- セーブ/ロード（JSON・単一HTML流儀） --------------------------------------
function _assocSaveData() {
  return JSON.stringify({
    v: 1, when: Date.now(),
    game: {
      mapKey: S.mapKey, px: S.player.x, py: S.player.y, dir: S.player.dir,
      hp: S.hp, hpMax: S.hpMax, san: S.san, sanStart: S.sanStart, mythos: S.mythos,
      sanLostTotal: S.sanLostTotal, indefinite: S.indefinite, shaken: S.shaken,
      time: S.time, timeMax: S.timeMax,
      clues: [...S.clues], flags: [...S.flags], used: [...S.used],
    },
    assoc: {
      found: [...ASSOC.found], lod: { ...ASSOC.lod }, fired: [...ASSOC.fired],
      grewUnseen: { ...ASSOC.grewUnseen }, focusWord: ASSOC.focusWord, judge: ASSOC.judge,
      sealReady: !!ASSOC.sealReady, endingSeen: ASSOC.endingSeen || null,
    },
  });
}
function _assocApply(d) {
  if (!d || d.v !== 1 || !d.game || !d.assoc) throw new Error('bad save');
  const gm = d.game;
  S.hp = gm.hp; S.hpMax = gm.hpMax; S.san = gm.san; S.sanStart = gm.sanStart;
  S.mythos = gm.mythos; S.sanLostTotal = gm.sanLostTotal; S.indefinite = !!gm.indefinite;
  S.shaken = gm.shaken; S.time = gm.time; S.timeMax = gm.timeMax;
  S.clues = new Set(gm.clues); S.flags = new Set(gm.flags); S.used = new Set(gm.used);
  ASSOC.found = [...d.assoc.found]; ASSOC.lod = { ...d.assoc.lod };
  ASSOC.fired = new Set(d.assoc.fired); ASSOC.grewUnseen = { ...d.assoc.grewUnseen };
  ASSOC.focusWord = d.assoc.focusWord || null;
  if (d.assoc.judge) ASSOC.judge = d.assoc.judge;
  ASSOC.sealReady = !!d.assoc.sealReady; ASSOC.endingSeen = d.assoc.endingSeen || null;
  ASSOC.ending = null; ASSOC.endingAt = 0;
  _resetZoom(); ASSOC.ripples.length = 0; ASSOC.note = ''; ASSOC.notePair = '';
  _cardCache.clear();                          // LOD変化でシーンが変わり得るため作り直し
  loadMap(gm.mapKey, gm.px, gm.py, gm.dir || 'down');
  S.scene = 'map';
  ASSOC.lastBatch = S.tick; ASSOC.lastMapKey = S.mapKey; ASSOC.mapBannerT = -9999;
  _assocUI();
}
function _assocExport() {
  const blob = new Blob([_assocSaveData()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'stacks-assoc-save.json';
  a.click(); URL.revokeObjectURL(a.href);
  ASSOC.note = 'セーブを書き出した'; ASSOC.noteT = S.tick;
}
function _assocImport(json) { _assocApply(JSON.parse(json)); ASSOC.note = 'ロードした'; ASSOC.noteT = S.tick; }

function _assocUI() {
  const panel = document.getElementById('wordsPanel');
  if (panel) panel.style.display = S.scene === 'battle' ? 'none' : 'block';
  const jb = document.getElementById('judgeBtn');
  if (jb) jb.textContent = ASSOC.judge === 'off' ? '判定:OFF'
    : (ASSOC.judge === 'stub' ? '判定:スタブ' : (ASSOC.llmDown ? '判定:LLM(切断→スタブ)' : '判定:LLM'));
  const n = document.getElementById('zlvlN');
  const ah = document.getElementById('actHint');
  if (ah) ah.style.display = (S.scene === 'map' && !ASSOC.focus && _zoomableSpot()) ? 'block' : 'none';
  if (ASSOC.focus) {
    n.textContent = ASSOC.depth + '/' + _zoomCap(ASSOC.focus);
  } else {
    const adj = _zoomableSpot();
    n.textContent = adj ? (adj.id === '@foe' ? '敵' : SPOT[adj.id].name) : '—';
  }
  const wl = document.getElementById('wordsList');
  if (!ASSOC.found.length) wl.textContent = '—';
  else {
    const tail = ASSOC.found.slice(-3).join('・');
    const fw = ASSOC.focusWord ? '◎' + ASSOC.focusWord + '｜' : '';
    wl.textContent = fw + (ASSOC.found.length > 3 ? '(' + ASSOC.found.length + ') …' : '') + tail;
  }
  document.getElementById('zoomIn').disabled = !_zoomableSpot() && !ASSOC.focus ? true : (ASSOC.focus && ASSOC.depth >= _zoomCap(ASSOC.focus));
  document.getElementById('zoomOut').disabled = ASSOC.depth <= 0;
}

// --- 隣接スポットの検出 --------------------------------------------------------
function _zoomCap(id) { return id === '@foe' ? 2 : 1 + (ASSOC.lod[id] || 0); }
function _resetZoom() {
  ASSOC.depth = 0; ASSOC.focus = null; ASSOC.zoom = 1; ASSOC.zoomTarget = 1;
  const fz = document.getElementById('foes'); if (fz) fz.style.visibility = '';
  _assocUI();
}
function _zoomableSpot() {
  if (S.scene === 'battle') {
    return (typeof B !== 'undefined' && B && B.foes[0] && B.foes[0].alive) ? { id: '@foe' } : null;
  }
  if (S.scene !== 'map' || !S.map) return null;
  const p = S.player;
  for (const [dx, dy] of [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0]]) {
    const t = (S.map.m[p.y + dy] || [])[p.x + dx];
    if (t && SPOT[t] && SPOT[t].map === S.mapKey) return { id: t, x: p.x + dx, y: p.y + dy };
  }
  return null;
}

// --- ズーム操作 ----------------------------------------------------------------
function _zoomIn() {
  const cur = ASSOC.focus ? { id: ASSOC.focus } : _zoomableSpot();
  if (!cur) return;
  const cap = _zoomCap(cur.id);
  if (ASSOC.depth >= cap) return;
  if (!ASSOC.focus) {
    const s = _zoomableSpot(); ASSOC.focus = s.id;
    if (s.id === '@foe') { const fz = document.getElementById('foes'); if (fz) fz.style.visibility = 'hidden'; }
    else { ASSOC.fx = s.x; ASSOC.fy = s.y; }
  }
  ASSOC.depth++;
  // ── システム統一: 注視が「調べる」の唯一の入口 ──
  // 深度1到達で従来のZ調べ（物語イベント・SANチェック・手掛かり）を自動実行する。
  // 例外: 最奥'B' は investigate が最終決戦(finale)のため、観察(注視)と決着(Z)を分ける。
  if (ASSOC.depth === 1 && ASSOC.focus !== '@foe' && ASSOC.focus !== 'B'
      && S.scene === 'map' && !S.used.has(ASSOC.focus) && typeof investigate === 'function') {
    investigate(ASSOC.focus);
  }
  if (ASSOC.sealReady && ASSOC.focus === '9' && !ASSOC.ending && !ASSOC.endingAt) {
    ASSOC.endingAt = S.tick + 90; ASSOC.endingType = 'seal';
  }
  delete ASSOC.grewUnseen[ASSOC.focus];       // 覗いた時点で「未確認の成長」は鎮まる
  ASSOC.zoomTarget = [1, 2.5, 4.5, 7][ASSOC.depth] || 7;
  // 語の発見（この深度に語があり未発見なら。敵にはない）
  const w = ASSOC.focus === '@foe' ? null : ((ASSOC_TREE.spots[ASSOC.focus] || {}).words || {})[ASSOC.depth];
  if (w && !ASSOC.found.includes(w) && !_reqMet(w)) {
    // ゲーム進行条件が未達: 語は取得できない。閉ざされている理由を一度だけ物語で示す
    if (!ASSOC.gateShown) ASSOC.gateShown = new Set();
    if (!ASSOC.gateShown.has(w)) {
      ASSOC.gateShown.add(w);
      ASSOC.pendingGateDlg = { id: ASSOC.focus, w };
    }
  } else if (w && !ASSOC.found.includes(w)) {
    ASSOC.found.push(w);
    // 発見は調査と同じ物語チャンネル（ダイアログ）で語る。
    // 深度1では調査ダイアログの後に続けて表示される（一つの流れとして読める）。
    ASSOC.pendingWordDlg = { id: ASSOC.focus, w, depth: ASSOC.depth };
    _checkSets();
  }
  _assocUI();
}
// 発見ダイアログ: シーンが空いた時点で表示。危険語は「……読む」を選んで初めてSANチェック
function _flushWordDlg() {
  if (S.scene !== 'map' || typeof dialogue !== 'function') return;
  if (ASSOC.pendingMemos && ASSOC.pendingMemos.length && !ASSOC.pendingWordDlg && !ASSOC.pendingGateDlg) {
    dialogue('拾ったメモ', ASSOC.pendingMemos.shift());
    return;
  }
  if (ASSOC.pendingGateDlg) {
    const gd = ASSOC.pendingGateDlg; ASSOC.pendingGateDlg = null;
    dialogue(SPOT[gd.id] ? SPOT[gd.id].name : '？',
      ASSOC_GATE[gd.w] || '……この先を読み取るには、まだ足りないものがある。');
    return;
  }
  if (!ASSOC.pendingWordDlg) return;
  const { id, w, depth } = ASSOC.pendingWordDlg;
  ASSOC.pendingWordDlg = null;
  const f = ASSOC_FTEXT[w] || ('刻まれた語がある。〔' + w + '〕を書き留めた。');
  if (_kindOf(w) === 'd') {
    const loss = depth >= 3 ? [1, 6] : [1, 4];
    dialogue(SPOT[id] ? SPOT[id].name : '？', f, [
      { label: '……読む', go: () => sanCheck({ loss, label: '禁断の記述' }, '読んでしまった',
          '理解できてしまうことが、恐ろしい。', () => { gainMythos(1); }) },
    ]);
  } else {
    dialogue(SPOT[id] ? SPOT[id].name : '？', f);
  }
}
// --- 結末セットの判定: 封印語完集＝ノーマル解禁 / 隠し語(三片)完集＋正気＝トゥルー ---
function _wordsOfKind(k) { return Object.keys(ASSOC_KIND).filter(w2 => ASSOC_KIND[w2] === k); }
function _checkSets() {
  const has = ws => ws.length > 0 && ws.every(w2 => ASSOC.found.includes(w2));
  if (!ASSOC.sealReady && has(_wordsOfKind('s'))) {
    ASSOC.sealReady = true;
    ASSOC.note = '封じの一句が完成した——石扉の前で、刻める。'; ASSOC.noteT = S.tick;
  }
  if (!ASSOC.ending && !ASSOC.endingAt && has(_wordsOfKind('h'))) {
    if (S.san > 0 && !S.indefinite) {
      ASSOC.endingAt = S.tick + 150;           // 一拍おいて真エンドへ
      ASSOC.endingType = 'true';
      ASSOC.note = '三つの断片が呼応している。名が、結ばれようとしている。'; ASSOC.noteT = S.tick;
    } else {
      ASSOC.note = '断片は揃った。だが器のほうが、もう保たない。'; ASSOC.noteT = S.tick;
    }
  }
}
const ASSOC_ENDINGS = {
  seal: { title: '夜明けの静寂', tier: '結末② ── ノーマルエンド', lines: [
    '白紙の頁は、白紙のまま。',
    '封じの一句が石扉に刻まれ、冷たい呼気が薄れていく。',
    '都市の〈本当の名前〉を、あなたは知らない。',
    '知らないまま、朝の光の中へ出る。謎は残った。だが、あなたも残った。',
    '', '—— クリア ——', '',
    '……扉を出る瞬間、視界がわずかに白んだ気がした。',
    '手放した何かの感触。だが、何を？　朝日が眩しくて、思い出せない。'] },
  true: { title: '無名の読者', tier: '結末③ ── トゥルーエンド', lines: [
    '三つの断片が結び合い、名より古いものの〈本当の名前〉が流れ込んでくる。',
    '引き換えに——自分の名を思い出そうとして、そこに何も無いことに気づく。',
    '何のためにここへ来たのか。誰が帰りを待っているのか。',
    '全てを知っていて、自分のことだけを知らない誰かが、夜明けの書庫を出て行く。'] },
};
function _zoomOut() {
  if (ASSOC.depth <= 0) return;
  ASSOC.depth--;
  ASSOC.zoomTarget = [1, 2.5, 4.5, 7][ASSOC.depth] || 1;
  if (ASSOC.depth === 0) {
    if (ASSOC.focus === '@foe') { const fz = document.getElementById('foes'); if (fz) fz.style.visibility = ''; }
    ASSOC.focus = null;
  }
  _assocUI();
}
document.getElementById('zoomIn').addEventListener('click', e => { e.stopPropagation(); _zoomIn(); });
document.getElementById('zoomOut').addEventListener('click', e => { e.stopPropagation(); _zoomOut(); });
addEventListener('keydown', e => {
  if (e.repeat) return;
  // 統一ショートカット: マップ上でスポットに隣接してZ → 注視して調べる（＋と同一動作）
  if (!ASSOC.ending && (e.key === 'z' || e.key === 'Z') && S.scene === 'map'
      && ASSOC.depth === 0 && _zoomableSpot()) {
    e.stopImmediatePropagation(); e.preventDefault();
    _zoomIn();
    return;
  }
  if (ASSOC.ending && ASSOC.ending.ready && (e.key === 'z' || e.key === 'Z' || e.key === 'Enter')) {
    if (ASSOC.ending.type === 'seal' && !ASSOC.ending.counted) {
      ASSOC.meta.seal++; ASSOC.meta.loop++; _metaSave();
    }
    ASSOC.endingSeen = ASSOC.ending.type; ASSOC.ending = null;
    ASSOC.note = '（記録は残っている。この夜を続けて歩き回れる）'; ASSOC.noteT = S.tick;
    return;
  }
  if (ASSOC.ending) return;
  if (e.key === '+' || e.key === ';') _zoomIn();
  if (e.key === '-') _zoomOut();
});

// --- 共鳴: 焦点語と関係のある場所を算出 ----------------------------------------
// 未発火エッジのうち焦点語を含むものについて:
//   両語発見済み → 対象スポット（まさに結ばれようとしている場所）
//   相方が未発見 → その語が眠るスポット（次に探しに行くべき場所）
function _wordSpot(word) {
  for (const id in ASSOC_TREE.spots) {
    const ws = ASSOC_TREE.spots[id].words || {};
    for (const d in ws) if (ws[d] === word) return id;
  }
  return null;
}
function _resonantSpots() {
  const out = new Set();
  const fw = ASSOC.focusWord;
  if (!fw) return out;
  for (const [a, b, target] of ASSOC_TREE.edges) {
    if (ASSOC.fired.has(a + '|' + b)) continue;
    if (a !== fw && b !== fw) continue;
    const other = a === fw ? b : a;
    if (ASSOC.found.includes(other)) out.add(target);
    else { const sp = _wordSpot(other); if (sp) out.add(sp); }
  }
  return out;
}

// --- 疑似バッチ（30秒周期の共起判定） ------------------------------------------
function _edgeFired(a, b) { return ASSOC.fired.has(a + '|' + b) || ASSOC.fired.has(b + '|' + a); }
const ASSOC_LOD_MAX = 3;                       // LODインフレ上限（しょうてん最大 4/4）
function _fireEdge(a, b, target, msg, srcName) {
  _devLog({ src: srcName || 'stub', ok: true, a, b, target });
  ASSOC.fired.add(a + '|' + b);
  ASSOC.lod[target] = Math.min(ASSOC_LOD_MAX, (ASSOC.lod[target] || 0) + 1);
  ASSOC.grewUnseen[target] = true;
  ASSOC.notePair = '「' + a + '」×「' + b + '」';
  for (const mk of ['f1', 'b1', 'b2']) {
    const m = (typeof MAPS !== 'undefined' && MAPS[mk]) ? MAPS[mk].m : null;
    if (!m) continue;
    for (let y = 0; y < m.length; y++) { const x = m[y].indexOf(target); if (x >= 0) ASSOC.ripples.push({ mapKey: mk, tx: x, ty: y, t0: S.tick }); }
  }
  ASSOC.note = msg; ASSOC.noteT = S.tick;     // 1バッチ1エッジ（じわり感を保つ）
}
function _stubJudge() {
  // 発火可能エッジを列挙し、焦点語を含むものがあれば優先（=プレイヤーの連想が世界の育つ順を曲げる）
  let pick = null;
  for (const e of ASSOC_TREE.edges) {
    if (_edgeFired(e[0], e[1])) continue;
    if (!ASSOC.found.includes(e[0]) || !ASSOC.found.includes(e[1])) continue;
    if (!pick) pick = e;
    if (ASSOC.focusWord && (e[0] === ASSOC.focusWord || e[1] === ASSOC.focusWord)) { pick = e; break; }
  }
  if (pick) _fireEdge(pick[0], pick[1], pick[2], pick[3], 'stub');
}
// LLM判定（Demo 2）: サイドカーへ問い合わせ、返答を検証層に通してから適用。
// 失敗（接続不可・不正応答・検証却下）は同バッチ内でスタブへ静かに劣化する。
function _llmValidate(e) {
  if (!e || typeof e !== 'object' || e.a == null) return null;                 // 「良い連想なし」
  const { a, b, target } = e;
  if (typeof a !== 'string' || typeof b !== 'string' || typeof target !== 'string') return 'bad types';
  if (a === b) return 'same word';
  if (!ASSOC.found.includes(a) || !ASSOC.found.includes(b)) return 'unknown word';
  if (!SPOT[target]) return 'unknown spot';
  if (_edgeFired(a, b)) return 'already fired';
  if ((ASSOC.lod[target] || 0) >= ASSOC_LOD_MAX) return 'lod cap';   // 同一箇所への注ぎ込み過多を抑止
  return { a, b, target, note: (typeof e.note === 'string' ? e.note.replace(/\s+/g, ' ').slice(0, 40) : '') };
}
function _llmJudge() {
  if (ASSOC.llmPending) return;
  ASSOC.llmPending = true;
  const spots = {}; for (const id in ASSOC_TREE.spots) if (SPOT[id]) spots[id] = SPOT[id].name;
  for (const id in SPOT) if (!spots[id]) spots[id] = SPOT[id].name;
  const firedPairs = [...ASSOC.fired].map(k => k.split('|'));
  const rejectedRecent = ASSOC.devLog.filter(e => !e.ok && e.a && e.b).slice(-5).map(e => [e.a, e.b]);
  const payload = { found: [...ASSOC.found], focusWord: ASSOC.focusWord, fired: firedPairs, spots, rejectedRecent };
  const ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
  const tm = ctl ? setTimeout(() => ctl.abort(), 15000) : null;
  fetch(ASSOC.judgeUrl + '/judge', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload), signal: ctl ? ctl.signal : undefined,
  }).then(r => r.json()).then(res => {
    const v = _llmValidate(res && res.edge);
    ASSOC.llmDown = false;
    if (v && typeof v === 'object') {
      _fireEdge(v.a, v.b, v.target, v.note || 'その連想に、世界のどこかが応えた。', 'llm');
    } else if (typeof v === 'string') {
      _devLog({ src: 'llm', ok: false, reason: v, a: res && res.edge && res.edge.a, b: res && res.edge && res.edge.b, target: res && res.edge && res.edge.target });
      _stubJudge();                            // 検証却下 → スタブへ劣化
      console.warn('[assoc] LLM edge rejected:', v);
    }
    // v === null（良い連想なし）は何もしない=正常
  }).catch(() => {
    ASSOC.llmDown = true;
    _devLog({ src: 'llm', ok: false, reason: 'conn' });
    _stubJudge();                              // 接続不可 → スタブへ劣化
  }).finally(() => { if (tm) clearTimeout(tm); ASSOC.llmPending = false; _assocUI(); });
}
function _assocBatch() {
  if (ASSOC.judge === 'off') return;
  if (ASSOC.judge === 'llm') _llmJudge();
  else _stubJudge();
}

// --- 注視カード: (spot,深度) ごとにプロシージャル生成してキャッシュ ------------
// フレームバッファ拡大は「移動中の演出」だけに使い、静止時は素材から高精細に再描画する。
// 生成は数百マイクロ秒・キャッシュ済みなら0コスト（=事前用意した高解像度画像と等価）。
// --- ピクセルアート細分化（EPX/Scale2x系）: 16x16 → 32x32 → 64x64 の実グリッド細分 ---
// 斜め線の階段が細ドットで滑らかになり、「寄ると絵が細かくなる」を実データで実現する
function _epx(data, w, h) {
  const out = new Uint8ClampedArray(w * 2 * h * 2 * 4);
  const at = (x, y) => { x = Math.max(0, Math.min(w - 1, x)); y = Math.max(0, Math.min(h - 1, y)); return (y * w + x) * 4; };
  const eq = (i, j) => data[i] === data[j] && data[i + 1] === data[j + 1] && data[i + 2] === data[j + 2] && data[i + 3] === data[j + 3];
  const put = (x, y, i) => { const o = (y * w * 2 + x) * 4; out[o] = data[i]; out[o + 1] = data[i + 1]; out[o + 2] = data[i + 2]; out[o + 3] = data[i + 3]; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const P = at(x, y), A = at(x, y - 1), B = at(x + 1, y), C = at(x - 1, y), D = at(x, y + 1);
    let p1 = P, p2 = P, p3 = P, p4 = P;
    if (eq(C, A) && !eq(C, D) && !eq(A, B)) p1 = A;
    if (eq(A, B) && !eq(A, C) && !eq(B, D)) p2 = B;
    if (eq(D, C) && !eq(D, B) && !eq(C, A)) p3 = C;
    if (eq(B, D) && !eq(B, A) && !eq(D, C)) p4 = B;
    put(x * 2, y * 2, p1); put(x * 2 + 1, y * 2, p2);
    put(x * 2, y * 2 + 1, p3); put(x * 2 + 1, y * 2 + 1, p4);
  }
  return out;
}
// 輪郭陰影: 細グリッド上で、色境界の上辺にハイライト・下辺に影・側辺に弱い陰
function _contourShade(q, data, n, x0, y0, cell) {
  const at = (x, y) => (y * n + x) * 4;
  const diff = (i, j) => Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]) > 36;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = at(x, y);
    const lum = data[i] * .3 + data[i + 1] * .6 + data[i + 2] * .1;
    if (lum < 8) continue;
    const bx = x0 + x * cell, by = y0 + y * cell;
    if (by + cell < 0 || by > 224 || bx + cell < 0 || bx > 256) continue;
    if (y > 0 && diff(i, at(x, y - 1)) && lum >= (data[at(x, y - 1)] * .3 + data[at(x, y - 1) + 1] * .6 + data[at(x, y - 1) + 2] * .1))
      { q.fillStyle = 'rgba(255,242,215,.22)'; q.fillRect(bx, by, cell, 1); }
    if (y < n - 1 && diff(i, at(x, y + 1)))
      { q.fillStyle = 'rgba(0,0,0,.20)'; q.fillRect(bx, by + cell - 1, cell, 1); }
    if (x > 0 && diff(i, at(x - 1, y)))
      { q.fillStyle = 'rgba(255,242,215,.08)'; q.fillRect(bx, by, 1, cell); }
    if (x < n - 1 && diff(i, at(x + 1, y)))
      { q.fillStyle = 'rgba(0,0,0,.10)'; q.fillRect(bx + cell - 1, by, 1, cell); }
  }
}

const _cardCache = new Map();
function _makeScene(id, depth) {
  const wAt = ((ASSOC_TREE.spots[id] || {}).words || {})[depth];
  const gated = wAt && !_reqMet(wAt);
  const key = id + ':' + depth + (gated ? ':g' : '');
  if (_cardCache.has(key)) return _cardCache.get(key);
  // 1) 素材採取: タイル本来の描画をcv左上で一度実行し16x16を吸い出す
  //    （直後にシーンが全面を覆うため画面には見えない）
  // 調査済みスポットは減光描画されるため、採取の間だけ未調査状態に戻す
  // （注視は「よく見る」行為であり、実物の見た目は調査の前後で変わらないはず）
  const _wasUsed = S.used.has(id);
  if (_wasUsed) S.used.delete(id);
  drawTile(id, 0, 0, 0);
  if (_wasUsed) S.used.add(id);
  const src = document.createElement('canvas'); src.width = 16; src.height = 16;
  const sg = src.getContext('2d'); sg.drawImage(cv, 0, 0, 16, 16, 0, 0, 16, 16);
  const px16 = sg.getImageData(0, 0, 16, 16).data;
  // 2) フルブリードシーン 256x224: スプライトが画面全体を覆う倍率（深度で寄る）
  const c = document.createElement('canvas'); c.width = 256; c.height = 224;
  const q = c.getContext('2d'); q.imageSmoothingEnabled = false;
  // 3) ピクセルアート細分化: 深度1=32グリッド(EPX×1)、深度2以降=64グリッド(EPX×2)。
  //    「寄るほど絵の実解像度が上がる」— 形が細ドットで鮮明になり、輪郭陰影が加わる
  const K = [0, 16, 20, 28, 36][depth] || 36;              // 画面上のスプライト総寸/16
  const passes = depth >= 4 ? 3 : (depth >= 2 ? 2 : 1);    // 深度4は128グリッド（さらに細分）
  let fine = px16, n = 16;
  for (let p2 = 0; p2 < passes; p2++) { fine = _epx(fine, n, n); n *= 2; }
  const fcv = document.createElement('canvas'); fcv.width = n; fcv.height = n;
  const fg = fcv.getContext('2d');
  const fim = fg.createImageData(n, n); fim.data.set(fine); fg.putImageData(fim, 0, 0);
  const cell = Math.max(1, Math.round(16 * K / n));        // 細ドット1個の画面上サイズ
  const x0 = Math.round(128 - (n * cell) / 2), y0 = Math.round(104 - (n * cell) / 2);
  // シード乱数（傷・埃・ヘアライン共通。スポットid×深度で決定論）
  let rs = (id.charCodeAt(0) * 2654435761 + depth * 97) >>> 0;
  const rnd = () => (rs = (rs * 1664525 + 1013904223) >>> 0) / 4294967296;
  // 物体マスク: 床(左上画素)と有意に異なる画素を「物」とみなす
  const bg0 = fine[0], bg1 = fine[1], bg2 = fine[2];
  const isObj = i => Math.abs(fine[i] - bg0) + Math.abs(fine[i + 1] - bg1) + Math.abs(fine[i + 2] - bg2) > 40;
  // 3a) 疑似3D押し出し（深度2+）: シルエットを暗色で右下へ積層 → 厚みと前面が生まれる
  if (depth >= 2) {
    const sil = document.createElement('canvas'); sil.width = n; sil.height = n;
    const sg2 = sil.getContext('2d');
    const sim = sg2.createImageData(n, n);
    for (let i = 0; i < fine.length; i += 4) if (isObj(i) && fine[i + 3] > 0) {
      sim.data[i] = fine[i] * .42 | 0; sim.data[i + 1] = fine[i + 1] * .36 | 0;
      sim.data[i + 2] = fine[i + 2] * .3 | 0; sim.data[i + 3] = 255;
    }
    sg2.putImageData(sim, 0, 0);
    const off = Math.max(1, Math.round(cell * .7)), EXT = 4;
    for (let j = EXT; j >= 1; j--) {
      q.globalAlpha = .5 + .12 * (EXT - j);
      q.drawImage(sil, 0, 0, n, n, x0 + j * off, y0 + j * off, n * cell, n * cell);
    }
    q.globalAlpha = 1;
  }
  q.drawImage(fcv, 0, 0, n, n, x0, y0, n * cell, n * cell);
  //    輪郭陰影（細グリッド精度）＋物体全体の上下ライトグラデーション
  _contourShade(q, fine, n, x0, y0, cell);
  // 3b) 表面の細かい傷（深度2+）: 物体マスク内に「溝の影＋反射光」の対を刻む
  if (depth >= 2) {
    for (let i = 0; i < 22 + depth * 8; i++) {             // 寄るほど傷が読める
      const gx = (rnd() * n) | 0, gy = (rnd() * n) | 0;
      if (!isObj((gy * n + gx) * 4)) continue;
      const sx2 = x0 + gx * cell + rnd() * cell, sy2 = y0 + gy * cell + rnd() * cell;
      const len = 4 + rnd() * 12, ang = (rnd() - .5) * .9 + (rnd() < .3 ? 1.57 : 0);
      const ex2 = sx2 + Math.cos(ang) * len, ey2 = sy2 + Math.sin(ang) * len;
      q.strokeStyle = 'rgba(20,12,6,.28)'; q.lineWidth = 1;
      q.beginPath(); q.moveTo(sx2, sy2); q.lineTo(ex2, ey2); q.stroke();
      q.strokeStyle = 'rgba(255,246,220,.16)';
      q.beginPath(); q.moveTo(sx2, sy2 + 1); q.lineTo(ex2, ey2 + 1); q.stroke();
    }
    // 縁の欠け: 境界画素にランダムな小さな欠損影
    for (let i = 0; i < 8; i++) {
      const gx = 1 + (rnd() * (n - 2)) | 0, gy = 1 + (rnd() * (n - 2)) | 0;
      const i4 = (gy * n + gx) * 4;
      if (!isObj(i4) || isObj(((gy - 1) * n + gx) * 4)) continue;   // 上端の縁のみ
      q.fillStyle = 'rgba(15,10,5,.35)';
      q.fillRect(x0 + gx * cell, y0 + gy * cell, cell, Math.max(1, cell >> 1));
    }
  }
  q.save(); q.globalCompositeOperation = 'soft-light';
  const lg = q.createLinearGradient(0, 0, 0, 224);
  lg.addColorStop(0, 'rgba(255,240,210,.5)'); lg.addColorStop(1, 'rgba(20,16,10,.5)');
  q.fillStyle = lg; q.fillRect(0, 0, 256, 224); q.restore();
  // 4) 素材面のヘアライン（木目/石目）と埃 — 画面全域・シード決定論
  for (let i = 0; i < 34; i++) {
    const yy = rnd() * 224, dx = rnd() * 40 - 20;
    q.strokeStyle = rnd() < .5 ? 'rgba(0,0,0,.08)' : 'rgba(255,235,200,.055)';
    q.lineWidth = 1; q.beginPath(); q.moveTo(0, yy); q.lineTo(256, yy + dx * .1); q.stroke();
  }
  for (let i = 0; i < 18; i++) { q.fillStyle = 'rgba(255,240,210,' + (.05 + rnd() * .08).toFixed(3) + ')'; q.fillRect(rnd() * 256 | 0, rnd() * 224 | 0, 1, 1); }
  // 5) 名札（上）と深度の語（下・刻印）。ポスト処理でブルームが乗る前提の金色
  const NY = ASSOC.ui.nameY, WY = ASSOC.ui.wordY;
  const FLAVORS = [
    'ここには、まだ意味が結ばれていない。',
    '目を凝らす。木目と傷だけが、静かに深い。',
    '何かが宿る余地だけが、ある。',
  ];
  q.font = '10px DotGothic16, monospace'; q.textAlign = 'center';
  const nw2 = q.measureText(SPOT[id].name).width + 16;
  q.fillStyle = 'rgba(8,6,3,.6)'; q.fillRect(128 - nw2 / 2, NY - 10, nw2, 14);
  q.fillStyle = 'rgba(255,232,160,.9)'; q.fillText(SPOT[id].name, 128, NY + 1);
  const w = gated ? null : ((ASSOC_TREE.spots[id] || {}).words || {})[depth];
  if (gated) {
    q.font = '10px DotGothic16, monospace'; q.textAlign = 'center';
    q.fillStyle = 'rgba(190,180,165,.6)';
    q.fillText(ASSOC_GATE[wAt] || '……まだ、読み取れない。', 128, WY + 14);
  } else if (!w && depth >= 2) {                                  // 語の無い深度: 空洞を正直に示す
    q.font = '10px DotGothic16, monospace'; q.textAlign = 'center';
    const fl2 = FLAVORS[(id.charCodeAt(0) + depth) % FLAVORS.length];
    q.fillStyle = 'rgba(200,190,170,.55)'; q.fillText(fl2, 128, WY + 14);
  }
  // 「写された自分」: 交換が進むほど（発見語数・神話値）、刻印に自分についての記述が混じる。
  // 読める。明らかに自分のことだ。なのに、その記憶を辿ると欠落している。
  const SELF_LINES = [
    'この筆跡は——あなたのものに、似ている。',
    '生まれた土地の名が写っている。読める。思い出せない。',
    'あなたを待つ誰かの呼び名がある。誰のことか、分からない。',
  ];
  const prog2 = ASSOC.found.length + S.mythos * 2;
  if (depth >= 2 && prog2 >= 8 && ((id.charCodeAt(0) * 7 + depth * 13 + ASSOC.found.length * 31) % 3) === 0) {
    q.font = '9px DotGothic16, monospace'; q.textAlign = 'center';
    q.fillStyle = 'rgba(150,170,220,.6)';
    q.fillText(SELF_LINES[(id.charCodeAt(0) + ASSOC.found.length) % SELF_LINES.length], 128, WY - 8 < 20 ? 20 : WY - 8);
  }
  if (w) {
    q.font = 'bold 15px DotGothic16, monospace';
    const tw = q.measureText(w).width + 22;
    q.fillStyle = 'rgba(8,6,3,.82)'; q.fillRect(128 - tw / 2, WY, tw, 22);
    q.strokeStyle = 'rgba(200,168,74,.9)'; q.strokeRect(128 - tw / 2 + .5, WY + .5, tw - 1, 21);
    q.fillStyle = 'rgba(30,20,6,.9)'; q.fillText(w, 129, WY + 16.5);
    q.fillStyle = '#ffe8a0'; q.fillText(w, 128, WY + 16);
  }
  _cardCache.set(key, c);
  return c;
}

// --- 敵の注視シーン: px() を記録モードにして描画矩形列を採取し、任意倍率で再生 ---
// 手続き描画は実質ベクター。フレーム拡大ではなく矩形の再生なので、寄るほど形が鮮明になる
let _foeDL = null, _foeDLName = '';
function _recordFoeDL() {
  const f = (typeof B !== 'undefined' && B) ? B.foes[0] : null;
  if (!f || !f.alive) return null;
  if (_foeDL && _foeDLName === f.name) return _foeDL;
  const rects = [];
  const _pxOrig = px;
  px = function (x, y, w2, h2, col) { rects.push({ x: (x - 128) / 2.6, y: (y - 140) / 2.6, w: w2 / 2.6, h: h2 / 2.6, col, a: g.globalAlpha }); };
  try { drawBattle(); } finally { px = _pxOrig; }
  _foeDL = rects; _foeDLName = f.name;
  _cardCache.delete('@foe:1'); _cardCache.delete('@foe:2');
  return rects;
}
function _makeFoeScene(depth) {
  const key = '@foe:' + depth;
  if (_cardCache.has(key)) return _cardCache.get(key);
  const DL = _recordFoeDL(); if (!DL) return null;
  const c = document.createElement('canvas'); c.width = 256; c.height = 224;
  const q = c.getContext('2d'); q.imageSmoothingEnabled = false;
  const gr0 = q.createLinearGradient(0, 0, 0, 224);
  gr0.addColorStop(0, '#04060d'); gr0.addColorStop(1, '#101622');
  q.fillStyle = gr0; q.fillRect(0, 0, 256, 224);
  const K = [0, 4.6, 6.4][depth] || 6.4, cx = 128, cy = 118;
  const rp = (r, dx, dy, col, a) => { q.globalAlpha = a; q.fillStyle = col;
    q.fillRect(Math.round(cx + (r.x + (dx || 0)) * K), Math.round(cy + (r.y + (dy || 0)) * K), Math.max(1, Math.round(r.w * K)), Math.max(1, Math.round(r.h * K))); };
  // 疑似3D押し出し（深度2）: 不透明矩形のシルエットを右下へ暗色積層
  if (depth >= 2) for (let j = 3; j >= 1; j--) for (const r of DL) if (r.a >= .99) rp(r, j * .8, j * .8, '#060a12', .6);
  // 本体再生（記録時のアルファを再現。グロー層はぼかして雰囲気を保つ）
  for (const r of DL) {
    if (r.a < .99) { q.save(); try { q.filter = 'blur(2px)'; } catch (e) { } rp(r, 0, 0, r.col, r.a * .9); q.restore(); }
    else rp(r, 0, 0, r.col, 1);
  }
  // 輪郭ベベル: 不透明矩形の上辺に冷光・下辺に影（クリーチャーは冷色）
  q.globalAlpha = 1;
  for (const r of DL) if (r.a >= .99) {
    const bx = Math.round(cx + r.x * K), by = Math.round(cy + r.y * K), bw = Math.max(1, Math.round(r.w * K));
    q.fillStyle = 'rgba(200,230,255,.16)'; q.fillRect(bx, by, bw, 1);
    q.fillStyle = 'rgba(0,0,0,.28)'; q.fillRect(bx, by + Math.max(1, Math.round(r.h * K)) - 1, bw, 1);
  }
  // 名札（ui.nameY・敵名）
  const f = B.foes[0];
  q.font = '10px DotGothic16, monospace'; q.textAlign = 'center';
  const nw2 = q.measureText(f.name).width + 16;
  q.fillStyle = 'rgba(4,6,12,.7)'; q.fillRect(128 - nw2 / 2, ASSOC.ui.nameY - 10, nw2, 14);
  q.fillStyle = 'rgba(190,220,255,.95)'; q.fillText(f.name, 128, ASSOC.ui.nameY + 1);
  _cardCache.set(key, c);
  return c;
}

// --- 描画（FX_PREPOST）: 走行ズーム→シーン合成→動的ランプ光。ポスト処理はこの後に乗る ---
const _Zcv = (() => { const c = document.createElement('canvas'); c.width = 256; c.height = 224; return c; })();
const _Zg = _Zcv.getContext('2d');
function _spotScreen() {
  return [ASSOC.fx * TILE - Math.round(S.cam.x) + 8, ASSOC.fy * TILE - Math.round(S.cam.y) + 8];
}
// 注視中はDoFのピント帯を上下の文字プレートまで広げる（最外周のみ僅かに残す）
globalThis.FX_DOF_OVERRIDE = () => ASSOC.depth > 0 ? { fy: 104, band: 108, fall: 14 } : null;
globalThis.FX_PREPOST = function () {
  const now = S.tick;
  const inBattle = S.scene === 'battle';
  // マップ名の可読化: フロア移動を検知してバナー、非注視時は常時ラベル（y=nameY の「いまの場所」枠）
  if (!ASSOC._memoBoot && S.scene === 'map') { ASSOC._memoBoot = true; _deliverMemos(); }
  if (!inBattle && S.mapKey !== ASSOC.lastMapKey) {
    if (ASSOC.lastMapKey) ASSOC.mapBannerT = now;   // 初回ロードはバナー抑制
    ASSOC.lastMapKey = S.mapKey;
    // このフロアに「未確認の成長」があれば、入場の一拍後に波紋の残響を流す
    for (const id in ASSOC.grewUnseen) {
      if (!SPOT[id] || SPOT[id].map !== S.mapKey) continue;
      const m = S.map.m;
      for (let y = 0; y < m.length; y++) { const x = m[y].indexOf(id); if (x >= 0) ASSOC.ripples.push({ mapKey: S.mapKey, tx: x, ty: y, t0: now + 50 }); }
    }
  }
  // 未確認の成長（金の脈動）と 焦点語の共鳴（冷色の淡い応答）を視界内スポットへ重ねる
  if (!inBattle && ASSOC.depth === 0 && S.map) {
    const reso = _resonantSpots();
    const cx0 = Math.round(S.cam.x), cy0 = Math.round(S.cam.y);
    const x00 = Math.floor(cx0 / TILE), y00 = Math.floor(cy0 / TILE);
    for (let j = -1; j <= VH + 1; j++) for (let i = -1; i <= VW + 1; i++) {
      const tx = x00 + i, ty = y00 + j;
      if (tx < 0 || ty < 0 || tx >= S.map.W || ty >= S.map.H) continue;
      const t = S.map.m[ty][tx];
      if (!SPOT[t] || SPOT[t].map !== S.mapKey) continue;
      const sx = tx * TILE - cx0 + 8, sy = ty * TILE - cy0 + 8;
      if (ASSOC.grewUnseen[t]) {
        const ph = Math.sin(now * .055 + tx);
        g.save(); g.globalCompositeOperation = 'lighter';
        g.strokeStyle = 'rgba(255,220,150,' + (.2 + .1 * ph).toFixed(3) + ')';
        g.lineWidth = 1; g.beginPath(); g.arc(sx, sy, 9.5 + 3.5 * ph, 0, 7); g.stroke();
        g.fillStyle = 'rgba(255,236,190,' + (.5 + .3 * ph).toFixed(3) + ')';
        g.fillRect(sx - 1, sy - 9 - ((now >> 4) % 3), 1, 1);
        g.restore();
      }
      if (reso.has(t)) {                       // 共鳴: 焦点語への応答（ゆっくり・冷たく・控えめ）
        const ph2 = Math.sin(now * .03 + ty * 1.3);
        g.save(); g.globalCompositeOperation = 'lighter';
        g.strokeStyle = 'rgba(150,190,255,' + (.11 + .07 * ph2).toFixed(3) + ')';
        g.lineWidth = 1; g.beginPath(); g.arc(sx, sy, 12 + 2.5 * ph2, 0, 7); g.stroke();
        const gr2 = g.createRadialGradient(sx, sy, 2, sx, sy, 14);
        gr2.addColorStop(0, 'rgba(150,190,255,' + (.08 + .04 * ph2).toFixed(3) + ')');
        gr2.addColorStop(1, 'rgba(150,190,255,0)');
        g.fillStyle = gr2; g.beginPath(); g.arc(sx, sy, 14, 0, 7); g.fill();
        g.restore();
      }
    }
  }
  const mapName = ASSOC_MAP_NAMES[S.mapKey];
  if (!inBattle && mapName && ASSOC.depth === 0) {
    g.save(); g.font = '9px DotGothic16, monospace'; g.textAlign = 'center';
    const mw2 = g.measureText(mapName).width + 14;
    g.fillStyle = 'rgba(6,8,16,.55)'; g.fillRect(128 - mw2 / 2, ASSOC.ui.nameY - 9, mw2, 13);
    g.fillStyle = 'rgba(200,214,255,.75)'; g.fillText(mapName, 128, ASSOC.ui.nameY + 1);
    g.restore();
    const bt = now - ASSOC.mapBannerT;
    if (bt >= 0 && bt < 140) {                       // 移動直後の大バナー（約2.3秒）
      const ba = bt < 20 ? bt / 20 : (bt > 110 ? (140 - bt) / 30 : 1);
      g.save(); g.font = 'bold 15px DotGothic16, monospace'; g.textAlign = 'center';
      g.fillStyle = 'rgba(4,6,12,' + (.75 * ba).toFixed(2) + ')'; g.fillRect(48, 92, 160, 26);
      g.strokeStyle = 'rgba(200,168,74,' + (.8 * ba).toFixed(2) + ')'; g.strokeRect(48.5, 92.5, 159, 25);
      g.fillStyle = 'rgba(255,236,190,' + ba.toFixed(2) + ')'; g.fillText(mapName, 128, 110);
      g.restore();
    }
  }
  // 波紋（対象スポットから拡がる輪・マップのみ）
  ASSOC.ripples = ASSOC.ripples.filter(r => now - r.t0 < 150);
  if (!inBattle) for (const r of ASSOC.ripples) {
    if (r.mapKey !== S.mapKey) continue;
    const t = (now - r.t0) / 150;
    if (t < 0) continue;                        // 予約された残響はまだ鳴らない
    const sx = r.tx * TILE - Math.round(S.cam.x) + 8, sy = r.ty * TILE - Math.round(S.cam.y) + 8;
    const rad = 6 + t * 90;
    g.save(); g.globalCompositeOperation = 'lighter';
    g.strokeStyle = 'rgba(255,220,150,' + (0.5 * (1 - t)).toFixed(3) + ')';
    g.lineWidth = 2; g.beginPath(); g.arc(sx, sy, rad, 0, 7); g.stroke();
    g.strokeStyle = 'rgba(255,220,150,' + (0.25 * (1 - t)).toFixed(3) + ')';
    g.beginPath(); g.arc(sx, sy, rad * .6, 0, 7); g.stroke();
    g.restore();
  }
  // ズーム: 走行中はフレーム拡大、到達に近づくとフルブリードシーンへクロスフェード
  ASSOC.zoom += (ASSOC.zoomTarget - ASSOC.zoom) * 0.14;
  if (ASSOC.zoom > 1.01 && ASSOC.focus) {
    const [sx, sy] = ASSOC.focus === '@foe' ? [128, 110] : _spotScreen();
    _Zg.clearRect(0, 0, 256, 224); _Zg.drawImage(cv, 0, 0);
    g.save();
    g.imageSmoothingEnabled = false;
    g.fillStyle = '#000'; g.fillRect(0, 0, 256, 224);
    g.translate(128, 100);
    g.scale(ASSOC.zoom, ASSOC.zoom);
    g.translate(-sx, -sy);
    g.drawImage(_Zcv, 0, 0);
    g.restore();
    if (ASSOC.depth > 0) {
      const span = Math.max(ASSOC.zoomTarget - 1, .01);
      const prog = Math.max(0, Math.min(1, (ASSOC.zoom - 1) / span));
      const a = Math.max(0, Math.min(1, (prog - .55) / .35));
      if (a > 0) {
        const scene = ASSOC.focus === '@foe' ? _makeFoeScene(ASSOC.depth) : _makeScene(ASSOC.focus, ASSOC.depth);
        if (!scene) { _resetZoom(); return; }
        g.save(); g.globalAlpha = a * a * (3 - 2 * a);   // smoothstep
        g.drawImage(scene, 0, 0);
        g.restore();
        // 動的光: 書斎ではランプの暖色明滅、敵注視では冷たい脈動リム
        const T = FX.tune;
        const fl = .9 + T.flickAmp * 2 * Math.sin(now * T.flickSpd) + .04 * Math.sin(now * T.flickSpd * 2.7 + 1);
        g.save(); g.globalAlpha = a;
        if (ASSOC.focus === '@foe') {
          g.globalCompositeOperation = 'lighter';
          const pu = .8 + .2 * Math.sin(now * .05);
          let gr = g.createRadialGradient(128, 110, 10, 128, 110, 120 * pu);
          gr.addColorStop(0, 'rgba(90,150,210,.10)'); gr.addColorStop(1, 'rgba(90,150,210,0)');
          g.fillStyle = gr; g.fillRect(0, 0, 256, 224);
        } else {
          g.globalCompositeOperation = 'soft-light';
          let gr = g.createRadialGradient(128, 120, 20, 128, 120, 210 * fl);
          gr.addColorStop(0, 'rgba(255,206,140,.75)'); gr.addColorStop(1, 'rgba(20,26,60,.6)');
          g.fillStyle = gr; g.fillRect(0, 0, 256, 224);
          g.globalCompositeOperation = 'lighter';
          gr = g.createRadialGradient(128, 130, 0, 128, 130, 90 * fl);
          gr.addColorStop(0, 'rgba(255,190,110,.14)'); gr.addColorStop(1, 'rgba(255,190,110,0)');
          g.fillStyle = gr; g.fillRect(0, 0, 256, 224);
        }
        g.restore();
      }
    }
  }
  // エンディング: 予約時刻に達したら開幕。全画面暗転→表題→本文→Zで夜明けへ
  if (!ASSOC.ending && ASSOC.endingAt && now >= ASSOC.endingAt && S.scene === 'map') {
    ASSOC.ending = { type: ASSOC.endingType, t0: now };
    ASSOC.endingAt = 0; _resetZoom();
  }
  if (ASSOC.ending) {
    const E = ASSOC_ENDINGS[ASSOC.ending.type], et = now - ASSOC.ending.t0;
    const dark = Math.min(.94, et / 60);
    g.save();
    g.fillStyle = 'rgba(2,3,8,' + dark.toFixed(2) + ')'; g.fillRect(0, 0, 256, 224);
    g.textAlign = 'center';
    if (et > 50) {
      g.font = 'bold 16px DotGothic16, monospace';
      g.fillStyle = 'rgba(255,232,170,' + Math.min(1, (et - 50) / 40).toFixed(2) + ')';
      g.fillText('—— ' + E.title + ' ——', 128, 46);
      g.font = '9px DotGothic16, monospace';
      g.fillStyle = 'rgba(170,182,214,' + Math.min(1, (et - 70) / 40).toFixed(2) + ')';
      if (et > 70) g.fillText(E.tier, 128, 62);
    }
    g.font = '9px DotGothic16, monospace';
    E.lines.forEach((ln, i) => {
      const la = Math.min(1, Math.max(0, (et - 90 - i * 55) / 45));
      if (la > 0) { g.fillStyle = 'rgba(214,220,238,' + la.toFixed(2) + ')'; g.fillText(ln, 128, 84 + i * 22); }
    });
    const doneAt = 90 + E.lines.length * 55 + 30;
    if (et > doneAt) {
      g.fillStyle = 'rgba(160,170,200,' + (.5 + .3 * Math.sin(now * .1)).toFixed(2) + ')';
      g.fillText('Z ── 夜明けへ', 128, 204);
      ASSOC.ending.ready = true;
    }
    g.restore();
    return;                                    // エンディング中は他の描画を止める
  }
  // 通知テキスト（数秒で消える）。エッジ発火時は1行目に因果の語ペアを併記
  if (ASSOC.note && now - (ASSOC.noteT || 0) < 300) {
    g.save();
    const na = Math.min(1, (300 - (now - ASSOC.noteT)) / 60);
    const TY = ASSOC.ui.noteY, two = !!ASSOC.notePair;
    g.font = '9px DotGothic16, monospace'; g.textAlign = 'center';
    g.fillStyle = 'rgba(6,8,16,' + (0.8 * na).toFixed(2) + ')';
    g.fillRect(24, TY - 10, 208, two ? 27 : 14);
    g.fillStyle = 'rgba(255,232,160,' + na.toFixed(2) + ')';
    if (two) {
      g.fillStyle = 'rgba(255,214,120,' + na.toFixed(2) + ')'; g.fillText(ASSOC.notePair, 128, TY + 1);
      g.fillStyle = 'rgba(255,236,190,' + na.toFixed(2) + ')'; g.fillText(ASSOC.note, 128, TY + 14);
    } else g.fillText(ASSOC.note, 128, TY + 1);
    g.restore();
  } else if (ASSOC.note && now - ASSOC.noteT >= 300) { ASSOC.note = ''; ASSOC.notePair = ''; }
};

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
  _assocBaseDraw();   // 描画本体は FX_PREPOST 経由（ポスト処理より前）で行われる
  _flushWordDlg();
  if (ASSOC.focus === '@foe' && S.scene !== 'battle') _resetZoom();   // 戦闘終了で即時復帰
  if (ASSOC.focus && ASSOC.focus !== '@foe') {
    if (S.scene === 'battle') _resetZoom();                            // 調査から戦闘へ移行した
    else if (SPOT[ASSOC.focus] && SPOT[ASSOC.focus].map !== S.mapKey) _resetZoom();  // ワープ等
  }
  if (S.scene === 'map' && S.tick - ASSOC.lastBatch >= ASSOC.batchEvery) { ASSOC.lastBatch = S.tick; _assocBatch(); }
  if ((S.tick & 15) === 0) _assocUI();
};
const _tryMoveOrig = tryMove;
tryMove = function (dir) { if (ASSOC.depth > 0 || ASSOC.ending) return; _tryMoveOrig(dir); };

// ============================== Phase B: 隠された魔導書庫（B3）=================
// 指示書: design/IMPL_ORDER_PHASE_B.md
// 入口 'C' は B2 の壁の一枚。見た目は完全に壁（drawTile を wall 描画へ迂回）で、
// プレイヤーへの唯一の手掛かりは隣接時にしょうてん窓が点くこと＝壁沿いを注意深く
// 歩く「入念な探索」が、そのまま発見手段になる。
// 開通フラグ vault は S.flags（＝周回内のゲーム状態）に置く。startGame() が
// initMaps() を呼び直して B2 を B2_ROWS から作り直すため、周回リセットで入口は
// 自動的に閉じ直る（ループ設計上、開通は毎周やり直しが正しい）。
const VAULT_TILE = { x: 0, y: 4 };      // B2: 石扉'9'(3,4) と同じ行の、その左の壁
const VAULT_ENTER = { x: 5, y: 7 };     // B3: 入場位置（＝B2へ戻る出口）
const VAULT_RETURN = { x: 1, y: 4 };    // B2: 帰還位置（入口のすぐ内側の床）
const B3_ROWS = [
  "############",
  "#..........#",
  "#.D..E..F..#",
  "#..........#",
  "#....J.....#",
  "#..........#",
  "#.G......I.#",
  "#....T.....#",
  "############",
];
// 解禁条件: ①バッド(狂気)経験≥1 かつ ②封印(ノーマル)経験≥1 ＝③挑戦解禁段階。
// 注: 指示書 §6 の meta.bads/meta.seals は既存実装の meta.mad/meta.seal を指す（§7報告参照）。
function _vaultUnlocked() { return (ASSOC.meta.mad || 0) >= 1 && (ASSOC.meta.seal || 0) >= 1; }
// B2 の行文字列そのものへ 'C' を植える。buildB2() は B2_ROWS を都度読むので、
// 以後の initMaps()（＝新しい周回）でも入口は「閉じた壁」として必ず再生する。
(function _plantVaultDoor() {
  const r = B2_ROWS[VAULT_TILE.y];
  B2_ROWS[VAULT_TILE.y] = r.slice(0, VAULT_TILE.x) + 'C' + r.slice(VAULT_TILE.x + 1);
})();
ASSOC_MAP_NAMES.b3 = '魔導書の書庫';
const _initMapsOrig = initMaps;
initMaps = function () {
  _initMapsOrig();
  MAPS.b3 = parseMap(B3_ROWS, 'b3', VAULT_ENTER.x, VAULT_ENTER.y, 'down');
  MAPS.b3.warps = { [VAULT_ENTER.x + ',' + VAULT_ENTER.y]:
    { to: 'b2', x: VAULT_RETURN.x, y: VAULT_RETURN.y, dir: 'up' } };
};
// 罠魔導書（配置は固定＝周回学習と噛ませるため乱数配置はしない）。
// look は kind を推測できる微かな手掛かりを含むが、確定情報にはしない。
const GRIMOIRES = [
  { spot: 'D', title: '蠕虫の頌歌', kind: 'lethal',
    look: '革表紙が脈打つように波打っている。留め金が——内側から開いている。',
    open: '頁を開いた瞬間、喉が勝手に動いた。自分の声で、自分の知らない韻律が転がり出る。'
      + '止められない。書架の影が起き上がり、H の名を、H より先に呼んだ。' },
  { spot: 'E', title: '水底の祈祷書', kind: 'heavy',
    look: '装丁が湿っている。この部屋は乾いているのに、頁の縁だけが膨れている。',
    open: '塩の匂い。祈祷文は水位のように行を下げ、読み進むほど息が浅くなる。' },
  { spot: 'F', title: '縫われた皮装の写本', kind: 'lethal',
    look: '装丁の縫い目が粗い。一箇所だけ、糸が内側から緩めてある。',
    open: '縫い目が解けた。開いた頁は鏡のように H を写し、写された方が先に頁をめくった。' },
  { spot: 'G', title: '黒い沙の本', kind: 'heavy',
    look: '小口から黒い砂が零れる。零れた分だけ、頁は減っていないように見える。',
    open: '砂が指の間を落ちていく。落ちた砂が床で文字の形に並び、読めてしまう。' },
  { spot: 'I', title: '頁のない目録', kind: 'dud',
    look: '背表紙だけが立派で、厚みがやけに軽い。',
    open: '中は白紙だった。……いや、白紙のままであることが、少しだけ不吉なだけだ。' },
];
const GRIMOIRE_BY_SPOT = {};
for (const gr of GRIMOIRES) GRIMOIRE_BY_SPOT[gr.spot] = gr;
Object.assign(SPOT, {
  'C': { name: '壁の継ぎ目', map: 'b2',
    states: [{ text: '石の目地が、ここだけ新しい。', once: false }] },
  'J': { name: '写字台', map: 'b3',
    states: [{ text: '写字台に、薄い手帳が開かれている。', once: false }] },
});
for (const gr of GRIMOIRES) {
  SPOT[gr.spot] = { name: gr.title, map: 'b3', states: [{ text: gr.look, once: false }] };
}
// 解禁前の 'C' は「スポットとして存在しない」＝ただの壁として振る舞わせる。
// _zoomableSpot は最初に見つかった隣接スポットを返すので、一時的に SPOT から
// 外して走査させる（他の隣接スポットを取りこぼさないため）。
const _zoomableSpotOrig = _zoomableSpot;
_zoomableSpot = function () {
  if (_vaultUnlocked()) return _zoomableSpotOrig();
  const saved = SPOT['C']; delete SPOT['C'];
  try { return _zoomableSpotOrig(); } finally { SPOT['C'] = saved; }
};
function _vaultOpen() {
  S.flags.add('vault'); S.used.add('C');
  const m = MAPS.b2;
  m.m[VAULT_TILE.y][VAULT_TILE.x] = 'T';               // 通行可能な入口へ変える
  m.warps[VAULT_TILE.x + ',' + VAULT_TILE.y] =
    { to: 'b3', x: VAULT_ENTER.x, y: VAULT_ENTER.y, dir: 'down' };
  _resetZoom();                                        // 注視先のタイルが消えたので戻す
  spendTime(); updateHud();
  dialogue('壁の継ぎ目', '石の目地が、ここだけ新しい。指で辿ると——冷たい風。'
    + '押すと、壁が軋みながら奥へ開いた。');
}
function _grimoireOpen(gr) {
  S.used.add(gr.spot); spendTime(); updateHud();
  if (gr.kind === 'lethal') {                          // 誤詠唱＝即バッドエンド①
    dialogue(gr.title, gr.open, [{ label: '……', go: () => endGame('mad') }]);
    return;
  }
  if (gr.kind === 'heavy') {
    sanCheck({ loss: [2, 10], label: '魔導書' }, gr.title, gr.open, () => { gainMythos(2); updateHud(); });
    return;
  }
  dialogue(gr.title, gr.open);                          // dud: 実害なしのミスリード
}
function _scriptorium() {
  if (S.used.has('J')) { dialogue('写字台', '手帳の頁は、もう写し取った。'); return; }
  S.used.add('J'); S.clues.add('retain'); spendTime(); updateHud();
  ASSOC.note = '〔記憶を保つ方法〕を書き留めた'; ASSOC.noteT = S.tick;
  dialogue('写字台', '写字台に、薄い手帳が開かれたまま残されている。几帳面な、見覚えのある字。'
    + '——忘却の中で、一つだけ記憶を保つ方法が書かれている。');
}
// 注視（＝調査の唯一の入口）と Z の両方がここを通る。
const _investigateOrig = investigate;
investigate = function (t) {
  if (t === 'C') { if (_vaultUnlocked() && !S.flags.has('vault')) _vaultOpen(); return; }
  const gr = GRIMOIRE_BY_SPOT[t];
  if (gr) {                                             // 「やめておく」は完全無害
    dialogue(gr.title, gr.look, [
      { label: '……開く', go: () => _grimoireOpen(gr) },
      { label: 'やめておく', go: () => { } },
    ]);
    return;
  }
  if (t === 'J') { _scriptorium(); return; }
  _investigateOrig(t);
};
// 描画: 'C' は壁と完全に同一。書架と写字台は B3 用の絵を与える
// （_makeScene は drawTile の出力を素材に採るので、注視シーンもこれで賄われる）。
const _drawTileOrig = drawTile;
drawTile = function (t, x, y, tk) {
  if (t === 'C') { wall(x, y); return; }
  if (GRIMOIRE_BY_SPOT[t]) {
    floor(x, y); shelf(x, y);
    if (!S.used.has(t) && (tk >> 4) % 2) { g.fillStyle = '#c8a84a'; g.fillRect(x + 7, y + 7, 2, 2); }
    return;
  }
  if (t === 'J') {
    floor(x, y);
    g.fillStyle = '#4a3a2a'; g.fillRect(x + 1, y + 7, 14, 8);
    g.fillStyle = S.used.has('J') ? '#6a6258' : '#d8d0b0'; g.fillRect(x + 4, y + 4, 8, 5);
    g.fillStyle = '#3a352c'; g.fillRect(x + 8, y + 4, 1, 5);
    return;
  }
  _drawTileOrig(t, x, y, tk);
};
// 解禁周回では、周回開始メモの末尾に入口のヒントを一度だけ足す。
// 注: ASSOC_HINTS は「①の累計 1/3/5/7/9」で解禁される5段のため hintsSeen は /5 のまま
// 使い、こちらは別の既読フラグ meta.vaultHint で管理する（§7報告参照）。
const _deliverMemosOrig = _deliverMemos;
_deliverMemos = function () {
  _deliverMemosOrig();
  if (_vaultUnlocked() && !ASSOC.meta.vaultHint) {
    ASSOC.pendingMemos.push('メモの端に、走り書きが足されている——\n「石扉の左——目地の新しい壁を、深く。」');
    ASSOC.meta.vaultHint = 1; _metaSave();
  }
};
// ============================== ASSOC層ここまで ================================
