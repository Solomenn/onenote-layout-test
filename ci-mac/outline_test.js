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
  log('调试标题页：' + JSON.stringify(await run(`const v = app.workspace.getMostRecentLeaf().view; const c = v.containerEl; return { 整块: c.querySelectorAll('.onl-hlw').length, 高亮小块: c.querySelectorAll('.cm-highlight').length, 光标行: v.editor.getCursor().line, 行: [...c.querySelectorAll('.cm-line')].filter((l) => l.querySelector('.cm-highlight')).map((l) => l.innerHTML.slice(0, 600)) }`)));
  const colors = await run(`const m = document.querySelector('.fo-text mark'); const b = document.querySelector('.fo-text strong');
    const body = document.querySelector('.onl-hlw') || document.querySelector('.cm-highlight') || document.querySelector('.workspace-leaf.mod-active .markdown-rendered mark');
    return { 目录高亮底色: m && getComputedStyle(m).getPropertyValue('--onl-hl').trim(), 正文高亮底色: body && getComputedStyle(body).getPropertyValue('--onl-hl').trim(), 目录加粗字重: b && getComputedStyle(b).fontWeight, 目录普通字重: getComputedStyle(document.querySelectorAll('.fo-text')[3]).fontWeight }`);
  log('颜色和字重：' + JSON.stringify(colors));
  // 目录里的高亮底色被哪条样式定的：列出所有能套到它身上、写了 background 的样式
  log('正文高亮用的样式：' + JSON.stringify(await run(`const m = document.querySelector('.cm-highlight') || document.querySelector('.markdown-rendered mark'); if (!m) return null; const out = [];
    for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch (e) { continue; } for (const r of rules) { if (r.selectorText && r.style && (r.style.background || r.style.backgroundColor) && m.matches(r.selectorText)) out.push(r.selectorText + ' { ' + (r.style.background || r.style.backgroundColor) + ' }'); } }
    const cs = getComputedStyle(m); return { 类名: m.className, 底色: cs.backgroundColor, 规则: out, 'text-highlight-bg': cs.getPropertyValue('--text-highlight-bg'), 'text-highlight-bg-rgb': cs.getPropertyValue('--text-highlight-bg-rgb'), 'text-highlight-bg-active': cs.getPropertyValue('--text-highlight-bg-active') }`)));
  log('目录那一块在哪：' + JSON.stringify(await run(`const t = document.querySelector('.fo-text'); const chain = []; for (let e = t; e; e = e.parentElement) chain.push(e.tagName + '.' + [...e.classList].join('.')); return chain.slice(-6)`)));
  log('套到目录高亮上的 background 样式：' + JSON.stringify(await run(`const m = document.querySelector('.fo-text mark'); if (!m) return null; const out = [];
    for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch (e) { continue; } for (const r of rules) { if (r.selectorText && r.style && (r.style.background || r.style.backgroundColor) && m.matches(r.selectorText)) out.push(r.selectorText + ' { ' + (r.style.background || r.style.backgroundColor) + ' }'); } }
    return { 规则: out, 变量: getComputedStyle(m).getPropertyValue('--text-highlight-bg') }`)));
  const want = ['策略 <strong>梯度</strong>', '讲 <mark>重要性采样</mark> 的一节', '<strong><mark>又粗又高亮</mark></strong> 和普通字', '没有格式的标题', '84_完全平方数'];
  const ok = JSON.stringify(html) === JSON.stringify(want) && colors.目录高亮底色 && colors.目录高亮底色 === colors.正文高亮底色 && Number(colors.目录加粗字重) > Number(colors.目录普通字重);
  log(ok ? '通过：目录里加粗、高亮都画出来了，高亮和正文同一种颜色' : '没通过');
  execSync(`screencapture -x "${out}/目录-加粗高亮.png"`);
  // 目录那一块放大截一张
  const r = await run(`const e = document.querySelector('.workspace-leaf.mod-active .onl-outline') || document.querySelector('.onl-outline'); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height }`);
  if (r) { const shot = await send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 2 } }); fs.writeFileSync(`${out}/目录-放大.png`, Buffer.from(shot.result.data, 'base64')); }
  // 荧光笔按钮：用鼠标点 → 目录只剩带 ==标黄== 的两个标题；再点数字"1" → 回到按层级显示
  const clickAt = async (sel) => {
    const b = await run(`const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, 看得见: r.width > 0 }`);
    if (!b || !b.看得见) return b;
    for (const [type, buttons] of [['mouseMoved', 0], ['mousePressed', 1], ['mouseReleased', 0]]) await send('Input.dispatchMouseEvent', { type, x: b.x, y: b.y, button: 'left', buttons, clickCount: 1 });
    await sleep(700);
    return b;
  };
  const clickAt2 = async (b) => { if (!b) return; for (const [type, buttons] of [['mouseMoved', 0], ['mousePressed', 1], ['mouseReleased', 0]]) await send('Input.dispatchMouseEvent', { type, x: b.x, y: b.y, button: 'left', buttons, clickCount: 1 }); await sleep(500); };
  const shown = () => run(`return [...document.querySelectorAll('.fo-root .fo-item')].filter((x) => x.offsetParent).map((x) => x.textContent.trim())`);
  const outlineShot = async (name) => { const r2 = await run(`const e = document.querySelector('.fo-root .fo-panel'); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height }`); if (r2) { const sh = await send('Page.captureScreenshot', { format: 'png', clip: { ...r2, scale: 2 } }); fs.writeFileSync(`${out}/${name}.png`, Buffer.from(sh.result.data, 'base64')); } };
  const btn = await clickAt('.fo-root .fo-markdot[data-c="黄"]');
  const m1 = await shown(); await outlineShot('目录-只显示标黄');
  log('点荧光笔后目录里看得见的标题：' + JSON.stringify(m1));
  const ok2 = !!(btn && btn.看得见) && JSON.stringify(m1) === JSON.stringify(['讲 重要性采样 的一节', '又粗又高亮 和普通字']);
  log(ok2 ? '通过：点荧光笔只剩标黄的两个标题' : '没通过：点荧光笔' + JSON.stringify(btn));
  // 正在读"没有格式的标题"（没标黄）→ 只显示标黄时，标成正在读的是它前面最近的标黄标题"又粗又高亮 和普通字"，蓝色加粗
  const cur1 = await run(`const p = app.plugins.plugins['onenote-layout']; const o = [...p.outlines.values()].find((x) => !x.isPdf && x.nodes.length); const n = o.nodes.find((x) => x.h.heading === '没有格式的标题'); o.setCurrent(n, true); await new Promise((r) => setTimeout(r, 400));
    const e = document.querySelector('.fo-root .fo-item.is-current'); if (!e) return null; const cs = getComputedStyle(e); return { 标题: e.textContent.trim(), 颜色: cs.color, 字重: cs.fontWeight }`);
  await outlineShot('目录-只显示标黄-正在读');
  log('只显示标黄时标成正在读的：' + JSON.stringify(cur1));
  log(cur1 && cur1.标题 === '又粗又高亮 和普通字' && cur1.颜色 === 'rgb(26, 111, 214)' && Number(cur1.字重) >= 700 ? '通过：标的是前面最近的标黄标题，蓝色加粗' : '没通过：正在读的提醒');
  await clickAt('.fo-root .fo-level');
  const m2 = await shown(); await outlineShot('目录-点数字回到层级');
  log('点数字"1"后目录里看得见的标题：' + JSON.stringify(m2));
  log(m2.length === 5 ? '通过：点数字回到按层级显示，5 个标题都在' : '没通过：点数字');
  // 彩色标记：4 个 #### 问题，光标放在每个标题行上，依次标黄、浅红、深红、暗红
  await run(`const p = app.plugins.plugins['onenote-layout']; p.settings.outlineMarkOnly = false;
    const f = await app.vault.create('笔记本/测试笔记本/第一章/颜色页.md', '#### 问题一 #暂停\\n答一\\n\\n#### 问题二\\n答二\\n\\n#### 问题三\\n答三\\n\\n#### 问题四\\n答四\\n\\n最后一行\\n');
    await p.openPage(f); await new Promise((r) => setTimeout(r, 1500));
    const v = app.workspace.getMostRecentLeaf().view; const e = v.editor;
    const cs = ['黄', '浅红', '深红', '暗红']; const lines = [0, 3, 6, 9];
    for (let k = 0; k < 4; k++) { e.setCursor({ line: lines[k], ch: 2 }); p.setMarkColor(e, cs[k]); }
    e.setCursor({ line: 12, ch: 0 }); await v.save(); return 1`);
  await sleep(2500);
  const txt = await run(`return await app.vault.read(app.vault.getAbstractFileByPath('笔记本/测试笔记本/第一章/颜色页.md'))`);
  log('标完以后文件里的标题行：' + JSON.stringify(txt.split('\n').filter((l) => l.startsWith('####'))));
  const wantLines = ['#### ==问题一== #暂停', '#### =={浅红}问题二==', '#### =={深红}问题三==', '#### =={暗红}问题四=='];
  log(JSON.stringify(txt.split('\n').filter((l) => l.startsWith('####'))) === JSON.stringify(wantLines) ? '通过：右键标色写进文件的样子对，#暂停 留在外面' : '没通过：写进文件的样子');
  const lp = await run(`const v = app.workspace.getMostRecentLeaf().view; const ls = [...v.containerEl.querySelectorAll('.cm-line')].filter((x) => x.textContent.includes('问题'));
    return ls.map((l) => { const m = l.querySelector('[class*=onl-mark-]') || l.querySelector('.cm-highlight'); return { 看得见的字: l.textContent, 底色: m && getComputedStyle(m).getPropertyValue('--onl-hl').trim() }; })`);
  log('编辑模式里每个标题：' + JSON.stringify(lp));
  execSync(`screencapture -x "${out}/颜色-编辑模式.png"`);
  const ol = await run(`return [...document.querySelectorAll('.fo-root .fo-text')].filter((x) => x.textContent.includes('问题')).map((x) => { const m = x.querySelector('mark'); return { 字: x.textContent, 底色: m && getComputedStyle(m).getPropertyValue('--onl-hl').trim() }; })`);
  log('目录里每个标题：' + JSON.stringify(ol));
  await outlineShot('颜色-目录');
  await run(`const leaf = app.workspace.getMostRecentLeaf(); const st = leaf.getViewState(); st.state.mode = 'preview'; await leaf.setViewState(st); return 1`);
  await sleep(1500);
  const rd = await run(`return [...document.querySelectorAll('.markdown-reading-view h4')].map((h) => { const m = h.querySelector('mark'); return { 字: h.textContent, 底色: m && getComputedStyle(m).getPropertyValue('--onl-hl').trim() }; })`);
  log('阅读模式里每个标题：' + JSON.stringify(rd));
  execSync(`screencapture -x "${out}/颜色-阅读模式.png"`);
  const ok3 = lp.length === 4 && !lp.some((x) => x.看得见的字.includes('{')) && new Set(lp.map((x) => x.底色)).size === 4
    && ol.length === 4 && new Set(ol.map((x) => x.底色)).size === 4 && rd.length === 4 && !rd.some((x) => x.字.includes('{')) && new Set(rd.map((x) => x.底色)).size === 4;
  log(ok3 ? '通过：编辑模式、目录、阅读模式里 4 种颜色各不相同，{颜色} 不显示' : '没通过：颜色显示');
  // 目录按颜色筛选：点荧光笔 → 色块里只点亮"浅红" → 目录只剩"问题二"；再点亮"暗红" → "问题二""问题四"
  await run(`const leaf = app.workspace.getMostRecentLeaf(); const st = leaf.getViewState(); st.state.mode = 'source'; await leaf.setViewState(st); app.plugins.plugins['onenote-layout'].settings.outlineMarkColors = []; for (const o of app.plugins.plugins['onenote-layout'].outlines.values()) o.applyState(); return 1`); await sleep(1200);
  await clickAt('.fo-root .fo-markdot[data-c="浅红"]');
  const f1 = (await shown()).filter((x) => x.includes('问题'));
  await clickAt('.fo-root .fo-markdot[data-c="暗红"]');
  const f2 = (await shown()).filter((x) => x.includes('问题'));
  await outlineShot('颜色-目录按颜色筛选');
  const palShot = await run(`const e = document.querySelector('.fo-root .fo-head'); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left - 6, y: b.top - 6, width: b.width + 12, height: b.height + 12 }`);
  if (palShot) { const sh = await send('Page.captureScreenshot', { format: 'png', clip: { ...palShot, scale: 3 } }); fs.writeFileSync(`${out}/颜色-色块面板.png`, Buffer.from(sh.result.data, 'base64')); }
  log('只亮浅红：' + JSON.stringify(f1) + '；再亮暗红：' + JSON.stringify(f2));
  log(JSON.stringify(f1) === '["问题二"]' && JSON.stringify(f2) === '["问题二","问题四"]' ? '通过：目录按颜色筛选（目录顶上直接点颜色圆点）' : '没通过：目录按颜色筛选（目录顶上直接点颜色圆点）');
  await run(`document.querySelectorAll('.onl-markpal').forEach((x) => x.remove()); return 1`);
  // 正文右键"标记颜色"的色块面板：光标在"问题三"那一行，点色块里的"黄" → 变成 ==问题三==
  const r5 = await run(`const p = app.plugins.plugins['onenote-layout']; const v = app.workspace.getMostRecentLeaf().view; const e = v.editor; e.setCursor({ line: 6, ch: 2 });
    p.markPalette({ x: 300, y: 300 }, { onPick: (c) => p.setMarkColor(e, c) }); return [...document.querySelectorAll('.onl-markpal > div')].map((x) => x.getAttribute('aria-label'))`);
  await clickAt('.onl-markpal .onl-markpal-黄');
  const line5 = await run(`return app.workspace.getMostRecentLeaf().view.editor.getLine(6)`);
  log('右键色块面板里的：' + JSON.stringify(r5) + '；点"黄"后这一行：' + line5);
  log(JSON.stringify(r5) === '["黄","浅红","深红","暗红","去掉标记"]' && line5 === '#### ==问题三==' ? '通过：右键色块面板' : '没通过：右键色块面板');
  // 正文右键菜单里关掉的项不显示：设置里关掉"Cut"（测试机上 Obsidian 是英文，"剪切"叫 Cut）→ 在正文里右键，菜单里没有 Cut，有"标记颜色"
  await run(`const p = app.plugins.plugins['onenote-layout']; p.settings.editorMenuHidden = ['Cut']; return 1`);
  const rc = await run(`const v = app.workspace.getMostRecentLeaf().view; v.editor.setCursor({ line: 3, ch: 3 }); const l = [...v.containerEl.querySelectorAll('.cm-line')].find((x) => x.textContent.includes('问题二')); const b = l.getBoundingClientRect(); return { x: b.left + 60, y: b.top + b.height / 2 }`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rc.x, y: rc.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rc.x, y: rc.y, button: 'right', buttons: 2, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rc.x, y: rc.y, button: 'right', buttons: 0, clickCount: 1 });
  await sleep(900);
  const items6 = await run(`return [...document.querySelectorAll('.menu .menu-item')].map((x) => x.textContent.trim())`);
  execSync(`screencapture -x "${out}/颜色-正文右键.png"`);
  const seen6 = await run(`return app.plugins.plugins['onenote-layout'].settings.editorMenuSeen`);
  log('正文右键菜单：' + JSON.stringify(items6) + '；记下的项：' + JSON.stringify(seen6));
  const sw6 = await run(`return [...document.querySelectorAll('.menu .onl-menu-swatches > div')].map((x) => x.getAttribute('aria-label'))`);
  log('右键菜单里的色块：' + JSON.stringify(sw6));
  log(!items6.includes('Cut') && JSON.stringify(sw6) === '["黄","浅红","深红","暗红","去掉标记","删除线"]' && seen6.includes('Cut') ? '通过：关掉的项不显示、设置里能列出它；Mac 默认系统菜单时，正文右键也是带色块的菜单' : '没通过：右键菜单开关、色块');
  const dotAt = await run(`const d = document.querySelector('.menu .onl-menu-swatches .onl-markpal-深红'); if (!d) return null; const b = d.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }`);
  if (dotAt) await clickAt2(dotAt);
  await sleep(600);
  const line3 = await run(`return app.workspace.getMostRecentLeaf().view.editor.getLine(3)`);
  log('点右键菜单里的"深红"后这一行：' + line3 + '；菜单还开着：' + (await run(`return !!document.querySelector('.menu')`)));
  log(line3 === '#### =={深红}问题二==' ? '通过：右键菜单里点色块标色' : '没通过：右键菜单里点色块');
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  // 荧光笔快捷键：插件设置里点"标浅红"那一行的框，按 ⌥2 → 记下；回到正文，光标在"问题三"那一行，按 ⌥2 → 变成 =={浅红}问题三==
  await run(`app.setting.open(); return 1`); await sleep(1200);
  await run(`app.setting.openTabById('onenote-layout'); return 1`); await sleep(1500);
  log('设置页里的行：' + JSON.stringify(await run(`let err = null; try { app.setting.activeTab.display(); } catch (e) { err = e.stack.slice(0, 600); } return { 报错: err, 标签页: app.setting.activeTab && app.setting.activeTab.id, 行: [...app.setting.activeTab.containerEl.querySelectorAll('.setting-item-name')].map((x) => x.textContent).slice(0, 40) }`)));
  // 设置页可能开在另一个窗口里（主窗口里找不到它）→ 直接在插件设置页自己的那块元素里点框、发 ⌥2
  const keyText = await run(`const box = app.setting.activeTab.containerEl; const row = [...box.querySelectorAll('.setting-item')].find((x) => x.querySelector('.setting-item-name') && x.querySelector('.setting-item-name').textContent.includes('标浅红'));
    const f = row.querySelector('.onl-key-field'); f.click(); await new Promise((r) => setTimeout(r, 200));
    f.dispatchEvent(new KeyboardEvent('keydown', { key: '™', code: 'Digit2', altKey: true, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 400)); return f.textContent + ' | 在主窗口里: ' + document.body.contains(box)`);
  await run(`app.setting.close(); return 1`); await sleep(800);
  await run(`const v = app.workspace.getMostRecentLeaf().view; v.editor.focus(); v.editor.setCursor({ line: 6, ch: 3 }); return 1`); await sleep(500);
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: '™', code: 'Digit2', windowsVirtualKeyCode: 50, modifiers: 1 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: '™', code: 'Digit2', windowsVirtualKeyCode: 50, modifiers: 1 });
  await sleep(800);
  const line7 = await run(`return app.workspace.getMostRecentLeaf().view.editor.getLine(6)`);
  log('设置里"标浅红"的快捷键：' + keyText + '；在"问题三"那一行按 ⌥2 后：' + line7);
  log(keyText.startsWith('⌥2') && line7 === '#### =={浅红}问题三==' ? '通过：荧光笔快捷键' : '没通过：荧光笔快捷键');
  // 跨行标色：选中"答二"到"答三"（中间夹着已经标了浅红的标题"问题三"）→ 标暗红：每行分别包，标题的 #### 留在外面，原来的浅红换成暗红
  const ml = await run(`const p = app.plugins.plugins['onenote-layout']; const e = app.workspace.getMostRecentLeaf().view.editor;
    e.setSelection({ line: 4, ch: 0 }, { line: 7, ch: 2 }); p.setMarkColor(e, '暗红'); e.setCursor({ line: 14, ch: 0 }); await new Promise((r) => setTimeout(r, 600));
    return [4, 5, 6, 7].map((i) => e.getLine(i))`);
  log('跨行标暗红后：' + JSON.stringify(ml));
  log(JSON.stringify(ml) === JSON.stringify(['=={暗红}答二==', '', '#### =={暗红}问题三==', '=={暗红}答三==']) ? '通过：跨行标色' : '没通过：跨行标色');
  const ed = await run(`const v = app.workspace.getMostRecentLeaf().view; const b = v.containerEl.querySelector('.cm-content').getBoundingClientRect(); return { x: b.left - 10, y: b.top, width: 520, height: 480 }`);
  if (ed) { const sh = await send('Page.captureScreenshot', { format: 'png', clip: { ...ed, scale: 2 } }); fs.writeFileSync(`${out}/颜色-正文颜色.png`, Buffer.from(sh.result.data, 'base64')); }
  const bgs = await run(`const v = app.workspace.getMostRecentLeaf().view; return [...v.containerEl.querySelectorAll('.cm-line')].slice(0, 13).map((l) => { const m = l.querySelector('[class*=onl-mark-]'); const h = l.querySelector('.cm-highlight'); return l.textContent.slice(0, 8) + ' 红底=' + (m ? getComputedStyle(m).backgroundColor : '') + ' 黄底=' + (h ? getComputedStyle(h).backgroundColor : ''); })`);
  log('每行的底色：' + JSON.stringify(bgs));
  // 旧版本留下的样子（照用户截图）：跨行的 =={暗红}…==、落单的 {暗红}、深浅红挨着
  const oldTxt = '#### 给出一个轨迹样本？\n轨迹样本主要是json里面调用的工具名，参数，使用原因，（输出里的工具是否执行成功，轨迹是否结束，输出=={浅红}返回==）\n\n训练样本主=={暗红}要是以LLaMA-Factory 的 alpaca 格式存储，包含system，\ninstruction，input，output，==metadata\n{暗红}\n到真正投入训练的时候=={浅红}组装成 qwen3 的对话模版，system对应system，\ninstruction对应user，think块空掉让assistant往==下接\n\n因为我不希望这只是做一年就结束了的事。我希望做一件能够长期延续下去的==事情，于是，在这门课程中，我讲述了一些商业的底层逻辑，因为只有底层逻辑才有生命力。在面临变化的时候，底层逻辑能够应用到新的变化里面，从而产生新的方法论。==\n\n一段==夹着**加粗**和`代码`的划线==后面\n\n最后一行';
  const seen = await run(`const f = await app.vault.create('旧标记.md', ${JSON.stringify(oldTxt)}); const leaf = app.workspace.getLeaf(false); await leaf.openFile(f);
    await new Promise((r) => setTimeout(r, 800)); const e = leaf.view.editor; e.setCursor({ line: 14, ch: 0 }); await new Promise((r) => setTimeout(r, 600));
    const c = leaf.view.containerEl.querySelector('.cm-content'); return { 看得见: c.innerText.includes('{暗红}') || c.innerText.includes('{浅红}'), 红色段数: c.querySelectorAll('[class*=onl-mark-]').length }`);
  log('旧标记那一页：' + JSON.stringify(seen));
  const blocks = await run(`const c = app.workspace.getMostRecentLeaf().view.containerEl; return [...c.querySelectorAll('.cm-line')].filter((l) => l.querySelector('.onl-hlw')).map((l) => l.textContent.slice(0, 6) + '：左笔头 ' + l.querySelectorAll('.onl-hlw-s').length + ' 个、右笔头 ' + l.querySelectorAll('.onl-hlw-e').length + ' 个、外面带底色的高亮小块 ' + [...l.querySelectorAll('.cm-highlight')].filter((h) => getComputedStyle(h).backgroundColor !== 'rgba(0, 0, 0, 0)').length + ' 个')`);
  log('每一行的划线：' + JSON.stringify(blocks));
  const dbg = await run(`const v = app.workspace.getMostRecentLeaf().view; const c = v.containerEl; const l = [...c.querySelectorAll('.cm-line')].find((x) => x.textContent.startsWith('一段'));
    return { html: l ? l.innerHTML.slice(0, 1500) : '没找到' }`);
  log('调试：' + JSON.stringify(dbg));
  log('代码那一截：' + JSON.stringify(await run(`const l = [...app.workspace.getMostRecentLeaf().view.containerEl.querySelectorAll('.cm-line')].find((x) => x.textContent.startsWith('一段')); return [...l.querySelectorAll('.onl-hlw')].map((e) => { const cs = getComputedStyle(e), p = getComputedStyle(e.parentElement); return e.textContent + ' | 类 ' + e.className + ' | 图 ' + cs.backgroundImage.slice(0, 40) + ' | 大小 ' + cs.backgroundSize + ' | 宽 ' + e.getBoundingClientRect().width.toFixed(1) + ' 高 ' + e.getBoundingClientRect().height.toFixed(1) + ' | clip ' + cs.backgroundClip + ' 透明 ' + cs.opacity + ' 上内边距 ' + cs.paddingTop + ' 字号 ' + cs.fontSize + ' display ' + cs.display + ' | 外层 ' + e.parentElement.className + ' 底 ' + p.backgroundColor + ' 图 ' + p.backgroundImage.slice(0, 30); })`)));
  const bold = JSON.stringify(blocks || []).includes('一段夹着加粗：左笔头 1 个、右笔头 1 个、外面带底色的高亮小块 0 个');
  log(bold ? '通过：夹着加粗和代码的划线只在两头有笔头（一行中间不冒笔头）' : '没通过：夹着加粗和代码的划线只在两头有笔头（一行中间不冒笔头）');
  log(seen && !seen.看得见 && seen.红色段数 >= 3 ? '通过：旧版本跨行标的颜色认得出来，{暗红} 不显示' : '没通过：旧版本跨行标的颜色认得出来，{暗红} 不显示');
  const ed2 = await run(`const v = app.workspace.getMostRecentLeaf().view; const b = v.containerEl.querySelector('.cm-content').getBoundingClientRect(); return { x: b.left - 10, y: b.top, width: 640, height: 560 }`);
  if (ed2) { const sh = await send('Page.captureScreenshot', { format: 'png', clip: { ...ed2, scale: 2 } }); fs.writeFileSync(`${out}/颜色-旧标记.png`, Buffer.from(sh.result.data, 'base64')); }
  const zb = await run(`const l = [...app.workspace.getMostRecentLeaf().view.containerEl.querySelectorAll('.cm-line')].find((x) => x.textContent.startsWith('一段')); const b = l.getBoundingClientRect(); return { x: b.left - 6, y: b.top - 4, width: 330, height: b.height + 8 }`);
  if (zb) { const sh = await send('Page.captureScreenshot', { format: 'png', clip: { ...zb, scale: 4 } }); fs.writeFileSync(`${out}/颜色-夹着加粗.png`, Buffer.from(sh.result.data, 'base64')); }
  const cleared = await run(`const p = app.plugins.plugins['onenote-layout']; const e = app.workspace.getMostRecentLeaf().view.editor;
    e.setSelection({ line: 3, ch: 0 }, { line: 7, ch: e.getLine(7).length }); p.setMarkColor(e, null); return [3, 4, 5, 6, 7].map((i) => e.getLine(i))`);
  log('选中那一段按橡皮后：' + JSON.stringify(cleared));
  log(cleared && !JSON.stringify(cleared).match(/==|\{暗红\}|\{浅红\}/) ? '通过：橡皮把旧标记和落单的 {暗红} 都清掉' : '没通过：橡皮把旧标记和落单的 {暗红} 都清掉');
  // 换颜色：光标放在一段划线里（不选字）→ 整段换色；橡皮 → 整段去掉
  const recolTxt = '前面 =={暗红}问题二的答案== 后面\n\n## =={深红}标题划线==\n\n=={浅红}跨行的\n旧划线==\n\n没有划线的一行';
  const recol = await run(`const p = app.plugins.plugins['onenote-layout']; const f = await app.vault.create('换色.md', ${JSON.stringify(recolTxt)});
    const leaf = app.workspace.getLeaf(false); await leaf.openFile(f); await new Promise((r) => setTimeout(r, 800)); const e = leaf.view.editor; const out = [];
    e.setCursor({ line: 0, ch: 12 }); p.setMarkColor(e, '浅红'); out.push(e.getLine(0) + ' 光标在 ' + e.getCursor().ch);
    e.setCursor({ line: 0, ch: 12 }); p.setMarkColor(e, '黄'); out.push(e.getLine(0));
    e.setCursor({ line: 2, ch: 9 }); p.setMarkColor(e, '暗红', true); out.push(e.getLine(2));
    e.setCursor({ line: 5, ch: 1 }); p.setMarkColor(e, '深红'); out.push(e.getLine(4) + '|' + e.getLine(5));
    e.setCursor({ line: 0, ch: 8 }); p.setMarkColor(e, null); out.push(e.getLine(0));
    return out`);
  log('光标放在划线里换色：' + JSON.stringify(recol));
  log(JSON.stringify(recol) === JSON.stringify(['前面 =={浅红}问题二的答案== 后面 光标在 12', '前面 ==问题二的答案== 后面', '## =={暗红}标题划线==', '=={深红}跨行的|旧划线==', '前面 问题二的答案 后面']) ? '通过：光标放在划线里不用选字，整段换色、橡皮整段去掉' : '没通过：光标放在划线里不用选字，整段换色、橡皮整段去掉');
  // 目录放到右侧栏：拖动手柄不显示、颜色圆点在数字后面；右侧栏顶上笔记目录和 PDF 目录的图标不一样
  await run(`const p = app.plugins.plugins['onenote-layout']; await p.openPage(app.vault.getAbstractFileByPath('笔记本/测试笔记本/第一章/标题页.md')); await new Promise((r) => setTimeout(r, 1200)); await p.openOutlineSide('md'); await p.openOutlineSide('pdf'); await p.openOutlineSide('md'); return 1`);
  await sleep(2500);
  const side = await run(`const r = [...document.querySelectorAll('.workspace-split.mod-right-split .fo-root')].find((x) => x.offsetParent); const tabs = [...document.querySelectorAll('.workspace-split.mod-right-split .workspace-tab-header')].map((t) => (t.getAttribute('aria-label') || '') + ':' + ((t.querySelector('svg') || {}).classList || [''])[1]);
    if (!r) return { 标签: tabs, 目录: '没找到' }; const g = r.querySelector('.fo-grip'); return { 标签: tabs, 手柄看得见: !!(g && g.offsetParent), 圆点: [...r.querySelectorAll('.fo-markdot')].filter((d) => d.offsetParent).length }`);
  log('右侧栏：' + JSON.stringify(side));
  const sideBox = await run(`const r = document.querySelector('.workspace-split.mod-right-split'); const b = r.getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: 220 }`);
  if (sideBox) { const sh = await send('Page.captureScreenshot', { format: 'png', clip: { ...sideBox, scale: 2 } }); fs.writeFileSync(`${out}/目录-右侧栏.png`, Buffer.from(sh.result.data, 'base64')); }
  const icons = side && side.标签 ? side.标签.filter((t) => /目录/.test(t)) : [];
  log(side && side.手柄看得见 === false && side.圆点 === 4 && icons.length === 2 && new Set(icons.map((t) => t.split(':')[1])).size === 2 ? '通过：右侧栏目录没有拖动手柄、四个颜色圆点在顶上，两个目录标签图标不一样' : '没通过：右侧栏目录没有拖动手柄、四个颜色圆点在顶上，两个目录标签图标不一样');
  // 目录跟着光标：屏幕最上面是"第 1 题"，光标点进下面"第 3 题"的标题里 → 目录高亮"第 3 题"
  const caretTxt = Array.from({ length: 6 }, (_, i) => `#### 第 ${i + 1} 题\n答案 ${i + 1}\n\n第二行\n`).join('\n');
  await run(`const p = app.plugins.plugins['onenote-layout']; const f = await app.vault.create('光标.md', ${JSON.stringify(caretTxt)}); await p.openPage(f); await new Promise((r) => setTimeout(r, 1500)); return 1`);
  const ln3 = await run(`const v = app.workspace.getMostRecentLeaf().view; const cm = v.editor.cm; const l = [...cm.contentDOM.querySelectorAll('.cm-line')].find((x) => x.textContent.includes('第 3 题')); const b = l.getBoundingClientRect(); return { x: b.left + 60, y: (b.top + b.bottom) / 2 }`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: ln3.x, y: ln3.y, button: 'left', buttons: 1, clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: ln3.x, y: ln3.y, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(1000);
  const curByCaret = await run(`const e = [...document.querySelectorAll('.fo-root .fo-item.is-current')].find((x) => x.offsetParent); return { 目录高亮: e && e.textContent.trim(), 光标行: app.workspace.getMostRecentLeaf().view.editor.getCursor().line }`);
  log('光标点进第 3 题：' + JSON.stringify(curByCaret));
  log(curByCaret && curByCaret.目录高亮 === '第 3 题' ? '通过：目录高亮光标所在的标题' : '没通过：目录高亮光标所在的标题');
  log('网页报错：' + (errors.join(' | ') || '没有'));
  fs.writeFileSync(`${out}/目录-结果.txt`, lines.join('\n') + '\n');
  ws.close(); process.exit(0);
})();
