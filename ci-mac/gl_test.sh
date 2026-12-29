#!/bin/bash
# Game Life：双击 GameLife.app，看主窗口和后台；再在 Chrome 里打开一张有图的便笺，右键图片 → 复制原图（gl_test.js）
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
GL="$REPO/game-life"
# 数据/笔记/ 里放一篇有图的随记和那张图（第一次打开 Game Life 时 数据/ 还没有，先建好）
mkdir -p "$GL/数据/笔记/随记" "$GL/数据/笔记/附件"
cp "$REPO/anki-sync/mac/icon.png" "$GL/数据/笔记/附件/图.png"
printf '# 图片测试\n\n![[图.png]]\n' > "$GL/数据/笔记/随记/图片测试.md"
# 一篇有公式的随记：两块 $$、一个行内 $、写价钱的 $5 和 $6（不是公式），最后一行"快捷键测试："给 ⌘B 这些键用
cat > "$GL/数据/笔记/随记/公式.md" <<'MD'
回答每个token概率，用旧模型的旧回答。

$$ \underbrace{\mathbb{E}_{o\sim\pi_\theta}\left[\hat{A}\right]}_{\text{新模型写新回答}} = \underbrace{\mathbb{E}_{o\sim\pi_{\theta_B}}\left[\frac{\pi_\theta(o)}{\pi_{\theta_B}(o)}\,\hat{A}\right]}_{\text{旧模型的旧回答}} $$

行内公式 $r_t = \frac{\pi_\theta}{\pi_{\theta_B}}$ 放在中间，价钱 $5 和 $6 不是公式。

$$
r_t = \frac{\pi_\theta}{\pi_{\theta_B}}
$$

快捷键测试：
MD
xattr -cr "$GL/GameLife.app"
open "$GL/GameLife.app"
sleep 25
cat "$GL/日志.txt"
PORT=$(grep -oE 'Game Life：http://127.0.0.1:[0-9]+' "$GL/日志.txt" | tail -1 | grep -oE '[0-9]+$')
BASE="http://127.0.0.1:$PORT/"
echo "后台 $BASE"
curl -s -X POST -d '{"path":"../../etc/passwd"}' "${BASE}api/read" | head -c 200; echo "  ← 目录穿越应被拒绝"
curl -s -X POST -d '{"path":"../../etc/hosts"}' "${BASE}api/copyImage" | head -c 200; echo "  ← 复制原图也不许出 数据/笔记/"
for i in 1 2 3 4 5 6; do screencapture -x "$OUT/gamelife-主页-帧$i.png"; sleep 0.4; done
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --remote-debugging-port=9333 --user-data-dir="$RUNNER_TEMP/chrome" about:blank > /dev/null 2>&1 &
sleep 5
D="$RUNNER_TEMP/cdp"; mkdir -p "$D"; cp "$REPO/ci-mac/gl_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null && node gl_test.js "$OUT" "$BASE")
code=$?
cp "$GL/日志.txt" "$OUT/gamelife日志.txt"
pkill -f "Google Chrome" || true
pkill -f run_gui.py || true
rm -rf "$GL/数据" "$GL/日志.txt"
exit $code
