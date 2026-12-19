// 在 Mac 测试机上走一遍"新建小节、点进空小节"：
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
  const show = async (label) => { const s = await look(); log(label + '：' + JSON.stringify({ ...s, 提示: [...document.querySelectorAll('.notice')].map((n) => n.textContent) })); };
  const notices = () => run(`return [...document.querySelectorAll('.notice')].map((n) => n.textContent)`);
  // 甲：分区"第一章"里小节"甲"有 第一页、第二页、第三页；小节"乙"有一页
  await run(`${P} await p.openPage(app.vault.getAbstractFileByPath('${SEC}/甲/第二页.md')); return 1`);
  await sleep(2500);
  log('开始：' + JSON.stringify(await look()));
  // 1. 删掉正开着的"第二页"
  await run(`${P} await p.remove(app.vault.getAbstractFileByPath('${SEC}/甲/第二页.md'), '页'); return 1`);
  await sleep(2000);
  log('1. 删掉正开着的页以后：' + JSON.stringify({ ...(await look()), 提示: await notices() })); shot('看-1-删开着的页');
  // 2. 打开第一页，删掉整个小节"甲"
  await run(`${P} await p.openPage(app.vault.getAbstractFileByPath('${SEC}/甲/第一页.md')); return 1`);
  await sleep(2000);
  await run(`${P} await p.remove(app.vault.getAbstractFileByPath('${SEC}/甲'), '小节'); return 1`);
  await sleep(2000);
  log('2. 删掉正开着的小节以后：' + JSON.stringify({ ...(await look()), 提示: await notices() })); shot('看-2-删开着的小节');
  // 3. 建小节"丙"，改名成"乙"（旁边已经有"乙"）
  await run(`await app.vault.createFolder('${SEC}/丙'); return 1`);
  await sleep(1000);
  const r = await run(`try { await app.fileManager.renameFile(app.vault.getAbstractFileByPath('${SEC}/丙'), '${SEC}/乙'); return '改名成功'; } catch (e) { return '改名出错：' + (e && e.message); }`);
  await sleep(1000);
  log('3. 小节"丙"改名成已有的"乙"：' + r + '；提示 ' + JSON.stringify(await notices()) + '；分区里 ' + JSON.stringify(await run(`return app.vault.getAbstractFileByPath('${SEC}').children.map((c) => c.name)`)));
  // 4. 回收站设置
  log('4. Obsidian 的删除设置 trashOption：' + JSON.stringify(await run(`return app.vault.getConfig('trashOption')`)));
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/观察-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
