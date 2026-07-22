#!/usr/bin/env python3
"""build_scenario.py — design/scenario-*.yaml から単一HTMLを生成する。

    python3 tools/build_scenario.py design/scenario-stacks.yaml -o stacks-gen.html

なぜビルドが要るのか:
    file:// で開いたHTMLからは同一ディレクトリのYAMLすら fetch できない
    （CORS ではなく file オリジンの制約）。「開くだけで動く」を維持したまま
    データとエンジンを分離するには、ビルド時にデータを埋め込むほかない。
    これはフェーズAで支払うことにした代償である。

生成物の性質:
    - 依存なし・単一ファイル・オフライン可（元の3本と同じ）
    - 決定論的リプレイ対応（?seed=12345 で固定）
    - 生成物は編集しないこと。直すのは YAML か tools/engine.js。
    - **再現可能**: 同じ入力なら OS・カレントディレクトリ・チェックアウト先に
      よらずバイト単位で同一の出力になる。改行は常に LF、バナーに焼くパスは
      リポジトリ相対。Windows で md5 検査を行う場合、生成物が CRLF で
      チェックアウトされないよう .gitattributes の eol=lf 指定が必要。
"""
import argparse
import json
import pathlib
import sys

try:
    import yaml
except ImportError:
    sys.exit("PyYAML が必要です:  pip install pyyaml --break-system-packages")

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
PLACEHOLDER = "/*__SCENARIO_JSON__*/ null"
GEN_BANNER = "<!-- GENERATED FILE — 編集しないこと。\n     source: {src}\n     engine: tools/engine.js\n     build : python3 tools/build_scenario.py {src} -o {out}\n-->\n"


def rel_to_root(p: pathlib.Path) -> str:
    """バナーに焼くパス。リポジトリ相対に正規化する。

    絶対パスを埋めると、生成マシンごとに出力が変わって md5 再現性が壊れる。
    リポジトリ外のファイルを渡された場合はファイル名だけに落とす。
    """
    try:
        return p.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return p.name


def load_scenario(path: pathlib.Path) -> dict:
    with path.open(encoding="utf-8") as f:
        data = yaml.safe_load(f)
    required = ["meta", "character", "rules", "tiles", "maps", "spots", "endings"]
    missing = [k for k in required if k not in data]
    if missing:
        sys.exit(f"{path}: 必須キーがありません: {', '.join(missing)}")
    validate(data, path)
    return data


def validate(d: dict, path: pathlib.Path) -> None:
    """壊れたデータで壊れたHTMLを吐かないための最小限の検査。"""
    errs = []

    # マップの行幅が揃っているか
    for name, m in d["maps"].items():
        rows = m.get("rows", [])
        if not rows:
            errs.append(f"map {name}: rows が空")
            continue
        w = len(rows[0])
        bad = [i for i, r in enumerate(rows) if len(r) != w]
        if bad:
            errs.append(f"map {name}: 行幅が不揃い (行 {bad})")

    walk = set(d["tiles"]["walkable"]) | set(d["tiles"].get("passable_extra", []))

    # スポットが宣言どおりのマップに存在し、隣接できるか
    for sid, sp in d["spots"].items():
        mk = sp.get("map")
        if mk not in d["maps"]:
            errs.append(f"spot {sid}: 未知のマップ {mk!r}")
            continue
        rows = d["maps"][mk]["rows"]
        pos = [(x, y) for y, r in enumerate(rows) for x, c in enumerate(r) if c == sid]
        if not pos:
            errs.append(f"spot {sid}: マップ {mk} に配置されていない")
            continue
        x, y = pos[0]
        adj = any(
            0 <= y + dy < len(rows) and 0 <= x + dx < len(rows[0])
            and rows[y + dy][x + dx] in walk
            for dx, dy in ((0, -1), (0, 1), (-1, 0), (1, 0))
        )
        if not adj:
            errs.append(f"spot {sid}: 隣接できるマスがない ({mk} {x},{y})")

    # ワープの着地点が有効か
    for mk, m in d["maps"].items():
        for k, w in (m.get("warps") or {}).items():
            dest = d["maps"].get(w["to"])
            if dest is None:
                errs.append(f"warp {mk}:{k}: 未知の行き先 {w['to']!r}")
                continue
            rows = dest["rows"]
            if not (0 <= w["y"] < len(rows) and 0 <= w["x"] < len(rows[0])):
                errs.append(f"warp {mk}:{k}: 着地点が範囲外")
            elif rows[w["y"]][w["x"]] not in walk:
                errs.append(f"warp {mk}:{k}: 着地点が通行不可 ({rows[w['y']][w['x']]!r})")

    # 参照される手がかり・エンディングが定義されているか
    declared = set((d.get("clues") or {}).keys())
    given = {st["gives"] for sp in d["spots"].values() for st in sp.get("states", []) if st.get("gives")}
    nodes = d.get("nodes") or {}
    for o in nodes.values():
        for c in o.get("choices", []):
            chk = c.get("check") or {}
            for br in (chk.get("on_success"), chk.get("on_failure")):
                if br and br.get("gives"):
                    given.add(br["gives"])
    for c in sorted(given - declared):
        errs.append(f"clue {c!r} が与えられるが clues に定義がない")

    # --- 段2: 修正値（vars）と持ち物（items）の検査 -----------------------
    declared_vars = set((d.get("vars") or {}).keys())
    declared_scopes = set(d.get("scopes") or [])
    declared_items = set((d.get("items") or {}).keys())

    def check_var_key(key, where):
        base, _, scope = key.partition("@")
        if base not in declared_vars:
            errs.append(f"{where}: 未宣言の修正値 {base!r}（vars: に宣言すること）")
        if scope and scope not in declared_scopes:
            errs.append(f"{where}: 未宣言のスコープ {scope!r}（scopes: に宣言すること）")

    def check_item_key(key, where):
        if key not in declared_items:
            errs.append(f"{where}: 未宣言の持ち物 {key!r}（items: に宣言すること）")

    def walk_when(cond, where):
        """when を再帰的に辿り、var_gte / item_gte のキーを検査する。"""
        if not isinstance(cond, dict):
            return
        for k in ("all", "any"):
            for sub in cond.get(k) or []:
                walk_when(sub, where)
        if isinstance(cond.get("not"), dict):
            walk_when(cond["not"], where)
        for key in (cond.get("var_gte") or {}):
            check_var_key(key, f"{where} when.var_gte")
        for key in (cond.get("item_gte") or {}):
            check_item_key(key, f"{where} when.item_gte")

    def check_effect(o, where):
        if not isinstance(o, dict):
            return
        for key in (o.get("vars") or {}):
            check_var_key(key, where)
        for key in (o.get("items") or {}):
            check_item_key(key, where)

    for sid, sp in d["spots"].items():
        for i, st in enumerate(sp.get("states", [])):
            where = f"spot {sid} state[{i}]"
            check_effect(st, where)
            walk_when(st.get("when"), where)

    for nid, n in (d.get("nodes") or {}).items():
        t = n.get("text")
        if isinstance(t, list):
            for i, e in enumerate(t):
                walk_when(e.get("when"), f"node {nid} text[{i}]")
        for i, c in enumerate(n.get("choices", [])):
            where = f"node {nid} choice[{i}]"
            walk_when(c.get("when"), where)
            chk = c.get("check") or {}
            for key in chk.get("mod_from") or []:
                check_var_key(key, f"{where} check.mod_from")
            for sc in chk.get("scopes") or []:
                if sc not in declared_scopes:
                    errs.append(f"{where} check.scopes: 未宣言のスコープ {sc!r}")
            walk_when(chk.get("auto_when"), f"{where} check.auto_when")
            for br in ("on_success", "on_failure"):
                check_effect(chk.get(br), f"{where}.{br}")

    # --- 段1: 汎用ノードの参照検査 ---------------------------------------
    def check_goto(gt, where):
        if gt is None:
            return
        mk = gt.get("map")
        if mk not in d["maps"]:
            errs.append(f"{where}.goto: 未定義のマップ {mk!r}")
            return
        rows = d["maps"][mk]["rows"]
        x, y = gt.get("x"), gt.get("y")
        if x is None or y is None:
            errs.append(f"{where}.goto: x, y が要る")
        elif not (0 <= y < len(rows) and 0 <= x < len(rows[0])):
            errs.append(f"{where}.goto: 座標が範囲外")
        elif rows[y][x] not in walk:
            errs.append(f"{where}.goto: 着地点が通行不可 ({rows[y][x]!r})")

    def check_san_gate(sp, where):
        if sp is None:
            return
        check_san_spec(sp, where)
        walk_when(sp.get("when"), where)

    def check_target(where, node_id=None, ending=None):
        if node_id is not None and node_id not in nodes:
            errs.append(f"{where}: 未定義のノード {node_id!r}")
        if ending is not None and ending not in d["endings"]:
            errs.append(f"{where}: 未定義のエンディング {ending!r}")

    for sid, sp in d["spots"].items():
        if sp.get("node"):
            check_target(f"spot {sid}", node_id=sp["node"])
        if "finale" in sp:
            errs.append(f"spot {sid}: 旧形式の finale が残っている（node: を使うこと）")
    if "finale" in d:
        errs.append("トップレベルの finale は廃止された（nodes: に移すこと）")

    for nid, n in nodes.items():
        if n.get("ending"):
            check_target(f"node {nid}", ending=n["ending"])
        choices = n.get("choices", [])
        if not choices and not n.get("ending") and not n.get("text"):
            errs.append(f"node {nid}: text も choices も ending も無い")
        for i, c in enumerate(choices):
            where = f"node {nid} choice[{i}]"
            if not c.get("label"):
                errs.append(f"{where}: label がない")
            chk = c.get("check")
            acts = [k for k in ("next", "ending", "battle", "back", "check", "goto") if c.get(k)]
            check_goto(c.get("goto"), where)
            check_san_gate(c.get("san"), where)
            if not acts:
                errs.append(f"{where}: next/ending/battle/back/check のいずれも無い")
            check_target(where, node_id=c.get("next"), ending=c.get("ending"))
            if chk:
                if chk.get("stat") and chk["stat"] not in d["character"]["attributes"]:
                    errs.append(f"{where}: 未定義の能力値 {chk['stat']!r}")
                if "target" not in chk:
                    errs.append(f"{where}: check に target がない")
                for br_name in ("on_success", "on_failure"):
                    br = chk.get(br_name)
                    if br is None:
                        errs.append(f"{where}: check に {br_name} がない")
                        continue
                    check_target(f"{where}.{br_name}",
                                 node_id=br.get("next"), ending=br.get("ending"))
                    check_goto(br.get("goto"), f"{where}.{br_name}")

    # --- 段5: SANモードと決着の検査 --------------------------------------
    san = (d["rules"].get("san") or {})
    mode = san.get("mode", "coc")
    if mode not in ("coc", "bar"):
        errs.append(f"rules.san.mode: coc か bar のいずれかにすること（{mode!r}）")
    if mode == "bar":
        stat = (san.get("check") or {}).get("stat")
        if stat and stat not in d["character"]["attributes"]:
            errs.append(f"rules.san.check.stat: 未定義の能力値 {stat!r}")
    else:
        if "cap_base" not in san:
            errs.append("rules.san.cap_base: coc モードでは必須")

    def check_resolution(r, where):
        """{ending} / {node} / {revive} のいずれかを検査する。"""
        if r is None:
            return
        if not isinstance(r, dict):
            errs.append(f"{where}: {{ending}} / {{node}} / {{revive}} で書くこと")
            return
        kinds = [k for k in ("ending", "node", "revive") if r.get(k)]
        if len(kinds) > 1:
            errs.append(f"{where}: {kinds} が同時に指定されている")
        if r.get("ending") and r["ending"] not in d["endings"]:
            errs.append(f"{where}: 未定義のエンディング {r['ending']!r}")
        if r.get("node") and r["node"] not in (d.get("nodes") or {}):
            errs.append(f"{where}: 未定義のノード {r['node']!r}")
        v = r.get("revive")
        if v:
            mk = v.get("map")
            if mk and mk not in d["maps"]:
                errs.append(f"{where}.revive: 未定義のマップ {mk!r}")
            elif mk:
                rows = d["maps"][mk]["rows"]
                x, y = v.get("x"), v.get("y")
                if x is None or y is None:
                    errs.append(f"{where}.revive: map を指定するなら x, y も要る")
                elif not (0 <= y < len(rows) and 0 <= x < len(rows[0])):
                    errs.append(f"{where}.revive: 復帰座標が範囲外")
                elif rows[y][x] not in walk:
                    errs.append(f"{where}.revive: 復帰座標が通行不可 "
                                f"({rows[y][x]!r})")

    check_resolution(san.get("on_zero"), "rules.san.on_zero")

    # 各SANチェックが宣言と噛み合っているか（前方参照されるため早めに定義）
    def check_san_spec(sp, where):
        if not isinstance(sp, dict):
            errs.append(f"{where}: {{loss: [...], target: n}} で書くこと")
            return
        loss = sp.get("loss")
        if not (isinstance(loss, list) and len(loss) == 2):
            errs.append(f"{where}: loss は [成功時, 失敗時] の2要素で書くこと")
        if sp.get("loss_kind") and sp["loss_kind"] not in ("dice", "flat"):
            errs.append(f"{where}.loss_kind: dice か flat にすること")
        if mode == "bar" and "target" not in sp:
            errs.append(f"{where}: bar モードでは target が必須")

    for sid, sp in d["spots"].items():
        for i, st in enumerate(sp.get("states", [])):
            if st.get("san"):
                check_san_spec(st["san"], f"spot {sid} state[{i}].san")

    # --- 段3: 戦闘の検査 --------------------------------------------------
    combat = d.get("combat") or {}
    enemies = d.get("enemies") or {}
    for old_key in ("foe", "on_kill"):
        if old_key in combat:
            errs.append(f"combat.{old_key}: 旧形式が残っている"
                        f"（enemies: と on_win: を使うこと）")
    for key in ("on_win", "on_death", "on_insane"):
        check_resolution(combat.get(key), f"combat.{key}")

    enemy_tags = {t for e in enemies.values() for t in (e.get("tags") or [])}
    for eid, e in enemies.items():
        for k in ("hp", "dmg", "target"):
            if k not in e:
                errs.append(f"enemy {eid}: {k} がない")
        if e.get("dmg") and len(e["dmg"]) != 2:
            errs.append(f"enemy {eid}: dmg は [最小, 最大] で書くこと")

    def check_formula(f, where):
        if f is None or isinstance(f, (int, float)):
            return
        if not isinstance(f, dict):
            errs.append(f"{where}: 式は {{dice, flat, stat, mod_from}} で書くこと")
            return
        if f.get("dice") and len(f["dice"]) != 2:
            errs.append(f"{where}: dice は [本数, 面数] で書くこと")
        if f.get("stat") and f["stat"] not in d["character"]["attributes"]:
            errs.append(f"{where}: 未定義の能力値 {f['stat']!r}")
        for key in f.get("mod_from") or []:
            check_var_key(key, where)

    for i, a in enumerate(combat.get("actions") or []):
        where = f"combat.actions[{i}]"
        if not a.get("label"):
            errs.append(f"{where}: label がない")
        kinds = [k for k in ("damage", "heal", "ending") if a.get(k)]
        if len(kinds) != 1:
            errs.append(f"{where}: damage / heal / ending のいずれか1つを持つこと"
                        f"（現在: {kinds or 'なし'}）")
        check_formula(a.get("hit"), f"{where}.hit")
        check_formula(a.get("damage"), f"{where}.damage")
        for hk in ("hp", "san"):
            check_formula((a.get("heal") or {}).get(hk), f"{where}.heal.{hk}")
        if a.get("consumes"):
            check_item_key(a["consumes"], where)
        if a.get("ending") and a["ending"] not in d["endings"]:
            errs.append(f"{where}: 未定義のエンディング {a['ending']!r}")
        for tag in (a.get("vs") or {}):
            if tag not in enemy_tags:
                errs.append(f"{where}.vs: どの敵も持たないタグ {tag!r}")
        walk_when(a.get("when"), where)
        walk_when(a.get("auto_when"), where)

    for eid in combat.get("default_encounter") or []:
        if eid not in enemies:
            errs.append(f"combat.default_encounter: 未定義の敵 {eid!r}")
    for nid, n in (d.get("nodes") or {}).items():
        for i, c in enumerate(n.get("choices", [])):
            b = c.get("battle")
            if isinstance(b, list):
                for eid in b:
                    if eid not in enemies:
                        errs.append(f"node {nid} choice[{i}]: 未定義の敵 {eid!r}")


    # --- G1: カラーグレーディングの検査 -----------------------------------
    GRADE_RANGE = {
        "sat":   (0.0, 2.0),
        "temp":  (-0.2, 0.2),
        "lift":  (0.0, 0.5),
        "gain":  (0.2, 2.0),
        "gamma": (0.4, 3.0),
    }

    def check_grade(gr, where):
        if gr is None:
            return
        if not isinstance(gr, dict):
            errs.append(f"{where}: grade は {{sat, temp, lift, gain, gamma}} で書くこと")
            return
        for k, v in gr.items():
            if k not in GRADE_RANGE:
                errs.append(f"{where}.grade: 未知の項目 {k!r}"
                            f"（{', '.join(GRADE_RANGE)} のみ）")
                continue
            if not isinstance(v, (int, float)):
                errs.append(f"{where}.grade.{k}: 数値で書くこと")
                continue
            lo, hi = GRADE_RANGE[k]
            if not (lo <= v <= hi):
                errs.append(f"{where}.grade.{k}: {v} は範囲外（{lo}〜{hi}）")

    check_grade((d["rules"] or {}).get("grade"), "rules")
    for mk, m in d["maps"].items():
        check_grade(m.get("grade"), f"map {mk}")

    # --- 段4: マップ遭遇の検査 -------------------------------------------
    for mk, m in d["maps"].items():
        rows = m["rows"]
        for key, e in (m.get("encounters") or {}).items():
            where = f"map {mk} encounter[{key}]"
            try:
                x, y = (int(v) for v in key.split(","))
            except ValueError:
                errs.append(f'{where}: キーは "x,y" の形で書くこと')
                continue
            if not (0 <= y < len(rows) and 0 <= x < len(rows[0])):
                errs.append(f"{where}: 座標が範囲外")
                continue
            tile = rows[y][x]
            if tile in walk:
                errs.append(f"{where}: 遭遇タイル {tile!r} が通行可能。"
                            f"隣接で発火する前に素通りできてしまう")
            if not e.get("foes"):
                errs.append(f"{where}: foes がない")
            for eid in e.get("foes") or []:
                if eid not in enemies:
                    errs.append(f"{where}: 未定義の敵 {eid!r}")
            ct = e.get("cleared_tile")
            if ct is not None and ct not in walk:
                errs.append(f"{where}: cleared_tile {ct!r} が通行不可")
            walk_when((e.get("gate") or {}).get("when"), where)
            check_san_gate(e.get("san"), f"{where}.san")
            check_resolution(e.get("on_win"), f"{where}.on_win")
            av = e.get("avoid")
            if av:
                chk2 = av.get("check") or {}
                if "target" not in chk2:
                    errs.append(f"{where}.avoid: check に target がない")
                if chk2.get("stat") and chk2["stat"] not in d["character"]["attributes"]:
                    errs.append(f"{where}.avoid: 未定義の能力値 {chk2['stat']!r}")
                for k2 in chk2.get("mod_from") or []:
                    check_var_key(k2, f"{where}.avoid.check.mod_from")
                for br in ("on_success", "on_failure"):
                    check_effect(av.get(br), f"{where}.avoid.{br}")

    if errs:
        sys.exit(f"{path}: 検証に失敗しました\n  - " + "\n  - ".join(errs))


def build(src: pathlib.Path, template: pathlib.Path, engine: pathlib.Path,
          out: pathlib.Path) -> None:
    scenario = load_scenario(src)
    head = template.read_text(encoding="utf-8")
    js = engine.read_text(encoding="utf-8")

    if PLACEHOLDER not in js:
        sys.exit(f"{engine}: プレースホルダ {PLACEHOLDER!r} が見つかりません")

    payload = json.dumps(scenario, ensure_ascii=False, separators=(",", ":"))
    js = js.replace(PLACEHOLDER, payload)

    banner = GEN_BANNER.format(src=rel_to_root(src), out=out.name)
    html = banner + head + "<script>\n" + js + "\n</script>\n"
    # newline="\n" を明示。既定だと Windows で \r\n に変換され、
    # 生成物のハッシュが OS 依存になって再現性検査が意味を失う。
    with out.open("w", encoding="utf-8", newline="\n") as f:
        f.write(html)

    kb = len(html.encode("utf-8")) / 1024
    print(f"生成: {out}  ({kb:.1f} KB)")
    print(f"  シナリオ : {scenario['meta']['title']} (id: {scenario['meta']['id']})")
    print(f"  マップ   : {len(scenario['maps'])}")
    print(f"  スポット : {len(scenario['spots'])}")
    print(f"  手がかり : {len(scenario.get('clues') or {})}")
    print(f"  ノード   : {len(scenario.get('nodes') or {})}")
    print(f"  修正値   : {len(scenario.get('vars') or {})}"
          f" / 持ち物 {len(scenario.get('items') or {})}"
          f" / 敵 {len(scenario.get('enemies') or {})}")
    nenc = sum(len(m.get("encounters") or {}) for m in scenario["maps"].values())
    print(f"  遭遇     : {nenc}")
    print(f"  SANモード: {(scenario['rules'].get('san') or {}).get('mode', 'coc')}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("scenario", type=pathlib.Path, help="design/scenario-*.yaml")
    ap.add_argument("-o", "--out", type=pathlib.Path, help="出力HTML（既定: <id>-gen.html）")
    ap.add_argument("--template", type=pathlib.Path, default=HERE / "template.html")
    ap.add_argument("--engine", type=pathlib.Path, default=HERE / "engine.js")
    a = ap.parse_args()

    src = a.scenario if a.scenario.is_absolute() else (pathlib.Path.cwd() / a.scenario)
    if not src.exists():
        sys.exit(f"見つかりません: {src}")
    out = a.out
    if out is None:
        with src.open(encoding="utf-8") as f:
            sid = yaml.safe_load(f)["meta"]["id"]
        out = ROOT / f"{sid}-gen.html"
    build(src, a.template, a.engine, out)


if __name__ == "__main__":
    main()
