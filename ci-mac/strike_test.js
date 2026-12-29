// 正文和目录里的删除线：⌘I、右键
// 用法：node strike_test.js 输出文件夹；库由 strike_test.sh 建；Obsidian 以 --remote-debugging-port=9222 启动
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
  const SRC = '#### 问题1\n\n答案甲 答案乙\n\n#### =={浅红}问题2== #暂停\n\n- 列表项\n\n两行一\n两行二\n\n#### 问题3\n\n末尾';
  await run(`window.P = app.plugins.plugins['onenote-layout']; P.settings.outlinePinned = true; window.L = app.workspace.getLeaf(false); electron.remote.getCurrentWindow().setBounds({ x: 0, y: 40, width: 1000, height: 700 }); const f = await app.vault.create('笔记本/面经/算法/删除线.md', ${JSON.stringify(SRC)}); await L.openFile(f); window.CM = () => L.view.editor.cm; electron.remote.getCurrentWindow().focus(); return 1`); await sleep(3500);
  const text = () => run(`return L.view.editor.getValue()`);
  const spot = (js) => run(`${js}; if (!e) return null; const r = e.getBoundingClientRect(), b = electron.remote.getCurrentWindow().getContentBounds(); return { x: b.x + r.left + Math.min(r.width / 2, 40), y: b.y + r.top + r.height / 2 }`);
  const row = (t) => spot(`const e = [...document.querySelectorAll('.fo-item')].find((x) => x.offsetParent && x.textContent.trim() === '${t}')`);
  const html = (t) => run(`const e = [...document.querySelectorAll('.fo-item')].find((x) => x.offsetParent && x.textContent.trim() === '${t}'); return e && e.querySelector('.fo-text').innerHTML`);
  const sel = (a, b) => run(`const t = CM().state.doc.toString(), i = t.indexOf(${JSON.stringify(a)}); CM().dispatch({ selection: { anchor: i, head: i + ${b} } }); CM().focus(); return 1`);
  const cmdI = async () => { hid('key', 'i', 'cmd'); await sleep(900); };
  let want = SRC, p, v; const put = (a, b) => { want = want.replace(a, b); }; const same = async (n, extra) => { v = await text(); check(n, v === want && extra !== false, v === want ? extra : v); };
  // 目录
  p = await row('问题1'); hid('move', p.x, p.y); await sleep(500); await cmdI(); put('#### 问题1', '#### ~~问题1~~'); await same('1. 鼠标停在目录"问题1"上按 ⌘I：加删除线，目录里画出来', (await html('问题1') || '').includes('<del>问题1</del>')); shot('删除线-目录');
  await cmdI(); put('~~问题1~~', '问题1'); await same('2. 再按：去掉');
  const rc = async (t) => { p = await row(t); hid('right', p.x, p.y); await sleep(700); if (t.startsWith('问题2')) shot('删除线-目录右键'); const q = await spot(`const e = document.querySelector('.onl-markpal [aria-label="删除线"]')`); if (q) hid('click', q.x - 0, q.y); await sleep(900); return !!q; };
  let ok = await rc('问题2 #暂停'); put('=={浅红}问题2==', '=={浅红}~~问题2~~=='); await same('3. 目录右键点删除线：颜色还在，#暂停 在外面', ok && /onl-mark-浅红.*<del>问题2/.test(await html('问题2 #暂停') || ''));
  p = await row('问题2 #暂停'); hid('move', p.x, p.y); await sleep(500); hid('key', 'r', 'cmd'); await sleep(900); put('=={浅红}~~问题2~~==', '==~~问题2~~=='); await same('4. 再按 ⌘R 换成黄：删除线还在');
  ok = await rc('问题2 #暂停'); put('~~问题2~~', '问题2'); await same('5. 右键再点删除线：去掉，黄色还在', ok);
  // 正文
  hid('move', 300, 650); await sleep(400);
  await sel('答案甲', 3); await cmdI(); put('答案甲', '~~答案甲~~'); await same('6. 正文选中字按 ⌘I'); shot('删除线-正文');
  await cmdI(); put('~~答案甲~~', '答案甲'); await same('7. 再按：去掉');
  await sel('问题3', 0); await cmdI(); put('#### 问题3', '#### ~~问题3~~'); await same('8. 光标在标题上、没选字：整个标题');
  await sel('列表项', 0); await cmdI(); put('- 列表项', '- ~~列表项~~'); await same('9. 光标在列表里、没选字：这一行的字，- 在外面');
  await cmdI(); put('~~列表项~~', '列表项'); await same('10. 光标在删除线里再按：去掉');
  await sel('两行一', 7); await cmdI(); put('两行一\n两行二', '~~两行一~~\n~~两行二~~'); await same('11. 跨两行：每行分别加');
  await cmdI(); put('~~两行一~~\n~~两行二~~', '两行一\n两行二'); await same('12. 再按：两行都去掉');
  await sel('末尾', 0); p = await spot(`const e = [...CM().contentDOM.querySelectorAll('.cm-line')].find((x) => x.textContent.includes('问题1'))`); hid('right', p.x, p.y); await sleep(900); shot('删除线-正文右键'); { const q = await spot(`const e = document.querySelector('.onl-menu-swatches [aria-label="删除线"]')`); if (q) hid('click', q.x, q.y); await sleep(900); put('#### 问题1', '#### ~~问题1~~'); await same('13. 正文右键标题，点删除线：整个标题', !!q); }
  await run(`const s = L.getViewState(); s.state.mode = 'preview'; await L.setViewState(s); return 1`); await sleep(1500); await rc('问题1'); put('~~问题1~~', '问题1'); check('14. 阅读模式里，目录右键也能用', await run(`return app.vault.read(L.view.file)`) === want);
  await run(`const s = L.getViewState(); s.state.mode = 'source'; await L.setViewState(s); app.setting.open(); app.setting.openTabById('onenote-layout'); return 1`); await sleep(1800);
  v = await run(`const row = [...app.setting.activeTab.containerEl.querySelectorAll('.setting-item')].find((x) => x.querySelector('.onl-key-field') && x.querySelector('.setting-item-name').textContent === '删除线'); if (!row) return null; const f = row.querySelector('.onl-key-field'), old = f.textContent; f.click(); await new Promise((r) => setTimeout(r, 200)); f.dispatchEvent(new KeyboardEvent('keydown', { key: '∂', code: 'KeyD', altKey: true, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 500)); return { 原来: old, 现在: f.textContent }`); shot('删除线-设置'); await run(`app.setting.close(); return 1`); await sleep(600);
  const set = v; p = await row('问题1'); hid('move', p.x, p.y); await sleep(500); hid('key', 'd', 'alt'); await sleep(900); put('#### 问题1', '#### ~~问题1~~'); await same('15. 设置里改成 ⌥D：目录里新键能用', set && set.原来 === '⌘I' && set.现在 === '⌥D');
  hid('move', 300, 650); await sleep(400); await sel('答案乙', 3); hid('key', 'd', 'alt'); await sleep(900); put('答案乙', '~~答案乙~~'); await same('16. 正文里新键也能用');
  log(errors.length ? '网页报错：' + errors.join('\n') : '网页报错：没有');
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/删除线-结果.txt`, lines.join('\n'));
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { log('测试出错 ' + e.stack); fs.writeFileSync(`${out}/删除线-结果.txt`, lines.join('\n')); process.exit(1); });
