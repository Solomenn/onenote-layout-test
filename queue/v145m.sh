#!/bin/bash
OUT="$1"; C="$(dirname "$0")/../ci-mac"
for t in quiet menu persona3 observe tabsync pagemark; do
  mkdir -p "$OUT/$t"
  bash "$C/${t}_test.sh" "$OUT/$t" > "$OUT/$t/输出.log" 2>&1
  echo "$t 退出码 $?"
  pkill -x Obsidian; sleep 3
done
