#!/bin/bash
# 在 Mac 测试机上用真的鼠标试右栏页的标记：红旗、黄星（pagemark_test.js）
# 用法：bash ci-mac/pagemark_test.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
[ -d /Applications/Obsidian.app ] || brew install --cask obsidian >/dev/null
D="${RUNNER_TEMP:-/tmp}/cdp-pagemark"; mkdir -p "$D"; cp "$REPO/ci-mac/pagemark_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
# 测试笔记库：笔记本"面经"、分区"算法"、三页
V="$HOME/标记测试库"
rm -rf "$V"; mkdir -p "$V/.obsidian/plugins" "$V/笔记本/面经/算法"
for x in QA-重要题目 hot20题目 字节重点题 算法-RL公式汇总; do printf "## %s\n" "$x" > "$V/笔记本/面经/算法/$x.md"; done
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
echo '{"nativeMenus": false}' > "$V/.obsidian/app.json"
CFG="$HOME/Library/Application Support/obsidian"; mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/标记-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/pagemark_test.js" "$OUT"
code=$?
pkill -x Obsidian || true
exit $code
