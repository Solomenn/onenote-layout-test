#!/bin/zsh
# 访达右键「快速操作 → 添加到 Obsidian」用的小脚本（Mac 上代替 onel-add.ps1）
# 谁调用：快速操作「添加到 Obsidian」（装好后在 ~/Library/Services/添加到 Obsidian.workflow），
#   访达里选中的每个文件的路径作为一个参数传进来
# 作用：把每个文件路径编码后交给 Obsidian（obsidian://onel-add?file=…），
#       插件收到后把文件复制成 资源库"临时" → 笔记本"临时" → 分区"临时" → 小节"临时" 里的一页
# 例：右键 /Users/me/下载/a b.pdf → 编码成 %2FUsers%2Fme%2F%E4%B8%8B%E8%BD%BD%2Fa%20b.pdf → 打开 obsidian://onel-add?file=…

# Obsidian 现在开着吗？
#   没开 → 先打开 Obsidian，等 4 秒让插件装好 onel-add 的接收，再交文件
#   开着 → 照常执行
if ! pgrep -xq Obsidian; then
  open -a Obsidian || exit 1
  sleep 4
fi

# 选中了几个文件 → 一个一个交，每交一个等 0.5 秒，免得几个文件同时到、同时建"临时"文件夹
for p in "$@"; do
  enc=$(osascript -l JavaScript -e 'function run(argv) { return encodeURIComponent(argv[0]) }' "$p")
  open "obsidian://onel-add?file=$enc"
  sleep 0.5
done
