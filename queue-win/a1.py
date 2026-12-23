from sn import *
import winreg
for p, n in [(r'Control Panel\Desktop', 'UserPreferencesMask'), (r'Control Panel\Desktop\WindowMetrics', 'MinAnimate')]:
    try: print(p, n, winreg.QueryValueEx(winreg.OpenKey(winreg.HKEY_CURRENT_USER, p), n))
    except Exception as e: print(n, e)
b = ctypes.c_int(); u.SystemParametersInfoW(0x1042, 0, ctypes.byref(b), 0); print('系统动画开着没有（SPI_GETCLIENTAREAANIMATION）：', b.value)
u.SystemParametersInfoW(0x1043, 0, ctypes.c_void_p(1), 3)
u.SystemParametersInfoW(0x1042, 0, ctypes.byref(b), 0); print('打开以后：', b.value)
launch(); time.sleep(20); shot('1-打开'); dump('刚打开')
for _ in range(3):
    for w in wins():
        for nm in ('Close', 'Not now'):
            c = find(w, nm, 'ButtonControl')
            if c and c.ClassName in ('PopupRoot', 'Button'):
                print('点', nm, rect(c))
                (c.GetInvokePattern().Invoke() if nm == 'Close' else clickc(c)); time.sleep(2)
shot('2-关掉提示')
if not notes():
    b = find(lists()[0], 'New note', 'ButtonControl'); clickc(b); time.sleep(3)
dump('关掉提示、有便笺以后'); shot('3-有便笺')
