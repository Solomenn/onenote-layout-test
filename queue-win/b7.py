from sn import *
n = [w for w in notes() if 'First' in text(w)][0]; H = n.NativeWindowHandle
def me(): return [w for w in notes() if w.NativeWindowHandle == H][0]
place(n, 100, 60, 320, 320); time.sleep(.8); r = rect(me()); click(r[0]+150, r[1]+200); time.sleep(.6)
def bar(): return any(c.Name == 'Bold' and not c.IsOffscreen for c, _ in walk(me()) if c.ControlTypeName == 'ButtonControl')
for cx in range(320, 225, -8):
    place(me(), 100, 60, cx, 320); time.sleep(.35); q = rect(me()); print('窗口宽', q[2]-q[0], '看得见的宽', q[2]-q[0]-16, '有工具栏', bar())
for cy in range(320, 100, -20):
    place(me(), 100, 60, 320, cy); time.sleep(.35); q = rect(me()); print('窗口高', q[3]-q[1], '看得见的高', q[3]-q[1]-9, '有工具栏', bar())
place(me(), 100, 60, 50, 50); time.sleep(.5); q = rect(me()); print('最小', q[2]-q[0], q[3]-q[1]); shot('最小', q)
place(me(), 100, 60, 320, 320); time.sleep(.6); r = rect(me()); click(r[0]+150, r[1]+230); time.sleep(.5); typ('^{End}{Enter}a{Enter}b{Enter}c{Enter}d{Enter}e{Enter}f{Enter}g'); time.sleep(.5); shot('正文-平时', r)
click(r[2]-56, r[1]+17); time.sleep(1); shot('正文-菜单开着', r); key(0x1B); time.sleep(.6)
for nm, x, y in [('加号', 24, 17), ('更多', 264, 17), ('加粗', 27, 293)]:
    move(r[0]+x, r[1]+y); time.sleep(.2); down(); time.sleep(.35); shot('按下-'+nm, r); move(r[0]+150, r[1]+150); time.sleep(.1); up(); time.sleep(.5); key(0x1B)
click(r[0]+27, r[1]+293); time.sleep(.6); shot('加粗开着鼠标在上面', r); click(r[0]+27, r[1]+293); time.sleep(.6); shot('加粗关了鼠标还在上面', r)
