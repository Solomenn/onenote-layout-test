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
  const shot = (name) => execSync(`screencapture -x "${out}/点击-${name}.png"`);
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
  await run(`app.vault.createFolder('笔记本/空本'); app.workspace.leftSplit.expand(); app.workspace.rightSplit.expand(); return 1`);
  await sleep(1500);
  // 先看过"第二章"，再去"乙本"；然后把"测试笔记本"收起
  await run(`${P} await p.openPage(${F(NB + '/第二章/第二章的页.md')}); return 1`); await sleep(1200);
  await run(`${P} await p.openPage(${F('笔记本/乙本/乙一/乙一的页.md')}); p.settings.collapsed['${NB}'] = true; p.save(); p.refresh(); return 1`); await sleep(1500);
  // 1. 单击"测试笔记本"的名字 → 展开，并打开上次看的"第二章"
  await press(await at(`${nbName('测试笔记本')}.querySelector('.onl-name')`), 1);
  let c1 = await cur(), col1 = await collapsed(NB);
  check('1. 单击收着的笔记本名字：展开，打开上次看的分区"第二章"', !col1 && /测试笔记本\/第二章\//.test(c1), { 收着: col1, 开着: c1 });
  // 2. 再单击名字（它是现在选中的笔记本）→ 收起，正文不换
  await press(await at(`${nbName('测试笔记本')}.querySelector('.onl-name')`), 1);
  check('2. 再单击名字（现在选中的笔记本）：收起，正文不换', (await collapsed(NB)) && /测试笔记本\/第二章\//.test(await cur()), { 收着: await collapsed(NB), 开着: await cur() });
  // 3. 单击箭头 → 展开，正文不换
  await press(await at(`${nbName('测试笔记本')}.querySelector('.onl-chev')`), 1);
  check('3. 单击箭头：展开，正文不换', !(await collapsed(NB)) && /测试笔记本\/第二章\//.test(await cur()), { 收着: await collapsed(NB), 开着: await cur() });
  // 4. 双击"乙本"名字 → 折叠或展开（不改名）；单击选中再按回车 → 改名框
  const c4a = await collapsed('笔记本/乙本');
  await press(await at(`${nbName('乙本')}.querySelector('.onl-name')`), 2);
  const c4b = await collapsed('笔记本/乙本'); const m4 = await modalVal();
  await press(await at(`${nbName('乙本')}.querySelector('.onl-name')`), 2);
  const c4c = await collapsed('笔记本/乙本'); shot('4-双击笔记本折叠');
  check('4a. 双击笔记本名字：折叠和展开来回换，不弹改名框', c4b === !c4a && c4c === c4a && m4 === null, { 原来收着: c4a, 双击一次: c4b, 双击两次: c4c, 改名框: m4 });
  await press(await at(`${nbName('乙本')}.querySelector('.onl-name')`), 1);
  await key('Enter', 'Enter', 13); await sleep(800);
  const v4 = await modalVal(); shot('4-回车改名');
  check('4b. 单击笔记本、再按回车：弹出改名框', v4 === '乙本', v4);
  await key('Escape', 'Escape', 27); await sleep(500);
  // 5. 单击空笔记本"空本" → 它下面出现"新建分区"的输入框
  await press(await at(`${nbName('空本')}.querySelector('.onl-name')`), 1);
  const ph5 = await run(`const i = document.querySelector('.onl-inline-input'); return i ? i.getAttribute("aria-label") : null`); shot('5-点空笔记本');
  check('5. 单击空笔记本：下面出现新建分区的输入框', /分区名字/.test(ph5 || ''), ph5);
  await key('Escape', 'Escape', 27); await sleep(600);
  // 6. 单击右栏里的"第二章的页"，按回车 → 改名框；双击不改名
  await run(`${P} await p.openPage(${F(NB + '/第二章/第一页.md')} || ${F(NB + '/第二章/第二章的页.md')}); return 1`); await sleep(1500);
  await press(await at(`[...document.querySelectorAll('.onl-page-item')].find((x) => x.textContent.includes('第二章的页'))`), 2);
  const m6a = await modalVal();
  await key('Enter', 'Enter', 13); await sleep(800);
  const v6 = await modalVal(); shot('6-单击页回车改名');
  check('6. 双击页不改名；单击页、再按回车：弹出改名框', m6a === null && v6 === '第二章的页', { 双击后改名框: m6a, 回车后改名框: v6 });
  await key('Escape', 'Escape', 27); await sleep(500);
  // 7. 单击"丙本"下面那一行同名分区、再按回车 → 改的是笔记本的名字
  await run(`${P} p.settings.collapsed['笔记本/丙本'] = false; p.save(); p.refresh(); return 1`); await sleep(1000);
  await press(await at(`[...document.querySelectorAll('.onl-sec')].find((x) => x.dataset.path === '笔记本/丙本')`), 1);
  await key('Enter', 'Enter', 13); await sleep(800);
  const v7 = await modalVal();
  check('7. 单击笔记本自己那个分区、再按回车：弹出改笔记本名字的框', v7 === '丙本', v7);
  await key('Escape', 'Escape', 27); await sleep(500);
  // 8. 正文里按 ⌘F → 插件自己的搜索窗口，不是 Obsidian 的页内查找
  await run(`${P} await p.openPage(${F(NB + '/第二章/第二章的页.md')}); app.workspace.getMostRecentLeaf().view.editor.focus(); return 1`); await sleep(1200);
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70, modifiers: 4 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70, modifiers: 4 });
  await sleep(1000);
  const s8 = await run(`return { 插件搜索: !!document.querySelector('.onl-search-modal'), Obsidian页内查找: !!document.querySelector('.document-search-container:not([style*="display: none"])') && getComputedStyle(document.querySelector('.document-search-container')).display !== 'none' }`);
  shot('8-cmdF');
  check('8. ⌘F：打开插件自己的搜索窗口，没有 Obsidian 的页内查找', s8.插件搜索 && !s8.Obsidian页内查找, s8);
  await key('Escape', 'Escape', 27); await sleep(500);
  // 9. 右栏：顶上没有"添加页"大按钮和排序按钮；最下面一行"+ 添加页"；右键空白处有"排序方式"
  const s9 = await run(`return { 顶上那一排: !!document.querySelector('.onl-pages-head'), 添加页那一行: document.querySelector('.onl-page-add')?.textContent.trim() }`);
  const blank9 = await run(`const b = document.querySelector('.onl-pages'); const r = b.getBoundingClientRect(); return { x: r.left + 60, y: r.bottom - 40 }`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: blank9.x, y: blank9.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: blank9.x, y: blank9.y, button: 'right', buttons: 2, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: blank9.x, y: blank9.y, button: 'right', buttons: 0, clickCount: 1 });
  await sleep(800);
  s9.右键空白处 = await run(`return [...document.querySelectorAll('.menu .menu-item')].map((x) => x.textContent.trim())`);
  shot('9-右栏');
  check('9. 右栏：顶上那一排没了，最下面只有"+"，右键空白处有"排序方式"', !s9.顶上那一排 && s9.添加页那一行 === '' && s9.右键空白处.includes('排序方式'), s9);
  await key('Escape', 'Escape', 27);
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/点击-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
