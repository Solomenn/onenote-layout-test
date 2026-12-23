from sn import *
w = wins()[0]; clickc(find(w, 'Dismiss', 'ButtonControl')); time.sleep(4); shot('1-点掉登录')
dump('点掉登录')
for _ in range(4):
    hit = False
    for w in wins():
        for nm in ('Not now', 'Got it', 'Close'):
            c = find(w, nm, 'ButtonControl')
            if c: print('点', nm, rect(c), c.ClassName); c.GetInvokePattern().Invoke(); time.sleep(2); hit = True; break
    if not hit: break
shot('2')
if not notes():
    c = find(wins()[0], 'New note', 'ButtonControl')
    if c: clickc(c); time.sleep(3)
dump('最后'); shot('3-最后')
