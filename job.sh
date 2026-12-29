pkill -x Obsidian; sleep 1; rm -rf "$HOME/Library/Application Support/obsidian"; bash ci-mac/ux2_test.sh "$1"
pkill -x Obsidian; sleep 1; rm -rf "$HOME/Library/Application Support/obsidian"; bash ci-mac/sticky_ms_test.sh "$1"
pkill -x Obsidian; sleep 1; rm -rf "$HOME/Library/Application Support/obsidian"; bash ci-mac/outline_flag_test.sh "$1"
