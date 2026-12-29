// 在 Mac 测试机上用真的鼠标试目录上的"专注"按钮：目录放在右栏（和你平时一样）
//   1. 点专注 → 正文变空白（看不见），左栏收起，右栏目录照样看得见、标题都在
//   2. 再点一下 → 正文回来，左栏重新展开
//   目录在右栏里时右上角没有关闭 ×
//   专注时桌面便笺（单独的小窗口）里的字照样看得见
// 用法：node recite_test.js 输出文件夹；库由 recite_test.sh 建：笔记本/面经/算法/ACM输入输出.md（几个标题）
const { execSync } = require('child_process');
const fs = require('fs');
const WebSocket = require('ws');
const [out] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = [];
const log = (s) => { lines.push(s); console.log(s); };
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
  await run(`const w = window.electron.remote.getCurrentWindow(); w.setBounds({ x: 0, y: 30, width: 1020, height: 700 }); app.workspace.leftSplit.expand(); app.workspace.rightSplit.expand(); return 1`);
  log('Obsidian ' + (await run(`return electron.ipcRenderer.sendSync('version')`)) + '，插件 ' + (await run(`return app.plugins.manifests['onenote-layout'].version`)));
  const results = [];
  const check = (name, ok, s) => { results.push(ok); log(`${ok ? '对' : '不对'}  ${name}：${JSON.stringify(s)}`); };
  const P = `const p = app.plugins.plugins['onenote-layout'];`;
  await run(`await app.workspace.getLeaf().openFile(app.vault.getAbstractFileByPath('笔记本/面经/算法/ACM输入输出.md')); return 1`);
  await sleep(2000);
  await run(`${P} await p.openOutlineSide('md'); return 1`);
  await sleep(2500);
  // 现在：正文看不看得见、左栏收没收、右栏目录里看得见的标题
  const look = () => run(`const leaf = app.workspace.getMostRecentLeaf(app.workspace.rootSplit); const vc = leaf && leaf.view && leaf.view.contentEl;
    const btn = [...document.querySelectorAll('.fo-recite')].find((b) => b.offsetParent);
    const items = [...document.querySelectorAll('.fo-item')].filter((x) => x.offsetParent && getComputedStyle(x).visibility !== 'hidden').map((x) => x.textContent.trim());
    return { 正文看得见: !!vc && getComputedStyle(vc).visibility !== 'hidden', 左栏收着: app.workspace.leftSplit.collapsed, 目录里的标题: items, 专注按钮: !!btn, 按钮亮着: !!btn && btn.hasClass('is-on') }`);
  const clickBtn = async () => {
    const r = await run(`const b = [...document.querySelectorAll('.fo-recite')].find((x) => x.offsetParent); if (!b) return null; const c = b.getBoundingClientRect(); return [c.x + c.width / 2, c.y + c.height / 2]`);
    if (!r) return false;
    for (const t of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type: t, x: r[0], y: r[1], button: 'left', clickCount: 1 });
    await sleep(1200);
    return true;
  };
  let s = await look();
  const closeShown = await run(`return [...document.querySelectorAll('.is-side .fo-close')].some((x) => x.offsetParent)`);
  check('0. 目录在右栏里：右上角没有关闭 ×', closeShown === false, closeShown);
  check('0. 开始：正文看得见，左栏开着，右栏目录上有专注按钮', s.正文看得见 && !s.左栏收着 && s.专注按钮 && s.目录里的标题.length >= 3, s);
  execSync(`screencapture -x "${out}/专注-0-开始.png"`);
  // 开一张桌面便笺（和你右边那张一样，是单独的小窗口）
  await run(`${P} p.openDesktopCard(app.vault.getAbstractFileByPath('笔记本/面经/算法/ACM输入输出.md'), 1100, 100); return 1`);
  await sleep(3000);
  // 便笺窗口里正文看不看得见（在便笺自己的窗口里算样式）
  const sticky = () => run(`const l = []; app.workspace.iterateAllLeaves((x) => { const w = x.getContainer && x.getContainer().win; if (w && w !== window && x.view && x.view.contentEl) l.push(x); }); if (!l.length) return null; const vc = l[0].view.contentEl; return l[0].getContainer().win.getComputedStyle(vc).visibility !== 'hidden'`);
  const s0 = await sticky();
  log('点专注：' + (await clickBtn()));
  s = await look();
  const s1 = await sticky();
  check('1. 点专注：右边桌面便笺里的字照样看得见、能写', s0 === true && s1 === true, { 专注前: s0, 专注后: s1 });
  check('1. 点专注：正文空白，左栏收起，右栏目录还在、标题都在，按钮亮着', !s.正文看得见 && s.左栏收着 && s.目录里的标题.length >= 3 && s.按钮亮着, s);
  execSync(`screencapture -x "${out}/专注-1-专注中.png"`);
  log('再点：' + (await clickBtn()));
  s = await look();
  check('2. 再点一下：正文回来，左栏重新展开，按钮灭了', s.正文看得见 && !s.左栏收着 && !s.按钮亮着, s);
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/专注-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
