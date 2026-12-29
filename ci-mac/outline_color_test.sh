#!/bin/bash
# 在 Mac 测试机上：目录里右键一个标题标颜色，⌘R 标黄（outline_color_test.js）
# 用法：bash ci-mac/outline_color_test.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
[ -d /Applications/Obsidian.app ] || brew install --cask obsidian >/dev/null
D="${RUNNER_TEMP:-/tmp}/cdp-outline-color"; mkdir -p "$D"; cp "$REPO/ci-mac/outline_color_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
cp "$REPO/ci-mac/hid.py" "$D/"; python3 -m venv "$D/py" && "$D/py/bin/pip" -q install pyobjc-framework-Quartz
# 测试笔记库：笔记本"面经"、分区"算法"、两页（ACM输入输出 有标题和代码块）
V="$HOME/便笺测试库"
rm -rf "$V"; mkdir -p "$V/.obsidian/plugins" "$V/笔记本/面经/算法"
python3 - "$V/笔记本/面经/算法" <<'PY'
import struct, sys, zlib
def png(p, w, h, c):
    raw = b''.join(b'\0' + bytes(c) * w for _ in range(h)); ch = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    open(p, 'wb').write(b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b''))
d = sys.argv[1]; png(d + '/图甲.png', 900, 500, (90, 140, 220)); png(d + '/tu yi.png', 300, 200, (230, 150, 60))
open(d + '/题.md', 'w').write('## 84_一张图 ![[图甲.png]]\n\n正文\n\n## 85_没有图\n\n![[图甲.png]]\n\n## 86_两张图 ![[图甲.png|300]] ![说明](tu%20yi.png)\n\n正文\n')
PY
printf '## 一面\n' > "$V/笔记本/面经/算法/算法面经题目.md"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
echo '{"nativeMenus": false}' > "$V/.obsidian/app.json"
CFG="$HOME/Library/Application Support/obsidian"; mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/目录标色-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/outline_color_test.js" "$OUT"
code=$?
pkill -x Obsidian || true
exit $code
