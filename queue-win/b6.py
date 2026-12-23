from sn import *
def absmove(x, y): u.mouse_event(0x8001, int(x*65535/1023), int(y*65535/767), 0, 0)
n = [w for w in notes() if 'aaaa' in text(w)][0]; H = n.NativeWindowHandle; r = rect(n); B = r
def me(): return [w for w in notes() if w.NativeWindowHandle == H][0]
def px(x, y):
    with mss.mss() as s: return '#%02X%02X%02X' % s.grab(dict(left=int(x), top=int(y), width=1, height=1)).pixel(0, 0)
def focus(): click(r[0]+150, r[1]+230); time.sleep(.5)
focus()
absmove(r[0]+150, r[1]+150); time.sleep(.5)
for nm, x, y in [('加号', 24, 17), ('加粗', 27, 293)]:
    def f():
        for i in range(12): absmove(r[0]+150+(x-150)*(i+1)/12, r[1]+150+(y-150)*(i+1)/12); time.sleep(.01)
    record('悬停2-'+nm, B, f, 2.2); tips(); absmove(r[0]+150, r[1]+150); time.sleep(.4)
for i, c in enumerate(['黄','绿','粉','紫','蓝','灰','深灰']):
    focus(); click(r[2]-56, r[1]+17); time.sleep(.8); click(r[0]+8+43.4*i+20, r[1]+26); time.sleep(1.0)
    focus(); time.sleep(.2); shot('颜色-'+c, B)
    print(c, '纸', px(r[0]+100, r[1]+215), '上栏', px(r[0]+150, r[1]+17), '工具栏', px(r[0]+280, r[1]+293), '分隔线', [px(r[0]+100, r[1]+y) for y in range(271, 276)])
    click(850, 700); time.sleep(.5); print('   不是当前窗口时顶上', [px(r[0]+100, r[1]+y) for y in (1, 3, 6, 10, 20)]); shot('颜色-'+c+'-不是当前窗口', B)
focus(); click(r[2]-56, r[1]+17); time.sleep(.8); shot('深灰-菜单', B); key(0x1B); time.sleep(.6)
# 换回黄色
focus(); click(r[2]-56, r[1]+17); time.sleep(.8); click(r[0]+28, r[1]+26); time.sleep(1)
# 用鼠标拖右下角到很小，看最小尺寸
focus(); move(r[2]-9, r[3]-9); time.sleep(.2); down(); time.sleep(.1)
for i in range(30): move(r[2]-9-10*i, r[3]-9-10*i); time.sleep(.02)
time.sleep(.3); up(); time.sleep(.8); q = rect(me()); print('拖到最小', q, q[2]-q[0], q[3]-q[1]); shot('最小', q); dumpn = [ (c.Name, rect(c)) for c,_ in walk(me()) if c.ControlTypeName=='ButtonControl']; print(dumpn)
place(me(), r[0], r[1], 240, 300); time.sleep(.8); q = rect(me()); shot('窄240', q); print([ (c.Name, rect(c)) for c,_ in walk(me()) if c.ControlTypeName=='ButtonControl'])
place(me(), r[0], r[1], 320, 320); time.sleep(.6)
# 不是当前窗口时按住最上面拖动
click(850, 700); time.sleep(.6); move(r[0]+150, r[1]+15); time.sleep(.2); down(); time.sleep(.1)
for i in range(20): move(r[0]+150, r[1]+15+5*i); time.sleep(.02)
shot('拖动中'); up(); time.sleep(.6); print('没点过直接拖顶上：', r, '→', rect(me())); shot('拖完')
place(me(), r[0], r[1]); time.sleep(.5)
# 双击上栏
focus(); click(r[0]+150, r[1]+17); time.sleep(.08); click(r[0]+150, r[1]+17); time.sleep(1.2); print('双击上栏：', rect(me())); shot('双击上栏')
if rect(me()) != r: place(me(), r[0], r[1], 320, 320); time.sleep(.6)
# Ctrl+D
focus(); print('Ctrl+D'); key(0x11, 0x44); time.sleep(1.2); shot('CtrlD')
k = [c for c, _ in walk(me()) if c.ControlTypeName == 'ButtonControl' and c.Name in ('Delete', 'Keep')]; print([c.Name for c in k])
if k: record('确认删除', (0, 0, 1024, 720), lambda: clickc([c for c in k if c.Name == 'Delete'][0]), 1.5); tops(); print('现在的当前窗口', rect(auto.GetForegroundControl()), auto.GetForegroundControl().Name)
