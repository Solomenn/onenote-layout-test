// 「Anki 同步.app」的程序本体：双击 App 运行的就是这个
// 做什么：
//   1. 用 Mac 自带的 /usr/bin/python3 运行 App 里的 Resources/sync/同步界面.py（环境变量 ANKI_SYNC_NO_BROWSER=1：不开浏览器）
//   2. 同步界面.py 打印一行"同步界面： http://127.0.0.1:端口/"（已经有一个在跑时打印"界面已经开着： 网址"）→ 在自己的窗口里打开这个网址
//   3. 关掉窗口 → 让 同步界面.py 退出，App 也退出
// 窗口大小、位置：系统按 autosaveName 自己记，下次打开还在原来的地方
// 例：双击 App → 900×620 的窗口，标题"Anki 同步"，里面是同步记录；Cmd+W 或点红色按钮关掉
import Cocoa
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var server: Process?
    var buffer = ""
    var loaded = false

    func applicationDidFinishLaunching(_ note: Notification) {
        buildMenu()
        let config = WKWebViewConfiguration()
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 900, height: 620),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Anki 同步"
        window.minSize = NSSize(width: 640, height: 420)
        window.contentView = web
        window.center()
        window.setFrameAutosaveName("AnkiSyncWindow")
        window.makeKeyAndOrderFront(nil)
        showMessage("正在打开…")
        startServer()
        NSApp.activate(ignoringOtherApps: true)
    }

    // 运行 同步界面.py，读它打印的东西，找到网址就打开
    func startServer() {
        guard let res = Bundle.main.resourcePath else { return }
        let script = res + "/sync/同步界面.py"
        let python = "/usr/bin/python3"
        guard FileManager.default.isExecutableFile(atPath: python) else {
            showMessage("找不到 /usr/bin/python3：在「终端」里运行 xcode-select --install 装上命令行工具，再打开本程序")
            return
        }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: python)
        p.arguments = ["-u", script]
        var env = ProcessInfo.processInfo.environment
        env["ANKI_SYNC_NO_BROWSER"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        env["PYTHONDONTWRITEBYTECODE"] = "1"  // 不在 App 里写 __pycache__（写了会改动签过名的 App）
        p.environment = env
        let out = Pipe()
        p.standardOutput = out
        p.standardError = out
        out.fileHandleForReading.readabilityHandler = { [weak self] h in
            let data = h.availableData
            guard !data.isEmpty, let text = String(data: data, encoding: .utf8) else { return }
            DispatchQueue.main.async { self?.gotOutput(text) }
        }
        p.terminationHandler = { [weak self] proc in
            DispatchQueue.main.async {
                guard let self = self, !self.loaded else { return }
                self.showMessage("同步界面没打开（退出码 \(proc.terminationStatus)）：\n" + self.buffer)
            }
        }
        do { try p.run(); server = p } catch { showMessage("运行不了 python3：\(error.localizedDescription)") }
    }

    func gotOutput(_ text: String) {
        buffer += text
        if loaded { return }
        guard let r = buffer.range(of: "http://127\\.0\\.0\\.1:[0-9]+/", options: .regularExpression),
              let url = URL(string: String(buffer[r])) else { return }
        loaded = true
        web.load(URLRequest(url: url))
    }

    // 还没打开网页时，窗口里显示一句话（正在打开、出错原因）
    func showMessage(_ msg: String) {
        let esc = msg.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
        web.loadHTMLString("<body style='font:15px -apple-system,\"PingFang SC\";color:#555;padding:40px;white-space:pre-wrap'>\(esc)</body>", baseURL: nil)
    }

    // 网页里点了"在访达中显示""用 Obsidian 打开"以外的外部链接 → 用默认浏览器打开，不在窗口里跳走
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let u = action.request.url, action.navigationType == .linkActivated, u.host != "127.0.0.1" {
            NSWorkspace.shared.open(u)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    // 网页里的 alert / confirm：换成 Mac 的提示框
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = NSAlert(); a.messageText = message; a.runModal(); completionHandler()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert(); a.messageText = message; a.addButton(withTitle: "好"); a.addButton(withTitle: "取消")
        completionHandler(a.runModal() == .alertFirstButtonReturn)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }

    func applicationWillTerminate(_ note: Notification) {
        if let p = server, p.isRunning { p.terminate() }
    }

    // 菜单栏：App 菜单（关于、退出）、编辑（拷贝、粘贴、全选：网页里的输入框要用）、窗口（关闭、最小化）
    func buildMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem(); main.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "关于 Anki 同步", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "隐藏 Anki 同步", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(withTitle: "退出 Anki 同步", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        let editItem = NSMenuItem(); main.addItem(editItem)
        let edit = NSMenu(title: "编辑")
        edit.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(.separator())
        edit.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit
        let winItem = NSMenuItem(); main.addItem(winItem)
        let win = NSMenu(title: "窗口")
        win.addItem(withTitle: "关闭", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        win.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        win.addItem(withTitle: "刷新", action: #selector(reload), keyEquivalent: "r")
        winItem.submenu = win
        NSApp.mainMenu = main
    }

    @objc func reload() { web.reload() }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
