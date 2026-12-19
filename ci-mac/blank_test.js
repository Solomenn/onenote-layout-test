// 在 Mac 测试机上走一遍"新建小节、点进空小节"：
//   分区"第一章"里散落着"第一页""第二页"两页（没有小节），右栏顺序手动排成 第二页、第一页
//   1. 新建小节"你" → 两页都搬进"你"，顺序不变，标签栏只有"你"，没有"总述"
//   2. 点"+"新建小节"项目" → 空的：选中"项目"，正文是空白页"「项目」里还没有页"
//   3. 点"你" → 空白页拿掉；4. 再点"项目" → 又是空白页；5. 点空白页上的"添加页" → 在"项目"里建一页并打开
// 用法：node blank_test.js 输出文件夹；Obsidian 以 --remote-debugging-port=9222 启动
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
  const run = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); return r.result?.exceptionDetails ? '出错：' + r.result.exceptionDetails.exception?.description : r.result?.result?.value; };
  const key = async (k, code, vk) => { await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }); };
  const click = async (expr) => {
    const r = await run(`const e = ${expr}; if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }`);
    if (!r) return false;
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'left', buttons: 0, clickCount: 1 });
    return true;
  };
  await send('Runtime.enable');
  await run(`localStorage.setItem('enable-plugin-' + app.appId, 'true'); await app.plugins.setEnable(true); return 1`);
  await sleep(3000);
  await run(`const b = [...document.querySelectorAll('.modal button')].find((x) => /Trust author|信任/.test(x.textContent)); if (b) b.click(); return 1`);
  await sleep(2000);
  await run(`await app.plugins.enablePluginAndSave('onenote-layout'); app.setting?.close(); return 1`);
  await sleep(4000);
  await run(`const w = window.electron.remote.getCurrentWindow(); w.setBounds({ x: 0, y: 40, width: 1200, height: 750 }); return 1`);
  log('Obsidian ' + (await run(`return electron.ipcRenderer.sendSync('version')`)) + '，插件 ' + (await run(`return app.plugins.manifests['onenote-layout'].version`)));
  const P = `const p = app.plugins.plugins['onenote-layout'];`;
  // 现在的样子：正文开着哪一页、选中哪个标签、有没有空白页（写的什么）、右栏列着哪些页、目录藏没藏
  const look = () => run(`const leaf = app.workspace.getMostRecentLeaf(); const el = leaf.view.containerEl;
    const cover = el.querySelector('.onl-blank-cover');
    return { 开着: leaf.view.file && leaf.view.file.path, 标签: [...el.querySelectorAll('.onl-tab[data-path]')].map((t) => t.textContent + (t.classList.contains('is-active') ? '(选中)' : '')),
      空白页: cover ? cover.querySelector('.onl-blank-text').textContent : null, 光标在正文里: el.contains(document.activeElement) && !!document.activeElement.closest('.cm-editor'),
      右栏: [...document.querySelectorAll('.onl-pages .onl-page-item')].map((x) => x.textContent.trim()) }`);
  const shot = (name) => execSync(`screencapture -x "${out}/空小节-${name}.png"`);
  const results = [];
  const check = (name, ok, s) => { results.push(ok); log(`${ok ? '对' : '不对'}  ${name}：${JSON.stringify(s)}`); };

  const SEC = '笔记本/测试笔记本/第一章';
  // 右栏顺序手动排成 第二页、第一页（和创建时间相反），看搬进小节以后顺序还在不在
  await run(`${P} p.settings.sectionSort['${SEC}'] = 'manual'; p.settings.pageOrder['${SEC}'] = ['${SEC}/第二页.md', '${SEC}/第一页.md']; await p.save(); await p.openPage(app.vault.getAbstractFileByPath('${SEC}/第一页.md')); return 1`);
  await sleep(2500);
  log('开始：' + JSON.stringify(await look()));
  // 1. 新建小节"你"（分区还没有小节，标签栏没有"+"，用右键分区"新建小节"同一个入口 addSub）
  run(`${P} p.addSub(app.vault.getAbstractFileByPath('${SEC}')); return 1`);
  await sleep(1000);
  await send('Input.insertText', { text: '你' });
  await key('Enter', 'Enter', 13);
  await sleep(3000);
  let s = await look(); shot('1-新建小节你以后');
  const files1 = await run(`return app.vault.getAbstractFileByPath('${SEC}').children.map((c) => c.name)`);
  check('1. 新建小节"你"：散落的两页搬进"你"、顺序不变、没有"总述"', JSON.stringify(s.标签) === '["你(选中)"]' && !s.空白页 && JSON.stringify(s.右栏) === '["第二页","第一页"]' && /第一章\/你\/第一页\.md$/.test(s.开着) && JSON.stringify(files1) === '["你"]', { ...s, 分区里: files1 });
  // 2. 点"+"，新建小节"项目"（空的）
  await click(`document.querySelector('.onl-tab-add')`);
  await sleep(800);
  await send('Input.insertText', { text: '项目' });
  await key('Enter', 'Enter', 13);
  await sleep(2500);
  s = await look(); shot('2-新建空小节项目');
  check('2. 新建空小节"项目"：选中"项目"，正文是空白页', JSON.stringify(s.标签) === '["你","项目(选中)"]' && s.空白页 === '「项目」里还没有页' && !s.光标在正文里 && s.右栏.length === 0, s);
  // 3. 点"你"
  await click(`[...document.querySelectorAll('.onl-tab[data-path]')].find((t) => t.textContent === '你')`);
  await sleep(2000);
  s = await look(); shot('3-点你');
  check('3. 点"你"：空白页拿掉，开着"你"里的页', JSON.stringify(s.标签) === '["你(选中)","项目"]' && !s.空白页 && /第一章\/你\//.test(s.开着), s);
  // 4. 点"项目"，再点空白页上的"添加页"
  await click(`[...document.querySelectorAll('.onl-tab[data-path]')].find((t) => t.textContent === '项目')`);
  await sleep(2000);
  s = await look();
  check('4. 再点"项目"：又是空白页', s.空白页 === '「项目」里还没有页' && JSON.stringify(s.标签) === '["你","项目(选中)"]', s);
  await click(`document.querySelector('.onl-blank-cover .onl-add')`);
  await sleep(2500);
  s = await look(); shot('5-点添加页');
  check('5. 点空白页上的"添加页"：在"项目"里建一页并打开', !s.空白页 && JSON.stringify(s.标签) === '["你","项目(选中)"]' && /第一章\/项目\/无标题页\.md$/.test(s.开着) && s.右栏.length === 1, s);
  // 6. 以前留下的"总述"：启动后第二章的散落页应该已经搬进空的小节"你"
  const files2 = await run(`const f = (p) => app.vault.getAbstractFileByPath(p); return { 第二章: f('笔记本/测试笔记本/第二章').children.map((c) => c.name).sort(), 你: f('笔记本/测试笔记本/第二章/你').children.map((c) => c.name), 甲: f('笔记本/测试笔记本/第二章/甲').children.map((c) => c.name) }`);
  await run(`${P} await p.openSection(app.vault.getAbstractFileByPath('笔记本/测试笔记本/第二章')); return 1`);
  await sleep(2000);
  s = await look(); shot('6-以前留下的总述');
  check('6. 启动后第二章的散落页搬进了空小节"你"，没有"总述"', JSON.stringify(files2) === JSON.stringify({ 第二章: ['你', '甲'], 你: ['散落页.md'], 甲: ['甲里的页.md'] }) && !s.标签.some((t) => t.startsWith('总述')), { ...s, 文件: files2 });
  // 7. 右键分区"第二章"→ 新建页：建在选中的小节里，不直接放在分区里
  await run(`${P} await p.addPage(app.vault.getAbstractFileByPath('笔记本/测试笔记本/第二章')); return 1`);
  await sleep(2000);
  s = await look();
  check('7. 给有小节的分区新建页：建在选中的小节里', /第二章\/(你|甲)\/无标题页\.md$/.test(s.开着) && !s.标签.some((t) => t.startsWith('总述')), s);
  // 8. "移动到…"的目标里没有"第二章"本身（它有小节），有它的小节
  const targets = await run(`${P} return p.allSections(true).map((t) => t.label)`);
  check('8. 移动页时的目标：有小节的分区不列，只列它的小节', !targets.includes('测试笔记本 / 第二章') && targets.includes('测试笔记本 / 第二章 / 你'), targets);
  const kids = (path) => run(`const f = app.vault.getAbstractFileByPath(${JSON.stringify(path)}); return f ? f.children.map((c) => c.name).sort() : null`);
  const secNames = (nb) => run(`${P} return p.shownSections(app.vault.getAbstractFileByPath(${JSON.stringify(nb)})).map((x) => x.name)`);
  // 9. 笔记本"乙本"：启动后直接放着的页搬进了同名真分区，排最前
  let k = { 乙本: await kids('笔记本/乙本'), '乙本/乙本': await kids('笔记本/乙本/乙本'), 左栏分区: await secNames('笔记本/乙本') };
  check('9. 笔记本里直接放着页又有分区：启动后搬进同名真分区、排最前', JSON.stringify(k) === JSON.stringify({ 乙本: ['乙一', '乙本'], '乙本/乙本': ['乙散页.md'], 左栏分区: ['乙本', '乙一'] }), k);
  // 10. 笔记本"丙本"：启动后不动；新建分区"丙一" → "丙散页"搬进去
  const before10 = await kids('笔记本/丙本');
  run(`${P} p.addSection(app.vault.getAbstractFileByPath('笔记本/丙本')); return 1`);
  await sleep(1000);
  await send('Input.insertText', { text: '丙一' });
  await key('Enter', 'Enter', 13);
  await sleep(2500);
  k = { 启动后: before10, 新建分区后: await kids('笔记本/丙本'), 丙一: await kids('笔记本/丙本/丙一'), 左栏分区: await secNames('笔记本/丙本') };
  check('10. 只直接放着页的笔记本：启动后不动；新建分区后页搬进新分区', JSON.stringify(k) === JSON.stringify({ 启动后: ['丙散页.md'], 新建分区后: ['丙一'], 丙一: ['丙散页.md'], 左栏分区: ['丙一'] }), k);
  // 11. 把有页的小节"丁"移进散落着"三散页"的"第三章"
  await run(`${P} await p.moveSubTo(app.vault.getAbstractFileByPath('笔记本/测试笔记本/第四章/丁'), app.vault.getAbstractFileByPath('笔记本/测试笔记本/第三章')); return 1`);
  await sleep(2000);
  k = { 第三章: await kids('笔记本/测试笔记本/第三章'), 丁: await kids('笔记本/测试笔记本/第三章/丁'), 同名小节: await kids('笔记本/测试笔记本/第三章/第三章') };
  check('11. 小节"丁"移进散落着页的分区：散落页放进同名新小节，不和"丁"混', JSON.stringify(k) === JSON.stringify({ 第三章: ['丁', '第三章'], 丁: ['丁的页.md'], 同名小节: ['三散页.md'] }), k);
  // 12. 合并分区"第五章"到"第二章"（有小节）：页放进第二章选中的小节
  await run(`${P} await p.mergeSection(app.vault.getAbstractFileByPath('笔记本/测试笔记本/第五章'), app.vault.getAbstractFileByPath('笔记本/测试笔记本/第二章')); return 1`);
  await sleep(2000);
  k = { 第二章: await kids('笔记本/测试笔记本/第二章'), 甲: await kids('笔记本/测试笔记本/第二章/甲'), 你: await kids('笔记本/测试笔记本/第二章/你'), 第五章还在: !!(await kids('笔记本/测试笔记本/第五章')) };
  check('12. 合并分区到有小节的分区：页放进选中的小节，不散落', JSON.stringify(k.第二章) === '["你","甲"]' && (k.甲.includes('五页.md') || k.你.includes('五页.md')) && !k.第五章还在, k);
  // 13. 右键笔记本"测试笔记本"→ 新建页：建在选中的分区（第二章，有小节 → 选中的小节）里
  await run(`${P} p.setCurrent(app.vault.getAbstractFileByPath('笔记本/测试笔记本/第二章/甲')); await p.addPage(app.vault.getAbstractFileByPath('笔记本/测试笔记本')); return 1`);
  await sleep(2000);
  s = await look();
  k = { 开着: s.开着, 笔记本最外层: (await kids('笔记本/测试笔记本')).filter((x) => x.endsWith('.md')) };
  check('13. 右键笔记本新建页：建在选中的分区的选中小节里', /测试笔记本\/第二章\/甲\/无标题页( 2)?\.md$/.test(k.开着) && k.笔记本最外层.length === 0, k);
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/空小节-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
