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
  const shot = (name) => execSync(`screencapture -x "${out}/拖动-${name}.png"`);
  const results = [];
  const check = (name, ok, s) => { results.push(ok); log(`${ok ? '对' : '不对'}  ${name}：${JSON.stringify(s)}`); };

  const NB = '笔记本/测试笔记本';
  const kids = (path) => run(`const f = app.vault.getAbstractFileByPath(${JSON.stringify(path)}); return f ? f.children.map((c) => c.name).sort() : null`);
  const F = (x) => `app.vault.getAbstractFileByPath(${JSON.stringify(x)})`;
  // 选中"第一章"的小节"乙"
  await run(`${P} await p.openPage(${F(NB + '/第一章/乙/乙的页.md')}); return 1`);
  await sleep(2000);
  // 1. 把"第二章的页"拖到左栏分区"第一章"上 → 进选中的小节"乙"
  await run(`${P} const d = p.dropOnSection(${F(NB + '/第一章')}, { kind: 'page', item: ${F(NB + '/第二章/第二章的页.md')} }, 'after'); await d.run(); return 1`);
  await sleep(1500);
  let k = { 第一章: await kids(NB + '/第一章'), 乙: await kids(NB + '/第一章/乙') };
  check('1. 页拖到有小节的分区上：进它选中的小节"乙"，分区里不散落', JSON.stringify(k.第一章) === '["乙","甲"]' && k.乙.includes('第二章的页.md'), k);
  // 2. 正看着"第一章"，把"乙一的页"拖到左栏笔记本"测试笔记本"上 → 进"第一章"选中的小节"乙"，笔记本里不直接放页
  await run(`${P} const d = p.dropOnNotebook(${F(NB)}, { kind: 'page', item: ${F('笔记本/乙本/乙一/乙一的页.md')} }, 'after'); await d.run(); return 1`);
  await sleep(1500);
  k = { 测试笔记本里的页: (await kids(NB)).filter((x) => x.endsWith('.md')), 乙: await kids(NB + '/第一章/乙') };
  check('2. 页拖到有分区的笔记本上：进正看着的分区的选中小节，笔记本最外层不放页', k.测试笔记本里的页.length === 0 && k.乙.includes('乙一的页.md'), k);
  // 3. 把分区"第二章"拖到只直接放着页的笔记本"丙本"上 → "丙本"直接放着的页马上搬进同名真分区
  await run(`${P} const d = p.dropOnNotebook(${F('笔记本/丙本')}, { kind: 'section', item: ${F(NB + '/第二章')} }, 'after'); await d.run(); return 1`);
  await sleep(2000);
  k = { 丙本: await kids('笔记本/丙本'), '丙本/丙本': await kids('笔记本/丙本/丙本') };
  check('3. 分区拖进直接放着页的笔记本：页马上搬进同名真分区，不等重启', JSON.stringify(k.丙本) === '["丙本","第二章"]' && JSON.stringify(k['丙本/丙本']) === '["丙散页.md"]', k);
  // 4. 右键"第一章"新建页（菜单里传的是分区）→ 建在选中的小节"乙"里
  await run(`${P} await p.addPage(${F(NB + '/第一章')}); return 1`);
  await sleep(2000);
  const s4 = await look();
  check('4. 右键有小节的分区新建页：建在选中的小节"乙"里', /第一章\/乙\/无标题页\.md$/.test(s4.开着), s4);
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/拖动-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
