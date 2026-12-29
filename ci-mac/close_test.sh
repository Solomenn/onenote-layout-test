#!/bin/bash
# 在 Mac 测试机上：别的软件盖着 Obsidian 主窗口时关便笺，主窗口不该跳到前面（close_test.js）
# 用法：bash ci-mac/close_test.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
[ -d /Applications/Obsidian.app ] || brew install --cask obsidian >/dev/null
D="${RUNNER_TEMP:-/tmp}/cdp-close"; mkdir -p "$D"; cp "$REPO/ci-mac/close_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
cp "$REPO/ci-mac/hid.py" "$REPO/ci-mac/zorder.py" "$D/"; python3 -m venv "$D/py" && "$D/py/bin/pip" -q install pyobjc-framework-Quartz pyobjc-framework-Cocoa
# 测试笔记库：笔记本"面经"、分区"算法"、两页（ACM输入输出 有标题和代码块）
V="$HOME/便笺测试库"
rm -rf "$V"; mkdir -p "$V/.obsidian/plugins" "$V/笔记本/面经/算法"
printf '正文第一段，复习时看的字。\n\n## 输入\n\n### 读空格隔开的文字输入\n\n```python\nm, n = map(int, input().split())\n```\n\n## 输出\n\n### 空格分隔\n\nprint(*res)\n' > "$V/笔记本/面经/算法/ACM输入输出.md"
printf '## 一面\n' > "$V/笔记本/面经/算法/算法面经题目.md"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
echo '{"nativeMenus": false}' > "$V/.obsidian/app.json"
CFG="$HOME/Library/Application Support/obsidian"; mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/关便笺-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/close_test.js" "$OUT"
code=$?
pkill -x Obsidian || true
pkill -x Calculator; osascript -e 'tell application "Finder" to close every window' || pkill -x Finder # 留着会挡住后面的测试
exit $code
