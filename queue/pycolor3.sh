#!/bin/bash
bash "$(dirname "$0")/../ci-mac/pycolor_test.sh" "$1" && bash "$(dirname "$0")/../ci-mac/codevar_test.sh" "$1"
