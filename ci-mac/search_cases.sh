#!/bin/bash
# 在 Mac 测试机上把全局搜索的各种用法都点一遍（search_cases.js）：建测试笔记库、装 plugin/ 里的插件、开 Obsidian、跑、关
# 用法：bash ci-mac/search_cases.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
brew install --cask obsidian >/dev/null
D="$RUNNER_TEMP/cdp2"; mkdir -p "$D"; cp "$REPO/ci-mac/search_cases.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
V="$HOME/搜索各种用法测试库"
rm -rf "$V"
mkdir -p "$V/.obsidian/plugins" "$V/笔记本/测试笔记本/第一章"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
# 长笔记：600 行；第 200、500 行（从 0 数）都是"重复行丙"，第 300 行是标题"目标标题乙"，第 450 行是"这里是要找的目标词甲"
python3 - "$V/笔记本/测试笔记本/第一章/长笔记.md" <<'PY'
import sys
rows = [f'第 {i} 行，这一行是普通的文字，用来把笔记撑长。' for i in range(600)]
rows[0] = '# 长笔记'
rows[200] = rows[500] = '重复行丙'
rows[300] = '## 目标标题乙'
rows[450] = '这里是要找的目标词甲'
open(sys.argv[1], 'w').write('\n'.join(rows) + '\n')
PY
printf '# 另一页\n\n另一页的正文\n' > "$V/笔记本/测试笔记本/第一章/另一页.md"
# 格式页：加粗、链接显示名；一页 12 处"多处词丁"；满额页：1100 行都有"满额词戊"
python3 - "$V/笔记本/测试笔记本/第一章" <<'PY'
import sys, os
d = sys.argv[1]
rows = [f'格式页第 {i} 行。' for i in range(60)]
rows[0] = '# 格式页'
rows[20] = '这一行有 **重要性**采样 的说法'
rows[30] = '见 [[另一页|近端策略优化]] 这一节'
for k in range(12): rows[35 + k * 2] = f'多处词丁 第 {k + 1} 处'
open(os.path.join(d, '格式页.md'), 'w').write('\n'.join(rows) + '\n')
open(os.path.join(d, '满额页.md'), 'w').write('# 满额页\n' + '\n'.join(f'满额词戊 {i}' for i in range(1100)) + '\n')
PY
CFG="$HOME/Library/Application Support/obsidian"
mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/搜索各种用法-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/search_cases.js" "$OUT"
pkill -x Obsidian || true
