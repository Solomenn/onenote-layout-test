# 用 Mac 系统的鼠标事件（Quartz）真的拖一次：在 (x1, y1) 按下 → 一点一点挪到 (x2, y2) → 松开
# 用法：python3 drag.py x1 y1 x2 y2（屏幕坐标，单位是点）；Game Life 自带的 Python（python-mac）里有 Quartz
import sys
import time
from Quartz import (CGEventCreateMouseEvent, CGEventPost, kCGEventLeftMouseDown, kCGEventLeftMouseDragged,
                    kCGEventLeftMouseUp, kCGEventMouseMoved, kCGHIDEventTap, kCGMouseButtonLeft)

x1, y1, x2, y2 = map(float, sys.argv[1:5])


def post(kind, x, y):
    CGEventPost(kCGHIDEventTap, CGEventCreateMouseEvent(None, kind, (x, y), kCGMouseButtonLeft))


post(kCGEventMouseMoved, x1, y1)
time.sleep(0.3)
post(kCGEventLeftMouseDown, x1, y1)
time.sleep(0.3)
steps = 40
for i in range(1, steps + 1):
    post(kCGEventLeftMouseDragged, x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps)
    time.sleep(0.03)
time.sleep(0.5)
post(kCGEventLeftMouseUp, x2, y2)
print('拖完了：(%d, %d) → (%d, %d)' % (x1, y1, x2, y2))
