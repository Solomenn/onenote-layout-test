#!/bin/bash
sed 's/sticky_ms_test.js/probe_test.js/g' "$(dirname "$0")/sticky_ms_test.sh" > /tmp/probe_run.sh
sed -i '' "s|REPO=.*|REPO='$(cd "$(dirname "$0")/.." && pwd)'|" /tmp/probe_run.sh
bash /tmp/probe_run.sh "$1"
