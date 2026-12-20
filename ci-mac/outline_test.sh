#!/bin/bash
# 在 Mac 测试机上看悬浮目录里标题的加粗、高亮（outline_test.js）：建测试笔记库、装 plugin/ 里的插件、开 Obsidian、跑、关
# 用法：bash ci-mac/outline_test.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
brew install --cask obsidian >/dev/null
D="$RUNNER_TEMP/cdp3"; mkdir -p "$D"; cp "$REPO/ci-mac/outline_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
V="$HOME/目录测试库"
rm -rf "$V"; mkdir -p "$V/.obsidian/plugins" "$V/笔记本/测试笔记本/第一章"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
echo '{"nativeMenus": false}' > "$V/.obsidian/app.json"
printf '# 策略 **梯度**\n\n正文里也有 ==高亮的字==，对比颜色。\n\n## 讲 ==重要性采样== 的一节\n\n正文\n\n## **==又粗又高亮==** 和普通字\n\n正文\n\n## 没有格式的标题\n\n正文\n\n## 84_完全平方数 ![[paste-c6427ef.png]]\n\n正文\n' > "$V/笔记本/测试笔记本/第一章/标题页.md"
CFG="$HOME/Library/Application Support/obsidian"; mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/目录-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/outline_test.js" "$OUT"
pkill -x Obsidian || true
