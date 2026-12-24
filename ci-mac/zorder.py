# 屏幕上的窗口从最前面到最后面排成一行：软件名 x,y 宽x高（只列普通窗口和便笺这种置顶窗口，不列菜单栏、Dock）；最后是现在的当前软件
from Quartz import *
from AppKit import NSWorkspace
skip = {'Dock', 'Window Server', 'WindowManager', 'Control Center', 'SystemUIServer', 'Spotlight', 'Notification Center', 'Wallpaper'}
r = []
for w in CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID):
    b = w['kCGWindowBounds']; n = w.get('kCGWindowOwnerName', '')
    if n in skip or b['Height'] < 60 or w['kCGWindowLayer'] > 20: continue
    r.append('%s %d,%d %dx%d' % (n, b['X'], b['Y'], b['Width'], b['Height']))
print(' | '.join(r) + ' ‖ 当前软件 ' + NSWorkspace.sharedWorkspace().frontmostApplication().localizedName())
