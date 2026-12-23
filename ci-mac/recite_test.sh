#!/bin/bash
# 在 Mac 测试机上用真的鼠标试目录上的"专注"按钮（recite_test.js）
# 用法：bash ci-mac/recite_test.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
[ -d /Applications/Obsidian.app ] || brew install --cask obsidian >/dev/null
D="${RUNNER_TEMP:-/tmp}/cdp-recite"; mkdir -p "$D"; cp "$REPO/ci-mac/recite_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
# 测试笔记库：笔记本"面经"、分区"算法"、一页 ACM输入输出（几个标题）
V="$HOME/专注测试库"
rm -rf "$V"; mkdir -p "$V/.obsidian/plugins" "$V/笔记本/面经/算法"
printf '## 输入\n\n### 读空格隔开的文字输入\n\nm, n = map(int, input().split())\n\n### 读逗号隔开的文字输入\n\nnums = list(map(int, input().split(",")))\n\n## 输出\n\n### 空格分隔\n\nprint(*res)\n' > "$V/笔记本/面经/算法/ACM输入输出.md"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
echo '{"nativeMenus": false}' > "$V/.obsidian/app.json"
CFG="$HOME/Library/Application Support/obsidian"; mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/专注-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/recite_test.js" "$OUT"
code=$?
pkill -x Obsidian || true
exit $code
