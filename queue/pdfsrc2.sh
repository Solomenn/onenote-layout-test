#!/bin/bash
# 找 Obsidian 导出 PDF 以后用什么打开文件：在安装包里搜 printToPDF 前后的代码（用 python 搜）
OUT="$1"
python3 - "$OUT" <<'PY'
import sys, glob, os
out = sys.argv[1]
files = glob.glob('/Applications/Obsidian.app/Contents/Resources/*.asar') + glob.glob(os.path.expanduser('~/Library/Application Support/obsidian/*.asar'))
for f in files:
    b = open(f, 'rb').read()
    res = []
    for key in [b'printToPDF', b'openPath', b'showItemInFolder']:
        i = 0
        while True:
            i = b.find(key, i)
            if i < 0: break
            res.append('--- ' + key.decode() + ' @' + str(i) + '\n' + b[max(0, i-1500):i+1500].decode('utf8', 'replace'))
            i += len(key)
    open(os.path.join(out, os.path.basename(f) + '.txt'), 'w').write('\n\n'.join(res))
    print(f, len(res))
PY
