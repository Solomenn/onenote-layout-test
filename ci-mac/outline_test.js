// 在 Mac 测试机上看悬浮目录里标题的 **加粗**、==高亮== 有没有画出来
// 用法：node outline_test.js 输出文件夹；Obsidian 以 --remote-debugging-port=9222 启动
// 测试库里的"标题页"（outline_test.sh 建的）有这几个标题：
//   # 策略 **梯度**        ## 讲 ==重要性采样== 的一节        ## **==又粗又高亮==** 和普通字        ## 没有格式的标题
// 检查：目录里每个标题的 HTML；高亮的底色和正文里 ==高亮== 的底色一样；截图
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
  await send('Runtime.enable');
  await run(`localStorage.setItem('enable-plugin-' + app.appId, 'true'); await app.plugins.setEnable(true); return 1`);
  await sleep(3000);
  await run(`const b = [...document.querySelectorAll('.modal button')].find((x) => /Trust author|信任/.test(x.textContent)); if (b) b.click(); return 1`);
  await sleep(2000);
  await run(`await app.plugins.enablePluginAndSave('onenote-layout'); app.setting?.close(); return 1`);
  await sleep(4000);
  await run(`const w = window.electron.remote.getCurrentWindow(); w.setBounds({ x: 0, y: 40, width: 1100, height: 750 }); return 1`);
  log('Obsidian ' + (await run(`return electron.ipcRenderer.sendSync('version')`)) + '，插件 ' + (await run(`return app.plugins.manifests['onenote-layout'].version`)));
  // 目录钉住、一直展开
  await run(`const p = app.plugins.plugins['onenote-layout']; p.settings.outlinePinned = true; await p.save(); await p.openPage(app.vault.getAbstractFileByPath('笔记本/测试笔记本/第一章/标题页.md')); return 1`);
  await sleep(3000);
  log('Obsidian 记的标题原文：' + JSON.stringify(await run(`return (app.metadataCache.getFileCache(app.vault.getAbstractFileByPath('笔记本/测试笔记本/第一章/标题页.md')).headings || []).map((h) => h.heading)`)));
  const html = await run(`return [...document.querySelectorAll('.fo-text')].map((x) => x.innerHTML)`);
  log('目录里每个标题的 HTML：' + JSON.stringify(html, null, 1));
  const colors = await run(`const m = document.querySelector('.fo-text mark'); const b = document.querySelector('.fo-text strong');
    const body = document.querySelector('.workspace-leaf.mod-active .cm-content .cm-highlight') || document.querySelector('.workspace-leaf.mod-active .markdown-rendered mark');
    return { 目录高亮底色: m && getComputedStyle(m).backgroundColor, 正文高亮底色: body && getComputedStyle(body).backgroundColor, 目录加粗字重: b && getComputedStyle(b).fontWeight, 目录普通字重: getComputedStyle(document.querySelectorAll('.fo-text')[3]).fontWeight }`);
  log('颜色和字重：' + JSON.stringify(colors));
  // 目录里的高亮底色被哪条样式定的：列出所有能套到它身上、写了 background 的样式
  log('正文高亮用的样式：' + JSON.stringify(await run(`const m = document.querySelector('.cm-highlight') || document.querySelector('.markdown-rendered mark'); if (!m) return null; const out = [];
    for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch (e) { continue; } for (const r of rules) { if (r.selectorText && r.style && (r.style.background || r.style.backgroundColor) && m.matches(r.selectorText)) out.push(r.selectorText + ' { ' + (r.style.background || r.style.backgroundColor) + ' }'); } }
    const cs = getComputedStyle(m); return { 类名: m.className, 底色: cs.backgroundColor, 规则: out, 'text-highlight-bg': cs.getPropertyValue('--text-highlight-bg'), 'text-highlight-bg-rgb': cs.getPropertyValue('--text-highlight-bg-rgb'), 'text-highlight-bg-active': cs.getPropertyValue('--text-highlight-bg-active') }`)));
  log('目录那一块在哪：' + JSON.stringify(await run(`const t = document.querySelector('.fo-text'); const chain = []; for (let e = t; e; e = e.parentElement) chain.push(e.tagName + '.' + [...e.classList].join('.')); return chain.slice(-6)`)));
  log('套到目录高亮上的 background 样式：' + JSON.stringify(await run(`const m = document.querySelector('.fo-text mark'); if (!m) return null; const out = [];
    for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch (e) { continue; } for (const r of rules) { if (r.selectorText && r.style && (r.style.background || r.style.backgroundColor) && m.matches(r.selectorText)) out.push(r.selectorText + ' { ' + (r.style.background || r.style.backgroundColor) + ' }'); } }
    return { 规则: out, 变量: getComputedStyle(m).getPropertyValue('--text-highlight-bg') }`)));
  const want = ['策略 <strong>梯度</strong>', '讲 <mark>重要性采样</mark> 的一节', '<strong><mark>又粗又高亮</mark></strong> 和普通字', '没有格式的标题'];
  const ok = JSON.stringify(html) === JSON.stringify(want) && colors.目录高亮底色 && colors.目录高亮底色 === colors.正文高亮底色 && Number(colors.目录加粗字重) > Number(colors.目录普通字重);
  log(ok ? '通过：目录里加粗、高亮都画出来了，高亮和正文同一种颜色' : '没通过');
  execSync(`screencapture -x "${out}/目录-加粗高亮.png"`);
  // 目录那一块放大截一张
  const r = await run(`const e = document.querySelector('.workspace-leaf.mod-active .onl-outline') || document.querySelector('.onl-outline'); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height }`);
  if (r) { const shot = await send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 2 } }); fs.writeFileSync(`${out}/目录-放大.png`, Buffer.from(shot.result.data, 'base64')); }
  log('网页报错：' + (errors.join(' | ') || '没有'));
  fs.writeFileSync(`${out}/目录-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
