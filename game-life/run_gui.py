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
import threading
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
        self.lock = threading.Lock()

    def open(self, b):
        import webview
        with self.lock:
            self.n += 1
            wid = "w%d" % self.n
        common = dict(width=int(b.get("w") or 330), height=int(b.get("h") or 250), on_top=bool(b.get("top")),
                      x=None if b.get("x") is None else int(b["x"]), y=None if b.get("y") is None else int(b["y"]))
        if b.get("kind") == "focus":
            # 专注计时卡片：没有边框、背景透明（卡片外面的阴影能透出桌面）；拖动由页面自己算（见插件 focusDesktopCmd 的 drag）
            # 要能成为当前窗口（focus=True）：在别的程序里点这张卡片时，Mac 把当前窗口给它，只有它浮上来；
            #   不能成为当前窗口的话，Mac 会把 Game Life 主窗口当成当前窗口拉到最前面
            w = webview.create_window("专注", html=b["html"], js_api=FocusApi(self, wid), frameless=True, transparent=True,
                                      easy_drag=False, resizable=False, shadow=False, focus=True, min_size=(100, 80), **common)
        else:
            # 便笺、单看一天：一个普通的网页，地址里写着要看哪篇笔记、哪一天，例 /?win=card&path=随记/甲.md
            # 地址后面加上窗口号，那个网页据此知道"我是哪个窗口"
            w = webview.create_window(b.get("title") or "Game Life", self.base + b["url"] + "&wid=" + wid, frameless=bool(b.get("frameless")),
                                      easy_drag=False, text_select=True, min_size=(160, 120), **common)
            # 记进 数据/桌面小窗口.json：程序关掉、下次打开时照原来的位置、大小再开出来
            self.pops[wid] = {k: b.get(k) for k in ("kind", "url", "title", "frameless", "top", "x", "y", "w", "h")}
            self.save_pops()
        self.wins[wid] = w
        w.events.closed += lambda: self.closed(wid)
        w.events.moved += lambda x, y: self.moved(wid, x, y)
        w.events.resized += lambda width, height: self.resized(wid, width, height)
        return wid

    def moved(self, wid, x, y):
        if wid in self.pops:
            self.pops[wid].update(x=int(x), y=int(y))
            self.save_pops()
        self.emit(wid, "moved", [int(x), int(y)])

    def resized(self, wid, width, height):
        if wid in self.pops:
            self.pops[wid].update(w=int(width), h=int(height))
            self.save_pops()
        self.emit(wid, "resized", [int(width), int(height)])

    def closed(self, wid):
        """你关掉了一个小窗口（不是整个程序退出）→ 不再记着它，下次打开不再开出来"""
        self.wins.pop(wid, None)
        if self.pops.pop(wid, None) is not None:
            self.save_pops()
        self.emit(wid, "closed", None)

    def save_pops(self):
        import server
        server.write_atomic(server.DATA_DIR / "桌面小窗口.json", json.dumps(list(self.pops.values()), ensure_ascii=False, indent=1).encode("utf-8"))

    def restore(self):
        """程序打开时：上次关程序时还开着的便笺、单看一天的窗口，照原来的位置、大小开出来"""
        import server
        try:
            saved = json.loads((server.DATA_DIR / "桌面小窗口.json").read_text("utf-8"))
        except (OSError, ValueError):
            return
        for b in saved:
            try:
                self.open(b)
            except Exception as e:  # noqa: BLE001
                log.warning("开不了上次的小窗口 %s：%s", b, e)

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
        elif m == "hide":
            w.hide()
        elif m == "close":
            w.destroy()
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
