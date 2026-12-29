# 用 Mac 系统的键鼠事件（Quartz）真的操作：和人动鼠标、按键盘一样，不经过网页
# 用法（坐标是屏幕上的点；可以一次写几条，按顺序做）：
#   python3 hid.py move 100 200 / click 100 200 / dbl 100 200 / right 100 200 / drag x1 y1 x2 y2 / key n cmd / key l cmd+shift / key esc - / type 文字 / wait 0.5
import sys, time
from Quartz import *
KEYS = dict(a=0, s=1, d=2, f=3, h=4, g=5, z=6, x=7, c=8, v=9, b=11, q=12, w=13, e=14, r=15, y=16, t=17, o=31, u=32, i=34, p=35, l=37, j=38, k=40, n=45, m=46, enter=36, esc=53, back=51, down=125, up=126, left=123, right=124, end=119)
FLAGS = dict(cmd=kCGEventFlagMaskCommand, shift=kCGEventFlagMaskShift, alt=kCGEventFlagMaskAlternate, ctrl=kCGEventFlagMaskControl)
def mouse(kind, x, y, n=1, b=kCGMouseButtonLeft):
    e = CGEventCreateMouseEvent(None, kind, (x, y), b); CGEventSetIntegerValueField(e, kCGMouseEventClickState, n); CGEventSetFlags(e, 0); CGEventPost(kCGHIDEventTap, e)
a = sys.argv[1:]
while a:
    c = a.pop(0)
    if c == 'wait': time.sleep(float(a.pop(0))); continue
    if c == 'key':
        k, f = a.pop(0), a.pop(0); fl = 0
        for m in f.split('+'): fl |= FLAGS.get(m, 0)
        for down in (True, False):
            e = CGEventCreateKeyboardEvent(None, KEYS[k], down); CGEventSetFlags(e, fl); CGEventPost(kCGHIDEventTap, e); time.sleep(.04)
        time.sleep(.15); continue
    if c == 'type':
        for ch in a.pop(0):
            for down in (True, False):
                e = CGEventCreateKeyboardEvent(None, 0, down); CGEventSetFlags(e, 0); CGEventKeyboardSetUnicodeString(e, len(ch), ch); CGEventPost(kCGHIDEventTap, e); time.sleep(.02)
        time.sleep(.15); continue
    x, y = float(a.pop(0)), float(a.pop(0))
    mouse(kCGEventMouseMoved, x, y); time.sleep(.08)
    if c == 'click': mouse(kCGEventLeftMouseDown, x, y); time.sleep(.05); mouse(kCGEventLeftMouseUp, x, y)
    if c == 'dbl':
        for n in (1, 2): mouse(kCGEventLeftMouseDown, x, y, n); mouse(kCGEventLeftMouseUp, x, y, n); time.sleep(.05)
    if c == 'right': mouse(kCGEventRightMouseDown, x, y, 1, kCGMouseButtonRight); mouse(kCGEventRightMouseUp, x, y, 1, kCGMouseButtonRight)
    if c == 'drag':
        x2, y2 = float(a.pop(0)), float(a.pop(0)); mouse(kCGEventLeftMouseDown, x, y); time.sleep(.15)
        for i in range(1, 21): mouse(kCGEventLeftMouseDragged, x + (x2 - x) * i / 20, y + (y2 - y) * i / 20); time.sleep(.02)
        time.sleep(.2); mouse(kCGEventLeftMouseUp, x2, y2)
    time.sleep(.1)
