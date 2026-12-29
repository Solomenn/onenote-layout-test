// 目录里右键一个标题标颜色，⌘R 标黄
// 用法：node outline_color_test.js 输出文件夹；库由 outline_color_test.sh 建；Obsidian 以 --remote-debugging-port=9222 启动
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
  const SRC = Array.from({ length: 30 }, (_, i) => `#### 问题${i + 1}${i === 3 ? ' #暂停' : ''}\n\n` + (i === 1 ? '##### 子问题\n\n' : '') + Array.from({ length: 8 }, (_, k) => `第${i + 1}题答案${k + 1}`).join('\n\n')).join('\n\n') + '\n\n#### 问题5\n\n重名的那个\n\n#### 讲 ==一半== 的\n\n末尾';
  await run(`window.P = app.plugins.plugins['onenote-layout']; P.settings.outlinePinned = true; P.settings.outlineLevel = 5; window.L = app.workspace.getLeaf(false); electron.remote.getCurrentWindow().setBounds({ x: 0, y: 40, width: 1000, height: 700 }); const f = await app.vault.create('笔记本/面经/算法/目录标色.md', ${JSON.stringify(SRC)}); await L.openFile(f); window.CM = () => L.view.editor.cm; return 1`); await sleep(3500);
  const text = () => run(`return L.view.editor.getValue()`);
  const row = (t, nth = 0) => run(`const e = [...document.querySelectorAll('.fo-item')].filter((x) => x.offsetParent && x.textContent.trim() === ${JSON.stringify(t)})[${nth}]; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); await new Promise((r) => setTimeout(r, 200)); const r = e.getBoundingClientRect(), b = electron.remote.getCurrentWindow().getContentBounds(), m = e.querySelector('mark'); return { x: b.x + r.left + r.width / 2, y: b.y + r.top + r.height / 2, 标: m ? m.className || '黄' : null, 表滚: document.querySelector('.fo-list').scrollTop, 文滚: CM().scrollDOM.scrollTop }`);
  const dot = async (c) => { const p = await run(`const e = document.querySelector('.onl-markpal .${c ? 'onl-markpal-' + c : 'onl-markpal-erase'}'); if (!e) return null; const r = e.getBoundingClientRect(), b = electron.remote.getCurrentWindow().getContentBounds(); return { x: b.x + r.left + r.width / 2, y: b.y + r.top + r.height / 2 }`); if (p) hid('click', p.x, p.y); await sleep(700); return !!p; };
  const rc = async (t, c, nth) => { const a = await row(t, nth); hid('right', a.x, a.y); await sleep(600); if (t === '问题2') shot('目录标色-右键'); const ok = await dot(c); return { ok, a, b: await row(t, nth) }; };
  await run(`electron.remote.getCurrentWindow().focus(); return 1`);
  let want = SRC, r, v;
  const put = (a, b) => { want = want.replace(a, b); };
  r = await rc('问题2', '浅红'); put('#### 问题2\n', '#### =={浅红}问题2==\n'); v = await text(); shot('目录标色-标完');
  check('1. 右键"问题2"点浅红：只改这一个标题，子标题不动，目录马上变色', r.ok && v === want && r.b.标 === 'onl-mark-浅红', r);
  check('2. 正文和目录都没有滚动', r.a.表滚 === r.b.表滚 && r.a.文滚 === r.b.文滚, r);
  r = await rc('问题25', '深红'); put('#### 问题25\n', '#### =={深红}问题25==\n'); v = await text(); check('3. 目录下面的"问题25"点深红：正文、目录都停在原处', v === want && r.b.标 === 'onl-mark-深红' && Math.abs(r.a.表滚 - r.b.表滚) < 2 && r.a.文滚 === r.b.文滚, r);
  await sleep(3000); const late = await row('问题25'); check('4. 过 3 秒（Obsidian 更新标题以后）目录还停在原处', Math.abs(late.表滚 - r.a.表滚) < 2 && late.标 === 'onl-mark-深红', late);
  r = await rc('问题25', '暗红'); put('=={深红}问题25==', '=={暗红}问题25=='); check('5. 再换成暗红：不会套两层', await text() === want, r);
  r = await rc('问题4 #暂停', '黄'); put('#### 问题4 #暂停', '#### ==问题4== #暂停'); await sleep(2500); { const z = await run(`return document.querySelector('.fo-list').scrollTop`); check('　标完 2.5 秒后目录列表没有自己滚走', Math.abs(z - r.a.表滚) < 2, { 前: r.a.表滚, 后: z }); } check('6. 带 #暂停 的：#暂停 留在标记外面', await text() === want, r);
  r = await rc('问题5', '黄', 1); { const i = want.lastIndexOf('#### 问题5\n'); want = want.slice(0, i) + '#### ==问题5==\n' + want.slice(i + 9); } check('7. 两个同名的标题：右键第二个，标的就是第二个', await text() === want, r);
  r = await rc('问题2', null); put('=={浅红}问题2==', '问题2'); await sleep(2500); { const z = await run(`return document.querySelector('.fo-list').scrollTop`); check('　标完 2.5 秒后目录列表没有自己滚走', Math.abs(z - r.a.表滚) < 2, { 前: r.a.表滚, 后: z }); } check('8. 橡皮：去掉颜色', await text() === want && r.b.标 === null, r);
  const cmdR = async (t, nth) => { const a = await row(t, nth); hid('move', a.x, a.y); await sleep(500); hid('key', 'r', 'cmd'); await sleep(900); return { a, b: await row(t, nth) }; };
  r = await cmdR('问题3'); put('#### 问题3\n', '#### ==问题3==\n'); shot('目录标色-cmdR'); check('9. 鼠标停在"问题3"上按 ⌘R：标黄', await text() === want && r.b.标 === '黄', r);
  r = await cmdR('问题3'); put('==问题3==', '问题3'); check('10. 再按 ⌘R：去掉', await text() === want && r.b.标 === null, r);
  r = await cmdR('讲 一半 的'); put('讲 ==一半== 的', '==讲 一半 的=='); check('11. 只标了一半的标题按 ⌘R：整个标黄', await text() === want, r);
  // 照用户的设置：⌘R 是 Obsidian 的高亮，正文光标在别处 → 只改目录里的那个标题，正文光标处不动
  await run(`app.hotkeyManager.setHotkeys('editor:toggle-highlight', [{ modifiers: ['Mod'], key: 'R' }]); app.hotkeyManager.bake(); const i = CM().state.doc.toString().indexOf('第1题答案2'); CM().dispatch({ selection: { anchor: i + 2 } }); CM().focus(); return 1`);
  r = await cmdR('问题8'); put('#### 问题8\n', '#### ==问题8==\n'); check('11b. ⌘R 设成了 Obsidian 的高亮：鼠标停在目录上按，正文光标处不动', await text() === want, r);
  // 正文里：选中字、鼠标停在目录上 → ⌘R 不动目录
  await run(`const i = CM().state.doc.toString().indexOf('第1题答案1'); CM().dispatch({ selection: { anchor: i, head: i + 3 } }); CM().focus(); return 1`); r = await cmdR('问题6'); check('12. 正文里选中了字：⌘R 不改目录里鼠标底下的标题，高亮的是选中的字', !(await text()).includes('==问题6==') && (await text()).includes('==第1题=='), r);
  want = await text(); await run(`const s = L.getViewState(); s.state.mode = 'preview'; await L.setViewState(s); return 1`); await sleep(1800);
  r = await rc('问题7', '深红'); put('#### 问题7\n', '#### =={深红}问题7==\n'); await sleep(800); await sleep(2500); { const z = await run(`return document.querySelector('.fo-list').scrollTop`); check('　标完 2.5 秒后目录列表没有自己滚走', Math.abs(z - r.a.表滚) < 2, { 前: r.a.表滚, 后: z }); } check('13. 阅读模式里也能标', await run(`return app.vault.read(L.view.file)`) === want, r);
  // 点目录：标题停在正文中间
  const mid = async (t, read) => { const a = await row(t); hid('click', a.x, a.y); await sleep(2600); return run(`const box = ${read ? "document.querySelector('.markdown-preview-view')" : 'CM().scrollDOM'}, r = box.getBoundingClientRect(); const e = [...box.querySelectorAll('${read ? 'h4' : '.cm-line.HyperMD-header'}')].find((x) => x.textContent.replace(/[=#\\s]|\\{..\\}/g, '') === ${JSON.stringify(t.replace(/\s/g, ''))}); const on = document.querySelector('.fo-item.is-current'); if (!e) return { 没找到: 1 }; const b = e.getBoundingClientRect(); return { 离中间: Math.round((b.top + b.bottom) / 2 - r.top - r.height / 2), 目录标着: on && on.textContent.trim(), 滚到: Math.round(box.scrollTop) }`); };
  for (const t of ['问题9', '问题22', '问题12']) { r = await mid(t, true); check('14. 阅读模式点"' + t + '"：停在中间，目录标着它', Math.abs(r.离中间) < 25 && r.目录标着 === t, r); }
  await run(`const s = L.getViewState(); s.state.mode = 'source'; await L.setViewState(s); return 1`); await sleep(1800);
  for (const t of ['问题10', '问题27', '问题13']) { r = await mid(t); check('15. 编辑模式点"' + t + '"：停在中间，目录标着它', Math.abs(r.离中间) < 25 && r.目录标着 === t, r); if (t === '问题27') shot('目录标色-点目录停中间'); }
  r = await mid('问题1'); check('16. 第一个标题：上面没东西可滚，停在最上面，能看见', r.滚到 === 0 && r.目录标着 === '问题1', r);
  // ⌘E
  const eye = () => run(`return { 空白: document.body.classList.contains('onl-recite'), 模式: L.view.getMode() }`);
  await run(`CM().focus(); return 1`); hid('key', 'e', 'cmd'); await sleep(900); const e1 = await eye(); shot('目录标色-cmdE'); hid('key', 'e', 'cmd'); await sleep(900); const e2 = await eye();
  check('17. ⌘E：正文变空白；再按：回来；不切换阅读模式', e1.空白 && !e2.空白 && e1.模式 === 'source' && e2.模式 === 'source', { e1, e2 });
  hid('key', 'e', 'cmd+shift'); await sleep(900); const f1 = await run(`return document.body.classList.contains('onl-focus')`); hid('key', 'e', 'cmd+shift'); await sleep(900); check('18. ⌘⇧E 还是只显示当前文件', f1 && !(await run(`return document.body.classList.contains('onl-focus')`)), f1);
  await run(`app.setting.open(); app.setting.openTabById('onenote-layout'); return 1`); await sleep(1500);
  r = await run(`const row = [...app.setting.activeTab.containerEl.querySelectorAll('.setting-item')].find((x) => x.querySelector('.onl-key-field') && x.querySelector('.setting-item-name').textContent.includes('正文变空白')); if (!row) return null; row.scrollIntoView({ block: 'center' }); const f = row.querySelector('.onl-key-field'), old = f.textContent; f.click(); await new Promise((r) => setTimeout(r, 200)); f.dispatchEvent(new KeyboardEvent('keydown', { key: '∂', code: 'KeyD', altKey: true, bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 500)); return { 原来: old, 现在: f.textContent }`); shot('目录标色-设置'); await run(`app.setting.close(); return 1`); await sleep(600);
  hid('key', 'd', 'alt'); await sleep(900); const g1 = await eye(); hid('key', 'd', 'alt'); await sleep(900); check('19. 设置里改成 ⌥D：新键能用', r && r.原来 === '⌘E' && r.现在 === '⌥D' && g1.空白 && !(await eye()).空白, { r, g1 });
  log(errors.length ? '网页报错：' + errors.join('\n') : '网页报错：没有');
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/目录标色-结果.txt`, lines.join('\n'));
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { log('测试出错 ' + e.stack); fs.writeFileSync(`${out}/目录标色-结果.txt`, lines.join('\n')); process.exit(1); });
