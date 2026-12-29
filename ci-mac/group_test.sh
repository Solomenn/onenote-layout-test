#!/bin/bash
# 在 Mac 测试机上看去掉小节以后右栏怎么列（group_test.js）：每一步之后查正文、右栏、左栏、标签栏是不是同一个地方
# 用法：bash ci-mac/group_test.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
brew install --cask obsidian >/dev/null
D="$RUNNER_TEMP/cdp16"; mkdir -p "$D"; cp "$REPO/ci-mac/group_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
V="$HOME/分组测试库"; N="$V/笔记本"
rm -rf "$V"; mkdir -p "$V/.obsidian/plugins" "$N/Anki同步/2026面试准备/项目" "$N/Anki同步/leetcode" "$N/数学/napkin/线性代数" "$N/数学/napkin/分析" "$N/数学/napkin/单页夹" "$N/数学/napkin/空夹" "$N/论文/1 引言" "$N/论文/2 方法/2.1 数据" "$N/论文/2 方法/2.2 训练"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
echo '{"nativeMenus": false, "alwaysUpdateLinks": true}' > "$V/.obsidian/app.json"
for x in "Anki同步/2026面试准备/项目/QA-RSI" "Anki同步/2026面试准备/项目/QA-POPO" "Anki同步/2026面试准备/项目/自我介绍" "Anki同步/leetcode/两数之和" "数学/napkin/散页" "数学/napkin/分析/极限" "数学/napkin/分析/连续" "数学/napkin/线性代数/矩阵" "数学/napkin/线性代数/行列式" "数学/napkin/单页夹/单页夹" "论文/论文"; do printf '## %s\n\n这里是正文。\n' "${x##*/}" > "$N/$x.md"; done
python3 - "$N/论文" <<'PY'
import sys, json
d = sys.argv[1]; n = 12
objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Count %d /Kids [%s] >>' % (n, ' '.join('%d 0 R' % (3 + i) for i in range(n)))] + ['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>'] * n
b = b'%PDF-1.4\n'; off = []
for i, o in enumerate(objs): off.append(len(b)); b += ('%d 0 obj\n%s\nendobj\n' % (i + 1, o)).encode()
x = len(b); b += ('xref\n0 %d\n0000000000 65535 f \n' % (len(objs) + 1)).encode() + b''.join(b'%010d 00000 n \n' % o for o in off) + ('trailer << /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n' % (len(objs) + 1, x)).encode()
open(d + '/原书.pdf', 'wb').write(b)
open(d + '/论文.md', 'w').write('---\n原书: "[[原书.pdf]]"\n页码: 1-12\n---\n## 书页\n')
json.dump({'book': '论文.md', 'sections': {'1 引言': {'start': 1, 'end': 5}, '2 方法': {'start': 6, 'end': 12}, '2 方法/2.1 数据': {'start': 6, 'end': 8}, '2 方法/2.2 训练': {'start': 9, 'end': 12}}}, open(d + '/onl-outline.json', 'w'), ensure_ascii=False)
PY
CFG="$HOME/Library/Application Support/obsidian"; mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/分组-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/group_test.js" "$OUT"
pkill -x Obsidian || true
