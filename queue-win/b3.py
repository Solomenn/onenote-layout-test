from sn import *
u.ShowWindow(ctypes.windll.kernel32.GetConsoleWindow(), 6)
for w in auto.GetRootControl().GetChildren():
    if w.ClassName in ('CASCADIA_HOSTING_WINDOW_CLASS', 'ConsoleWindowClass'): u.ShowWindow(w.NativeWindowHandle, 6)
for w in wins():
    c = find(w, 'Got it', 'ButtonControl')
    if c: clickc(c); time.sleep(1); break
FULL = (0, 0, 1024, 720)
print('一开始'); tops()
empty = [w for w in notes() if text(w).strip() == ''][0]
r = rect(empty); clickc(find(empty, 'Note Editor', 'EditControl')); time.sleep(.8)
record('01-点叉关闭空便笺', FULL, lambda: click(r[2]-24, r[1]+17), 1.5); print('关掉空的以后'); tops()
n2 = [w for w in notes() if 'new one' in text(w)][0]
r = rect(n2); clickc(find(n2, 'Note Editor', 'EditControl')); time.sleep(.8)
print('Ctrl+W 关掉有字的'); key(0x11, 0x57); time.sleep(1.5); tops(); dump('列表里还在不在')
l = lists()[0]; it = [c for c, _ in walk(l) if c.ControlTypeName == 'ListItemControl' and 'new one' in c.Name]
print('列表项', it[0].Name if it else None)
if it:
    p = center(it[0])
    record('02-列表里双击打开', FULL, lambda: (click(*p), time.sleep(.08), click(*p)), 2); tops()
# 新建开在哪：先把列表挪走，便笺放左边
place(lists()[0], 680, 40); n = [w for w in notes() if 'First' in text(w)][0]; place(n, 10, 60)
for w in notes():
    if 'new one' in text(w): place(w, 10, 390)
time.sleep(1); print('摆好'); tops(); r = rect(n)
click(r[0]+150, r[1]+200); time.sleep(.8); click(r[0]+24, r[1]+17); time.sleep(2); print('点 + 以后（右边有地方）'); tops(); shot('03-新建在右边')
key(0x11, 0x4E); time.sleep(2); print('再 Ctrl+N'); tops(); shot('04-再新建')
