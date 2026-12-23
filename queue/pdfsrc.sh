#!/bin/bash
# 找 Obsidian 导出 PDF 以后用什么打开文件：在安装包里搜 printToPDF 前后的代码
OUT="$1"
for f in /Applications/Obsidian.app/Contents/Resources/obsidian.asar /Applications/Obsidian.app/Contents/Resources/app.asar; do
  [ -e "$f" ] || continue
  echo "== $f"
  grep -a -o '.\{0,1500\}printToPDF.\{0,2500\}' "$f" > "$OUT/$(basename $f).printToPDF.txt"
  wc -c "$OUT/$(basename $f).printToPDF.txt"
done
ls ~/Library/Application\ Support/obsidian/*.asar 2>/dev/null
for f in ~/Library/Application\ Support/obsidian/*.asar; do
  [ -e "$f" ] || continue
  grep -a -o '.\{0,1500\}printToPDF.\{0,2500\}' "$f" > "$OUT/userdata-$(basename "$f").printToPDF.txt"
done
