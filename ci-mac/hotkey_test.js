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
  const F = (x) => `app.vault.getAbstractFileByPath(${JSON.stringify(x)})`;
  const cmd = async (id) => { await run(`app.commands.executeCommandById('onenote-layout:${id}'); return 1`); await sleep(1500); };
  const cur = () => run(`return app.workspace.getActiveFile() && app.workspace.getActiveFile().path`);
  const notices = () => run(`return [...document.querySelectorAll('.notice')].map((n) => n.textContent)`);
  // 甲：一页、二页、三页（手动顺序），二页是一页的子页并且一页收起了 → 右栏看得见的是 一页、三页
  await run(`${P} const j = '${NB}/第一章/甲'; await app.vault.create(j + '/一页.md', '# 一页'); await app.vault.create(j + '/二页.md', '# 二页'); await app.vault.create(j + '/三页.md', '# 三页');
    p.settings.sectionSort[j] = 'manual'; p.settings.pageOrder[j] = [j + '/一页.md', j + '/二页.md', j + '/三页.md', j + '/甲的页.md']; p.settings.pageLevel[j + '/二页.md'] = 1; p.settings.pageFold[j + '/一页.md'] = true; await p.save(); return 1`);
  await sleep(1500);
  await run(`${P} await p.openPage(${F(NB + '/第一章/甲/一页.md')}); return 1`);
  await sleep(2000);
  // 1. 下一页：跳过收起的"二页"，到"三页"；再下一页 → 甲的页；再下一页 → 提示最后一页
  await cmd('next-page'); const a1 = await cur();
  await cmd('next-page'); const a2 = await cur();
  await cmd('next-page'); const a3 = await cur(); const n1 = await notices();
  check('1. 下一页：跳过收起的子页；到最后一页提示', /三页\.md$/.test(a1) && /甲的页\.md$/.test(a2) && /甲的页\.md$/.test(a3) && n1.some((x) => x.includes('已经是最后一页')), [a1, a2, a3, n1]);
  // 2. 上一页 → 三页
  await cmd('prev-page');
  check('2. 上一页', /三页\.md$/.test(await cur()), await cur());
  // 3. 下一个小节 → 乙；再下一个 → 提示最后一个小节；上一个 → 甲
  await cmd('next-sub'); const b1 = await cur();
  await cmd('next-sub'); const n3 = await notices();
  await cmd('prev-sub'); const b2 = await cur();
  check('3. 下一个/上一个小节', /第一章\/乙\//.test(b1) && n3.some((x) => x.includes('已经是最后一个小节')) && /第一章\/甲\//.test(b2), [b1, b2, n3]);
  // 4. 没有小节的分区"第二章"（按拼音排在"第一章"前面）：上一个 → 提示已经是第一个分区；下一个 → 换到"第一章"
  await run(`${P} await p.openPage(${F(NB + '/第二章/第二章的页.md')}); return 1`);
  await sleep(1500);
  const order4 = await run(`${P} return p.shownSections(${F(NB)}).map((x) => x.name)`);
  await cmd('prev-sub'); const n4 = await notices();
  await cmd('next-sub');
  check('4. 没有小节的分区里按上一个/下一个：换的是分区', JSON.stringify(order4) === '["第二章","第一章"]' && n4.some((x) => x.includes('已经是第一个分区')) && /第一章\//.test(await cur()), { 分区顺序: order4, 提示: n4, 开着: await cur() });
  // 5. 设为子页：当前页"三页"（上面是一页）→ 变成一页的子页；第一页按设为子页 → 提示原因
  await run(`${P} await p.openPage(${F(NB + '/第一章/甲/三页.md')}); return 1`);
  await sleep(1500);
  await cmd('page-indent');
  const lv = await run(`${P} return p.settings.pageLevel['${NB}/第一章/甲/三页.md']`);
  await run(`${P} await p.openPage(${F(NB + '/第一章/甲/一页.md')}); return 1`);
  await sleep(1500);
  await cmd('page-indent'); const n5 = await notices();
  check('5. 设为子页：三页缩进一级；第一页做不到时提示原因', lv === 1 && n5.some((x) => x.includes('不能设为子页：它是第一页')), { 三页级别: lv, 提示: n5 });
  // 6. 新建页 → 建在当前小节"甲"里
  await cmd('new-page');
  check('6. 新建页：建在当前小节"甲"里', /第一章\/甲\/无标题页\.md$/.test(await cur()), await cur());
  // 7. 真的按快捷键 ⌘⌥↓（下一页）：CDP 的 modifiers：Alt=1、Ctrl=2、Meta=4
  await run(`${P} await p.openPage(${F(NB + '/第一章/甲/一页.md')}); document.activeElement && document.activeElement.blur(); return 1`);
  await sleep(1500);
  const press = async (key, code, vk, mods, text) => {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mods });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mods });
    await sleep(1500);
  };
  await press('ArrowDown', 'ArrowDown', 40, 4 | 1);
  const k1 = await cur();
  log('按 ⌘⌥↓ 以后开着：' + k1);
  // 8. 真的按 ⌘⌥N：Mac 上 ⌥N 打出来的字是 ˜（key 是 Dead 或 ˜），看 Obsidian 认不认
  const before = (await run(`return app.vault.getAbstractFileByPath('${NB}/第一章/甲').children.length`));
  for (const k of ['˜', 'Dead', 'n']) await press(k, 'KeyN', 78, 4 | 1);
  const after = (await run(`return app.vault.getAbstractFileByPath('${NB}/第一章/甲').children.length`));
  log(`按 ⌘⌥N（三种按法各一次）前后"甲"里的文件数：${before} → ${after}`);
  check('7. 真的按 ⌘⌥↓：换到下一页（"三页"刚成了收起的"一页"的子页，跳过它）', /甲的页\.md$/.test(k1), k1);
  check('8. 真的按 ⌘⌥N：建了新页', after > before, { before, after });
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/快捷键-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
