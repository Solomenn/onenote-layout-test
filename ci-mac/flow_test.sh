#!/bin/bash
# 在 Mac 测试机上连着做一串操作（flow_test.js）：每一步之后查正文、右栏、左栏、标签栏是不是同一个地方
# 用法：bash ci-mac/flow_test.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
brew install --cask obsidian >/dev/null
D="$RUNNER_TEMP/cdp15"; mkdir -p "$D"; cp "$REPO/ci-mac/flow_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
V="$HOME/连续操作测试库"
A="$V/笔记本/A本"; B="$V/笔记本/B本"
rm -rf "$V"; mkdir -p "$V/.obsidian/plugins" "$A/A1/a甲" "$A/A1/a乙" "$A/A2" "$B/B1/b甲" "$B/B2"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
echo '{"nativeMenus": false}' > "$V/.obsidian/app.json"
for x in "A1/a甲/p1" "A1/a甲/p2" "A1/a乙/p3" "A2/p4"; do printf '# %s\n' "${x##*/}" > "$A/$x.md"; done
for x in "B1/b甲/p5" "B2/p6"; do printf '# %s\n' "${x##*/}" > "$B/$x.md"; done
CFG="$HOME/Library/Application Support/obsidian"; mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/连续-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/flow_test.js" "$OUT"
pkill -x Obsidian || true
