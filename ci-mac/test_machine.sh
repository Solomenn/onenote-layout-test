#!/bin/bash
# 测试机一直开着时跑的循环（.github/workflows/test-machine.yml 调用）
#   每隔 5 秒：拉一次仓库 → queue/ 里每个 名字.sh，results/名字/done 还不存在的 → 跑它 → 推回 results/名字/
#   跑测试脚本时传给它的参数：results/名字 这个文件夹的完整路径，截图、日志都放进去
#   测试脚本的输出（echo 的、报错的）都记进 results/名字/输出.log；退出码写进 results/名字/done
#   跑完把 Obsidian 关掉（pkill），下一个测试从新开的 Obsidian 开始
#   拉仓库出冲突、或者结果推 5 次都推不上去 → 丢掉本地的改动，对齐到仓库最新的样子（sync），不会卡死
# 6 小时减 10 分钟后不再拿新测试，留时间把最后一个结果推回去
set -u
cd "$(dirname "$0")/.."
git config user.name "Solomenn"
git config user.email "134912997+Solomenn@users.noreply.github.com"
END=$((SECONDS + 6 * 3600 - 600))
# 本地对齐到仓库最新的样子：拉仓库出冲突时用（例：两台测试机同时跑了同一个测试，都往 results/甲/ 写，后推的那台每次拉都冲突）
#   不对齐：本地一直停在旧的样子，看不到后来推上来的测试脚本，测试机等于卡死
sync() {
  git rebase --abort 2>/dev/null
  git fetch -q origin main && git reset -q --hard origin/main
}
push() {
  for i in 1 2 3 4 5; do
    git pull -q --rebase origin main && git push -q origin HEAD:main && return 0
    git rebase --abort 2>/dev/null
    sleep 3
  done
  echo "推了 5 次都没推上去，丢掉这次的结果，对齐到仓库最新的样子"
  sync
}
while [ $SECONDS -lt $END ]; do
  git pull -q --rebase origin main || sync
  for f in queue/*.sh; do
    [ -e "$f" ] || continue
    n=$(basename "$f" .sh)
    [ -e "results/$n/done" ] && continue
    echo "$(date '+%H:%M:%S') 开始跑 $n"
    mkdir -p "results/$n"
    bash "$f" "$PWD/results/$n" > "results/$n/输出.log" 2>&1
    echo $? > "results/$n/done"
    pkill -x Obsidian 2>/dev/null; sleep 2
    echo "$(date '+%H:%M:%S') $n 跑完，退出码 $(cat "results/$n/done")"
    git add "results/$n" && git commit -qm "测试机：$n 跑完" && push
  done
  sleep 5
done
echo "开满时间了，测试机结束"
