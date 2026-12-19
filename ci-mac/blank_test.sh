#!/bin/bash
# 在 Mac 测试机上走一遍"新建小节、点进空小节"（blank_test.js）：建测试笔记库、装 plugin/ 里的插件、开 Obsidian、跑、关
# 用法：bash ci-mac/blank_test.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
brew install --cask obsidian >/dev/null
D="$RUNNER_TEMP/cdp4"; mkdir -p "$D"; cp "$REPO/ci-mac/blank_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
V="$HOME/空小节测试库"
rm -rf "$V"; mkdir -p "$V/.obsidian/plugins" "$V/笔记本/测试笔记本/第一章"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
printf '# 第一页\n\n总述里的第一页，正文。\n\n## 一节\n\n正文\n' > "$V/笔记本/测试笔记本/第一章/第一页.md"
sleep 1
printf '# 第二页\n\n正文\n' > "$V/笔记本/测试笔记本/第一章/第二页.md"
# 第二章：以前的版本留下的样子——散落着一页"散落页"，小节"甲"里有一页，小节"你"是空的（标签栏上原来会有"总述"）
mkdir -p "$V/笔记本/测试笔记本/第二章/甲" "$V/笔记本/测试笔记本/第二章/你"
printf '# 散落页\n\n正文\n' > "$V/笔记本/测试笔记本/第二章/散落页.md"
printf '# 甲里的页\n\n正文\n' > "$V/笔记本/测试笔记本/第二章/甲/甲里的页.md"
CFG="$HOME/Library/Application Support/obsidian"; mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/空小节-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/blank_test.js" "$OUT"
pkill -x Obsidian || true
