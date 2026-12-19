#!/bin/bash
# 在 Mac 测试机上走一遍"新建小节、点进空小节"（observe_test.js）：建测试笔记库、装 plugin/ 里的插件、开 Obsidian、跑、关
# 用法：bash ci-mac/observe_test.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
brew install --cask obsidian >/dev/null
D="$RUNNER_TEMP/cdp5"; mkdir -p "$D"; cp "$REPO/ci-mac/observe_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
V="$HOME/观察测试库"
rm -rf "$V"; mkdir -p "$V/.obsidian/plugins" "$V/笔记本/测试笔记本/第一章/甲" "$V/笔记本/测试笔记本/第一章/乙"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
for n in 第一页 第二页 第三页; do printf "# $n\n\n正文\n" > "$V/笔记本/测试笔记本/第一章/甲/$n.md"; sleep 1; done
printf '# 乙的页\n' > "$V/笔记本/测试笔记本/第一章/乙/乙的页.md"
CFG="$HOME/Library/Application Support/obsidian"; mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/观察-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/observe_test.js" "$OUT"
pkill -x Obsidian || true
