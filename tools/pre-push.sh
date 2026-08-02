#!/usr/bin/env bash
# ============================================================================
#  tools/pre-push.sh — push 前の門番（pre-push フック本体）
#
#  導入（リポジトリ直下で 1 回だけ）:
#      ln -s ../../tools/pre-push.sh .git/hooks/pre-push
#  （symlink が使えない環境ではコピーでも可: cp tools/pre-push.sh .git/hooks/pre-push）
#
#  検査内容（どれか 1 つでも失敗したら push を中止する）:
#    1. `build_fx.py all` がビルド成果物に差分を出さない
#       （git diff --exit-code -- *-fx.html stacks-assoc.html）
#       → 生成物 stacks-fx.html / cthulhu-fx.html / stacks-assoc.html が
#         ソース（base HTML＋fx_core.js＋アダプタ）と一致していることを保証。
#    2. FX/連想まわりの 8 テストが全て ALL PASS
#
#  リポジトリを汚さないため jsdom / canvas はリポジトリ外のキャッシュに隔離する。
#  キャッシュは「プラットフォーム × lockfile 内容」ごとに分ける:
#      ~/.cache/pw-fx-testdeps/<platform>-<arch>-<sha256(package-lock.json)[:12]>
#  canvas はネイティブバイナリなので OS/arch が変われば作り直す必要があり、
#  package-lock.json が変われば依存が変わったとみなして自動で再構築される。
#  構築は package.json / package-lock.json をコピーして `npm ci`（install
#  スクリプト有効：canvas の prebuilt バイナリ取得のため）で行う。
#  リポジトリ内の node_modules（WSL 側の検証環境等）には一切触れない。解決は
#  NODE_PATH では repo の node_modules に負けるため、canvas/jsdom だけを
#  キャッシュへ強制する解決シム（resolve-shim.js）を `node -r` で挿す。
# ============================================================================
set -uo pipefail

ROOT=$(git rev-parse --show-toplevel 2>/dev/null) || {
  echo "pre-push: git リポジトリ直下で実行できませんでした" >&2; exit 1; }
cd "$ROOT"

# テスト依存キャッシュの基点（PW_TEST_DIR で上書き可）。
CACHE_BASE="${PW_TEST_DIR:-${HOME:-${TMPDIR:-/tmp}}/.cache/pw-fx-testdeps}"
DEPDIR=""     # ensure_node_deps が実際のキャッシュ先を設定する
SHIM_ARG=""   # ensure_node_deps が解決シムのパス（node -r 用）を設定する
FAILED=0
red()   { printf '\033[31m%s\033[0m\n' "$1"; }
green() { printf '\033[32m%s\033[0m\n' "$1"; }
fail()  { red "  NG  $1"; FAILED=$((FAILED+1)); }
ok()    { green "  OK  $1"; }

# --- Python の実体を探す ---------------------------------------------------
# Windows の `python3` は Microsoft Store のエイリアススタブのことが多く、
# 名前はあっても実行すると「Python was not found」で落ちる。実際に import
# できるかで判定する（build_fx.py は stdlib のみなので yaml は不要）。
detect_python() {
  local c
  for c in python3 python; do
    command -v "$c" >/dev/null 2>&1 || continue
    "$c" -c 'import sys' >/dev/null 2>&1 && { printf '%s' "$c"; return; }
  done
  if command -v py >/dev/null 2>&1 && py -3 -c 'import sys' >/dev/null 2>&1; then
    printf 'py -3'; return
  fi
  printf ''
}

# --- package-lock.json の sha256 先頭 12 桁を得る --------------------------
lockfile_hash() {
  local f="$ROOT/package-lock.json" h
  [ -f "$f" ] || { echo "pre-push: package-lock.json が見つからない" >&2; return 1; }
  if command -v sha256sum >/dev/null 2>&1; then
    h=$(sha256sum "$f")
  elif command -v shasum >/dev/null 2>&1; then
    h=$(shasum -a 256 "$f")
  elif command -v openssl >/dev/null 2>&1; then
    h=$(openssl dgst -sha256 "$f")
  else
    echo "pre-push: sha256 を計算する手段が無い（sha256sum/shasum/openssl）" >&2
    return 1
  fi
  # 出力形式は実装差があるため 64 桁 hex を抽出して先頭 12 桁を取る。
  printf '%s\n' "$h" | grep -oiE '[0-9a-f]{64}' | head -1 | cut -c1-12
}

# --- POSIX パスを、その環境の node が読める絶対パスへ変換 ------------------
# Git Bash（MSYS）の node は Windows ネイティブなので `/c/...` を解釈できない。
# cygpath があれば Windows 形式へ、無ければ（Linux/macOS）そのまま返す。
node_path() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else printf '%s' "$1"; fi
}

# --- jsdom / canvas を lockfile 駆動のキャッシュに用意する ------------------
# 重要: リポジトリ内の node_modules（WSL 側の Linux 版 canvas 等）が存在すると
# Node の通常解決（ディレクトリ探索）がそちらを先に掴み、NODE_PATH では
# 上書きできない。そこで `canvas` / `jsdom` の解決だけをキャッシュへ強制する
# 解決シム（resolve-shim.js）を `node -r` で読み込ませる。repo の node_modules
# には一切触れない。
ensure_node_deps() {
  local plat arch hash key
  plat=$(node -p 'process.platform' 2>/dev/null) || plat=unknown
  arch=$(node -p 'process.arch'     2>/dev/null) || arch=unknown
  hash=$(lockfile_hash) || return 1
  key="${plat}-${arch}-${hash}"
  DEPDIR="$CACHE_BASE/$key"

  # canvas / jsdom が揃っていなければ（＝キャッシュ未構築 or lockfile 変更で
  # 別キーになった）package.json / package-lock.json を持ち込んで npm ci する。
  if [ ! -d "$DEPDIR/node_modules/canvas" ] || [ ! -d "$DEPDIR/node_modules/jsdom" ]; then
    printf '  テスト依存を構築中: %s\n' "$DEPDIR"
    mkdir -p "$DEPDIR" || return 1
    cp "$ROOT/package.json" "$ROOT/package-lock.json" "$DEPDIR/" || return 1
    # canvas の prebuilt ネイティブバイナリ取得のため install スクリプトを有効化。
    # （repo の .npmrc は ignore-scripts=true だが、キャッシュ先には持ち込まず
    #   CLI フラグで明示的に上書きする。）
    ( cd "$DEPDIR" && npm ci --ignore-scripts=false >/dev/null 2>&1 ) || return 1
  fi

  # 解決シムを毎回書き出す（キャッシュが旧仕様で作られていても確実に置く）。
  # __dirname 基準で自分の隣の node_modules を canvas/jsdom の解決先にする。
  cat > "$DEPDIR/resolve-shim.js" <<'SHIM'
'use strict';
const Module = require('module');
const path = require('path');
const DEPS = path.join(__dirname, 'node_modules');
const REDIRECT = new Set(['canvas', 'jsdom']);
const orig = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (REDIRECT.has(String(request).split('/')[0])) {
    const opts = Object.assign({}, options, { paths: [DEPS] });
    try { return orig.call(this, request, parent, isMain, opts); } catch (e) { /* fall through */ }
  }
  return orig.call(this, request, parent, isMain, options);
};
SHIM
  SHIM_ARG=$(node_path "$DEPDIR/resolve-shim.js")

  node -r "$SHIM_ARG" \
    -e "require('jsdom'); require('canvas').createCanvas(2,2).getContext('2d')" \
    >/dev/null 2>&1
}

echo "== pre-push: 前提の確認 =="
PY=$(detect_python)
if [ -n "$PY" ]; then ok "python: $PY"; else
  fail "実行可能な Python が見つからない（build_fx.py を走らせられない）"; fi
if command -v node >/dev/null 2>&1; then ok "node: $(node --version)"; else
  fail "node が見つからない"; fi

if [ "$FAILED" -eq 0 ]; then
  if ensure_node_deps; then ok "jsdom / canvas（${DEPDIR} に隔離）"; else
    fail "jsdom / canvas を用意できなかった（キャッシュ: ${DEPDIR:-未設定}）"; fi
fi

# 前提が崩れているならここで打ち切り（誤検知で push を通さないため）。
if [ "$FAILED" -ne 0 ]; then
  echo; red "前提未達のため push を中止します（$FAILED 件）"; exit 1
fi

# --- 1. ビルド再現性 -------------------------------------------------------
echo "== 1. ビルド再現性（build_fx.py all）=="
BUILT_GLOB='*-fx.html stacks-assoc.html stacks-assoc-test.html'
if ! $PY tools/build_fx.py all >/dev/null 2>&1; then
  fail "build_fx.py all の実行に失敗"
else
  # shellcheck disable=SC2086
  if git diff --exit-code -- $BUILT_GLOB >/dev/null 2>&1; then
    ok "ビルド成果物に差分なし（$BUILT_GLOB）"
  else
    fail "ビルド成果物がソースと不一致（再ビルドが必要）:"
    # shellcheck disable=SC2086
    git diff --name-only -- $BUILT_GLOB | sed 's/^/        差分: /' >&2
  fi
fi

# --- 2. テスト（8 本すべて ALL PASS）--------------------------------------
echo "== 2. FX/連想テスト（8 本）=="
run_test() {   # run_test <ラベル> <node 引数...>
  local label="$1"; shift
  # 解決シムを介して canvas/jsdom をキャッシュから読ませる。
  local out; out=$(node -r "$SHIM_ARG" "$@" 2>&1)
  if printf '%s' "$out" | grep -q 'ALL PASS'; then
    ok "$label"
  else
    fail "$label"
    printf '%s\n' "$out" | grep -E 'FAIL|Error|not found' | head -8 \
      | sed 's/^/        /' >&2
  fi
}
run_test "test_stacks.js"                    tools/test_stacks.js
run_test "test_stacks.js stacks-fx.html"     tools/test_stacks.js stacks-fx.html
run_test "test_stacks.js stacks-assoc.html"  tools/test_stacks.js stacks-assoc.html
run_test "test_fx.js"                        tools/test_fx.js
run_test "test_fx_foghorn.js"                tools/test_fx_foghorn.js
run_test "test_assoc.js"                     tools/test_assoc.js
run_test "test_tree_v2.js"                   tools/test_tree_v2.js
run_test "test_vault.js"                     tools/test_vault.js

echo
if [ "$FAILED" -eq 0 ]; then
  green "pre-push: 全チェック通過 — push を許可します"
  exit 0
else
  red "pre-push: $FAILED 件が失敗 — push を中止しました"
  echo "  上記 NG 項目を解消してから再度 push してください。" >&2
  echo "  （ビルド差分なら: $PY tools/build_fx.py all で再生成しコミット）" >&2
  exit 1
fi
