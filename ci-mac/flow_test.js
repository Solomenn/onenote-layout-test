// 在 Mac 测试机上连着做一串操作：每一步之后查四个地方是不是同一个文件夹
//   正文显示的（开着的页所在的小节或分区；盖着空白页时是空白页那个）、右栏列的、左栏选中的分区、标签栏选中的小节
// 用法：node flow_test.js 输出文件夹；库由 flow_test.sh 建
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
  const shot = (name) => execSync(`screencapture -x "${out}/连续-${name}.png"`);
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
  const A = '笔记本/A本', B = '笔记本/B本';
  // 查一致：返回 { 正文, 右栏, 左栏, 标签, 不对: [...] }
  const look2 = () => run(`${P} const leaf = p.mainLeaf(); const f = leaf && leaf.view && leaf.view.file; const cover = document.querySelector('.onl-blank-cover');
    const eh = p.emptyHolder; const shown = cover && eh ? eh : p.holderOf(f);
    const secOf = (h) => h ? (p.isSub(h) ? h.parent : h) : null;
    const right = p.currentSection(); const tabEl = [...document.querySelectorAll('.onl-tabs')].filter((x) => x.offsetParent); const rowOn = [...document.querySelectorAll('.onl-pages .onl-page-item.is-active')].map((x) => x.dataset.path);
    const bad = [];
    if (!shown) bad.push('正文没有显示任何分区里的东西');
    if (shown && right !== secOf(shown)) bad.push('右栏列的不是正文所在的分区');
    if (shown && !cover && f && p.holderFor() !== shown) bad.push('记着的文件夹不是正文那一页所在的');
    if (shown && !cover && f && !p.isBookPage(f) && !(rowOn.length === 1 && rowOn[0] === f.path)) bad.push('右栏没标着正文开着的那一页：' + rowOn.join(','));
    if (shown && p.settings.currentSection !== secOf(shown).path) bad.push('左栏选中的不是正文所在的分区');
    if (tabEl.length) bad.push('还有小节标签栏');
    return { 正文: cover ? '空白页 ' + (eh && eh.path) : f && f.path, 右栏: right && right.path, 左栏: p.settings.currentSection, 不对: bad }`);
  let stepNo = 0;
  const step = async (name, code, expectNb) => {
    stepNo++;
    const r0 = await run(`${P} ${code}; return 1`);
    await sleep(2200);
    const s = await look2();
    if (typeof r0 === 'string') s.不对.push(r0);
    if (expectNb && !(String(s.正文).includes(expectNb))) s.不对.push('正文不在' + expectNb + '里（跳到了别处）');
    shot(`${String(stepNo).padStart(2, '0')}-${name}`);
    check(`${stepNo}. ${name}`, s.不对.length === 0, s);
  };
  // 用鼠标点一下正文窗口顶上的标题栏：让这个窗口变成当前窗口（Obsidian 会再报一次"打开了"）
  const clickMain = async () => { const r = await at(`(() => { const l = app.plugins.plugins['onenote-layout'].mainLeaf(); return l.view.containerEl.querySelector('.view-header-title-container') || l.view.containerEl.querySelector('.view-header'); })()`); if (r) await press(r, 1); await sleep(1500); };
  await run(`app.workspace.leftSplit.expand(); app.workspace.rightSplit.expand(); return 1`);

  await step('点分区 A1', `await p.openSection(${F(A + '/A1')})`, A);
  await step('打开 a乙 里唯一的一页 p3', `await p.openPage(${F(A + '/A1/a乙/p3.md')})`, A);
  await step('把开着的 p3 移到 B2：a乙 空了，换到 A1 里的别的页', `await p.moveMany([${F(A + '/A1/a乙/p3.md')}], ${F(B + '/B2')})`, A);
await clickMain(); stepNo++; { const s = await look2(); check(`${stepNo}. 点一下正文窗口：还在 A1`, s.不对.length === 0 && String(s.正文).includes('/A1/'), s); }
  await step('点分区 A2', `await p.openSection(${F(A + '/A2')})`, A);
  await step('再点分区 A1：打开它里面的页', `await p.openSection(${F(A + '/A1')})`, A);
  await step('删掉空文件夹 a乙 → 还开着 A1 里的页', `await p.remove(${F(A + '/A1/a乙')}, '小节')`, A);
  await step('打开 p1，把 a甲 改名成 a甲改', `await p.openPage(${F(A + '/A1/a甲/p1.md')}); await new Promise((r) => setTimeout(r, 1500)); await app.fileManager.renameFile(${F(A + '/A1/a甲')}, '${A}/A1/a甲改')`, A);
  await step('从 Obsidian 自己的文件列表打开 B 本的 p5（不走插件）', `await app.workspace.getLeaf(false).openFile(${F(B + '/B1/b甲/p5.md')})`, B);
  await step('点分区 A2，再把开着的 p4（A2 里唯一一页）移到 B1 → A2 空了', `await p.openSection(${F(A + '/A2')}); await new Promise((r) => setTimeout(r, 1500)); await p.moveMany([${F(A + '/A2/p4.md')}], ${F(B + '/B1')})`, A);
  await step('在 A2 的空白页上点"添加页"', `document.querySelector('.onl-blank-cover .onl-add').click()`, A);
  await step('删掉刚建的这一页（A2 里唯一一页）→ A2 的空白页', `await p.remove(app.workspace.getActiveFile(), '页')`, A);
  await step('删掉空分区 A2（正盖着它的空白页）→ 打开 A 本里旁边的分区', `await p.remove(${F(A + '/A2')}, '分区')`, A);
  await step('把小节 a甲改（p1 正开着）拖到 B1 → 正文留在 A 本的 A1', `await p.openPage(${F(A + '/A1/a甲改/p1.md')}); await new Promise((r) => setTimeout(r, 1500)); await p.moveSubTo(${F(A + '/A1/a甲改')}, ${F(B + '/B1')})`, A);
  await step('点笔记本 A 本的分区 A1（现在一个小节都没有、一页都没有）', `await p.openSection(${F(A + '/A1')})`, A);
  await step('删掉笔记本 B 本（正文开着的 p1 在 B 本里）→ 打开 A 本', `await p.openPage(${F(B + '/B1/a甲改/p1.md')}); await new Promise((r) => setTimeout(r, 1500)); await p.remove(${F(B)}, '笔记本')`, A);
  await step('A 本新建分区 A3（放一页 p7）；打开 p7，把分区 A3 用右键"移动到…"的方式移进 B 本之前先重建 B 本', `await app.vault.createFolder('${B}'); await app.vault.createFolder('${B}/B9'); await app.vault.create('${B}/B9/p9.md', '# p9'); await app.vault.createFolder('${A}/A3'); const f = await app.vault.create('${A}/A3/p7.md', '# p7'); await new Promise((r) => setTimeout(r, 800)); await p.openPage(f)`, A);
  await step('把正开着的分区 A3 拖到笔记本 B 本上 → 正文留在 A 本', `const d = p.dropOnNotebook(${F(B)}, { kind: 'section', item: ${F(A + '/A3')} }, 'into'); await d.run()`, A);
  await step('把 B 本的分区 A3 合并到 B9（先打开 A3 里的 p7）→ 正文留在 B 本', `await p.openPage(${F(B + '/A3/p7.md')}); await new Promise((r) => setTimeout(r, 1500)); await p.mergeSection(${F(B + '/A3')}, ${F(B + '/B9')})`, B);
  log('网页报错：' + (errors.join(' | ') || '没有'));
  log(results.every(Boolean) ? '全部对' : '有不对的');
  fs.writeFileSync(`${out}/连续-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
