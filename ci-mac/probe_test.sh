#!/bin/bash
R="$(cd "$(dirname "$0")/.." && pwd)"
sed "s/sticky_ms_test.js/probe_test.js/g; s|^REPO=.*|REPO='$R'|" "$R/ci-mac/sticky_ms_test.sh" > /tmp/probe_run.sh
bash /tmp/probe_run.sh "$1"
