from sn import *
for w in notes():
    if text(w).strip() == '': pass
n = [w for w in notes() if text(w).strip() == ''][0]; r = rect(n); B = (r[0], r[1], r[2], r[3]); H = n.NativeWindowHandle
def ed(): click(r[0]+150, r[1]+230); time.sleep(.5)
ed(); shot('00', B)
# 悬停：真的移动鼠标
for nm, x, y in [('加号', 24, 17), ('更多', -56, 17), ('关闭', -24, 17), ('加粗', 27, 293), ('删除线', 153, 293), ('图片', 237, 293)]:
    X = r[0]+x if x > 0 else r[2]+x
    go(r[0]+150, r[1]+150); time.sleep(.4)
    record('悬停-'+nm, B, lambda: go(X, r[1]+y), 1.6); tips()
go(r[0]+150, r[1]+150)
# 格式按钮和快捷键
def state(): 
    w = [q for q in notes() if q.NativeWindowHandle == H][0]
    return {c.Name: c.GetTogglePattern().ToggleState for c, _ in walk(w) if c.ControlTypeName == 'ButtonControl' and c.ClassName == 'ToggleButton'}
ed()
for nm, ks in [('Ctrl+B', (0x11,0x42)), ('Ctrl+I', (0x11,0x49)), ('Ctrl+U', (0x11,0x55)), ('Ctrl+T', (0x11,0x54)), ('Ctrl+Shift+L', (0x11,0x10,0x4C))]:
    key(*ks); time.sleep(.4); print(nm, '→', {k for k, v in state().items() if v}); shot('格式-'+nm.replace('+','_'), B); key(*ks); time.sleep(.3)
ed(); key(0x11,0x10,0x4C); time.sleep(.3); typ('one{Enter}two'); time.sleep(.3); shot('列表-两项', B)
typ('{Enter}'); time.sleep(.2); typ('{Enter}'); time.sleep(.2); typ('after'); time.sleep(.4); shot('列表-空项回车', B); print('文字', repr(text([q for q in notes() if q.NativeWindowHandle == H][0])))
key(0x11,0x41); time.sleep(.3); shot('全选', B)
typ('- '); time.sleep(.3); typ('dash'); time.sleep(.3); shot('打减号空格', B)
key(0x11,0x41); typ('{Delete}'); time.sleep(.2)
s = state(); print('清空后格式', s)
if s.get('Toggle Bullets'): key(0x11,0x10,0x4C)
typ('aaaaaaaaaa bbbbbbbbbb cccccccccc dddddddddd eeeeeeeeee WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW', .005); time.sleep(.4); shot('折行', B)
typ('{Enter}1{Enter}2{Enter}3{Enter}4{Enter}5{Enter}6{Enter}7{Enter}8{Enter}9{Enter}10{Enter}11{Enter}12'); time.sleep(.8); shot('很长-刚打完', B)
go(r[0]+100, r[1]+150); time.sleep(.2); go(r[0]+200, r[1]+180); shot('很长-鼠标在里面', B)
u.mouse_event(0x800, 0, 0, 240, 0); time.sleep(.15); shot('很长-刚滚', B); time.sleep(2.5); shot('很长-滚完2.5秒', B)
go(r[2]-12, r[1]+150); time.sleep(.8); shot('很长-鼠标在滚动条', B)
click(850, 700); time.sleep(.6); shot('很长-不是当前窗口', B)
tops()
