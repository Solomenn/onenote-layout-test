#!/bin/bash
# Game Life 桌面便笺：双击 GameLife.app，在主页上连着开 4 张不同的便笺、再开一次已经开着的、在便笺上点 + 新建；
# 每张记下：系统开窗口用了多久、网页加载完用了多久、画好用了多久，窗口在哪；截图、日志放进输出文件夹（gl_sticky.js）
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
GL="$REPO/game-life"
mkdir -p "$GL/数据/笔记/随记" "$GL/数据/笔记/项目"
for n in 甲 乙 丙 丁; do printf -- '---\n分类: 测试\n---\n这是便笺%s\n' "$n" > "$GL/数据/笔记/随记/$n.md"; done
printf -- '---\ntags:\n  - project\nstatus: DOING\n---\n项目正文\n' > "$GL/数据/笔记/项目/项目一.md"
# 一份好几百篇的笔记库，和你平时用的差不多大
for i in $(seq 1 300); do printf -- '---\ntags: [a]\n---\n%s\n' "$(printf '一段笔记文字 [[链接]] #标签 %.0s' $(seq 1 60))" > "$GL/数据/笔记/随记/填充$i.md"; done
xattr -cr "$GL/GameLife.app"
open "$GL/GameLife.app"
for i in $(seq 1 60); do grep -q "主页画好了" "$GL/日志.txt" 2>/dev/null && break; sleep 1; done
PORT=$(grep -oE 'Game Life：http://127.0.0.1:[0-9]+' "$GL/日志.txt" | tail -1 | grep -oE '[0-9]+$')
BASE="http://127.0.0.1:$PORT/"
echo "后台 $BASE"
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --remote-debugging-port=9334 --user-data-dir="$RUNNER_TEMP/chrome2" about:blank > /dev/null 2>&1 &
sleep 5
D="$RUNNER_TEMP/cdp2"; mkdir -p "$D"; cp "$REPO/ci-mac/gl_sticky.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null && node gl_sticky.js "$OUT" "$BASE" "$GL/日志.txt")
code=$?
cp "$GL/数据/桌面小窗口.json" "$OUT/" 2>/dev/null
# 重开一次程序（你每天都是这样：上次开着的便笺照记录再开出来），再开一张便笺，看能不能弹出来
pkill -f run_gui.py || true
sleep 3
# 改记录，像你那台机器上的情况：第 1 张记成在屏幕右边很远处（以前多加了一次外接屏位置）；第 2 张只有旧的 x、y，在屏幕上面外面
python3 - "$GL/数据/桌面小窗口.json" <<'PY'
import json, sys
p = sys.argv[1]; d = json.load(open(p, encoding="utf-8"))
d[0].update(gx=3759, gtop=700)
d[1].pop("gx", None); d[1].pop("gtop", None); d[1].update(x=100, y=-400)
json.dump(d, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("改好的记录：", [(b.get("title"), b.get("gx"), b.get("gtop"), b.get("x"), b.get("y")) for b in d])
PY
cp "$GL/数据/桌面小窗口.json" "$OUT/重开前的记录.json"
echo "=== 重开 ===" >> "$GL/日志.txt"
open "$GL/GameLife.app"
for i in $(seq 1 60); do tail -n +$(grep -n "=== 重开 ===" "$GL/日志.txt" | cut -d: -f1) "$GL/日志.txt" | grep -q "主页画好了" && break; sleep 1; done
sleep 6
PORT=$(grep -oE 'Game Life：http://127.0.0.1:[0-9]+' "$GL/日志.txt" | tail -1 | grep -oE '[0-9]+$')
R=$(curl -s -X POST -H 'Content-Type: application/json' --data '{"kind":"card","url":"/?win=card&path=%E9%9A%8F%E8%AE%B0%2F%E4%B8%81.md","w":222,"h":300,"x":500,"y":150}' "http://127.0.0.1:$PORT/api/winOpen")
echo "重开后开便笺：$R" | tee -a "$OUT/便笺测试结果.txt"
sleep 6
NEWW=$(echo "$R" | grep -oE 'w[0-9]+')
grep -o '"dock": "[a-z]*"' "$GL/数据/桌面小窗口.json" | head -3 | sed 's/^/重开后记录里的停靠状态：/' | tee -a "$OUT/便笺测试结果.txt"
if tail -n +$(grep -n "=== 重开 ===" "$GL/日志.txt" | cut -d: -f1) "$GL/日志.txt" | grep -q "小窗口 $NEWW 网页加载完"; then echo "通过 重开程序后还能开出便笺（$NEWW）" | tee -a "$OUT/便笺测试结果.txt"; else echo "没通过 重开程序后开便笺 $NEWW 没加载出来" | tee -a "$OUT/便笺测试结果.txt"; code=1; fi
screencapture -x "$OUT/重开后.png" 2>/dev/null
cp "$GL/数据/桌面小窗口.json" "$OUT/重开后的记录.json"
# 第二次重开：没挪过的便笺，位置不应该变（以前每重开一次就往上跑 146）
pkill -f run_gui.py || true
sleep 3
echo "=== 第二次重开 ===" >> "$GL/日志.txt"
open "$GL/GameLife.app"
sleep 15
pkill -f run_gui.py || true
sleep 2
cp "$GL/数据/桌面小窗口.json" "$OUT/第二次重开后的记录.json"
python3 - "$OUT/重开后的记录.json" "$OUT/第二次重开后的记录.json" <<'PY' | tee -a "$OUT/便笺测试结果.txt"
import json, sys
a = {b["url"]: (b.get("gx"), b.get("gtop")) for b in json.load(open(sys.argv[1], encoding="utf-8"))}
c = {b["url"]: (b.get("gx"), b.get("gtop")) for b in json.load(open(sys.argv[2], encoding="utf-8"))}
same = all(a[k] == c.get(k) for k in a if a[k][0] is not None)
print(("通过" if same else "没通过") + " 重开两次位置不变：" + str([(k.split("path=")[-1][:30], a[k], c.get(k)) for k in a]))
PY
cp "$GL/日志.txt" "$OUT/gamelife日志.txt"
pkill -f "Google Chrome" || true
pkill -f run_gui.py || true
rm -rf "$GL/数据" "$GL/日志.txt"
exit $code
