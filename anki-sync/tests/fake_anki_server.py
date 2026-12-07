# 在 8765 端口开一个假 AnkiConnect，一直跑着（Mac 测试机上测自动同步用）
# 运行：python3 tests/fake_anki_server.py 状态文件
#   假 Anki 里的笔记每次变化都写进 状态文件（JSON），测试脚本读它核对
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fake_anki import FakeAnki  # noqa: E402

out = sys.argv[1]
fa = FakeAnki()
orig = fa.handle


def handle(action, p):
    r = orig(action, p)
    with open(out, 'w', encoding='utf-8') as f:
        json.dump({'calls': fa.calls, 'notes': {str(k): v for k, v in fa.notes.items()}}, f, ensure_ascii=False)
    return r


fa.handle = handle
fa.start(8765)
while True:
    time.sleep(60)
