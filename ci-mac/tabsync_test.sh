#!/bin/bash
# 在 Mac 测试机上试：不同笔记本、不同分区的两页各开一个标签页，来回切换时左栏、右栏跟着换（tabsync_test.js）
# 用法：bash ci-mac/tabsync_test.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
[ -d /Applications/Obsidian.app ] || brew install --cask obsidian >/dev/null
D="${RUNNER_TEMP:-/tmp}/cdp-tabsync"; mkdir -p "$D"; cp "$REPO/ci-mac/tabsync_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
# 测试笔记库：两个笔记本，各一个分区、一页
V="$HOME/标签页测试库"
rm -rf "$V"; mkdir -p "$V/.obsidian/plugins" "$V/笔记本/手写代码/模型结构" "$V/笔记本/面经/算法"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
echo '{"nativeMenus": false}' > "$V/.obsidian/app.json"
printf '```python\nimport torch\n```\n' > "$V/笔记本/手写代码/模型结构/手写代码-模型结构.md"
printf '## 两数之和\n' > "$V/笔记本/面经/算法/算法面经题目.md"
CFG="$HOME/Library/Application Support/obsidian"; mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/标签页-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/tabsync_test.js" "$OUT"
code=$?
pkill -x Obsidian || true
exit $code
