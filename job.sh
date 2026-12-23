pkill -x Obsidian; sleep 1; rm -rf "$HOME/Library/Application Support/obsidian"; bash ci-mac/group_test.sh "$1"
pkill -x Obsidian; sleep 1; rm -rf "$HOME/Library/Application Support/obsidian"; bash ci-mac/outline_test.sh "$1"
