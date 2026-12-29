#!/bin/bash
# 在 Mac 测试机上用真的鼠标右键菜单、收叠栏、关掉的自带标签（ui3_test.js）：建测试笔记库、装 plugin/ 里的插件、开 Obsidian、跑、关
# 用法：bash ci-mac/ui3_test.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
brew install --cask obsidian >/dev/null
D="$RUNNER_TEMP/cdp16"; mkdir -p "$D"; cp "$REPO/ci-mac/ui3_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
V="$HOME/三项测试库"
N="$V/笔记本/测试笔记本"
rm -rf "$V"; mkdir -p "$V/.obsidian/plugins" "$N/第一章/甲" "$N/第一章/乙" "$N/第二章" "$V/笔记本/乙本/乙一" "$V/笔记本/丙本"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
# 测试库里关掉"系统菜单"：Mac 上 Obsidian 默认用系统自带的菜单，网页里读不到菜单项；只改测试库
echo '{"nativeMenus": false}' > "$V/.obsidian/app.json"
printf '# 甲的页\n' > "$N/第一章/甲/甲的页.md"; printf '# 乙的页\n' > "$N/第一章/乙/乙的页.md"
printf '# 第二章的页\n' > "$N/第二章/第二章的页.md"
printf '# 乙一的页\n' > "$V/笔记本/乙本/乙一/乙一的页.md"; printf '# 丙散页\n' > "$V/笔记本/丙本/丙散页.md"
CFG="$HOME/Library/Application Support/obsidian"; mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/三项-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/ui3_test.js" "$OUT" 1
# 退出 Obsidian（让它存好布局），再打开一次：看关掉的搜索会不会又出来
osascript -e 'quit app "Obsidian"' || true; sleep 6; pkill -x Obsidian || true; sleep 2
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 >> "$OUT/三项-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/ui3_test.js" "$OUT" 2
pkill -x Obsidian || true
