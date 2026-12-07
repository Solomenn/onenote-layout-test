#!/bin/bash
# 组装 Game Life 自带的 Python：python-mac/
#   1. 下载 python-build-standalone 的 Python 3.12（Apple 芯片、可以整个文件夹搬来搬去的版本），解压成 python-mac/
#   2. 用它的 pip 装上 mac/base.txt 里的包（开窗口要用的 pywebview）
#   3. 删掉用不到的测试文件和编译缓存
# 用法：在程序文件夹里运行 bash mac/build_python.sh（已经有 python-mac/ 时先删掉旧的再装）
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd)"

# 有 GITHUB_TOKEN（GitHub Actions 里由 workflow 传进来）→ 带着它问 GitHub：不带的话，共用的测试机常被限速（403）
URL=$(curl -fsSL ${GITHUB_TOKEN:+-H "Authorization: Bearer $GITHUB_TOKEN"} https://api.github.com/repos/astral-sh/python-build-standalone/releases/latest | /usr/bin/python3 -c '
import json, re, sys
assets = json.load(sys.stdin)["assets"]
names = [a["browser_download_url"] for a in assets
         if re.search(r"cpython-3\.12\.\d+\+\d+-aarch64-apple-darwin-install_only_stripped\.tar\.gz$", a["name"])]
print(names[0])')
echo "下载 $URL"
rm -rf python-mac python-mac.tmp
mkdir python-mac.tmp
curl -fsSL "$URL" | tar -xz -C python-mac.tmp
mv python-mac.tmp/python python-mac
rmdir python-mac.tmp

PY="$ROOT/python-mac/bin/python3"
# --prefer-binary：有编译好的安装包就用它；pywebview 依赖的 proxy_tools 只有源码包（纯 Python），也要能装上
"$PY" -m pip install --disable-pip-version-check --no-warn-script-location --prefer-binary -r mac/base.txt

rm -rf "$ROOT/python-mac/lib/python3.12/test" "$ROOT/python-mac/lib/python3.12/idlelib/idle_test"
find "$ROOT/python-mac" -name __pycache__ -type d -prune -exec rm -rf {} +
"$PY" -m pip freeze --all > mac/base.lock.txt
"$PY" --version
du -sh python-mac
