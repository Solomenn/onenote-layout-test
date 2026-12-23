#!/bin/bash
# 在 Mac 测试机上试代码块：插 python 代码块、代码块里补全前面写过的名字（codevar_test.js）
# 用法：bash ci-mac/codevar_test.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
[ -d /Applications/Obsidian.app ] || brew install --cask obsidian >/dev/null
D="${RUNNER_TEMP:-/tmp}/cdp-codevar"; mkdir -p "$D"; cp "$REPO/ci-mac/codevar_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
# 测试笔记库：笔记本/测试笔记本/代码/代码.md 一篇空笔记
V="$HOME/代码块测试库"
rm -rf "$V"; mkdir -p "$V/.obsidian/plugins" "$V/笔记本/测试笔记本/代码"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
echo '{"nativeMenus": false}' > "$V/.obsidian/app.json"
printf '' > "$V/笔记本/测试笔记本/代码/代码.md"
CFG="$HOME/Library/Application Support/obsidian"; mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/代码块-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/codevar_test.js" "$OUT"
code=$?
pkill -x Obsidian || true
exit $code
