"""Game Life 的入口：GameLife.app 双击后运行的就是这个（python-mac/bin/python3 run_gui.py）
做什么：开后台网页服务（server.py），再用 pywebview 开一个窗口显示 Game Life（Mac 系统自带的网页引擎）
桌面小窗口（专注计时、便笺、单看一天）也由这里开：网页调 /api/winOpen → server.WINDOWS.open → 这里的 Windows.open
日志：写进程序文件夹里的 日志.txt
什么时候结束：主窗口关掉时（桌面小窗口跟着一起关；下次打开时专注小窗口、便笺照原来的位置再开出来）
"""
import json
import logging
import os
import sys
import re
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
log = logging.getLogger("gamelife")


class FocusApi:
    """专注小窗口里的页面能调的方法：window.pywebview.api.send(文字)
    页面点了按钮会写一行 "ONL:{…}"，这里转给主窗口（主窗口里的插件代码照做，见 focusDesktopCmd）"""

    def __init__(self, mgr, wid):
        self._mgr, self._wid = mgr, wid

    def send(self, msg):
        self._mgr.emit(self._wid, "console", msg)


class Windows:
    """开、挪、关桌面小窗口。窗口号是 w1、w2……；网页里用 /api/win {id, m, a} 对某个窗口做事"""

    def __init__(self, base_url):
        self.base = base_url.rstrip("/")
        self.main = None
        self.wins = {}
        self.pops = {}   # 便笺、单看一天的窗口：窗口号 → 怎么开它（种类、地址、位置、大小），见 save_pops
        self.n = 0
        self.lock = threading.RLock()
        self.todo = {}     # 挪窗口、改大小时每秒会来几十次：同一个窗口同一种事只留最新一次，隔 0.15 秒送一回（见 note_move）
        self.save_timer = None

    def open(self, b):
        """开一个小窗口，返回窗口号
        便笺、单看一天：同一个地址（同一篇笔记、同一天）的窗口已经开着、或者正在开 → 不再开第二个，把那个窗口拉回屏幕里、放到最前面，返回它的窗口号
        例：连点两下"在桌面小窗口里打开"、拖出去的卡片已经有一张开着 → 只有一张
        注意：self.lock 只在改 self.pops 这些记录的那一瞬间拿着；问窗口、挪窗口、开窗口这些要等系统回话的事，都在锁外面做
        （窗口"挪了"的通知是系统的主线程调进来的，也要拿这把锁：拿着锁去等主线程，两边互相等，整个程序就卡死了）"""
        import webview
        t0 = time.time()
        kind, url = b.get("kind"), b.get("url")
        stale = []
        with self.lock:
            same = None
            if kind != "focus" and b.get("new"):
                # 便笺上点 + 新建的（new 为真）：这篇笔记是刚起名的，同一个地址的旧窗口只可能是以前一张同名、后来改名或删掉的笔记留下的
                #   （窗口里写着"这篇笔记已经不在了"）→ 不拿旧窗口顶替，把它关掉，照常开一个新的
                # 例：以前 + 出来的"项目/未命名.md"改了名但旧窗口没跟上，这次 + 又是"项目/未命名.md" → 关掉旧的，开新的
                stale = [w0 for w0, pop in self.pops.items() if pop.get("url") == url]
                for w0 in stale:
                    self.pops.pop(w0, None)
            elif kind != "focus":
                same = next((w0 for w0, pop in self.pops.items() if pop.get("url") == url), None)
            if same is None:
                self.n += 1
                wid = "w%d" % self.n
                if kind != "focus":
                    # 先把这个窗口记进去（还没开好也算"正在开"），再去开：另一个同样的请求这时进来，就找到它，不会再开一个
                    self.pops[wid] = {k: b.get(k) for k in ("kind", "url", "title", "frameless", "top", "x", "y", "w", "h", "gx", "gtop", "dock", "dw", "dh", "pin", "tw", "undock")}
        for w0 in stale:
            old_win = self.wins.pop(w0, None)
            if old_win is not None:
                try:
                    old_win.destroy()
                except Exception as e:  # noqa: BLE001
                    log.debug("关掉同名的旧小窗口：%s", e)
        if same is not None:
            w0 = self.wins.get(same)
            if w0 is not None:
                try:
                    w0.show()
                    self.mac_place(same, w0)   # 不在任何一块屏幕里 → 拉回主屏幕；在屏幕里 → 不动
                except Exception as e:  # noqa: BLE001
                    log.debug("拉回已经开着的小窗口：%s", e)
            return same
        width, height = int(b.get("w") or 330), int(b.get("h") or 250)
        # 便笺（地址是 /?win=card&path=…）一律不要系统标题栏（红黄绿三个点和"Game Life"那一条）：
        #   有的开窗口请求没写 frameless（以前的记录、测试时直接调的接口），开出来就带标题栏，便笺顶上多一条灰的
        #   标题没写 → 用笔记名（路径最后一段去掉 .md）
        # 例：记录里 {"url": "/?win=card&path=项目%2F数融二面.md"}，没有 frameless → 照样开成没有标题栏的便笺，标题"数融二面"
        if "win=card" in url:
            b["frameless"] = True
            if not b.get("title"):
                import urllib.parse
                b["title"] = urllib.parse.unquote(url.split("path=")[-1].split("&")[0]).rsplit("/", 1)[-1].removesuffix(".md")
            with self.lock:
                if wid in self.pops:
                    self.pops[wid].update(frameless=True, title=b["title"])
        # 停靠在屏幕上方的便笺（dock 是 "tab" 收着 / "open" 拉下来）：地址里告诉网页现在是哪样、展开时多大（dw、dh）、钉没钉住（pin）
        #   上次是收着的 → 窗口按便笺口的大小开（不先开一整张再缩，免得闪一下）
        dock_q = ""
        if b.get("dock") in ("tab", "open"):
            dock_q = "&dock=%s&dw=%d&dh=%d%s" % (b["dock"], int(b.get("dw") or width), int(b.get("dh") or height), "&pin=1" if b.get("pin") else "")
            if b["dock"] == "tab":
                width, height = int(b.get("tw") or 140), 26
        x = None if b.get("x") is None else int(b["x"])
        y = None if b.get("y") is None else int(b["y"])
        # near：开在哪个小窗口旁边（便笺上点 + 时传的是那张便笺的窗口号）→ 那个窗口记着的位置往右、往下各错开 24
        #   记着的位置是开窗口时给的、你挪窗口时系统告诉的（和 create_window 用的是同一套坐标）；没记着 → 让系统自己放
        # 例：便笺 w1 在 (80, 118)，在它上面点 + → 新便笺开在 (104, 142)
        web_xy = None
        if sys.platform == "darwin" and kind != "focus":
            # Mac 上一律不把位置交给 create_window（它在多块屏幕时会多加一次某块屏幕的位置，便笺跑到右边、屏幕外面）：
            #   上次记的 Mac 窗口位置（gx、gtop）→ 开出来以后由 mac_place 放回去
            #   网页给的位置（x、y：从主屏幕左上角往右、往下数）→ 开出来以后由 mac_place 换算成 Mac 坐标再放
            if (b.get("gx") is None or b.get("gtop") is None) and x is not None and y is not None:
                web_xy = (x, y)
            x = y = None
        near = self.pops.get(b.get("near") or "") if b.get("near") else None
        if near and near.get("x") is not None and near.get("y") is not None and sys.platform != "darwin":
            x, y = int(near["x"]) + 24, int(near["y"]) + 24   # Mac 上由 place_near 按原便笺窗口的 Mac 位置放
        if x is not None and y is not None:
            x, y = self.on_screen(x, y, width, height, b.get("scr"))
        common = dict(width=width, height=height, on_top=bool(b.get("top")), x=x, y=y)
        try:
            if kind == "focus":
                # 专注计时卡片：没有边框、背景透明（卡片外面的阴影能透出桌面）；拖动由页面自己算（见插件 focusDesktopCmd 的 drag）
                # 要能成为当前窗口（focus=True）：在别的程序里点这张卡片时，Mac 把当前窗口给它，只有它浮上来；
                #   不能成为当前窗口的话，Mac 会把 Game Life 主窗口当成当前窗口拉到最前面
                w = webview.create_window("专注", html=b["html"], js_api=FocusApi(self, wid), frameless=True, transparent=True,
                                          easy_drag=False, resizable=False, shadow=False, focus=True, min_size=(100, 80), **common)
            else:
                # 便笺、单看一天：一个普通的网页，地址里写着要看哪篇笔记、哪一天，例 /?win=card&path=随记/甲.md
                # 地址后面加上窗口号，那个网页据此知道"我是哪个窗口"
                # bg：窗口一开出来的底色（网页加载完之前看到的颜色），便笺传它自己的纸色，例 "#FFF7D1"；没传、格式不对 → 白色
                bg = b.get("bg") if re.match(r"^#[0-9A-Fa-f]{6}$", str(b.get("bg") or "")) else "#FFFFFF"
                w = webview.create_window(b.get("title") or "Game Life", self.base + url + "&wid=" + wid + ("&new=1" if b.get("new") else "") + dock_q, frameless=bool(b.get("frameless")),
                                          easy_drag=False, text_select=True, min_size=(160, 120), background_color=bg, **common)
                # 记进 数据/桌面小窗口.json：程序关掉、下次打开时照原来的位置、大小再开出来
                with self.lock:
                    if x is not None and wid in self.pops:
                        self.pops[wid].update(x=x, y=y)
                self.save_pops()
        except Exception:
            with self.lock:
                self.pops.pop(wid, None)   # 没开成 → 不再算"正在开"，下次还能再开
            raise
        with self.lock:
            self.wins[wid] = w
        src = self.wins.get(b.get("near") or "") if b.get("near") else None
        if src is not None:
            self.place_near(w, src)
        elif kind != "focus":
            self.mac_place(wid, w, b.get("gx"), b.get("gtop"), web_xy)
        log.info("开小窗口 %s（%s）：系统创建窗口用了 %d 毫秒", wid, kind, (time.time() - t0) * 1000)
        w.events.closed += lambda: self.closed(wid)
        w.events.loaded += lambda: log.info("小窗口 %s 网页加载完：从开始开窗口算起 %d 毫秒", wid, (time.time() - t0) * 1000)
        w.events.moved += lambda x, y: self.moved(wid, x, y)
        w.events.resized += lambda width, height: self.resized(wid, width, height)
        return wid

    @staticmethod
    def on_screen(x, y, width, height, scr=None, force=False):
        """窗口左上角 (x, y)、大小 width×height：整个窗口放在屏幕里；挪出屏幕的部分拉回来
        scr 是网页告诉过来的、它所在那块屏幕能放窗口的范围 [左, 上, 宽, 高]（window.screen.availLeft 这几个）；没给 → 原样返回
        force 为假（新开窗口）：只在窗口左上角本来就在这块屏幕范围里（左右、上下都算）时才拉，在另一块屏幕上的不动
        force 为真（你再点"在桌面小窗口里打开"，那张便笺已经开着）：不管它跑到哪里，都拉回这块屏幕里——找不到的便笺这样就能找回来
        例：屏幕 [0, 25, 1512, 957]、便笺宽 222、左上角在 x=1425 → 拉到 x=1290，整张便笺看得见
        这里不去问系统有哪些屏幕：那要等系统的主线程回话"""
        try:
            sl, st, sw, sh = [int(v) for v in scr]
            if force or (sl - 40 <= x <= sl + sw + 40 and st - 40 <= y <= st + sh + 40):
                x = max(sl, min(x, sl + sw - width))
                y = max(st, min(y, st + sh - height))
        except Exception:  # noqa: BLE001
            pass
        return int(x), int(y)

    def moved(self, wid, x, y):
        if wid in self.pops:
            self.pops[wid].update(x=int(x), y=int(y))
            g = self.mac_pos(self.wins.get(wid))
            if g is not None:
                self.pops[wid].update(gx=g[0], gtop=g[1])
            self.save_pops()
        self.note_move(wid, "moved", [int(x), int(y)])

    def resized(self, wid, width, height):
        if wid in self.pops and self.pops[wid].get("dock") != "tab":   # 收成便笺口时的大小不记：记着的是展开时的大小
            self.pops[wid].update(w=int(width), h=int(height))
            self.save_pops()
        self.note_move(wid, "resized", [int(width), int(height)])

    # ── 窗口位置一律用 Mac 自己的坐标（gx、gtop）记和放 ──
    # gx：窗口左边到主屏幕左边的距离；gtop：窗口上边到主屏幕下边的距离（Mac 从下往上数）；多块屏幕都在同一套坐标里
    # 为什么不用 pywebview 给的 x、y：挪窗口时它报的 y 是按窗口所在那块屏幕算的，开窗口时又按另一块屏幕换算，
    #   接了外接屏时每重开一次程序便笺就往上跑一截（外接屏差 146）、x 还会多加一次外接屏的位置，跑到屏幕外面看不见
    @staticmethod
    def mac_pos(w):
        """窗口 w 现在在哪：返回 (gx, gtop)；不是 Mac、找不到窗口 → None"""
        if w is None or sys.platform != "darwin":
            return None
        try:
            from webview.platforms import cocoa
            i = cocoa.BrowserView.instances.get(w.uid)
            if i is None:
                return None
            f = i.window.frame()
            return int(f.origin.x), int(f.origin.y + f.size.height)
        except Exception:  # noqa: BLE001
            return None

    def mac_place(self, wid, w, gx=None, gtop=None, web_xy=None):
        """把窗口 w 放到 Mac 坐标 (gx, gtop)（左上角）；给的是网页的位置 web_xy（从主屏幕左上角往右、往下数）→ 先换算；都没给 → 留在现在的位置
        然后让整张窗口留在一块屏幕里（菜单栏下面、程序坞上面）：
          窗口中心在哪块屏幕里，就收进哪块；中心不在任何一块里（屏幕拔掉了、以前的版本记错了）→ 收进主屏幕
          露出去的那一截往里挪，贴着屏幕边；整张已经在屏幕里 → 不动
        例：便笺 222 宽、左边在 1400、主屏幕右边到 1470 → 挪到左边 1248，整张看得见
        例：外接屏拔掉后，便笺记着 gx=1800 → 拉到主屏幕右边贴边
        在 Mac 主线程上排队做，排在"建出这个窗口"后面"""
        if sys.platform != "darwin":
            return
        try:
            import AppKit
            from PyObjCTools import AppHelper
            from webview.platforms import cocoa
        except Exception as e:  # noqa: BLE001
            log.warning("放窗口：用不了 Mac 的窗口接口：%s", e)
            return

        def run():
            i = cocoa.BrowserView.instances.get(w.uid)
            if i is None:
                return
            f = i.window.frame()
            screens = AppKit.NSScreen.screens()
            left = f.origin.x if gx is None else float(gx)
            top = f.origin.y + f.size.height if gtop is None else float(gtop)
            if web_xy is not None:
                ph = screens[0].frame().size.height   # 主屏幕的高：网页的 y 从主屏幕上边往下数，Mac 从下边往上数
                left, top = float(web_xy[0]), ph - float(web_xy[1])
            cx, cy = left + f.size.width / 2, top - f.size.height / 2
            vf = next((sc.visibleFrame() for sc in screens
                       if sc.frame().origin.x <= cx <= sc.frame().origin.x + sc.frame().size.width
                       and sc.frame().origin.y <= cy <= sc.frame().origin.y + sc.frame().size.height), screens[0].visibleFrame())
            nl = max(vf.origin.x, min(left, vf.origin.x + vf.size.width - f.size.width))
            nt = min(vf.origin.y + vf.size.height, max(top, vf.origin.y + f.size.height))
            if (nl, nt) != (left, top):
                log.info("小窗口 %s 有一截在屏幕外面，挪进来：左上角 (%d, %d) → (%d, %d)", wid, left, top, nl, nt)
            left, top = nl, nt
            i.window.setFrameTopLeftPoint_(AppKit.NSPoint(left, top))
            with self.lock:
                if wid in self.pops:
                    self.pops[wid].update(gx=int(left), gtop=int(top))
            self.save_pops()

        AppHelper.callAfter(run)

    def dock(self, wid, w, a):
        """便笺停靠在屏幕上方：a = [状态, 宽, 高, 钉住]
          状态 "tab"：收起，窗口缩成便笺口（宽 a[1]、高 a[2]），贴在菜单栏下面
          状态 "open"：拉下来，窗口变回展开的大小（宽 a[1]、高 a[2]），上边贴着菜单栏下面
          状态 "off"：不再停靠，回到停靠之前的位置和大小（停靠那一刻记下的 undock：左上角 gx、gtop 和宽、高）；没记过 → 大小变回 a[1]×a[2]，留在原处
        收起和展开时，横着的中线不变（便笺口在便笺正中下面）；窗口所在那块屏幕的菜单栏下面就是"屏幕上方"
        例：便笺 248×420，中线在 1054 → 收起成 120×26 的口，左边在 994，上边贴着菜单栏
        记进 数据/桌面小窗口.json：重开程序照样停靠、照样收着或拉着"""
        state = a[0]
        width, height = int(a[1]), int(a[2])
        undock = None
        first = False
        with self.lock:
            pop = self.pops.get(wid)
            if pop is not None:
                first = state != "off" and not pop.get("dock")
                if state == "off":
                    undock = pop.pop("undock", None)
                    pop.pop("dock", None); pop.pop("tw", None)
                else:
                    pop["dock"] = state
                    pop["pin"] = bool(a[3]) if len(a) > 3 else bool(pop.get("pin"))
                    if state == "tab":
                        pop["tw"] = width
                    else:
                        pop.update(dw=width, dh=height, w=width, h=height)
        self.save_pops()
        if sys.platform != "darwin":
            w.resize(width, height)
            return
        import AppKit
        from PyObjCTools import AppHelper
        from webview.platforms import cocoa

        def run():
            i = cocoa.BrowserView.instances.get(w.uid)
            if i is None:
                return
            f = i.window.frame()
            if first:
                # 刚停靠：记下停靠之前在哪、多大，取消停靠时放回去
                with self.lock:
                    if wid in self.pops:
                        self.pops[wid]["undock"] = [int(f.origin.x), int(f.origin.y + f.size.height), int(f.size.width), int(f.size.height)]
                self.save_pops()
            if state == "off" and undock:
                ux, utop, uw, uh = undock
                i.window.setFrame_display_animate_(AppKit.NSMakeRect(ux, utop - uh, uw, uh), True, True)
                return
            vf = (i.window.screen() or AppKit.NSScreen.mainScreen()).visibleFrame()
            cx = f.origin.x + f.size.width / 2
            left = max(vf.origin.x, min(cx - width / 2, vf.origin.x + vf.size.width - width))
            top = vf.origin.y + vf.size.height if state != "off" else f.origin.y + f.size.height
            i.window.setFrame_display_animate_(AppKit.NSMakeRect(left, top - height, width, height), True, state != "off")

        AppHelper.callAfter(run)

    def place_near(self, w, src):
        """便笺上点 + 开出的新便笺：直接问 Mac 那张便笺窗口现在在哪，把新窗口放到它右下方 24 点，并且整个放在那块屏幕里
        不用记着的坐标算：记着的坐标在接了外接屏、屏幕上下排时会差一截，新窗口就会跑到屏幕外面看不见
        例：便笺左上角在 (900, 200)、它所在的屏幕右边到 1512 → 新便笺左上角放在 (924, 224)；放不下就往里挪到贴着屏幕边
        在 Mac 主线程上排队做：排在"建出这个窗口"那一步后面，做的时候新窗口已经有了"""
        if sys.platform != "darwin":
            return
        try:
            import AppKit
            from PyObjCTools import AppHelper
            from webview.platforms import cocoa
        except Exception as e:  # noqa: BLE001
            log.warning("新便笺放到原便笺旁边：用不了 Mac 的窗口接口：%s", e)
            return

        def run():
            a = cocoa.BrowserView.instances.get(src.uid)
            n = cocoa.BrowserView.instances.get(w.uid)
            if a is None or n is None:
                log.warning("新便笺放到原便笺旁边：找不到窗口（原 %s，新 %s）", a is not None, n is not None)
                return
            fa, fn = a.window.frame(), n.window.frame()
            vf = (a.window.screen() or AppKit.NSScreen.mainScreen()).visibleFrame()
            left = fa.origin.x + 24
            top = fa.origin.y + fa.size.height - 24          # Mac 的窗口坐标从屏幕下边往上数，"左上角往下 24" 是减
            left = max(vf.origin.x, min(left, vf.origin.x + vf.size.width - fn.size.width))
            top = min(vf.origin.y + vf.size.height, max(top, vf.origin.y + fn.size.height))
            n.window.setFrameTopLeftPoint_(AppKit.NSPoint(left, top))
            n.window.makeKeyAndOrderFront_(None)
            log.info("新便笺放在原便笺右下方：左上角 (%d, %d)，屏幕可用范围 (%d, %d, %d, %d)", left, top, vf.origin.x, vf.origin.y, vf.size.width, vf.size.height)

        AppHelper.callAfter(run)

    def note_move(self, wid, ev, data):
        """窗口挪动、改大小时系统每秒送来几十次：同一个窗口同一种事只记最新一次，0.15 秒后送给每个窗口一次
        （以前每次都往每个窗口各开一个线程跑 JS，拖一下窗口几十个线程，整个程序变卡）"""
        with self.lock:
            fresh = (wid, ev) not in self.todo
            self.todo[(wid, ev)] = data
        if fresh:
            threading.Timer(0.15, self.flush_move, args=(wid, ev)).start()

    def flush_move(self, wid, ev):
        with self.lock:
            data = self.todo.pop((wid, ev), None)
        if data is not None:
            self.emit(wid, ev, data)

    def closed(self, wid):
        """你关掉了一个小窗口（不是整个程序退出）→ 不再记着它，下次打开不再开出来"""
        self.wins.pop(wid, None)
        if self.pops.pop(wid, None) is not None:
            self.save_pops()
        self.emit(wid, "closed", None)

    def save_pops(self):
        """把开着的小窗口记进 数据/桌面小窗口.json：挪窗口时每秒来几十次，隔 0.5 秒才真的写一次"""
        with self.lock:
            if self.save_timer is not None:
                return
            self.save_timer = threading.Timer(0.5, self.write_pops)
            self.save_timer.start()

    def write_pops(self):
        import server
        with self.lock:
            self.save_timer = None
            data = json.dumps(list(self.pops.values()), ensure_ascii=False, indent=1).encode("utf-8")
        server.write_atomic(server.DATA_DIR / "桌面小窗口.json", data)

    def restore(self):
        """程序打开时：上次关程序时还开着的便笺、单看一天的窗口，照原来的位置、大小开出来"""
        import server
        threading.Thread(target=self.watch_docked, daemon=True).start()
        try:
            saved = json.loads((server.DATA_DIR / "桌面小窗口.json").read_text("utf-8"))
        except (OSError, ValueError):
            return
        for b in saved:
            try:
                self.open(b)
            except Exception as e:  # noqa: BLE001
                log.warning("开不了上次的小窗口 %s：%s", b, e)

    def watch_docked(self):
        """停靠着、拉下来、没钉住的便笺：鼠标在它外面连着 0.8 秒 → 让它收起
        为什么不靠网页自己看鼠标离开：Mac 上不是当前窗口时，网页收不到"鼠标离开"，便笺就一直拉着收不回去
        每 0.2 秒问一次 Mac 鼠标在哪（屏幕坐标，和窗口位置同一套），对每张这样的便笺比一下
        例：拉下"面试速记卡"写完，鼠标移到别的程序上 → 0.8 秒后它缩回便笺口"""
        if sys.platform != "darwin":
            return
        try:
            import AppKit
            from webview.platforms import cocoa
        except Exception as e:  # noqa: BLE001
            log.warning("停靠的便笺：用不了 Mac 的窗口接口，鼠标移开不会自己收起：%s", e)
            return
        log.info("停靠的便笺：开始看鼠标位置")
        outside = {}
        while True:
            time.sleep(0.2)
            try:
                self._watch_once(AppKit, cocoa, outside)
            except Exception as e:  # noqa: BLE001
                log.warning("停靠的便笺：看鼠标位置时出错：%s", e)
                time.sleep(2)

    def _watch_once(self, AppKit, cocoa, outside):
        if True:
            with self.lock:
                docked = [(wid, self.wins.get(wid)) for wid, p in self.pops.items() if p.get("dock") == "open" and not p.get("pin")]
            m = AppKit.NSEvent.mouseLocation()
            for wid, w in docked:
                i = cocoa.BrowserView.instances.get(w.uid) if w is not None else None
                if i is None:
                    continue
                f = i.window.frame()
                inside = f.origin.x - 4 <= m.x <= f.origin.x + f.size.width + 4 and f.origin.y - 4 <= m.y <= f.origin.y + f.size.height + 4
                if inside:
                    outside.pop(wid, None)
                    continue
                t0 = outside.setdefault(wid, time.time())
                if time.time() - t0 >= 0.8:
                    outside.pop(wid, None)
                    log.info("停靠的便笺 %s：鼠标在外面 0.8 秒，收起", wid)
                    self._eval(w, "window.glDockCollapse && window.glDockCollapse()")

    def emit(self, wid, ev, data):
        """告诉每个窗口里的网页：窗口 wid 发生了 ev（moved 挪了、resized 改了大小、closed 关了、console 页面发来一句话）"""
        code = "window.glWinEvent && window.glWinEvent(%s, %s, %s)" % (json.dumps(wid), json.dumps(ev), json.dumps(data, ensure_ascii=False))
        for w in [self.main] + list(self.wins.values()):
            if w is not None:
                threading.Thread(target=self._eval, args=(w, code), daemon=True).start()

    @staticmethod
    def _eval(w, code):
        try:
            w.evaluate_js(code)
        except Exception as e:  # noqa: BLE001  窗口刚关掉时会出错，不要紧
            log.debug("evaluate_js: %s", e)

    def save_dialog(self, name):
        """弹出系统的"存储"窗口（默认放在桌面、文件名是 name），返回你选的完整路径；点了取消 → None"""
        import webview
        r = self.main.create_file_dialog(webview.FileDialog.SAVE, directory=str(Path.home() / "Desktop"), save_filename=name)
        if not r:
            return None
        return r if isinstance(r, str) else r[0]

    def pdf(self, url, dest):
        """把网页 url（/?win=print&path=… 打印页）存成 A4 的 PDF 文件 dest
        1. 开一个看不见的窗口（宽 794 = A4 的宽度）显示这一页，等网页说排好了（window.glPrintReady）
        2. 用系统网页引擎的打印功能存成 PDF（分页、A4、四边留 0.5 英寸）；
           存出来的文件不对（没有、或者小于 1KB）→ 换一种办法：整页存成一张长的 PDF（createPDF）
        3. 关掉这个窗口"""
        import time
        import webview
        from PyObjCTools import AppHelper
        import AppKit
        import Foundation
        from webview.platforms.cocoa import BrowserView
        dest = Path(dest)
        if dest.exists():
            dest.unlink()
        loaded = threading.Event()
        w = webview.create_window("导出 PDF", self.base + url + "&wid=pdf", width=794, height=1123, hidden=True)
        w.events.loaded += lambda: loaded.set()
        try:
            if not loaded.wait(20):
                raise RuntimeError("打印页 20 秒没打开")
            for _ in range(150):
                if w.evaluate_js("!!window.glPrintReady"):
                    break
                time.sleep(0.1)
            bv = BrowserView.instances[w.uid]
            done = threading.Event()

            def by_print():
                try:
                    info = AppKit.NSPrintInfo.sharedPrintInfo().copy()
                    info.setPaperSize_(Foundation.NSMakeSize(595.28, 841.89))
                    for side in ("Top", "Bottom", "Left", "Right"):
                        getattr(info, "set%sMargin_" % side)(36)
                    info.setHorizontalPagination_(getattr(AppKit, "NSPrintingPaginationModeFit", 1))
                    info.setVerticalPagination_(getattr(AppKit, "NSPrintingPaginationModeAutomatic", 0))
                    info.setJobDisposition_(AppKit.NSPrintSaveJob)
                    info.dictionary()[AppKit.NSPrintJobSavingURL] = Foundation.NSURL.fileURLWithPath_(str(dest))
                    op = bv.webview.printOperationWithPrintInfo_(info)
                    op.setShowsPrintPanel_(False)
                    op.setShowsProgressPanel_(False)
                    op.view().setFrame_(Foundation.NSMakeRect(0, 0, 595, 842))
                    op.runOperationModalForWindow_delegate_didRunSelector_contextInfo_(bv.window, None, None, None)
                except Exception as e:  # noqa: BLE001
                    log.warning("打印成 PDF 出错：%s", e)
                    done.set()

            AppHelper.callAfter(by_print)
            for _ in range(150):
                if dest.exists() and dest.stat().st_size > 1024:
                    time.sleep(0.5)
                    break
                time.sleep(0.1)
            if not (dest.exists() and dest.stat().st_size > 1024):
                log.info("打印成 PDF 没成功，换成整页存一张长 PDF")
                done.clear()

                def handler(data, err):
                    if data is not None:
                        data.writeToFile_atomically_(str(dest), True)
                    else:
                        log.warning("createPDF 出错：%s", err)
                    done.set()

                AppHelper.callAfter(lambda: bv.webview.createPDFWithConfiguration_completionHandler_(None, handler))
                done.wait(30)
            if not (dest.exists() and dest.stat().st_size > 0):
                raise RuntimeError("PDF 没存出来")
        finally:
            try:
                w.destroy()
            except Exception:  # noqa: BLE001
                pass

    def call(self, wid, m, a):
        w = self.wins.get(wid)
        if w is None:
            return None
        if m == "eval":
            threading.Thread(target=self._eval, args=(w, a[0]), daemon=True).start()
        elif m == "move":
            w.move(int(a[0]), int(a[1]))
        elif m == "resize":
            w.resize(max(1, int(a[0])), max(1, int(a[1])))
        elif m == "top":
            w.on_top = bool(a[0])
        elif m == "show":
            w.show()
        elif m == "url":
            # 便笺改了名：记下它现在是哪篇笔记（a = [新地址, 新标题]），再点"在桌面小窗口里打开"这一篇时认得出这个窗口
            with self.lock:
                if wid in self.pops:
                    self.pops[wid].update(url=a[0], title=a[1])
            self.save_pops()
        elif m == "hide":
            w.hide()
        elif m == "close":
            w.destroy()
        elif m == "dock":
            self.dock(wid, w, a)
        elif m == "rect":
            return {"x": w.x, "y": w.y, "w": w.width, "h": w.height}
        return True


def main():
    import server
    logging.basicConfig(level=logging.INFO, filename=str(server.APP_DIR / "日志.txt"), encoding="utf-8",
                        format="%(asctime)s %(name)s %(levelname)s %(message)s")
    url = server.start()
    log.info("Game Life：%s", url)
    # Dock 和菜单栏上的程序名：实际在跑的是 python-mac 里的 Python，不改的话显示成 "python3.12"
    try:
        from Foundation import NSBundle
        info = NSBundle.mainBundle().localizedInfoDictionary() or NSBundle.mainBundle().infoDictionary()
        info["CFBundleName"] = "Game Life"
    except Exception:
        pass
    import webview
    wins = Windows(url)
    server.WINDOWS = wins
    wins.main = webview.create_window("Game Life", url, width=1440, height=920, min_size=(900, 600), text_select=True)
    # 主窗口关掉 → 整个程序结束（桌面小窗口一起关）
    wins.main.events.closed += lambda: os._exit(0)
    # 环境变量 GAMELIFE_DEBUG=1 → 打开网页检查器（右键 → 检查元素，能看控制台报错）
    webview.start(wins.restore, storage_path=str(server.DATA_DIR / "窗口缓存"), debug=os.environ.get("GAMELIFE_DEBUG") == "1")
    os._exit(0)


if __name__ == "__main__":
    main()
