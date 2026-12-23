// 在 Mac 测试机上试：导出 PDF 以后不弹预览，而是访达打开 PDF 所在的文件夹、选中它（OneNote 布局的 pdfShowInFinder）
// 用法：node pdf_finder_test.js 输出文件夹；库由 pdf_finder_test.sh 建
// 怎么导出：和 Obsidian 自带的"导出为 PDF"最后一步一样——界面给后台发 print-to-pdf，带 filepath 和 open: true
const { execSync } = require('child_process');
const fs = require('fs');
const WebSocket = require('ws');
const [out] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = [];
const log = (s) => { lines.push(s); console.log(s); };
const sh = (c) => { try { return execSync(c, { encoding: 'utf8' }).trim(); } catch (e) { return ''; } };
(async () => {
  const page = (await (await fetch('http://127.0.0.1:9222/json')).json()).find((p) => p.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let n = 0; const wait = {}; const errors = [];
  ws.on('message', (m) => { const d = JSON.parse(m); if (d.id && wait[d.id]) { wait[d.id](d); delete wait[d.id]; } if (d.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(d.params.exceptionDetails.exception?.description)); });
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
  const results = [];
  const check = (name, ok, s) => { results.push(ok); log(`${ok ? '对' : '不对'}  ${name}：${JSON.stringify(s)}`); };
  const dir = process.env.HOME + '/Desktop/导出测试';
  fs.mkdirSync(dir, { recursive: true });
  // 导出一个 PDF：发 print-to-pdf，等后台回话
  const exportTo = (file) => run(`await new Promise((r) => { electron.ipcRenderer.once('print-to-pdf', () => r()); electron.ipcRenderer.send('print-to-pdf', { filepath: ${JSON.stringify(file)}, open: true, pageSize: 'A4', printBackground: true }); }); return 1`);
  const finder = () => ({
    文件夹: sh(`osascript -e 'tell application "Finder" to get POSIX path of (target of front Finder window as alias)'`),
    选中: sh(`osascript -e 'tell application "Finder" to get name of item 1 of (get selection)'`),
  });

  // 1. 插件开着：导出 → PDF 存好了，预览没打开，访达打开了导出测试文件夹、选中了这个 PDF
  sh('pkill -x Preview; osascript -e \'tell application "Finder" to close every window\'');
  await sleep(1000);
  const f1 = dir + '/插件开着.pdf';
  await exportTo(f1);
  await sleep(4000);
  execSync(`screencapture -x "${out}/导出-1-插件开着.png"`);
  check('插件开着：PDF 存好了', fs.existsSync(f1) && fs.statSync(f1).size > 1000, fs.existsSync(f1) ? fs.statSync(f1).size + ' 字节' : '没有');
  check('插件开着：没有打开预览', sh('pgrep -x Preview') === '', sh('pgrep -x Preview'));
  const s1 = finder();
  check('插件开着：访达打开了导出测试文件夹，选中了插件开着.pdf', s1.文件夹.replace(/\/$/, '') === dir && s1.选中 === '插件开着.pdf', s1);

  // 2. 插件停用：导出 → Obsidian 原来的做法，用预览打开
  await run(`await app.plugins.disablePlugin('onenote-layout'); return 1`);
  await sleep(1500);
  sh('pkill -x Preview; osascript -e \'tell application "Finder" to close every window\'');
  await sleep(1000);
  const f2 = dir + '/插件停用.pdf';
  await exportTo(f2);
  await sleep(5000);
  execSync(`screencapture -x "${out}/导出-2-插件停用.png"`);
  check('插件停用：换回 Obsidian 原来的做法，用预览打开了 PDF', sh('pgrep -x Preview') !== '', sh('pgrep -x Preview'));
  sh('pkill -x Preview');

  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/导出-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
