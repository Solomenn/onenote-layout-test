#!/bin/bash
# 在 Mac 测试机上用真的鼠标复现打字时页面跳到最后（jump2_test.js）：建测试笔记库、装 plugin/ 里的插件、开 Obsidian、跑、关
# 用法：bash ci-mac/jump_test.sh 输出文件夹
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
brew install --cask obsidian >/dev/null
D="$RUNNER_TEMP/cdp15"; mkdir -p "$D"; cp "$REPO/ci-mac/jump2_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
V="$HOME/跳动测试库"
N="$V/笔记本/测试笔记本"
rm -rf "$V"; mkdir -p "$V/.obsidian/plugins" "$N/第一章/甲" "$N/第一章/乙" "$N/第二章" "$V/笔记本/乙本/乙一" "$V/笔记本/丙本"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
# 测试库里关掉"系统菜单"：Mac 上 Obsidian 默认用系统自带的菜单，网页里读不到菜单项；只改测试库
echo '{"nativeMenus": false}' > "$V/.obsidian/app.json"
printf '# 甲的页\n' > "$N/第一章/甲/甲的页.md"; printf '# 乙的页\n' > "$N/第一章/乙/乙的页.md"
printf '# 第二章的页\n' > "$N/第二章/第二章的页.md"
printf '# 乙一的页\n' > "$V/笔记本/乙本/乙一/乙一的页.md"; printf '# 丙散页\n' > "$V/笔记本/丙本/丙散页.md"
# 两篇长笔记：每篇 60 段，一段一行
for name in 甲文 乙文; do { printf '# %s\n\n' "$name"; for i in $(seq 1 60); do printf '第 %s 段：这是%s的第 %s 段，写一点长一点的字，让它占满一行甚至两行，方便看页面有没有跳。\n\n' "$i" "$name" "$i"; done; } > "$N/第二章/$name.md"; done
# 一篇像 QA-RSI 的长笔记：40 个问题，每个问题一个划线标题、几行答案、一张大小不一的图片
python3 - "$N/第二章" <<'PY'
import sys, zlib, struct, random
d = sys.argv[1]; random.seed(1)
def png(path, w, h, c):
    raw = b''.join(b'\x00' + bytes(c) * w for _ in range(h))
    ch = lambda t, x: struct.pack('>I', len(x)) + t + x + struct.pack('>I', zlib.crc32(t + x) & 0xffffffff)
    open(path, 'wb').write(b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw, 9)) + ch(b'IEND', b''))
out = ['# QA长文', '']
for i in range(1, 41):
    out += [f'#### =={{浅红}}问题{i}：这是第 {i} 个问题==', '']
    for k in range(4): out += [f'答{i}-{k}：这是第 {i} 题答案的第 {k} 行，写长一点，让它占满一行甚至两行，方便看页面有没有跳。', '']
    h = random.choice([180, 320, 520, 760]); png(f'{d}/图{i}.png', 640, h, (200, 220 - i, 240)); out += [f'![[图{i}.png]]', '']
open(f'{d}/QA长文.md', 'w').write('\n'.join(out))
PY
# 和你的设置一样：Tufte 开着
printf '{"tufte":{"on":true}}' > "$V/.obsidian/plugins/onenote-layout/data.json"
CFG="$HOME/Library/Application Support/obsidian"; mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/跳动2-obsidian控制台.log" 2>&1 &
sleep 25
node "$D/jump2_test.js" "$OUT"
pkill -x Obsidian || true
