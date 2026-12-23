// 在 Mac 测试机上用真键盘试代码块的两样东西：插 python 代码块（Obsidian 自带的"插入代码块"命令）、代码块里补全前面写过的名字
// 用法：node codevar_test.js 输出文件夹；库由 codevar_test.sh 建（笔记本/测试笔记本/代码/代码.md 是一篇空笔记）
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
  const run = async (expr) => { const r = await Promise.race([sleep(40000).then(() => ({ result: { exceptionDetails: { exception: { description: '等了 40 秒没回来' } } } })), send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true })]); return r.result?.exceptionDetails ? '出错：' + r.result.exceptionDetails.exception?.description : r.result?.result?.value; };
  // 按一个键（回车、Tab）；打字一个字一个字地打，和人打字一样每打一个字编辑器都变一次
  const key = async (k, code, vk) => { await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }); await sleep(300); };
  const enter = () => key('Enter', 'Enter', 13);
  const tab = () => key('Tab', 'Tab', 9);
  const type = async (s) => { for (const c of s) { await send('Input.insertText', { text: c }); await sleep(60); } await sleep(400); };
  await send('Runtime.enable');
  await run(`localStorage.setItem('enable-plugin-' + app.appId, 'true'); await app.plugins.setEnable(true); return 1`);
  await sleep(3000);
  await run(`const b = [...document.querySelectorAll('.modal button')].find((x) => /Trust author|信任/.test(x.textContent)); if (b) b.click(); return 1`);
  await sleep(2000);
  await run(`await app.plugins.enablePluginAndSave('onenote-layout'); app.setting?.close(); return 1`);
  await sleep(4000);
  await run(`const w = window.electron.remote.getCurrentWindow(); w.setBounds({ x: 0, y: 30, width: 1100, height: 760 }); return 1`);
  log('Obsidian ' + (await run(`return electron.ipcRenderer.sendSync('version')`)) + '，插件 ' + (await run(`return app.plugins.manifests['onenote-layout'].version`)));
  const results = [];
  const check = (name, ok, s) => { results.push(ok); log(`${ok ? '对' : '不对'}  ${name}：${JSON.stringify(s)}`); };
  const shot = (name) => execSync(`screencapture -x "${out}/代码块-${name}.png"`);
  // 现在的样子：笔记的全文、光标在第几行第几个字、补全列表开没开、列表里有哪些
  const look = () => run(`const ed = app.workspace.activeEditor.editor; const c = ed.getCursor();
    const box = [...document.querySelectorAll('.suggestion-container')].find((x) => x.querySelector('.onl-codevar-item'));
    return { 全文: ed.getValue(), 光标: [c.line, c.ch], 列表: box ? [...box.querySelectorAll('.suggestion-item')].map((x) => x.textContent) : null }`);
  // 把笔记换成 text，光标放到最后，焦点放进正文
  const setDoc = (text) => run(`const ed = app.workspace.activeEditor.editor; ed.setValue(${JSON.stringify(text)}); ed.setCursor({ line: ed.lastLine(), ch: ed.getLine(ed.lastLine()).length }); ed.focus(); return 1`);

  await run(`await app.workspace.getLeaf().openFile(app.vault.getAbstractFileByPath('笔记本/测试笔记本/代码/代码.md')); return 1`);
  await sleep(2500);
  await run(`const v = app.workspace.getActiveViewOfType(require('obsidian').MarkdownView); const st = v.getState(); st.mode = 'source'; st.source = false; await v.setState(st, {}); return 1`);
  await sleep(1000);

  // 1. 空行上执行"插入代码块" → ```python、空行、```，光标在中间那行
  await setDoc('');
  await run(`app.commands.executeCommandById('editor:insert-codeblock'); return 1`);
  await sleep(500);
  let s = await look();
  check('空行上插入代码块 → python 代码块，光标在中间', s.全文 === '```python\n\n```' && s.光标[0] === 1, s);

  // 2. 选中两行再插 → 两行包进去，还选着它们
  await run(`const ed = app.workspace.activeEditor.editor; ed.setValue('a = 1\\nb = 2'); ed.setSelection({ line: 0, ch: 0 }, { line: 1, ch: 5 }); app.commands.executeCommandById('editor:insert-codeblock'); return 1`);
  await sleep(500);
  s = await run(`const ed = app.workspace.activeEditor.editor; return { 全文: ed.getValue(), 选着: ed.getSelection() }`);
  check('选中两行插入代码块 → 两行包进去，还选着', s.全文 === '```python\na = 1\nb = 2\n```' && s.选着 === 'a = 1\nb = 2', s);

  // 3. 代码块里写了 relative_advantage，再打 re → 弹列表；按 Tab → 补全
  await setDoc('正文\n\n```python\n');
  await type('relative_advantage = 1'); await enter(); await type('y = re');
  s = await look();
  check('打 re → 列表里有 relative_advantage', Array.isArray(s.列表) && s.列表.includes('relative_advantage'), s.列表);
  shot('1-弹列表');
  await tab();
  s = await look();
  check('按 Tab → 补成 relative_advantage，列表关上', s.全文.split('\n')[4] === 'y = relative_advantage' && s.列表 === null, s);

  // 3b. 只打 1 个字母 r → 也弹列表；前面写过 x 和 xs，打 x → 不弹，回车是换行
  await setDoc('```python\n');
  await type('relative_advantage = 1'); await enter(); await type('y = r');
  s = await look();
  check('打 1 个字母 r → 列表里有 relative_advantage', Array.isArray(s.列表) && s.列表.includes('relative_advantage'), s.列表);
  await key('Escape', 'Escape', 27);
  await setDoc('```python\n');
  await type('x = 1'); await enter(); await type('xs = [x]'); await enter(); await type('print(x');
  s = await look();
  check('前面写过 x 和 xs，打 x → 不弹列表', s.列表 === null, s.列表);

  // 4. 前面有 df 和 df_train，打完 df → 不弹列表；按回车是换行
  await setDoc('```python\n');
  await type('df = 1'); await enter(); await type('df_train = 2'); await enter(); await type('z = df');
  s = await look();
  check('打完写过的 df → 不弹列表', s.列表 === null, s.列表);
  await enter();
  s = await look();
  check('再按回车 → 换行，df 没被换成 df_train', s.全文.split('\n')[3] === 'z = df' && s.光标[0] === 4, s);

  // 5. 前面有 loss 和 loss_fn，打 lo → 列表 loss_fn 在上（离得近）；按回车 → loss_fn，之后列表不再弹出来
  await setDoc('```python\n');
  await type('loss = 1'); await enter(); await type('loss_fn = f'); await enter(); await type('lo');
  s = await look();
  check('打 lo → 列表是 loss_fn、loss', JSON.stringify(s.列表) === JSON.stringify(['loss_fn', 'loss']), s.列表);
  await enter();
  await sleep(500);
  s = await look();
  check('按回车 → 补成 loss_fn，列表不再弹出来', s.全文.split('\n')[3] === 'loss_fn' && s.列表 === null, s);

  // 6. 写在 callout 里的代码块也补全
  await setDoc('> [!note]\n> ```python\n> abc_def = 1\n> ');
  await type('ab');
  s = await look();
  check('callout 里的代码块：打 ab → 列表里有 abc_def', Array.isArray(s.列表) && s.列表.includes('abc_def'), s.列表);
  shot('2-callout');
  await key('Escape', 'Escape', 27);

  // 7. 代码块外面不补全
  await setDoc('```python\nrelative_advantage = 1\n```\n');
  await type('re');
  s = await look();
  check('代码块外面打 re → 不弹列表', s.列表 === null, s.列表);

  // 8. 代码块里写了一行 ```js（后面有语言名）→ 代码块没结束，照样补全
  await setDoc('```python\nmy_value = 1\n```js\n');
  await type('my');
  s = await look();
  check('代码块里有一行 ```js → 照样补全 my_value', Array.isArray(s.列表) && s.列表.includes('my_value'), s.列表);
  await key('Escape', 'Escape', 27);

  // 9. 停用插件 → "插入代码块"换回 Obsidian 原来的（不写 python）；再启用 → 又是 python
  await run(`await app.plugins.disablePlugin('onenote-layout'); return 1`);
  await sleep(1500);
  await setDoc('');
  await run(`app.commands.executeCommandById('editor:insert-codeblock'); return 1`);
  await sleep(500);
  s = await look();
  check('停用插件后插入代码块 → 不写 python', !s.全文.includes('python') && s.全文.includes('```'), s.全文);
  await run(`await app.plugins.enablePlugin('onenote-layout'); return 1`);
  await sleep(3000);
  // 插件重新启用时会换掉笔记窗口，重新打开这篇笔记
  await run(`await app.workspace.getLeaf().openFile(app.vault.getAbstractFileByPath('笔记本/测试笔记本/代码/代码.md')); return 1`);
  await sleep(2000);
  await setDoc('');
  await run(`app.commands.executeCommandById('editor:insert-codeblock'); return 1`);
  await sleep(500);
  s = await look();
  check('再启用插件后插入代码块 → python', s.全文 === '```python\n\n```', s.全文);

  check('没有报错', errors.length === 0, errors);
  const ok = results.filter(Boolean).length;
  log(`\n${ok}/${results.length} 项对`);
  fs.writeFileSync(`${out}/代码块-结果.txt`, lines.join('\n'));
  ws.close();
  process.exit(ok === results.length ? 0 : 1);
})();
