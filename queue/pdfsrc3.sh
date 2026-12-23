#!/bin/bash
# 界面那边怎么发 print-to-pdf：搜 "print-to-pdf" 前后的代码
OUT="$1"
python3 - "$OUT" <<'PY'
import sys
out = sys.argv[1]
b = open('/Applications/Obsidian.app/Contents/Resources/obsidian.asar', 'rb').read()
res = []; i = 0
while True:
    i = b.find(b'print-to-pdf', i)
    if i < 0: break
    res.append('--- @' + str(i) + '\n' + b[max(0, i-2500):i+800].decode('utf8', 'replace')); i += 12
open(out + '/print-to-pdf.txt', 'w').write('\n\n'.join(res)); print(len(res))
PY
