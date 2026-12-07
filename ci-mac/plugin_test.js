// 在 Mac 测试机上实测 OneNote 布局插件的新功能（Obsidian 以 --remote-debugging-port=9222 启动，本脚本通过 Chrome 调试协议操作它）
// 用法：node plugin_test.js 输出文件夹 测试库路径
// 每一项：做 → 截图 → 检查结果，写进 结果.txt（"通过 …" 或 "没通过 …"）；最后有一项没通过就退出码 1
//   1. 启用插件，关掉信任对话框和设置窗口
//   2. 右键笔记里的图（插件停用时）→ 截图 Obsidian 自己的菜单（看它原来有哪些项）
//   3. 右键笔记里的图（插件启用后）→ 出现"复制原图"；点它 → 剪贴板里是图片（bash 里用 osascript 查）
//   4. 鼠标移到图上 → 右下角出现小方块；按住往右拖 150 像素 → 链接里写上宽度
//   5. 分区"第二章"（只有直接放着的页）新建小节 → 小节里没有页；删掉小节 → 标签栏和"总述"标签还在
//   6. 新建分区 → 里面没有页
//   7. 量正文右边空出来多少：不开样式、开 Tufte、开阅读样式，各量一次（没有旁注的页）
//   8. 把右栏的"第二页"拖到窗口外面松手 → 开出一张便笺（真的鼠标拖不了时，用一个拖动结束事件检查同样的逻辑）
const { execSync, execFileSync } = require('child_process');
const fs = require('fs');
const WebSocket = require('ws');
const [out, vault] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (name) => execSync(`screencapture -x "${out}/${name}.png"`);
const results = [];
const ok = (cond, what, detail) => { results.push(`${cond ? '通过' : '没通过'} ${what}${detail ? '：' + detail : ''}`); console.log(results[results.length - 1]); };

(async () => {
  const pages = await (await fetch('http://127.0.0.1:9222/json')).json();
  const page = pages.find((p) => p.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let n = 0;
  const wait = {};
  const errors = [];
  ws.on('message', (m) => {
    const d = JSON.parse(m);
    if (d.id && wait[d.id]) { wait[d.id](d); delete wait[d.id]; }
    if (d.method === 'Runtime.exceptionThrown') errors.push('未捕获的异常：' + JSON.stringify(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
    if (d.method === 'Runtime.consoleAPICalled' && (d.params.type === 'error' || d.params.type === 'warning'))
      errors.push(d.params.type + '：' + d.params.args.map((a) => a.value ?? a.description).join(' '));
  });
  const send = (method, params = {}) => new Promise((r) => { const id = ++n; wait[id] = r; ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) { const msg = '出错：' + r.result.exceptionDetails.exception?.description; console.log(msg); return msg; }
    return r.result?.result?.value;
  };
  const mouse = (type, x, y, button = 'none', buttons = 0, clickCount = 0) => send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount });
  await send('Runtime.enable');
  const P = `const p = app.plugins.plugins['onenote-layout'];`;

  // ---- 1. 启用插件 ----
  await run(`localStorage.setItem('enable-plugin-' + app.appId, 'true'); await app.plugins.setEnable(true); return 1`);
  await sleep(3000);
  await run(`const b = [...document.querySelectorAll('.modal button')].find((x) => /Trust author|信任/.test(x.textContent)); if (b) b.click(); return 1`);
  await sleep(3000);
  await run(`app.setting?.close(); return 1`);
  // Mac 上 Obsidian 默认用系统菜单，网页里读不到、点不到 → 测试库里换成 Obsidian 自己画的菜单（设置 → 外观 → 原生菜单 关）
  await run(`app.vault.setConfig('nativeMenus', false); return app.vault.getConfig('nativeMenus')`);
  // 窗口放在屏幕左上，900×650：右边留出空地方，拖便笺时松手在窗口外面
  await run(`const w = window.electron.remote.getCurrentWindow(); w.setBounds({ x: 0, y: 40, width: 900, height: 650 }); return 1`);
  await sleep(1000);

  // ---- 2. 插件停用时右键图：Obsidian 自己的菜单 ----
  await run(`await app.workspace.openLinkText('笔记本/测试笔记本/第一章/第一页.md', '', false); return 1`);
  await sleep(2500);
  // 正文里那张图的位置：等它加载好（宽度不是 0）再量，最多等 10 秒
  const imgCenter = async () => run(`for (let i = 0; i < 50; i++) {
      const img = [...document.querySelectorAll('.workspace-leaf.mod-active .cm-content img')].find((x) => (x.closest('.internal-embed')?.getAttribute('src') || x.src).includes('图.png') || decodeURIComponent(x.src).includes('图.png'));
      if (img && img.complete && img.getBoundingClientRect().width > 0) {
        img.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 300));
        const r = img.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, right: r.right, bottom: r.bottom };
      }
      await new Promise((r) => setTimeout(r, 200));
    } return null`);
  let c = await imgCenter();
  ok(!!c, '第一页里显示出了图片', JSON.stringify(c));
  if (c) {
    await mouse('mousePressed', c.x, c.y, 'right', 2, 1); await mouse('mouseReleased', c.x, c.y, 'right', 0, 1);
    await sleep(800);
    console.log('Obsidian 自己的图片菜单：', await run(`return [...document.querySelectorAll('.menu .menu-item-title')].map((x) => x.textContent)`));
    shot('2-插件启用前-右键图片');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  }
  await run(`await app.plugins.enablePluginAndSave('onenote-layout'); return Object.keys(app.plugins.plugins)`);
  await sleep(4000);
  await run(`app.setting?.close(); await app.workspace.openLinkText('笔记本/测试笔记本/第一章/第一页.md', '', false); return 1`);
  await sleep(3000);
  shot('1-插件启用后-第一页');

  // ---- 3. 右键图 → 复制原图 ----
  c = await imgCenter();
  if (c) {
    await mouse('mouseMoved', c.x, c.y);
    await mouse('mousePressed', c.x, c.y, 'right', 2, 1); await mouse('mouseReleased', c.x, c.y, 'right', 0, 1);
    await sleep(800);
    const items = await run(`return [...document.querySelectorAll('.menu .menu-item-title')].map((x) => x.textContent)`);
    shot('3-右键图片菜单');
    ok(Array.isArray(items) && items.includes('复制原图'), '右键图片菜单里有"复制原图"', JSON.stringify(items));
    execSync('osascript -e \'set the clipboard to "空"\'');
    await run(`const it = [...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.includes('复制原图')); if (it) it.click(); return !!it`);
    await sleep(1200);
    shot('3-复制原图后');
    const info = execSync("osascript -e 'clipboard info'").toString();
    ok(/PNGf|TIFF/.test(info), '复制原图以后剪贴板里是图片', info.trim().slice(0, 160));
    let dims = '';
    try {
      const size = execFileSync('osascript', ['-e', 'set f to (POSIX path of (path to temporary items)) & "cb.png"', '-e', 'set d to (the clipboard as «class PNGf»)',
        '-e', 'set h to open for access (POSIX file f) with write permission', '-e', 'write d to h', '-e', 'close access h', '-e', 'return f']).toString().trim();
      dims = execSync(`sips -g pixelWidth -g pixelHeight "${size}"`).toString().replace(/\s+/g, ' ');
    } catch (e) { dims = '剪贴板里取不出 PNG：' + e.message.split('\n')[0]; }
    ok(/pixelWidth: 1024 pixelHeight: 1024/.test(dims), '剪贴板里的图是原图大小 1024×1024', dims);
  }

  // ---- 4. 拖右下角改大小 ----
  c = await imgCenter();
  if (c) {
    await sleep(800); // 等 scrollIntoView 滚完
    await mouse('mouseMoved', c.x - 5, c.y - 5);
    await mouse('mouseMoved', c.x, c.y);
    await sleep(400);
    const g = await run(`const g = document.querySelector('.onl-img-grip.is-shown'); if (!g) return null; const r = g.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }`);
    shot('4-鼠标在图上-右下角小方块');
    ok(!!g, '鼠标移到图上，右下角出现小方块', JSON.stringify(g));
    if (g) {
      await mouse('mouseMoved', g.x, g.y);
      await mouse('mousePressed', g.x, g.y, 'left', 1, 1);
      for (let i = 1; i <= 6; i++) { await mouse('mouseMoved', g.x + i * 25, g.y + i * 12, 'left', 1); await sleep(120); shot('4-拖动中-帧' + i); }
      await mouse('mouseReleased', g.x + 150, g.y + 72, 'left', 0, 1);
      await sleep(800);
      const want = Math.round(c.w + 150);
      const re = /!\[\[图\.png\|(\d+)\]\]/;
      const inEditor = await run(`return app.workspace.activeLeaf.view.editor.getValue()`);
      const m1 = re.exec(inEditor || '');
      ok(!!m1 && Math.abs(+m1[1] - want) <= 3, `拖完以后编辑器里的链接写上了宽度（约 ${want}）`, m1 ? m1[0] : String(inEditor).slice(0, 200));
      await sleep(4000); // Obsidian 改了以后过 2 秒左右才写进文件
      const text = fs.readFileSync(`${vault}/笔记本/测试笔记本/第一章/第一页.md`, 'utf8');
      const m = re.exec(text);
      ok(!!m && Math.abs(+m[1] - want) <= 3, `过一会儿文件里也是这个宽度`, m ? m[0] : text.slice(0, 200));
      await run(`document.querySelector('.cm-content').focus(); return 1`);
      await mouse('mouseMoved', 20, 20);
      await sleep(800);
      shot('4-拖完以后');
    }
  }

  // ---- 5. 新建小节：原地输入名字 → 回车才建；Esc 不建；重名不建；删掉小节以后"总述"还在 ----
  //      6. 新建分区：左栏原地输入名字 → 回车才建，里面没有小节、没有页
  //      6b. 笔记本里什么都没有时"新建小节"：先问分区名字，再问小节名字，不出现"新分区 1""新小节 1"
  const tabs = () => run(`return [...document.querySelectorAll('.workspace-leaf.mod-active .onl-tabs .onl-tab')].map((t) => t.textContent)`);
  const key = async (k, code) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: code }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code }); };
  const kids = (path) => run(`const f = app.vault.getAbstractFileByPath(${JSON.stringify(path)}); return f ? f.children.map((x) => x.name).sort() : null`);
  // 调 p[fn]（不等它，它在等你起名字）→ 看输入框出现在哪 → 截图 → 打字 → 回车或 Esc
  const ask = async (fn, argPath, text, end, shotName) => {
    await run(`${P} window.__job = p.${fn}(app.vault.getAbstractFileByPath(${JSON.stringify(argPath)})); return 1`);
    await sleep(900);
    const where = await run(`const i = document.activeElement; if (!i || !i.classList.contains('onl-inline-input')) return null;
      const row = i.parentElement; return { 在标签栏: !!row.closest('.onl-tabs'), 在左栏: !!row.closest('.onl-secs-inner'), 样子: row.className }`);
    if (text) await send('Input.insertText', { text });
    await sleep(300);
    shot(shotName);
    if (end === 'Enter') await key('Enter', 13); else if (end === 'Escape') await key('Escape', 27);
    await sleep(1500);
    return where;
  };
  await run(`await app.workspace.openLinkText('笔记本/测试笔记本/第二章/第二章总述.md', '', false); return 1`);
  await sleep(2000);
  ok(JSON.stringify(await tabs()) === '[]', '分区"第二章"原来没有小节，不显示标签栏', JSON.stringify(await tabs()));
  let w = await ask('addSub', '笔记本/测试笔记本/第二章', '八股', 'Enter', '5-新建小节-左栏输入框');
  ok(!!w && w.在左栏, '没有标签栏时，新建小节的输入框出现在左栏"第二章"下面', JSON.stringify(w));
  ok(JSON.stringify(await kids('笔记本/测试笔记本/第二章')) === JSON.stringify(['八股', '第二章总述.md']), '打"八股"回车 → 建了小节"八股"，没有"新小节 1"', JSON.stringify(await kids('笔记本/测试笔记本/第二章')));
  ok(JSON.stringify(await kids('笔记本/测试笔记本/第二章/八股')) === '[]', '新小节"八股"里没有自动建页', JSON.stringify(await kids('笔记本/测试笔记本/第二章/八股')));
  await run(`await app.workspace.openLinkText('笔记本/测试笔记本/第二章/第二章总述.md', '', false); return 1`);
  await sleep(1500);
  shot('5-建了小节以后');
  ok(JSON.stringify(await tabs()).includes('总述') && JSON.stringify(await tabs()).includes('八股'), '标签栏上有"总述"和"八股"', JSON.stringify(await tabs()));
  w = await ask('addSub', '笔记本/测试笔记本/第二章', '不要的小节', 'Escape', '5-标签栏输入框-按Esc前');
  ok(!!w && w.在标签栏, '有标签栏时，新建小节的输入框出现在标签栏"+"前面', JSON.stringify(w));
  ok(JSON.stringify(await kids('笔记本/测试笔记本/第二章')) === JSON.stringify(['八股', '第二章总述.md']), '按 Esc → 什么都没建', JSON.stringify(await kids('笔记本/测试笔记本/第二章')));
  w = await ask('addSub', '笔记本/测试笔记本/第二章', '八股', 'Enter', '5-重名-回车前');
  await sleep(300);
  const taken = await run(`const i = document.querySelector('.onl-inline-input'); return i ? i.classList.contains('is-taken') : null`);
  shot('5-重名-回车后');
  ok(taken === true, '名字和已有的"八股"重了 → 输入框变红、不建', String(taken));
  await key('Escape', 27);
  await sleep(800);
  await run(`${P} await p.remove(app.vault.getAbstractFileByPath('笔记本/测试笔记本/第二章/八股'), '小节'); return 1`);
  await sleep(1500);
  await run(`await app.workspace.openLinkText('笔记本/测试笔记本/第二章/第二章总述.md', '', false); return 1`);
  await sleep(1500);
  shot('5-删了小节以后');
  ok(JSON.stringify(await tabs()).includes('总述'), '删了小节以后"总述"标签还在', JSON.stringify(await tabs()));
  ok(fs.existsSync(`${vault}/笔记本/测试笔记本/第二章/第二章总述.md`), '删了小节以后"总述"里的页还在');

  w = await ask('addSection', '笔记本/测试笔记本', '第三章', 'Enter', '6-新建分区-左栏输入框');
  ok(!!w && w.在左栏, '新建分区的输入框出现在左栏"测试笔记本"下面', JSON.stringify(w));
  ok(JSON.stringify(await kids('笔记本/测试笔记本/第三章')) === '[]', '打"第三章"回车 → 建了分区"第三章"，里面没有小节、没有页', JSON.stringify(await kids('笔记本/测试笔记本/第三章')));
  shot('6-新建分区以后');

  await run(`await app.vault.createFolder('笔记本/空笔记本'); return 1`);
  await sleep(1500);
  w = await ask('addSubToOwnSection', '笔记本/空笔记本', '第一部分', 'Enter', '6b-空笔记本-先问分区');
  ok(!!w && w.在左栏, '空笔记本里新建小节：先在左栏问分区名字', JSON.stringify(w));
  await sleep(500);
  const w2 = await run(`const i = document.activeElement; return i && i.classList.contains('onl-inline-input') ? i.parentElement.className : null`);
  await send('Input.insertText', { text: '1.1' });
  await sleep(300);
  shot('6b-空笔记本-再问小节');
  await key('Enter', 13);
  await sleep(1500);
  ok(!!w2, '分区建好以后接着问小节名字', String(w2));
  ok(JSON.stringify(await kids('笔记本/空笔记本')) === '["第一部分"]' && JSON.stringify(await kids('笔记本/空笔记本/第一部分')) === '["1.1"]',
    '有了 空笔记本/第一部分/1.1，没有"新分区 1""新小节 1"', JSON.stringify([await kids('笔记本/空笔记本'), await kids('笔记本/空笔记本/第一部分')]));
  shot('6b-空笔记本-建好以后');

  // ---- 7. 正文右边空出来多少 ----
  await run(`await app.workspace.openLinkText('笔记本/测试笔记本/第一章/第二页.md', '', false); return 1`);
  await sleep(1500);
  const measure = (label) => run(`const leaf = app.workspace.activeLeaf; const el = leaf.view.containerEl;
    const box = el.querySelector('.view-content').getBoundingClientRect();
    const sizer = el.querySelector('.cm-sizer'), content = el.querySelector('.cm-content');
    const cr = content.getBoundingClientRect(); const cs = getComputedStyle(sizer);
    const lines = [...el.querySelectorAll('.cm-line')].map((l) => l.getBoundingClientRect().right);
    return { 样式: '${label}', 笔记区宽: Math.round(box.width), 左边空: Math.round(cr.left - box.left), 右边空: Math.round(box.right - cr.right),
      最长一行右边空: Math.round(box.right - Math.max(...lines)), sizer右内边距: cs.paddingRight, sizer左内边距: cs.paddingLeft, 窗口有旁注记号: el.classList.contains('onl-margin-note'),
      body上的样式: [...document.body.classList].filter((c) => /onl-(tufte|read|bodyw)/.test(c)).join(' '),
      谁在限宽: (() => { const out = []; for (let e = el.querySelector('.cm-line'); e && e !== el; e = e.parentElement) { const st = getComputedStyle(e); if (st.maxWidth !== 'none') out.push((e.className || e.tagName).toString().slice(0, 40) + '=' + st.maxWidth); } return out.join(' ; '); })(),
      file_line_width: getComputedStyle(el.querySelector('.cm-line')).getPropertyValue('--file-line-width') }`);
  const widths = [];
  for (const [label, toggle] of [['不开样式', ''], ['Tufte 样式', 'p.toggleTufte()'], ['阅读样式', 'p.toggleRead()']]) {
    if (toggle) { await run(`${P} await ${toggle}; return 1`); await sleep(2500); }
    for (const w of [900, 1020]) {
      await run(`window.electron.remote.getCurrentWindow().setBounds({ x: 0, y: 40, width: ${w}, height: 650 }); return 1`);
      await sleep(1500);
      const m = await measure(label);
      m.窗口宽 = w;
      widths.push(m);
      shot(`7-右边留白-${label}-${w}`);
    }
  }
  fs.writeFileSync(out + '/右边留白.json', JSON.stringify(widths, null, 1));
  for (const m of widths) ok(m.最长一行右边空 - m.左边空 <= 30, `没有旁注时字铺到右边（${m.样式}，窗口 ${m.窗口宽}）`, `左边空 ${m.左边空}，最长一行右边空 ${m.最长一行右边空}`);
  console.log('右边留白：', JSON.stringify(widths, null, 1));
  await run(`${P} if (p.settings.read.on) await p.toggleRead(); if (p.settings.tufte.on) await p.toggleTufte(); window.electron.remote.getCurrentWindow().setBounds({ x: 0, y: 40, width: 900, height: 650 }); return 1`);
  await sleep(1500);

  // ---- 8. 把右栏的"第二页"拖到窗口外面 ----
  await run(`await app.workspace.openLinkText('笔记本/测试笔记本/第一章/第一页.md', '', false); app.workspace.rightSplit.expand(); return 1`);
  await sleep(2500);
  shot('8-拖之前-右栏打开');
  const item = await run(`const it = [...document.querySelectorAll('.onl-page-item')].find((x) => x.textContent.includes('第二页'));
    if (!it) return null; const r = it.getBoundingClientRect(); if (!r.width) return null;
    return { x: window.screenX + r.left + r.width / 2, y: window.screenY + (window.outerHeight - window.innerHeight) + r.top + r.height / 2 }`);
  ok(!!item, '右栏里看得见"第二页"', JSON.stringify(item));
  const popouts = () => run(`return app.workspace.floatingSplit ? app.workspace.floatingSplit.children.length : 0`);
  const before = await popouts();
  if (item) {
    // 真的鼠标：按住"第二页"，拖到窗口右边外面（屏幕 1150, 300）松手
    try { execFileSync(process.env.QUARTZ_PY, [__dirname + '/drag.py', String(item.x), String(item.y), '1150', '300'], { stdio: 'inherit' }); } catch (e) { console.log('真的鼠标拖不了：', e.message); }
    await sleep(3000);
    for (let i = 1; i <= 6; i++) { shot('8-拖出便笺-帧' + i); await sleep(400); }
    let opened = (await popouts()) > before;
    if (!opened) {
      console.log('真的鼠标拖完没开出便笺，改用拖动结束事件检查同样的逻辑');
      await run(`const it = [...document.querySelectorAll('.onl-page-item')].find((x) => x.textContent.includes('第二页'));
        it.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: new DataTransfer() }));
        it.dispatchEvent(new DragEvent('dragend', { bubbles: true, screenX: 1150, screenY: 300 })); return 1`);
      await sleep(3000);
      for (let i = 1; i <= 6; i++) { shot('8-拖动结束事件-便笺-帧' + i); await sleep(400); }
      opened = (await popouts()) > before;
      ok(opened, '（拖动结束事件）松手在窗口外面 → 开出一张便笺');
    } else ok(true, '真的鼠标把"第二页"拖到窗口外面 → 开出一张便笺');
    const card = await run(`let info = null; app.workspace.iterateAllLeaves((l) => { const w = l.getContainer().win; if (w !== window && l.view.file) info = { file: l.view.file.path, sticky: w.document.body.classList.contains('onl-sticky'), x: w.screenX, y: w.screenY, w: w.outerWidth, h: w.outerHeight }; }); return info`);
    ok(card && card.file.endsWith('第二页.md') && card.sticky, '便笺里是"第二页"，样子是便笺', JSON.stringify(card));
  }

  fs.writeFileSync(out + '/网页报错.txt', errors.join('\n') || '（没有）');
  const bad = errors.filter((x) => /onenote-layout|plugin:onenote/.test(x));
  ok(!bad.length, '插件没有报错或警告', bad.slice(0, 5).join(' | '));
  fs.writeFileSync(out + '/结果.txt', results.join('\n') + '\n');
  ws.close();
  process.exit(results.some((r) => r.startsWith('没通过')) ? 1 : 0);
})();
