#!/bin/bash
# 在 Mac 测试机上看 python 代码块的颜色和 claude.ai 渲染的代码页是不是一样（pycolor_test.js，参考在 pycolor_ref.json）
# 用法：bash ci-mac/pycolor_test.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
[ -d /Applications/Obsidian.app ] || brew install --cask obsidian >/dev/null
D="${RUNNER_TEMP:-/tmp}/cdp-pycolor"; mkdir -p "$D"; cp "$REPO/ci-mac/pycolor_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
# 测试笔记库：笔记本/测试笔记本/代码/代码.md 一篇空笔记
V="$HOME/颜色测试库"
rm -rf "$V"; mkdir -p "$V/.obsidian/plugins" "$V/笔记本/测试笔记本/代码"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
echo '{"nativeMenus": false}' > "$V/.obsidian/app.json"
printf '' > "$V/笔记本/测试笔记本/代码/代码.md"
CFG="$HOME/Library/Application Support/obsidian"; mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/颜色-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/pycolor_test.js" "$OUT" "$REPO/ci-mac/pycolor_ref.json"
code=$?
pkill -x Obsidian || true
exit $code
