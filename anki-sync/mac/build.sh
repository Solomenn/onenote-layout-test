#!/bin/bash
# 在 Mac 上做「Anki 同步.app」（GitHub Actions 的 Mac 测试机跑它，见 .github/workflows/anki-sync-app.yml）
# 做什么：
#   1. 编译 AnkiSync.swift → App 的程序本体（Apple 芯片和 Intel 各编一份，合成一个文件）
#   2. 把同步程序（anki_obsidian_sync.py、convert.py、同步界面.py、同步界面.html）拷进 App 的 Resources/sync/
#   3. 拷进 Info.plist、图标 AppIcon.icns
#   4. 签一个本机签名（codesign -s -）：Apple 芯片的 Mac 不认没签名的程序
# 做好的 App 放在 anki-sync/Anki 同步.app
set -euo pipefail
MAC="$(cd "$(dirname "$0")" && pwd)"
SRC="$(dirname "$MAC")"
APP="$SRC/Anki 同步.app"
TMP="$(mktemp -d)"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/sync"
swiftc -O -target arm64-apple-macos12 -o "$TMP/arm64" "$MAC/AnkiSync.swift"
swiftc -O -target x86_64-apple-macos12 -o "$TMP/x86_64" "$MAC/AnkiSync.swift"
lipo -create -output "$APP/Contents/MacOS/AnkiSync" "$TMP/arm64" "$TMP/x86_64"
cp "$MAC/Info.plist" "$APP/Contents/Info.plist"
cp "$MAC/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"
for f in anki_obsidian_sync.py convert.py 同步界面.py 同步界面.html; do cp "$SRC/$f" "$APP/Contents/Resources/sync/$f"; done
codesign --force --deep --sign - "$APP"
codesign --verify --verbose "$APP"
echo "做好了：$APP"
