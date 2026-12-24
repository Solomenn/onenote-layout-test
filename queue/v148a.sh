#!/bin/bash
OUT="$1"; C="$(dirname "$0")/../ci-mac"
for t in fold pdf_finder pycolor sticky_ms; do
  mkdir -p "$OUT/$t"
  bash "$C/${t}_test.sh" "$OUT/$t" > "$OUT/$t/输出.log" 2>&1
  echo "$t 退出码 $?"
  pkill -x Obsidian; sleep 3
done
