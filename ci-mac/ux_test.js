// 看着标题背（⌘E）、目录上标错了撤销、隐藏和搜索、删除先问、正文右键"这一页"
// 用法：node ux_test.js 输出文件夹；库由 ux_test.sh 建；Obsidian 以 --remote-debugging-port=9222 启动
const { execFileSync } = require('child_process');
const fs = require('fs');
const WebSocket = require('ws');
const [out] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = [];
const log = (s) => { lines.push(s); console.log(s); };
const hid = (...a) => execFileSync(`${__dirname}/py/bin/python3`, [`${__dirname}/hid.py`, ...a.map(String)]);
(async () => {
  const page = (await (await fetch('http://127.0.0.1:9222/json')).json()).find((p) => p.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let n = 0; const wait = {}; const errors = [];
  ws.on('message', (m) => { const d = JSON.parse(m); if (d.id && wait[d.id]) { wait[d.id](d); delete wait[d.id]; } if (d.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(d.params.exceptionDetails.exception?.description)); });
  const send = (method, params = {}) => new Promise((r) => { const id = ++n; wait[id] = r; ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expr) => { const r = await Promise.race([sleep(30000).then(() => ({ result: { exceptionDetails: { exception: { description: '等了 30 秒没回来' } } } })), send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true })]); return r.result?.exceptionDetails ? '出错：' + r.result.exceptionDetails.exception?.description : r.result?.result?.value; };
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
  const shot = (name) => { try { execFileSync('screencapture', ['-x', `${out}/${name}.png`]); } catch (e) { log('截图失败 ' + name); } };
  const SRC = '## 问题1\n\n答案甲\n\n' + '一行字\n\n'.repeat(60) + '## 问题2\n\n' + '二行字\n\n'.repeat(60) + '## 问题3\n\n末尾';
  await run(`window.P = app.plugins.plugins['onenote-layout']; window.L = app.workspace.getLeaf(false); electron.remote.getCurrentWindow().setBounds({ x: 0, y: 40, width: 1000, height: 700 }); const v = app.vault, d = '笔记本/面经/算法/'; await v.create(d + '乙页.md', '## 乙题\\n\\n乙字'); await v.createFolder('笔记本/面经/藏区'); await v.create('笔记本/面经/藏区/藏页.md', '## 藏着的标题\\n\\n暗号XQ 在这里'); await v.createFolder('笔记本/空本'); await v.createFolder('笔记本/丙本'); await v.createFolder('笔记本/丙本/丙区'); await v.create('笔记本/丙本/丙区/一.md', '1'); await v.create('笔记本/丙本/丙区/二.md', '2'); const f = await v.create(d + '甲页.md', ${JSON.stringify(SRC)}); await L.openFile(f); app.workspace.leftSplit.expand(); app.workspace.rightSplit.expand(); app.commands.executeCommandById('onenote-layout:open-panels'); return 1`); await sleep(3500);
  const text = () => run(`return L.view.editor.getValue()`);
  const spot = (js) => run(`${js}; if (!e) return null; const r = e.getBoundingClientRect(), b = electron.remote.getCurrentWindow().getContentBounds(); return { x: b.x + r.left + Math.min(r.width / 2, 40), y: b.y + r.top + r.height / 2 }`);
  const q = (sel, t) => `const e = [...document.querySelectorAll('${sel}')].find((x) => x.offsetParent && x.textContent.trim() === '${t}')`;
  const row = (t) => spot(q('.fo-item', t));
  const press = async (kind, js) => { const p = await spot(js); if (p) hid(kind, p.x, p.y); await sleep(900); return !!p; };
  const key = async (...a) => { hid('key', ...a); await sleep(900); };
  const away = async () => { hid('move', 420, 620); await sleep(900); };
  const openOutline = async () => { await press('move', `const e = [...document.querySelectorAll('.mod-root .fo-strip')].find((x) => x.offsetParent)`); await sleep(500); };
  const seen = () => run(`const e = [...document.querySelectorAll('.fo-item')].find((x) => x.offsetParent), r = e.closest('.fo-root'), s = getComputedStyle(r.querySelector('.fo-panel')), b = e.getBoundingClientRect(), h = document.elementFromPoint(b.left + 30, b.top + b.height / 2); return { 目录看得见: s.visibility === 'visible' && Number(s.opacity) > .9 && !!h && e.contains(h), 正文空白: document.body.hasClass('onl-recite') }`);
  const topY = () => run(`return L.view.editor.cm.scrollDOM.scrollTop`);
  let v, w;
  // 一、看着标题背
  await away(); v = await seen(); check('1. 平时：目录没固定，收着', !v.目录看得见 && !v.正文空白, v);
  await key('e', 'cmd'); v = await seen(); check('2. ⌘E：正文空白，目录一直看得见（鼠标不在上面）', v.目录看得见 && v.正文空白, v); shot('操作-背诵');
  await press('click', q('.onl-page-item', '乙页')); await sleep(1500); await away(); v = await seen(); w = await run(`return [app.workspace.getActiveFile().basename, [...document.querySelectorAll('.fo-item')].filter((x) => x.offsetParent).map((x) => x.textContent.trim())]`); check('3. 换到乙页：目录是乙页的，还看得见', v.目录看得见 && v.正文空白 && w[0] === '乙页' && w[1].join() === '乙题', { v, w });
  await key('esc', '-'); await sleep(500); v = await seen(); check('4. Esc：正文回来，目录收起，左栏展开', !v.正文空白 && !v.目录看得见 && await run(`return !app.workspace.leftSplit.collapsed`), v);
  await press('click', q('.onl-page-item', '甲页')); await sleep(1500); await away();
  await key('e', 'cmd+shift'); await key('e', 'cmd'); await sleep(500); v = await seen(); check('5. 先专注模式再 ⌘E：目录也看得见', v.目录看得见 && v.正文空白, v); shot('操作-专注加背诵');
  await key('esc', '-'); v = await run(`return [document.body.hasClass('onl-recite'), document.body.hasClass('onl-focus')]`); await key('esc', '-'); w = await run(`return [document.body.hasClass('onl-recite'), document.body.hasClass('onl-focus')]`); check('6. 第一下 Esc 正文回来，第二下退出专注模式', !v[0] && v[1] && !w[0] && !w[1], { v, w });
  // 二、目录上标错了撤销
  await openOutline(); await press('click', q('.fo-item', '问题2')); await sleep(900); const y0 = await topY();
  await press('right', q('.fo-item', '问题2')); await press('click', `const e = document.querySelector('.onl-markpal .onl-markpal-浅红')`); v = await text(); const y1 = await topY();
  await key('z', 'cmd'); w = await text(); let y2 = await topY(); check('7. 点过标题、右键标浅红，⌘Z：撤销了，正文没滚动', v.includes('## =={浅红}问题2==') && w === SRC && Math.abs(y2 - y1) < 3 && y1 > 300, { y0, y1, y2 });
  v = await run(`${q('.fo-item', '问题2')}; return !!e && !e.querySelector('mark')`); check('8. 目录里的颜色也没了', v, v);
  await key('z', 'cmd+shift'); v = await text(); y2 = await topY(); check('9. ⌘⇧Z：又标上，正文没滚动', v.includes('=={浅红}问题2==') && Math.abs(y2 - y1) < 3, y2); await key('z', 'cmd');
  await press('move', q('.fo-item', '问题1')); await key('i', 'cmd'); await press('move', q('.fo-item', '问题3')); await key('r', 'cmd'); v = await text(); await key('z', 'cmd'); w = await text(); await key('z', 'cmd'); check('10. 连标两个，⌘Z 两次一个一个撤', v.includes('~~问题1~~') && v.includes('==问题3==') && w.includes('~~问题1~~') && !w.includes('==') && await text() === SRC, w.match(/^##.*/gm));
  await press('move', q('.fo-item', '问题1')); await key('i', 'cmd'); await away(); await run(`const c = L.view.editor.cm; c.focus(); const n = c.state.doc.length; c.dispatch({ selection: { anchor: n }, scrollIntoView: true }); return 1`); await sleep(500); hid('type', 'zz'); await sleep(900); v = await text(); await key('z', 'cmd'); w = await text(); check('11. 标完又在正文打了字，⌘Z：先撤打的字，删除线还在', v.endsWith('末尾zz') && w.endsWith('末尾') && w.includes('~~问题1~~'), w.slice(-6)); await key('z', 'cmd');
  check('12. 再按 ⌘Z：删除线也撤了', await text() === SRC);
  await run(`const s = L.getViewState(); s.state.mode = 'preview'; await L.setViewState(s); return 1`); await sleep(1500); await openOutline(); await press('right', q('.fo-item', '问题1')); await press('click', `const e = document.querySelector('.onl-markpal .onl-markpal-深红')`); v = await run(`return app.vault.read(L.view.file)`); await key('z', 'cmd'); w = await run(`return app.vault.read(L.view.file)`); check('13. 阅读模式里标了也能 ⌘Z', v.includes('=={深红}问题1==') && w === SRC);
  await run(`const s = L.getViewState(); s.state.mode = 'source'; await L.setViewState(s); return 1`); await sleep(1200); await away();
  await key('e', 'cmd'); await press('move', q('.fo-item', '问题1')); await key('r', 'cmd'); v = await text(); await key('z', 'cmd'); w = await text(); check('14. 正文空白的时候标了也能 ⌘Z', v.includes('## ==问题1==') && w === SRC); await away(); await key('esc', '-');
  // 三、隐藏、搜索
  const notices = () => run(`return [...document.querySelectorAll('.notice')].map((x) => x.textContent)`);
  const item = (t) => q('.menu .menu-item', t);
  await press('right', q('.onl-nav .onl-sec', '藏区')); await press('click', item('隐藏分区')); v = await notices(); check('15. 隐藏分区：提示藏了什么、在哪放回来', v.some((x) => x === '已隐藏"藏区"，右键左栏空白处能放回来'), v); shot('操作-隐藏提示');
  const search = async (t) => { await key('f', 'cmd'); await run(`document.querySelector('.onl-search-input').value = ''; return 1`); hid('type', t); await sleep(400); await key('enter', '-'); await sleep(900); };
  const res = () => run(`return [...document.querySelectorAll('.onl-search-results .onl-search-item')].map((x) => [...x.querySelectorAll('.onl-search-title, .onl-search-sub')].map((y) => y.textContent).join(' | '))`);
  await search('XQ'); v = await res(); check('16. 搜隐藏分区里的字：只有一行"隐藏的里面还有 1 条"', v.length === 1 && v[0] === '隐藏的里面还有 1 条', v); shot('操作-搜隐藏的');
  await key('enter', '-'); v = await res(); check('17. 按回车：列出来，写着已隐藏', v.length === 2 && v[0].includes('藏页') && v[0].includes('已隐藏') && v[1].includes('XQ'), v); shot('操作-搜隐藏的展开');
  await press('click', `const e = document.querySelector('.onl-search-results .onl-search-hit')`); await sleep(1200); v = await run(`return app.workspace.getActiveFile().path`); check('18. 点它：打开那一页', v === '笔记本/面经/藏区/藏页.md', v);
  await search('zzzz'); v = await res(); check('19. 真的没有：没有那一行', v.length === 0, v); await key('esc', '-');
  // 四、删除先问
  await press('right', q('.onl-nav .onl-nb', '丙本')); await press('click', item('删除笔记本')); v = await run(`return document.querySelector('.modal')?.innerText`); w = await run(`return !!app.vault.getAbstractFileByPath('笔记本/丙本')`); check('20. 删有页的笔记本：先问，写着 2 页', !!v && v.includes('"丙本"里有 2 页，一起移到废纸篓？') && w, v); shot('操作-删除先问');
  await key('esc', '-'); v = await run(`return [!!app.vault.getAbstractFileByPath('笔记本/丙本'), document.querySelectorAll('.modal').length]`); check('21. Esc：不删', v[0] && !v[1], v);
  await press('right', q('.onl-nav .onl-nb', '丙本')); await press('click', item('删除笔记本')); await press('click', `const e = [...document.querySelectorAll('.modal button')].find((x) => x.textContent === '删除')`); await sleep(2000); v = await run(`return !!app.vault.getAbstractFileByPath('笔记本/丙本')`); check('22. 点删除：删了', !v, v);
  await press('right', q('.onl-nav .onl-nb', '空本')); await press('click', item('删除笔记本')); await sleep(1500); v = await run(`return [!!app.vault.getAbstractFileByPath('笔记本/空本'), document.querySelectorAll('.modal').length]`); check('23. 空笔记本：直接删，不问', !v[0] && !v[1], v);
  await press('click', q('.onl-nav .onl-sec', '算法')); await sleep(1200); await press('right', q('.onl-page-item', '乙页')); await press('click', item('删除页')); await sleep(1500); v = await run(`return [!!app.vault.getAbstractFileByPath('笔记本/面经/算法/乙页.md'), document.querySelectorAll('.modal').length]`); check('24. 删一页：直接删，不问', !v[0] && !v[1], v);
  // 五、正文右键
  await press('click', q('.onl-page-item', '甲页')); await sleep(1500); await press('right', `const e = [...document.querySelectorAll('.cm-line')].find((x) => x.offsetParent && x.textContent.includes('行字') && x.getBoundingClientRect().top > 200)`); v = await run(`return [...document.querySelectorAll('.menu .menu-item')].map((x) => x.textContent.trim())`); check('25. 正文右键最后一组是"这一页"', v.includes('这一页') && !v.includes('甲页'), v); shot('操作-正文右键'); await key('esc', '-');
  log(errors.length ? '网页报错：' + errors.join('\n') : '网页报错：没有');
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/操作-结果.txt`, lines.join('\n'));
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { log('测试出错 ' + e.stack); fs.writeFileSync(`${out}/操作-结果.txt`, lines.join('\n')); process.exit(1); });
