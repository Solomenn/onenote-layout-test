#!/bin/bash
# OneNote 布局插件：PDF 新阅读器里的注释（空白处打字、⌘V 贴图片、改大小、拖动、缩放后跟着变、关掉再开还在）
# 装 Obsidian，建测试笔记库（一份两页的 PDF），装上 plugin/，跑 pdf_note.js（截图、结果写进输出文件夹）
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
brew install --cask obsidian >/dev/null
defaults read /Applications/Obsidian.app/Contents/Info.plist CFBundleShortVersionString | sed 's/^/Obsidian 版本 /'
V="$HOME/测试库"
mkdir -p "$V/.obsidian/plugins" "$V/资料"
cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
# 一份两页的 A4 PDF：每页中间偏左一段字，右边留空白（放注释的地方）
/usr/bin/python3 - "$V/资料/测试.pdf" <<'PY'
import sys
objs = []
def add(s): objs.append(s); return len(objs)
font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
pages_id = len(objs) + 1 + 4  # 先占位，下面算
contents, kids = [], []
for n in (1, 2):
    text = "BT /F1 14 Tf 60 760 Td (Page %d: a short paragraph on the left side.) Tj 0 -22 Td (The right margin is empty for notes.) Tj ET" % n
    contents.append(add("<< /Length %d >>\nstream\n%s\nendstream" % (len(text), text)))
# 第 3 页：一段折成三行的英文（第二行末尾是断开的单词 exam-），空一点再缩进开始第二段；量"复制以后一句话不断开"、选字用
para = ["Large language models are trained on a very large corpus",
        "of text collected from the web, and every training exam-",
        "ple is a sequence of tokens.",
        None,
        "    A new paragraph starts here after a gap and an indent."]
ops, y = ["BT /F1 12 Tf"], 760
for ln in para:
    if ln is None:
        y -= 12; continue
    ops.append("1 0 0 1 60 %d Tm (%s) Tj" % (y, ln.replace("(", "\\(").replace(")", "\\)")))
    y -= 16
ops.append("ET")
text = " ".join(ops)
contents.append(add("<< /Length %d >>\nstream\n%s\nendstream" % (len(text), text)))
pages_id = len(objs) + len(contents) + 1  # 每份内容一个页对象，接着就是页目录
for c in contents:
    kids.append(add("<< /Type /Page /Parent %d 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 %d 0 R >> >> /Contents %d 0 R >>" % (pages_id, font, c)))
assert add("<< /Type /Pages /Kids [%s] /Count %d >>" % (" ".join("%d 0 R" % k for k in kids), len(kids))) == pages_id
cat = add("<< /Type /Catalog /Pages %d 0 R >>" % pages_id)
out = b"%PDF-1.4\n"; offs = []
for i, o in enumerate(objs, 1):
    offs.append(len(out)); out += ("%d 0 obj\n%s\nendobj\n" % (i, o)).encode("latin-1")
x = len(out)
out += ("xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)).encode() + b"".join(("%010d 00000 n \n" % o).encode() for o in offs)
out += ("trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, cat, x)).encode()
open(sys.argv[1], "wb").write(out)
PY
CFG="$HOME/Library/Application Support/obsidian"
mkdir -p "$CFG"
printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
/Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/obsidian控制台.log" 2>&1 &
sleep 25
D="$RUNNER_TEMP/cdp3"; mkdir -p "$D"; cp "$REPO/ci-mac/pdf_note.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)
node "$D/pdf_note.js" "$OUT" "$V" "$REPO/anki-sync/mac/icon.png"
code=$?
cp "$V/.obsidian/plugins/onenote-layout/data.json" "$OUT/插件设置.json" 2>/dev/null
pkill -x Obsidian || true
exit $code
