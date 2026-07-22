#!/usr/bin/env bash
# ============================================================================
#  bootstrap_cthulhu_repo.sh
#
#  perceptive-world-demo を複製し、クトゥルフ神話TRPG風シナリオ
#  「霧笛の鳴る町」(foghorn) を追加した新規リポジトリを作る。
#
#  使い方:
#     # 追加ファイル一式（cthulhu.html / design/ / docs/ / tools/）を
#     # 適当なディレクトリに展開しておく
#     bash tools/bootstrap_cthulhu_repo.sh /path/to/addon-files [新リポジトリ名]
#
#  前提: git / gh (GitHub CLI, 認証済み) が使えること。
#        gh が無い場合は最後の push 手順だけ手動で行う。
# ============================================================================
set -euo pipefail

ADDON_DIR="${1:?第1引数に追加ファイル一式のディレクトリを指定してください}"
NEW_NAME="${2:-perceptive-world-cthulhu}"
SRC_URL="https://github.com/piperendervt-glitch/perceptive-world-demo.git"
WORK="$(pwd)/${NEW_NAME}"

if [ -e "$WORK" ]; then echo "!! ${WORK} が既に存在します"; exit 1; fi

echo "==> 1/5 派生元をクローン"
git clone "$SRC_URL" "$WORK"
cd "$WORK"

echo "==> 2/5 履歴を切り離す（派生元とは独立した新規リポジトリにする）"
rm -rf .git
git init -q -b main

echo "==> 3/5 追加ファイルを配置"
cp "$ADDON_DIR/cthulhu.html"                      ./cthulhu.html
cp "$ADDON_DIR/design/scenario-foghorn.yaml"      ./design/scenario-foghorn.yaml
cp "$ADDON_DIR/docs/SCENARIO_FOGHORN.md"          ./docs/SCENARIO_FOGHORN.md
cp "$ADDON_DIR/README.md"                         ./README.md
cp "$ADDON_DIR/tools/bootstrap_cthulhu_repo.sh"   ./tools/bootstrap_cthulhu_repo.sh

echo "==> 4/5 index.html のタイトル画面にシナリオ2へのリンクを追加"
# (a) クリックハンドラが <a> を飲み込まないようにする
if grep -q "e.target.closest('#zoom')||e.target.closest('.opt')" index.html; then
  perl -0pi -e "s/e\.target\.closest\('#zoom'\)\|\|e\.target\.closest\('\.opt'\)/e.target.closest('#zoom')||e.target.closest('.opt')||e.target.closest('a')/" index.html
  echo "    - click handler: OK"
else
  echo "    !! click handler の該当箇所が見つかりません（手動で確認してください）"
fi
# (b) タイトル画面にリンク行を挿入
if grep -q '<div class="sub">— ゴブリン討伐 —</div>' index.html; then
  perl -0pi -e 's{<div class="sub">— ゴブリン討伐 —</div>}{<div class="sub">— ゴブリン討伐 —</div>\n    <div class="sub" style="font-size:.72em"><a href="cthulhu.html" style="color:#9cf">▶ シナリオ2「霧笛の鳴る町」</a></div>}' index.html
  echo "    - title link: OK"
else
  echo "    !! タイトル画面の該当箇所が見つかりません（手動で確認してください）"
fi

echo "==> 5/5 コミット"
git add -A
git commit -q -m "init: perceptive-world-demo から派生し、クトゥルフ神話TRPG風シナリオ「霧笛の鳴る町」を追加

- cthulhu.html : シナリオ2（単一HTML・埋め込みアセットなし・53KB）
- design/scenario-foghorn.yaml : シナリオデータ（goblin と同一スキーマ + SAN）
- docs/SCENARIO_FOGHORN.md : 設計メモ
- index.html : タイトル画面からシナリオ2へ導線を追加"

echo
echo "完了: ${WORK}"
echo
if command -v gh >/dev/null 2>&1; then
  echo "GitHub に新規リポジトリを作るには:"
  echo "  cd ${WORK} && gh repo create ${NEW_NAME} --public --source=. --remote=origin --push"
else
  echo "GitHub 上で空のリポジトリ ${NEW_NAME} を作成してから:"
  echo "  cd ${WORK}"
  echo "  git remote add origin git@github.com:piperendervt-glitch/${NEW_NAME}.git"
  echo "  git push -u origin main"
fi
