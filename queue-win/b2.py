from sn import *
def tops():
    for w in wins(): print('   窗口', rect(w), '便笺' if find(w,'Note Editor') else '列表')
N = notes()[0]; r = rect(N); B = (r[0], r[1]-10, r[2], r[3]+10); y = r[1]+17
FULL = (340, 0, 1024, 768)
# 刚才误点了删除线，关掉；回到写字区打字
click(840, 335); time.sleep(.5); click(840, 230); time.sleep(.5)
typ('First line{Enter}second line'); time.sleep(1); shot('01-写了字', B)
move(840, 230)
record('02-点更多菜单滑出来', B, lambda: click(r[2]-56, y), 1.5)
dump('菜单真的开着'); shot('03-菜单开着', B)
record('04-鼠标移到颜色', B, lambda: move(712, 76), 1.0)
record('05-鼠标移到便笺列表那一行', B, lambda: move(840, 126), 1.0)
record('06-鼠标移到删除那一行', B, lambda: move(840, 176), 1.0)
record('07-点菜单外面', B, lambda: click(840, 280), 1.5)
click(r[2]-56, y); time.sleep(1.2)
record('08-点删除', B, lambda: click(840, 176), 1.8)
dump('删除确认'); shot('09-删除确认', FULL)
k = [c for w in notes() for c,_ in walk(w) if c.ControlTypeName=='ButtonControl' and c.Name in ('Keep','Cancel')]
print('取消按钮', [(c.Name, rect(c)) for c in k])
if k: record('10-取消删除', B, lambda: clickc(k[0]), 1.5)
shot('11')
click(840, 230); time.sleep(.6)
print('点加号之前'); tops()
record('12-点加号新建', FULL, lambda: click(r[0]+24, y), 3)
print('点加号之后'); tops(); shot('13-新建之后')
print('当前窗口', auto.GetForegroundControl().Name, rect(auto.GetForegroundControl()))
typ('new one'); time.sleep(1); shot('14-直接打字'); 
print('Ctrl+N'); key(0x11, 0x4E); time.sleep(3); tops(); shot('15-CtrlN')
print('空便笺按 Ctrl+W'); fr = rect(auto.GetForegroundControl())
record('16-CtrlW关闭', FULL, lambda: key(0x11, 0x57), 2); tops()
dump('关掉空便笺以后的列表')
