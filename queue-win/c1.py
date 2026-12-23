from sn import *
FULL = (0, 0, 1024, 720)
n = [w for w in notes() if 'First' in text(w)][0]; H = n.NativeWindowHandle
def me(h=None): return [w for w in notes() if w.NativeWindowHandle == (h or H)][0]
for w in notes():
    if w.NativeWindowHandle != H:
        r = rect(w); click(r[0]+150, r[1]+200); time.sleep(.5); key(0x11, 0x57); time.sleep(.8)
print('只留一张'); tops()
# 新便笺的大小跟不跟当前便笺；右边已经有便笺时开在哪
place(me(), 10, 60, 260, 240); time.sleep(.6); r = rect(me()); click(r[0]+120, r[1]+150); time.sleep(.5)
key(0x11, 0x4E); time.sleep(1.5); print('当前 260x240，新建'); tops(); typ('x1'); time.sleep(.3)
r = rect(me()); click(r[0]+120, r[1]+150); time.sleep(.5); key(0x11, 0x4E); time.sleep(1.5); print('右边已经有一张，再新建'); tops(); typ('x2'); time.sleep(.3)
r = rect(me()); click(r[0]+120, r[1]+150); time.sleep(.5); key(0x11, 0x4E); time.sleep(1.5); print('再来一次'); tops(); typ('x3'); shot('新建三次')
# 菜单开着时切到别的窗口
r = rect(me()); click(r[0]+120, r[1]+150); time.sleep(.5); click(r[2]-56, r[1]+17); time.sleep(.8)
l = lists()[0]; q = rect(l); B = (r[0], r[1], r[2], r[3])
record('菜单开着切走', B, lambda: click((q[0]+q[2])//2, q[3]-30), 1.2); 
record('再切回来', B, lambda: click(r[0]+120, r[1]+200), 1.2)
# 列表窗口
key(0x1B); place(l, 640, 20, 336, 620); time.sleep(.6); l = lists()[0]; q = rect(l); L = q
click((q[0]+q[2])//2, q[3]-30); time.sleep(.6); shot('列表', L)
its = [c for c, _ in walk(l) if c.ControlTypeName == 'ListItemControl']
for c in its: print(c.Name, rect(c))
def absmove(x, y): u.mouse_event(0x8001, int(x*65535/1023), int(y*65535/767), 0, 0)
p = center(its[0]); absmove(p[0]-60, p[1]); time.sleep(.1)
record('列表-鼠标移到卡片', L, lambda: absmove(*p), 1.0); shot('列表-悬停', L)
print([(c.Name, rect(c)) for c, _ in walk(its[0]) if c.ControlTypeName == 'ButtonControl'])
click(*p); time.sleep(.4); shot('列表-单击', L)
click(*p, right=True); time.sleep(1); shot('列表-右键', FULL); dump('右键菜单'); key(0x1B); time.sleep(.5)
b = [c for c, _ in walk(its[0]) if c.ControlTypeName == 'ButtonControl']
sb = find(l, 'Start typing and hit enter to search', 'EditControl'); clickc(sb); time.sleep(.4); shot('列表-点进搜索', L)
typ('x2'); time.sleep(1.2); shot('列表-打字', L); typ('{Enter}'); time.sleep(1); shot('列表-回车', L); dump('搜索结果')
