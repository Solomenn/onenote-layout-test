// 在 Mac 测试机上用真的鼠标右键看各处菜单（menu_test.sh 建的库）；原来是走一遍"新建小节、点进空小节"：
//   分区"第一章"里散落着"第一页""第二页"两页（没有小节），右栏顺序手动排成 第二页、第一页
//   1. 新建小节"你" → 两页都搬进"你"，顺序不变，标签栏只有"你"，没有"总述"
//   2. 点"+"新建小节"项目" → 空的：选中"项目"，正文是空白页"「项目」里还没有页"
//   3. 点"你" → 空白页拿掉；4. 再点"项目" → 又是空白页；5. 点空白页上的"添加页" → 在"项目"里建一页并打开
// 用法：node observe_test.js 输出文件夹；Obsidian 以 --remote-debugging-port=9222 启动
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
      空白页: cover ? '「' + cover.dataset.path.split('/').pop() + '」里还没有页' : null, 光标在正文里: el.contains(document.activeElement) && !!document.activeElement.closest('.cm-editor'),
      右栏: [...document.querySelectorAll('.onl-pages .onl-page-item')].map((x) => x.textContent.trim()) }`);
  const shot = (name) => execSync(`screencapture -x "${out}/起名-${name}.png"`);
  const results = [];
  const check = (name, ok, s) => { results.push(ok); log(`${ok ? '对' : '不对'}  ${name}：${JSON.stringify(s)}`); };

  const NB = '笔记本/测试笔记本';
  const kids = (path) => run(`const f = app.vault.getAbstractFileByPath(${JSON.stringify(path)}); return f ? f.children.map((c) => c.name).sort() : null`);
  const F = (x) => `app.vault.getAbstractFileByPath(${JSON.stringify(x)})`;
  const notices = () => run(`return [...document.querySelectorAll('.notice')].map((n) => n.textContent)`);
  const inputState = () => run(`const i = document.querySelector('.onl-inline-input'); if (!i) return null; const row = i.parentElement; return { 值: i.value, 提示文字: i.getAttribute("aria-label"), 撞名变红: i.classList.contains('is-taken'), 所在: row.parentElement.className, 前一个: row.previousElementSibling && row.previousElementSibling.textContent.trim().slice(0, 20), 后一个: row.nextElementSibling && row.nextElementSibling.textContent.trim().slice(0, 20) }`);
  const type = async (text) => { await run(`const i = document.querySelector('.onl-inline-input'); i.focus(); i.select(); return 1`); await send('Input.insertText', { text }); await key('Enter', 'Enter', 13); await sleep(1200); };
  await run(`app.workspace.leftSplit.expand(); app.workspace.rightSplit.expand(); return 1`);
  await sleep(800);
  // 1. 点左栏右上角的"+"（新建笔记本）
  // 库名后面的"+"先弹小菜单，再点"新建笔记本"
  await click(`document.querySelector('.onl-nav-head .onl-nav-add')`);
  await sleep(600);
  await click(`[...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === '新建笔记本')`);
  await sleep(1000);
  let st = await inputState(); shot('1-新建笔记本输入框');
  check('1a. 新建笔记本：左栏最后原地出现输入框，不预先填名字', st && st.值 === '' && /笔记本名字/.test(st.提示文字), st);
  await type('测试笔记本');
  st = await inputState(); let nt = await notices();
  check('1b. 打已有的名字"测试笔记本"回车：提示撞名，输入框变红留着', st && st.撞名变红 && nt.some((x) => x.includes('已经有叫"测试笔记本"的笔记本了')), { ...st, 提示: nt });
  await type('新本');
  await sleep(800);
  st = await inputState();
  check('1c. 改成"新本"回车：笔记本建好，接着在它下面问第一个分区的名字', !!(await kids('笔记本/新本')) && st && /分区名字/.test(st.提示文字), st);
  await key('Escape', 'Escape', 27); await sleep(800);
  // 2. "第二章的页"→ 移动到新分区…
  run(`${P} p.moveToNewSection([${F(NB + '/第二章/第二章的页.md')}]); return 1`);
  await sleep(1200);
  st = await inputState();
  const ok2a = st && st.值 === '' && /分区名字/.test(st.提示文字);
  await type('新区');
  await sleep(1500);
  check('2. 移动到新分区：左栏原地打名字，页移进新分区', ok2a && JSON.stringify(await kids(NB + '/新区')) === '["第二章的页.md"]', { 输入框: st, 新区: await kids(NB + '/新区') });
  // 3. 新建书架
  run(`${P} p.addShelf('notes'); return 1`);
  await sleep(1200);
  st = await inputState(); shot('3-新建书架输入框');
  const ok3a = st && st.值 === '' && /书架名字/.test(st.提示文字);
  await type('书架一');
  await sleep(800);
  const shelves1 = await run(`return app.plugins.plugins['onenote-layout'].settings.shelves.map((x) => x.name)`);
  run(`${P} p.addShelf('notes'); return 1`);
  await sleep(1200);
  await type('书架一');
  st = await inputState(); nt = await notices();
  check('3. 新建书架：原地打名字建好；同一个库里再建同名的 → 提示、变红', ok3a && JSON.stringify(shelves1) === '["书架一"]' && st && st.撞名变红 && nt.some((x) => x.includes('已经有叫"书架一"的书架了')), { 书架: shelves1, 第二次: st, 提示: nt });
  await key('Escape', 'Escape', 27); await sleep(500);
  // 4. 新建笔记本放到书架"书架一"上
  run(`${P} p.addNotebookOnShelf(p.settings.shelves[0]); return 1`);
  await sleep(1200);
  st = await inputState();
  const ok4a = st && st.前一个 && st.前一个.includes('书架一');
  await type('架上本');
  await sleep(800);
  await key('Escape', 'Escape', 27); await sleep(500);
  const on4 = await run(`${P} return p.settings.shelfOf['笔记本/架上本'] === p.settings.shelves[0].id`);
  check('4. 在书架上新建笔记本：输入框在书架那一行下面，建好放在书架上', ok4a && on4 && !!(await kids('笔记本/架上本')), { 输入框: st, 在书架上: on4 });
  // 5. 新建库：点库名后面的"+"，弹出的小菜单里点"新建库" → 选项那一排最后原地打
  await click(`document.querySelector('.onl-nav-add')`);
  await sleep(700);
  log('点"+"弹出的菜单：' + JSON.stringify(await run(`return [...document.querySelectorAll('.menu .menu-item')].map((x) => x.textContent.trim())`)));
  execSync(`screencapture -x "${out}/起名-加号菜单.png"`);
  await click(`[...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === '新建库')`);
  await sleep(1000);
  st = await inputState(); shot('5-新建库输入框');
  const ok5a = st && st.值 === '' && /onl-nav-tabs/.test(st.所在);
  await type('笔记本');
  nt = await notices();
  const ok5b = (await inputState()).撞名变红 && nt.some((x) => x.includes('已经有叫"笔记本"的库了'));
  await type('面经');
  await sleep(800);
  const libs = await run(`${P} return { 库: p.settings.libs.map((x) => x.name), 左栏在: p.settings.navMode === (p.settings.libs.find((x) => x.name === '面经') || {}).id }`);
  check('5. 新建库：选项那一排原地打名字；和"笔记本"撞名提示；"面经"建好、左栏换过去', ok5a && ok5b && libs.库.includes('面经') && libs.左栏在, { 输入框: st, ...libs });
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/起名-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
