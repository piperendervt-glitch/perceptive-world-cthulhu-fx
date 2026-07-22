# フェーズA — シナリオ記述スキーマとビルド

データとエンジンの分離。シナリオは `design/scenario-*.yaml` が真実源であり、
遊べる単一HTMLはそこから生成される。

```
design/scenario-stacks.yaml  ─┐
tools/engine.js               ├─→  tools/build_scenario.py  ─→  stacks-gen.html
tools/template.html          ─┘
```

## 使い方

```bash
pip install pyyaml
python3 tools/build_scenario.py design/scenario-stacks.yaml -o stacks-gen.html
```

`-o` を省くと `<meta.id>-gen.html` になる。生成物には
`GENERATED FILE — 編集しないこと` のバナーが入る。**直すのは YAML か `tools/engine.js`。**

### テスト

**まとめて走らせる。**

```bash
bash tools/run_tests.sh          # Linux / macOS
pwsh tools/run_tests.ps1         # Windows
```

再ビルドして md5 が変わらないこと、改行が LF のままであること、構文、
そして下記のテスト群をひと息で確認する。jsdom はスクラッチディレクトリに
隔離して `NODE_PATH` で解決するので、リポジトリに `node_modules` は入らない。

| テスト | 対象 | 見るもの |
|---|---|---|
| `test_structure.js` | 全生成物 | **到達可能性・連結性・決定論** |
| `test_engine.js` | `stacks-gen.html` | エンジン仕様 155項目 |
| `test_balance.js` | `foghorn-gen.html` | 勝率帯の回帰 |
| `test_stacks.js` | `stacks.html`（凍結） | 手書き版の構造 |

### 検証器とテストの守備範囲

**重ならないように分けてある。**

`build_scenario.py` が見るのは*参照が解決するか*。未定義のノード・敵・手がかり、
座標の範囲外、通行不可なタイルへの配置など。生成前に止まるので、
壊れたデータから壊れたHTMLが出ることはない。

`test_structure.js` が見るのは*実際に歩いて辿り着けるか*。
**隣接するマスがあることと、そこまで到達できることは別**である。
壁で囲われた孤島にスポットを置いても検証器は通ってしまうが、
構造テストは落ちる。連結性（全マップに行けるか）と決定論も同時に見る。

### 再現性

**同じ入力なら、OS・カレントディレクトリ・チェックアウト先によらず
バイト単位で同一の生成物になる。** 再ビルドして md5 が変わらないことが、
ツールチェーンが健全であることの検査になる。

```bash
md5sum stacks-gen.html > /tmp/before.md5
python3 tools/build_scenario.py design/scenario-stacks.yaml -o stacks-gen.html
md5sum -c /tmp/before.md5
```

そのために以下を守っている。

- **改行は常に LF**（`newline="\n"` を明示）。既定のままだと Windows で
  CRLF に変換され、ハッシュが OS 依存になる
- **バナーに焼くパスはリポジトリ相対**。絶対パスを埋めると生成マシンごとに変わる
- Windows で検査する場合、生成物が CRLF でチェックアウトされないよう
  `.gitattributes` に `eol=lf` を指定してある

> 初版のツールはこの2点を両方とも誤っており、Linux 以外では再現性検査が
> 原理的に通らなかった。Windows 環境での検証で発見・修正した。

`build_scenario.py` 自身も生成前に検証を行い、以下を検出して**生成せずに終了する**。

- マップの行幅不揃い
- スポットがマップに配置されていない／隣接できるマスがない
- ワープの着地点が範囲外・通行不可・行き先が未定義
- `gives` で与えられるのに `clues:` に定義がない手がかり（`check` の分岐も含む）
- `combat` が参照する未定義のエンディング
- 未定義のノードへの参照（`spots[].node` / `choices[].next` / `check` の分岐先）
- `label` や遷移先を欠いた選択肢、`target` や分岐を欠いた `check`
- 未定義の能力値を指す `check.stat`
- 未宣言の修正値・スコープ・持ち物への参照（効果・`when`・`check.mod_from` すべて）
- 戦闘コマンドが `damage` / `heal` / `ending` をちょうど1つ持たない
- `dice` の書式誤り、未定義の能力値、どの敵も持たないタグへの `vs`
- 未定義の敵への `battle` / `default_encounter` 参照
- 廃止された旧形式（`combat.foe` / `combat.on_kill`）の残存
- 通行可能なタイルに置かれた遭遇、座標の書式誤り・範囲外
- `foes` の欠落、未定義の敵、通行不可な `cleared_tile`、`target` を欠く `avoid.check`
- 不正な `rules.san.mode`、`bar` モードで `target` を欠く SANチェック、`loss` の書式誤り
- 決着に `ending` / `node` / `revive` が同時指定されている、復帰座標が通行不可・範囲外
- `goto` の未定義マップ・範囲外・通行不可な着地点
- `grade` の未知の項目・非数値・範囲外
- 廃止された旧形式（`spots[].finale` / トップレベル `finale`）の残存

## `when` — 構造化条件

式言語ではなく構造化条件を採用した。パーサという新しい失敗点を持ち込まずに済み、
YAML のまま検証もできる。

| 形 | 意味 |
|---|---|
| 省略 / `null` | 常に真 |
| `{has: clue_id}` | その手がかりを持っている |
| `{flag: name}` | そのフラグが立っている |
| `{mythos_gte: n}` | クトゥルフ神話技能が n 以上 |
| `{clues_gte: n}` | 手がかりを n 個以上持っている |
| `{time_lte: n}` | 残り行動が n 以下 |
| `{not: cond}` | 否定 |
| `{all: [cond, ...]}` | すべて真 |
| `{any: [cond, ...]}` | いずれか真 |

入れ子は自由。

```yaml
when:
  all:
    - {has: callnum}
    - not: {flag: shelf_broken}
    - any: [{mythos_gte: 5}, {has: seal}]
```

## スキーマ

### トップレベル

| キー | 必須 | 内容 |
|---|---|---|
| `meta` | ✓ | `id` `title` `subtitle` `intro_name` `intro` `original` |
| `character` | ✓ | `hp`、`attributes: {str, wil, edu}` |
| `rules` | ✓ | `crit` `fumble` `san` `time` `exclusive_groups` |
| `tiles` | ✓ | `walkable` `passable_extra` `art`（文字→描画種別） |
| `maps` | ✓ | マップごとに `rows` `start` `warps` `light` `caption` |
| `spots` | ✓ | 調査スポット |
| `clues` | | 手がかりのメタデータ（`name` `note`） |
| `temp_madness` | | 一時的狂気の表 |
| `finale` | | 終盤の選択肢 |
| `combat` | | 戦闘 |
| `endings` | ✓ | エンディング |

### `rules.san`（クトゥルフ神話TRPG 7版準拠）

```yaml
san:
  start: 55
  cap_base: 99          # SAN上限 = cap_base − クトゥルフ神話技能
  temp_threshold: 5     # 1回でこの点数以上を失うと一時的狂気
  indefinite_ratio: 5   # 開始SANの 1/5 を累計で失うと不定の狂気
  shaken_penalty: 10    # 「震え」が次のチェックに与える不利
```

SANチェックは 1d100 ロールアンダー。`san: {loss: [1, 6]}` は CoC の `1/1D6`、
つまり成功で1点、失敗で1d6点の喪失。探索・戦闘の判定は 2D6+修正のまま。

### `spots[].states[]`

上から順に `when` を評価し、**最初に一致したもの**を採用する。

| キー | 内容 |
|---|---|
| `when` | 構造化条件 |
| `text` | 本文 |
| `gives` | 手がかりID。`clues:` に定義が必要 |
| `unlocks` | フラグ名。ワープの `requires` などが参照する |
| `mythos` | クトゥルフ神話技能の上昇（副作用としてSAN上限が下がる） |
| `san` | `{loss: [成功時, 失敗時のダイス面数], label: "..."}` |
| `once` | `true` のときのみ使い切り、時間を1消費する |

`spots[].finale: true` は終盤ノードへの入口。

### `nodes` — 汎用ノード（段1）

マップ上の場所ではない分岐・判定を表す。スポットからは `spots[id].node` で入る。

```yaml
spots:
  "B": {name: 最奥, map: b2, icon: dark, node: finale}

nodes:
  finale:
    name: "最奥"
    text:                          # 文字列、または [{when, text}] で条件分岐
      - {when: {clues_gte: 5}, text: "……見当がついている。"}
      - {text: "……分からない。"}
    choices:
      - {label: "封じの一句を唱える", when: {has: seal}, ending: seal}
      - {label: "灯を掲げて対峙する", battle: true}
      - {label: "引き返す",           back: true}
```

`choices[]` は `next` / `ending` / `battle` / `back` / `check` のいずれかを持つ。
`when` で出し分けられるので、手がかりの有無で選択肢が増減する。

### `check` — 汎用判定ノード

**2D6 + 能力値修正 vs 目標値。** SANチェック（1d100 ロールアンダー）とは別系統であり、
混同しないこと。クリティカル12・ファンブル2は既存3本と共通。

```yaml
- label: "岩場から降りる【敏捷判定 目標8】"
  check:
    stat: agi                      # character.attributes のキー
    target: 8
    mod: 0                         # 任意の追加修正（省略可）
    label: "岩場"
    auto_when: {flag: recon}       # 成立していれば振らずに成功（省略可）
    auto_text: "（偵察済み・自動成功）"
    on_success: {text: "...", gives: seal, unlocks: stair, mythos: 1, next: cave}
    on_failure: {text: "...", next: cave}
```

`on_success` / `on_failure` は**両方必須**。それぞれ副作用（`gives` `unlocks` `mythos`）を
適用してから `next` または `ending` へ遷移する。

### `vars` — 修正値（段2）

命名規約つきの汎用カウンタ。キーは `base` または `base@scope` の形を取る。

```yaml
vars:                          # base の宣言。未宣言のキーはビルドで弾かれる
  hit:     {name: "命中"}
  dmg:     {name: "ダメージ"}
  stealth: {name: "隠密"}
scopes: [priest, physical, ritual]   # @ の右側に使える名前
```

参照時は base とその時点で有効な scope の**合計**を取る。

```
varGet('hit', ['priest'])  →  vars['hit'] + vars['hit@priest']
```

これにより「全命中 +1」と「祭司への命中 +2」を同じ仕組みで表現できる。
固定枠にすると敵の数だけキーが増えるため、汎用カウンタを採った。
ただし完全な自由記述にはせず、**base と scope の両方を宣言必須**にして
ビルド時に検証する（打ち間違いが黙って0として扱われるのを防ぐ）。

条件で参照するときは**キー完全一致**であり、スコープ合成をしない。

```yaml
when: {var_gte: {hit: 1}}            # vars['hit'] のみを見る
when: {var_gte: {"hit@priest": 2}}   # vars['hit@priest'] のみを見る
```

判定に効かせるには `check.mod_from` を使う。

```yaml
check:
  stat: agi
  target: 8
  mod_from: [stealth]        # varGet('stealth', scopes) を修正値に加算
  scopes: [priest]
```

### `items` — 持ち物（段2）

```yaml
items:
  sedative: {name: "鎮静剤", desc: "戦闘中に使用。HPとSANを回復する"}
```

付与は効果として、条件は `{item_gte: {sedative: 1}}` で書く。
**消費は戦闘コマンドの一般化（段3）で実装する。** 段2の時点では所持と個数のみ。

### 効果（effect）の共通形

スポットの `states[]` と判定の `on_success` / `on_failure` は、
**同じキー集合**で副作用を書ける。

| キー | 内容 |
|---|---|
| `gives` | 手がかり |
| `unlocks` | フラグ |
| `mythos` | クトゥルフ神話技能（SAN上限が下がる） |
| `vars` | 修正値の加算。`{hit: 1, "hit@priest": 2}` |
| `items` | 持ち物の増減。`{sedative: 2}` |

適用結果は本文の末尾に `【鎮静剤 ×2 ／ 命中（対priest） +2】` の形で示され、
所持一覧（X / B キー）にも「持ち物」「修正」の節として並ぶ。

### `enemies` / `combat` — 戦闘（段3）

敵は図鑑として宣言し、戦闘は敵IDのリストで開始する。

```yaml
enemies:
  deep:   {name: 深きもの, hp: 6, atk: 1, dmg: [1,3], target: 7, tags: [unclean], art: deep}
  priest: {name: 潮の祭司, hp: 18, atk: 2, dmg: [2,5], target: 8, tags: [unclean, priest],
           art: priest, san_on_crit: 3}

nodes:
  altar:
    choices:
      - {label: "踏み込む", battle: [priest, deep]}   # 敵IDのリスト
```

`art` は `cultist` / `deep` / `priest` / `dark`。アセットは持たずプロシージャル描画。

#### コマンドは「キーの有無」で種別を判別する

`damage` / `heal` / `ending` の**ちょうど1つ**を持つこと（ビルド時に検証）。

```yaml
combat:
  enemy_target: 8                  # 敵の命中目標値
  default_encounter: [shelf_thing] # battle: true のときの既定
  actions:
    - key: attack
      label: "こうげき"
      hit:    {stat: str, mod_from: [hit]}
      damage: {dice: [1,6], stat: str, mod_from: [dmg]}
      vs: {unclean: -1}            # タグ別のダメージ補正
    - key: ritual
      label: "ぎしき"
      cost: {san: 3}               # 使用条件かつ消費
      hit:    {stat: wil, mod_from: [hit]}
      damage: {dice: [1,6], flat: 3, stat: wil, mod_from: [dmg]}
      vs: {human: -3}
    - key: med
      label: "ちんせいざい"
      consumes: sedative           # 持ち物を1消費（段2の items）
      heal: {hp: {dice: [1,6], flat: 3}, san: 1}
    - key: flee
      label: "にげる"
      ending: flee
  on_win:    {ending: kill}        # {node: id} や省略（マップへ戻る）も可
  on_death:  {ending: dead}
  on_insane: {ending: mad}
```

使えないコマンドは灰色表示になり、カーソルも飛ばす。

#### 構造化式

命中・ダメージ・回復は共通の形で書く。**式言語は導入しない**（`when` と同じ理由）。

| キー | 意味 |
|---|---|
| `dice` | `[本数, 面数]`。`[1,6]` は 1d6 |
| `flat` | 定数 |
| `stat` | 能力値修正（`character.attributes` から `-8`） |
| `mod_from` | 修正値のキー配列。**敵のタグとIDがスコープになる** |

`mod_from` のスコープは自動で敵から取る。敵が `tags: [unclean]` かつ `id: priest` なら、
`varGet('hit', ['unclean','priest'])` が引かれる。段2の「祭司への命中 +2」が
`vars: {"hit@priest": 2}` と書くだけで効くのはこのため。

#### 決着の遷移

`on_win` / `on_death` / `on_insane` はいずれも `{ending: ...}` か `{node: ...}`。
省略するとマップに戻る（**シナリオ2の道中の遭遇はこの形になる**）。

### `maps[].encounters` — マップ遭遇（段4）

道中の遭遇。**スポットとは分けて宣言する。** 発火条件（隣接）と、
消滅すると通れるようになる点が、スポットと挙動が違うため。

```yaml
tiles:
  art: {"M": encounter}          # 遭遇タイルの見た目

maps:
  cave:
    rows: [..., "xxxxMxxx", ...]  # M は通行不可であること（ビルド時に検証）
    encounters:
      "4,3":
        name: "！ 気配"
        intro: "深きもの が こちらの気配を探っている。"
        foes: [deep]
        fight_label: "たたかう"
        cleared_tile: "f"          # 省略時は walkable の先頭
        gate:                      # 省略可。不成立なら遭遇そのものが起きない
          when: {has: lantern}
          text: "灯がなければ近づけない。"
        avoid:                     # 省略可。あれば「戦う／やり過ごす」の2択になる
          label: "身を潜めてやり過ごす【敏捷判定 目標8】"
          check: {stat: agi, target: 8, mod_from: [stealth]}
          on_success: {text: "息を殺し、脇をすり抜けた。"}
          on_failure: {text: "濡れた岩が鳴った。"}   # 失敗するとそのまま戦闘
```

遭遇タイルは**通行不可でなければならない**。通行可能だと隣接判定より先に
素通りできてしまうため、ビルド時に弾く。

撃破または回避に成功すると `cleared_tile` に書き換わり、通れるようになる。
**遭遇に勝った場合は `combat.on_win` を経由せず、その場でマップに戻る。**
シナリオ全体の決着（`on_win`）と道中の遭遇を取り違えないための分岐である。

`avoid.check` は段1の `check` と同じ構造で、`mod_from` で段2の修正値を参照できる。
失敗時は `on_failure` のテキストを出してからそのまま戦闘に入る。

### `rules.san.mode` — SANの2方式（段5）

**同じ「SAN」という名前で、シナリオごとに別物を指している。** `mode` で分ける。

| | `bar`（シナリオ2） | `coc`（シナリオ3） |
|---|---|---|
| 判定 | 2D6 + 能力値修正 vs `target` | 1d100 ロールアンダー（現在SAN以下で成功） |
| 上限 | `max` で固定 | `cap_base` − クトゥルフ神話技能（変動） |
| `loss[1]` の意味 | **固定値** | **ダイスの面数**（`[1,6]` = CoC の `1/1D6`） |
| 一時的狂気 | 通常なし | `temp_threshold` 点以上の喪失で発生 |
| 不定の狂気 | 通常なし | 累計で開始SANの `1/indefinite_ratio` |

```yaml
rules:
  san:
    mode: bar
    start: 20
    max: 20
    check: {stat: wil}          # 2D6 + mod(wil)
    on_zero: {ending: insane}
```

```yaml
rules:
  san:
    mode: coc
    start: 55
    cap_base: 99
    temp_threshold: 5
    indefinite_ratio: 5
    shaken_penalty: 10
    on_zero: {ending: mad}
```

`loss[1]` の解釈がモードで変わる点は要注意。明示したいときは
`loss_kind: dice | flat` を書けば、モードに関係なく確定する。

一時的狂気と不定の狂気は**宣言があるときだけ働く**。`bar` モードで
`temp_threshold` を書かなければ発生しない。

### 決着の共通形（resolution）

`combat.on_win` / `on_death` / `on_insane` と `rules.san.on_zero` は、
すべて同じ形を取る。**2つ以上を同時に指定するとビルドで弾かれる。**

| 形 | 意味 |
|---|---|
| `{ending: key}` | エンディングへ |
| `{node: id}` | ノードへ |
| `{revive: {...}}` | 復帰（下記） |
| 省略 | マップへ戻る |

```yaml
on_death:
  revive:
    hp: {ratio: 0.5}          # 割合。{dice:[1,6],flat:3} のような式も可
    san: {ratio: 1.0}         # 省略可
    map: f1
    x: 8
    y: 11
    dir: up
    name: "教会"
    text: "教会の長椅子で目を覚ました。まだ、夜は明けていない。"
```

復帰座標は**通行可能でなければならない**（ビルド時に検証）。

### 段6で追加した4つ

シナリオ2を書いていて、スキーマに足りないものが判明した分。

**`goto` — マップ間の移動**。ノードの選択肢や判定の結果から移れる。

```yaml
choices:
  - {label: "崖上の小径を行く", goto: {map: cave, x: 1, y: 1, dir: right}}
```

**`encounters[].san` — 遭遇前の正気度チェック**。`when` で一度きりにし、
`unlocks` で既視フラグを立てる。「初めて深きものを見たとき」がこれ。

```yaml
san:
  when: {not: {flag: seen_unclean}}
  unlocks: seen_unclean
  name: "！ 正気度チェック"
  text: "松明の輪の中に、それは立っていた。……"
  target: 8
  loss: [0, 3]
```

**`encounters[].on_win` — 遭遇ごとの決着**。道中の遭遇は勝ってもマップへ戻るが、
最奥の戦闘だけはエンディングへ送りたい。これがないと**ボスを倒しても
ゲームが終わらない**（実際に段6で踏んだ）。

**`{battle_first: true}` — その戦闘の最初の一撃**。
シナリオ2の「偵察していれば初撃必中」がこれで書ける。

```yaml
auto_when: {all: [{flag: recon}, {battle_first: true}]}
```

### `rules.time` — 予算の扱い

```yaml
time:
  label: "ちょうさ"                # HUD の見出し
  budget: 3                       # 使い切りスポットを何回調べられるか
  exhausted_text: "（調査は3つまで。）"
  on_zero: {ending: dawn}         # 省略すると、使い切っても何も起きない
```

シナリオ2は `on_zero` を持たない。**3つ選んだら岬へ向かうだけで、時間切れは敗北ではない。**
シナリオ3は `{ending: dawn}` を持ち、夜明けで打ち切られる。同じ「予算」でも
役割が違うので、決着を宣言制にした。

### `grade` — シーン別カラーグレーディング（G1）

**表示層のみ。ゲームロジックには一切触れない。**

描画コードは色を直接持たず、32色の固定パレット `P[i]` を参照する。
`P` は `PAL0`（固定パレット）にグレーディングを適用した派生配列で、
**マップ切替時に一度だけ作り直す**。ピクセル単位の後処理をしないので、
費用は「32色ぶんの計算」で済み、60fps を脅かさない。

```yaml
rules:
  grade: {sat: 0.9}                 # シナリオ既定（省略可）
maps:
  town:
    grade: {sat: 0.80, temp: -0.020, lift: 0.05, gamma: 1.04}
```

マップ固有 > シナリオ既定 の順で解決する。

| 項目 | 範囲 | 意味 |
|---|---|---|
| `sat` | 0〜2 | 彩度。1 で変化なし |
| `temp` | -0.2〜0.2 | 色温度。+ で暖色、− で寒色 |
| `lift` | 0〜0.5 | 暗部の持ち上げ（霧・かすみ） |
| `gain` | 0.2〜2 | 全体の明るさ |
| `gamma` | 0.4〜3 | 1 より大きいと中間調が沈む |

変換は **Oklab 空間**で行う。RGB で直接いじると彩度を落としたときに色相が転ぶ。

#### パレットの作り方

`PAL0` は既存の描画色 99 種を Oklab で 32 色へ量子化したもの。
知覚的に孤立した7色（金・警告の赤・霧の青など）は独立枠として保護してある。
**最大ずれ ΔOklab = 0.053、使用頻度で重みづけした平均 0.019。**

色数を減らしても最大ずれが下がらない領域があり、原因は
「他のどの色からも遠い少数のアクセント色」だった。単純なクラスタリングは
総誤差を最小化するので、こうした色を平気で潰す。孤立色を先に確保してから
残りをまとめる方式に変えて、金色や点灯した灯が別の色に化けるのを防いでいる。

#### 制約の担保

- **決定論** … グレーディングは純粋関数で乱数を使わない。
  「何度掛けてもゲーム乱数の列が変わらない」ことをテストで確認している
- **無効化** … `?grade=0` を付けると `P` は `PAL0` と完全一致する
- **直書きの禁止** … 生成物の `<script>` に `fillStyle = '#...'` が
  残っていないことをテストで確認する（HUD の HTML 色は対象外）

### 希少性（scarcity）

```yaml
rules:
  time:
    budget: 16          # 探索に使える行動数
  exclusive_groups: []  # 例: [[library_route, cellar_route]] で相互排他
```

**探索シナリオの緊張は、ここでしか作れない。** `budget` が
時間を消費するスポット数を上回っていると、選択が発生せず、
手がかりの重み・時間・失敗のすべてが同時に失われる
（`docs/SCENARIO_STACKS.md` §5 のプレイテスト結果を参照）。

## 決定論的リプレイ

エンジンは `Math.random()` を使わず、mulberry32 のシード付き擬似乱数を用いる。

```
stacks-gen.html?seed=12345
```

`seed` を省くと起動時に採番され、エンディング画面に `seed=...` として表示される。
**同じ seed と同じ操作列なら、必ず同じ結果になる。**
バグ報告に seed を添えれば、そのまま再現できる。

シナリオ1・2（`index.html` / `cthulhu.html`）は手書きのままで、まだ `Math.random()` を使う。
ただしこれらを個別に修正するのは**推奨しない。** YAML へ移行すれば
決定論は自動的に手に入るので、移行時に一度で片付くほうが無駄がない。

## 何を失ったか

**「開くだけで動く・ビルド不要」ではなくなった。**

`file://` で開いたHTMLは同一ディレクトリの YAML すら読めない（CORS ではなく
file オリジンの制約）。単一HTMLという長所を保ったままデータを分離するには、
ビルド時に埋め込むしかない。

代わりに得たもの:

- シナリオの diff が読める（`design/scenario-stacks.yaml` は約240行、生成物は54KB）
- バランス調整が YAML の数値変更だけで済む
- 生成前にデータが検証される
- 決定論的リプレイ
- 4本目以降はエンジンに触らずに書ける

**生成物そのものは依然として依存なし・単一ファイル・オフライン可**であり、
遊ぶ側から見た性質は変わっていない。ビルドが要るのは書く側だけである。

## 移行状況

| シナリオ | 記述 | 決定論 |
|---|---|---|
| ゴブリン討伐 (`index.html`) | 手書き | 未 |
| 霧笛の鳴る町 (`cthulhu.html`) | 手書き（保存） | 未 |
| 霧笛の鳴る町 (`foghorn-gen.html`) | **YAML** | **対応** |
| 閉架書庫の夜 (`stacks.html`) | 手書き（フェーズC・保存） | 未 |
| 閉架書庫の夜 (`stacks-gen.html`) | **YAML** | **対応** |

手書き版は記録として残す。挙動は生成版と同等だが、今後の変更は生成側にのみ加える。

ゴブリン版は**詳細度（LOD）の設計が固まるまで移行しない**。
19MB の埋め込みアトラスと LOD 実装が本体に組み込まれているため、
いま移行するとアセットパイプラインの決定を全部前倒しで下すことになる
（`docs/LOD_DESIGN.md` を参照）。

### 等価性の確かめ方

生成版と手書き版は乱数系統が違う（手書きは `Math.random()`）ので、1対1では比較できない。
代わりに**バランスが保存されたこと**を回帰ゲートにする。

```bash
NODE_PATH=/tmp/pw-test/node_modules node tools/test_balance.js foghorn-gen.html
```

| ボット | フェーズC（手書き） | 生成版 |
|---|---|---|
| 弱点を見て使い分ける | 8/8 勝利・残HP 4〜14 | 7/8 勝利・残HP 10〜14 |
| 弱点を無視して物理連打 | 1/6 勝利 | 0/8 勝利 |

同じ帯に収まっている。進行不能が出ないことと、同じ seed で同じ結末になることも
同時に確認する。

### 段6で分かったこと（記録）

- **`revive` には現在ひとつも使い手がいない。** 段5で「シナリオ2の
  『教会の長椅子で目を覚ました』がこれにあたる」として実装したが、
  手書き版を読み直すと、あれは**ゲームオーバー画面の文言**であって復帰ではなかった。
  移行の忠実性を優先し、`on_death: {ending: collapse}` としている。
  機能自体はテスト済みで残してあるが、**要求の読み違いから生まれた機能**である
- SAN を使い切る一撃で最奥を倒すと、SAN 0 のまま勝利できる。
  手書き版と同じ挙動なので直していない
