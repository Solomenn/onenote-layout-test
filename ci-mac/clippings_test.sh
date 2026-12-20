#!/bin/bash
# 在 Mac 测试机上照你硬盘上 Clippings 的样子摆一遍（clippings_test.js）：建测试笔记库、装 plugin/ 里的插件、开 Obsidian、跑、关
# 用法：bash ci-mac/clippings_test.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
brew install --cask obsidian >/dev/null
D="$RUNNER_TEMP/cdp7"; mkdir -p "$D"; cp "$REPO/ci-mac/clippings_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
V="$HOME/vPara"
rm -rf "$V"; mkdir -p "$V/.obsidian/plugins" "$V/Clippings/Clippings/你" "$V/Solomen/95%代码有效性"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
echo '{"nativeMenus": false}' > "$V/.obsidian/app.json"
# 和你的设置一样：笔记本放在笔记库最外层（rootPath 是空的），目录拖出来停在窗口右边、钉住
printf '{"rootPath":"","outlinePinned":true,"outlinePos":{"left":800,"top":420},"outlineLevel":2,"collapsed":{"Clippings":false,"Solomen":false}}' > "$V/.obsidian/plugins/onenote-layout/data.json"
printf '# 95%%和5%%有效代码和工程性\n\n正文\n\n## 后续推送\n\n正文\n' > "$V/Solomen/95%代码有效性/95%和5%有效代码和工程性.md"
printf "# 旧剪藏\n" > "$V/Clippings/旧剪藏.md"
printf "#### 删掉的卡片\n" > "$V/Clippings/_回收站.md"
for n in 主流大模型公司技术报告与论文清单 为什么每个朝代到后期都没钱 使用MathAcademy自学大学数学三个月后的一些感想与经验; do printf "# $n\n\n## Clippings 页里的标题\n\n正文\n" > "$V/Clippings/Clippings/$n.md"; sleep 1; done
CFG="$HOME/Library/Application Support/obsidian"; mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/Clippings-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/clippings_test.js" "$OUT"
pkill -x Obsidian || true
