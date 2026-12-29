// 在 Mac 测试机上把全局搜索的各种用法都点一遍，看每次是不是一次就停在该停的地方
// 用法：node search_cases.js 输出文件夹
// Obsidian 以 --remote-debugging-port=9222 启动，本脚本通过 Chrome 调试协议操作它
// 测试库里（search_cases.sh 建的）：
//   笔记本/测试笔记本/第一章/长笔记.md：600 行
//     第 200 行和第 500 行（从 0 数）都是"重复行丙"；第 300 行是"## 目标标题乙"；第 450 行是"这里是要找的目标词甲"
//   笔记本/测试笔记本/第一章/另一页.md：短笔记
// 每一项先打开另一页（这样再打开长笔记时会触发"翻回上次看到的地方"），插件记着长笔记"上次看到第 50 行"
// 每一项做 3 次；结果写进 搜索各种用法-结果.txt
const { execSync } = require('child_process');
const fs = require('fs');
const WebSocket = require('ws');
const [out] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (name) => execSync(`screencapture -x "${out}/${name}.png"`);
const lines = [];
const log = (s) => { lines.push(s); console.log(s); };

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
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push('error：' + d.params.args.map((a) => a.value ?? a.description).join(' '));
  });
  const send = (method, params = {}) => new Promise((r) => { const id = ++n; wait[id] = r; ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) return '出错：' + r.result.exceptionDetails.exception?.description;
    return r.result?.result?.value;
  };
  const mouse = (type, x, y, button = 'none', buttons = 0, clickCount = 0) => send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount });
  const key = async (k, code, vk) => { await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }); };
  await send('Runtime.enable');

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
  const VIEW = `let v = null; app.workspace.iterateAllLeaves((l) => { if (!v && l.view.file && l.view.file.path === '${LONG}' && l.view.editor) v = l.view; });`;
  const open = (path) => run(`${P} await p.openPage(app.vault.getAbstractFileByPath('${path}')); return 1`);
  const seedPos = () => run(`${P} p.settings.readPos = p.settings.readPos || {}; p.settings.readPos['${LONG}'] = { scroll: 50, t: Date.now() }; return 1`);

  // 长笔记现在的样子
  //   编辑模式：光标那一行的文字、它是第几行、在不在窗口里看得见、屏幕最上面是第几行
  //   阅读模式：含 text 的那一段在不在窗口里看得见、屏幕最上面是第几行
  const state = (text) => run(`${VIEW}
    if (!v) return { open: false };
    const top = Math.round(v.getEphemeralState().scroll || 0);
    if (v.getMode() !== 'source') {
      const sc = v.previewMode.containerEl.querySelector('.markdown-preview-view');
      // 量那几个字本身（测试笔记的行之间没有空行，阅读模式里 600 行是一整段，量整段永远超出窗口）
      const tw = document.createTreeWalker(sc, NodeFilter.SHOW_TEXT); let node, r = null;
      while ((node = tw.nextNode())) { const at = node.data.indexOf(${JSON.stringify(text)}); if (at >= 0) { const rg = document.createRange(); rg.setStart(node, at); rg.setEnd(node, at + ${JSON.stringify(text)}.length); r = rg.getBoundingClientRect(); if (r.height) break; } }
      const box = sc.getBoundingClientRect();
      return { open: true, mode: 'preview', top, visible: !!r && r.top >= box.top && r.bottom <= box.bottom };
    }
    const cm = v.editor.cm; const cur = v.editor.getCursor().line; const c = cm.coordsAtPos(cm.state.doc.line(cur + 1).from); const box = cm.scrollDOM.getBoundingClientRect();
    return { open: true, mode: 'source', top, line: cur, text: v.editor.getLine(cur), visible: !!c && c.top >= box.top && c.bottom <= box.bottom };`);

  // 打开搜索窗口、输入 q、等结果出来；返回所有能选的结果行的文字
  const search = async (q) => {
    await run(`const b = document.querySelector('.workspace-leaf.mod-active .onl-tool-search') || document.querySelector('.onl-tool-search'); b.click(); return !!b`);
    await sleep(600);
    await run(`const i = document.querySelector('.onl-search-input'); i.focus(); i.select(); return 1`);
    await send('Input.insertText', { text: q }); await sleep(200);
    // 上次搜的就是这个词 → 打开时结果已经列着了，再按回车会直接跳走；没列着才按
    if (!(await run(`return document.querySelectorAll('.onl-search-item').length`))) await key('Enter', 'Enter', 13);
    await sleep(1500);
    return run(`return [...document.querySelectorAll('.onl-search-item')].map((x) => x.textContent)`);
  };
  // 用真的鼠标按下第 k 条（k 从 0 数，只数文字里有 must 的结果行）
  const clickRow = async (must, k = 0, group = null) => {
    const row = await run(`const gs = [...document.querySelectorAll('.onl-search-group')].filter((g) => ${group ? `g.querySelector('.onl-search-group-title').textContent.startsWith(${JSON.stringify(group)})` : 'true'});
      const rows = gs.flatMap((g) => [...g.querySelectorAll('.onl-search-item')]).filter((x) => x.textContent.includes(${JSON.stringify(must)}) && !x.classList.contains('onl-search-file'));
      const r = rows[${k}]; if (!r) return null; r.scrollIntoView({ block: 'nearest' }); const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }`);
    if (!row) return false;
    await mouse('mouseMoved', row.x, row.y);
    await mouse('mousePressed', row.x, row.y, 'left', 1, 1);
    await mouse('mouseReleased', row.x, row.y, 'left', 0, 1);
    return true;
  };
  // 每 0.5 秒看一次，看 3 秒；返回最后的样子和过程
  const watch = async (text) => {
    const trace = [];
    let s = null;
    for (let t = 0; t < 6; t++) { await sleep(500); s = await state(text); trace.push(s.mode === 'preview' ? `屏顶${s.top}/${s.visible ? '看得见' : '看不见'}` : `光标${s.line}行/屏顶${s.top}/${s.visible ? '看得见' : '看不见'}`); }
    return { s, trace: trace.join('，') };
  };
  const counts = {};
  const record = (name, k, pass, detail) => {
    counts[name] = counts[name] || [0, 0]; counts[name][1]++; if (pass) counts[name][0]++;
    log(`${name} 第 ${k} 次：${pass ? '对' : '不对'}  ${detail}`);
    if (!pass) shot(`${name}-第${k}次`);
  };

  // 一项：先开另一页（或者 setup 自己准备），搜 q，点 must 那一条，检查 check(state)
  const item = async (name, q, must, k, check, opts = {}) => {
    for (let t = 1; t <= 3; t++) {
      await seedPos();
      if (opts.setup) await opts.setup(); else { await open(OTHER); await sleep(1200); }
      const rows = await search(q);
      let ok;
      if (opts.keys != null) {
        const sel = () => run(`return (document.querySelector('.onl-search-item.is-selected') || {}).textContent || '（没有选中的）'`);
        await run(`window._onlKeys = []; document.querySelector('.onl-search-input').addEventListener('keydown', (e) => window._onlKeys.push(e.key + (e.defaultPrevented ? '(已被拦)' : '')), true); return 1`);
        const seen = [await sel()];
        for (let i = 0; i < opts.keys; i++) { await key('ArrowDown', 'ArrowDown', 40); await sleep(150); seen.push(await sel()); }
        log(`  ${name} 第 ${t} 次：选中的依次是 ${JSON.stringify(seen)}；搜索框收到的键 ${JSON.stringify(await run('return window._onlKeys'))}`);
        await key('Enter', 'Enter', 13);
        ok = true;
      } else if (opts.hover) {
        // 鼠标移到第 k 条上（动两下，像人一样），不点，按回车
        const row = await run(`const rows = [...document.querySelectorAll('.onl-search-item')].filter((x) => x.textContent.includes(${JSON.stringify(must)}) && !x.classList.contains('onl-search-file'));
          const r = rows[${k}]; if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }`);
        ok = !!row;
        if (row) { await mouse('mouseMoved', row.x - 6, row.y); await sleep(100); await mouse('mouseMoved', row.x, row.y); await sleep(200); await key('Enter', 'Enter', 13); }
      } else ok = await clickRow(must, k, opts.group);
      if (!ok) { record(name, t, false, '结果里没有这一条：' + JSON.stringify(rows)); await key('Escape', 'Escape', 27); continue; }
      const { s, trace } = await watch(opts.previewText || must);
      record(name, t, check(s), trace + (s.text != null ? `；光标那一行"${s.text}"` : ''));
    }
  };
  const onTarget = (text, line) => (s) => s.open && s.visible && (s.mode === 'preview' || (s.text.includes(text) && (line == null || Math.abs(s.line - line) <= 4)));

  // 先让插件知道长笔记，记下位置
  await open(LONG); await sleep(2000);

  await item('正文结果', '目标词甲', '目标词甲', 0, onTarget('目标词甲', 450));
  await item('标题结果', '目标标题乙', '目标标题乙', 0, onTarget('目标标题乙', 300), { group: '标题' });
  await item('同一句出现两次-点第二处', '重复行丙', '重复行丙', 1, onTarget('重复行丙', 500));
  await item('同一句出现两次-点第一处', '重复行丙', '重复行丙', 0, onTarget('重复行丙', 200));
  // 键盘：列表是 页名"长笔记"那一行、第 200 行、第 500 行 → 按 2 次↓选到第 500 行，回车
  await item('键盘上下选再回车', '重复行丙', '重复行丙', 0, onTarget('重复行丙', 500), { keys: 1 });
  await item('鼠标移到第二处再回车', '重复行丙', '重复行丙', 1, onTarget('重复行丙', 500), { hover: true });
  await item('笔记已经开着时点结果', '目标词甲', '目标词甲', 0, onTarget('目标词甲', 450), {
    setup: async () => { await open(LONG); await sleep(800); await run(`${VIEW} v.setEphemeralState({ scroll: 10 }); return 1`); await sleep(800); },
  });
  // 点页名：应该回到上次看到的地方（第 50 行）
  for (let t = 1; t <= 3; t++) {
    await seedPos(); await open(OTHER); await sleep(1200);
    await search('长笔记');
    const ok = await clickRow('长笔记', 0, '页');
    const { s, trace } = await watch('');
    record('点页名回到上次看到的地方', t, ok && s.open && Math.abs(s.top - 50) <= 2, trace);
  }
  // 阅读模式
  await run(`app.vault.setConfig('defaultViewMode', 'preview'); let v = null; app.workspace.iterateAllLeaves((l) => { if (l.view.file && l.view.file.path === '${LONG}') l.setViewState({ ...l.getViewState(), state: { ...l.getViewState().state, mode: 'preview' } }); }); return 1`);
  await item('阅读模式-正文结果', '目标词甲', '目标词甲', 0, onTarget('目标词甲'));
  await item('阅读模式-标题结果', '目标标题乙', '目标标题乙', 0, onTarget('目标标题乙'), { group: '标题' });
  await run(`app.vault.setConfig('defaultViewMode', 'source'); app.workspace.iterateAllLeaves((l) => { if (l.view.getMode && l.view.getMode() !== 'source') l.setViewState({ ...l.getViewState(), state: { ...l.getViewState().state, mode: 'source' } }); }); return 1`);
  await sleep(1000);
  // 阅读样式（会给笔记写 cover 属性，开头多出几行）
  log('打开阅读样式：' + (await run(`${P} p.toggleRead(); await new Promise((r) => setTimeout(r, 1500)); return p.settings.read.on`)));
  await item('阅读样式-正文结果', '目标词甲', '目标词甲', 0, onTarget('目标词甲'));
  log('长笔记开头：' + JSON.stringify(await run(`return (await app.vault.read(app.vault.getAbstractFileByPath('${LONG}'))).split('\\n').slice(0, 5)`)));
  await item('阅读样式-同一句出现两次-点第二处', '重复行丙', '重复行丙', 1, (s) => onTarget('重复行丙')(s) && s.line > 400);
  log('关掉阅读样式：' + (await run(`${P} p.toggleRead(); await new Promise((r) => setTimeout(r, 1000)); return p.settings.read.on`)));
  // Tufte
  log('打开 Tufte：' + (await run(`${P} await p.toggleTufte(); await new Promise((r) => setTimeout(r, 1500)); return p.settings.tufte.on`)));
  await item('Tufte-正文结果', '目标词甲', '目标词甲', 0, onTarget('目标词甲'));
  await item('Tufte-标题结果', '目标标题乙', '目标标题乙', 0, onTarget('目标标题乙'), { group: '标题' });

  log('关掉 Tufte：' + (await run(`${P} await p.toggleTufte(); return p.settings.tufte.on`)));
  await sleep(1000);

  // ---- 加了格式的字、链接显示名 ----
  const FMT = '笔记本/测试笔记本/第一章/格式页.md';
  const fmtState = () => run(`let v = null; app.workspace.iterateAllLeaves((l) => { if (!v && l.view.file && l.view.file.path === '${FMT}' && l.view.editor) v = l.view; });
    if (!v) return null; return { line: v.editor.getCursor().line, sel: v.editor.getSelection() }`);
  for (const [name, q, line, sel] of [['加粗夹在中间的字', '重要性采样', 20, '重要性**采样'], ['链接的显示名', '近端策略优化', 30, '近端策略优化']]) {
    for (let t = 1; t <= 3; t++) {
      await open(OTHER); await sleep(1200);
      const rows = await search(q);
      const ok = await clickRow(q, 0);
      await sleep(2500);
      const st = await fmtState();
      record(name, t, ok && st && st.line === line && st.sel === sel, `结果 ${JSON.stringify(rows)}；跳过去以后 ${JSON.stringify(st)}`);
    }
  }

  // ---- 一页 12 处：先列 5 处 + "还有 7 处"；点它 → 12 处都列出来、窗口不关；再点第 10 处 → 跳到第 10 处 ----
  for (let t = 1; t <= 3; t++) {
    await open(OTHER); await sleep(1200);
    await search('多处词丁');
    const before = await run(`return { hits: document.querySelectorAll('.onl-search-item.onl-search-hit:not(.onl-search-more)').length, more: [...document.querySelectorAll('.onl-search-more')].map((x) => x.textContent), title: [...document.querySelectorAll('.onl-search-group-title')].map((x) => x.textContent) }`);
    const ok1 = await clickRow('还有', 0);
    await sleep(600);
    const after = await run(`return { open: !!document.querySelector('.onl-search-modal'), hits: document.querySelectorAll('.onl-search-item.onl-search-hit:not(.onl-search-more)').length, more: document.querySelectorAll('.onl-search-more').length }`);
    if (t === 1) shot('一页12处-展开后');
    const ok2 = await clickRow('第 10 处', 0);
    await sleep(2500);
    const st = await fmtState();
    record('一页12处-展开再点第10处', t, ok1 && ok2 && before.hits === 5 && before.more[0] === '还有 7 处' && after.open && after.hits === 12 && after.more === 0 && st && st.line === 53,
      `展开前 ${JSON.stringify(before)}；展开后 ${JSON.stringify(after)}；跳过去以后 ${JSON.stringify(st)}`);
  }
  // 键盘：↓ 选到"还有 7 处"再回车 → 也是展开、窗口不关
  {
    await open(OTHER); await sleep(1200);
    await search('多处词丁');
    // 列表：页名一行、5 处、"还有 7 处"；一开始选中的是第 1 处 → 按 5 次 ↓
    for (let i = 0; i < 5; i++) { await key('ArrowDown', 'ArrowDown', 40); await sleep(100); }
    const selText = await run(`return (document.querySelector('.onl-search-item.is-selected') || {}).textContent`);
    await key('Enter', 'Enter', 13); await sleep(600);
    const after = await run(`return { open: !!document.querySelector('.onl-search-modal'), hits: document.querySelectorAll('.onl-search-item.onl-search-hit:not(.onl-search-more)').length, sel: (document.querySelector('.onl-search-item.is-selected') || {}).textContent }`);
    record('一页12处-键盘选"还有"再回车', 1, selText === '还有 7 处' && after.open && after.hits === 12, `回车前选中 ${JSON.stringify(selText)}；回车后 ${JSON.stringify(after)}`);
    await key('Escape', 'Escape', 27); await sleep(400);
  }
  // 超过 1000 处
  {
    await open(OTHER); await sleep(1200);
    await search('满额词戊');
    await sleep(1500);
    const info = await run(`return { title: [...document.querySelectorAll('.onl-search-group-title')].map((x) => x.textContent), note: [...document.querySelectorAll('.onl-search-note')].map((x) => x.textContent), more: [...document.querySelectorAll('.onl-search-more')].map((x) => x.textContent) }`);
    shot('超过1000处');
    record('超过1000处有提示', 1, info.title.some((x) => /正文\s+1000\+/.test(x)) && info.note.length === 1 && info.more[0] === '还有 995 处', JSON.stringify(info));
    await key('Escape', 'Escape', 27); await sleep(400);
  }

  // ---- 200 篇论文那么大的库：打字以后多久出正文结果 ----
  // 每篇约 800 行、4 万多字；"性能测试词己"只在第 200 篇第 700 行，"性能测试词庚"只在第 100 篇第 300 行
  log('建 200 篇论文：' + (await run(`await app.vault.createFolder('笔记本/论文库').catch(() => {}); await app.vault.createFolder('笔记本/论文库/第一章').catch(() => {});
    const body = (k) => { const r = []; for (let i = 0; i < 800; i++) r.push('第 ' + k + ' 篇第 ' + i + ' 行，这是一段翻译好的论文正文，讲强化学习和大模型后训练。'); if (k === 200) r[700] = '性能测试词己'; if (k === 100) r[300] = '性能测试词庚'; return r.join('\\n'); };
    for (let k = 1; k <= 200; k++) await app.vault.create('笔记本/论文库/第一章/论文' + String(k).padStart(3, '0') + '.md', body(k));
    const f = app.vault.getAbstractFileByPath('笔记本/论文库/第一章/论文001.md'); return (await app.vault.read(f)).length + ' 个字一篇'`)));
  await sleep(4000);
  const timeIt = async (q, label) => {
    await open(OTHER); await sleep(1200);
    await run(`const b = document.querySelector('.onl-tool-search'); b.click(); return 1`);
    await sleep(600);
    await run(`const i = document.querySelector('.onl-search-input'); i.focus(); i.select(); return 1`);
    const t0 = Date.now();
    await send('Input.insertText', { text: q }); await sleep(30); await key('Enter', 'Enter', 13);
    let ms = -1;
    for (let i = 0; i < 600; i++) {
      // 等到正文那一组出来、而且标出来的是这次搜的词（搜索窗口刚打开时显示的是上一次搜的字的结果，不算）
      const done = await run(`return [...document.querySelectorAll('.onl-search-group-title')].some((x) => x.textContent.startsWith('正文')) && [...document.querySelectorAll('.onl-search-item mark')].some((x) => x.textContent === ${JSON.stringify(q)})`);
      if (done) { ms = Date.now() - t0; break; }
      await sleep(50);
    }
    const n = await run(`return [...document.querySelectorAll('.onl-search-group-title')].map((x) => x.textContent)`);
    log(`${label}：打字以后 ${ms} 毫秒出正文结果（含搜索框停 120 毫秒再搜）；${JSON.stringify(n)}`);
    await key('Escape', 'Escape', 27); await sleep(400);
    return ms;
  };
  await timeIt('性能测试词己', '第一次搜（文件还没读过）');
  await timeIt('性能测试词庚', '第二次搜（文件读过一次）');
  await timeIt('性能测试词己', '第三次搜');
  await timeIt('这是一段', '搜一个每篇都有的词');

  log('');
  for (const [k, [a, b]] of Object.entries(counts)) log(`${k}：${a}/${b} 次对`);
  fs.writeFileSync(out + '/网页报错.txt', errors.join('\n') || '（没有）');
  log('网页报错：' + (errors.filter((x) => /onenote/.test(x)).slice(0, 5).join(' | ') || '没有插件的报错'));
  fs.writeFileSync(`${out}/搜索各种用法-结果.txt`, lines.join('\n') + '\n');
  ws.close();
  process.exit(0);
})();
