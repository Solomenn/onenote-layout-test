#!/bin/bash
OUT="$1"
# 搜 Obsidian 界面代码里调用"存 PDF"那个函数的地方（找 i.send("print-to-pdf" 所在函数的名字，再搜它被谁调用）
python3 - "$OUT" <<'PY'
import sys, re
out = sys.argv[1]
b = open('/Applications/Obsidian.app/Contents/Resources/obsidian.asar', 'rb').read()
i = b.find(b'i.send("print-to-pdf"')
head = b[i-300:i].decode('utf8', 'replace')
m = re.findall(r'function (\w+)\(o,t\)\{return new Promise', head)
name = m[-1] if m else None
res = ['函数名 ' + str(name)]
if name:
    key = (name + '(').encode(); j = 0
    while True:
        j = b.find(key, j)
        if j < 0: break
        res.append('--- @' + str(j) + '\n' + b[max(0, j-1500):j+600].decode('utf8', 'replace')); j += len(key)
open(out + '/调用处.txt', 'w').write('\n\n'.join(res)); print(res[0], len(res) - 1)
PY
bash "$(dirname "$0")/../ci-mac/pdf_real_test.sh" "$1"
