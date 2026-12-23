# 操作和录制真的微软便笺用的函数（queue-win/ 里的脚本 import 它）
import ctypes, os, sys, threading, time
import mss, numpy as np
from PIL import Image
u = ctypes.windll.user32
try: ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception: pass
import uiautomation as auto
ctypes.windll.winmm.timeBeginPeriod(1)
OUT = sys.argv[1] if len(sys.argv) > 1 else '.'
auto.SetGlobalSearchTimeout(3)

def launch():
    os.system('explorer.exe shell:AppsFolder\\Microsoft.MicrosoftStickyNotes_8wekyb3d8bbwe!App')
def wins():
    return [w for w in auto.GetRootControl().GetChildren() if 'Sticky' in (w.Name or '')]
def rect(c):
    r = c.BoundingRectangle; return (r.left, r.top, r.right, r.bottom)
def walk(c, d=0, maxd=30):
    yield c, d
    if d < maxd:
        for k in c.GetChildren(): yield from walk(k, d + 1, maxd)
def find(c, name, typ=None):
    for k, _ in walk(c):
        if k.Name == name and (typ is None or k.ControlTypeName == typ): return k
def notes():
    return [w for w in wins() if find(w, 'Note Editor')]
def lists():
    return [w for w in wins() if not find(w, 'Note Editor')]
def dump(title):
    print('=====', title)
    for w in wins():
        for c, d in walk(w):
            r = rect(c)
            print('  ' * d + f"{c.ControlTypeName}|{c.Name}|{c.ClassName}|{r[0]},{r[1]} {r[2]-r[0]}x{r[3]-r[1]}|off={c.IsOffscreen}")
def move(x, y): u.SetCursorPos(int(x), int(y))
def down(): u.mouse_event(2, 0, 0, 0, 0)
def up(): u.mouse_event(4, 0, 0, 0, 0)
def click(x, y, right=False):
    move(x, y); time.sleep(.05)
    if right: u.mouse_event(8,0,0,0,0); u.mouse_event(16,0,0,0,0)
    else: down(); up()
def center(c):
    r = rect(c); return ((r[0]+r[2])/2, (r[1]+r[3])/2)
def clickc(c): click(*center(c))
def shot(name, box=None):
    with mss.mss() as s:
        m = s.monitors[1] if not box else dict(left=int(box[0]), top=int(box[1]), width=int(box[2]-box[0]), height=int(box[3]-box[1]))
        g = s.grab(m); Image.frombytes('RGB', g.size, g.rgb).save(f'{OUT}/{name}.png')
def record(name, box, action, dur=1.2, pre=.1):
    """录 box 这一块：先录 pre 秒，再执行 action，再录 dur 秒。只存和前一张不一样的帧；时间以 action 发出那一刻为 0（毫秒）"""
    m = dict(left=int(box[0]), top=int(box[1]), width=int(box[2]-box[0]), height=int(box[3]-box[1]))
    frames = []; stop = [False]
    def grab():
        with mss.mss() as s:
            while not stop[0]:
                g = s.grab(m); frames.append((time.perf_counter(), np.frombuffer(g.rgb, np.uint8).reshape(g.height, g.width, 3)))
    th = threading.Thread(target=grab); th.start(); time.sleep(pre)
    t0 = time.perf_counter(); action(); time.sleep(dur); stop[0] = True; th.join()
    d = f'{OUT}/{name}'; os.makedirs(d, exist_ok=True); kept = []; last = None
    for t, f in frames:
        if last is None or not np.array_equal(f, last):
            ms = round((t - t0) * 1000); kept.append(ms); Image.fromarray(f).save(f'{d}/{len(kept):03d}_{ms}ms.png'); last = f
    print(f'录像 {name}：共抓 {len(frames)} 帧，画面有变化的 {len(kept)} 帧，时刻 {kept}')
    return kept
def key(*vks):
    for v in vks: u.keybd_event(v, 0, 0, 0); time.sleep(.02)
    for v in reversed(vks): u.keybd_event(v, 0, 2, 0)
def typ(s, wait=.02):
    auto.SendKeys(s, interval=wait)
def rel(dx, dy): u.mouse_event(1, dx, dy, 0, 0)
def go(x, y, steps=8):
    """真的移动鼠标过去（发相对移动事件，悬停才会触发）"""
    p = (ctypes.c_long * 2)(); u.GetCursorPos(p); sx, sy = p[0], p[1]
    for i in range(1, steps + 1):
        u.SetCursorPos(int(sx + (x - sx) * i / steps), int(sy + (y - sy) * i / steps)); rel(1, 0); rel(-1, 0); time.sleep(.008)
def place(w, x, y, cx=None, cy=None):
    r = rect(w); u.SetWindowPos(w.NativeWindowHandle, 0, x, y, cx or r[2]-r[0], cy or r[3]-r[1], 0x14)
def text(w):
    e = find(w, 'Note Editor', 'EditControl')
    try: return e.GetTextPattern().DocumentRange.GetText(-1)
    except Exception as ex: return repr(ex)
def tops():
    for w in wins(): print('   ', rect(w), repr(text(w)) if find(w, 'Note Editor') else '【便笺列表】')
def tips():
    for w in auto.GetRootControl().GetChildren():
        for c, _ in walk(w):
            if c.ControlTypeName == 'ToolTipControl' and not c.IsOffscreen: print('   提示文字：', c.Name, rect(c)); return
