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
  const shot = (name) => execSync(`screencapture -x "${out}/Clippings-${name}.png"`);
  const results = [];
  const check = (name, ok, s) => { results.push(ok); log(`${ok ? '对' : '不对'}  ${name}：${JSON.stringify(s)}`); };

  const kids = (path) => run(`const f = app.vault.getAbstractFileByPath(${JSON.stringify(path)}); return f ? f.children.map((c) => c.name).sort() : null`);
  await run(`app.workspace.rightSplit.expand(); app.workspace.leftSplit.expand(); return 1`);
  await sleep(1000);
  // 启动 3 秒后插件会清理以前留下的散落页；再多等几秒
  await sleep(4000);
  const k1 = { Clippings: await kids('Clippings'), 'Clippings/Clippings': await kids('Clippings/Clippings'), 你: await kids('Clippings/Clippings/你') };
  check('1. 启动后：分区"Clippings"里散落的 3 篇、笔记本最外层的"旧剪藏"都搬进了小节"你"，_回收站.md 留在最外层，没有多出分区"Clippings 2"', JSON.stringify(k1.Clippings) === '["Clippings","_回收站.md"]' && JSON.stringify(k1['Clippings/Clippings']) === '["你"]' && k1.你 && k1.你.length === 4, k1);
  // 先开着"Solomen"里的"95%"那一页
  await run(`${P} await p.openPage(app.vault.getAbstractFileByPath('Solomen/95%代码有效性/95%和5%有效代码和工程性.md')); return 1`);
  await sleep(2500);
  const outline = () => run(`const r = [...document.querySelectorAll('.fo-root')].find((x) => getComputedStyle(x).display !== 'none' && !x.classList.contains('is-away') && !x.classList.contains('is-empty')); return r ? [...r.querySelectorAll('.fo-text')].map((t) => t.textContent) : []`);
  log('开着"95%"那一页时目录：' + JSON.stringify(await outline()));
  // 点左栏里的分区"Clippings"
  await click(`[...document.querySelectorAll('.onl-sec')].find((x) => x.textContent.trim().startsWith('Clippings'))`);
  await sleep(3000);
  const s = await look();
  const o = await outline();
  shot('点Clippings分区');
  check('2. 点分区"Clippings"：打开"你"里的页，标签选中"你"，右栏列出 4 篇', /^Clippings\/Clippings\/你\//.test(s.开着 || '') && JSON.stringify(s.标签) === '["你(选中)"]' && s.右栏.length === 4, s);
  check('3. 目录换成刚打开的这一页的标题，不再是"95%"那一页的', !o.includes('后续推送') && o.includes('Clippings 页里的标题'), o);
  // 4. Obsidian 开着时，网页剪藏把新文章存进 Clippings 文件夹（笔记本最外层）→ 1.5 秒后进了"你"
  await run(`await app.vault.create('Clippings/新剪藏.md', '# 新剪藏'); return 1`); await sleep(3500);
  const k4 = { Clippings: await kids('Clippings'), 你: await kids('Clippings/Clippings/你') };
  check('4. 开着时新文章存进笔记本最外层：自动进了"你"', JSON.stringify(k4.Clippings) === '["Clippings","_回收站.md"]' && (k4.你 || []).includes('新剪藏.md'), k4);
  // 5. 新文章存进分区"Clippings"里（不在小节里）→ 也进了"你"
  await run(`await app.vault.create('Clippings/Clippings/新剪藏二.md', '# 新剪藏二'); return 1`); await sleep(3500);
  const k5 = { 'Clippings/Clippings': await kids('Clippings/Clippings'), 你: await kids('Clippings/Clippings/你') };
  check('5. 新文章存进有小节的分区：自动进了"你"', JSON.stringify(k5['Clippings/Clippings']) === '["你"]' && (k5.你 || []).includes('新剪藏二.md'), k5);
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/Clippings-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
