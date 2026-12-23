#!/bin/bash
# 用改之前的 1.38.2（old-plugin/ 里的三个文件）跑 observe_test，看第 5 项以前是不是就不对
OUT="$1"; R="$(cd "$(dirname "$0")/.." && pwd)"
T="${RUNNER_TEMP:-/tmp}/old-repo"; rm -rf "$T"; mkdir -p "$T"
cp -R "$R/plugin" "$T/plugin"; cp "$R/old-plugin/"* "$T/plugin/"; cp -R "$R/ci-mac" "$T/ci-mac"
grep '"version"' "$T/plugin/manifest.json"
bash "$T/ci-mac/observe_test.sh" "$OUT"
