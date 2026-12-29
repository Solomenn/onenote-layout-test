// 在 Mac 测试机上实测全局搜索：点一次搜索结果，是不是就停在搜到的那一行；输入法打字时按回车会不会跳走
// 用法：node search_test.js 输出文件夹 名字（例：旧插件 / 新插件）
// Obsidian 以 --remote-debugging-port=9222 启动，本脚本通过 Chrome 调试协议操作它
// 测试库里（search_test.sh 建的）：
//   笔记本/测试笔记本/第一章/长笔记.md：600 行，第 450 行（从 0 数）是"这里是要找的目标词甲"
//   笔记本/测试笔记本/第一章/另一页.md：短笔记
// 做法：
//   1. 打开长笔记，滚到第 50 行附近，等 5 秒，让插件记下"上次看到第 50 行"（没记下就直接写进 settings.readPos）
//   2. 打开另一页（这样下一步打开长笔记时会触发"翻回上次看到的地方"）
//   3. 点放大镜打开搜索窗口，输入"目标词甲"，等结果出来，用真的鼠标事件按下正文那一组里的那条结果
//   4. 等 2.5 秒，看光标在第几行、那一行在不在窗口里；在 → 这次"一次就跳到了"
//   2～4 做 5 次
//   5. 搜索窗口里，输入法还在打字（isComposing）时按回车 → 不应该跳走，窗口应该还开着
const { execSync } = require('child_process');
const fs = require('fs');
const WebSocket = require('ws');
const [out, tag] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (name) => execSync(`screencapture -x "${out}/${tag}-${name}.png"`);
const lines = [];
const log = (s) => { lines.push(s); console.log(s); };

(async () => {
  const pages = await (await fetch('http://127.0.0.1:9222/json')).json();
  const page = pages.find((p) => p.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let n = 0;
  const wait = {};
  ws.on('message', (m) => { const d = JSON.parse(m); if (d.id && wait[d.id]) { wait[d.id](d); delete wait[d.id]; } });
  const send = (method, params = {}) => new Promise((r) => { const id = ++n; wait[id] = r; ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) return '出错：' + r.result.exceptionDetails.exception?.description;
    return r.result?.result?.value;
  };
  const mouse = (type, x, y, button = 'none', buttons = 0, clickCount = 0) => send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount });
  await send('Runtime.enable');

  // 启用插件，关掉信任对话框和设置窗口
  await run(`localStorage.setItem('enable-plugin-' + app.appId, 'true'); await app.plugins.setEnable(true); return 1`);
  await sleep(3000);
  await run(`const b = [...document.querySelectorAll('.modal button')].find((x) => /Trust author|信任/.test(x.textContent)); if (b) b.click(); return 1`);
  await sleep(2000);
  await run(`await app.plugins.enablePluginAndSave('onenote-layout'); app.setting?.close(); return 1`);
  await sleep(4000);
  await run(`const w = window.electron.remote.getCurrentWindow(); w.setBounds({ x: 0, y: 40, width: 1100, height: 750 }); return 1`);
  await sleep(1000);
  log('Obsidian ' + (await run(`return electron.ipcRenderer.sendSync('version')`)) + '，插件 ' + (await run(`return app.plugins.manifests['onenote-layout'].version`)));

  const P = `const p = app.plugins.plugins['onenote-layout'];`;
  const LONG = '笔记本/测试笔记本/第一章/长笔记.md';
  const OTHER = '笔记本/测试笔记本/第一章/另一页.md';
  // 现在开着的长笔记：光标在第几行、第 450 行有没有在窗口里看得见
  const where = () => run(`let v = null; app.workspace.iterateAllLeaves((l) => { if (!v && l.view.file && l.view.file.path === '${LONG}' && l.view.editor) v = l.view; });
    if (!v) return { open: false };
    const cm = v.editor.cm; const line = cm.state.doc.line(451); const c = cm.coordsAtPos(line.from); const box = cm.scrollDOM.getBoundingClientRect();
    return { open: true, cursor: v.editor.getCursor().line, sel: v.editor.getSelection(), top: Math.round(v.getEphemeralState().scroll || 0), visible: !!c && c.top >= box.top && c.bottom <= box.bottom };`);

  // 1. 长笔记滚到第 50 行附近，等插件记下位置
  await run(`${P} await p.openPage(app.vault.getAbstractFileByPath('${LONG}')); return 1`);
  await sleep(2000);
  await run(`let v = null; app.workspace.iterateAllLeaves((l) => { if (!v && l.view.file && l.view.file.path === '${LONG}') v = l.view; }); v.setEphemeralState({ scroll: 50 }); return 1`);
  await sleep(5000);
  // 插件没自己记下时，直接写进这条记录：和你以前看过这篇、看到第 50 行一样
  await run(`${P} p.settings.readPos = p.settings.readPos || {}; if (!p.settings.readPos['${LONG}']) p.settings.readPos['${LONG}'] = { scroll: 50, t: Date.now() }; return 1`);
  log('插件记下的长笔记位置：' + JSON.stringify(await run(`return (app.plugins.plugins['onenote-layout'].settings.readPos || {})['${LONG}']`)));

  let good = 0;
  for (let k = 1; k <= 5; k++) {
    // 2. 先打开另一页
    await run(`${P} await p.openPage(app.vault.getAbstractFileByPath('${OTHER}')); return 1`);
    await sleep(1500);
    // 3. 点放大镜，输入，按下结果
    await run(`const b = document.querySelector('.workspace-leaf.mod-active .onl-tool-search') || document.querySelector('.onl-tool-search'); b.click(); return !!b`);
    await sleep(600);
    await run(`const i = document.querySelector('.onl-search-input'); i.focus(); i.value = ''; i.dispatchEvent(new Event('input')); return 1`);
    await send('Input.insertText', { text: '目标词甲' });
    await sleep(800);
    // 打字时不搜：这时不该有结果
    const before = await run(`return document.querySelectorAll('.onl-search-item.onl-search-hit').length`);
    log(`第 ${k} 次：打完字、没按回车时结果有 ${before} 条`);
    await run(`const i = document.querySelector('.onl-search-input'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true })); return 1`);
    await sleep(1500);
    const row = await run(`const r = [...document.querySelectorAll('.onl-search-item.onl-search-hit')].find((x) => x.textContent.includes('目标词甲'));
      if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }`);
    if (!row) { log(`第 ${k} 次：搜索结果里没有那一行`); shot(`第${k}次-没有结果`); continue; }
    await mouse('mouseMoved', row.x, row.y);
    await mouse('mousePressed', row.x, row.y, 'left', 1, 1);
    await mouse('mouseReleased', row.x, row.y, 'left', 0, 1);
    // 4. 每 0.5 秒看一次，看 2.5 秒：中途可能先跳到了，又被翻回第 50 行
    const trace = [];
    for (let t = 0; t < 5; t++) { await sleep(500); const w = await where(); trace.push(`${(t + 1) * 0.5}秒:光标${w.cursor}行/屏顶${w.top}行/${w.visible ? '看得见' : '看不见'}`); }
    const w = await where();
    const hit = w.open && w.cursor === 450 && w.visible;
    if (hit) good++;
    log(`第 ${k} 次：${hit ? '一次就跳到了第 450 行' : '没停在第 450 行'}  ${trace.join('，')}`);
    shot(`第${k}次-点结果后2.5秒`);
  }
  log(`${tag}：5 次里 ${good} 次一次就跳到了`);

  // 5. 输入法打字时按回车
  await run(`${P} await p.openPage(app.vault.getAbstractFileByPath('${OTHER}')); return 1`);
  await sleep(1500);
  await run(`document.querySelector('.onl-tool-search').click(); return 1`);
  await sleep(600);
  await run(`const i = document.querySelector('.onl-search-input'); i.focus(); i.value = '目标词甲'; i.dispatchEvent(new Event('input')); return 1`);
  await sleep(1200);
  // Mac 上用拼音输入法打英文、按回车上屏时，网页收到的回车是 isComposing = true、keyCode = 229
  await run(`const i = document.querySelector('.onl-search-input'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true, bubbles: true, cancelable: true })); return 1`);
  await sleep(1500);
  const still = await run(`return !!document.querySelector('.onl-search-modal')`);
  const active = await run(`return app.workspace.getActiveFile()?.path`);
  log(`输入法打字时按回车：搜索窗口${still ? '还开着、没跳走' : '关了、跳到了 ' + active}`);
  shot('输入法回车后');
  // 不在打字时按回车：应该跳到选中的那一条
  await run(`const i = document.querySelector('.onl-search-input'); if (i) i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true })); return 1`);
  await sleep(2500);
  log(`普通回车：现在开着 ${await run(`return app.workspace.getActiveFile()?.path`)}，搜索窗口${(await run(`return !!document.querySelector('.onl-search-modal')`)) ? '还开着' : '关了'}`);

  fs.writeFileSync(`${out}/${tag}-结果.txt`, lines.join('\n') + '\n');
  ws.close();
  process.exit(0);
})();
