#!/usr/bin/env bash
# ============================================================================
#  run_tests.sh — 再ビルド・再現性照合・全テストをまとめて走らせる
#
#      bash tools/run_tests.sh
#
#  リポジトリを汚さないため、jsdom はスクラッチディレクトリに隔離して
#  NODE_PATH で解決する（既定: ${TMPDIR:-/tmp}/pw-test）。
#  node_modules / package.json をリポジトリに置かないこと。
# ============================================================================
set -uo pipefail
cd "$(dirname "$0")/.."          # リポジトリ直下へ

SCRATCH="${PW_TEST_DIR:-${TMPDIR:-/tmp}/pw-test}"
FAILED=0
step() { printf '\n\033[1m== %s ==\033[0m\n' "$1"; }
ok()   { printf '  \033[32mOK\033[0m   %s\n' "$1"; }
ng()   { printf '  \033[31mNG\033[0m   %s\n' "$1"; FAILED=$((FAILED+1)); }
skip() { printf '  --   %s\n' "$1"; }

# Python の実体を探す。
# Windows の python3 は Microsoft Store のエイリアススタブであることが多く、
# 「Python was not found」と出して終了する。名前の有無ではなく、
# 実際に import できるかで判定する。
detect_python() {
  for c in python3 python; do
    command -v "$c" >/dev/null 2>&1 || continue
    "$c" -c 'import yaml' >/dev/null 2>&1 && { printf '%s' "$c"; return; }
  done
  if command -v py >/dev/null 2>&1 && py -3 -c 'import yaml' >/dev/null 2>&1; then
    printf 'py -3'; return
  fi
  printf ''
}
# md5sum が無い環境（macOS など）向けの吸収
md5of() {
  if command -v md5sum >/dev/null 2>&1; then md5sum "$1" | cut -d' ' -f1
  elif command -v md5 >/dev/null 2>&1; then md5 -q "$1"
  else printf 'nohash'; fi
}

# ---------------------------------------------------------------------------
step "前提の確認"
PY=$(detect_python)
if [ -n "$PY" ]; then ok "python: $PY（PyYAML あり）"
else ng "PyYAML の入った Python が見つからない（pip install pyyaml）"; exit 1; fi
command -v node >/dev/null 2>&1 && ok "node: $(node --version)" \
  || { ng "node が見つからない"; exit 1; }

mkdir -p "$SCRATCH"
if [ ! -d "$SCRATCH/node_modules/jsdom" ]; then
  printf '  jsdom を %s に導入中...\n' "$SCRATCH"
  (cd "$SCRATCH" && npm i jsdom --silent >/dev/null 2>&1)
fi
[ -d "$SCRATCH/node_modules/jsdom" ] \
  && ok "jsdom（$SCRATCH に隔離）" || { ng "jsdom を導入できなかった"; exit 1; }
export NODE_PATH="$SCRATCH/node_modules"

# ---------------------------------------------------------------------------
# 生成物は design/scenario-<id>.yaml から <id>-gen.html を作る規約。
SCENARIOS=$(ls design/scenario-*.yaml 2>/dev/null \
  | sed 's|design/scenario-||; s|\.yaml$||')

step "再ビルドと再現性の照合"
for id in $SCENARIOS; do
  out="${id}-gen.html"
  # ビルド入力でないYAML（手書きHTML用の旧データ）は生成物が無いので飛ばす
  if [ ! -f "$out" ]; then
    skip "design/scenario-$id.yaml は生成対象でないため飛ばす"
    continue
  fi
  before=$(md5of "$out")
  if ! $PY tools/build_scenario.py "design/scenario-$id.yaml" -o "$out" >/dev/null; then
    ng "$out のビルドに失敗"; continue
  fi
  after=$(md5of "$out")
  if [ "$before" = "$after" ]; then ok "$out  md5 一致  ($before)"
  else ng "$out  md5 不一致  $before → $after"; fi
  cr=$(tr -cd '\r' < "$out" | wc -c | tr -d ' ')
  [ "$cr" = "0" ] && ok "$out  改行LF" || ng "$out  CR が $cr バイト混入"
done

step "構文チェック"
node --check tools/engine.js 2>/dev/null \
  && ok "tools/engine.js" || ng "tools/engine.js"
for f in *-gen.html; do
  [ -f "$f" ] || continue
  $PY - "$f" >/tmp/_inline.js <<'PY'
import sys
s = open(sys.argv[1], encoding='utf-8').read()
sys.stdout.write(s.split('<script>', 1)[1].rsplit('</script>', 1)[0])
PY
  node --check /tmp/_inline.js 2>/dev/null && ok "$f の inline script" || ng "$f の inline script"
done

# ---------------------------------------------------------------------------
run() {   # run <見出し> <合格を示す文字列> <コマンド...>
  local title="$1" needle="$2"; shift 2
  local out; out=$("$@" 2>&1)
  if printf '%s' "$out" | grep -q "$needle"; then
    ok "$title  →  $(printf '%s' "$out" | grep "$needle" | tail -1 | sed 's/^ *//')"
  else
    ng "$title"
    printf '%s\n' "$out" | grep -E 'FAIL|Error' | head -12 | sed 's/^/       /'
  fi
}

step "構造テスト（全シナリオ共通）"
run "到達可能性・連結性・決定論" "STRUCTURE OK" \
  node tools/test_structure.js $(ls *-gen.html 2>/dev/null)

step "シナリオ別テスト"
[ -f stacks-gen.html ] && run "閉架書庫の夜（エンジン仕様）" "ALL PASS" \
  node tools/test_engine.js stacks-gen.html
[ -f foghorn-gen.html ] && run "霧笛の鳴る町（バランス回帰）" "BALANCE OK" \
  node tools/test_balance.js foghorn-gen.html

step "手書き版（凍結）"
[ -f tools/test_stacks.js ] && [ -f stacks.html ] && run "stacks.html" "ALL PASS" \
  node tools/test_stacks.js stacks.html

# ---------------------------------------------------------------------------
printf '\n'
if [ "$FAILED" -eq 0 ]; then
  printf '\033[32m全て通過\033[0m\n'
else
  printf '\033[31m%d 件が失敗\033[0m\n' "$FAILED"
  exit 1
fi
