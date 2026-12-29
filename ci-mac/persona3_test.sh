#!/bin/bash
# 在 Mac 测试机上模拟几类人的操作（persona3_test.js）：每一步之后查正文、右栏、左栏、标签栏是不是同一个地方
# 用法：bash ci-mac/persona3_test.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
brew install --cask obsidian >/dev/null
D="$RUNNER_TEMP/cdp18"; mkdir -p "$D"; cp "$REPO/ci-mac/persona3_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
V="$HOME/多人操作测试库3"
A="$V/笔记本/A本"; B="$V/笔记本/B本"
rm -rf "$V"; mkdir -p "$V/.obsidian/plugins" "$A/A1/a甲" "$A/A1/a乙" "$A/A2" "$B/B1/b甲" "$B/B2"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
echo '{"nativeMenus": false, "alwaysUpdateLinks": true}' > "$V/.obsidian/app.json"
for x in "A1/a甲/p1" "A1/a甲/p2" "A1/a乙/p3" "A2/p4"; do printf '# %s\n' "${x##*/}" > "$A/$x.md"; done
for x in "B1/b甲/p5" "B2/p6"; do printf '# %s\n' "${x##*/}" > "$B/$x.md"; done
printf '# p2\n\n看 [[还没有的页]] 这里\n' > "$A/A1/a甲/p2.md"; mkdir -p "$A/A1/a空"
for n in 长甲 长乙; do { for i in $(seq 1 40); do printf '#### %s第 %s 题\n' $n $i; for k in 1 2 3; do printf '%s答 %s-%s：写长一点，让每一题都占上好几行，方便看页面有没有跳到别处去。\n\n' $n $i $k; done; done; [ $n = 长甲 ] && printf '去看 [[长乙]] 吧\n'; } > "$A/A2/$n.md"; done
mkdir -p "$A/A3" "$A/A4" "$A/A5"; for x in A3/父页 A3/子页 A4/一 A4/二 A4/三 A4/四 A5/散一; do printf "%s 的正文\n" "$x" > "$A/$x.md"; sleep 1; done; printf "外面的正文\n" > "$V/落在外面的.md"
CFG="$HOME/Library/Application Support/obsidian"; mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/多人3-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/persona3_test.js" "$OUT"
pkill -x Obsidian || true
