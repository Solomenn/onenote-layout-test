#!/bin/bash
# 在 Mac 测试机上装 Obsidian，建一个测试笔记库，装上 plugin/ 里的 OneNote 布局，跑 plugin_test.js（新功能逐项实测、截图）
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
brew install --cask obsidian >/dev/null
defaults read /Applications/Obsidian.app/Contents/Info.plist CFBundleShortVersionString | sed 's/^/Obsidian 版本 /'

# 测试笔记库：插件把 笔记本/ 下的每个文件夹当一个笔记本（设置 rootPath 默认 "笔记本"）
#   笔记本/测试笔记本/第一章/：第一页（有一张图 ![[图.png]]，1024×1024）、第二页（没有旁注的长段落，量右边留白用）
#   笔记本/测试笔记本/第二章/：只有直接放着的一页"第二章总述"，没有小节
V="$HOME/测试库"
mkdir -p "$V/.obsidian/plugins" "$V/笔记本/测试笔记本/第一章" "$V/笔记本/测试笔记本/第二章"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
cp "$REPO/anki-sync/mac/icon.png" "$V/笔记本/测试笔记本/第一章/图.png"
printf '# 第一页\n\n正文 $E=mc^2$\n\n![[图.png]]\n\n==高亮==\n' > "$V/笔记本/测试笔记本/第一章/第一页.md"
LONG=$(for i in 1 2 3 4 5 6; do printf '这一段没有旁注，正文应该铺到右边，右边和左边空得一样多。'; done)
printf '# 第二页\n\n%s\n\n%s\n' "$LONG" "$LONG" > "$V/笔记本/测试笔记本/第一章/第二页.md"
printf '# 第二章总述\n\n总述正文\n' > "$V/笔记本/测试笔记本/第二章/第二章总述.md"

# 告诉 Obsidian 有这个笔记库、打开它（不弹"选笔记库"的窗口）
CFG="$HOME/Library/Application Support/obsidian"
mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"

# --remote-debugging-port=9222：让 plugin_test.js 能进 Obsidian 窗口执行代码、发鼠标事件
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/obsidian控制台.log" 2>&1 &
sleep 25
screencapture -x "$OUT/obsidian-0-打开后.png"
D="$RUNNER_TEMP/cdp"; mkdir -p "$D"; cp "$REPO/ci-mac/plugin_test.js" "$REPO/ci-mac/drag.py" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
QUARTZ_PY="$REPO/game-life/python-mac/bin/python3" node "$D/plugin_test.js" "$OUT" "$V"
code=$?
pkill -x Obsidian || true
exit $code
