// 在 Mac 测试机上走一遍真实的导出：执行"导出为 PDF"命令 → 点导出框里的导出按钮 → 存储对话框里按回车
// 记下：界面发的 print-to-pdf 消息走的是哪个 ipcRenderer（是不是 window.electron 的那个）、发的设置是什么、最后打开的是预览还是访达
const { execSync } = require('child_process');
const fs = require('fs');
const WebSocket = require('ws');
const [out] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = [];
const log = (s) => { lines.push(s); console.log(s); };
const sh = (c) => { try { return execSync(c, { encoding: 'utf8' }).trim(); } catch (e) { return '出错：' + (e.stderr || e.message); } };
(async () => {
  const page = (await (await fetch('http://127.0.0.1:9222/json')).json()).find((p) => p.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let n = 0; const wait = {}; const cons = [];
  ws.on('message', (m) => { const d = JSON.parse(m); if (d.id && wait[d.id]) { wait[d.id](d); delete wait[d.id]; } if (d.method === 'Runtime.consoleAPICalled') cons.push(d.params.args.map((a) => a.value ?? a.description).join(' ')); if (d.method === 'Runtime.exceptionThrown') cons.push('报错 ' + d.params.exceptionDetails.exception?.description); });
  const send = (method, params = {}) => new Promise((r) => { const id = ++n; wait[id] = r; ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expr) => { const r = await Promise.race([sleep(40000).then(() => ({ result: { exceptionDetails: { exception: { description: '等了 40 秒没回来' } } } })), send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true })]); return r.result?.exceptionDetails ? '出错：' + r.result.exceptionDetails.exception?.description : r.result?.result?.value; };
  await send('Runtime.enable');
  await run(`localStorage.setItem('enable-plugin-' + app.appId, 'true'); await app.plugins.setEnable(true); return 1`);
  await sleep(3000);
  await run(`const b = [...document.querySelectorAll('.modal button')].find((x) => /Trust author|信任/.test(x.textContent)); if (b) b.click(); return 1`);
  await sleep(2000);
  await run(`await app.plugins.enablePluginAndSave('onenote-layout'); app.setting?.close(); return 1`);
  await sleep(4000);
  log('Obsidian ' + (await run(`return electron.ipcRenderer.sendSync('version')`)) + '，插件 ' + (await run(`return app.plugins.manifests['onenote-layout'].version`)));
  log('window.electron.ipcRenderer.send 被插件换掉了没有：' + (await run(`return String(window.electron.ipcRenderer.send).slice(0, 80)`)));
  // 在最底层（ipcRenderer 的原型上）记下所有 send，看 print-to-pdf 是从哪个对象发出去的
  await run(`const proto = Object.getPrototypeOf(window.electron.ipcRenderer); window.__sends = []; const orig = proto.send || window.electron.ipcRenderer.send;
    window.__protoHasSend = !!proto.send; return 1`);
  log('原型上有没有 send：' + (await run(`return window.__protoHasSend`)));
  await run(`await app.workspace.getLeaf().openFile(app.vault.getAbstractFileByPath('笔记本/测试笔记本/代码/代码.md')); return 1`);
  await sleep(2000);
  await run(`const ed = app.workspace.activeEditor.editor; ed.setValue('# 导出\\n\\n正文'); return 1`);
  sh('pkill -x Preview; osascript -e \'tell application "Finder" to close every window\'');
  // 看导出时看不见的窗口是怎么开出来的：主窗口的 window.open 被调用了没有，开出来的窗口里的 electron、ipcRenderer 和主窗口的是不是同一个
  await run(`window.__opens = []; const o = window.open; window.open = function (...a) { const w = o.apply(this, a); window.__opens.push({ args: JSON.stringify(a), w }); return w; }; return 1`);
  setTimeout(async () => { log('导出中看不见的窗口：' + JSON.stringify(await run(`return window.__opens.map((x) => ({ args: x.args, 有electron: !!x.w.electron, 同一个electron: x.w.electron === window.electron, 同一个ipc: x.w.electron && x.w.electron.ipcRenderer === window.electron.ipcRenderer, 同一个原型: x.w.electron && Object.getPrototypeOf(x.w.electron.ipcRenderer) === Object.getPrototypeOf(window.electron.ipcRenderer), 有require: typeof x.w.require }))`))); }, 4500);
  log('执行导出命令：' + (await run(`return app.commands.executeCommandById('workspace:export-pdf')`)));
  await sleep(2500);
  execSync(`screencapture -x "${out}/真实导出-1-导出框.png"`);
  log('导出框里的按钮：' + JSON.stringify(await run(`return [...document.querySelectorAll('.modal button')].map((b) => b.textContent)`)));
  await run(`const b = [...document.querySelectorAll('.modal button')].find((x) => /Export|导出/.test(x.textContent)); if (b) b.click(); return !!b`);
  await sleep(3000);
  execSync(`screencapture -x "${out}/真实导出-2-存储对话框.png"`);
  log('按回车：' + sh(`osascript -e 'tell application "System Events" to keystroke return'`));
  await sleep(8000);
  execSync(`screencapture -x "${out}/真实导出-3-之后.png"`);
  log('预览开着没有：' + JSON.stringify(sh('pgrep -x Preview')));
  log('访达前面的窗口：' + sh(`osascript -e 'tell application "Finder" to get POSIX path of (target of front Finder window as alias)'`));
  log('访达选中：' + sh(`osascript -e 'tell application "Finder" to get name of item 1 of (get selection)'`));
  log('桌面、文稿里的 pdf：' + sh(`ls ~/Desktop ~/Documents 2>/dev/null | grep -i pdf`));
  log('控制台：\n' + cons.join('\n'));
  fs.writeFileSync(`${out}/真实导出-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(0);
})();
