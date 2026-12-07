#!/bin/bash
# 在 Mac 测试机上实测 Anki 同步软件：假 Anki（8765 端口）+ 临时笔记库
# 1. --dry-run：两边都不改，只写预览
# 2. 真同步一次：新卡片加进假 Anki，Obsidian 里补上 ID 行
# 3. --install 1：装成每 1 分钟自动同步（launchd）；改一张卡片，等 launchd 跑完，看假 Anki 里的笔记跟着变了
# 4. --uninstall
set -euo pipefail
PY=/usr/bin/python3
SRC="$(cd "$(dirname "$0")/../anki-sync" && pwd)"
OUT="$1"                                  # 截图、日志放这里
STATE="$OUT/假Anki状态.json"
# 笔记库放在 $TMPDIR（Mac 上是 /var/folders/…，真实路径是 /private/var/folders/…，正好测符号链接那个修复）
VAULT="$TMPDIR/测试笔记库"
FOLDER="$VAULT/Anki同步"
rm -rf "$VAULT"; mkdir -p "$VAULT/.obsidian" "$FOLDER/测试牌组"
cat > "$FOLDER/测试牌组/测试牌组.md" <<'EOF'
#### 泰勒公式和方向导数的关系是？
泰勒展开一阶项基本上就是方向导数
EOF
git -C "$VAULT" init -q && git -C "$VAULT" add -A && git -C "$VAULT" -c user.name=t -c user.email=t@t commit -qm init

"$PY" "$SRC/tests/fake_anki_server.py" "$STATE" > "$OUT/假Anki.log" 2>&1 &
sleep 2

echo "== 1. --dry-run"
"$PY" "$SRC/anki_obsidian_sync.py" --folder "$FOLDER" --dry-run
grep -q "ID:" "$FOLDER/测试牌组/测试牌组.md" && { echo "dry-run 改了文件"; exit 1; } || echo "dry-run 没改文件 ✓"

echo "== 2. 真同步"
"$PY" "$SRC/anki_obsidian_sync.py" --folder "$FOLDER"
cat "$FOLDER/测试牌组/测试牌组.md"
grep -q "<!--ID:" "$FOLDER/测试牌组/测试牌组.md" && echo "补上了 ID ✓"
"$PY" -c "import json,sys;d=json.load(open(sys.argv[1]));print('假 Anki 笔记数', len(d['notes']))" "$STATE"

echo "== 3. launchd 自动同步"
"$PY" "$SRC/anki_obsidian_sync.py" --install 1
launchctl list | grep -i anki || true
sed -i '' 's/基本上就是方向导数/就是方向导数（launchd 改）/' "$FOLDER/测试牌组/测试牌组.md"
for i in $(seq 1 20); do
  sleep 6
  if grep -q "launchd 改" "$STATE"; then echo "launchd 自动同步把改动推到了假 Anki ✓（等了 $((i*6)) 秒）"; break; fi
done
grep -q "launchd 改" "$STATE" || { echo "launchd 没同步"; cat "$HOME/Library/Application Support/anki-obsidian-sync/error.log" 2>/dev/null; exit 1; }
echo "== 4. 「Anki 同步.app」"
bash "$SRC/mac/build.sh"
APP="$SRC/Anki 同步.app"
PLIST="$HOME/Library/LaunchAgents/com.solomenn.anki-obsidian-sync.plist"
grep -q "$SRC/anki_obsidian_sync.py" "$PLIST" && echo "自动同步现在用的是 anki-sync/ 里的程序"
open "$APP"
sleep 12
pgrep -fl "AnkiSync" || { echo "App 没在跑"; exit 1; }
for i in 1 2 3 4 5 6; do screencapture -x "$OUT/Anki同步App-帧$i.png"; sleep 0.4; done
# 打开 App 时：自动同步的程序路径换成 App 里的那一份（fix_auto_path）
grep -q "Anki 同步.app/Contents/Resources/sync/anki_obsidian_sync.py" "$PLIST" && echo "打开 App 以后，自动同步换成了 App 里的程序 ✓" || { echo "自动同步的路径没换"; cat "$PLIST"; exit 1; }
grep -q "<string>-B</string>" "$PLIST" && echo "自动同步带着 -B（不写 __pycache__）✓"
[ -z "$(find "$APP" -name __pycache__)" ] && echo "App 里没有 __pycache__ ✓"
codesign --verify "$APP" && echo "App 的签名还是好的 ✓"
osascript -e 'tell application "Anki 同步" to quit' || pkill -f AnkiSync || true
sleep 2
pgrep -f "Resources/sync/同步界面.py" && { echo "关掉 App 以后同步界面的后台还在跑"; exit 1; } || echo "关掉 App 以后后台也退出了 ✓"
tar -czf "$OUT/Anki同步App.tgz" -C "$SRC" "Anki 同步.app"
"$PY" "$SRC/anki_obsidian_sync.py" --uninstall
cp "$HOME/Library/Application Support/anki-obsidian-sync/sync.log" "$OUT/sync.log" 2>/dev/null || true

