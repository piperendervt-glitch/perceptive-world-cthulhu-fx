// tools/test_assoc.js — Demo 0「連想で部屋が変わる」の smoke test（要 jsdom + canvas）
// コアループ: ズームで語を発見 → 疑似バッチで対象LOD上昇 → 深いズームが解禁され次の語
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
// 機構テストはミニツリー版フィクスチャで回す（本格ツリーの契約は test_tree_v2.js が担当）
const target = process.argv[2] || path.join(__dirname, '..', 'stacks-assoc-test.html');
const ANCHOR = "initMaps(); bindTouch(); show('title'); loop();";
let html = fs.readFileSync(target, 'utf8');
html = html.replace(ANCHOR, ANCHOR +
  "\nwindow.__T={get S(){return S;},get ASSOC(){return ASSOC;},get TREE(){return ASSOC_TREE;},onKey,"
  + "zin:_zoomIn,zout:_zoomOut,batch:_assocBatch,get cards(){return _cardCache;},mkCard:_makeScene,get FX(){return FX;},get dof(){return globalThis.FX_DOF_OVERRIDE;},epx:_epx,reachCheck:_treeReachability,startB:(n)=>startBattle(n),get B(){return typeof B!=='undefined'?B:null;},save:_assocSaveData,load:_assocImport,openWords:_wordsOverlayOpen,reso:_resonantSpots,"
  + "setPos:(x,y)=>{const p=S.player;p.x=p.tx=x;p.y=p.ty=y;p.fx=x*16;p.fy=y*16;p.moving=false;centerCam();}};");
const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true });
const w = dom.window;
let pageErrors = 0;
w.addEventListener('error', e => { pageErrors++; console.error('PAGE ERROR:', e.message); });
const log = []; let fails = 0;
const chk = (n, c, note) => { log.push((c ? 'PASS ' : 'FAIL ') + n + (note ? `  [${note}]` : '')); if (!c) { fails++; process.exitCode = 1; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 2500) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(60); } return fn(); };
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
  chk('マップ移動バナー用の現在フロアを追跡', (await (async()=>{await sleep(200);return A.lastMapKey;})()) === S.mapKey, A.lastMapKey);
  chk('ズームUIが表示される', w.document.getElementById('zoom').style.display === 'flex');
  // 司書の机(スポット'1')の隣へ → ズームインで「古語」発見
  const findSpot = id => { const m = S.map.m; for (let y = 0; y < m.length; y++) { const x = m[y].indexOf(id); if (x >= 0) return [x, y]; } return null; };
  const [s1x, s1y] = findSpot('1');
  T.setPos(s1x, s1y + 1); await sleep(200);
  // UI更新は16tick毎のため、遅いrAFでは固定待ちがflakeする → 条件ポーリング
  const nameShown = await until(() => w.document.getElementById('zlvlN').textContent === '司書の机');
  chk('隣接時にしょうてん窓へスポット名が出る', nameShown, w.document.getElementById('zlvlN').textContent);
  T.zin(); await sleep(600);
  chk('注視深度1で「古語」を発見', A.found.includes('古語'), A.found.join(','));
  chk('ズーム倍率が上がっている', A.zoom > 1.5, A.zoom.toFixed(2));
  chk('ズーム中は移動不可', (() => { const px = S.player.x; key('left'); return S.player.x === px; })());
  // LOD上限で止まる（スポット1のLODは0 → 深度1が上限）
  T.zin(); await sleep(100);
  chk('LOD不足では深度2に進めない', A.depth === 1, 'depth=' + A.depth);
  T.zout(); await sleep(400);
  chk('ズームアウトで通常視点へ', A.depth === 0 && A.focus === null);
  await clr();                                    // 統一システム: 初回注視の調査ダイアログを読み終える
  // 目録カード棚('2')で「禁帯出」→ エッジ[古語,禁帯出→'8']の発火をバッチで確認
  const [s2x, s2y] = findSpot('2');
  T.setPos(s2x, s2y + 1); await sleep(200);
  T.zin(); await sleep(400); await clr(); T.zout(); await sleep(300);
  chk('2語目「禁帯出」を発見', A.found.includes('禁帯出'));
  // 共鳴: 焦点語「古語」→ e1両語済(→対象'8')・e2相方「深夜の署名」未発見(→その在処'5')が応える
  A.focusWord = '古語';
  const rs2 = T.reso();
  chk('共鳴が「結ばれる対象」を指す', rs2.has('8'), [...rs2].join(','));
  chk('共鳴が「相方の眠る場所」を指す', rs2.has('5'), [...rs2].join(','));
  A.focusWord = null;
  chk('焦点解除で共鳴は消える', T.reso().size === 0);
  const lodBefore = A.lod['8'];
  T.batch(); await sleep(100);
  chk('バッチでエッジ発火 → 施錠書棚(8)のLOD+1', A.lod['8'] === lodBefore + 1, `${lodBefore}→${A.lod['8']}`);
  chk('波紋が登録される', A.ripples.length > 0, A.ripples.length + '件');
  chk('通知文が出る', A.note.length > 0, A.note);
  chk('通知に因果の語ペアが併記される', A.notePair === '「古語」×「禁帯出」', A.notePair);
  // 未確認の成長: 発火した対象('8')にフラグが立つ
  chk('発火対象に「未確認の成長」フラグ', A.grewUnseen['8'] === true);
  // ズームで既読化: フラグ付きスポットを覗くと鎮まる
  A.grewUnseen['1'] = true;
  T.setPos(s1x, s1y + 1); await sleep(200);
  T.zin(); await sleep(300);
  chk('覗くとフラグが消える', !A.grewUnseen['1']);
  T.zout(); await sleep(300); await clr();
  // マップ入場の残響: フラグ付きスポットのあるフロアに入ると波紋が予約される
  A.grewUnseen['3'] = true;
  const nR = A.ripples.length;
  A.lastMapKey = '__test__'; await sleep(400);
  const echo = A.ripples.slice(nR).find(r => r.mapKey === 'f1');
  chk('入場時に残響波紋が予約される', !!echo, echo ? `(${echo.tx},${echo.ty})` : 'なし');
  delete A.grewUnseen['3']; A.ripples.length = 0;
  // 同じエッジは再発火しない
  T.batch(); await sleep(50);
  chk('同一エッジは再発火しない', A.lod['8'] === lodBefore + 1);
  // LOD上昇後の「深いズーム解禁」は、現在マップ(F1)のスポット3で同型検証する
  // （'8'はB1にあり、findSpotは現在マップしか見られないため）
  // エッジ[古語,深夜の署名→'3'] は署名未発見なので、直接LODを与えて「ズーム解禁」の機構だけ確認
  A.lod['3'] = 1;
  const [s3x, s3y] = findSpot('3');
  T.setPos(s3x, s3y + 1); await sleep(200);
  T.zin(); await sleep(300); await clr(); T.zin(); await sleep(600);
  chk('LOD1のスポットは深度2まで寄れる', A.depth === 2, 'depth=' + A.depth);
  chk('深度2で第二の語「潮の匂い」を発見', A.found.includes('潮の匂い'), A.found.join(','));
  T.zout(); T.zout(); await sleep(300); await clr();
  // 注視カード: キャッシュが生成され、静止時の画面にカードの画素がそのまま出ている（=再拡大していない）
  chk('注視カードがキャッシュされている', T.cards.size >= 2, T.cards.size + '枚');
  T.setPos(s1x, s1y + 1); await sleep(200);
  T.zin(); await sleep(700); await clr(); await sleep(800);   // ズーム完了まで待つ（初回調査は消化）
  const card = T.mkCard('1', 1);
  const cvctx = w.document.getElementById('cv').getContext('2d');
  // フルブリード検証: FXなし(mode0)でシーン四隅にも絵がある（旧カードの黒レターボックスでない）
  T.FX.mode = 0; await sleep(400);
  const cornerLum = (x, y) => { const d = cvctx.getImageData(x, y, 4, 4).data;
    let s = 0; for (let j = 0; j < d.length; j += 4) s += d[j] * .3 + d[j+1] * .6 + d[j+2] * .1; return s / (d.length / 4); };
  chk('注視シーンが画面全体を覆う（四隅にも描画がある）',
    cornerLum(4, 4) > 12 && cornerLum(248, 216) > 12,
    `左上${cornerLum(4,4).toFixed(0)} 右下${cornerLum(248,216).toFixed(0)}`);
  // ポスト処理がシーンに乗る: mode3 でビネットにより四隅が中央比で暗くなる
  T.FX.mode = 3; await sleep(400);
  const c3 = cornerLum(4, 4), m3 = cornerLum(126, 110);
  chk('注視シーンにポストFXが乗る（ビネットで隅が中央より暗い）', c3 < m3, `隅${c3.toFixed(0)} 中央${m3.toFixed(0)}`);
  // 鮮鋭度: カード中央領域の隣接画素勾配（エッジ量）が、旧方式相当（16x16をぼかさず7倍拡大した
  // だけの素の絵）に比べ、高精細層の分だけ増えている
  const grad = (ctx2, x0, y0, wdt, hgt) => {
    const d = ctx2.getImageData(x0, y0, wdt, hgt).data; let sum = 0;
    for (let y = 0; y < hgt; y++) for (let x = 1; x < wdt; x++) {
      const i = (y * wdt + x) * 4, j = i - 4;
      sum += Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2]);
    } return sum; };
  chk('カードに1px精度のディテールが乗っている（勾配>0の微細線）',
    grad(card.getContext('2d'), 72, 44, 112, 104) > 0);
  // EPX細分化の単体検証: 対角線パターンで、細分ドットが親ブロックと異なる値を持つ
  // （=単純な整数倍拡大ではなく、実グリッドが細分されている証明）
  const pat = new Uint8ClampedArray(4 * 4 * 4);
  for (let i2 = 0; i2 < 4; i2++) { const o = (i2 * 4 + i2) * 4; pat[o] = 255; pat[o + 3] = 255; }
  for (let i2 = 0; i2 < pat.length; i2 += 4) pat[i2 + 3] = 255;
  const up = T.epx(pat, 4, 4);
  let subdiv = 0;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const c2 = (y * 8 + x) * 4, p2 = ((y >> 1) * 4 + (x >> 1)) * 4;
    if (up[c2] !== pat[p2]) subdiv++;
  }
  chk('EPXが細分ドットを生成する（親ブロックと異なる画素>0）', subdiv > 0, subdiv + '画素');
  // 深度進行で絵が変わる（深度2はEPX×2の64グリッド版）
  const d1 = T.mkCard('1', 1).getContext('2d').getImageData(0, 0, 256, 224).data;
  const d2 = T.mkCard('1', 2).getContext('2d').getImageData(0, 0, 256, 224).data;
  let ndiff = 0; for (let i2 = 0; i2 < d1.length; i2 += 40) if (d1[i2] !== d2[i2]) ndiff++;
  chk('深度1と深度2でシーンが異なる（寄るほど描き直される）', ndiff > 100, ndiff + '点');
  // DoFオーバーライド: 注視中は広帯、非注視は null
  chk('注視中はDoF広帯オーバーライド', (() => { const o = T.dof(); return o && o.band >= 100; })());
  // レイアウト帯の非重複: 名札[nameY-10, nameY+4] / 通知[noteY-10, noteY+4] / 刻印語[wordY, wordY+22]
  const U = w.__T.S && T.ASSOC ? T.ASSOC.ui : null;
  chk('メッセージ帯が重ならない（名札<通知<刻印語<下端パネル余白）',
    U && (U.nameY + 4 < U.noteY - 10) && (U.noteY + 4 < U.wordY) && (U.wordY + 22 <= 196),
    U ? `name${U.nameY} note${U.noteY} word${U.wordY}` : 'no ui');
  // 疑似3D押し出し: 深度2では物体シルエットの右下に暗色の側面が積層される
  // → 物体下端のすぐ右下の画素が、深度1より暗い（押し出し影が存在）
  const pxAt = (ctx2, x, y) => { const d = ctx2.getImageData(x, y, 1, 1).data; return d[0] * .3 + d[1] * .6 + d[2] * .1; };
  const c1x = T.mkCard('1', 1).getContext('2d'), c2x = T.mkCard('1', 2).getContext('2d');
  // 走査: 中央列を下から上へ見て「物体色→床色」に切り替わる境界のすぐ下+右を比較
  const findEdge = (ctx2) => { let prev = pxAt(ctx2, 128, 220);
    for (let y = 219; y > 60; y--) { const v = pxAt(ctx2, 128, y); if (Math.abs(v - prev) > 18) return y + 1; prev = v; } return 200; };
  const e2 = findEdge(c2x);
  const sideDark = pxAt(c2x, 140, Math.min(222, e2 + 3)) < pxAt(c2x, 140, Math.max(2, e2 - 12)) - 8;
  chk('深度2で押し出し側面の暗部が物体下に存在', sideDark, `edge=${e2}`);
  T.zout(); await sleep(400);
  // 調査済みスポットの採取が減光されない（薄いシルエット化の再発防止）
  T.cards.delete('2:1'); S.used.add('2');
  const sc2 = T.mkCard('2', 1).getContext('2d');
  let mx = 0; { const d = sc2.getImageData(96, 60, 64, 80).data;
    for (let i2 = 0; i2 < d.length; i2 += 4) mx = Math.max(mx, d[i2] * .3 + d[i2+1] * .6 + d[i2+2] * .1); }
  chk('調査済みスポットのシーンにも明部がある（減光採取なし）', mx > 150, `最大輝度${mx.toFixed(0)}`);
  // ツリー未登録スポット（玄関'4'）もズーム可能・語なし・上限1
  const [s4x, s4y] = findSpot('4');
  T.setPos(s4x - 1, s4y); await sleep(200);
  const nWords = A.found.length;
  T.zin(); await sleep(500);
  chk('未登録スポットもズーム可能（祭壇等の同型）', A.focus === '4' && A.depth === 1);
  await clr();
  chk('未登録スポットでは語は増えない', A.found.length === nWords);
  T.zin(); await sleep(100);
  chk('未登録スポットの上限は1', A.depth === 1);
  T.zout(); await sleep(300);
  // デバッグボタンは左側へ移動済み（右上のしょうてん窓と被らない）
  const fb = w.document.getElementById('fxBtn');
  chk('FXボタンが左側にある', fb && fb.style.left === '3%' && fb.style.right === 'auto');
  // 戦闘ズーム: 戦闘開始→敵に2段階ズーム→シーン生成→戦闘外でリセット
  T.startB('lurker'); await sleep(600);
  chk('戦闘開始', S.scene === 'battle');
  chk('発見語パネルは戦闘中非表示', w.document.getElementById('wordsPanel').style.display === 'none');
  T.zin(); await sleep(500);
  chk('戦闘中は敵へズームできる', T.ASSOC.focus === '@foe' && T.ASSOC.depth === 1);
  T.zin(); await sleep(900);
  chk('敵は深度2まで', T.ASSOC.depth === 2);
  T.zin(); await sleep(100);
  chk('深度2で上限', T.ASSOC.depth === 2);
  chk('敵シーンがキャッシュされる', T.cards.has('@foe:1') && T.cards.has('@foe:2'));
  chk('敵名DOMは注視中非表示', w.document.getElementById('foes').style.visibility === 'hidden');
  // 戦闘から離脱（にげる相当: シーンを強制mapへ）→ ズーム状態が自動リセット
  S.scene = 'map'; await sleep(500);
  chk('戦闘外へ出るとズーム自動リセット', T.ASSOC.depth === 0 && T.ASSOC.focus === null);
  chk('敵名DOMの表示が復元される', w.document.getElementById('foes').style.visibility === '');
  // === Demo 1: 焦点語・全リスト・セーブ/ロード ===
  // 焦点語の優先発火: 発火可能エッジを2本用意し、焦点語を含む方が先に発火する
  for (const w2 of ['深夜の署名', '欠けた一句', '写本の題']) if (!A.found.includes(w2)) A.found.push(w2);
  // 発火可能: e2[古語×署名→3](焦点なし) / e3[潮の匂い×写本の題→9](焦点あり・リスト先頭側) /
  // e4[欠けた一句×写本の題→7](焦点あり)。焦点語「写本の題」→ 既定順のe2を差し置いて e3 が先に発火するはず
  A.focusWord = '写本の題';
  const lod9 = A.lod['9'] || 0, lod3b = A.lod['3'] || 0;
  T.batch(); await sleep(100);
  chk('焦点語を含むエッジが優先発火する', (A.lod['9'] || 0) === lod9 + 1 && (A.lod['3'] || 0) === lod3b,
    `9:${lod9}->${A.lod['9']} 3:${lod3b}->${A.lod['3']}`);
  A.focusWord = null;
  T.batch(); await sleep(100);
  chk('焦点解除後は残りが既定順で発火', (A.lod['3'] || 0) === lod3b + 1);
  // オーバーレイ: 開いて語をタップ→焦点語が切り替わる
  T.openWords(); await sleep(100);
  chk('発見語オーバーレイが開く', w.document.getElementById('wordsOverlay').style.display === 'block');
  const btn = [...w.document.querySelectorAll('#wordsAll button')].find(b2 => b2.textContent.includes('古語'));
  btn.click(); await sleep(100);
  chk('語タップで焦点語が設定される', A.focusWord === '古語');
  btn2 = [...w.document.querySelectorAll('#wordsAll button')].find(b2 => b2.textContent.includes('古語'));
  chk('焦点語に◎が付く', btn2.textContent.startsWith('◎'));
  btn2.click(); await sleep(100);
  chk('再タップで焦点解除', A.focusWord === null);
  w.document.getElementById('wordsClose').click();
  // セーブ/ロード往復: 状態を書き出し→改変→読み込みで復元
  A.focusWord = '潮の匂い';
  const snap = T.save();
  const foundN = A.found.length, lodSnap = JSON.stringify(A.lod);
  const px2 = S.player.x, py2 = S.player.y, mk2 = S.mapKey, san2 = S.san;
  // 改変
  A.found.length = 0; A.focusWord = null; A.lod['8'] = 0; S.san = 1; T.setPos(1, 1);
  await sleep(100);
  T.load(snap); await sleep(300);
  chk('ロードで発見語が復元', A.found.length === foundN, `${A.found.length}/${foundN}`);
  chk('ロードでLODが復元', JSON.stringify(A.lod) === lodSnap);
  chk('ロードで焦点語が復元', A.focusWord === '潮の匂い');
  chk('ロードで位置・SANが復元', S.player.x === px2 && S.player.y === py2 && S.mapKey === mk2 && S.san === san2,
    `pos(${S.player.x},${S.player.y}) san${S.san}`);
  // === Demo 2: 判定モードとLLM経路（fetchをモックして契約を検証） ===
  const jb2 = w.document.getElementById('judgeBtn');
  chk('判定ボタンが存在（既定スタブ）', jb2 && A.judge === 'stub');
  jb2.click(); await sleep(100);
  chk('クリックでLLMモードへ', A.judge === 'llm');
  // (a) 正常応答: 新規エッジ（発見語2つ・実在スポット）が検証を通って適用される
  const freshA = A.found[0], freshB = A.found[A.found.length - 1];
  const lod6 = A.lod['6'] || 0;
  w.fetch = () => Promise.resolve({ json: () => Promise.resolve({ edge: { a: freshA, b: freshB, target: '6', note: 'テスト応答。' } }) });
  T.batch(); await sleep(300);
  chk('LLM応答の新規エッジが適用される', (A.lod['6'] || 0) === lod6 + 1 && A.fired.has(freshA + '|' + freshB),
    `6:${lod6}->${A.lod['6']}`);
  // (b) 検証却下: 未知の語 → スタブへ劣化（スタブ側は発火可能が残っていれば発火）
  const firedN = A.fired.size;
  w.fetch = () => Promise.resolve({ json: () => Promise.resolve({ edge: { a: '存在しない語', b: freshB, target: '6', note: 'x' } }) });
  T.batch(); await sleep(300);
  chk('未知語の応答は却下される（そのエッジは焼かれない）', !A.fired.has('存在しない語|' + freshB));
  // (b2) ペイロード契約: 直近の却下ペアが rejectedRecent としてサイドカーへ送られる
  let captured = null;
  w.fetch = (url, opt) => { captured = JSON.parse(opt.body); return Promise.resolve({ json: () => Promise.resolve({ edge: { a: null } }) }); };
  T.batch(); await sleep(300);
  chk('ペイロードに直近却下ペアが含まれる', captured && Array.isArray(captured.rejectedRecent)
    && captured.rejectedRecent.some(p2 => p2[0] === '存在しない語'),
    captured ? JSON.stringify(captured.rejectedRecent) : 'no capture');
  // (c) 接続断: fetch reject → llmDown が立ち、ラベルに切断表示
  w.fetch = () => Promise.reject(new Error('conn refused'));
  T.batch(); await sleep(300);
  chk('接続断で劣化フラグが立つ', A.llmDown === true);
  chk('ボタンに切断が表示される', jb2.textContent.includes('切断'));
  jb2.click(); await sleep(100);
  chk('クリックでOFFへ', A.judge === 'off');
  const firedOff = A.fired.size;
  T.batch(); await sleep(200);
  chk('OFFでは何も発火しない', A.fired.size === firedOff);
  jb2.click(); await sleep(100);
  chk('一周してスタブへ戻る', A.judge === 'stub');
  // === LODインフレ上限と深度4の視覚進行 ===
  A.lod['7'] = 3;
  w.fetch = () => Promise.resolve({ json: () => Promise.resolve({ edge: { a: A.found[0], b: A.found[1], target: '7', note: 'x' } }) });
  A.judge = 'llm';
  const fired7 = [...A.fired].length;
  T.batch(); await sleep(300);
  chk('LOD上限(3)のスポットへのLLMエッジは却下される', A.lod['7'] === 3);
  A.judge = 'stub';
  // 深度4のシーン: 深度3と異なる（K拡張＋EPX×3）
  const d3 = T.mkCard('7', 3).getContext('2d').getImageData(0, 0, 256, 224).data;
  const d4 = T.mkCard('7', 4).getContext('2d').getImageData(0, 0, 256, 224).data;
  let nd = 0; for (let i2 = 0; i2 < d3.length; i2 += 40) if (d3[i2] !== d4[i2]) nd++;
  chk('深度4は深度3よりさらに描き直される', nd > 100, nd + '点');
  // === 開発者グラフ ===
  const gb2 = w.document.getElementById('graphBtn');
  chk('グラフボタンが存在', !!gb2);
  gb2.click(); await sleep(600);
  chk('グラフウィンドウが開きライブ更新される', w.document.getElementById('graphWin').style.display === 'block');
  // 判定ログ: これまでのスタブ発火とLLM関連の記録が残っている
  chk('判定ログにスタブ発火が記録されている', A.devLog.some(e2 => e2.ok && e2.src === 'stub'));
  chk('判定ログにLLM却下が記録されている', A.devLog.some(e2 => !e2.ok && e2.src === 'llm'), 
    A.devLog.filter(e2 => !e2.ok).map(e2 => e2.reason).join(','));
  chk('判定ログにLLM採用が記録されている', A.devLog.some(e2 => e2.ok && e2.src === 'llm'));
  w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'g' }));
  await sleep(150);
  chk('Gキーでグラフが閉じる', w.document.getElementById('graphWin').style.display === 'none');
  // === 著述ツリーの到達可能性（コンテンツ契約の機械検査） ===
  const rc = T.reachCheck(T.TREE);
  chk('著述ツリーの全語がLLMなしで到達可能', rc.unreachable.length === 0, '到達不能: ' + (rc.unreachable.join(',') || 'なし'));
  // 検出力の検証（テストのテスト）: 到達経路のエッジを1本抜くと「真名の断片」が到達不能と判定される
  const crippled = { spots: T.TREE.spots, edges: T.TREE.edges.filter(e2 => !(e2[0] === '欠けた一句' && e2[1] === 'увは 読めない')) };
  const rc2 = T.reachCheck(crippled);
  chk('チェッカは循環依存による到達不能を検出できる', rc2.unreachable.includes('真名の断片'), rc2.unreachable.join(','));
  chk('全工程でページエラーなし', pageErrors === 0);
  console.log(log.join('\n'));
  console.log(fails ? `\n${fails} FAIL` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
})();
