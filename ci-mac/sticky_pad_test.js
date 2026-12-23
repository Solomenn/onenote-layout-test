// 在 Mac 测试机上量桌面便笺两边的留白（照真的 Windows 便笺：字离纸的左边、右边各 12 像素左右，代码和普通的字对齐）
//   开一张便笺（笔记里有普通的字和一个代码块），在便笺窗口里量：
//   1. 普通的字的第一个字，离纸左边多远（应该 12.6 左右）
//   2. 代码第一个字和普通的字左边对齐（相差不超过 1 像素）
//   3. 普通的字、代码那一行的右边到纸的右边都不超过 13（便笺里不留滚动条的宽） 像素
// 用法：node sticky_pad_test.js 输出文件夹；库由 sticky_pad_test.sh 建（和 quiet_test.sh 同一个库）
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
  log('Obsidian ' + (await run(`return electron.ipcRenderer.sendSync('version')`)) + '，插件 ' + (await run(`return app.plugins.manifests['onenote-layout'].version`)));
  const results = [];
  const check = (name, ok, s) => { results.push(ok); log(`${ok ? '对' : '不对'}  ${name}：${JSON.stringify(s)}`); };
  const P = `const p = app.plugins.plugins['onenote-layout'];`;
  log('开便笺：' + (await run(`${P} p.openDesktopCard(app.vault.getAbstractFileByPath('笔记本/面经/算法/ACM输入输出.md'), 500, 100); return 1`)));
  await sleep(4000);
  // 在便笺窗口里量：纸的左右边（便笺窗口里写字的那一块 .view-content）、普通的字和代码第一个字的左边、代码那一行的右边
  const m = await run(`let leaf = null; app.workspace.iterateAllLeaves((x) => { const w = x.getContainer && x.getContainer().win; if (w && w !== window && w.document.body.hasClass('onl-sticky') && x.view && x.view.file) leaf = x; });
    if (!leaf) return '没找到便笺';
    const doc = leaf.getContainer().win.document;
    const paper = leaf.view.contentEl.getBoundingClientRect();
    const firstChar = (line) => { const w = doc.createTreeWalker(line, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const t = w.currentNode; const i = t.textContent.search(/\\S/); if (i >= 0) { const r = doc.createRange(); r.setStart(t, i); r.setEnd(t, i + 1); return r.getBoundingClientRect().left; } } return null; };
    const lines = [...leaf.view.contentEl.querySelectorAll('.cm-line')];
    const text = lines.find((l) => l.textContent.includes('正文第一段'));
    const code = lines.find((l) => l.textContent.includes('map(int'));
    const t = text && firstChar(text), c = code && firstChar(code);
    const layers = []; for (let e = code; e && e !== leaf.view.contentEl.parentElement; e = e.parentElement) { const cs = leaf.getContainer().win.getComputedStyle(e); layers.push((e.className || e.tagName).toString().slice(0, 40) + ' 右=' + Math.round(e.getBoundingClientRect().right) + ' 右内边距=' + cs.paddingRight + ' 右外边距=' + cs.marginRight + ' 宽=' + Math.round(e.getBoundingClientRect().width) + (cs.maxWidth !== 'none' ? ' 最大宽=' + cs.maxWidth : '')); }
    const sc = leaf.view.contentEl.querySelector('.cm-scroller'), scs = leaf.getContainer().win.getComputedStyle(sc);
    const sz = leaf.view.contentEl.querySelector('.cm-sizer'), szs = leaf.getContainer().win.getComputedStyle(sz);
    const dbg = { 滚动区: { offsetWidth: sc.offsetWidth, clientWidth: sc.clientWidth, scrollbarGutter: scs.scrollbarGutter, overflowY: scs.overflowY, paddingLeft: scs.paddingLeft, paddingRight: scs.paddingRight }, 写字块: { width: szs.width, maxWidth: szs.maxWidth, marginLeft: szs.marginLeft, marginRight: szs.marginRight, paddingRight: szs.paddingRight, flex: szs.flex, minWidth: szs.minWidth }, lineWidth: scs.getPropertyValue('--file-line-width'), fileMargins: scs.getPropertyValue('--file-margins') };
    return { 调试: dbg, 每一层: layers, 字行右离纸右: text ? Math.round((paper.right - text.getBoundingClientRect().right) * 10) / 10 : null, 纸左: Math.round(paper.left), 纸右: Math.round(paper.right), 字离纸左: t === null ? null : Math.round((t - paper.left) * 10) / 10, 代码离纸左: c === null ? null : Math.round((c - paper.left) * 10) / 10, 代码行右离纸右: code ? Math.round((paper.right - code.getBoundingClientRect().right) * 10) / 10 : null }`);
  execSync(`screencapture -x "${out}/便笺留白.png"`);
  check('1. 普通的字离纸左边 12.6 左右（真 Windows 便笺是 12）', m && m.字离纸左 >= 11 && m.字离纸左 <= 14.5, m);
  check('2. 代码第一个字和普通的字左边对齐（相差不超过 1）', m && m.代码离纸左 !== null && Math.abs(m.代码离纸左 - m.字离纸左) <= 1, m);
  check('3. 普通的字、代码那一行的右边到纸的右边都不超过 13（和左边一样 12.6 左右）', m && m.代码行右离纸右 !== null && m.代码行右离纸右 <= 13 && m.字行右离纸右 <= 13, { 字行右离纸右: m && m.字行右离纸右, 代码行右离纸右: m && m.代码行右离纸右 });
  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/便笺留白-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
