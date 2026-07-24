# Perceptive World — Visual Demo (3 scenarios)

ファミコン／スーファミ風のドット絵で、探索と 2D6 ベースのコマンド戦闘を 1 画面で体験できる **見た目デモ**です。
本リポジトリは 3 本のシナリオを収録します。

| | シナリオ | ファイル | アセット |
|---|---|---|---|
| 1 | **ゴブリン討伐** | `index.html` | AI 生成アトラス埋め込み（約 19MB） |
| 2 | **霧笛の鳴る町**（クトゥルフ神話TRPG風） | `cthulhu.html`（手書き）／ `foghorn-gen.html`（YAML生成） | なし・全プロシージャル描画 |
| 3 | **閉架書庫の夜**（探索主体・クトゥルフ神話TRPG風） | `stacks.html`（手書き）／ `stacks-gen.html`（YAML生成） | なし・全プロシージャル描画 |

> **注**: シナリオ2・3 には**手書き版**（`cthulhu.html` / `stacks.html`、フェーズC）と、`design/scenario-*.yaml` からの**YAML生成版**（`foghorn-gen.html` / `stacks-gen.html`、フェーズA）が両方あります。手書き版はフェーズCの記録として保存し、**今後の内容変更は生成側（YAML）に加えて再ビルド**します。詳細は下記「フェーズA」節を参照。

> **派生元 (provenance)**: 本リポジトリは [`perceptive-world-demo`](https://github.com/piperendervt-glitch/perceptive-world-demo) の複製に、シナリオ2を追加したものです。
> さらにその派生元は決定論的TRPGエンジン [`perceptive-world`](https://github.com/piperendervt-glitch/perceptive-world) の `feature/chatgpt-implementation` ブランチです。エンジン本体（`trpg_core`）は含みません。

## クイックスタート

`index.html` または `cthulhu.html` をブラウザで開くだけで動きます（ビルド不要・依存なし・オフライン可）。

- 移動: 矢印キー ／ 決定・調べる: `Z` ／ キャンセル: `X`
- スマホ: 画面の十字キー＋A/B ボタン

## FX版（実験）— ドット絵×動的ライティング

ゲーム本体には手を入れず、`draw()` の後段に動的ライトマップ・投影影・グロー・霧・塵・
ブルーム・チルトシフト・SAN連動色収差等を重ねる非侵襲パッチ。**Vキー/FXボタンで
OFF→ライト→+影→全部 の4段階切替、Bキー/DoFボタンで被写界深度のみ切替**。

| | ファイル | アダプタ |
|---|---|---|
| シナリオ3 閉架書庫の夜 | `stacks-fx.html` | `tools/fx_adapter_stacks.js` |
| シナリオ2 霧笛の鳴る町 | `cthulhu-fx.html` | `tools/fx_adapter_foghorn.js`（灯台の回転灯・窓明かり・敵の赤い眼・潮の燐光） |

共通コアは `tools/fx_core.js`、ビルドは `python3 tools/build_fx.py all`。
設計・検証記録・調整履歴は [`docs/FX_DESIGN.md`](docs/FX_DESIGN.md)。

**連想シナリオの著述（Demo 3: 名無しの都市の写し）**:
シナリオは `design/assoc-tree-stacks.yaml`（語＋系統＋エッジ＋登山道コメント）で著述する。
変更したら契約検証つきコンパイルで JSON を再生成し、ビルドに注入する:
```
python3 tools/tree_compile.py       # 要 pyyaml。契約4項(到達可能性/危険語なし到達/近道/整合)を検証
python3 tools/build_fx.py assoc     # stacks-assoc.html へ注入（assoc-test はミニツリー固定）
```
語の系統: n=通常 / s=封印(完集でノーマルエンド) / d=危険(発見時SANチェック) / h=隠し(三片でトゥルー)。
機構テストは stacks-assoc-test.html（ミニツリー）で回り、本格ツリーは test_tree_v2.js が検査する。

**連想デモ（Demo 2: ローカルLLM判定）**:
`stacks-assoc.html` の左側「判定」ボタンで スタブ→LLM→OFF を切替。LLMモードは
サイドカー経由でローカル Ollama に連想判定を委ねる（接続不可時はスタブへ自動劣化）:
```
python3 tools/assoc_sidecar.py --model qwen2.5:7b     # 既定ポート 8787 / 127.0.0.1のみ
python3 tools/assoc_sidecar.py --mock                 # Ollama不要の動作確認モード
```
LLMの応答はゲーム側の検証層（語の実在・スポットの実在・重複・1バッチ1本）を通過した
ものだけが世界に適用される。

**FXテスト**:
`node tools/test_stacks.js stacks-fx.html`（ロジック43項目）／
`node tools/test_fx.js`（描画15+項目・低SANスイープ negative test）／
`node tools/test_fx_foghorn.js`（foghorn版）

テスト依存（`jsdom` / `canvas`）は 2 系統で用意する:

- **手動テスト**: 各 OS でリポジトリ直下に一度だけ
  `npm ci && npm rebuild canvas --ignore-scripts=false` を実行する
  （`npm ci` は `package-lock.json` で厳密に固定した版を入れ、`canvas` の
  ネイティブバイナリは `.npmrc` の `ignore-scripts=true` を上書きして取得する）。
  以降は `node tools/…` を直接叩けばこの `node_modules` が使われる。
- **push フック**: `tools/pre-push.sh` は上記とは別に、リポジトリ外の
  lockfile 駆動キャッシュ
  （`~/.cache/pw-fx-testdeps/<platform>-<arch>-<lockfileハッシュ>`）へ
  `package.json` / `package-lock.json` を持ち込んで自前で構築するため、
  **フックのための事前準備は不要**。`package-lock.json` が変われば自動で再構築される。

**push 前チェック**（任意・推奨）: `ln -s ../../tools/pre-push.sh .git/hooks/pre-push`（symlink 不可なら `cp`）を一度張ると、push 前に `build_fx.py all` の再現性と上記6テストの ALL PASS を自動検査し、失敗時は push を中止します。

> 派生元: 本リポジトリは [`perceptive-world-cthulhu`](https://github.com/piperendervt-glitch/perceptive-world-cthulhu) の複製に FX層を追加したものです。

## シナリオ2「霧笛の鳴る町」

1928年、マサチューセッツの漁港コールドハーバー。灯台守の息子が消えた。遺体は上がらない——この町では、一度も。

**ゴブリン版との差分は「資源が HP + SAN（正気度）の二本立てである」点のみ。**
2D6＋修正／クリティカル 12／ファンブル 2／準備 3 枠という判定規約は共通です。

- **調査フェーズ** … 町の 5 か所から 3 か所を選ぶ（大学分館・教会・灯台・漁師小屋・岩場）
- **正気度チェック** … 神話的存在との遭遇時に 2D6＋意志。失敗で SAN が減り、0 で発狂エンド
- **戦闘コマンド** … こうげき／ぎしき（SAN 3 消費）／ちんせいざい／にげる
- **弱点** … 「不浄なもの」には物理が通りにくく、人間には儀式が効きにくい。物理一辺倒だとほぼ勝てない
- **遭遇** … 各エンカウントは「戦う」か「身を潜めてやり過ごす（敏捷判定）」を選べる

詳細な設計メモは [`docs/SCENARIO_FOGHORN.md`](docs/SCENARIO_FOGHORN.md)、
データ定義は [`design/scenario-foghorn.yaml`](design/scenario-foghorn.yaml) を参照。

## シナリオ3「閉架書庫の夜」

大学付属図書館の**閉架書庫**。3 フロアにわたる調査スポット 11 箇所を巡り、手がかり（フラグ）を集めて夜を越える、**探索主体**のシナリオです。戦闘は**回避可能な 1 回のみ**——手がかりさえ揃えば一度も戦わずに終われます。

**前 2 作との最大の違いは SAN（正気度）の扱い**です。簡略版の「資源バー」をやめ、クトゥルフ神話TRPG 7 版に準拠しました。

- **SANチェックは 1d100 ロールアンダー**（現在 SAN 以下で成功）。**SAN上限 = 99 − クトゥルフ神話技能**で、調べるほど神話技能が上がり上限が下がる——手がかりは報酬であると同時に負債になる
- 狂気は 3 段階：1 回で 5 点以上喪失 →**一時的狂気**／累計で開始 SAN の 1/5 喪失 →**不定の狂気**／SAN 0 →**永久的狂気**
- **判定規約はあえて混在**：探索・戦闘は既存 2 作と同じ **2D6**、**SANチェックのみ 1d100**。CoC の「上限低下」機構は d100 ロールアンダーでないと意味を持たないため、SAN にだけ忠実版を閉じ込めた（意図的な設計）
- エンディングは**7 種**、うち**戦闘なしで到達できる勝利が 2 種**（封じの一句 `seal` ／ 真名 `name`）

詳細な設計メモ・フェーズA スキーマ草案・未実装項目は [`docs/SCENARIO_STACKS.md`](docs/SCENARIO_STACKS.md) を参照。
ヘッドレス smoke test は [`tools/test_stacks.js`](tools/test_stacks.js)（`jsdom` 上で 43 項目）。

## リポジトリ構成

```
index.html                     … シナリオ1 デモ本体（単一HTML。CSS/JS/Base64アトラス同梱）
cthulhu.html                   … シナリオ2 デモ本体（手書き・フェーズC。単一HTML）
foghorn-gen.html               … シナリオ2 のYAML生成版（フェーズA。design/scenario-foghorn.yaml から生成）
stacks.html                    … シナリオ3 デモ本体（手書き・フェーズC。単一HTML）
stacks-gen.html                … シナリオ3 のYAML生成版（フェーズA。design/scenario-stacks.yaml から生成）
tools/conform.py               … 素材加工スクリプト（AI生成シート → 透過・切出し・アトラス化）
tools/bootstrap_cthulhu_repo.sh… 派生元からこのリポジトリを再構成するスクリプト
tools/test_stacks.js           … シナリオ3 のヘッドレス smoke test（jsdom・43項目）
tools/engine.js                … フェーズA ランタイム（シナリオ非依存。when 評価・シード付き乱数）
tools/template.html            … フェーズA ビルドのHTMLテンプレート
tools/build_scenario.py        … YAML＋テンプレート → 単一HTML 生成（生成前に検証）
tools/test_engine.js           … フェーズA エンジンのテスト（jsdom・シナリオ3構造）
tools/test_balance.js          … シナリオ2 のバランス回帰（フェーズCの実測勝率帯を担保）
tools/test_structure.js        … 全生成物共通の構造テスト（到達可能性・連結性・決定論・起動）
tools/run_tests.ps1            … テスト一括ランナー（Windows。再ビルド・md5・構文・テスト4本）
tools/run_tests.sh             … テスト一括ランナー（Git Bash / Linux）
assets/
  source/                      … AI生成の元シート（Nano Banana 出力の PNG）
  hi/                          … 高精細（詳細度+2用）に加工したスプライト／アトラス
  reference/two_d/goblin/      … 派生元エンジンの正準LODアセット（lod0〜3）※視覚参照
design/
  visual_bible.yaml            … キャラ・画風の視覚記述子（画像生成の一貫性基準）
  image_prompts.yaml           … 画像生成プロンプト集
  scenario-goblin.yaml         … シナリオ1「ゴブリン討伐」ゲームデータ
  scenario-foghorn.yaml        … シナリオ2「霧笛の鳴る町」ゲームデータ
docs/SCENARIO_FOGHORN.md       … シナリオ2 の設計メモ・未実装項目
docs/SCENARIO_STACKS.md        … シナリオ3 の設計メモ・プレイテスト結果・未実装項目
docs/PHASE_A.md                … フェーズA のスキーマ仕様・ビルド手順・代償（ビルド不要性の喪失）
CLAUDE.md                      … 開発の引き継ぎ・作業方針（Claude Code 用）
```

## フェーズA — YAMLノード解釈エンジン（実装済み）

シナリオ3 で洗い出した語彙を `design/scenario-stacks.yaml`（**真実源**）に起こし、
`tools/build_scenario.py` で単一HTML（`stacks-gen.html`）を生成するデータ駆動方式に移行しました。

- **真実源はYAML**: `design/scenario-*.yaml` を編集し、
  `python3 tools/build_scenario.py design/scenario-stacks.yaml -o stacks-gen.html` で再生成する。生成物は手編集しない
- **`when` は構造化条件**（式言語ではない）: `when: {all: [{has: slip}, …]}` のようにデータで書く。
  関数リテラルを廃し、新たな失敗点を持ち込まない
- **決定論的リプレイ対応**: `tools/engine.js` は mulberry32 のシード付き乱数を使い、
  `stacks-gen.html?seed=12345` で同じ結果を再現できる
- **段1: 汎用ノード `nodes` と判定 `check`** — マップ上の場所ではない分岐（`nodes`）と、
  `2D6 + 能力値修正 vs 目標値` の汎用判定（`check`）に対応した。シナリオ2の YAML 移行に向けた土台
- **判定は2系統**: ノードの `check` は **2D6**、SANチェックは **1d100 ロールアンダー**（別系統として併存）
- **段2: 修正値 `vars` と持ち物 `items`** — シナリオ2の準備フェーズ（命中+1／祭司への命中+2 等）の土台
- **`vars` は `base@scope` 形式の汎用カウンタ**で、宣言必須（未宣言の修正値・スコープはビルドで弾かれる）。
  持ち物は所持と個数のみ（消費は段3）
- **段3: 戦闘の一般化** — `enemies` 図鑑、複数の敵とターゲット選択、コスト付きコマンド（SAN消費・消費品）、
  タグ別の属性補正に対応した。命中・ダメージは構造化式 `{dice, flat, stat, mod_from}` で、式言語は導入していない
- **修正値のスコープは敵の `tags` と `id` から自動で決まる**ため、段2の `vars`（例: `hit@priest`）が
  戦闘側に何も足さずそのまま効く
- **段4: マップ遭遇と回避** — `maps[].encounters` に対応した。遭遇はスポットとは別枠で、
  隣接で発火し、撃破または回避（段1の `check`）でタイルが開放される
- 遭遇に勝った場合はシナリオ全体の決着（`on_win` 等）ではなく**その場でマップへ戻る**
- **段5: SAN の2方式** — `rules.san.mode` の `bar`（2D6＋能力値 vs 目標値・上限固定）と
  `coc`（1d100 ロールアンダー・上限が神話技能で変動）。同じ「SAN」でもシナリオごとに別物を指すため分けている
- **決着を共通形に統一** — `on_win` / `on_death` / `on_insane` / `on_zero` はいずれも
  `{ending}` / `{node}` / `{revive}` / 省略 のどれか。`revive` による敗北復帰を追加した
- **段6a: シナリオ2「霧笛の鳴る町」の移行完了** — `design/scenario-foghorn.yaml` をビルド入力へ全面的に
  書き換え、`foghorn-gen.html` を生成できるようにした。これでシナリオ2・3 がどちらもデータ駆動になった
- **等価性はバランス回帰で担保**: 手書き版は `Math.random()` のため1対1比較できないので、
  [`tools/test_balance.js`](tools/test_balance.js) がフェーズCの実測勝率帯（弱点重視ボットはほぼ勝つ／
  物理連打ボットは勝ちにくい／進行不能が出ない）を回帰ゲートにする
- **代償: 「ビルド不要」ではなくなった。** ただし生成物は依存なし・単一ファイル・オフライン可のままで、
  ビルドが要るのは**書く側だけ**。手書きの `stacks.html`（フェーズC）は記録として保存する
- 詳細（スキーマ仕様・ビルド手順・失ったもの）は [`docs/PHASE_A.md`](docs/PHASE_A.md) を参照

### テスト

- 一括実行は `powershell -ExecutionPolicy Bypass -File tools\run_tests.ps1`（Windows）／
  `bash tools/run_tests.sh`（Git Bash / Linux）。再ビルド・md5照合・改行チェック・構文・テスト4本を
  まとめて走らせ、最後に `ALL GATES PASSED` を出す。**jsdom はスクラッチに隔離される**ため、
  `NODE_PATH` を手で渡す必要はない
- **検証器（`build_scenario.py`）とテストは守備範囲が違う**。前者は生成前に**参照が解決するか**を見る。
  後者（`tools/test_structure.js`）は**実際に歩いて辿り着けるか**を見る。隣接するマスがあることと
  到達できることは別で、壁で囲った孤島にスポットを置くと検証器は通るが構造テストは落ちる

### ビジュアル（G1）

- 描画色を**32色の固定パレット**に統一し、**シーン別カラーグレーディング**を追加した
  （霧笛編は町を寒色・低彩度に／洞窟でさらに沈める、閉架編は降りるほど彩度と明度を落とす）
- グレーディングは **Oklab 空間でパレットに対して**行う。ピクセル単位の後処理がないため、
  コストは32色ぶんの計算に収まる（`maps[].grade` / `rules.grade` で `sat/temp/lift/gain/gamma` を宣言）
- **表示層のみの変更で、ゲームロジック・判定規約・バランスには触れていない**。
  グレーディングはゲーム乱数を消費しない純粋関数で、決定論的リプレイを壊さない
- `?grade=0` で無効化でき、パレットが元の32色に戻る

## 現在の最優先タスク

- **詳細度（LOD）**: 3 本共通で未実装。詳細度を「視覚（絵）」と「情報（記述）」の 2 軸に分離し、
  **アセット生成を待たずに実装できる情報軸を先に**進める方針。探索シナリオの「淡々と進む」問題に直接効く。
  設計は [`docs/LOD_DESIGN.md`](docs/LOD_DESIGN.md) を参照
- **ゴブリン版（シナリオ1）の YAML 移行は保留**: `index.html` は 19MB の埋め込みアトラスと
  LOD 実装が本体に組み込まれており、LOD の設計（[`docs/LOD_DESIGN.md`](docs/LOD_DESIGN.md)）が
  固まるまで移行しない。先に情報軸の LOD を固めてから着手する
- **シナリオ1**: ズームの「詳細度+2」表示を高精細画像（Nano Banana 出力）に置き換える（`CLAUDE.md` 参照）
- **シナリオ2**: 詳細度（LOD）システムが未実装。現状 `#zoom` UI は常時非表示。
  `design/visual_bible.yaml` に霧笛編の視覚記述子を追記し、`design/image_prompts.yaml` に
  調査員・深きもの・潮の祭司・灯台・海蝕洞のプロンプトを追加するところから。

## ライセンス / 権利

- コード・素材の取り扱いは派生元リポジトリの方針に従う。AI生成画像の権利表記が必要な場合は別途追記。
- **シナリオ2・シナリオ3はいずれもオリジナル作品**であり、既存の商業シナリオの翻案ではありません。
  用いている神話語彙は H.P.ラヴクラフト作品（パブリックドメイン）由来のもの、および本作の創作地名のみです。
  *Call of Cthulhu* は Chaosium Inc. の登録商標であり、本リポジトリはその許諾・後援を受けたものではありません
  （ルールも 2D6 系の独自解決に置き換えており、同システムの再現ではありません）。
