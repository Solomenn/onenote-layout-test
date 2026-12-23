#!/bin/bash
# 在 Mac 测试机上实测全局搜索的跳转：同一个测试跑两遍，第一遍用旧插件（$2 指向的 main.js），第二遍用 plugin/ 里现在的插件
# 用法：bash ci-mac/search_test.sh 输出文件夹 旧插件的main.js
# 每一遍都建一个全新的测试笔记库，装上插件，开 Obsidian，跑 search_test.js，关掉 Obsidian
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$1"
OLD_MAIN="$2"
brew install --cask obsidian >/dev/null
defaults read /Applications/Obsidian.app/Contents/Info.plist CFBundleShortVersionString | sed 's/^/Obsidian 版本 /'
D="$RUNNER_TEMP/cdp"; mkdir -p "$D"; cp "$REPO/ci-mac/search_test.js" "$D/"
(cd "$D" && npm install --no-audit --no-fund ws >/dev/null)

one() {
  local tag="$1" main="$2"
  local V="$HOME/搜索测试库-$tag"
  rm -rf "$V"
  mkdir -p "$V/.obsidian/plugins" "$V/笔记本/测试笔记本/第一章"
  cp -R "$REPO/plugin" "$V/.obsidian/plugins/onenote-layout"
  cp "$main" "$V/.obsidian/plugins/onenote-layout/main.js"
  echo '["onenote-layout"]' > "$V/.obsidian/community-plugins.json"
  # 长笔记：600 行，第 450 行（从 0 数）是要找的那一行
  python3 - "$V/笔记本/测试笔记本/第一章/长笔记.md" <<'PY'
import sys
rows = [f'第 {i} 行，这一行是普通的文字，用来把笔记撑长。' for i in range(600)]
rows[0] = '# 长笔记'
rows[450] = '这里是要找的目标词甲'
open(sys.argv[1], 'w').write('\n'.join(rows) + '\n')
PY
  printf '# 另一页\n\n另一页的正文\n' > "$V/笔记本/测试笔记本/第一章/另一页.md"
  local CFG="$HOME/Library/Application Support/obsidian"
  mkdir -p "$CFG"
  printf '{"vaults":{"0123456789abcdef":{"path":"%s","ts":%s000,"open":true}}}' "$V" "$(date +%s)" > "$CFG/obsidian.json"
  /Applications/Obsidian.app/Contents/MacOS/Obsidian --remote-debugging-port=9222 > "$OUT/$tag-obsidian控制台.log" 2>&1 &
  sleep 25
  node "$D/search_test.js" "$OUT" "$tag"
  pkill -x Obsidian || true
  sleep 5
}

one 旧插件 "$OLD_MAIN"
one 新插件 "$REPO/plugin/main.js"
cat "$OUT"/*-结果.txt
