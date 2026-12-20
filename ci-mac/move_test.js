// 在 Mac 测试机上试三件事：移动页以后点"撤销"、把标签栏上的小节放到左栏别的分区或笔记本上、单击右栏空白处取消多选
// 用法：node move_test.js 输出文件夹；库由 move_test.sh 建；Obsidian 以 --remote-debugging-port=9222 启动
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
  await run(`const w = window.electron.remote.getCurrentWindow(); w.setBounds({ x: 0, y: 30, width: 1020, height: 700 }); return 1`);
  log('Obsidian ' + (await run(`return electron.ipcRenderer.sendSync('version')`)) + '，插件 ' + (await run(`return app.plugins.manifests['onenote-layout'].version`)));
  const P = `const p = app.plugins.plugins['onenote-layout'];`;
  // 现在的样子：正文开着哪一页、选中哪个标签、有没有空白页（写的什么）、右栏列着哪些页、目录藏没藏
  const look = () => run(`const leaf = app.workspace.getMostRecentLeaf(); const el = leaf.view.containerEl;
    const cover = el.querySelector('.onl-blank-cover');
    return { 开着: leaf.view.file && leaf.view.file.path, 标签: [...el.querySelectorAll('.onl-tab[data-path]')].map((t) => t.textContent + (t.classList.contains('is-active') ? '(选中)' : '')),
      空白页: cover ? cover.querySelector('.onl-blank-text').textContent : null, 光标在正文里: el.contains(document.activeElement) && !!document.activeElement.closest('.cm-editor'),
      右栏: [...document.querySelectorAll('.onl-pages .onl-page-item')].map((x) => x.textContent.trim()) }`);
  const shot = (name) => execSync(`screencapture -x "${out}/移动-${name}.png"`);
  const results = [];
  const check = (name, ok, s) => { results.push(ok); log(`${ok ? '对' : '不对'}  ${name}：${JSON.stringify(s)}`); };

  const NB = '笔记本/测试笔记本';
  const F = (x) => `app.vault.getAbstractFileByPath(${JSON.stringify(x)})`;
  const cur = () => run(`return app.workspace.getActiveFile() && app.workspace.getActiveFile().path`);
  const collapsed = (nb) => run(`return app.plugins.plugins['onenote-layout'].nbCollapsed(${F(nb)})`);
  const at = (expr) => run(`const e = ${expr}; if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }`);
  const press = async (r, count) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
    for (let c = 1; c <= count; c++) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', buttons: 1, clickCount: c });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'left', buttons: 0, clickCount: c });
    }
    await sleep(1800);
  };
  const nbName = (name) => `[...document.querySelectorAll('.onl-nb')].find((x) => x.querySelector('.onl-name') && x.querySelector('.onl-name').textContent === ${JSON.stringify(name)})`;
  const modalVal = () => run(`const i = document.querySelector('.modal .onl-input'); return i ? i.value : null`);
  const pages = () => run(`return [...document.querySelectorAll('.onl-pages .onl-page-item')].map((x) => x.textContent.trim())`);
  const exists = (x) => run(`return !!${F(x)}`);
  const undoBtn = `[...document.querySelectorAll('.notice .onl-undo')].pop()`;
  await run(`app.workspace.leftSplit.expand(); app.workspace.rightSplit.expand(); return 1`);
  // 1. 小节"甲"里手动排成 甲二、甲的页、甲三；把"甲的页"移到"乙"，再点撤销
  await run(`${P} p.settings.pageOrder['${NB}/第一章/甲'] = ['${NB}/第一章/甲/甲二.md', '${NB}/第一章/甲/甲的页.md', '${NB}/第一章/甲/甲三.md']; p.settings.sectionSort = 'manual'; await p.save();
    await p.openPage(${F(NB + '/第一章/甲/甲的页.md')}); return 1`); await sleep(1500);
  await run(`${P} p.moveMany([${F(NB + '/第一章/甲/甲的页.md')}], ${F(NB + '/第一章/乙')}); return 1`); await sleep(2000);
  const moved = await exists(NB + '/第一章/乙/甲的页.md'); shot('1-移动后的提示');
  const t1 = await run(`const n = [...document.querySelectorAll('.notice')].pop(); return n ? n.textContent : null`);
  check('1a. 移动以后右上角提示，带"撤销"', moved && /甲的页.*乙.*撤销/.test(t1 || ''), { 移过去了: moved, 提示: t1 });
  await press(await at(undoBtn), 1);
  await run(`${P} await p.openHolder(${F(NB + '/第一章/甲')}); return 1`); await sleep(1500);
  const back1 = await exists(NB + '/第一章/甲/甲的页.md'), p1 = await pages();
  check('1b. 点撤销：回到"甲"，还排在第二', back1 && p1.join('|') === '甲二|甲的页|甲三', { 回来了: back1, 右栏: p1 });
  // 2. 一次移两页到"乙"，撤销 → 两页都回来
  await run(`${P} p.moveMany([${F(NB + '/第一章/甲/甲二.md')}, ${F(NB + '/第一章/甲/甲三.md')}], ${F(NB + '/第一章/乙')}); return 1`); await sleep(2000);
  await press(await at(undoBtn), 1); await sleep(800);
  const b2 = (await exists(NB + '/第一章/甲/甲二.md')) && (await exists(NB + '/第一章/甲/甲三.md'));
  check('2. 一次移两页再撤销：两页都回到"甲"', b2, b2);
  // 3. 把标签栏上的小节"乙"放到左栏分区"第二章"上 → 成为"第二章"的小节
  await run(`${P} await p.openHolder(${F(NB + '/第一章/乙')}); return 1`); await sleep(1200);
  const r3 = await run(`${P} const d = p.dropOnSection(${F(NB + '/第二章')}, { kind: 'sub', item: ${F(NB + '/第一章/乙')} }, 'into'); if (!d) return '不接'; await d.run(); return d.mark`); await sleep(2000);
  const e3 = await exists(NB + '/第二章/乙/乙的页.md'), loose3 = await run(`return ${F(NB + '/第二章')}.children.filter((x) => x.extension === 'md').map((x) => x.name)`);
  shot('3-小节放到分区上');
  check('3. 小节"乙"放到分区"第二章"上：成了它的小节，第二章原来的散页搬进同名小节', r3 === 'into' && e3 && loose3.length === 0, { 结果: r3, 乙在第二章里: e3, 第二章散页: loose3 });
  // 4. 把小节"乙"放到笔记本"乙本"上 → 成为"乙本"的一个分区
  const r4 = await run(`${P} const d = p.dropOnNotebook(${F('笔记本/乙本')}, { kind: 'sub', item: ${F(NB + '/第二章/乙')} }, 'into'); if (!d) return '不接'; await d.run(); return d.mark`); await sleep(2000);
  const e4 = await exists('笔记本/乙本/乙/乙的页.md');
  check('4. 小节"乙"放到笔记本"乙本"上：成了"乙本"的一个分区', r4 === 'into' && e4, { 结果: r4, 乙在乙本里: e4 });
  // 5. 右栏 Ctrl/⌘ 点两页多选，单击页列表下面的空白处 → 取消多选
  await run(`${P} await p.openHolder(${F(NB + '/第一章/甲')}); return 1`); await sleep(1500);
  for (const name of ['甲二', '甲三']) {
    const r = await at(`[...document.querySelectorAll('.onl-page-item')].find((x) => x.textContent.includes(${JSON.stringify(name)}))`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y, modifiers: 4 });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', buttons: 1, clickCount: 1, modifiers: 4 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'left', buttons: 0, clickCount: 1, modifiers: 4 });
    await sleep(600);
  }
  const s5a = await run(`return document.querySelectorAll('.onl-page-item.is-selected').length`);
  const blank = await run(`const items = [...document.querySelectorAll('.onl-pages .onl-page-item')]; const last = items[items.length - 1].getBoundingClientRect(); const box = document.querySelector('.onl-pages').getBoundingClientRect(); return { x: last.left + 40, y: Math.min(last.bottom + 60, box.bottom - 20) }`);
  shot('5-多选'); await press(blank, 1);
  const s5b = await run(`return document.querySelectorAll('.onl-page-item.is-selected').length`);
  check('5. 多选两页后单击右栏空白处：取消多选', s5a >= 2 && s5b === 0, { 点之前选中: s5a, 点之后选中: s5b });
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/移动-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
