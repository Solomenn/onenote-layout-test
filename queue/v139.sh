#!/bin/bash
# OneNote 布局 1.39.0：切换标签页时左栏展开当前笔记本、点两下笔记本收起、删除不带撤销
OUT="$1"; C="$(dirname "$0")/../ci-mac"
for t in tabsync observe persona2 persona3 move click; do
  mkdir -p "$OUT/$t"
  bash "$C/${t}_test.sh" "$OUT/$t" > "$OUT/$t/输出.log" 2>&1
  echo "$t 退出码 $?"
  pkill -x Obsidian; sleep 3
done
