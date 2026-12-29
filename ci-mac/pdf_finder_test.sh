#!/bin/bash
# 在 Mac 测试机上试：导出 PDF 以后不弹预览，访达打开 PDF 所在的文件夹（pdf_finder_test.js）
# 用法：bash ci-mac/pdf_finder_test.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
[ -d /Applications/Obsidian.app ] || brew install --cask obsidian >/dev/null
D="${RUNNER_TEMP:-/tmp}/cdp-pdf"; mkdir -p "$D"; cp "$REPO/ci-mac/pdf_finder_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
# 测试笔记库：笔记本/测试笔记本/代码/代码.md 一篇空笔记
V="$HOME/导出测试库"
rm -rf "$V"; mkdir -p "$V/.obsidian/plugins" "$V/笔记本/测试笔记本/代码"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
echo '{"nativeMenus": false}' > "$V/.obsidian/app.json"
printf '' > "$V/笔记本/测试笔记本/代码/代码.md"
CFG="$HOME/Library/Application Support/obsidian"; mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/导出-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/pdf_finder_test.js" "$OUT"
code=$?
pkill -x Obsidian || true
exit $code
