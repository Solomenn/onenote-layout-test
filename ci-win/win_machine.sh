#!/bin/bash
# Windows 测试机一直开着时跑的循环（.github/workflows/win-machine.yml 调用）
cd "$(dirname "$0")/.."
git config user.name "Solomenn"
git config user.email "134912997+Solomenn@users.noreply.github.com"
git config core.quotepath false
sync() { git rebase --abort 2>/dev/null; git fetch -q origin main && git reset -q --hard origin/main; }
END=$((SECONDS + 285 * 60))
while [ $SECONDS -lt $END ]; do
  git pull -q --rebase origin main || sync
  for f in queue-win/*.py; do
    [ -e "$f" ] || continue
    n=$(basename "$f" .py)
    [ -e "results-win/$n/done" ] && continue
    echo "$(date '+%H:%M:%S') 开始跑 $n"
    mkdir -p "results-win/$n"
    PYTHONPATH=ci-win timeout 600 python "$f" "results-win/$n" > "results-win/$n/log.txt" 2>&1
    echo $? > "results-win/$n/done"
    git add "results-win/$n" && git commit -qm "Windows 测试机：$n 跑完"
    ok=0
    for i in 1 2 3 4 5; do git pull -q --rebase origin main && git push -q origin HEAD:main && ok=1 && break; git rebase --abort 2>/dev/null; sleep 3; done
    [ $ok = 1 ] || sync
  done
  sleep 5
done
