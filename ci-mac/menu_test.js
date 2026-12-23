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
      空白页: cover ? cover.querySelector('.onl-blank-text').textContent : null, 光标在正文里: el.contains(document.activeElement) && !!document.activeElement.closest('.cm-editor'),
      右栏: [...document.querySelectorAll('.onl-pages .onl-page-item')].map((x) => x.textContent.trim()) }`);
  const shot = (name) => execSync(`screencapture -x "${out}/菜单-${name}.png"`);
  const results = [];
  const check = (name, ok, s) => { results.push(ok); log(`${ok ? '对' : '不对'}  ${name}：${JSON.stringify(s)}`); };

  const NB = '笔记本/测试笔记本';
  // 右键：在 sel 那个元素上（dy：从元素顶上往下多少像素；不给就是正中间）按鼠标右键，返回弹出菜单里每一项的文字和是否灰着
  const rclick = async (expr, dy) => {
    const r = await run(`const e = ${expr}; if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + Math.min(40, b.width / 2), y: ${dy == null ? 'b.top + b.height / 2' : dy < 0 ? 'b.bottom - ' + (-dy) : 'b.top + ' + dy} }`);
    if (!r) return null;
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'right', buttons: 2, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'right', buttons: 0, clickCount: 1 });
    await sleep(500);
    return run(`return [...document.querySelectorAll('.menu .menu-item')].map((x) => x.textContent.trim() + (x.classList.contains('is-disabled') ? '[灰]' : ''))`);
  };
  // 点开着的菜单里文字以 label 开头的那一项（有二级菜单的先把鼠标移上去）
  const pickItem = async (label) => click(`[...document.querySelectorAll('.menu .menu-item')].reverse().find((x) => x.textContent.trim().startsWith(${JSON.stringify(label)}))`);
  const esc = async () => { await key('Escape', 'Escape', 27); await sleep(300); };
  const kids = (path) => run(`const f = app.vault.getAbstractFileByPath(${JSON.stringify(path)}); return f ? f.children.map((c) => c.name).sort() : null`);

  await run(`app.workspace.rightSplit.expand(); app.workspace.leftSplit.expand(); return 1`);
  await sleep(800);
  log('系统菜单：' + JSON.stringify(await run(`return app.vault.getConfig('nativeMenus')`)));
  // 1. 右键左栏里的笔记本"测试笔记本"：没有"新建页""新建分区""新建笔记本"（右栏"添加页"、左栏"+"已经能建），第一项是"置顶"
  await run(`${P} p.settings.collapsed['${NB}'] = false; await p.openPage(app.vault.getAbstractFileByPath('${NB}/第二章/第二章的页.md')); return 1`);
  await sleep(2500);
  let menu = await rclick(`[...document.querySelectorAll('.onl-nb')].find((x) => x.textContent.includes('测试笔记本'))`);
  log('右键笔记本的菜单：' + JSON.stringify(menu));
  check('1. 右键笔记本：没有新建页、新建分区、新建笔记本，第一项是置顶', menu && menu[0] === '置顶' && !menu.some((x) => x.startsWith('新建')), menu);
  await esc();
  // 2. 右键右栏里第一页：没有新建、没有"设为子页""提升一级"（子页靠拖动设），"置顶"后面紧跟"标红旗""标黄星"，"导出为 PDF…"在主菜单上（不在"更多"里）
  menu = await rclick(`document.querySelector('.onl-page-item')`);
  shot('2-右键第一页');
  check('2. 右键页：没有新建、设为子页、提升一级；置顶后面紧跟标红旗、标黄星；导出为 PDF…、创建副本在主菜单上', menu && menu[0] === '置顶' && menu[1] === '标红旗' && menu[2] === '标黄星' && !menu.some((x) => x.startsWith('新建') || x.startsWith('设为子页') || x.startsWith('提升一级')) && menu.includes('导出为 PDF…') && menu.includes('创建副本'), menu);
  await esc();
  // 3. 隐藏"第二章的页"，右键右栏空白处 → 新建页、显示隐藏的页（1）→ 点它显示回来
  await run(`${P} p.setHidden('page', app.vault.getAbstractFileByPath('${NB}/第二章/第二章的页.md'), true); return 1`);
  await sleep(800);
  menu = await rclick(`document.querySelector('.onl-pages')`, -40);
  shot('3-右键右栏空白处');
  const ok3a = menu && menu[0] === '新建页' && menu.includes('显示隐藏的页（1）');
  await pickItem('显示隐藏的页');
  await sleep(500);
  await pickItem('第二章的页');
  await sleep(800);
  const back3 = await run(`${P} return !p.isHidden('page', app.vault.getAbstractFileByPath('${NB}/第二章/第二章的页.md'))`);
  check('3. 右栏空白处右键：新建页、显示隐藏的页（1），点它显示回来', ok3a && back3, { 菜单: menu, 显示回来了: back3 });
  await esc();
  // 4. 打开"第一章"（有小节甲、乙），隐藏小节"乙"，右键标签栏空白处 → 新建小节、显示隐藏的小节（1）
  await run(`${P} await p.openPage(app.vault.getAbstractFileByPath('${NB}/第一章/甲/甲的页.md')); p.setHidden('section', app.vault.getAbstractFileByPath('${NB}/第一章/乙'), true); return 1`);
  await sleep(2000);
  const bar = await run(`const b = document.querySelector('.workspace-leaf.mod-active .onl-tabs') || document.querySelector('.onl-tabs'); const r = b.getBoundingClientRect(); return { x: r.right - 40, y: r.top + r.height / 2 }`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: bar.x, y: bar.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: bar.x, y: bar.y, button: 'right', buttons: 2, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: bar.x, y: bar.y, button: 'right', buttons: 0, clickCount: 1 });
  await sleep(500);
  menu = await run(`return [...document.querySelectorAll('.menu .menu-item')].map((x) => x.textContent.trim() + (x.classList.contains('is-disabled') ? '[灰]' : ''))`);
  shot('4-右键标签栏空白处');
  check('4. 标签栏空白处右键：新建小节、显示隐藏的小节（1）', JSON.stringify(menu) === '["新建小节","显示隐藏的小节（1）"]', menu);
  await esc();
  // 5. 隐藏笔记本"丙本"，右键左栏空白处 → 显示隐藏的笔记本（1）、显示隐藏的分区（没有）
  await run(`${P} p.setHidden('notebook', app.vault.getAbstractFileByPath('笔记本/丙本'), true); return 1`);
  await sleep(800);
  menu = await rclick(`document.querySelector('.onl-nav')`, -30);
  check('5. 左栏空白处右键：显示隐藏的笔记本（1）、显示隐藏的分区（没有）', menu && menu.includes('显示隐藏的笔记本（1）') && menu.includes('显示隐藏的分区（没有）[灰]'), menu);
  await esc();
  await run(`${P} p.setHidden('notebook', app.vault.getAbstractFileByPath('笔记本/丙本'), false); return 1`);
  // 6. 笔记本"丙本"只直接放着"丙散页"：它那一行分区 → 移动到… → 测试笔记本
  await run(`${P} const nb = app.vault.getAbstractFileByPath('笔记本/丙本'); const t = app.vault.getAbstractFileByPath('${NB}'); const folder = await p.convertToSectionNamed(nb, nb.name, true); await p.moveInto(folder, t); return 1`);
  await sleep(1500);
  const k6 = { 测试笔记本里的丙本: await kids(`${NB}/丙本`), 丙本笔记本里: await kids('笔记本/丙本') };
  check('6. 笔记本自己那个分区移动到别的笔记本：先转成普通分区再移过去', JSON.stringify(k6.测试笔记本里的丙本) === '["丙散页.md"]' && JSON.stringify(k6.丙本笔记本里) === '[]', k6);
  // 7. 正开着笔记本"乙本"里的页，删掉整个笔记本 → 换到旁边笔记本的第一个分区，不是 Obsidian 的空标签页
  await run(`${P} await p.openPage(app.vault.getAbstractFileByPath('笔记本/乙本/乙一/乙一的页.md')); return 1`);
  await sleep(1500);
  await run(`${P} await p.remove(app.vault.getAbstractFileByPath('笔记本/乙本'), '笔记本'); return 1`);
  await sleep(2000);
  let s = await look(); shot('7-删开着的笔记本');
  check('7. 删掉正开着的笔记本：换到旁边笔记本的分区', !!s.开着 && !s.开着.startsWith('笔记本/乙本'), s);
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/菜单-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
