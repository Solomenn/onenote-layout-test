// Game Life：从 onenote-layout 插件 1.30.46 的 plugin/main.js 原样搬出来的主页代码
//   主页、单看一天的窗口、专注计时、随记、设置弹窗、主题和皮肤：原来插件里的同一段代码，一行没改
//   GameLifePlugin：原来插件主类里 Game Life 用到的方法，原样搬进来；和笔记本有关的 5 个方法换成了简单版本（见类开头）
//   Obsidian 自己的东西（App、Menu、Modal、Setting、setIcon、moment……）由 shim.js 提供

// ---------- 下面两段也是从插件原样搬来的：便笺的 7 种颜色（main.js 开头）、音效 DeskSound ----------
// Windows 便笺的 7 种颜色，顺序和便笺菜单一样：swatch 是菜单里的色块，paper 是纸，bar 是上栏，ink 是字，icon 是上栏图标
const STICKY_COLORS = [
  { swatch: '#FFE66E', paper: '#FFF7D1', bar: '#FFF2AB', ink: '#333333', icon: 'rgba(0, 0, 0, 0.6)' },
  { swatch: '#A1EF9B', paper: '#E4F9E0', bar: '#CBF1C4', ink: '#333333', icon: 'rgba(0, 0, 0, 0.6)' },
  { swatch: '#FFAFDF', paper: '#FFE4F1', bar: '#FFCCE5', ink: '#333333', icon: 'rgba(0, 0, 0, 0.6)' },
  { swatch: '#D7AFFF', paper: '#F2E6FF', bar: '#E7CFFF', ink: '#333333', icon: 'rgba(0, 0, 0, 0.6)' },
  { swatch: '#9EDFFF', paper: '#E2F1FF', bar: '#CDE9FF', ink: '#333333', icon: 'rgba(0, 0, 0, 0.6)' },
  { swatch: '#E0E0E0', paper: '#F3F2F1', bar: '#E0E0E0', ink: '#333333', icon: 'rgba(0, 0, 0, 0.6)' },
  { swatch: '#767676', paper: '#696969', bar: '#5B5B5B', ink: '#FFFFFF', icon: 'rgba(255, 255, 255, 0.8)' },
];

// ---- 音效（从纸桌 paper-desk 搬来：录好的音效来自 sasshi，AGPL-3.0，见 third-party/paper-desk-sasshi-sounds-LICENSE.txt）----
// 录好的音效放在插件文件夹的 sounds/ 里，sounds/manifest.json 写着每种声音有哪几段（take）、每段的音量修正 gainDb、从第几秒开始 lead、放多久 duration
// play(kind)：kind 是 manifest 里的名字（tab 按键、pageTurn 翻页、coverOpen / coverClose 书封开合、pickUp 拿起、paperRustle 纸张沙沙、cardUnfold 卡片展开…），
//   每次随机挑一段，音高随机差一点点，听着不机械；60 毫秒内同一种只响一声
// impact(material, strength)：东西落下，material 是 card 或 paper，strength 0–1 越大越重（分轻、中、重三档）
// tick(kind)：刻度尺的"咔哒"（现场算出来的，照纸桌切换页面那条刻度尺）：line 一格一格、month 跨大格、travel 快速滑过
// type()：打字声（照听雨来信）
// 设置里 soundOn 关了 → 都不响；typeSound 只管打字声
// 例：点计时器的"开始" → play('tab')，响一声按键；左栏点开一页 → play('pageTurn')，响一声翻页
// 音效分成这几类，每类一根音量条（插件设置里），0 就是这一类不响；master 是总音量
// 例：觉得翻页太吵 → 把"换页"拖到 0，换页就不响了，换小节、换分区照响
const SOUND_CATS = [
  ['master', '总音量', 60], ['button', '按键（计时器的按钮、每日 / 每周 / 每月）', 70],
  ['page', '换页', 0], ['sub', '换小节（点正文上方的标签）', 60], ['section', '换分区（点左栏的分区）', 60],
  ['cover', '笔记本展开、收起', 60], ['drag', '拖卡片（拿起、放下）', 60], ['paper', '纸张（记随记、展开随记、便笺菜单）', 60],
  ['tick', '刻度咔哒（拖音量条）', 50], ['type', '打字声', 60],
];
const SOUND_VOL_DEFAULTS = Object.fromEntries(SOUND_CATS.map(([k, , v]) => [k, v]));
// 每种声音默认属于哪一类（翻页那几种由 flip 按换页 / 换小节 / 换分区另外指定）
const SOUND_KIND_CAT = { tab: 'button', pageTurn: 'page', pageLand: 'page', coverOpen: 'cover', coverClose: 'cover', pickUp: 'drag', paperRustle: 'paper', cardUnfold: 'paper', drop: 'paper' };

class DeskSound {
  constructor(plugin) { this.p = plugin; this.ac = null; this.buffers = new Map(); this.loading = new Map(); this.last = {}; this.man = null; this.clicks = {}; }
  get dir() { return `${this.p.manifest.dir}/sounds/`; }
  ctx() {
    if (!this.ac) {
      const C = window.AudioContext || window.webkitAudioContext; if (!C) return null;
      this.ac = new C(); this.master = this.ac.createGain();
      // 出去之前把 5000 赫兹以上的高音压低 6 分贝，听着不扎耳朵
      this.soft = this.ac.createBiquadFilter(); this.soft.type = 'highshelf'; this.soft.frequency.value = 5000; this.soft.gain.value = -6;
      this.master.connect(this.soft); this.soft.connect(this.ac.destination);
    }
    if (this.ac.state === 'suspended') this.ac.resume().catch(() => {});
    return this.ac;
  }
  // cat 这一类现在的音量倍数（0–1）：这一类的音量 × 总音量
  // 例：总音量 60、换小节 60 → 0.36
  vol(cat) {
    const v = Object.assign({}, SOUND_VOL_DEFAULTS, this.p.settings.soundVol || {});
    return (v.master / 100) * ((cat ? v[cat] : 100) / 100);
  }
  manifest() {
    if (!this.man) this.man = this.p.app.vault.adapter.read(this.dir + 'manifest.json').then((t) => JSON.parse(t)).catch(() => null);
    return this.man;
  }
  buffer(file) {
    if (this.buffers.has(file)) return Promise.resolve(this.buffers.get(file));
    if (this.loading.has(file)) return this.loading.get(file);
    const pr = this.p.app.vault.adapter.readBinary(this.dir + file)
      .then((a) => new Promise((res, rej) => { const c = this.ctx(); if (!c) return rej(new Error('no audio')); c.decodeAudioData(a, res, rej); }))
      .then((b) => { this.buffers.set(file, b); return b; })
      .catch(() => null).finally(() => this.loading.delete(file));
    this.loading.set(file, pr); return pr;
  }
  takes(m, kind) {
    if (!m) return null;
    if (kind.startsWith('impact.')) { const [, mat, f] = kind.split('.'); return m.impacts && m.impacts[mat] && m.impacts[mat][f]; }
    return m.sounds && m.sounds[kind];
  }
  // o.vol 音量倍数，o.rate 快慢，o.gap 同一种声音最少隔多少毫秒，o.pan 左右（−1 最左、1 最右），o.delay 晚几秒再响
  play(kind, o = {}) {
    if (!this.p.settings.soundOn) return;
    const cat = o.cat || SOUND_KIND_CAT[kind] || (kind.startsWith('impact.') ? 'drag' : null);
    const cv = this.vol(cat); if (cv <= 0) return;
    const c = this.ctx(); if (!c) return;
    const now = performance.now();
    if (this.last[kind] && now - this.last[kind] < (o.gap || 60)) return;
    this.last[kind] = now;
    this.manifest().then((m) => {
      const list = this.takes(m, kind); if (!list || !list.length) return;
      const t = list[Math.floor(Math.random() * list.length)];
      this.buffer(t.file).then((b) => {
        if (!b) return;
        const src = c.createBufferSource(), g = c.createGain();
        src.buffer = b;
        src.playbackRate.value = (o.rate || 1) * (1 + (Math.random() - 0.5) * 0.06);
        g.gain.value = Math.pow(10, (t.gainDb || 0) / 20) * (o.vol == null ? 1 : o.vol) * cv;
        let out = g;
        if (o.pan && c.createStereoPanner) { const pn = c.createStereoPanner(); pn.pan.value = Math.max(-1, Math.min(1, o.pan)); g.connect(pn); out = pn; }
        src.connect(g); out.connect(this.master);
        src.start(c.currentTime + (o.delay || 0), t.lead || 0, (t.duration || b.duration) + 0.05);
      });
    });
  }
  // 翻页一类的组合声（照 sasshi：每次翻页先"翻起来"pageTurn，纸落平时再一声 pageLand；往后翻偏右、往前翻偏左）
  // kind：'page' 换页 / 'sub' 换小节（点正文上方的彩色标签）/ 'section' 换分区（点左栏的分区）
  // dir：1 往后翻（下一页那边），−1 往前翻；jump：跳过了几页
  //   page：翻页 + 约 0.26 秒后落平；跳过 3 页以上 → 先连着几声轻翻页（像拇指拨过一叠纸），再落平
  //   sub：一声按键 + 紧跟一声落平，像拨一下隔页标签
  //   section：一声按键 + 快速拨过三四张 + 落平，比换页厚重
  // 例：从第 2 页点到第 7 页 → 4 声很轻的翻页、每声隔 60 毫秒左右，然后一声落平，声音都偏右
  flip(kind = 'page', dir = 1, jump = 1) {
    if (!this.p.settings.soundOn) return;
    const pan = dir >= 0 ? 1 : -1, r = () => Math.random();
    // 每一声都是单独排好时间的，不走 60 毫秒防连响
    const go = (k, o) => this.play(k, Object.assign({ gap: 0, cat: kind }, o));
    if (kind === 'sub') {
      go('tab', { vol: 0.75 });
      go('pageLand', { vol: 0.45, pan: 0.3 * pan, delay: 0.07 + r() * 0.03 });
      return;
    }
    let t = 0;
    if (kind === 'section') { go('tab', { vol: 0.7 }); t = 0.05; }
    const n = kind === 'section' ? 3 + Math.floor(r() * 2) : jump >= 3 ? Math.min(5, jump - 1) : 0;
    for (let i = 0; i < n; i++) { go('pageTurn', { vol: 0.2 + r() * 0.08, rate: 1.15 + r() * 0.15, pan: 0.15 * pan, delay: t }); t += 0.05 + r() * 0.03; }
    if (!n) { go('pageTurn', { vol: 0.45, pan: 0.15 * pan, delay: t }); t += 0.24 + r() * 0.05; } else t += 0.12;
    go('pageLand', { vol: 0.5, pan: 0.4 * pan, delay: t });
  }
  impact(material, strength) {
    const f = strength > 0.66 ? 'hard' : strength > 0.3 ? 'medium' : 'soft';
    this.play(`impact.${material}.${f}`, { vol: 0.55 + strength * 0.45, gap: 40 });
  }
  // 刻度咔哒：一小段噪声过高通滤波，再加两个很快消失的高音，听着像金属簧片拨过一格
  tick(kind = 'line') {
    if (!this.p.settings.soundOn) return;
    const cv = this.vol('tick'); if (cv <= 0) return;
    const c = this.ctx(); if (!c || c.state !== 'running') return;
    const K = { line: [1, 1, 1], month: [0.88, 1.2, 1.1], travel: [1.08, 0.8, 0.5] }[kind] || [1, 1, 1];
    if (kind !== 'travel' && c.currentTime < (this.tickAt || -1) + 0.06) return;
    this.tickAt = c.currentTime;
    if (!this.clicks[kind]) {
      const [pitch, decay] = K, sr = c.sampleRate, n = Math.round(sr * 0.04 * Math.max(1, decay)), out = new Float32Array(n);
      const w = 2 * Math.PI * 4000 * pitch / sr, cw = Math.cos(w), al = Math.sin(w) / 1.414;
      const b0 = (1 + cw) / 2, b1 = -(1 + cw), b2 = b0, a0 = 1 + al, a1 = -2 * cw, a2 = 1 - al;
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0, peak = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr, x = Math.random() * 2 - 1, y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
        x2 = x1; x1 = x; y2 = y1; y1 = y;
        let v = 0.5 * y * Math.exp(-t / (0.25 * decay / 1000)) * 3;
        v += 0.6 * Math.sin(2 * Math.PI * 5200 * pitch * t) * Math.exp(-t / (0.8 * decay / 1000));
        v += 0.4 * Math.sin(2 * Math.PI * 7400 * pitch * t) * Math.exp(-t / (0.5 * decay / 1000));
        out[i] = v * Math.min(1, t / 1e-4); peak = Math.max(peak, Math.abs(out[i]));
      }
      const fade = Math.round(sr * 0.005); for (let k = 0; k < fade; k++) out[n - 1 - k] *= k / fade;
      for (let i = 0; i < n; i++) out[i] /= peak || 1;
      const b = c.createBuffer(1, n, sr); b.getChannelData(0).set(out); this.clicks[kind] = b;
    }
    const src = c.createBufferSource(); src.buffer = this.clicks[kind]; src.playbackRate.value = 1 + (Math.random() - 0.5) * 0.04;
    const g = c.createGain(); g.gain.value = 0.2 * K[2] * cv; src.connect(g).connect(this.master); src.start();
  }
  // 打字声：一个很短的三角波，音高从 185–265 赫兹很快落到 55 赫兹（照听雨来信）
  type() {
    if (!this.p.settings.soundOn || !this.p.settings.typeSound) return;
    const cv = this.vol('type'); if (cv <= 0) return;
    const c = this.ctx(); if (!c) return;
    const t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.type = 'triangle'; o.frequency.setValueAtTime(185 + Math.random() * 80, t); o.frequency.exponentialRampToValueAtTime(55, t + 0.04);
    g.gain.setValueAtTime(0.065 * cv + 0.00011, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.07); o.onended = () => g.disconnect();
  }
  // 设置里拖某一类的音量条时放一声那一类的声音，边听边调（拖动过程中 0.25 秒最多一声）
  sample(cat) {
    const now = performance.now(); if (now - (this.sampleAt || 0) < 250) return; this.sampleAt = now;
    const on = this.p.settings.typeSound; this.p.settings.typeSound = true;
    ({ master: () => this.play('tab', { gap: 0 }), button: () => this.play('tab', { gap: 0 }), page: () => this.flip('page'), sub: () => this.flip('sub'), section: () => this.flip('section'),
      cover: () => this.play('coverOpen', { gap: 0 }), drag: () => this.impact('card', 0.45), paper: () => this.play('paperRustle', { gap: 0 }), tick: () => { this.tickAt = -1; this.tick('line'); }, type: () => this.type() })[cat]();
    this.p.settings.typeSound = on;
  }
  close() { try { this.ac && this.ac.close(); } catch (e) { /* 已经关了 */ } }
}

class NameModal extends Modal {
  constructor(app, title, value, onSubmit) {
    super(app);
    this.title = title; this.value = value; this.onSubmit = onSubmit;
  }
  onOpen() {
    this.titleEl.setText(this.title);
    const input = this.contentEl.createEl('input', { type: 'text', value: this.value, cls: 'onl-input' });
    input.select();
    const submit = () => {
      const v = input.value.trim().replace(/[\\/:*?"<>|]/g, '');
      if (!v) return;
      this.close();
      this.onSubmit(v);
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    new Setting(this.contentEl).addButton((b) => b.setButtonText('确定').setCta().onClick(submit));
  }
  onClose() { this.contentEl.empty(); }
}

// 确认窗口：显示 text，下面两个按钮"取消"和 yesText（不传就是红色的"删除"）；点了 yesText 才执行 onYes
// yesText 不是"删除"时（比如"改名"），按钮用普通的紫色，不用表示危险的红色
class ConfirmModal extends Modal {
  constructor(app, text, onYes, yesText) { super(app); this.text = text; this.onYes = onYes; this.yesText = yesText || '删除'; }
  onOpen() {
    this.contentEl.createEl('p', { text: this.text });
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText('取消').onClick(() => this.close()))
      .addButton((b) => {
        b.setButtonText(this.yesText).onClick(() => { this.close(); this.onYes(); });
        if (this.yesText === '删除') b.setWarning(); else b.setCta();
      });
  }
  onClose() { this.contentEl.empty(); }
}

// 管理自定义任务的窗口：每个任务一行，名字直接在框里改（按回车或点到别处就改好），右边垃圾桶删除（点了就删，不问）；
// 最下面一行写名字点"添加"新建一个（不绑定到计时上）
class CustomTaskModal extends Modal {
  constructor(app, plugin) { super(app); this.plugin = plugin; }
  onOpen() { this.titleEl.setText('自定义任务'); this.draw(); }
  draw() {
    const p = this.plugin, el = this.contentEl;
    el.empty();
    el.addClass('onl-ctask-modal');
    const list = p.gameConfig().focus.customTasks || [];
    if (!list.length) el.createDiv({ cls: 'onl-ctask-empty', text: '还没有自定义任务' });
    for (const name of list) {
      const min = p.focusMinutes(p.focusKey('', name));
      const row = new Setting(el).setClass('onl-ctask-row');
      row.addText((t) => {
        t.setValue(name);
        const done = () => { if (!p.renameCustomTask(name, t.getValue())) t.setValue(name); else this.draw(); };
        t.inputEl.addEventListener('change', done);
        t.inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') t.inputEl.blur(); if (e.key === 'Escape') { e.stopPropagation(); t.setValue(name); t.inputEl.blur(); } });
      });
      row.controlEl.createSpan({ cls: 'onl-ctask-min', text: min ? `已专注 ${gameMinText(min)}` : '' });
      row.addExtraButton((b) => b.setIcon('trash-2').setTooltip('删除').onClick(() => {
        p.deleteCustomTask(name); this.draw();
      }));
    }
    const add = new Setting(el).setClass('onl-ctask-add');
    let input;
    const submit = () => { const v = input.getValue().trim(); if (!v) return; p.askCustomTask(v, false); this.draw(); };
    add.addText((t) => { input = t; t.setPlaceholder('新任务的名字'); t.inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); }); });
    add.addButton((b) => b.setButtonText('添加').setCta().onClick(submit));
  }
  onClose() { this.contentEl.empty(); }
}

// 从一串目标里选一个：输入文字可以筛选；items 每个是 { label, folder }，选中后调用 onPick(选中的那一个)

// ---------- Game Life：插件自己画的主页 ----------
// 点左栏最上面的"Game Life"，中间打开这一页。从上到下四块，每一块右键 →"编辑…"弹出设置窗口：
//   1. 热力图（heat）：最近几周每天有几篇笔记
//   2. 数字（nums）：几个小方块，每块数一类笔记、算完成率或者今年过了多少
//   3. 日程日历（cal）：一周 7 天，每天列出日期是这一天的日程笔记；某一天点"＋"新建日程，卡片拖到别的一天改日期
//   4. 项目看板（board）：项目笔记按 status 分列；卡片拖到别的列改 status；列标题右键改名、换颜色、删除
// 点卡片的标题 → 笔记在一个浮在主页上面的窗口里打开，可以直接编辑，按 Esc 或点外面关掉
// 日程和项目是两类笔记：日程默认是 tags 含 schedule、日期写在 date 属性里、放在"日程"文件夹；
//   项目默认是 tags 含 project、按 status 分列、放在 project 文件夹
const GAME_VIEW = 'onenote-gamelife';

// 设置窗口里可以点的颜色
// 主页的颜色照用户给的参考图（灰蓝藏青为主）：
//   GAME_ACCENT 钢蓝：专注柱状图、进度条、热力图、日程卡片左边的竖条
//   GAME_ANKI 暗金：Anki 复习
//   橙色只留给计时器的太阳和开始按钮
// 两色在白卡片上用数据图配色检查脚本验过：对比度都 ≥ 3:1，两色差值 26.7，色弱时 22.2
const GAME_ACCENT = '#2f66a0';
const GAME_ANKI = '#b5893c';
// 计时器下面一排白噪音按钮：key 记进设置，ch 是按钮上的字，name 是鼠标停上去显示的全名（怎么合成的见 focusNoiseBuffer）
// 先开始、再深入：超过 5 分钟的专注，先只走 5 分钟（弧线走满一遍），到点庆祝一下，再接着走剩下的
const FOCUS_RAMP = 5 * 60000;
// 5 分钟到了的庆祝动画放多久（毫秒）：太阳一直一下一下地跳、往外冒光圈和火星，卡片整张发光
const FOCUS_CHEER_MS = 6000;
const FOCUS_NOISES = [
  { key: 'rain', ch: '雨', name: '雨声' }, { key: 'waves', ch: '浪', name: '海浪' }, { key: 'wind', ch: '风', name: '风声' },
  { key: 'falls', ch: '瀑', name: '瀑布' }, { key: 'fire', ch: '火', name: '篝火' }, { key: 'brain', ch: '脑', name: '脑波（双耳节拍，要戴耳机）' },
];

const GAME_COLORS = [
  { name: '紫色', hex: '#8b5cf6' }, { name: '蓝色', hex: '#3b82f6' }, { name: '青色', hex: '#14b8a6' },
  { name: '绿色', hex: '#22a35a' }, { name: '黄色', hex: '#d39b00' }, { name: '橙色', hex: '#f2610c' },
  { name: '红色', hex: '#e5484d' }, { name: '粉色', hex: '#e3418c' }, { name: '灰色', hex: '#8a8a8a' },
];

// 每一块的默认设置；照你原来 Home.components 的样子
const GAME_DEFAULTS = {
  // 随记（打开 Game Life 时的右栏）：folder 放在哪个文件夹，prop 用哪个属性记分类，groups 分类（从上到下），
  //   order 随记从上到下的顺序（笔记路径），collapsed 收起来的分类，last 上次记的是哪一类
  murmur: { folder: '随记', prop: '分类', groups: [], order: [], collapsed: {}, last: '' },
  // 最上面的横幅：一张宽图，贴着页面顶部、左右铺满；一行大字（标题）、一行小字（副标题）
  //   source：图从哪里来 —— 'unsplash' 每天从 Unsplash 取一张（要填 Access Key）、'folder' 每天从库里一个文件夹按顺序换一张、'image' 一直用同一张
  //   today：今天已经取好的那张（{ date, src, credit, link, page, query }），同一天不再重新取
  //   showTitle / showSub：显不显示标题、副标题（默认都显示）
  //   textPos：标题和副标题放在哪 —— 'below' 图下面（默认）、'top-left' 图上左上角、'bottom-left' 图上左下角、'center' 图上正中、'bottom-right' 图上右下角
  banner: {
    source: 'unsplash', key: '', query: 'landscape', folder: '', image: '', shift: 0,
    title: '在知识的宇宙里，没有一场偶遇是多余的', subtitle: 'Everything will eventually converge here.', today: null,
    showTitle: true, showSub: true, textPos: 'hero',
    greet: false,     // 标题按时间问候：true → 标题显示早上好 / 上午好 / 下午好 / 晚上好（标题框里另写的字接在后面）；false → 标题框里写什么显示什么
    tag: '',          // 横幅右上角一行字距很宽的小字（比如 STILLNESS · FOCUS · GROWTH）；空着就不显示
    // 摘句卡（白底，单独一块）：quotes 每条 { text 句子, from 出处, image 配图（库里路径或 https 链接，可以不填）}；qi 现在显示第几条；quoteLabel 卡片左上角的小字
    quotes: [], qi: 0, quoteLabel: '', showQuote: true,
    heroV: 1,         // 1 表示已经把以前的"标题放在图下面"换成了图上左边的大标题（只换一次，之后你改回来不会再换）
    saveFolder: '头图收藏',   // 右键横幅或笔记头图"另存这张图"存进这个文件夹（库里的路径，没有会新建）
  },
  // count：热力图数什么 —— 'edits' 每天编辑了几次（同一篇笔记 10 分钟内的多次保存算一次）、'notes' 每天有几篇笔记（按日期属性 dateProp 算哪一天）
  // 热力图：count 数什么（edits 编辑次数 / notes 笔记篇数）、tag 数哪些笔记、dateProp 按笔记篇数数时用哪个日期属性、view 看月还是看年
  heat: { tag: '', dateProp: 'createTime', count: 'edits', view: 'year' },
  nums: {
    tiles: [
      { kind: 'count', title: '进行中', tag: 'project', prop: 'status', value: 'DOING', color: '#e5484d' },
      { kind: 'ratio', title: '项目完成率', tag: 'project', prop: 'status', value: 'DONE', color: '#8b5cf6' },
      { kind: 'year', title: '今年过了', color: '#8b5cf6' },
      { kind: 'month', title: '这个月过了', color: '#8b5cf6' },
      { kind: 'week', title: '这周过了', color: '#8b5cf6' },
    ],
    periodV: 1,   // 1 表示已经给以前的设置补过"这个月过了""这周过了"两个方块（只补一次，你删掉以后不会再加回来）
  },
  // todayWidth：日历里今天那一栏再乘几倍宽（右键选倍数、设置里的滑块改）
  // colW：日历里周一到周日每一栏自己的宽度比（拖两栏中间的竖线时改，默认都是 1；没有这一项 → 都当 1）
  // 专注计时：durations 时长按钮（分钟），minutes 现在选的时长，range 柱状图按日、周还是月（'day' / 'week' / 'month'），task 绑定的方框任务（见 focusKey）
  // noises：选了哪几种白噪音（可以叠加，见 FOCUS_NOISES），noiseVol 总音量 0–100
  // afterRamp：先走的 5 分钟到了之后 —— 'auto' 庆祝一下，接着走剩下的；'ask' 庆祝一下，停下来，主按钮显示"再来 N 分钟"（N 是剩下的分钟数），点了才接着走
  focus: { title: '专注', durations: [15, 20, 25, 30, 45], minutes: 25, range: 'day', task: '', mode: 'task', expanded: false, theme: 'auto', color: '#8b5cf6', noises: [], noiseVol: 40, afterRamp: 'auto' },
  // 太阳：专注统计里的云台那一块（和专注时长分布分开的两块，看的是同一段时间，见 focusPeriod）
  suns: { title: '太阳' },
  // Anki：port 是 AnkiConnect 插件监听的端口（默认 8765）
  anki: { title: 'Anki 复习', port: 8765, color: '#3b82f6' },
  // 背诵：Anki 每天新学 + 复习满 50 张得一颗星星（摆在云台上，和太阳那一块一样）；range 看日 / 周 / 月 / 年，skyZoom 滚轮放大了几倍
  stars: { title: '背诵', range: 'day' },
  // 每日总结：以前"今日完成"的白板（.canvas 文件）放的文件夹；功能删掉了，这个文件夹还算 Game Life 的笔记本（isGameNotebook），免得已有的白板跑到正式笔记本里
  summary: { folder: '每日总结' },
  cal: { title: '日程', tag: 'schedule', dateProp: 'date', folder: '日程', color: '#8b5cf6', showTasks: true, todayWidth: 2 },
  board: {
    title: '项目', tag: 'project', prop: 'status', dateProp: 'createTime', folder: '项目',
    doneValue: 'DONE',    // 哪一列算完成：拖进这一列时记下 doneTime；这一列标题右边有归档按钮
    groups: [{ name: 'DONE', color: '#d39b00' }, { name: 'DOING', color: '#e5484d' }, { name: 'TO DO', color: '#8a8a8a' }],
    collapsed: {}, showDate: true, showChip: true, showTasks: true, color: '#8b5cf6',
    foldTodo: {},         // 卡片里"未完成"收起来了的项目：笔记路径 → true
    openDone: {},         // 卡片里"已完成"展开了的项目：笔记路径 → true
    newGroup: 'TO DO',    // 右上角"＋"新建的项目放进哪一列
    archive: '项目归档',   // 完成的项目归档到哪个笔记本（根文件夹下面的这个文件夹）；里面一年一个分区、一个月一个小节
    archivedFrom: {},     // 归档进去的项目原来在哪：归档后的笔记路径 → 归档前的笔记路径；右键"复原"时按它搬回去
  },
};

// 数字方块里"过了多少"的几种：kind → [名字, moment 里的时间单位]；这周从星期一算起（isoWeek）
const GAME_PERIODS = { year: ['今年', 'year'], month: ['这个月', 'month'], week: ['这周', 'isoWeek'] };


// 一个名字没有指定颜色时，按名字从颜色表里挑一种（同一个名字总是同一种颜色）
function gameAutoColor(name) {
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return GAME_COLORS[h % GAME_COLORS.length].hex;
}

// 颜色加透明度：'#8b5cf6' 和 0.2 → 'rgba(139, 92, 246, 0.2)'
function gameAlpha(hex, a) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

// 读一篇笔记的属性；没有属性 → 空对象
function gameFm(app, f) {
  const c = app.metadataCache.getFileCache(f);
  return (c && c.frontmatter) || {};
}

// 这篇笔记有没有 tag 这个标签（属性 tags 里的和正文里的 #标签 都算）；tag 是空的 → 都算有
// 例：tag = 'project'，笔记属性里 tags: [project] → true；tags: [project/sub] → 也算 true
function gameHasTag(app, f, tag) {
  if (!tag) return true;
  const c = app.metadataCache.getFileCache(f);
  if (!c) return false;
  const all = (getAllTags(c) || []).map((t) => t.replace(/^#/, '').toLowerCase());
  const want = tag.replace(/^#/, '').toLowerCase();
  return all.some((t) => t === want || t.startsWith(want + '/'));
}

// 笔记属性 prop 里的日期；没有或者认不出 → null
// 例：createTime: 2025-12-21T20:43:53 → 2025 年 12 月 21 日 20:43:53；date: 2026-11-12 → 2026 年 11 月 12 日 0 点
// 认日期很慢（一次要试四种写法），同一个写法认出来的结果记在 GAME_DATE_CACHE 里：属性里写的字 → 那一刻的毫秒数（认不出是 NaN）
//   这个字认过 → 直接用记下的毫秒数做一个新的日期返回（不会被别处改坏）
//   没认过 → 认一次，记下来；记了超过 5000 个就整个清空重记
// 例：看板排序时"2026-11-09"被比较了上百次 → 只认第一次
const GAME_DATE_CACHE = new Map();
function gameDate(app, f, prop) {
  const v = gameFm(app, f)[prop];
  if (!v) return null;
  const key = String(v);
  let ms = GAME_DATE_CACHE.get(key);
  if (ms === undefined) {
    const m = moment(key, [moment.ISO_8601, 'YYYY-MM-DD HH:mm:ss', 'YYYY-MM-DD HH:mm', 'YYYY-MM-DD'], true);
    ms = m.isValid() ? m.valueOf() : NaN;
    if (GAME_DATE_CACHE.size > 5000) GAME_DATE_CACHE.clear();
    GAME_DATE_CACHE.set(key, ms);
  }
  return Number.isNaN(ms) ? null : moment(ms);
}

// 一篇笔记里的任务（"- [ ] 文字"这样的行）：[{ line: 第几行（从 0 数）, text: 任务文字, done: 勾上了没有 }]
// 例：第 12 行是"- [x] 整理资料" → { line: 12, text: '整理资料', done: true }
// 分钟数写成人看的样子：45 → "45 分钟"；80 → "1 小时 20 分"；120 → "2 小时"
function gameMinText(min) {
  min = Math.round(min);
  if (min < 60) return `${min} 分钟`;
  return `${Math.floor(min / 60)} 小时${min % 60 ? ` ${min % 60} 分` : ''}`;
}

// 一串字变成一个短的编号（同样的字永远得到同样的编号），白板上的卡片用它当 id
function gameHash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// 一排竖着的柱子：items 是 [{ label: 柱子下面的字, value: 多少, tip: 鼠标放上去显示的字, now: 是不是现在这一天（这一周、这个月） }]
// 柱子高度按 items 里最大的那个算；左边三条横线标 0、一半、最大；鼠标放在柱子上（或它上面的空白处）显示 tip
// kind 是 'min'（分钟）或 'count'（张数）：刻度的最大值取一个整齐的数，中间那条线正好是它的一半
//   分钟：10、20、30、60、90、120、180、240……（例：最多 5 分钟 → 刻度 0、5m、10m）
//   张数：2、4、10、20、40、50、100、200、400、500……（例：最多 47 张 → 刻度 0、25、50）
function gameNiceMax(v, kind) {
  const list = kind === 'min'
    ? [10, 20, 30, 60, 90, 120, 180, 240, 300, 360, 480, 600, 720, 900, 1200, 1800, 2400, 3600, 4800, 6000, 7200, 9000, 12000]
    : [2, 4, 10, 20, 40, 50, 100, 200, 400, 500, 1000, 2000, 4000, 5000, 10000, 20000];
  return list.find((x) => x >= v) || Math.ceil(v);
}

function gameBars(parent, items, color, unitText, kind) {
  const max = gameNiceMax(Math.max(1, ...items.map((x) => x.value)), kind || 'count');
  const chart = parent.createDiv('onl-bars');
  const axis = chart.createDiv('onl-bars-axis');
  [max, max / 2, 0].forEach((v) => axis.createDiv({ cls: 'onl-bars-tick', text: unitText(v) }));
  const plot = chart.createDiv('onl-bars-plot');
  // 横线的位置：从柱子的底（下面留 18 像素写标签）往上算，0、一半、最大正好对着左边三个刻度
  [0, 50, 100].forEach((pct) => { const l = plot.createDiv('onl-bars-grid'); l.style.bottom = `calc(18px + (100% - 18px) * ${pct / 100})`; });
  const tip = chart.createDiv('onl-bars-tip');
  for (const x of items) {
    const col = plot.createDiv('onl-bars-col' + (x.now ? ' is-now' : ''));
    const bar = col.createDiv('onl-bars-bar');
    bar.style.height = x.value ? `max(2px, ${(x.value / max) * 100}%)` : '0';
    bar.style.background = color;
    col.createDiv({ cls: 'onl-bars-label', text: x.label });
    col.addEventListener('mouseenter', () => {
      tip.setText(x.tip);
      tip.addClass('is-on');
      const r = col.getBoundingClientRect(), c = chart.getBoundingClientRect();
      tip.style.left = `${r.left - c.left + r.width / 2}px`;
    });
    col.addEventListener('mouseleave', () => tip.removeClass('is-on'));
  }
}

async function gameTasks(app, f) {
  const c = app.metadataCache.getFileCache(f);
  const items = ((c && c.listItems) || []).filter((li) => li.task !== undefined);
  if (!items.length) return [];
  const lines = (await app.vault.cachedRead(f)).split('\n');
  return items.map((li) => {
    const line = li.position.start.line;
    const text = (lines[line] || '').replace(/^\s*(?:[-*+]|\d+[.)])\s+\[.\]\s?/, '');
    return { line, text, done: li.task !== ' ' };
  });
}

const GAME_DAY_VIEW = 'onenote-gameday';
const GAME_DESIGN_W = 1527; // 主页默认锁定的排版宽度（像素）：这么宽时，背诵、专注两张卡和热力图在同一排，日历在下面
const FOCUS_VIEW = 'onenote-focus';
// 单独存在 data.json.order 里的四块设置（最大的几块，只在变了时才写），见 save、loadSettingsSafe
const BIG_SETTING_KEYS = ['pageOrder', 'order', 'sectionSort', 'colors'];
const OUTLINE_VIEW = 'onenote-outline'; // 把笔记的悬浮目录拖出应用窗口后，单独小窗口里放目录的那个视图（OutlineWindowView）
const OUTLINE_PDF_VIEW = 'onenote-outline-pdf'; // 把 PDF 的悬浮目录拖出应用窗口后，PDF 目录单独小窗口里的视图（和笔记的分开）

// 桌面计时窗口里的整页：css 是插件的 styles.css（卡片的样子都在里面）；页面只画，点了按钮在控制台写 ONL:{…} 告诉插件
function FOCUS_DESKTOP_PAGE(css) {
  const svg = `<svg class="onl-fp-curve" viewBox="0 0 240 150"><defs>
    <filter id="glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3.5" result="blur"/><feColorMatrix in="blur" type="matrix" values="1 0 0 0 0.96 0 1 0 0 0.58 0 0 1 0 0.24 0 0 0 0.24 0"/></filter>
    <radialGradient id="moon" cx="65%" cy="30%" r="90%"><stop offset="0" stop-color="#ffffff"/><stop offset=".65" stop-color="#edf0ff"/><stop offset="1" stop-color="#c7c7eb"/></radialGradient>
    <radialGradient id="gold" cx="27%" cy="24%" r="90%"><stop offset="0" stop-color="#ffdc65"/><stop offset=".4" stop-color="#f7bd30"/><stop offset=".72" stop-color="#ed7914"/><stop offset="1" stop-color="#b84a08"/></radialGradient>
    <radialGradient id="red" cx="96%" cy="14%" r="76%"><stop offset="0" stop-color="#ff1d0b"/><stop offset=".26" stop-color="#ff3108" stop-opacity=".98"/><stop offset=".66" stop-color="#ff5c00" stop-opacity=".25"/><stop offset="1" stop-color="#ff5c00" stop-opacity="0"/></radialGradient></defs>
    <path class="onl-fp-track" d="M 24 104 A 100 100 0 0 1 216 104"/><path class="onl-fp-fill" d="M 24 104 A 100 100 0 0 1 216 104"/>
    <path class="onl-fp-pulse" d="M 24 104 A 100 100 0 0 1 216 104" filter="url(#glow)"/>
    <g class="onl-fp-moon"><circle class="onl-fp-moon-shadow" r="14"/><path class="onl-fp-moon-lit" fill="url(#moon)"/></g>
    <g class="onl-fp-sun"><g class="onl-fp-cheer"><circle class="onl-fp-ring" r="14"/><circle class="onl-fp-ring is-late" r="14"/><circle class="onl-fp-spark" r="3.4" style="--dx:0px;--dy:-40px"/><circle class="onl-fp-spark" r="3.4" style="--dx:28px;--dy:-28px"/><circle class="onl-fp-spark" r="3.4" style="--dx:40px;--dy:0px"/><circle class="onl-fp-spark" r="3.4" style="--dx:28px;--dy:28px"/><circle class="onl-fp-spark" r="3.4" style="--dx:0px;--dy:40px"/><circle class="onl-fp-spark" r="3.4" style="--dx:-28px;--dy:28px"/><circle class="onl-fp-spark" r="3.4" style="--dx:-40px;--dy:0px"/><circle class="onl-fp-spark" r="3.4" style="--dx:-28px;--dy:-28px"/></g><g class="onl-fp-sunbody"><circle r="14" fill="url(#gold)"/><circle r="14" fill="url(#red)"/></g></g></svg>`;
  const sun = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  const moonIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M19 15A8 8 0 0 1 9 5a8 8 0 1 0 10 10Z"/></svg>';
  const script = `
    const $ = (id) => document.getElementById(id);
    const send = (o) => console.log('ONL:' + JSON.stringify(o));
    const card = $('card'), track = card.querySelector('.onl-fp-track'), fill = card.querySelector('.onl-fp-fill');
    const sun = card.querySelector('.onl-fp-sun'), moon = card.querySelector('.onl-fp-moon');
    // 月亮的亮面：按今天的月相画（平均朔望月 29.53 天估算）
    const ph = (((Date.now() - Date.UTC(2000, 0, 6, 18, 14)) / 86400000) % 29.530588853 + 29.530588853) % 29.530588853 / 29.530588853;
    const k = Math.cos(ph * Math.PI * 2), pts = [];
    for (let i = 0; i <= 64; i++) { const y = -14 + 28 * i / 64, x = Math.sqrt(Math.max(0, 196 - y * y)); pts.push([ph <= .5 ? x : -x, y]); }
    for (let i = 64; i >= 0; i--) { const y = -14 + 28 * i / 64, x = Math.sqrt(Math.max(0, 196 - y * y)); pts.push([ph <= .5 ? k * x : -k * x, y]); }
    card.querySelector('.onl-fp-moon-lit').setAttribute('d', pts.map((q, i) => (i ? 'L' : 'M') + q[0].toFixed(2) + ',' + q[1].toFixed(2)).join(' ') + ' Z');
    $('main').onclick = () => send({ cmd: 'main' });
    $('reset').onclick = () => send({ cmd: 'reset' });
    $('complete').onclick = () => send({ cmd: 'complete' });
    $('toggle').onclick = () => send({ cmd: 'expand' });
    $('pin').onclick = $('mode').onclick = () => send({ cmd: 'mode' });
    $('themebtn').onclick = () => send({ cmd: 'theme' });
    // 选"＋ 新建自定义任务…" → 下拉框下面出现一个输入框，写名字按回车（或"好"）→ 告诉插件新建（newTask）
    $('tsel').onchange = () => {
      if ($('tsel').value === '__new__') { $('tsel').value = lastKey; $('tman').hidden = true; $('tnew').hidden = false; $('tin').value = ''; $('tin').focus(); return; }
      if ($('tsel').value === '__manage__') { $('tsel').value = lastKey; $('tnew').hidden = true; $('tman').hidden = false; return; }
      send({ cmd: 'task', key: $('tsel').value });
    };
    $('tok').onclick = () => { const v = $('tin').value.trim(); if (v) send({ cmd: 'newTask', name: v }); $('tnew').hidden = true; };
    $('tin').onkeydown = (e) => { if (e.key === 'Enter') $('tok').click(); if (e.key === 'Escape') $('tnew').hidden = true; };
    // 管理自定义任务（下拉框选"管理自定义任务…"才出现）：每个任务一行，名字直接在框里改（回车或点到别处就告诉插件 renameTask），
    // 右边 × 删除：点一下就告诉插件 delTask（不问）；最下面一行写名字点"添加"新建（newTask，不绑定到计时上）；"完成"收起来
    let lastCustoms = '';
    const drawCustoms = (list) => {
      const box = $('tlist'); box.innerHTML = '';
      for (const name of list) {
        const row = document.createElement('div'); row.className = 'onl-fp-tman-row';
        const inp = document.createElement('input'); inp.type = 'text'; inp.value = name;
        inp.onchange = () => { const v = inp.value.trim(); if (v && v !== name) send({ cmd: 'renameTask', from: name, to: v }); else inp.value = name; };
        inp.onkeydown = (e) => { if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { inp.value = name; inp.blur(); } };
        const del = document.createElement('button'); del.className = 'onl-fp-tman-del'; del.textContent = '×'; del.title = '删除';
        del.onclick = () => send({ cmd: 'delTask', name });
        row.append(inp, del); box.appendChild(row);
      }
      if (!list.length) { const e = document.createElement('div'); e.className = 'onl-fp-tman-empty'; e.textContent = '还没有自定义任务'; box.appendChild(e); }
    };
    $('taddok').onclick = () => { const v = $('tadd').value.trim(); if (v) send({ cmd: 'newTask', name: v, bind: false }); $('tadd').value = ''; };
    $('tadd').onkeydown = (e) => { if (e.key === 'Enter') $('taddok').click(); };
    $('tdone').onclick = () => { $('tman').hidden = true; };
    $('ok').onclick = () => { send({ cmd: 'custom', min: $('cin').value }); $('custom').hidden = true; };
    $('cin').onkeydown = (e) => { if (e.key === 'Enter') $('ok').click(); if (e.key === 'Escape') $('custom').hidden = true; };
    card.addEventListener('contextmenu', (e) => { e.preventDefault(); send({ cmd: 'menu' }); });
    let lastTasks = '', lastChips = '', lastSize = '', lastKey = '';
    // 时间和弧线：插件每秒送来一次；Obsidian 主窗口最小化时插件那边的计时会变慢，所以专注中这个窗口自己也每 250 毫秒算一次
    const drawTime = (time, t) => {
      $('time').textContent = time;
      const len = track.getTotalLength();
      fill.style.opacity = t > 0 ? '1' : '0';
      fill.style.strokeDasharray = len; fill.style.strokeDashoffset = len * (1 - t);
      const at = track.getPointAtLength(len * t);
      sun.setAttribute('transform', 'translate(' + at.x + ',' + at.y + ')');
      moon.setAttribute('transform', 'translate(' + at.x + ',' + at.y + ') rotate(-18)');
    };
    // cur：插件最后一次送来的状态，recv 是收到的时刻；还剩多少 = 送来时剩的 leftMs − 收到之后过去的时间
    // 例：送来时剩 3000 毫秒，过了 3000 毫秒还没收到新的 → 这里显示 00:00，并告诉插件"时间到了"（tick），插件结束这一段
    let cur = null, askedEnd = false;
    setInterval(() => {
      if (!cur || cur.state !== 'running') return;
      const left = Math.max(0, cur.leftMs - (Date.now() - cur.recv)), sec = Math.ceil(left / 1000);
      drawTime(String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0'), cur.total ? 1 - left / cur.total : 0);
      if (left <= 0 && !askedEnd) { askedEnd = true; send({ cmd: 'tick' }); }
    }, 250);
    // 滚轮缩放整张卡片：往上滚放大、往下滚缩小，每格 5%，最小 50%、最大 160%；窗口跟着变大变小，比例记进设置（focusWin.scale），下次打开还是这么大
    // 例：现在 100%，往下滚 4 格 → 80%
    let scale = null;
    const applyScale = () => { $('stage').style.zoom = scale; fitWin(); };
    // 拖动窗口：不用系统的"拖动区域"（那块区域收不到滚轮），改成按住卡片空白处拖 → 把鼠标走了多远告诉插件，插件挪窗口
    // 例：按住时鼠标在屏幕 (500, 300)，拖到 (560, 340) → 发 drag dx=60 dy=40，窗口从按下时的位置往右 60、往下 40
    let drag = null;
    card.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button, select, input, .onl-fp-custom, .onl-fp-tman')) return;
      drag = { x: e.screenX, y: e.screenY };
      card.setPointerCapture(e.pointerId);
      card.style.cursor = 'grabbing';
      send({ cmd: 'dragstart' });
    });
    card.addEventListener('pointermove', (e) => { if (drag) send({ cmd: 'drag', dx: e.screenX - drag.x, dy: e.screenY - drag.y }); });
    const endDrag = () => { if (!drag) return; drag = null; card.style.cursor = ''; send({ cmd: 'dragend' }); };
    card.addEventListener('pointerup', endDrag);
    card.addEventListener('pointercancel', endDrag);
    window.addEventListener('wheel', (e) => {
      if (scale === null || e.target.closest('select')) return;
      e.preventDefault();
      scale = Math.min(1.6, Math.max(0.5, Math.round((scale + (e.deltaY < 0 ? 0.05 : -0.05)) * 100) / 100));
      applyScale();
      send({ cmd: 'scale', v: scale });
    }, { passive: false });
    // 5 分钟到了：插件调用这里，卡片打上 data-cheer 放一遍庆祝动画（和主页上的一样）
    let cheerTimer = 0; const CHEER_MS = ${FOCUS_CHEER_MS};
    window.onlCheer = () => {
      card.removeAttribute('data-cheer'); void card.offsetWidth; card.dataset.cheer = '1';
      clearTimeout(cheerTimer); cheerTimer = setTimeout(() => card.removeAttribute('data-cheer'), CHEER_MS);
    };
    // 放弃（右下角的小 ×）：第一下变红、出现"放弃？"，3 秒内再点一下才告诉插件放弃（giveup）；不是暂停了就变回去
    let giveT = 0;
    const disarm = () => { clearTimeout(giveT); $('giveup').classList.remove('is-armed'); };
    $('giveup').onclick = () => {
      const b = $('giveup');
      if (!b.classList.contains('is-armed')) { b.classList.add('is-armed'); giveT = setTimeout(disarm, 3000); return; }
      disarm(); send({ cmd: 'giveup' });
    };
    window.onlRender = (s) => {
      if (s.state !== 'paused' && $('giveup').classList.contains('is-armed')) disarm();
      if (scale === null) { scale = s.scale || 1; applyScale(); }
      card.dataset.theme = s.theme; card.dataset.mode = s.mode; card.dataset.expanded = String(s.expanded);
      if (card.dataset.state !== s.state) card.dataset.state = s.state;
      $('themebtn').innerHTML = s.theme === 'night' ? ${JSON.stringify(moonIcon)} : ${JSON.stringify(sun)};
      cur = s; cur.recv = Date.now(); askedEnd = false;
      drawTime(s.time, s.t);
      $('mode').textContent = s.modeText;
      $('tname').textContent = s.taskName;
      $('nowtask').textContent = s.taskKey ? s.taskName : ''; $('nowtask').title = s.taskKey ? s.taskKey.split('::')[0].replace(/\.md$/, '') + ' · ' + s.taskName : ''; $('task').classList.toggle('is-empty', !s.taskKey); $('ttime').textContent = s.focus;
      $('status').textContent = s.status;
      $('main').textContent = s.btn; $('main').classList.toggle('is-primary', s.state !== 'running');
      $('reset').disabled = s.state === 'idle'; $('complete').disabled = !s.taskKey;
      $('chips').classList.toggle('is-locked', s.state === 'running');
      const tj = JSON.stringify(s.tasks) + s.taskKey;
      if (tj !== lastTasks) {
        lastTasks = tj;
        const sel = $('tsel'); sel.innerHTML = '<option value="">不绑定方框任务</option>';
        for (const g of s.tasks) { const og = document.createElement('optgroup'); og.label = g.label; for (const t of g.items) { const o = document.createElement('option'); o.value = t.key; o.textContent = t.text; og.appendChild(o); } sel.appendChild(og); }
        { const o = document.createElement('option'); o.value = '__new__'; o.textContent = '＋ 新建自定义任务…'; sel.appendChild(o); }
        if (s.customs.length) { const o = document.createElement('option'); o.value = '__manage__'; o.textContent = '管理自定义任务…'; sel.appendChild(o); }
        if (s.taskKey && !sel.querySelector('option[value="' + CSS.escape(s.taskKey) + '"]')) { const o = document.createElement('option'); o.value = s.taskKey; o.textContent = s.taskName; sel.appendChild(o); }
        sel.value = s.taskKey;
      }
      lastKey = s.taskKey;
      const cj2 = JSON.stringify(s.customs);
      if (cj2 !== lastCustoms && !(document.activeElement && document.activeElement.closest('#tlist'))) { lastCustoms = cj2; drawCustoms(s.customs); }
      // 白噪音按钮：第一次收到时照 noises 摆好，之后只改哪个亮着
      if (!$('noise').querySelector('[data-noise]')) {
        for (const n of s.noises) { const b = document.createElement('button'); b.className = 'onl-fp-chip'; b.textContent = n.ch; b.title = n.name; b.dataset.noise = n.key; b.onclick = () => send({ cmd: 'noise', key: n.key }); $('noise').insertBefore(b, $('vol')); }
        $('vol').oninput = () => send({ cmd: 'vol', v: Number($('vol').value) });
      }
      $('noise').querySelectorAll('[data-noise]').forEach((b) => b.classList.toggle('is-active', s.noiseOn.includes(b.dataset.noise)));
      $('noise').classList.toggle('has-noise', s.noiseOn.length > 0);
      if (document.activeElement !== $('vol')) $('vol').value = s.noiseVol;
      const cj = JSON.stringify(s.chips);
      if (cj !== lastChips) {
        lastChips = cj;
        const box = $('chips'); box.querySelectorAll('.onl-fp-chip').forEach((c) => c.remove());
        for (const c of s.chips) { const b = document.createElement('button'); b.className = 'onl-fp-chip' + (c.on ? ' is-active' : ''); b.textContent = c.min; b.onclick = () => send({ cmd: 'minutes', min: c.min }); box.insertBefore(b, $('custom')); }
        const plus = document.createElement('button'); plus.className = 'onl-fp-chip is-custom'; plus.textContent = '＋'; plus.onclick = () => { $('custom').hidden = !$('custom').hidden; $('cin').focus(); }; box.insertBefore(plus, $('custom'));
      }
    };
    // 窗口跟着卡片变大变小：卡片尺寸一变（展开收起、字体加载完）就重新量，多留 2 像素免得被裁掉
    const fitWin = () => {
      const r = $('stage').getBoundingClientRect(), w = Math.ceil(r.width) + 2, h = Math.ceil(r.height) + 2, sz = w + 'x' + h;
      if (sz !== lastSize) { lastSize = sz; send({ cmd: 'size', w, h }); }
    };
    new ResizeObserver(fitWin).observe($('stage'));
    new ResizeObserver(fitWin).observe(card);
    card.addEventListener('transitionend', fitWin);`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>专注</title><style>${css}
    html, body { margin: 0; padding: 0; background: transparent !important; overflow: hidden; }
    #stage { display: inline-block; padding: 20px 24px 34px; }
    /* 桌面上没法把后面的东西模糊掉（原版卡片是半透明加模糊），所以卡片用不透明的同色 */
    .onl-fp[data-theme=day] { background: linear-gradient(180deg, #fefefd, #f8f6f1) !important; }
    .onl-fp { -webkit-app-region: no-drag; cursor: grab; margin: 0 !important; font-family: Inter, ui-sans-serif, system-ui, "Segoe UI", "Microsoft YaHei", sans-serif; }
    .onl-fp button, .onl-fp select, .onl-fp input, .onl-fp-custom { -webkit-app-region: no-drag; }
    .onl-fp button { appearance: none; color: inherit; font-family: inherit; }
    /* 写了 hidden 的就不显示（插件的样式里给这些块写了 display:flex，会盖过浏览器默认的"hidden 不显示"） */
    [hidden] { display: none !important; }
  </style></head><body><div id="stage"><div class="onl-fp" id="card" data-theme="day" data-expanded="false">
    <div class="onl-fp-header"><div class="onl-fp-meta"><div class="onl-fp-label">FOCUS<span class="onl-fp-nowtask" id="nowtask"></span></div><div class="onl-fp-time" id="time">25:00</div></div></div>
    <button class="onl-fp-pin" id="pin"><span></span></button><button class="onl-fp-toggle" id="toggle"><span></span></button><button class="onl-fp-themebtn" id="themebtn"></button><button class="onl-fp-giveup" id="giveup" title="放弃这一段"><span class="onl-fp-giveup-x">×</span><span class="onl-fp-giveup-ask">放弃？</span></button>
    <button class="onl-fp-mode" id="mode"></button>
    <div class="onl-fp-task" id="task"><span class="onl-fp-task-eyebrow">NOW</span><span class="onl-fp-task-name" id="tname"></span><span class="onl-fp-task-time" id="ttime"></span><select class="onl-fp-task-select" id="tsel"></select></div>
    <div class="onl-fp-custom onl-fp-tasknew" id="tnew" hidden><input id="tin" type="text" placeholder="任务名字"><button id="tok">好</button></div>
    <div class="onl-fp-tman" id="tman" hidden><div id="tlist"></div><div class="onl-fp-tman-row"><input id="tadd" type="text" placeholder="新任务的名字"><button id="taddok" class="onl-fp-tman-ok">添加</button></div><button id="tdone" class="onl-fp-tman-ok onl-fp-tman-done">完成</button></div>
    <div class="onl-fp-curvebox">${svg}</div>
    <div class="onl-fp-body"><div class="onl-fp-status" id="status"></div>
      <div class="onl-fp-duration" id="chips"><div class="onl-fp-custom" id="custom" hidden><input id="cin" type="number" min="1" max="600" placeholder="分钟"><button id="ok">好</button></div></div>
      <div class="onl-fp-noise" id="noise"><input class="onl-fp-vol" id="vol" type="range" min="0" max="100" title="音量"></div>
      <div class="onl-fp-actions"><button class="onl-fp-action is-primary" id="main">开始</button><button class="onl-fp-action" id="reset">重置</button><button class="onl-fp-action is-complete" id="complete">✓ 完成</button></div>
    </div></div></div><script>${script}<\/script></body></html>`;
}

// 横幅标题显示什么：
// "按时间问候"关着（bn.greet 是 false）→ 标题框里写什么显示什么
// 开着 → 按电脑的本地时间问候：5–9 点早上好，9–12 点上午好，12–18 点下午好，18 点到第二天 5 点晚上好；
//   标题框里还写了别的字 → 接在问候后面（写了问候语就先去掉，免得重复）
// 例：开着、标题框写"小沈" → 晚上 8 点显示"晚上好，小沈"；标题框写"下午好" → 早上 7 点显示"早上好"
function gameGreet(bn) {
  const title = (bn && bn.title) || '';
  if (!bn || !bn.greet) return title;
  const h = new Date().getHours();
  const now = h >= 5 && h < 9 ? '早上好' : h >= 9 && h < 12 ? '上午好' : h >= 12 && h < 18 ? '下午好' : '晚上好';
  const rest = title.replace(/^(早上好|上午好|中午好|下午好|晚上好)/, '');
  return !rest ? now : /^[，,、！!。.\s]/.test(rest) ? now + rest : `${now}，${rest}`;
}

// 把一段时间里的专注按"满 60 分钟一个太阳"分好：按开始时间先后，把每段专注的分钟数接着往太阳里装，装满 60 分钟换下一个
// 返回每个太阳 { fill 装了几分钟（0–60）, parts 装进它的是哪几段专注：[{ x 那一段专注, min 这一段装进这个太阳的分钟数 }] }
// 例：40、50、5 分钟三段（共 95 分钟）→ 太阳 1：第一段的 40 + 第二段的 20 = 60，满了；太阳 2：第二段剩下的 30 + 第三段的 5 = 35，装了 35/60
function gameSunHours(logs) {
  const suns = [];
  let cur = null;
  for (const x of logs.slice().sort((a2, b2) => a2.start - b2.start)) {
    let left = x.min;
    while (left > 1e-6) {
      if (!cur || cur.fill >= 60 - 1e-6) { cur = { fill: 0, parts: [] }; suns.push(cur); }
      const take = Math.min(left, 60 - cur.fill);
      cur.fill += take; cur.parts.push({ x, min: take }); left -= take;
    }
  }
  return suns;
}

// ---- 像素天空（太阳那一块）：照用户给的像素画参考 —— 蓝天积云、淡黄八角光晕的太阳；晚上是深蓝夜空、星星、带陨石坑的月亮 ----
// 在一张小画布上一格一格画好，放大铺满 stage（image-rendering: pixelated，格子保持锐利）：
//   云台多大：一行几格 N = 至少 4，太阳多了就加（5×5、6×6 …，一格一个太阳）；每格横 36 格宽，云台边长 36 × N
//   整张画面至少多大（W0 × H0）：宽 max(200, 云台边长 + 40)，高 max(116, 云台边长 / 2 + 60) —— 太阳多了云台变大，画面跟着变大
//   画布多大：先按 W0 × H0 能整张放进 stage 算出一格放大几倍，再用这个倍数把 stage 的宽、高换成格数（多出来的地方是天空）
//   没拖过高度时 stage 的宽高比就是 W0 : H0（CSS 变量 --onl-pix-ar）
//   例：今天 2 个太阳 → 4×4，云台边长 144，画面 200×132；stage 404×267 像素 → 一格 2.02 倍 → 画布 200×132
//       这周 28 个太阳 → 6×6，云台边长 216，画面 256×168；同样 404 像素宽 → 一格 1.58 倍，太阳看着小一些、不挤；把这一块拖宽，太阳跟着变大
//       把这一块往下拖高 → 画布变高，上下多出来的是天空，云台在正中
//   stage 大小变了（拖这一块的边）→ 按新的大小重画一遍
//   1. 天空：几条颜色带，一行一行涂（晚上再撒星星）
//   2. 背景云：一团团圆叠成，每格按"离光源多近"分到 5 档颜色里的一档（顶上被照亮的白，越往下越蓝）
//   3. 云台：斜着看的方形，顶面两种白交错的格子（一格放一个太阳，太阳之间空出 3 格）；侧面和底下是同样画法的云
//   4. 太阳（或月亮）：每满 60 分钟一个（见 gameSunHours），都一样大，脚下一行影子；摆在打乱过的格子里（seed 是这一段时间的开始时刻，同一段每次摆得一样）
//      最后一个没满 60 分钟 → 从下往上画到装了的那部分，上面没装到的部分画成淡淡的一层
//      例：装了 35/60 → 太阳 15 行里下面 9 行是正常颜色，上面 6 行是淡的
//   5. 每个太阳上盖一块透明的小方块，鼠标停上去显示装进这个太阳的是哪几段专注
// 例：今天专注了 40、50、5 分钟 → 4×4 的云台上一个满的太阳、一个装了 35/60 的太阳（白天；night 为 true 时画夜空和月亮，现在太阳那一块不用）
// 太阳 15×15，照参考图逐格画：淡黄的圆光晕 + 上下左右、四个斜角共八个尖，光晕外沿一圈深一点的黄；
//   中间橙色一圈包着橙黄的核心，左上偏亮、一格白色反光（云台上的太阳、太阳那一块右下角的小图标都用它）
const SUN_MAP = [
  '.......B.......',
  '......BaB......',
  '.B....BaB....B.',
  '..BB.BaaaB.BB..',
  '...BBaoooaBB...',
  '...BaowlloaB...',
  '.BBaollyyyoaBB.',
  'BaaaolyyyyoaaaB',
  '.BBaoyyyyyoaBB.',
  '...BaoyyyoaB...',
  '...BBaoooaBB...',
  '..BB.BaaaB.BB..',
  '.B....BaB....B.',
  '......BaB......',
  '.......B.......',
];
const SUN_COL = { a: '#fff3b0', B: '#f3cc52', o: '#ef8e2a', y: '#f9b62c', l: '#fcd84c', w: '#ffffff' };

// 右下角计数前面的小太阳：一张 15 × 15 的画布，照 SUN_MAP 画
function gameSunCanvas() {
  const cv = createEl('canvas', { cls: 'onl-pix-sprite' });
  cv.width = 15; cv.height = 15;
  const ctx = cv.getContext('2d');
  SUN_MAP.forEach((row, y) => [...row].forEach((ch2, x) => { if (SUN_COL[ch2]) { ctx.fillStyle = SUN_COL[ch2]; ctx.fillRect(x, y, 1, 1); } }));
  return cv;
}

// 背诵那一块的星星：照用户给的拼豆图纸逐格抄下来，36 × 36 格，一格一个字母，"." 是空格
// 字母对应图纸上的色号，颜色是从图纸照片上同一色号所有格子取的中间值：
//   a = A2（224 颗）  b = A3（48）  c = A5（40）  d = A11（20）  e = A13（44）  f = A16（131）
//   g = A17（32）     h = A18（29） i = A22（69） j = G1（54）   k = H21（53）   一共 744 颗，和图纸下面写的数一样
const STAR_MAP = [
  '.................fff................',
  '................cbfaf...............',
  '...............cbbfaaf..............',
  '...............cbbfaaaf.............',
  '..............cbbbfaaaf.............',
  '.............cbbbbfaaaaf............',
  '.............cbbbffaaaaf............',
  '............cbbbbfffaaaaf...........',
  '............cbbbffffaaaaf...........',
  '...........cbbbfffffaaaaaf..........',
  '.....ccccccbbbffffffaaaaaaffff......',
  '..cccfffffffffffffffaaaaaaaaaaffff..',
  '.cgaafffffffffffffffffaaaaaaaaaabbc.',
  'eddgaaaaffffffffafffffaaaafbbbbbbbic',
  'eddgaaaaaafffffaaafffffffffbbbbbbiic',
  'edddgaaaaaffffafaaaafffffffbbbbbiiij',
  '.edddgaaaaaaaaaaaaaaaafffffffffiiic.',
  '..edddgaaaaaaaaaaaaaaaaaaaffffiiiic.',
  '..eddddgaaaaaaaaaaaaaaaaaafiiiiiic..',
  '...eddjdgaaaaaaaaaaaaaaaaaiiiiiic...',
  '....eejjjgaaaaaaaaaaaaaaiiiiiicc....',
  '......ejjjjaaaaaaaaaaaaaiiiiic......',
  '.......ejjjaaaaaaaaaaaaaiiiic.......',
  '.......ejjkkkkaaaaaaaaagiiiic.......',
  '.......ekjkkkkkaaaaaaagiiiiiic......',
  '.......ekkkkkkkaaaaaaagiiiiiic......',
  '......ekkkkkkkkkaajaaaggiiiiic......',
  '......ekkkkkkkjjjjjjjjjggiiiiic.....',
  '......ekkkkkkjjjjjjjjjjjggiiigc.....',
  '......ekkkkkjjjjhhehhhjjjgggggc.....',
  '......ekkkkjjhhhee.eehhhjjggggc.....',
  '......ekkkhhhhee.....ehhhjjjggc.....',
  '......ekkhhhhe........eehhjjggc.....',
  '.......ehhhee...........ehhjje......',
  '........eee..............eeee.......',
  '....................................',
];
const STAR_COL = { a: '#fcfcdc', b: '#fbfc9a', c: '#f7e26a', d: '#f6da9e', e: '#f0bd58', f: '#fdfdc3', g: '#f8e281', h: '#f4d1a6', i: '#fcf79a', j: '#f9eacc', k: '#fefbee' };

// 画一颗星星：返回一张 36 × 36 的画布（放大显示时保持格子锐利，见 styles.css 里的 .onl-pix-sprite）
// fill：这颗星星装了多少（0–1）
//   1 → 整颗正常颜色
//   不到 1 → 从下往上数，装了的那几行正常颜色，上面没装到的几行淡淡的（35%）
// 例：fill 0.4 → 星星占的 35 行里，下面 14 行正常，上面 21 行是淡的
function gameStarCanvas(fill) {
  const cv = createEl('canvas', { cls: 'onl-pix-sprite' });
  cv.width = 36; cv.height = 36;
  const ctx = cv.getContext('2d');
  const top = STAR_MAP.findIndex((r) => /[^.]/.test(r));
  const bottom = STAR_MAP.length - 1 - STAR_MAP.slice().reverse().findIndex((r) => /[^.]/.test(r));
  const rows = bottom - top + 1, cut = bottom + 1 - Math.round(Math.max(0, Math.min(1, fill)) * rows);
  STAR_MAP.forEach((row, y) => [...row].forEach((ch2, x) => {
    if (!STAR_COL[ch2]) return;
    ctx.globalAlpha = y >= cut ? 1 : 0.35;
    ctx.fillStyle = STAR_COL[ch2];
    ctx.fillRect(x, y, 1, 1);
  }));
  return cv;
}

// opts.zoom：云台放大几倍（1 是正好放下整个云台；最小 0.5，最大 4）；opts.onZoom(新的倍数)：滚轮改了倍数以后调
// 滚轮往上滚一格 → 放大到 1.12 倍；往下滚一格 → 缩小到 1 / 1.12；放大的时候画面以云台中心为准，四边多出去的天空裁掉
// 例：倍数 1、往上滚三格 → 1.40 倍，云台和太阳看着大了四成
// opts.items：要摆在云台上的东西，每个 { f 装了多少（0–1）, tip 鼠标停上去显示的字 }；不传 → 按 logs 算太阳（每满 60 分钟一个，见 gameSunHours）
// opts.sprite：'star' → 摆背诵的星星（gameStarCanvas）；不传 → 摆太阳
// 例：背诵那一块传 items = [{ f: 1, tip: '11月10日 第 1 颗 · 满 50 张' }, { f: 0.4, tip: '11月10日 · 20 / 50 张' }]、sprite = 'star'
function gamePixelSky(stage, logs, seed, night, opts = {}) {
  const cv = stage.createEl('canvas', { cls: 'onl-pix' });
  const twinkle = stage.createDiv('onl-pix-twinkle'); // 夜里一闪一闪的小星点（只在 night 时放，见 gamePixelSkyDraw）
  const hits = stage.createDiv('onl-pix-hits');
  // 太阳的提示字：第一行"满 60 分钟"或"35 / 60 分钟"，下面每段专注一行（开始时间 · 装进这个太阳的分钟数 · 绑定的任务）
  // 例："35 / 60 分钟\n11月10日 11:00 开始 · 30 分钟\n11月10日 13:00 开始 · 5 分钟 · 理解防御机制"
  const suns = opts.items || gameSunHours(logs).map((s2) => ({
    f: s2.fill / 60,
    tip: [s2.fill >= 60 - 1e-6 ? '满 60 分钟' : `${Math.round(s2.fill)} / 60 分钟`,
      ...s2.parts.map(({ x, min }) => `${moment(x.start).format('M月D日 HH:mm')} 开始 · ${gameMinText(min)}${x.task ? ' · ' + x.task.split('::').slice(1).join('::') : ''}`)].join('\n'),
  }));
  const N = Math.max(4, Math.ceil(Math.sqrt(suns.length))), side = 36 * N;
  const W0 = Math.max(200, side + 40), H0 = Math.max(116, side / 2 + 60);
  stage.style.setProperty('--onl-pix-ar', `${W0} / ${H0}`);
  let size = '', zoom = Math.min(4, Math.max(0.5, opts.zoom || 1));
  const fit = () => {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    // 画布一格 = 屏幕上 k 像素：先算正好放下整个云台的 k，再乘放大倍数
    //   倍数不大于 1 → 画布至少 W0×H0（云台整个看得见，多出来的地方是天空）
    //   倍数大于 1 → 画布比 W0×H0 小，四边裁掉，云台在中间变大
    const k = Math.min(w / W0, h / H0) * zoom;
    const W = zoom > 1 ? Math.max(8, Math.round(w / k)) : Math.max(W0, Math.round(w / k));
    const H = zoom > 1 ? Math.max(8, Math.round(h / k)) : Math.max(H0, Math.round(h / k));
    if (size === `${W}x${H}`) return;
    size = `${W}x${H}`;
    gamePixelSkyDraw(cv, hits, suns, seed, night, W, H, opts.sprite, twinkle);
  };
  new ResizeObserver(() => requestAnimationFrame(fit)).observe(stage);
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const z = Math.min(4, Math.max(0.5, zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
    if (Math.abs(z - zoom) < 1e-3) return;
    zoom = z;
    fit();
    if (opts.onZoom) opts.onZoom(zoom);
  }, { passive: false });
}

// 在 cv 上画 W×H 格的像素天空（画法见 gamePixelSky），hits 里放每个太阳的鼠标提示方块
// sprite 是 'star' → 云台上摆星星：画布上只画脚下的影子，星星本身是盖在画布上的小画布（36 × 36 格，见 gameStarCanvas），
//   和太阳一样占画布 15 × 15 格；单独一张小画布，图纸上的格子比画进这张画布里清楚
// twinkle：夜里（night 为 true）在露出天空的地方放一闪一闪的小星点（见第 6 步）
function gamePixelSkyDraw(cv, hits, suns, seed, night, W, H, sprite, twinkle) {
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(W, H), D = img.data;
  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const put = (x, y, h) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const c = typeof h === 'string' ? hex(h) : h, k = (y * W + x) * 4; D[k] = c[0]; D[k + 1] = c[1]; D[k + 2] = c[2]; D[k + 3] = 255; };
  // 淡淡地盖一层：这一格原来的颜色占 (1 − a)，新颜色占 a
  const tint = (x, y, h, a) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const c = hex(h), k = (y * W + x) * 4; for (let q = 0; q < 3; q++) D[k + q] = Math.round(D[k + q] * (1 - a) + c[q] * a); };
  let r0 = Math.floor(seed / 60000) % 2147483647 || 7;
  const rnd = () => (r0 = (r0 * 16807) % 2147483647) / 2147483647;
  const C = night ? {
    sky: ['#0d2453', '#10295c', '#132f66', '#173670', '#1b3d79'],
    cloud: ['#36508c', '#2d4782', '#263f78', '#20376c', '#1b3062'],
    // 夜里的云台（星星脚下那块）：比夜空亮一些、比原来暗——顶面两种灰蓝交错，边沿亮一点，侧面和底下的云团从上往下越来越深
    top: ['#6f82b6', '#6679ad'], rim: '#8396c6', side: ['#5f73a8', '#566a9e', '#4d6194', '#45588a', '#3d4f7f'], shadow: '#2a3b6c',
  } : {
    sky: ['#1d9fe0', '#24a6e4', '#2fade7', '#3eb5ea', '#52bdec'],
    cloud: ['#fcfdfd', '#e4f2fa', '#cbe6f6', '#addaf2', '#91ccee'],
    top: ['#fffdf6', '#f0f6fb'], rim: '#ffffff', side: ['#fcfdfd', '#e4f2fa', '#cbe6f6', '#addaf2', '#91ccee'], shadow: '#e5c79f',
  };
  // 1. 天空
  for (let y = 0; y < H; y++) { const band = Math.min(4, Math.floor(y / H * 5 + ((y * 7) % 3 === 0 ? 0.15 : 0))); for (let x = 0; x < W; x++) put(x, y, C.sky[band]); }
  if (night) for (let k = 0, n = Math.round(46 * W * H / (200 * 116)); k < n; k++) { const x = Math.floor(rnd() * W), y = Math.floor(rnd() * H * 0.8); put(x, y, rnd() < 0.3 ? '#ffffff' : '#8fb0e8'); }
  // 一团云：circles 是 [x, y, r]；每格看它在哪个圆里、在那个圆的偏上还是偏下 → 分档（光从左上来）
  const cloud = (circles, pal) => {
    let x0 = W, x1 = 0, y0 = H, y1 = 0;
    for (const [x, y, r] of circles) { x0 = Math.min(x0, x - r); x1 = Math.max(x1, x + r); y0 = Math.min(y0, y - r); y1 = Math.max(y1, y + r); }
    for (let y = Math.floor(y0); y <= y1; y++) for (let x = Math.floor(x0); x <= x1; x++) {
      let best = -1;
      for (const [cx, cy, r] of circles) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        if (d > r) continue;
        const lit = ((cy - y) / r) * 0.75 + ((cx - x) / r) * 0.35 + (1 - d / r) * 0.4; // 越靠左上越亮
        best = Math.max(best, lit);
      }
      if (best < -0.9) continue;
      if (best === -1) continue;
      const t = best > 0.55 ? 0 : best > 0.25 ? 1 : best > -0.05 ? 2 : best > -0.35 ? 3 : 4;
      put(x, y, pal[t]);
    }
  };
  const blob = (cx, cy, w, h, n) => { const out = []; for (let k = 0; k < n; k++) { const u = k / (n - 1 || 1); out.push([cx - w / 2 + u * w + (rnd() - 0.5) * 6, cy + (rnd() - 0.3) * h * 0.5 - Math.sin(u * Math.PI) * h * 0.45, h * (0.35 + rnd() * 0.3) * (0.7 + Math.sin(u * Math.PI) * 0.5)]); } return out; };
  // 2. 背景云：右上一大团、左边一小团、底下一长条（画布比 200×116 大时，跟着画布的右边、左边、底边走）
  cloud(blob(W - 28, H / 2 - 21, 70, 34, 7), C.cloud);
  cloud(blob(20, H / 2 - 32, 40, 18, 5), C.cloud);
  cloud(blob(W / 2, H + 2, W + 30, 30, Math.max(12, Math.round(12 * W / 200))), C.cloud);
  // 3. 云台：顶面中心 (cx, top)，每格横 cw = 36、竖 ch = 18（2:1），厚 T；连同最后一排太阳（伸出顶面 16 格）整块放在画布正中
  const N = Math.max(4, Math.ceil(Math.sqrt(suns.length)));
  const side = 36 * N, cw = side / N, ch = cw / 2, T = 9, cx = W / 2, top = Math.round((H - side / 2 - T + 10) / 2);
  const iso = (x, y) => { const a = (x - cx) / (cw / 2), b = (y - top) / (ch / 2); return [(a + b) / 2, (b - a) / 2]; };
  // 侧面：顶面往下 T 格，按深度分档；再沿两条下边垫一圈云团
  for (let y = top; y < top + side / 2 + T + 2; y++) for (let x = Math.floor(cx - side / 2); x <= cx + side / 2; x++) {
    let d = 0; for (; d <= T; d++) { const [i, j] = iso(x + 0.5, y + 0.5 - d); if (i >= 0 && j >= 0 && i < N && j < N) break; }
    if (d === 0 || d > T) continue;
    const t = Math.min(4, Math.floor((d / T) * 4) + (x > cx ? 1 : 0));
    put(x, y, C.side[t]);
  }
  const L = [cx - side / 2, top + side / 4], B = [cx, top + side / 2], R = [cx + side / 2, top + side / 4];
  const ne = Math.round(9 * side / 112);
  const edge = []; for (let k = 0; k <= ne; k++) { const u = k / ne; edge.push([L[0] + (B[0] - L[0]) * u, L[1] + (B[1] - L[1]) * u + T + 1, 4 + rnd() * 2.5]); edge.push([R[0] + (B[0] - R[0]) * u, R[1] + (B[1] - R[1]) * u + T + 1, 4 + rnd() * 2.5]); }
  cloud(edge, C.side);
  // 顶面格子
  for (let y = top; y <= top + side / 2; y++) for (let x = Math.floor(cx - side / 2); x <= cx + side / 2; x++) {
    const [i, j] = iso(x + 0.5, y + 0.5);
    if (i < 0 || j < 0 || i >= N || j >= N) continue;
    const onRim = i < 0.12 * N / 4 || j < 0.12 * N / 4 || i > N - 0.12 * N / 4 || j > N - 0.12 * N / 4;
    put(x, y, onRim ? C.rim : C.top[(Math.floor(i) + Math.floor(j)) % 2]);
  }
  // 4. 太阳 / 月亮的像素图（太阳照 SUN_MAP）
  const SUN = [], MOON = [];
  SUN_MAP.forEach((row, y) => [...row].forEach((ch2, x) => { if (SUN_COL[ch2]) SUN.push([x - 7, y - 7, SUN_COL[ch2]]); }));
  // 月亮 11×11：淡蓝白的圆盘，三块方方的陨石坑（深一点的蓝，坑的右下沿再亮一格），右下一弯更亮的白
  for (let y = 0; y < 11; y++) for (let x = 0; x < 11; x++) {
    const dx = x - 5, dy = y - 5;
    if (Math.hypot(dx, dy) > 5.4) continue;
    let m = '#dbe6fb';
    if (dx + dy > 4) m = '#f4f8ff';
    for (const [a, b, n] of [[-3, -2, 2], [1, 1, 2], [-1, -4, 1]]) {
      if (dx >= a && dx < a + n && dy >= b && dy < b + n) m = '#a9bdec';
      else if ((dx === a + n && dy >= b && dy <= b + n) || (dy === b + n && dx >= a && dx < a + n)) m = '#eef3ff';
    }
    MOON.push([dx, dy, m]);
  }
  const pic = night ? MOON : SUN;
  const half = night ? 5 : 7, rows = half * 2 + 1; // 太阳 15 行（dy 从 −7 到 7），月亮 11 行
  const cells = []; for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) cells.push([i, j]);
  for (let k = cells.length - 1; k > 0; k--) { const q = Math.floor(rnd() * (k + 1)); [cells[k], cells[q]] = [cells[q], cells[k]]; }
  const placed = suns.map((s2, k) => ({ s: s2, c: cells[k] })).filter((o) => o.c);
  placed.sort((a2, b2) => (a2.c[0] + a2.c[1]) - (b2.c[0] + b2.c[1]));
  const spots = [];
  for (const { s: s2, c } of placed) {
    const sx = Math.round(cx + (c[0] - c[1]) * cw / 2), sy = Math.round(top + (c[0] + c[1] + 1) * ch / 2);
    for (let k = -3; k <= 3; k++) put(sx + k, sy, C.shadow);                // 脚下一行影子
    if (sprite === 'star') { spots.push({ s: s2, sx, sy: sy - 8 }); continue; }
    // 装了几行：装满（f 是 1）→ 全部；没满 → 按 f 从下往上数，至少 1 行
    const full = s2.f >= 1 - 1e-6 ? rows : Math.max(1, Math.min(rows - 1, Math.round(s2.f * rows)));
    for (const [dx, dy, col] of pic) {
      if (dy + half >= rows - full) put(sx + dx, sy - 8 + dy, col);       // 太阳的中心在影子上面 8 格
      else tint(sx + dx, sy - 8 + dy, col, 0.35);                         // 没装到的上半部分：淡淡一层
    }
    spots.push({ s: s2, sx, sy: sy - 8 });
  }
  ctx.putImageData(img, 0, 0);
  // 5. 鼠标提示：每个太阳（星星）上一块透明的小方块（按画布放大后的比例摆），停上去显示它的 tip
  //   太阳：15 × 15 格，中心在影子上面 8 格
  //   星星：和太阳一样 15 × 15 格、一样的位置（中心在影子上面 8 格）；方块里放这颗星星的小画布
  hits.empty();
  for (const { s: s2, sx, sy } of spots) {
    const h = hits.createDiv({ cls: 'onl-pix-hit', attr: { 'aria-label': s2.tip } });
    if (sprite === 'star') {
      h.appendChild(gameStarCanvas(s2.f));
    }
    h.style.left = `${(sx - 7) / W * 100}%`; h.style.top = `${(sy - 7) / H * 100}%`; h.style.width = `${15 / W * 100}%`; h.style.height = `${15 / H * 100}%`;
  }
  // 6. 夜里一闪一闪的小星点：在画布上随便挑地方，挑到的那一格是天空的颜色（不在云、云台上）才放，一共大约 每 1000 格 1 个
  //   一半是一格的小点，一半是十字形（中间一格 + 上下左右各一格）；每个点自己的闪烁快慢（2–4.5 秒一次）和开始时刻不一样
  //   位置跟着 seed 走：同一段时间每次放在一样的地方
  // 例：画布 200 × 132 → 大约 26 个点
  twinkle.empty();
  if (!night) return;
  const skyCols = new Set(C.sky.map((h) => hex(h).join(',')));
  const want = Math.round(W * H / 1000);
  for (let k = 0, tries = 0; k < want && tries < want * 20; tries++) {
    const x = 1 + Math.floor(rnd() * (W - 2)), y = 1 + Math.floor(rnd() * (H * 0.75));
    const q = (y * W + x) * 4;
    if (!skyCols.has(`${D[q]},${D[q + 1]},${D[q + 2]}`)) continue;
    k++;
    const cross = rnd() < 0.5;
    const dot = twinkle.createDiv({ cls: 'onl-pix-tw' + (cross ? ' is-cross' : '') });
    const n = cross ? 3 : 1;
    dot.style.left = `${(x - (n - 1) / 2) / W * 100}%`; dot.style.top = `${(y - (n - 1) / 2) / H * 100}%`;
    dot.style.width = `${n / W * 100}%`; dot.style.height = `${n / H * 100}%`;
    dot.style.animationDuration = `${(2 + rnd() * 2.5).toFixed(2)}s`;
    dot.style.animationDelay = `-${(rnd() * 4).toFixed(2)}s`;
  }
}

// 一段时间写成一行字：日"2026年11月10日 星期二"、周"11月9日 – 15日，2026"、月"2026年11月"、年"2026年"
function gamePeriodLabel(range, from, to) {
  return range === 'day' ? from.format('YYYY年M月D日') + ` 星期${'日一二三四五六'[from.day()]}`
    : range === 'week' ? `${from.format('M月D日')} – ${to.format(from.month() === to.month() ? 'D日' : 'M月D日')}，${to.format('YYYY')}`
    : range === 'month' ? from.format('YYYY年M月') : from.format('YYYY年');
}

// 主页每一块在右键"添加"里显示的名字
const GAME_BLOCK_NAMES = { banner: '横幅', quote: '摘句卡', heat: '热力图', suns: '太阳', stars: '背诵星星', focus: '专注时长分布', anki: 'Anki', cal: '日程日历', board: '项目看板' };

class GameView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.weekStart = moment().startOf('isoWeek'); // 日程日历现在显示的是哪一周（这一周的星期一）
    this.renderId = 0;
  }
  getViewType() { return GAME_VIEW; }
  getDisplayText() { return 'Game Life'; }
  getIcon() { return 'layout-dashboard'; }
  async onOpen() {
    this.render();
    // 主页右上角（⋮ 左边）的锁：只有 Game Life 主页有，单看一天的小窗口没有
    if (this.getViewType() === GAME_VIEW) {
      this.lockBtn = this.addAction('lock-open', '锁定主页布局', () => this.toggleLock());
      this.showLock();
      // 锁旁边的眼睛：有隐藏的块才出现，点它 → 列出隐藏了哪几块，点一项加回主页
      this.hiddenBtn = this.addAction('eye-off', '加回隐藏的块', (e) => {
        const m = new Menu();
        this.hiddenItems(m);
        m.showAtMouseEvent(e);
      });
      this.showHiddenBtn();
      // 废纸篓（只有独立程序有：删掉的笔记都在 数据/废纸篓/，点开能还原、彻底删除）
      if (this.plugin.openTrash) this.addAction('trash-2', '废纸篓', () => this.plugin.openTrash());
      // 窗口宽度一变（拖窄 Obsidian 窗口、收起左栏），锁着的主页重新算缩小多少
      const ro = new ResizeObserver(() => this.fitLock());
      ro.observe(this.contentEl);
      this.register(() => ro.disconnect());
    }
    // 横幅标题是问候语（见 gameGreet）时，每分钟看一次：时间段变了（比如过了 18 点）→ 换成新的问候
    this.registerInterval(window.setInterval(() => {
      const el = this.contentEl.querySelector('.onl-game-bannertitle');
      const bn = this.plugin.gameConfig().banner;
      if (el && bn) { const t = gameGreet(bn); if (el.textContent !== t) el.textContent = t; }
    }, 60000));
  }

  get g() { return this.plugin.gameConfig(); }
  // 主页上画颜色时都经过这里：统一成青绿 GAME_ACCENT（看板分组、随记分类的小圆点除外）
  // obj 是某一块（或某个数字方块）的设置：右键选过颜色（colorPicked）→ 用 obj.color；没选过 → 主题色 fallback（默认 GAME_ACCENT）
  tone(obj, fallback) { return obj && obj.colorPicked && obj.color ? obj.color : fallback || GAME_ACCENT; }

  // 重画整页；画的时候笔记又变了（又调了一次 render）→ 前一次画到一半的结果不要了
  // 重画前后滚动位置不变
  async render() {
    const id = ++this.renderId;
    this.afterRender = []; // 画好、放进页面以后才能量大小的事（比如热力图按这一块的大小算格子），放在这里，最后一起做
    const box = createDiv('onl-game');
    // 右键"从主页隐藏这一块"隐藏的块（名字记在 settings.game.hidden 里）不画；数字小方块是一个一个删的，不在这里
    const show = (k) => !this.hiddenBlocks().includes(k);
    if (show('banner')) await this.drawBanner(box);
    // 摘句卡是单独的一块（以前接在横幅里面，拖横幅的大小会把它挤出去）；横幅设置里"显示摘句卡"关掉也不画
    if (show('quote') && this.g.banner.showQuote !== false) this.drawQuoteBlock(box);
    if (show('heat')) await this.drawHeat(box);
    this.drawNumbers(box);
    if (show('suns')) this.drawSuns(box);
    if (show('focus')) await this.drawFocus(box);
    if (show('anki')) this.drawAnki(box);
    if (show('stars')) this.drawStars(box);
    if (show('cal')) await this.drawWeek(box);
    if (show('board')) await this.drawKanban(box);
    // 在页面空白处（不在任何一块上）右键 → "添加"（加一个数字）、"加回隐藏的块"（有隐藏的才有）
    box.addEventListener('contextmenu', (e) => {
      if (e.target !== box) return;
      e.preventDefault();
      const m = new Menu();
      this.addMenuAdd(m, e);
      this.addMenuHidden(m, e);
      m.showAtMouseEvent(e);
    });
    if (id !== this.renderId) return;
    const top = this.contentEl.scrollTop;
    const kb = this.contentEl.querySelector('.onl-game-board');
    const left = kb ? kb.scrollLeft : 0;
    this.contentEl.empty();
    this.contentEl.addClass('onl-game-root');
    this.contentEl.appendChild(box);
    this.contentEl.scrollTop = top;
    const kb2 = this.contentEl.querySelector('.onl-game-board');
    if (kb2) kb2.scrollLeft = left;
    this.fitLock();
    this.afterRender.forEach((fn) => fn());
  }

  // 主页现在按多宽排版（锁的宽度，像素）；0 = 没锁
  //   你锁过 → 锁的时候记的宽度（lockW）
  //   你点锁解过锁（lockOff）→ 0，主页跟着窗口宽度排
  //   都没做过 → 默认锁着，宽度是 GAME_DESIGN_W：窗口比它窄就整页等比缩小，不再让卡片换到下一排
  lockedW() {
    if (this.g.lockW) return this.g.lockW;
    return this.g.lockOff ? 0 : GAME_DESIGN_W;
  }

  // 点右上角的锁：
  //   现在没锁 → 记下主页现在有多宽（settings.game.lockW，像素），锁上
  //   现在锁着 → 删掉 lockW，记 lockOff = true（以后也不自动锁），解锁，主页回到跟着窗口宽度排
  // 例：窗口 1600 宽时主页内容区 1250 宽，点锁 → lockW = 1250
  toggleLock() {
    const box = this.contentEl.querySelector('.onl-game');
    if (this.lockedW()) { delete this.g.lockW; this.g.lockOff = true; }
    else if (box) { delete this.g.lockOff; this.g.lockW = box.offsetWidth; }
    this.plugin.save();
    this.showLock();
    this.fitLock();
  }

  // 锁的图标和提示字跟着现在锁没锁换：锁着 → 合上的锁、"解锁主页布局"；没锁 → 打开的锁、"锁定主页布局"
  showLock() {
    if (!this.lockBtn) return;
    const on = !!this.lockedW();
    setIcon(this.lockBtn, on ? 'lock' : 'lock-open');
    this.lockBtn.setAttr('aria-label', on ? '解锁主页布局' : '锁定主页布局');
    this.lockBtn.toggleClass('is-active', on);
  }

  // 主页锁着时，按现在的窗口宽度缩放整页：
  //   没锁 → 照常：主页跟着窗口宽度排，窄了卡片换到下一排
  //   锁着、窗口内容区比锁的时候窄 → 主页宽度还是锁的时候那么宽，整页按"现在宽 ÷ 锁的时候宽"一起缩小，卡片位置不变
  //   锁着、窗口比锁的时候宽或者一样宽 → 不放大，按原大小显示
  //   锁着时卡片左上角的拖动把手和四边调大小的边都藏起来，不能挪也不能拖大小
  // 例：锁的时候 1250 宽，窗口拖窄到内容区只剩 1000 → 整页缩到 0.8 倍，"今日背诵"还在原来那一排
  fitLock() {
    const box = this.contentEl.querySelector('.onl-game');
    if (!box || this.getViewType() !== GAME_VIEW) return;
    this.showHiddenBtn();
    // 内容区宽度是 0（这个标签页被盖在后面，看不见）→ 不缩放，等露出来时 ResizeObserver 再算
    const cw = this.contentEl.clientWidth;
    // 解了锁也一样：窗口比默认排版宽度 GAME_DESIGN_W 窄 → 按 GAME_DESIGN_W 排、整页等比缩小（不然拖过大小的块挤不下，一块一排、伸出右边，很乱）
    //   解锁只管窗口更宽的时候：主页跟着窗口变宽
    // 例：解了锁，主页那一栏 630 宽 → 按 1527 排，整页缩到 0.41；那一栏 1800 宽 → 不缩，跟着 1800 排
    const w = this.lockedW() || (cw > 0 && cw < GAME_DESIGN_W ? GAME_DESIGN_W : 0);
    // is-locked：真锁着（藏掉拖动把手和改大小的边）；is-fit：按固定宽度排、等比缩放着（锁着，或者解了锁但窗口太窄）
    box.toggleClass('is-locked', !!this.lockedW());
    box.toggleClass('is-fit', !!w);
    if (!w) { box.style.width = ''; box.style.zoom = ''; box.style.removeProperty('--onl-unzoom'); return; }
    box.style.width = `${w}px`;
    let z = cw > 0 ? Math.min(1, cw / w) : 1;
    // 比例只差一点点（0.5% 以内）→ 不改：缩放会让页面变矮变高、滚动条出现消失、宽度又变，改来改去主页就会一直抖
    // 例：窗口 970 宽，比例在 0.4826 和 0.4905 之间来回跳（差的就是一条滚动条宽）→ 停在先算出的那个
    const old = parseFloat(box.style.zoom);
    if (cw > 0 && old && Math.abs(old - z) / z < 0.005) z = old;
    box.style.zoom = cw > 0 ? String(z) : '';
    // 日程日历、项目看板里是一行行小字，整页缩小后最难看清：这两块里面的内容再往回放大 1 ÷ 缩小比例（最多放大到 1.4 倍），块的大小和位置不变
    // 例：整页缩到 0.7 → 这两块里面放大 1.4 倍，字回到原来的大小；块里放不下的内容在块里滚动
    box.style.setProperty('--onl-unzoom', String(Math.min(1.4, 1 / z)));
  }

  // 一块的外框：右键 → "编辑…"，打开这一块的设置窗口
  // 右边、下边、右下角各有一条看不见的边：鼠标移上去变成调整大小的箭头，拖它改这一块的宽、高；双击它恢复默认
  // 拖出来的宽高记在 settings.game.layout 里，下次打开还是这么大
  // 返回的是外框里面的内容区：高度比内容矮时，内容区里出现滚动条，拖动的边留在外框上不跟着滚
  // 这一块排第几：settings.game.order 里记着从前到后每一块的名字；没记的按默认顺序排在后面
  blockOrder(key) {
    const def = ['banner', 'cal', 'board', 'focus', 'anki', 'heat', 'nums'];
    const ord = this.g.order || [];
    const i = ord.indexOf(key);
    if (i >= 0) return i;
    // 太阳这一块（新加的，以前排过的顺序里没有它）→ 排在专注那一块的正前面
    if (key === 'suns') return this.blockOrder('focus') - 0.5;
    // 背诵星星（新加的一块，以前排过的顺序里没有它）→ 紧跟在 Anki 后面
    if (key === 'stars') return this.blockOrder('anki') + 0.5;
    // 摘句卡（从横幅里拆出来的，以前排过的顺序里没有它）→ 紧跟在横幅后面
    if (key === 'quote') return this.blockOrder('banner') + 0.5;
    // 数字小方块（key 是 "num:编号"）还没单独排过 → 跟着"数字"这一块原来的位置，按方块先后排
    if (key.startsWith('num:')) {
      const t = this.g.nums.tiles.findIndex((x) => 'num:' + x.id === key);
      return this.blockOrder('nums') + (t + 1) * 0.01;
    }
    return 100 + def.indexOf(key);
  }

  // 主页上所有能换位置的块，按现在的先后排好；每个数字小方块各算一块
  // 例：["banner", "cal", "num:a1", "board", "num:b2", …]
  blockKeys() {
    const tiles = this.g.nums.tiles.map((t) => 'num:' + this.tileId(t));
    const hid = this.hiddenBlocks();
    return ['banner', 'quote', 'cal', 'board', 'suns', 'focus', 'anki', 'stars', 'heat', ...tiles].filter((k) => !hid.includes(k)).sort((x, y) => this.blockOrder(x) - this.blockOrder(y));
  }

  // 右键"从主页隐藏这一块"隐藏的块的名字，例：['focus']；没隐藏过是 []（存在 settings.game.hidden）
  hiddenBlocks() {
    if (!Array.isArray(this.g.hidden)) this.g.hidden = [];
    return this.g.hidden;
  }

  // 右键菜单里的"添加"（二级菜单）："一个数字" → 在数字小方块最后加一个新的，打开数字的设置窗口
  addMenuAdd(m, e) {
    this.plugin.addSubmenu(m, '添加', 'plus', e, (sub) => {
      sub.addItem((i) => i.setTitle('一个数字').setIcon('hash').onClick(() => {
        this.g.nums.tiles.push({ kind: 'count', title: '新数字', tag: 'project', prop: 'status', value: '', color: '#3b82f6' });
        this.plugin.save(); this.render();
        new GameBlockModal(this.plugin, 'nums').open();
      }));
    });
  }

  // 隐藏的块一项一项列进菜单 m（名字照 GAME_BLOCK_NAMES）→ 点一项，这一块回到主页上原来的位置，设置都还在
  // 例：隐藏过"专注时长分布"和"热力图" → 两项：专注时长分布、热力图
  hiddenItems(m) {
    for (const k of this.hiddenBlocks()) m.addItem((i) => i.setTitle(GAME_BLOCK_NAMES[k] || k).setIcon('eye').onClick(() => this.unhideBlock(k)));
  }

  // 右键菜单里的"加回隐藏的块"（二级菜单）：有隐藏的块才加这一项
  addMenuHidden(m, e) {
    if (this.hiddenBlocks().length) this.plugin.addSubmenu(m, '加回隐藏的块', 'eye', e, (sub) => this.hiddenItems(sub));
  }

  // 右上角锁旁边的眼睛按钮：有隐藏的块才显示，提示里写着隐藏了几块
  showHiddenBtn() {
    if (!this.hiddenBtn) return;
    const n = this.hiddenBlocks().length;
    this.hiddenBtn.style.display = n ? '' : 'none';
    this.hiddenBtn.setAttr('aria-label', `隐藏了 ${n} 块，点这里加回来`);
  }

  // 右键"从主页隐藏这一块"：k 记进 hidden，主页上不再画（设置都还在）；右上角提示里有"撤销"，右上角出现眼睛按钮能加回来
  hideBlock(k) {
    if (!this.hiddenBlocks().includes(k)) this.g.hidden.push(k);
    this.plugin.save(); this.render();
    let n = null;
    const frag = createFragment((f) => {
      f.createSpan({ text: `已隐藏「${GAME_BLOCK_NAMES[k] || k}」，右上角的眼睛按钮能加回来　` });
      const u = f.createEl('button', { cls: 'onl-undo', text: '撤销' });
      u.onclick = (ev) => { ev.stopPropagation(); this.unhideBlock(k); if (n) n.hide(); };
    });
    n = new Notice(frag, 8000);
  }

  // 把隐藏的块 k 加回主页
  unhideBlock(k) {
    this.g.hidden = this.hiddenBlocks().filter((x) => x !== k);
    this.plugin.save(); this.render();
  }

  // 数字小方块右键"删除这个数字"：不问，直接从 settings.game.nums.tiles 里删掉
  deleteTile(k) {
    const list = this.g.nums.tiles, t = list.find((x) => 'num:' + x.id === k);
    if (!t) return;
    list.splice(list.indexOf(t), 1);
    this.plugin.save(); this.render();
  }

  // 卡片、某一天、看板分组的右键菜单里，这一块的选项收进一个二级菜单"<块名>这一块"，免得和卡片自己的"删除"挨在一起点错
  addBlockSub(m, e, key) {
    this.plugin.addSubmenu(m, `${GAME_BLOCK_NAMES[key] || key}这一块`, 'layout-dashboard', e, (sub) => this.addBlockItems(sub, e, key));
  }

  // 给数字小方块一个不会变的编号（删掉、加上别的方块，它的位置也不乱）
  tileId(t) {
    if (!t.id) { t.id = Math.random().toString(36).slice(2, 8); this.plugin.save(); }
    return t.id;
  }

  // 让 el 能接住拖过来的块：拖到 el 左半边 → 放到这一块前面，右半边 → 放到后面；key 是 el 所在那一块的名字
  // 例：把"Anki"的把手拖到"项目看板"的左半边 → 顺序变成 …、Anki、项目看板
  blockDrop(el, key) {
    el.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes('text/onl-block')) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const after = e.clientX > r.left + r.width / 2;
      el.toggleClass('is-block-before', !after); el.toggleClass('is-block-after', after);
    });
    el.addEventListener('dragleave', () => { el.removeClass('is-block-before'); el.removeClass('is-block-after'); });
    el.addEventListener('drop', (e) => {
      const from = e.dataTransfer.getData('text/onl-block');
      const after = el.hasClass('is-block-after');
      el.removeClass('is-block-before'); el.removeClass('is-block-after');
      if (!from || from === key) return;
      e.preventDefault(); e.stopPropagation();
      const all = this.blockKeys().filter((k) => k !== from);
      all.splice(all.indexOf(key) + (after ? 1 : 0), 0, from);
      this.g.order = all;
      this.plugin.save();
      this.render();
    });
  }

  // 左上角的拖动把手（鼠标移到这一块上才出现）：按住拖到别的块上，换到那里
  blockGrip(el, key) {
    const grip = el.createDiv({ cls: 'onl-game-grip', attr: { 'aria-label': '拖动换位置' } });
    grip.draggable = true;
    grip.addEventListener('dragstart', (e) => {
      e.stopPropagation();
      e.dataTransfer.setData('text/onl-block', key);
      e.dataTransfer.effectAllowed = 'move';
      el.addClass('is-block-dragging');
      el.doc.body.addClass('onl-block-drag');
    });
    grip.addEventListener('dragend', () => { el.removeClass('is-block-dragging'); el.doc.body.removeClass('onl-block-drag'); });
  }

  block(box, cls, key, label) {
    const card = box.createDiv(`onl-game-block ${cls}`);
    // 顶线颜色右键选过（topPicked）→ 用选的颜色，盖过默认的 --onl-cardtop
    const cfg = this.g[key];
    if (cfg && cfg.topPicked && cfg.top) card.style.setProperty('--onl-cardtop', cfg.top);
    card.style.order = String(Math.round(this.blockOrder(key) * 100));
    if (key !== 'nums') { this.blockDrop(card, key); this.blockGrip(card, key); }
    // "数字"这一块本身不占地方：里面每个小方块各自排进页面、各自拖大小（见 drawNumbers）
    // 横幅不是卡片：没有边框和阴影，直接是页面最上面的一张大图
    if (key === 'nums') card.addClass('onl-game-contents');
    else {
      // 摘句卡本身就是一张卡片（.onl-game-quote），外面不再套一层卡片
      if (key !== 'banner' && key !== 'quote') card.addClass('onl-game-card');
      const lay = this.g.layout[key] || {};
      // 拖过宽度 → 就用拖出来的宽，不再限制在页面内容那么宽以内（可以伸进页面两边的留白）
      if (lay.w) { card.style.flex = '0 0 auto'; card.style.width = `${lay.w}px`; card.style.maxWidth = 'none'; }
      if (lay.h) { card.style.height = `${lay.h}px`; card.addClass('is-sized'); }
      // 拖过左边、上边 → 卡片左边、上边空出来的距离（ml、mt，像素）
      if (lay.ml) card.style.marginLeft = `${lay.ml}px`;
      if (lay.mt) card.style.marginTop = `${lay.mt}px`;
      // 右边伸进页面右边留白的那一截（mr，负数）：不占这一排的地方，卡片还留在原来那一排
      if (lay.mr) card.style.marginRight = `${lay.mr}px`;
      // 右键"占满一行"打开 → 这一块单独一行、铺满宽度
      if (lay.full) { card.style.flex = '1 1 100%'; card.style.width = ''; }
      this.addHandles(card, (w, h, ml, mt, mr) => {
        const l = this.g.layout[key] || {};
        if (w) l.w = w;
        if (h) l.h = h;
        if (ml != null) { if (ml) l.ml = ml; else delete l.ml; }
        if (mt != null) { if (mt) l.mt = mt; else delete l.mt; }
        if (mr != null) { if (mr) l.mr = mr; else delete l.mr; }
        this.g.layout[key] = l;
        this.plugin.save();
      }, (which) => {
        const l = this.g.layout[key] || {};
        if (which.includes('w')) { delete l.w; delete l.ml; delete l.mr; }
        if (which.includes('h')) { delete l.h; delete l.mt; }
        this.g.layout[key] = l;
        this.plugin.save();
        this.render();
      });
    }
    this.watchTop(card);
    card.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const m = new Menu();
      this.addBlockItems(m, e, key);
      m.showAtMouseEvent(e);
    });
    return card.createDiv('onl-game-inner');
  }

  // 卡片顶上藏着的那一行（太阳、背诵的日周月年，热力图的年份和月份名，日程日历的日期范围，项目看板的"项目 ＋"）什么时候滑出来：
  //   鼠标在卡片里、离卡片上边不到 40 像素 → 给卡片加 is-top，那一行滑出来（样式见 styles.css 里各自的 .is-top 规则）
  //   已经滑出来了 → 鼠标还在那一行上（离上边不超过那一行的高 + 6 像素）就一直留着
  //   鼠标往下移出这个范围、或者离开卡片 → 去掉 is-top，滑回去
  // 例：鼠标从卡片中间移过 → 不出来；移到卡片顶上那一条 → 出来；再往下移到正文 → 收回去
  watchTop(card) {
    const BARS = '.onl-isle-top, .onl-heat-top, .onl-game-weekhead, .onl-game-kanbar';
    card.addEventListener('mousemove', (e) => {
      const y = e.clientY - card.getBoundingClientRect().top;
      const bar = card.querySelector(BARS);
      const keep = card.hasClass('is-top') && bar ? bar.offsetHeight + 6 : 40;
      card.toggleClass('is-top', y < Math.max(40, keep));
    });
    card.addEventListener('mouseleave', () => card.removeClass('is-top'));
  }

  // ---- 右键菜单 ----
  // 每个菜单的最后一段都是"这一块"的选项（addBlockItems），所以在卡片、列标题、某一天上右键，也能直接改这一块

  // 一项带颜色的二级菜单：点一种颜色 → obj[k] 改成它
  colorItems(m, e, title, obj, k) {
    this.plugin.addSubmenu(m, title, 'palette', e, (sub) => {
      // 第一项"跟随主题"：用主页统一的颜色（GAME_ACCENT，Anki 是 GAME_ANKI）；选了下面某个颜色 → 记下 obj[k + 'Picked'] = true，这一块就用你选的
      sub.addItem((i) => i.setTitle('跟随主题').setIcon('circle-dashed').setChecked(!obj[k + 'Picked']).onClick(() => { delete obj[k + 'Picked']; this.plugin.save(); this.render(); }));
      sub.addSeparator();
      GAME_COLORS.forEach((c) => sub.addItem((i) => {
        i.setTitle(c.name).setChecked(!!obj[k + 'Picked'] && obj[k] === c.hex).onClick(() => { obj[k] = c.hex; obj[k + 'Picked'] = true; this.plugin.save(); this.render(); });
        const dot = i.dom.querySelector('.menu-item-icon');
        if (dot) dot.innerHTML = `<span class="onl-menu-dot" style="background:${c.hex}"></span>`;
      }));
    });
  }

  // 一项打勾的开关：点一下 → obj[k] 在 true / false 之间换
  toggleItem(m, title, obj, k) {
    m.addItem((i) => i.setTitle(title).setChecked(!!obj[k]).onClick(() => { obj[k] = !obj[k]; this.plugin.save(); this.render(); }));
  }

  // "这一块"的选项，每一块都是这个顺序：编辑…（有设置窗口的块才有）、这一块常用的几项 | 换位置、占满一行、恢复默认大小（拖过大小才有）| 添加、加回隐藏的块（有才有）、恢复默认设置…、从主页隐藏这一块（数字这一块没有）
  // skipEdit 为 true → 不加"编辑…"（调用的地方自己已经加过了）
  // moveKey：右键数字小方块时是那个方块自己（"num:编号"），换位置只挪它
  addBlockItems(m, e, key, skipEdit, moveKey) {
    // 有设置窗口的块（太阳那一块没有设置窗口，不加"编辑…"）
    const labels = { banner: '横幅', quote: '摘句卡', heat: '热力图', nums: '数字', cal: '日程日历', board: '项目看板', focus: '专注计时', anki: 'Anki' };
    const c = this.g[key];
    // 摘句卡的句子写在横幅的设置里 → "编辑摘句卡…"打开横幅的设置窗口
    if (!skipEdit && labels[key]) m.addItem((i) => i.setTitle(`编辑${labels[key]}…`).setIcon('settings-2').onClick(() => new GameBlockModal(this.plugin, key === 'quote' ? 'banner' : key).open()));
    if (key === 'quote') m.addItem((i) => i.setTitle('换一句').setIcon('refresh-cw').onClick(() => {
      const bn = this.g.banner, n = (bn.quotes || []).filter((q) => q && q.text).length;
      if (n) { bn.qi = ((bn.qi || 0) + 1) % n; this.plugin.save(); this.render(); }
    }));
    if (key === 'banner') {
      m.addItem((i) => i.setTitle('换一张').setIcon('refresh-cw').onClick(() => this.plugin.nextGameBanner()));
      if (c.source === 'unsplash' && c.today && c.today.credit) {
        const url = `${c.today.link}${c.today.link.includes('?') ? '&' : '?'}utm_source=onenote_layout&utm_medium=referral`;
        m.addItem((i) => i.setTitle(`摄影师：${c.today.credit} / Unsplash`).setIcon('camera').onClick(() => window.open(url)));
      }
      if (c.source === 'unsplash' && c.today && c.today.page) {
        m.addItem((i) => i.setTitle('在 Unsplash 上看这张图').setIcon('external-link').onClick(() => window.open(c.today.page)));
      }
      // 图是从网上来的（Unsplash，或者"一直用同一张"填的 https 链接）→ 可以另存；库里本来就有的图不用另存
      const web = c.source === 'unsplash' ? c.today && c.today.src : c.source === 'image' && /^https?:\/\//.test(c.image || '') ? c.image : '';
      if (web) m.addItem((i) => i.setTitle('另存这张图').setIcon('download').onClick(() => this.plugin.saveCoverImage(web, c.source === 'unsplash' ? c.today.credit : '')));
    }
    if (key === 'cal') {
      this.plugin.addSubmenu(m, '今天这一栏的宽度', 'columns-3', e, (sub) => {
        [1, 1.5, 2, 2.5, 3].forEach((r) => sub.addItem((i) => i.setTitle(r === 1 ? '和别的天一样宽' : `别的天的 ${r} 倍`).setChecked((c.todayWidth || 2) === r)
          .onClick(() => { c.todayWidth = r; this.plugin.save(); this.render(); })));
      });
    }
    // 热力图：看月还是看年（和卡片顶上那条里的"月 年"一样）；颜色是固定的十档色卡，没有颜色选项
    if (key === 'heat') {
      this.plugin.addSubmenu(m, '显示', 'calendar-range', e, (sub) => {
        [['month', '月'], ['year', '年']].forEach(([k, name]) => sub.addItem((i) => i.setTitle(name).setChecked((c.view === 'month' ? 'month' : 'year') === k)
          .onClick(() => { c.view = k; this.plugin.save(); this.render(); })));
      });
    }
    // Anki、背诵星星：马上问一次 Anki（不等 1 分钟的缓存），重画
    if (key === 'anki' || key === 'stars') m.addItem((i) => i.setTitle('刷新').setIcon('refresh-cw').onClick(async () => { await this.plugin.ankiToday(true); this.render(); }));
    if (key === 'focus') this.plugin.addSubmenu(m, '5 分钟到了之后', 'flag', e, (sub) => this.plugin.afterRampItems(sub, () => this.render()));
    if (key === 'focus' || key === 'anki') this.colorItems(m, e, '颜色', c, 'color');
    // 日程、看板、专注、Anki 四块卡片顶边那条细线的颜色；"跟随主题"就是默认那几种（见 styles.css 里的 --onl-cardtop）
    if (['cal', 'board', 'focus', 'anki'].includes(key)) this.colorItems(m, e, '顶线颜色', c, 'top');
    if (key === 'cal') {
      m.addItem((i) => i.setTitle('新建今天的日程').setIcon('plus').onClick(() => this.plugin.newGameEvent(moment().startOf('day'))));
      if (!this.weekStart.isSame(moment().startOf('isoWeek'), 'day')) {
        m.addItem((i) => i.setTitle('回到这一周').setIcon('calendar').onClick(() => { this.weekStart = moment().startOf('isoWeek'); this.render(); }));
      }
      this.toggleItem(m, '卡片里显示任务', c, 'showTasks');
      this.colorItems(m, e, '卡片颜色', c, 'color');
    }
    if (key === 'board') {
      // 放进哪一列：设置里选的那一列；没选 → 第一列；一列都没有 → 未分组（菜单上写的和真正放进去的一样）
      const into = c.newGroup || (c.groups[0] && c.groups[0].name) || null;
      m.addItem((i) => i.setTitle(`新建项目（放进 ${into || '未分组'}）`).setIcon('plus').onClick(() => this.plugin.newGameProject(into)));
      m.addItem((i) => i.setTitle('添加分组…').setIcon('columns-3').onClick(() => new NameModal(this.app, `新分组的名字（就是 ${c.prop} 的值）`, '', async (name) => {
        if (!c.groups.some((x) => x.name === name)) c.groups.push({ name, color: gameAutoColor(name) });
        await this.plugin.save(); this.render();
      }).open()));
      m.addItem((i) => i.setTitle('全部展开').setIcon('chevrons-up-down').onClick(() => { c.collapsed = {}; this.plugin.save(); this.render(); }));
      m.addItem((i) => i.setTitle('全部收起').setIcon('chevrons-down-up').onClick(() => {
        this.contentEl.querySelectorAll('.onl-game-col').forEach((col) => { c.collapsed[col.dataset.group || ''] = true; });
        this.plugin.save(); this.render();
      }));
      this.plugin.addSubmenu(m, '卡片上显示', 'eye', e, (sub) => {
        this.toggleItem(sub, '日期', c, 'showDate');
        this.toggleItem(sub, '分组标签', c, 'showChip');
        this.toggleItem(sub, '任务', c, 'showTasks');
      });
      this.colorItems(m, e, '进度条颜色', c, 'color');
    }
    m.addSeparator();
    // 不用拖也能换位置：上移一位、下移一位、移到最前、移到最后（横幅一直在最上面）
    if (key !== 'banner') {
      const keys = () => this.blockKeys();
      const mk = moveKey || key;
      if (keys().includes(mk)) {
      const move = (to) => {
        const all = keys().filter((k) => k !== mk);
        const i = keys().indexOf(mk);
        const j = to === 'up' ? i - 1 : to === 'down' ? i + 1 : to === 'first' ? 1 : all.length;
        all.splice(Math.max(1, Math.min(all.length, j)), 0, mk);
        this.g.order = all; this.plugin.save(); this.render();
      };
      this.plugin.addSubmenu(m, '换位置', 'move', e, (sub) => {
        sub.addItem((i) => i.setTitle('上移一位').setIcon('arrow-up').onClick(() => move('up')));
        sub.addItem((i) => i.setTitle('下移一位').setIcon('arrow-down').onClick(() => move('down')));
        sub.addItem((i) => i.setTitle('移到最前').setIcon('arrow-up-to-line').onClick(() => move('first')));
        sub.addItem((i) => i.setTitle('移到最后').setIcon('arrow-down-to-line').onClick(() => move('last')));
      });
      }
    }
    if (key !== 'nums' && key !== 'banner') {
      const l0 = this.g.layout[key] || {};
      m.addItem((i) => i.setTitle('占满一行').setIcon('move-horizontal').setChecked(!!l0.full).onClick(() => {
        const l = this.g.layout[key] || {};
        if (l.full) delete l.full; else { l.full = true; delete l.w; }
        this.g.layout[key] = l;
        this.plugin.save(); this.render();
      }));
    }
    const lay = this.g.layout[key];
    if (lay && (lay.w || lay.h)) {
      m.addItem((i) => i.setTitle('恢复默认大小').setIcon('maximize-2').onClick(() => { delete this.g.layout[key]; this.plugin.save(); this.render(); }));
    }
    // 每一块最后都是这几项：添加、加回隐藏的块（有隐藏的才有）、恢复默认设置…、从主页隐藏这一块
    m.addSeparator();
    this.addMenuAdd(m, e);
    this.addMenuHidden(m, e);
    // 摘句卡没有自己的设置（句子在横幅里），不加"恢复默认设置…"
    if (key !== 'quote') m.addItem((i) => i.setTitle('恢复默认设置…').setIcon('rotate-ccw').onClick(() => {
      new ConfirmModal(this.app, `把${labels[key]}的设置（标签、属性、颜色、显示开关${key === 'board' ? '、分组' : ''}${key === 'nums' ? '、所有数字' : ''}）都改回默认？笔记本身不动。`, () => {
        this.g[key] = JSON.parse(JSON.stringify(GAME_DEFAULTS[key]));
        this.plugin.save(); this.render();
      }, '恢复').open();
    }));
    // 数字这一块总是画着（数字是一个一个删的，在数字小方块的右键菜单里）
    if (key !== 'nums') m.addItem((i) => i.setTitle('从主页隐藏这一块').setIcon('eye-off').onClick(() => this.hideBlock(key)));
  }

  // 一张卡片的右键菜单；kind 是 'board'（项目看板）或 'cal'（日程日历）
  //   打开（浮动窗口）、在新标签页中打开、在桌面小窗口里打开
  //   看板：移到分组、放进日程日历（变成这一周某一天的日程，和拖进日历一样，见 dropOnGameDay）
  //   日历：移到哪一天、放进项目看板（变成某一列的项目，和拖进看板一样，见 dropOnGameColumn）
  //   重命名、复制链接、归档（看板）、在文件列表中显示、删除，最后是这一块的选项（单独一天的小窗口里没有这一块的选项）
  cardMenu(e, f, kind) {
    e.preventDefault(); e.stopPropagation();
    const p = this.plugin;
    const m = new Menu();
    m.addItem((i) => i.setTitle('打开').setIcon('file-text').onClick(() => new GameNoteModal(p, f).open()));
    m.addItem((i) => i.setTitle('在新标签页中打开').setIcon('file-plus').onClick(() => this.app.workspace.getLeaf('tab').openFile(f)));
    m.addItem((i) => i.setTitle('在桌面小窗口里打开').setIcon('picture-in-picture-2').onClick(() => p.openDesktopCard(f)));
    const weekNames = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    if (kind === 'board') {
      const b = this.g.board;
      const cur = gameFm(this.app, f)[b.prop];
      const names = b.groups.map((x) => x.name);
      if (cur && !names.includes(String(cur))) names.push(String(cur));
      p.addSubmenu(m, '移到分组', 'columns-3', e, (sub) => {
        names.forEach((n) => sub.addItem((i) => i.setTitle(n).setChecked(String(cur ?? '') === n).onClick(() => p.setGameStatus(f, n))));
        sub.addItem((i) => i.setTitle('未分组').setChecked(cur === undefined || cur === null || cur === '').onClick(() => p.setGameStatus(f, null)));
      });
      p.addSubmenu(m, '放进日程日历', 'calendar', e, (sub) => {
        for (let k = 0; k < 7; k++) {
          const day = this.weekStart.clone().add(k, 'days');
          sub.addItem((i) => i.setTitle(`${day.format('M/D')} ${weekNames[k]}`).onClick(() => p.dropOnGameDay(f, day)));
        }
      });
    } else {
      const cal = this.g.cal, b = this.g.board;
      const cur = gameDate(this.app, f, cal.dateProp);
      p.addSubmenu(m, '移到哪一天', 'calendar', e, (sub) => {
        for (let k = 0; k < 7; k++) {
          const day = this.weekStart.clone().add(k, 'days');
          sub.addItem((i) => i.setTitle(`${day.format('M/D')} ${weekNames[k]}`).setChecked(!!cur && cur.isSame(day, 'day')).onClick(() => p.moveGameDate(f, day)));
        }
        sub.addSeparator();
        sub.addItem((i) => i.setTitle('下一周同一天').onClick(() => p.moveGameDate(f, (cur || moment()).clone().startOf('day').add(1, 'week'))));
      });
      p.addSubmenu(m, '放进项目看板', 'columns-3', e, (sub) => {
        b.groups.forEach((g) => sub.addItem((i) => i.setTitle(g.name).onClick(() => p.dropOnGameColumn(f, g.name))));
        sub.addItem((i) => i.setTitle('未分组').onClick(() => p.dropOnGameColumn(f, null)));
      });
    }
    m.addItem((i) => i.setTitle('重命名…').setIcon('pencil').onClick(() => p.rename(f)));
    m.addItem((i) => i.setTitle('复制链接').setIcon('link').onClick(() => p.copyLink(f)));
    if (kind === 'board') {
      m.addItem((i) => i.setTitle(`归档这个项目（到"${this.g.board.archive}"）`).setIcon('archive').onClick(() => p.archiveGameDone([f], false)));
    }
    m.addSeparator();
    p.addRevealItems(m, f);
    m.addItem((i) => { i.setTitle(kind === 'board' ? '删除这个项目' : '删除这条日程').setIcon('trash').onClick(() => p.remove(f, '笔记')); if (i.setWarning) i.setWarning(true); });
    if (this.getViewType() !== GAME_DAY_VIEW) { m.addSeparator(); this.addBlockSub(m, e, kind); }
    m.showAtMouseEvent(e);
  }

  // 给 el 加上四条边、四个角，都能拖着改大小：上 n、下 s、左 w、右 e，四个角 nw、ne、sw、se；鼠标移到 el 上时右下角显示一个小三角
  // 拖完松手 → onDone(宽, 高, 左边空白, 上边空白, 右边伸出去多少)：没动到的是 null（只拖了右边 → 高、左、上都是 null）
  // 双击某条边或角 → onReset('w' 或 'h' 或 'wh')：
  //   左边、右边 → 'w'，恢复默认宽，左边的空白、右边伸出去的也去掉
  //   上边、下边 → 'h'，恢复默认高，上边空出来的也去掉
  //   四个角 → 'wh'，两个都恢复
  addHandles(el, onDone, onReset) {
    for (const dir of ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se']) {
      const hnd = el.createDiv(`onl-game-rs onl-game-rs-${dir}`);
      hnd.addEventListener('pointerdown', (e) => this.startResize(e, el, dir, onDone));
      hnd.addEventListener('dblclick', (e) => { e.stopPropagation(); onReset(dir.length === 2 ? 'wh' : 'we'.includes(dir) ? 'w' : 'h'); });
    }
  }

  // 拖一条边或一个角改 el 的大小：dir 里有 e（右边）、w（左边）、s（下边）、n（上边）
  //   右边、下边：往外拖变大，往里拖变小；左上角的位置不动；右边最多拖到整个视图的右边（页面右边的留白也能占）
  //   左边：往右拖 → 卡片从左边变窄，左边空出来；往左拖 → 卡片往左伸，最多伸到整个视图的左边（页面左边的留白、前一块的位置都能占，会盖在前一块上）
  //     左边伸出去多少记成 el 左边的空白 margin-left（往左伸是负数）
  //   上边：同样，往下拖 → 从上边变矮；往上拖 → 往上伸，最多伸到主页最上面（margin-top，往上伸是负数）
  // 最窄 80 像素，最矮 60 像素；松开鼠标时调 onDone(宽, 高, 左边空白, 上边空白)
  // 例：卡片 400 宽、离视图左边 300 像素 → 左边往左拖 250 → 650 宽、margin-left −250；再往左拖 100 → 只能再伸 50（到视图左边为止）
  startResize(e, el, dir, onDone) {
    e.preventDefault();
    e.stopPropagation();
    // 整页等比缩放着（fitLock 给主页设了 zoom，例如 0.5）：鼠标走的是屏幕上的距离，卡片的宽高是缩放前的数
    //   → 下面全用缩放前的数算：卡片的位置、大小用 offsetLeft/offsetWidth 量（不受缩放影响），鼠标走的距离除以 zoom
    // 例：zoom 0.5 时鼠标往右拖 50 → 卡片宽 +100，屏幕上看正好跟着鼠标走 50
    const pageEl = el.closest('.onl-game') || el.parentElement;
    const z = parseFloat(pageEl.style.zoom) || 1;
    const offs = (n) => { let x = 0, y = 0; for (let k = n; k; k = k.offsetParent) { x += k.offsetLeft; y += k.offsetTop; } return [x, y]; };
    const [ex, ey] = offs(el), [px, py] = offs(pageEl);
    const r = { left: ex - px, top: ey - py, width: el.offsetWidth, height: el.offsetHeight };
    r.right = r.left + r.width;
    const x0 = e.clientX, y0 = e.clientY;
    const cs = getComputedStyle(el), ml0 = parseFloat(cs.marginLeft) || 0, mt0 = parseFloat(cs.marginTop) || 0;
    // 能伸到哪（都是从主页左上角量的、缩放前的数）：
    //   左、右：到整个视图（主页能滚动的那一层）的左右两边（右边量到滚动条左边为止：clientWidth 不含滚动条）；主页比视图窄时两边的留白也能占
    //   上：到主页最上面
    const viewEl = el.closest('.onl-game-root') || pageEl;
    const vr = viewEl.getBoundingClientRect(), pr = pageEl.getBoundingClientRect();
    const padL = (pr.left - vr.left) / z, padR = (vr.left + viewEl.clientWidth - pr.right) / z;
    const roomL = r.left + Math.max(0, padL), roomR = pageEl.offsetWidth - r.right + Math.max(0, padR), roomT = r.top;
    // 页面内容区的右边（不含右边留白）：卡片右边超出它的那一截记成负的 margin-right，这一截不占这一排的地方，卡片不会被挤到下一排
    const contentR = pageEl.offsetWidth - (parseFloat(getComputedStyle(pageEl).paddingRight) || 0);
    const horiz = dir.includes('e') || dir.includes('w'), vert = dir.includes('n') || dir.includes('s');
    el.addClass('is-resizing');
    const move = (ev) => {
      const dx = (ev.clientX - x0) / z, dy = (ev.clientY - y0) / z;
      if (dir.includes('e')) {
        const w = Math.max(80, r.width + Math.min(roomR, dx));
        el.style.flex = '0 0 auto'; el.style.maxWidth = 'none'; el.style.width = `${w}px`;
        el.style.marginRight = `${-Math.max(0, Math.round(r.left + w - contentR))}px`;
      }
      if (dir.includes('w')) {
        // 左边挪了多少：往左最多挪到视图左边（d ≥ −roomL），往右不能让宽小于 80（d ≤ 宽 − 80）
        const d = Math.max(-roomL, Math.min(r.width - 80, dx));
        el.style.flex = '0 0 auto'; el.style.maxWidth = 'none'; el.style.width = `${r.width - d}px`; el.style.marginLeft = `${ml0 + d}px`;
      }
      if (dir.includes('s')) { el.style.height = `${Math.max(60, r.height + dy)}px`; el.addClass('is-sized'); }
      if (dir.includes('n')) {
        const d = Math.max(-roomT, Math.min(r.height - 60, dy));
        el.style.height = `${r.height - d}px`; el.style.marginTop = `${mt0 + d}px`; el.addClass('is-sized');
      }
      if (el._onResize) el._onResize();
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      el.removeClass('is-resizing');
      const cs2 = getComputedStyle(el);
      onDone(horiz ? Math.round(el.offsetWidth) : null, vert ? Math.round(el.offsetHeight) : null,
        dir.includes('w') ? Math.round(parseFloat(cs2.marginLeft) || 0) : null, dir.includes('n') ? Math.round(parseFloat(cs2.marginTop) || 0) : null,
        dir.includes('e') ? Math.round(parseFloat(cs2.marginRight) || 0) : null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
  }

  // ---- 0. 横幅 ----
  // 图（从 plugin.gameBannerImage 取）贴着页面顶部、左右铺满，不虚化；标题和副标题按 textPos 放在图下面或者压在图上（见 GAME_DEFAULTS.banner）
  // 取图失败 → 图的位置显示一段浅色渐变，中间写失败的原因
  async drawBanner(box) {
    const bn = this.g.banner;
    const card = this.block(box, 'onl-game-banner', 'banner', '横幅');
    const outer = card.parentElement;
    const pos = bn.textPos || 'hero';
    // 默认高度：图上放大标题 → 图 300 像素；标题在图下面 → 图 380 像素加下面两行字；拖过下边 → 用拖出来的高度（摘句卡另算，接在下面）
    if (!(this.g.layout.banner && this.g.layout.banner.h)) outer.style.height = pos === 'hero' ? 'auto' : '460px';
    outer.toggleClass('is-hero', pos === 'hero');
    const pic = await this.plugin.gameBannerImage();
    // 头图主题开着 → 看看头图换没换，换了就重新取色
    if (this.plugin.skinTheme.ready) this.plugin.skinTheme.refresh();
    const img = card.createDiv('onl-game-bannerimg');
    if (pic && pic.src) img.style.backgroundImage = `url("${pic.src}")`;
    else img.createDiv({ cls: 'onl-game-bannermsg', text: (pic && pic.error) || '还没有图' });
    // 图上不写摄影师名字（看着分心）；名字在横幅的右键菜单里（见 addBlockItems）
    // 标题和副标题：两个都不显示（或者都没写）→ 不放；
    // textPos 是 'below' → 放在图下面；别的 → 压在图上对应的位置（白字带阴影）
    const showT = bn.showTitle !== false && (bn.title || bn.greet), showS = bn.showSub !== false && bn.subtitle;
    // textPos 是 'hero'（参考图的样子）→ 图上左边从上到下：今天的日期、大标题、副标题；右上角一行小字 tag
    // 例：2026年11月10日 星期二 / 在知识的宇宙里，没有一场偶遇是多余的 / Everything will eventually converge here.
    if (pos === 'hero') {
      const text = img.createDiv('onl-game-bannertext is-hero');
      const now = moment();
      text.createDiv({ cls: 'onl-game-bannerdate', text: `${now.format('YYYY年M月D日')} 星期${'日一二三四五六'[now.day()]}` });
      if (showT) text.createDiv({ cls: 'onl-game-bannertitle', text: gameGreet(bn) });
      if (showS) text.createDiv({ cls: 'onl-game-bannersub', text: bn.subtitle });
      if (bn.tag) img.createDiv({ cls: 'onl-game-bannertag', text: bn.tag });
    } else if (showT || showS) {
      const text = (pos === 'below' ? card : img).createDiv(`onl-game-bannertext is-${pos}`);
      if (showT) text.createDiv({ cls: 'onl-game-bannertitle', text: gameGreet(bn) });
      if (showS) text.createDiv({ cls: 'onl-game-bannersub', text: bn.subtitle });
    }
  }

  // 摘句卡（白底）：左边配图（没填就不放），右边小字标签、句子、出处；换下一句在右键菜单里（"换一句"）
  // 句子在横幅右键 →"编辑…"里写，一行一句："句子 | 出处 | 配图"，后两样可以不写
  // 例：写了三句，现在显示第 2 句 → 右键"换一句"显示第 3 句，再换回到第 1 句；记在 banner.qi 里，下次打开接着显示这一句
  // 摘句卡这一块：能单独拖位置、拖大小（拖矮了句子行数跟着少、放不下的用"…"收尾，拖高了句子在中间）
  drawQuoteBlock(box) {
    const inner = this.block(box, 'onl-game-quoteblock', 'quote', '摘句卡');
    this.drawQuote(inner, this.g.banner);
  }

  drawQuote(card, bn) {
    const box = card.createDiv('onl-game-quote');
    const qs = (bn.quotes || []).filter((q) => q && q.text);
    if (!qs.length) {
      box.addClass('is-empty');
      box.createDiv({ cls: 'onl-game-quotetext', text: '右键横幅 → 编辑…，写几句喜欢的话' });
      return;
    }
    const pic = box.createDiv('onl-game-quotepic');
    const body = box.createDiv('onl-game-quotebody');
    const label = bn.quoteLabel ? body.createDiv({ cls: 'onl-game-quotelabel', text: bn.quoteLabel }) : null;
    const text = body.createDiv('onl-game-quotetext');
    const from = body.createDiv('onl-game-quotefrom');
    const show = () => {
      const q = qs[(bn.qi || 0) % qs.length];
      text.setText(q.text);
      from.setText(q.from || ''); from.toggle(!!q.from);
      const src = !q.image ? '' : /^https?:/.test(q.image) ? q.image : (() => { const f = this.app.vault.getAbstractFileByPath(q.image); return f instanceof TFile ? this.app.vault.getResourcePath(f) : ''; })();
      pic.style.backgroundImage = src ? `url("${src}")` : '';
      pic.toggle(!!src);
    };
    show();
    if (label) label.toggle(true);
  }

  // ---- 1. 热力图 ----
  // 从 (weeks - 1) 周前的星期一画到今天；一列是一周，一行是星期几
  // 格子颜色按这一天有几篇笔记：0 篇灰色，1 / 2 / 3 / 4 篇以上颜色一级比一级深
  // ---- 专注计时 ----
  // 左边是照 Focus Pad 原版做的计时卡片（尺寸、颜色、动画都照原版）：
  //   顶部一条胶囊：FOCUS、剩下的时间；右上角圆按钮切换"任务专注"和"自由专注"
  //   "NOW 方框任务  Focus 已专注时间"：点它从项目、日程里选一个还没勾的方框任务
  //   弧线：走过的部分变色；白天弧上是小太阳，21 点到早上 6 点换成月亮（今天的月相）
  //   状态、时长按钮（最后一个＋自己填）、开始/继续、暂停、重置、完成
  //   专注中整张卡片上下浮动 3 像素（3.6 秒一个来回），弧线外面一圈光一闪一闪（2.4 秒）；时间到了卡片发两次橙光
  // 右边：柱状图，可以切换每日（最近 14 天）、每周（最近 12 周）、每月（最近 12 个月）专注了多少分钟，下面一行是今天、本周、本月的合计
  // 太阳和专注时长分布两块现在看的是哪一段时间，返回 { range, off, from, to, logs 这段时间里的专注, gives 这段时间里的放弃 }
  // range：day 日 / week 周 / month 月 / year 年（存在设置里）；this.focusOff：往前（负）往后（正）翻了几段，0 是这一段（不存，重开主页回到 0）
  // 例：在"周"上点一下左箭头 → focusOff 是 −1，from / to 是上一周的周一 0 点到周日 24 点，两块都显示上一周
  focusPeriod() {
    const p = this.plugin, g = this.g.focus;
    const range = ['day', 'week', 'month', 'year'].includes(g.range) ? g.range : 'day';
    const off = this.focusOff || 0;
    const unit = { day: 'day', week: 'isoWeek', month: 'month', year: 'year' }[range];
    const from = moment().add(off, range).startOf(unit), to = from.clone().endOf(unit);
    const logs = p.settings.focusLog.filter((x) => moment(x.end).isBetween(from, to, null, '[]'));
    const gives = (p.settings.focusGiveups || []).filter((x) => moment(x.at).isBetween(from, to, null, '[]'));
    return { range, off, from, to, logs, gives };
  }

  // 太阳这一块（照 Forest 的统计页）：天空里一块斜着看的云台，每满 60 分钟专注是一个立在格子上的小太阳（都一样大，不动；没满的那个从下往上画一部分）
  // 上面：日 / 周 / 月 / 年，下面一行这一段专注了多久，左右箭头翻前一段、后一段（翻到这一段就不能再往后）；右下角：像素小太阳 + 收集到几个满的太阳
  drawSuns(box) {
    const p = this.plugin, g = this.g.focus;
    const inner = this.block(box, 'onl-game-suns', 'suns', '太阳');
    const { range, off, from, to, logs } = this.focusPeriod();
    const sky = inner.createDiv('onl-isle');
    // 最上面一行：左箭头、日 / 周 / 月 / 年、右箭头。平常收在卡片上边外面看不见；鼠标移到这一块上 → 从上面滑下来，盖在天空上（不占天空的地方）
    const top = sky.createDiv('onl-isle-top');
    const prev = top.createDiv({ cls: 'onl-isle-arrow', attr: { 'aria-label': '前一段' } }); setIcon(prev, 'chevron-left');
    const tabs = top.createDiv('onl-isle-tabs');
    for (const [k, name] of [['day', '日'], ['week', '周'], ['month', '月'], ['year', '年']]) {
      const t = tabs.createDiv({ cls: 'onl-isle-tab' + (range === k ? ' is-on' : ''), text: name });
      t.onclick = () => { g.range = k; this.focusOff = 0; p.save(); this.render(); };
    }
    const next = top.createDiv({ cls: 'onl-isle-arrow' + (off >= 0 ? ' is-off' : ''), attr: { 'aria-label': '后一段' } }); setIcon(next, 'chevron-right');
    // 左下角：这一段一共专注了多久（和右下角太阳、放弃的计数一样，压在天空上，不占天空的地方）（不再写日期，日期在旁边专注时长分布那一块的标题里有）
    //   看的是这一段（没翻过）→ 今日 / 本周 / 本月 / 今年专注 …
    //   往前翻过 → 写短一点的是哪一段，再写专注了多久
    // 例：日、没翻 → "今日专注 1 小时 20 分钟"；日、往前翻一天 → "11月9日 专注 35 分钟"；周、往前翻一周 → "11月2日那周 专注 6 小时"
    const sum = logs.reduce((a2, x) => a2 + x.min, 0), hh = Math.floor(sum / 60), mm = Math.round(sum - hh * 60);
    const dur = hh && mm ? `${hh} 小时 ${mm} 分钟` : hh ? `${hh} 小时` : `${mm} 分钟`;
    const which = off === 0 ? { day: '今日', week: '本周', month: '本月', year: '今年' }[range]
      : range === 'day' ? from.format('M月D日 ') : range === 'week' ? from.format('M月D日那周 ') : range === 'month' ? from.format('YYYY年M月 ') : from.format('YYYY年 ');
    const dateText = `${which}专注 ${dur}`;
    prev.onclick = () => { this.focusOff = off - 1; this.render(); };
    next.onclick = () => { if (off < 0) { this.focusOff = off + 1; this.render(); } };
    // 用户说先不要画夜晚：这一块一直是白天（计时卡片的白天 / 夜间不受影响）；以后要夜晚，把 night 改回下面注释里的算法
    // const hr = new Date().getHours(); g.theme === 'night' || (g.theme !== 'day' && (hr >= 21 || hr < 6))
    const night = false;
    sky.toggleClass('is-night', night);
    // 鼠标在天空上滚滚轮 → 放大、缩小云台（放大多少记在 focus.skyZoom 里，下次打开还是这么大）
    gamePixelSky(sky.createDiv('onl-isle-stage'), logs, from.valueOf(), night, {
      zoom: g.skyZoom || 1,
      onZoom: (z) => { g.skyZoom = z; clearTimeout(this._skyZoomSave); this._skyZoomSave = setTimeout(() => p.save(), 500); },
    });
    sky.createDiv({ cls: 'onl-isle-date', text: dateText });
    const count = sky.createDiv('onl-isle-count');
    // 收集到的太阳：满 60 分钟的才算（没满的那个不算）；前面是和云台上一样的像素小太阳（放弃的次数不再显示）
    const fullSuns = gameSunHours(logs).filter((s2) => s2.fill >= 60 - 1e-6).length;
    const sn = count.createSpan({ cls: 'onl-isle-n', attr: { 'aria-label': '收集到的太阳（每满 60 分钟一个）' } });
    sn.appendChild(gameSunCanvas()).addClass('onl-isle-ic-pixsun');
    sn.appendText(String(fullSuns));
  }

  // 专注时长分布这一块：和太阳那一块看同一段时间（在太阳那一块切日 / 周 / 月 / 年、翻前后）
  // 标题右边写是哪一段；下面总专注时长；柱状图：日按 24 小时、周按 7 天、月按日期、年按 12 个月
  async drawFocus(box) {
    const inner = this.block(box, 'onl-game-focus', 'focus', '专注');
    const { range, from, to, logs } = this.focusPeriod();
    const dist = inner.createDiv('onl-isle-dist');
    const head = dist.createDiv('onl-isle-dist-head');
    head.createDiv({ cls: 'onl-isle-dist-title', text: '专注时长分布' });
    head.createDiv({ cls: 'onl-isle-dist-when', text: gamePeriodLabel(range, from, to) });
    const total = logs.reduce((a2, x) => a2 + x.min, 0);
    const tl = dist.createDiv('onl-isle-total');
    tl.appendText('总专注时长：');
    const h = Math.floor(total / 60), m = Math.round(total - h * 60);
    if (h) { tl.createSpan({ cls: 'onl-isle-num', text: String(h) }); tl.appendText(' 小时 '); }
    tl.createSpan({ cls: 'onl-isle-num', text: String(m) }); tl.appendText(' 分钟');
    const weekNames = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    const items = [];
    const sumIn = (a2, b2) => Math.round(logs.filter((x) => x.end >= a2 && x.end <= b2).reduce((s2, x) => s2 + x.min, 0));
    if (range === 'day') for (let hh = 0; hh < 24; hh++) { const a2 = from.clone().hour(hh), v = sumIn(a2.valueOf(), a2.clone().endOf('hour').valueOf()); items.push({ label: hh % 6 ? '' : String(hh), value: v, tip: `${hh}:00–${hh + 1}:00 · ${gameMinText(v)}` }); }
    else if (range === 'year') for (let mm = 0; mm < 12; mm++) { const a2 = from.clone().month(mm), v = sumIn(a2.valueOf(), a2.clone().endOf('month').valueOf()); items.push({ label: String(mm + 1), value: v, tip: `${mm + 1}月 · ${gameMinText(v)}`, now: a2.isSame(moment(), 'month') }); }
    else for (const d = from.clone(); d.isBefore(to); d.add(1, 'day')) {
      const v = sumIn(d.valueOf(), d.clone().endOf('day').valueOf());
      items.push({ label: range === 'week' ? weekNames[d.isoWeekday() - 1] : d.date() === 1 || d.date() % 5 === 0 ? String(d.date()) : '', value: v, tip: `${d.format('M月D日')} ${weekNames[d.isoWeekday() - 1]} · ${gameMinText(v)}`, now: d.isSame(moment(), 'day') });
    }
    gameBars(dist, items, '#f39a62', (v) => (v >= 120 ? `${Math.round(v / 60 * 10) / 10}h` : `${Math.round(v)}m`), 'min');
  }

  // 画计时卡片，放进 wrap；主页（drawFocus）和桌面小窗口（FocusView）都用它
  // 在主页上：按住卡片空白处拖到 Obsidian 窗口外面松手 → 在松手的地方开桌面小窗口（openFocusWindow）
  // 在桌面小窗口里：按住卡片空白处能拖着窗口走；右键 → 放回主页
  async drawFocusCard(wrap) {
    const p = this.plugin, g = this.g.focus;
    const popped = this instanceof FocusView;
    const card = wrap.createDiv('onl-fp');
    const head = card.createDiv('onl-fp-header');
    const meta = head.createDiv('onl-fp-meta');
    // FOCUS 右边同一行写正在专注的方框任务（没绑定任务就不写），鼠标停上去显示它在哪篇笔记里
    // 例：FOCUS  理解防御机制
    const labelEl = meta.createDiv({ cls: 'onl-fp-label', text: 'FOCUS' });
    const nowTask = labelEl.createSpan('onl-fp-nowtask');
    const time = meta.createDiv('onl-fp-time');
    const pin = card.createEl('button', { cls: 'onl-fp-pin', attr: { 'aria-label': '切换任务专注、自由专注' } });
    pin.createSpan();
    // 右上角叠在圆按钮旁边的 ＋ / −：收起时只有时间、弧线和一个按钮，点它展开成完整面板，再点收起
    const toggle = card.createEl('button', { cls: 'onl-fp-toggle', attr: { 'aria-label': '展开或收起' } });
    toggle.createSpan();
    toggle.onclick = () => { g.expanded = !g.expanded; p.save(); p.updateFocusUI(); };
    // 左下角的小太阳（晚上是小月亮）：点一下换 跟随时间 → 白天 → 夜间 → 跟随时间
    const themeBtn = card.createEl('button', { cls: 'onl-fp-themebtn' });
    themeBtn.onclick = () => { g.theme = { auto: 'day', day: 'night', night: 'auto' }[g.theme || 'auto']; p.save(); p.updateFocusUI(); };
    const modeBtn = card.createEl('button', { cls: 'onl-fp-mode' });
    const toggleMode = () => {
      g.mode = g.mode === 'free' ? 'task' : 'free';
      if (p.settings.focusRun) p.settings.focusRun.task = g.mode === 'free' ? '' : g.task || '';
      p.save(); p.updateFocusUI();
    };
    pin.onclick = toggleMode;
    modeBtn.onclick = toggleMode;

    // "NOW 方框任务"：上面盖一个看不见的下拉框，点这一行就弹出选择
    // 列出的方框：项目、日程笔记里还没勾的；项目已经在完成那一列（看板设置里的"哪一列算完成"），或者已经归档 → 不列
    const now = card.createDiv('onl-fp-task');
    now.createSpan({ cls: 'onl-fp-task-eyebrow', text: 'NOW' });
    const nowName = now.createSpan('onl-fp-task-name');
    const nowTime = now.createSpan('onl-fp-task-time');
    const sel = now.createEl('select', { cls: 'onl-fp-task-select' });
    sel.createEl('option', { value: '', text: '不绑定方框任务' });
    const open = [];
    const b = this.g.board;
    for (const f of this.app.vault.getMarkdownFiles()) {
      const kind = p.taskKind(f);
      if (!kind) continue;
      if (kind === '项目' && (p.isGameArchived(f) || String(gameFm(this.app, f)[b.prop] ?? '') === b.doneValue)) continue;
      const tasks = (await gameTasks(this.app, f)).filter((t) => !t.done && t.text.trim());
      if (tasks.length) open.push({ kind, f, tasks });
    }
    open.sort((x, y) => x.kind.localeCompare(y.kind) || x.f.basename.localeCompare(y.f.basename));
    const names = {};
    for (const o of open) {
      const grp = sel.createEl('optgroup', { attr: { label: `${o.kind} · ${o.f.basename}` } });
      for (const t of o.tasks) {
        const key = p.focusKey(o.f.path, t.text);
        const min = p.focusMinutes(key);
        grp.createEl('option', { value: key, text: t.text + (min ? `（已专注 ${gameMinText(min)}）` : '') });
        names[key] = t.text;
      }
    }
    // 自定义任务（不在任何笔记里的方框，自己起的名字，记在 g.customTasks，最近用的在前）：一组"自定义"；最后一项"＋ 新建自定义任务…"
    // 例：新建"读 DPO 论文" → g.customTasks 是 ['读 DPO 论文']，绑定的任务是 '::读 DPO 论文'（路径那半是空的）
    const customs = g.customTasks || [];
    if (customs.length) {
      const grp = sel.createEl('optgroup', { attr: { label: '自定义' } });
      for (const name of customs) {
        const key = p.focusKey('', name);
        const min = p.focusMinutes(key);
        grp.createEl('option', { value: key, text: name + (min ? `（已专注 ${gameMinText(min)}）` : '') });
        names[key] = name;
      }
    }
    sel.createEl('option', { value: '__new__', text: '＋ 新建自定义任务…' });
    if (customs.length) sel.createEl('option', { value: '__manage__', text: '管理自定义任务…' });
    // 绑定的方框已经勾掉了（或者删了）→ 下拉框里也留着它，免得显示成别的
    if (g.task && !names[g.task]) { sel.createEl('option', { value: g.task, text: g.task.split('::').slice(1).join('::') }); names[g.task] = g.task.split('::').slice(1).join('::'); }
    sel.value = g.task || '';
    sel.onchange = () => {
      if (sel.value === '__new__') { sel.value = g.task || ''; p.askCustomTask(); return; }
      if (sel.value === '__manage__') { sel.value = g.task || ''; new CustomTaskModal(p.app, p).open(); return; }
      g.task = sel.value;
      g.mode = 'task';
      if (p.settings.focusRun) p.settings.focusRun.task = sel.value;
      p.save(); p.updateFocusUI();
    };

    // 弧线：和原版一样，viewBox 240×150，从 (24,104) 画到 (216,104)、半径 100 的一段圆弧
    const NS = 'http://www.w3.org/2000/svg';
    const curveBox = card.createDiv('onl-fp-curvebox');
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 240 150');
    svg.classList.add('onl-fp-curve');
    curveBox.appendChild(svg);
    const uid = `onl-fp-${this.renderId}`;
    svg.innerHTML = `<defs>
      <filter id="${uid}-glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3.5" result="blur"/><feColorMatrix in="blur" type="matrix" values="1 0 0 0 0.96 0 1 0 0 0.58 0 0 1 0 0.24 0 0 0 0.24 0"/></filter>
      <radialGradient id="${uid}-moon" cx="65%" cy="30%" r="90%"><stop offset="0" stop-color="#ffffff"/><stop offset=".65" stop-color="#edf0ff"/><stop offset="1" stop-color="#c7c7eb"/></radialGradient>
      <radialGradient id="${uid}-gold" cx="27%" cy="24%" r="90%"><stop offset="0" stop-color="#ffdc65"/><stop offset=".4" stop-color="#f7bd30"/><stop offset=".72" stop-color="#ed7914"/><stop offset="1" stop-color="#b84a08"/></radialGradient>
      <radialGradient id="${uid}-red" cx="96%" cy="14%" r="76%"><stop offset="0" stop-color="#ff1d0b"/><stop offset=".26" stop-color="#ff3108" stop-opacity=".98"/><stop offset=".66" stop-color="#ff5c00" stop-opacity=".25"/><stop offset="1" stop-color="#ff5c00" stop-opacity="0"/></radialGradient>
    </defs>
    <path class="onl-fp-track" d="M 24 104 A 100 100 0 0 1 216 104"/>
    <path class="onl-fp-fill" d="M 24 104 A 100 100 0 0 1 216 104"/>
    <path class="onl-fp-pulse" d="M 24 104 A 100 100 0 0 1 216 104" filter="url(#${uid}-glow)"/>
    <g class="onl-fp-moon"><circle class="onl-fp-moon-shadow" r="14"/><path class="onl-fp-moon-lit" fill="url(#${uid}-moon)"/></g>
    <g class="onl-fp-sun"><g class="onl-fp-cheer"><circle class="onl-fp-ring" r="14"/><circle class="onl-fp-ring is-late" r="14"/><circle class="onl-fp-spark" r="3.4" style="--dx:0px;--dy:-40px"/><circle class="onl-fp-spark" r="3.4" style="--dx:28px;--dy:-28px"/><circle class="onl-fp-spark" r="3.4" style="--dx:40px;--dy:0px"/><circle class="onl-fp-spark" r="3.4" style="--dx:28px;--dy:28px"/><circle class="onl-fp-spark" r="3.4" style="--dx:0px;--dy:40px"/><circle class="onl-fp-spark" r="3.4" style="--dx:-28px;--dy:28px"/><circle class="onl-fp-spark" r="3.4" style="--dx:-40px;--dy:0px"/><circle class="onl-fp-spark" r="3.4" style="--dx:-28px;--dy:-28px"/></g><g class="onl-fp-sunbody"><circle r="14" fill="url(#${uid}-gold)"/><circle r="14" fill="url(#${uid}-red)"/></g></g>`;
    const track = svg.querySelector('.onl-fp-track');
    const fill = svg.querySelector('.onl-fp-fill');
    const moon = svg.querySelector('.onl-fp-moon');
    const sun = svg.querySelector('.onl-fp-sun');
    // 月亮的亮面：按今天的月相画（和原版一样用平均朔望月 29.53 天估算，只是个样子，不是天文数据）
    const phase = (((Date.now() - Date.UTC(2000, 0, 6, 18, 14)) / 86400000) % 29.530588853 + 29.530588853) % 29.530588853 / 29.530588853;
    const k = Math.cos(phase * Math.PI * 2), pts = [];
    for (let i = 0; i <= 64; i++) { const y = -14 + 28 * i / 64, x = Math.sqrt(Math.max(0, 196 - y * y)); pts.push([phase <= 0.5 ? x : -x, y]); }
    for (let i = 64; i >= 0; i--) { const y = -14 + 28 * i / 64, x = Math.sqrt(Math.max(0, 196 - y * y)); pts.push([phase <= 0.5 ? k * x : -k * x, y]); }
    svg.querySelector('.onl-fp-moon-lit').setAttribute('d', pts.map((q, i) => (i ? 'L' : 'M') + q[0].toFixed(2) + ',' + q[1].toFixed(2)).join(' ') + ' Z');

    const body = card.createDiv('onl-fp-body');
    const status = body.createDiv('onl-fp-status');
    // 时长按钮：随时都能换（暂停时也能）；在计时中换 → 这一段的总时长跟着换
    // 最后一个＋：下面弹出一个小输入框填分钟数；右键自己加的时长可以删掉
    const chips = body.createDiv('onl-fp-duration');
    const setMinutes = (d) => {
      if (p.settings.focusRun && p.settings.focusRun.since) return;
      g.minutes = d;
      p.settings.focusDone = null;
      const r = p.settings.focusRun;
      if (r) r.total = d * 60000;
      p.save(); p.updateFocusUI();
      if (r && p.focusUsed() >= r.total) p.focusFinish(true);
    };
    for (const d of g.durations) {
      const chip = chips.createEl('button', { cls: 'onl-fp-chip', text: String(d) });
      chip.dataset.min = String(d);
      chip.onclick = () => setMinutes(d);
      chip.oncontextmenu = (e) => {
        e.preventDefault(); e.stopPropagation();
        const mm = new Menu();
        mm.addItem((i) => i.setTitle(`删掉 ${d} 分钟这个按钮`).setIcon('trash').onClick(() => { g.durations = g.durations.filter((x) => x !== d); if (g.minutes === d) g.minutes = g.durations[0] || 25; p.save(); this.render(); }));
        mm.showAtMouseEvent(e);
      };
    }
    const plus = chips.createEl('button', { cls: 'onl-fp-chip is-custom', text: '＋', attr: { 'aria-label': '自己填时长' } });
    const custom = chips.createDiv('onl-fp-custom');
    custom.hide();
    const input = custom.createEl('input', { type: 'number', attr: { min: '1', max: '600', placeholder: '分钟' } });
    const ok = custom.createEl('button', { text: '好' });
    plus.onclick = () => { custom.toggle(custom.isShown() ? false : true); input.focus(); };
    const addCustom = () => {
      const n = Math.round(Number(input.value));
      if (!(n >= 1 && n <= 600)) { new Notice('请填 1 到 600 之间的数字'); return; }
      if (!g.durations.includes(n)) g.durations = g.durations.concat(n).sort((x, y) => x - y);
      setMinutes(n);
      this.render();
    };
    ok.onclick = addCustom;
    input.onkeydown = (e) => { if (e.key === 'Enter') addCustom(); if (e.key === 'Escape') custom.hide(); };

    // 白噪音：一排和时长一样的按钮，点一个选它、再点一次关掉；选了之后下面出一条音量条。专注进行中才响（见 syncFocusNoise）
    const noise = body.createDiv('onl-fp-noise');
    for (const n of FOCUS_NOISES) {
      const b = noise.createEl('button', { cls: 'onl-fp-chip', text: n.ch, attr: { 'aria-label': n.name } });
      b.dataset.noise = n.key;
      b.onclick = () => p.toggleFocusNoise(n.key);
    }
    const vol = noise.createEl('input', { cls: 'onl-fp-vol', type: 'range', attr: { min: '0', max: '100', 'aria-label': '音量' } });
    vol.value = String(g.noiseVol ?? 40);
    // 拖音量条：每过 5 格响一声刻度咔哒，到 0 或 100 响一声大格的
    vol.oninput = () => {
      const v = Number(vol.value), step = Math.round(v / 5);
      if (step !== vol.onlStep) { vol.onlStep = step; p.sound.tick(v === 0 || v === 100 ? 'month' : 'line'); }
      g.noiseVol = v; p.previewFocusNoise(); p.pushFocusDesktop();
    };
    vol.onchange = () => p.save();

    const actions = body.createDiv('onl-fp-actions');
    // 第一个按钮：收起时是唯一的按钮，所以和原版一样一个按钮管到底 —— 没开始点了开始、专注中点了暂停、暂停中点了继续、时间到了点了照选好的时长开新的一段
    const startBtn = actions.createEl('button', { cls: 'onl-fp-action is-primary' });
    startBtn.onclick = () => { const r = p.settings.focusRun; if (r && r.since) p.focusPause(); else p.focusStart(); };
    // 放弃：卡片右下角一个淡灰色的小 ×，只在暂停时、鼠标移到卡片上才出现；要点两下 ——
    //   第一下 × 变红、旁边出现小字"放弃？"，3 秒内再点一下才放弃（这一段不记进专注记录），3 秒没点就变回淡灰的 ×
    const giveBtn = card.createEl('button', { cls: 'onl-fp-giveup', attr: { 'aria-label': '放弃这一段' } });
    giveBtn.createSpan({ cls: 'onl-fp-giveup-x', text: '×' });
    giveBtn.createSpan({ cls: 'onl-fp-giveup-ask', text: '放弃？' });
    const disarm = () => { window.clearTimeout(giveBtn.onlTimer); giveBtn.removeClass('is-armed'); };
    giveBtn.onclick = () => {
      if (!giveBtn.hasClass('is-armed')) { giveBtn.addClass('is-armed'); giveBtn.onlTimer = window.setTimeout(disarm, 3000); return; }
      disarm(); p.focusReset(true);
    };
    const pauseBtn = actions.createEl('button', { cls: 'onl-fp-action', text: '暂停' });
    pauseBtn.onclick = () => p.focusPause();
    const resetBtn = actions.createEl('button', { cls: 'onl-fp-action', text: '重置' });
    resetBtn.onclick = () => p.focusReset();
    // 完成：结束这一段专注（满 1 分钟就记下），再把绑定的方框勾上
    const doneBtn = actions.createEl('button', { cls: 'onl-fp-action is-complete', text: '✓ 完成' });
    doneBtn.onclick = () => p.focusCompleteTask();

    // 每秒（focusTick）和每次点按钮后调用：按 settings.focusRun 改时间、弧线、太阳或月亮的位置、按钮能不能点
    wrap.addClass('onl-focus');
    // 5 分钟到了（focusCheer 调用）：卡片打上 data-cheer，放一遍庆祝动画，1.6 秒后去掉；先去掉再打，连着两次也能从头放
    wrap.onlCheer = () => {
      card.removeAttribute('data-cheer'); void card.offsetWidth; card.dataset.cheer = '1';
      window.clearTimeout(card.onlCheerTimer); card.onlCheerTimer = window.setTimeout(() => card.removeAttribute('data-cheer'), FOCUS_CHEER_MS);
    };
    p.trackFocusEl(wrap);
    wrap.onlUpdate = () => {
      const r = p.settings.focusRun;
      const done = !r && p.settings.focusDone;
      const hour = new Date().getHours();
      card.dataset.theme = g.theme === 'day' || g.theme === 'night' ? g.theme : hour >= 21 || hour < 6 ? 'night' : 'day';
      card.dataset.expanded = g.expanded ? 'true' : 'false';
      themeBtn.empty();
      setIcon(themeBtn, card.dataset.theme === 'night' ? 'moon' : 'sun');
      themeBtn.setAttribute('aria-label', { auto: '跟随时间（点了换成白天）', day: '白天（点了换成夜间）', night: '夜间（点了换成跟随时间）' }[g.theme || 'auto']);
      const state = done ? 'complete' : !r ? 'idle' : r.since ? 'running' : 'paused';
      if (card.dataset.state !== state && !(card.dataset.state === 'glow')) card.dataset.state = state;
      const mode = g.mode === 'free' ? 'free' : 'task';
      card.dataset.mode = mode;
      const total = r ? r.total : done ? done.total : g.minutes * 60000;
      const used = done ? total : Math.min(p.focusUsed(), total);
      const [from, to] = p.focusSeg(r, total, used);
      const t = to > from ? (used - from) / (to - from) : 0;
      const left_ = Math.max(0, Math.ceil((to - used) / 1000));
      time.setText(`${String(Math.floor(left_ / 60)).padStart(2, '0')}:${String(left_ % 60).padStart(2, '0')}`);
      const len = track.getTotalLength() || 301.6;
      fill.style.opacity = t > 0 ? '1' : '0';
      fill.style.strokeDasharray = `${len}`;
      fill.style.strokeDashoffset = `${len * (1 - t)}`;
      const at = track.getPointAtLength(len * t);
      sun.setAttribute('transform', `translate(${at.x},${at.y})`);
      moon.setAttribute('transform', `translate(${at.x},${at.y}) rotate(-18)`);
      const task = mode === 'task' ? (r ? r.task : g.task) || '' : '';
      modeBtn.setText(mode === 'free' ? '自由专注 · 切换任务' : '任务专注 · 切换自由');
      nowName.setText(task ? names[task] || task.split('::').slice(1).join('::') : '点这里选一个方框任务');
      nowTask.setText(task ? names[task] || task.split('::').slice(1).join('::') : '');
      nowTask.setAttr('aria-label', task ? `${task.split('::')[0].replace(/\.md$/, '')} · ${task.split('::').slice(1).join('::')}` : '');
      now.toggleClass('is-empty', !task);
      const sec = Math.round((task ? p.focusMinutes(task) * 60000 + (r && r.task === task ? used : 0) : 0) / 1000);
      // 和原版一样写成 分:秒；例：专注了 1 小时 5 分 3 秒 → Focus 65:03
      nowTime.setText(`${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`);
      status.setText(state === 'complete' ? '完成了' : state === 'idle' ? '准备好了' : `${state === 'running' ? '专注中' : '已暂停'}${task ? ' · ' + (names[task] || '') : ''}`);
      startBtn.setText(p.focusBtnText(state, r));
      // 照原版：专注中这个按钮不是橙色；单独的"暂停"按钮不显示（这个按钮自己管暂停）；专注中时长按钮变淡、不能点，暂停后能点
      startBtn.toggleClass('is-primary', state !== 'running');
      pauseBtn.hide();
      if (state !== 'paused' && giveBtn.hasClass('is-armed')) disarm();
      chips.toggleClass('is-locked', state === 'running');
      resetBtn.disabled = state === 'idle';
      doneBtn.disabled = !task;
      chips.querySelectorAll('.onl-fp-chip').forEach((c) => c.toggleClass('is-active', Number(c.dataset.min) === Math.round(total / 60000)));
      const on = p.focusNoiseList(g);
      noise.querySelectorAll('[data-noise]').forEach((c) => c.toggleClass('is-active', on.includes(c.dataset.noise)));
      noise.toggleClass('has-noise', on.length > 0);
      if (vol.doc.activeElement !== vol) vol.value = String(g.noiseVol ?? 40);
    };
    wrap.onlUpdate();
    // 时间到了自动结束后主页会重画：上一段刚结束的 5 秒内，卡片发两次橙光
    if (p._focusDoneAt && Date.now() - p._focusDoneAt < 5000) {
      card.dataset.state = 'glow';
      window.setTimeout(() => { delete card.dataset.state; wrap.onlUpdate(); }, 3400);
    }

    if (popped) {
      card.addEventListener('contextmenu', (e) => {
        if (e.target.closest('button, select, input')) return;
        e.preventDefault();
        const mm = new Menu();
        mm.addItem((i) => i.setTitle('放回主页').setIcon('undo-2').onClick(() => p.closeFocusWindow()));
        mm.showAtMouseEvent(e);
      });
      // 展开、收起后窗口跟着卡片变大变小
      toggle.addEventListener('click', () => window.setTimeout(() => p.fitFocusWindow(), 300));
      return;
    }
    card.draggable = true;
    let grab = null;
    card.addEventListener('mousedown', (e) => { grab = { x: e.offsetX, y: e.offsetY, ok: !e.target.closest('button, select, input') }; const r = card.getBoundingClientRect(); grab.x = e.clientX - r.left; grab.y = e.clientY - r.top; });
    card.addEventListener('dragstart', (e) => {
      if (!grab || !grab.ok) { e.preventDefault(); return; }
      e.dataTransfer.setData('text/onl-focus', '1');
      e.dataTransfer.effectAllowed = 'move';
    });
    card.addEventListener('dragend', (e) => {
      const w = card.win || window;
      const out = e.screenX <= w.screenX || e.screenX >= w.screenX + w.outerWidth || e.screenY <= w.screenY || e.screenY >= w.screenY + w.outerHeight;
      if (out) p.openFocusWindow(e.screenX - (grab ? grab.x : 40), e.screenY - (grab ? grab.y : 20));
    });
  }

  // ---- Anki ----
  // 今天复习了几张、用了多久、每个牌组几张，下面是最近 14 天每天复习的张数；问 Anki 要一点时间，先画外框，问到了再填进去
  // 连不上但以前连上过 → 画上次成功的数字，底下写清楚是哪天的数据，每 8 秒再问一次，Anki 一打开就自动换成新的
  // 背诵星星这一块（照太阳那一块）：Anki 里每天新学 + 复习满 50 张得一颗星星，一天能得好几颗；星星是用户给的拼豆图纸（见 STAR_MAP）
  // 每天几颗：那天的张数 ÷ 50，只要整数部分；今天没满 50 的零头画成一颗没装满的星星（从下往上装，见 gameStarCanvas），以前的零头不画
  // 例：今天 120 张 → 2 颗满的 + 1 颗装了 20/50 的；昨天 49 张 → 0 颗
  // 张数从哪来：今天 → 今天 0 点以来所有牌组复习的张数（和 Anki 那一块一样，见 ankiToday）；以前的日子 → Anki 每天复习了几张（getNumCardsReviewedByDay）
  //   Anki 没开 → 用最近一次连上时记下的数；记下的不是今天的 → 今天算 0 张
  // 最上面一行（日 / 周 / 月 / 年、左右箭头）平常藏着，鼠标移上来才滑下来；左下角写这一段背了几张；右下角写几颗满的星星
  // this.starsOff：往前（负）翻了几段，0 是这一段（不存，重开主页回到 0）
  drawStars(box) {
    const p = this.plugin, g = this.g.stars;
    const inner = this.block(box, 'onl-game-suns onl-game-stars', 'stars', '背诵星星');
    const range = ['day', 'week', 'month', 'year'].includes(g.range) ? g.range : 'day';
    const off = this.starsOff || 0;
    const unit = { day: 'day', week: 'isoWeek', month: 'month', year: 'year' }[range];
    const from = moment().add(off, range).startOf(unit), to = from.clone().endOf(unit);
    const sky = inner.createDiv('onl-isle');
    const top = sky.createDiv('onl-isle-top');
    const prev = top.createDiv({ cls: 'onl-isle-arrow', attr: { 'aria-label': '前一段' } }); setIcon(prev, 'chevron-left');
    const tabs = top.createDiv('onl-isle-tabs');
    for (const [k, name] of [['day', '日'], ['week', '周'], ['month', '月'], ['year', '年']]) {
      const t = tabs.createDiv({ cls: 'onl-isle-tab' + (range === k ? ' is-on' : ''), text: name });
      t.onclick = () => { g.range = k; this.starsOff = 0; p.save(); this.render(); };
    }
    const next = top.createDiv({ cls: 'onl-isle-arrow' + (off >= 0 ? ' is-off' : ''), attr: { 'aria-label': '后一段' } }); setIcon(next, 'chevron-right');
    prev.onclick = () => { this.starsOff = off - 1; this.render(); };
    next.onclick = () => { if (off < 0) { this.starsOff = off + 1; this.render(); } };
    const stage = sky.createDiv('onl-isle-stage');
    const label = sky.createDiv({ cls: 'onl-isle-date', text: '正在问 Anki…' });
    const count = sky.createDiv('onl-isle-count');
    p.ankiToday().then((d) => {
      const data = d.ok ? d : d.last;
      const fresh = data && (d.ok || moment(data.at).isSame(moment(), 'day'));
      // 这一段里每一天背了几张：今天用 data.total，别的日子用 data.days
      const items = []; let total = 0, stars = 0;
      const today = moment().startOf('day');
      for (const day = from.clone(); !day.isAfter(to) && !day.isAfter(today); day.add(1, 'day')) {
        const isToday = day.isSame(today, 'day');
        const n = !data ? 0 : isToday ? (fresh ? data.total : 0) : data.days[day.format('YYYY-MM-DD')] || 0;
        total += n;
        const full = Math.floor(n / 50);
        stars += full;
        for (let k = 1; k <= full; k++) items.push({ f: 1, tip: `${day.format('M月D日')} 第 ${k} 颗 · 满 50 张` });
        if (isToday && n % 50) items.push({ f: (n % 50) / 50, tip: `${day.format('M月D日')} · ${n % 50} / 50 张` });
      }
      // 背诵星星这一块一直是夜里：深蓝夜空、暗的云，背景有一闪一闪的小星点
      sky.addClass('is-night');
      gamePixelSky(stage, [], from.valueOf(), true, {
        items, sprite: 'star', zoom: g.skyZoom || 1,
        onZoom: (z) => { g.skyZoom = z; clearTimeout(this._starZoomSave); this._starZoomSave = setTimeout(() => p.save(), 500); },
      });
      // 左下角：这一段背了几张
      //   看的是这一段（没翻过）→ 今日 / 本周 / 本月 / 今年背诵 …
      //   往前翻过 → 写短一点的是哪一段
      //   Anki 没开、也没有以前记下的数 → "连不上 Anki"
      // 例：日、没翻 → "今日背诵 120 张"；周、往前翻一周 → "11月2日那周 背诵 640 张"
      const which = off === 0 ? { day: '今日', week: '本周', month: '本月', year: '今年' }[range]
        : range === 'day' ? from.format('M月D日 ') : range === 'week' ? from.format('M月D日那周 ') : range === 'month' ? from.format('YYYY年M月 ') : from.format('YYYY年 ');
      label.setText(data ? `${which}背诵 ${total} 张` : '连不上 Anki');
      if (!d.ok) label.setAttr('aria-label', data ? `Anki 没在运行，用的是 ${moment(data.at).format('M月D日 HH:mm')} 记下的数` : '打开 Anki，并装好 AnkiConnect 插件（插件代码 2055492159）');
      // 右下角：满的星星有几颗（没装满的那颗不算）
      const n = count.createSpan({ cls: 'onl-isle-n', attr: { 'aria-label': '得到的星星（每天每满 50 张一颗）' } });
      n.appendChild(gameStarCanvas(1)).addClass('onl-isle-ic-star');
      n.appendText(String(stars));
      if (!d.ok) this.watchAnki();
    });
  }

  drawAnki(box) {
    const p = this.plugin, g = this.g.anki;
    const inner = this.block(box, 'onl-game-anki', 'anki', 'Anki');
    inner.createDiv({ cls: 'onl-game-title', text: g.title || 'Anki 复习' });
    const body = inner.createDiv({ cls: 'onl-anki', text: '正在问 Anki…' });
    p.ankiToday().then((d) => {
      body.empty();
      const data = d.ok ? d : d.last;
      if (!data) {
        body.createDiv({ cls: 'onl-anki-off', text: '连不上 Anki。打开 Anki，并装好 AnkiConnect 插件（插件代码 2055492159）。' });
        const retry = body.createEl('button', { text: '重试' });
        retry.onclick = async () => { await p.ankiToday(true); this.render(); };
        this.watchAnki();
        return;
      }
      const head = body.createDiv('onl-anki-head');
      head.createSpan({ cls: 'onl-anki-big', text: String(data.total) });
      head.createSpan({ cls: 'onl-anki-unit', text: `张 · 用时 ${gameMinText(data.ms / 60000)}` });
      const list = body.createDiv('onl-anki-decks');
      if (!data.decks.length) list.createDiv({ cls: 'onl-anki-off', text: '今天还没复习' });
      const top = data.decks.length ? data.decks[0].count : 1;
      for (const k of data.decks) {
        const row = list.createDiv('onl-anki-deck');
        row.createDiv({ cls: 'onl-anki-name', text: k.name });
        const track = row.createDiv('onl-anki-track');
        const fill = track.createDiv('onl-anki-fill');
        fill.style.width = `${(k.count / top) * 100}%`;
        fill.style.background = this.tone(g, GAME_ANKI);
        row.createDiv({ cls: 'onl-anki-n', text: String(k.count) });
      }
      const items = [];
      const fresh = moment(data.at).isSame(moment(), 'day');
      // 今天放在正中间：前面 6 天、后面 6 天（后面的还没到，是空的）；离线时"今天"只认当天存的数
      for (let i = 6; i >= -6; i--) {
        const s = moment().subtract(i, 'day');
        const n = i === 0 ? (d.ok || fresh ? data.total : 0) : i < 0 ? 0 : data.days[s.format('YYYY-MM-DD')] || 0;
        items.push({ label: s.format('D'), value: n, tip: `${s.format('M月D日')} · ${n} 张`, now: i === 0 });
      }
      gameBars(body, items, this.tone(g, GAME_ANKI), (v) => String(Math.round(v)), 'count');
      if (!d.ok) {
        const off = body.createDiv('onl-anki-off');
        off.createSpan({ text: `Anki 没在运行，显示 ${moment(data.at).format('M月D日 HH:mm')} 的数据。` });
        const retry = off.createEl('button', { text: '重试' });
        retry.onclick = async () => { await p.ankiToday(true); this.render(); };
        this.watchAnki();
      }
    });
  }

  // 连不上 Anki 时每 8 秒再问一次，连上了就停掉这次轮询、重画整页
  watchAnki() {
    if (this._ankiWatch) return;
    this._ankiWatch = window.setInterval(async () => {
      if (await this.plugin.ankiToday(true).then((d) => d.ok)) {
        window.clearInterval(this._ankiWatch);
        this._ankiWatch = null;
        this.render();
      }
    }, 8000);
    this.registerInterval(this._ankiWatch);
  }

  async drawHeat(box) {
    const h = this.g.heat;
    const card = this.block(box, 'onl-game-heat', 'heat', '热力图');
    // 每一天的数：
    //   数编辑次数（默认）→ 开始记录那天以后，用记下来的每天编辑次数（logGameEdit 记的）；
    //                       开始记录以前没有记录 → 每篇笔记在它"最后修改的那一天"算 1 次
    //   数笔记 → 每篇笔记在它日期属性写的那一天算 1 篇
    const counts = new Map();
    const add = (k, n) => counts.set(k, (counts.get(k) || 0) + n);
    const byEdits = (h.count || 'edits') === 'edits';
    if (byEdits) {
      for (const [k, n] of Object.entries(this.g.heatLog)) add(k, n);
      const start0 = this.g.heatLogStart;
      for (const f of this.app.vault.getMarkdownFiles()) {
        if (!gameHasTag(this.app, f, h.tag)) continue;
        const k = moment(f.stat.mtime).format('YYYY-MM-DD');
        if (k < start0) add(k, 1);
      }
    } else {
      for (const f of this.app.vault.getMarkdownFiles()) {
        if (!gameHasTag(this.app, f, h.tag)) continue;
        const d = gameDate(this.app, f, h.dateProp);
        if (d) add(d.format('YYYY-MM-DD'), 1);
      }
    }
    const unit = byEdits ? '次编辑' : '篇';
    // 照参考图：每个月单独一块（块里每列一周、每行星期一到星期日，不是这个月的格子空着），月与月之间空 8 像素
    //   颜色：没有记录浅灰；有记录的分十档，颜色照用户给的原色卡（LV，从浅黄到深红；怎么分见下面的 level；月、年两种视图同一个标准）；
    //         今天之后的日子深一点的灰；今天一圈黑框
    //   平常整张卡片只有格子；鼠标移到这一块上 →
    //     顶上滑下来一条：左边年份（跨年写"2025 – 2026"），右边"月 年"切换
    //     每个月那块的顶上浮出"10月"
    //   格子大小按这一块的宽和高算，整张图正好放下（见下面的 fit）
    //   鼠标停在格子上：11月10日 周二 · 3 次编辑
    // 例：今年是 2026、年视图、卡片又宽又矮 → 1 月到 12 月排一行；把卡片拖高 → 自动换成两行（每行 6 个月）或更多行，格子更大
    const today = moment().startOf('day');
    // "月 / 年"存在 heat.view：年 → 今年 1 月到 12 月（还没到的日子是灰格子）；月 → 这个月往前几个月（见 fit）
    const view = h.view === 'month' ? 'month' : 'year';
    const outer = card.parentElement;
    const topBar = outer.createDiv('onl-heat-top');
    const yearEl = topBar.createDiv('onl-heat-yr');
    const sw = topBar.createDiv('onl-heat-switch');
    for (const [k, name] of [['month', '月'], ['year', '年']]) {
      const t = sw.createDiv({ cls: 'onl-heat-sw' + (view === k ? ' is-on' : ''), text: name });
      t.onclick = () => { h.view = k; this.plugin.save(); this.render(); };
    }
    const weekNames = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    const LV = ['#ffeda0', '#fed976', '#feb24c', '#fd8d3c', '#fc6d33', '#fc4e2a', '#e31a1c', '#d00d21', '#bd0026', '#800026'];
    // 分档：把今天往前 365 天里有记录的日子按数从少到多排好，在排到 10%、20% … 90% 的那几天的数处各切一刀（两种视图一样）
    //   一天的数比几刀大，就是第几档（LV 里第几个颜色）：一刀都不比 → 最浅的黄；比 9 刀都大 → 最深的红
    //   这样某一天特别多（比如一次导入了几百篇）也不会把别的日子都压成同一个颜色；按编辑次数算、按笔记篇数算都分得开
    // 例：一年里有记录的日子是 1、2、3、5、8、12、20、41、80、300 次 → 九刀在 1、2、3、5、8、12、20、41、80 →
    //     1 次最浅、2 次第 2 档、5 次第 4 档、41 次第 8 档、300 次最深
    const vals = [];
    for (const d = today.clone().subtract(364, 'day'); !d.isAfter(today); d.add(1, 'day')) { const n = counts.get(d.format('YYYY-MM-DD')) || 0; if (n) vals.push(n); }
    vals.sort((a2, b2) => a2 - b2);
    const cuts = vals.length ? [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map((q) => vals[Math.floor(q * (vals.length - 1))]) : [];
    const level = (n) => (n ? LV[cuts.filter((c2) => n > c2).length] : null);
    const wrap = card.createDiv('onl-heat');
    // 画哪几个月：年视图 → 今年 1 月到 12 月；月视图 → 这个月往前数 n 个月（n 由下面的 fit 按这一块的宽定，至少 1 个）
    // 例：月视图、11 月、n = 3 → 9 月、10 月、11 月
    let monthsList = [], shape = '';
    const listFor = (n) => view === 'month'
      ? Array.from({ length: n }, (_, k) => today.clone().startOf('month').subtract(n - 1 - k, 'month'))
      : Array.from({ length: 12 }, (_, k) => today.clone().startOf('year').add(k, 'month'));
    const weeksOf = (m) => Math.ceil((m.isoWeekday() - 1 + m.daysInMonth()) / 7);
    // 把 list 里的月份分成 rows 行画进 wrap（先清空）：每行 ceil(月数 / rows) 个月，一个月一块；顶上那条写年份
    const build = (list, rows) => {
      monthsList = list;
      shape = `${list.length}x${rows}`;
      wrap.empty();
      const y0 = list[0].year(), y1 = list[list.length - 1].year();
      yearEl.setText(y0 === y1 ? String(y1) : `${y0} – ${y1}`);
      const per = Math.ceil(list.length / rows);
      for (let r0 = 0; r0 < list.length; r0 += per) {
        const row = wrap.createDiv('onl-heat-row');
        for (const m of list.slice(r0, r0 + per)) {
          const blk = row.createDiv('onl-heat-month');
          blk.createDiv({ cls: 'onl-heat-mlabel', text: `${m.month() + 1}月` });
          const grid = blk.createDiv('onl-heat-grid');
          const lead = m.isoWeekday() - 1, days = m.daysInMonth(), nw = weeksOf(m);
          grid.style.gridTemplateColumns = `repeat(${nw}, var(--onl-hcw))`;
          for (let w = 0; w < nw; w++) for (let r = 0; r < 7; r++) {
            const k = w * 7 + r - lead;
            const cell = grid.createDiv('onl-heat-cell');
            cell.style.gridColumn = String(w + 1); cell.style.gridRow = String(r + 1);
            if (k < 0 || k >= days) { cell.addClass('is-blank'); continue; }
            const day = m.clone().add(k, 'day');
            if (day.isAfter(today)) { cell.addClass('is-future'); continue; }
            if (day.isSame(today)) cell.addClass('is-today');
            const n = counts.get(day.format('YYYY-MM-DD')) || 0;
            const c = level(n); if (c) cell.style.background = c;
            cell.setAttr('aria-label', `${day.format('M月D日')} ${weekNames[day.isoWeekday() - 1]} · ${n} ${unit}`);
          }
        }
      }
    };
    // 排成 rows 行时，横着、竖着各自最多能放多大的格子（W、H 是放图的地方的宽高），返回 { w, h }（不限 30，最小 3）：
    //   横着：最宽那一行 → 格子宽 × 列数 + 格子间 2 像素 ×（列数 − 月数）+ 月与月之间 8 像素 ×（月数 − 1）
    //   竖着：格子高 × 7 × 行数 + 格子间 2 × 6 × 行数 + 行与行之间 8 ×（行数 − 1）
    const roomFor = (list, rows, W, H) => {
      const per = Math.ceil(list.length / rows);
      let byW = Infinity;
      for (let r0 = 0; r0 < list.length; r0 += per) {
        const part = list.slice(r0, r0 + per), c = part.reduce((a2, m) => a2 + weeksOf(m), 0), n = part.length;
        byW = Math.min(byW, Math.floor((W - 2 * (c - n) - 8 * (n - 1)) / c));
      }
      const byH = Math.floor((H - 12 * rows - 8 * (rows - 1)) / (7 * rows));
      return { w: Math.max(3, byW), h: Math.max(3, byH) };
    };
    // 正方形格子最大多大：横竖里小的那个，最大 30 像素
    const cellFor = (list, rows, W, H) => { const r = roomFor(list, rows, W, H); return Math.max(3, Math.min(30, r.w, r.h)); };
    build(listFor(1), 1);
    // 按这一块里放图的地方（wrap）有多宽、多高定排法和格子大小，整张图正好放下、不出滚动条
    //   年视图：在排 1、2、3、4 行里挑格子最大的（一样大挑行少的）
    //     例：放图的地方 880 × 145 → 一行 13 像素、两行 8 像素 → 排一行；880 × 300 → 一行 13、两行 17 → 排两行
    //   月视图：只排一行；格子先按高定，再看宽放得下几个月——只放得下这个月 → 只画这个月；还有多的宽 → 往前补上个月……补到放不下为止（最多 12 个月），这个月在最右边
    // wrap 的大小只由这一块的大小定，格子变了不会反过来撑大这一块，所以不会来回算
    const fit = () => {
      const W = wrap.clientWidth, H = wrap.clientHeight;
      if (!W || !H) return;
      let list = monthsList, rows = 1, cell, cellH;
      if (view === 'month') {
        const byH = Math.max(3, Math.min(30, Math.floor((H - 12) / 7)));
        let n = 1;
        while (n < 12 && cellFor(listFor(n + 1), 1, Infinity, H) <= byH && cellFor(listFor(n + 1), 1, W, H) >= byH) n++;
        list = listFor(n);
        cell = cellFor(list, 1, W, H);
        cellH = cell;
      } else {
        list = listFor(1);
        cell = 0;
        for (const r of [1, 2, 3, 4]) { const c = cellFor(list, r, W, H); if (c > cell) { cell = c; rows = r; } }
        // 年视图格子不一定是正方形：宽按上面挑出来的大小；竖着还有空 → 格子拉高，填满上下的空，最高是宽的 2 倍、最高 60 像素
        // 例：放图的地方 921 × 170、排一行 → 宽 11 像素；竖着能放 22 → 格子 11 宽 22 高，上下不再空着
        cellH = Math.max(cell, Math.min(roomFor(list, rows, W, H).h, cell * 2, 60));
      }
      if (shape !== `${list.length}x${rows}` || monthsList[0] !== list[0] && !monthsList[0].isSame(list[0])) build(list, rows);
      if (wrap.style.getPropertyValue('--onl-hcw') !== `${cell}px`) { wrap.style.setProperty('--onl-hcw', `${cell}px`); wrap.style.setProperty('--onl-hc', `${cell}px`); }
      if (wrap.style.getPropertyValue('--onl-hch') !== `${cellH}px`) wrap.style.setProperty('--onl-hch', `${cellH}px`);
      // 格子缩到最小也放不下（这一块太窄）→ 靠右放（这个月和最近几个月看得见，前面的月份裁掉）；放得下 → 居中
      wrap.toggleClass('is-tight', wrap.scrollWidth > W + 1);
    };
    card.parentElement._onResize = fit;
    this.afterRender.unshift(fit);
    new ResizeObserver(() => fit()).observe(wrap);
  }

  // ---- 2. 数字 ----
  // 每个小方块按它的 kind 算：
  //   count → tags 含 tag、属性 prop 等于 value 的笔记有几篇（value 空 → 只看标签）
  //   ratio → 同样条件的笔记占 tags 含 tag 的笔记的百分之几，下面画进度条
  //   year / month / week → 今年 / 这个月 / 这周（从星期一 0 点算到星期日 24 点）过了百分之几，下面画进度条
  //   例：11 月 9 日（星期一）中午 12 点 → 这周过了 7%（12 小时 ÷ 168 小时，往下取整），这个月过了 28%
  drawNumbers(box) {
    const row = this.block(box, 'onl-game-nums', 'nums', '数字');
    for (const t of this.g.nums.tiles) {
      const tile = row.createDiv('onl-game-card onl-game-num');
      const tkey = 'num:' + this.tileId(t);
      tile.style.order = String(Math.round(this.blockOrder(tkey) * 100));
      this.blockDrop(tile, tkey);
      this.blockGrip(tile, tkey);
      // 每个小方块各自拖大小，记在这个方块自己的设置里（t.w 宽、t.h 高）；里面的字跟着方块大小缩放
      if (t.w) { tile.style.flex = '0 0 auto'; tile.style.width = `${t.w}px`; tile.style.maxWidth = 'none'; }
      if (t.h) { tile.style.height = `${t.h}px`; tile.addClass('is-sized'); }
      if (t.ml) tile.style.marginLeft = `${t.ml}px`;
      if (t.mt) tile.style.marginTop = `${t.mt}px`;
      if (t.mr) tile.style.marginRight = `${t.mr}px`;
      this.addHandles(tile, (w, h, ml, mt, mr) => {
        if (w) t.w = w; if (h) t.h = h;
        if (ml != null) { if (ml) t.ml = ml; else delete t.ml; }
        if (mt != null) { if (mt) t.mt = mt; else delete t.mt; }
        if (mr != null) { if (mr) t.mr = mr; else delete t.mr; }
        this.plugin.save();
      }, (which) => {
        if (which.includes('w')) { delete t.w; delete t.ml; delete t.mr; }
        if (which.includes('h')) { delete t.h; delete t.mt; }
        this.plugin.save(); this.render();
      });
      // 小方块右键：编辑数字、换这个方块的颜色、删除这个方块，然后是"数字"这一块的选项
      tile.addEventListener('contextmenu', (e) => {
        e.preventDefault(); e.stopPropagation();
        const m = new Menu();
        m.addItem((i) => i.setTitle('编辑数字…').setIcon('settings-2').onClick(() => new GameBlockModal(this.plugin, 'nums').open()));
        this.colorItems(m, e, '颜色', t, 'color');
        m.addItem((i) => { i.setTitle('删除这个数字').setIcon('trash').onClick(() => this.deleteTile(tkey)); if (i.setWarning) i.setWarning(true); });
        m.addSeparator();
        this.addBlockItems(m, e, 'nums', true, tkey);
        m.showAtMouseEvent(e);
      });
      tile.createDiv({ cls: 'onl-game-title', text: t.title });
      if (GAME_PERIODS[t.kind]) {
        const unit = GAME_PERIODS[t.kind][1];
        const y0 = moment().startOf(unit), y1 = moment().endOf(unit);
        const yp = Math.floor((moment() - y0) / (y1 - y0) * 100);
        tile.createDiv({ cls: 'onl-game-big', text: `${yp}%` });
        this.bar(tile, yp, this.tone(t));
        continue;
      }
      const all = this.app.vault.getMarkdownFiles().filter((f) => gameHasTag(this.app, f, t.tag));
      const hit = all.filter((f) => !t.value || String(gameFm(this.app, f)[t.prop] ?? '') === t.value);
      const big = tile.createDiv({ cls: 'onl-game-big' });
      if (t.kind === 'ratio') {
        big.setText(`${hit.length} / ${all.length}`);
        this.bar(tile, all.length ? Math.round(hit.length / all.length * 100) : 0, this.tone(t));
      } else big.setText(`${hit.length} 个`);
    }
  }

  // 进度条：没到 100% → color 颜色的分段；到了 100% → 绿色实线；后面写百分比
  bar(parent, pct, color) {
    const wrap = parent.createDiv('onl-game-bar');
    const track = wrap.createDiv('onl-game-bartrack');
    // 细灰轨道 + 一条实心色条（颜色见 tone：右键选过颜色就用选的，没选过用主题色）
    const fill = track.createDiv('onl-game-barfill');
    fill.style.width = `${pct}%`;
    // 满了（100%）→ 和原版一样换成绿色 #16a34a；没满 → 这一块的颜色
    fill.style.background = pct >= 100 ? '#16a34a' : color || GAME_ACCENT;
    if (pct >= 100) fill.addClass('is-full');
    wrap.createSpan({ cls: 'onl-game-barpct', text: `${pct}%` });
  }

  // 卡片里的任务：勾一下 → 改笔记里那一行的 [ ] / [x]
  // showDone 为 true（日程日历）→ 所有任务按原来的顺序一条一条列出来
  // showDone 为 false（项目看板）→ 分成两段，每段上面一行可以点：
  //   "未完成 N"：默认展开，点了收起；收起了哪张卡片记在 board.foldTodo 里
  //   "已完成 N"：默认收起，点了展开；展开了哪张卡片记在 board.openDone 里
  // 例：一张卡片 6 个任务、做完 2 个 → "⌄ 未完成 4"下面列 4 个；"› 已完成 2"收着
  async drawTasks(card, f, tasks, showDone) {
    const list = card.createDiv('onl-game-tasks');
    const draw = (parent, t) => {
      const row = parent.createDiv('onl-game-task');
      const cb = row.createEl('input', { type: 'checkbox' });
      cb.checked = t.done;
      cb.onclick = (e) => { e.stopPropagation(); this.plugin.toggleGameTask(f, t.line); };
      const txt = row.createDiv('onl-game-tasktext');
      if (t.done) txt.addClass('is-done');
      // 任务文字里有没有 Markdown 能认出来的写法（链接、加粗、斜体、代码、标签、高亮、网址、开头的列表号……）？
      //   有 → 交给 Obsidian 的 Markdown 渲染器画（慢，一条要几毫秒）
      //   没有 → 纯文字，直接放进一个段落里（和渲染器画出来的一样：<p dir="auto">文字</p>），快几十倍
      // 例："读完第二篇" → 直接放；"看 [[某篇笔记]]"、"**重要**"、"#标签" → 交给渲染器
      const raw = t.text || '';
      if (raw && !/[\\`*_~=\[\]<>#$!|&{}^%]|:\/\/|^\s*(?:[-+]|\d+[.)])\s/.test(raw)) txt.createEl('p', { text: raw, attr: { dir: 'auto' } });
      else MarkdownRenderer.render(this.app, raw, txt, f.path, this);
      // 这个任务专注过多久不写在卡片里（日程日历、项目看板的卡片窄，字挤在一起很乱）；
      // 专注卡片里选任务时还能看到"（已专注 X）"
      const key = this.plugin.focusKey(f.path, t.text);
      // 右键方框：用专注计时器专注这个任务
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault(); e.stopPropagation();
        const mm = new Menu();
        mm.addItem((i) => i.setTitle('专注这个任务').setIcon('timer').onClick(() => {
          this.g.focus.task = key;
          if (this.plugin.settings.focusRun) this.plugin.settings.focusRun.task = key;
          this.plugin.save();
          this.render();
        }));
        mm.showAtMouseEvent(e);
      });
    };
    if (showDone) { tasks.forEach((t) => draw(list, t)); return; }
    const b = this.g.board;
    // 一段：title 是这一段上面那一行写的字，items 是这一段的任务，isOpen 是现在展不展开，flip 是点那一行时做的事
    const section = (title, items, isOpen, flip) => {
      if (!items.length) return;
      const fold = list.createDiv('onl-game-donefold');
      const head = fold.createDiv({ cls: 'onl-game-donehead', text: `${isOpen ? '⌄' : '›'} ${title} ${items.length}` });
      head.onclick = (e) => { e.stopPropagation(); flip(); this.plugin.save(); this.render(); };
      if (isOpen) items.forEach((t) => draw(fold, t));
    };
    section('未完成', tasks.filter((t) => !t.done), !b.foldTodo[f.path], () => {
      if (b.foldTodo[f.path]) delete b.foldTodo[f.path]; else b.foldTodo[f.path] = true;
    });
    section('已完成', tasks.filter((t) => t.done), !!b.openDone[f.path], () => {
      if (b.openDone[f.path]) delete b.openDone[f.path]; else b.openDone[f.path] = true;
    });
  }

  // 一张卡片：写上标题；点卡片上任何地方 → 在浮动窗口里打开这篇笔记
  // 点的是勾任务的方框、或者"› 已完成"那一行吗？
  //   是 → 只勾任务、只展开收起，不打开（它们自己的点击会先处理并拦下）
  //   不是 → 打开
  // 拖卡片松手时浏览器不会算成点击，所以拖动不会打开
  cardTitle(card, f) {
    card.createDiv({ cls: 'onl-game-cardtitle', text: f.basename });
    card.addClass('is-clickable');
    card.addEventListener('click', (e) => {
      if (e.target.closest('input, .onl-game-donehead')) return;
      e.preventDefault();
      new GameNoteModal(this.plugin, f).open();
    });
  }

  // 卡片可以拖：拖的时候带上笔记路径
  dragSource(card, f) {
    card.draggable = true;
    card.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/onl-game', f.path);
      e.dataTransfer.effectAllowed = 'move';
      card.addClass('is-dragging');
      this.plugin.gameDragging = true;
    });
    // 松手的地方在 Obsidian 窗口外面（比如桌面上），而且没有落进能接住卡片的地方 → 在松手的位置开一个卡片大小的独立窗口，里面是这篇笔记
    // 松手在窗口里面 → 照常（落进别的列、别的日子就换过去，落在空白处就什么都不做）
    card.addEventListener('dragend', (e) => {
      card.removeClass('is-dragging'); this.plugin.gameDragging = false;
      if (e.dataTransfer.dropEffect !== 'none') return;
      const w = card.win || window; // 卡片所在的窗口：主窗口，或者桌面上单独看一天的小窗口
      const out = e.screenX <= w.screenX || e.screenX >= w.screenX + w.outerWidth
        || e.screenY <= w.screenY || e.screenY >= w.screenY + w.outerHeight;
      if (out) this.plugin.openDesktopCard(f, e.screenX - 40, e.screenY - 20);
    });
  }

  // 一块地方可以放卡片：拖到上面变色，放下 → onDrop(笔记)
  dropTarget(el, onDrop) {
    el.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes('text/onl-game')) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'move'; el.addClass('is-over');
    });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.removeClass('is-over'); });
    el.addEventListener('drop', (e) => {
      el.removeClass('is-over');
      const p = e.dataTransfer.getData('text/onl-game');
      if (!p) return;
      e.preventDefault();
      const f = this.app.vault.getAbstractFileByPath(p);
      if (f instanceof TFile) onDrop(f);
    });
  }

  // ---- 3. 日程日历 ----
  // 一篇日程笔记（tags 含日程标签，默认 schedule）放在哪一天：它的日期属性（默认 date）是哪一天
  // 鼠标移到某一天上，右上角出现"＋"：点了新建一篇这一天的日程
  // 卡片拖到另一天 → 日期属性换成那一天
  async drawWeek(box) {
    const cal = this.g.cal;
    const card = this.block(box, 'onl-game-week', 'cal', '日程日历');
    const head = card.createDiv('onl-game-weekhead');
    const s = this.weekStart, e = s.clone().add(6, 'days');
    head.createSpan({ cls: 'onl-game-weektitle', text: `${s.format('YYYY年M月D日')} – ${s.month() === e.month() ? e.format('D日') : e.format('M月D日')}` });
    const nav = head.createDiv('onl-game-weeknav');
    const btn = (icon, text, fn) => {
      const b = nav.createDiv({ cls: 'onl-game-navbtn', text: text || '' });
      if (icon) setIcon(b, icon);
      b.onclick = () => { fn(); this.render(); };
    };
    btn('chevron-left', '', () => { this.weekStart = this.weekStart.clone().subtract(1, 'week'); });
    btn('', '本周', () => { this.weekStart = moment().startOf('isoWeek'); });
    btn('chevron-right', '', () => { this.weekStart = this.weekStart.clone().add(1, 'week'); });

    const byDay = new Map();
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (!gameHasTag(this.app, f, cal.tag)) continue;
      const d = gameDate(this.app, f, cal.dateProp);
      if (!d || d.isBefore(s, 'day') || d.isAfter(e, 'day')) continue;
      const k = d.format('YYYY-MM-DD');
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(f);
    }
    const grid = card.createDiv('onl-game-weekgrid');
    // 每一栏多宽（宽度比）：这一栏自己的比例 colW[星期几]（拖竖线改，默认 1）× 今天那一栏再乘 todayWidth（默认 2；这一周里没有今天 → 不乘）
    // 例：colW 都是 1、todayWidth 是 2、今天是周二 → 1 : 2 : 1 : 1 : 1 : 1 : 1；把周一、周二中间的竖线往右拖 → 周一变宽、周二变窄，别的栏不动
    const todayAt = moment().startOf('day').diff(s.clone().startOf('day'), 'days');
    if (!Array.isArray(cal.colW) || cal.colW.length !== 7) cal.colW = [1, 1, 1, 1, 1, 1, 1];
    const effOf = (i) => cal.colW[i] * (i === todayAt ? (cal.todayWidth || 2) : 1);
    const setCols = () => {
      // 每一天至少 64 像素 × 它的宽度比（最少 40 像素），这一块窄得放不下 → 左右滚（见 styles.css 里的 .onl-game-weekgrid）
      grid.style.gridTemplateColumns = Array.from({ length: 7 }, (_, i) => `minmax(${Math.max(40, Math.round(64 * effOf(i)))}px, ${effOf(i)}fr)`).join(' ');
    };
    setCols();
    const cols = [];
    const names = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    for (let i = 0; i < 7; i++) {
      const day = s.clone().add(i, 'days');
      const col = grid.createDiv('onl-game-day');
      cols.push(col);
      if (day.isSame(moment(), 'day')) col.addClass('is-today');
      // 每一栏右边（周日那栏除外）一条看不见的竖线：鼠标移上去变成左右箭头，按住左右拖 → 这一栏和右边那一栏一个变宽一个变窄，两栏加起来一样宽，别的栏不动
      //   最窄 40 像素；松手记下这两栏的比例（colW）；双击竖线 → 这两栏恢复默认（colW 回到 1，今天那一栏还是 todayWidth 倍）
      // 例：周一、周二各 100 像素，竖线往右拖 30 → 周一 130、周二 70
      if (i < 6) {
        const grip = col.createDiv({ cls: 'onl-game-daygrip', attr: { 'aria-label': '左右拖：调整两边这两天的宽度（双击恢复）' } });
        grip.addEventListener('mousedown', (ev) => {
          ev.preventDefault(); ev.stopPropagation();
          const x0 = ev.clientX, wa = cols[i].getBoundingClientRect().width, wb = cols[i + 1].getBoundingClientRect().width;
          const ea = effOf(i), eb = effOf(i + 1), fa = ea / cal.colW[i], fb = eb / cal.colW[i + 1];
          document.body.addClass('onl-game-resizing-x');
          const move = (me) => {
            const na = Math.min(wa + wb - 40, Math.max(40, wa + me.clientX - x0)), nb = wa + wb - na;
            // 两栏宽度比按拖出来的像素分：比例和 = 原来两栏比例和
            const sum = ea + eb;
            cal.colW[i] = Math.round(sum * na / (wa + wb) / fa * 100) / 100;
            cal.colW[i + 1] = Math.round(sum * nb / (wa + wb) / fb * 100) / 100;
            setCols();
          };
          const up = () => {
            document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
            document.body.removeClass('onl-game-resizing-x');
            this.plugin.save();
          };
          document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
        });
        grip.addEventListener('dblclick', (ev) => { ev.stopPropagation(); cal.colW[i] = 1; cal.colW[i + 1] = 1; setCols(); this.plugin.save(); });
      }
      // 日期那一行可以拖：拖到 Obsidian 窗口外面（比如桌面上）松手 → 在松手的地方开一个小窗口，只放这一天的日程（见 GameDayView）
      const dn = col.createDiv({ cls: 'onl-game-dayname', text: `${day.format('M/D')}${names[i]}`, attr: { 'aria-label': '拖到桌面：单独一个窗口看这一天' } });
      dn.draggable = true;
      dn.addEventListener('dragstart', (ev) => { ev.dataTransfer.setData('text/onl-day', day.format('YYYY-MM-DD')); ev.dataTransfer.effectAllowed = 'copy'; });
      dn.addEventListener('dragend', (ev) => {
        if (ev.dataTransfer.dropEffect !== 'none') return;
        const out = ev.screenX <= window.screenX || ev.screenX >= window.screenX + window.outerWidth
          || ev.screenY <= window.screenY || ev.screenY >= window.screenY + window.outerHeight;
        if (out) this.plugin.openDesktopDay(day, ev.screenX - 40, ev.screenY - 20);
      });
      const cell = col.createDiv('onl-game-daycell');
      // 格子里不再写几号：表头已经有"11/11周三"了
      await this.fillDay(cell, day, byDay.get(day.format('YYYY-MM-DD')) || [], '');
    }
  }

  // 日历里一天那一格的内容：右上角"＋"（新建这一天的日程）和日期 numText；这一天的日程卡片（files）按时间排；
  // 空白处右键新建、在桌面小窗口里看这一天；卡片拖进来 → 改成这一天
  // 日历（drawWeek）和桌面上单独看一天的小窗口（GameDayView）都用它
  dayMenu(ev, day) {
    ev.preventDefault(); ev.stopPropagation();
    const m = new Menu();
    m.addItem((it) => it.setTitle(`新建 ${day.format('M/D')} 的日程`).setIcon('plus').onClick(() => this.plugin.newGameEvent(day)));
    m.addItem((it) => it.setTitle('在桌面小窗口里看这一天').setIcon('picture-in-picture-2').onClick(() => this.plugin.openDesktopDay(day)));
    if (this.getViewType() !== GAME_DAY_VIEW) { m.addSeparator(); this.addBlockSub(m, ev, 'cal'); }
    m.showAtMouseEvent(ev);
  }

  async fillDay(cell, day, files, numText) {
    const cal = this.g.cal;
    const top = cell.createDiv('onl-game-daytop');
    const add = top.createDiv({ cls: 'onl-game-dayadd', attr: { 'aria-label': '新建日程' } });
    setIcon(add, 'plus');
    add.onclick = (ev) => { ev.stopPropagation(); this.plugin.newGameEvent(day); };
    if (numText) top.createDiv({ cls: 'onl-game-daynum', text: numText });
    // 某一天的空白处右键：新建这一天的日程，然后是日程日历这一块的选项
    // 右键的地方是这一天的整栏（日期那一行、日程卡片下面空着的地方都算），不只是放卡片的那一格；单独看一天的窗口里是整个窗口
    const area = cell.closest('.onl-game-day') || cell.closest('.onl-game-dayview') || cell;
    area.addEventListener('contextmenu', (ev) => this.dayMenu(ev, day));
    files = files.slice().sort((a, b) => gameDate(this.app, a, cal.dateProp) - gameDate(this.app, b, cal.dateProp));
    for (const f of files) {
      // 和项目看板的卡片一个样子（日程没有状态标签）：标题、日期、进度条、未完成 / 已完成两组方框、完成几个
      const c = cell.createDiv('onl-game-item');
      this.cardTitle(c, f);
      const d = gameDate(this.app, f, cal.dateProp);
      if (d) c.createDiv({ cls: 'onl-game-date', text: d.format('YYYY-MM-DD') });
      if (cal.showTasks) {
        const tasks = await gameTasks(this.app, f);
        const n = tasks.filter((t) => t.done).length;
        if (tasks.length) this.bar(c, Math.round(n / tasks.length * 100), this.tone(cal));
        await this.drawTasks(c, f, tasks, false);
        c.createDiv({ cls: 'onl-game-count', text: `${n}/${tasks.length}` });
      }
      this.dragSource(c, f);
      c.addEventListener('contextmenu', (ev) => this.cardMenu(ev, f, 'cal'));
    }
    // 卡片拖进这一天：日程 → 改日期；从项目看板拖过来的项目 → 变成这一天的日程（见 dropOnGameDay）
    this.dropTarget(cell, (f) => this.plugin.dropOnGameDay(f, day));
  }

  // ---- 4. 项目看板 ----
  // 列：看板设置里的分组（默认 DONE、DOING、TO DO）+ 笔记里出现了、但设置里没有的值 + 最后一列"未分组"（没有这个属性的）
  // 卡片拖到别的列 → 笔记的分列属性改成这一列的名字；拖到"未分组" → 删掉这个属性
  async drawKanban(box) {
    const b = this.g.board;
    const card = this.block(box, 'onl-game-kanban', 'board', '项目看板');
    const bar = card.createDiv('onl-game-kanbar');
    const head = bar.createDiv('onl-game-kanhead');
    setIcon(head.createSpan('onl-game-kanicon'), 'columns-3');
    head.createSpan({ text: b.title });
    // 右上角"＋"：新建一个项目，放进看板设置里"新建的项目放进"那一列（默认 TO DO）
    const plus = bar.createDiv({ cls: 'onl-game-kanplus', attr: { 'aria-label': `新建项目（放进 ${b.newGroup || (b.groups[0] && b.groups[0].name) || '未分组'}）` } });
    setIcon(plus, 'plus');
    plus.onclick = () => this.plugin.newGameProject(b.newGroup || (b.groups[0] && b.groups[0].name) || null);
    // 已经归档的项目（在归档笔记本里的）不进看板
    const arch = this.plugin.gameArchivePath();
    const ps = this.app.vault.getMarkdownFiles().filter((f) => gameHasTag(this.app, f, b.tag) && !(arch && f.path.startsWith(arch + '/')));
    const st = (f) => { const v = gameFm(this.app, f)[b.prop]; return v === undefined || v === null || v === '' ? null : String(v); };
    const names = b.groups.map((x) => x.name);
    for (const f of ps) { const v = st(f); if (v !== null && !names.includes(v)) names.push(v); }
    names.push(null);
    const colorOf = (n) => (b.groups.find((x) => x.name === n) || {}).color || gameAutoColor(n);
    const board = card.createDiv('onl-game-board');
    for (const gname of names) {
      const files = ps.filter((f) => st(f) === gname)
        .sort((x, y) => (gameDate(this.app, y, b.dateProp) || 0) - (gameDate(this.app, x, b.dateProp) || 0));
      const col = board.createDiv('onl-game-col');
      const key = gname === null ? '' : gname;
      col.dataset.group = key;
      const collapsed = !!b.collapsed[key];
      if (collapsed) col.addClass('is-collapsed');
      const ch = col.createDiv('onl-game-colhead');
      const chev = ch.createSpan('onl-game-chev');
      setIcon(chev, collapsed ? 'chevron-right' : 'chevron-down');
      chev.onclick = () => { b.collapsed[key] = !collapsed; this.plugin.save(); this.render(); };
      const color = gname === null ? '#8a8a8a' : colorOf(gname);
      // 看板的分组标签：和最初那一版一样，底色是分组颜色的淡色、字是分组颜色
      const chip = ch.createSpan({ cls: 'onl-game-chip', text: gname === null ? '未分组' : gname });
      chip.style.background = gameAlpha(color, 0.16); chip.style.color = color;
      ch.createSpan({ cls: 'onl-game-colcount', text: String(files.length) });
      // 这一列任何空着的地方右键（列标题、卡片下面空着的地方）→ 这一列的菜单，第一项"在这一列新建"；卡片上右键是卡片自己的菜单
      col.addEventListener('contextmenu', (e) => this.plugin.gameGroupMenu(e, gname, files, this));
      // "完成"那一列的标题右边有个归档按钮：把这一列的项目按完成的月份搬进归档笔记本
      if (gname === b.doneValue && files.length) {
        const ar = ch.createSpan({ cls: 'onl-game-archive', attr: { 'aria-label': `归档到"${b.archive}"（按年、月）` } });
        setIcon(ar, 'archive');
        ar.onclick = (e) => { e.stopPropagation(); this.plugin.archiveGameDone(files); };
      }
      const body = col.createDiv('onl-game-colbody');
      // 卡片拖进这一列：项目 → 改状态；从日程日历拖过来的日程 → 变成这一列的项目（见 dropOnGameColumn）
      this.dropTarget(col, (f) => this.plugin.dropOnGameColumn(f, gname));
      if (collapsed) continue;
      for (const f of files) {
        const c = body.createDiv('onl-game-item');
        this.cardTitle(c, f);
        const d = gameDate(this.app, f, b.dateProp);
        if (b.showDate && d) c.createDiv({ cls: 'onl-game-date', text: d.format('YYYY-MM-DD') });
        if (b.showChip && gname !== null) {
          const cp = c.createDiv({ cls: 'onl-game-chip onl-game-chip-sm', text: gname });
          cp.style.background = gameAlpha(color, 0.16); cp.style.color = color;
        }
        if (b.showTasks) {
          const tasks = await gameTasks(this.app, f);
          const n = tasks.filter((t) => t.done).length;
          if (tasks.length) this.bar(c, Math.round(n / tasks.length * 100), this.tone(b));
          await this.drawTasks(c, f, tasks, false);
          c.createDiv({ cls: 'onl-game-count', text: `${n}/${tasks.length}` });
        }
        this.dragSource(c, f);
        c.addEventListener('contextmenu', (e) => this.cardMenu(e, f, 'board'));
      }
    }
    const addCol = board.createDiv({ cls: 'onl-game-addcol', text: '+ 添加分组' });
    addCol.onclick = () => new NameModal(this.app, `新分组的名字（就是 ${b.prop} 的值）`, '', async (name) => {
      if (!b.groups.some((x) => x.name === name)) b.groups.push({ name, color: gameAutoColor(name) });
      await this.plugin.save();
      this.render();
    }).open();
  }
}

// 右键一块 →"编辑…"弹出的设置窗口；key 是哪一块：'heat' 热力图、'nums' 数字、'cal' 日程日历、'board' 项目看板
// 每改一项马上存下来，主页过一会儿跟着重画；窗口不用点"确定"，直接关掉就行
class GameBlockModal extends Modal {
  constructor(plugin, key) { super(plugin.app); this.plugin = plugin; this.key = key; }
  onOpen() { this.modalEl.addClass('onl-game-edit'); this.draw(); }
  onClose() { this.contentEl.empty(); }

  get c() { return this.plugin.gameConfig()[this.key]; }
  changed() { this.plugin.save(); this.plugin.renderGameSoon(); }

  // 库里所有标签（不带 #），按名字排；用来做下拉框
  tags() { return Object.keys(this.app.metadataCache.getTags() || {}).map((t) => t.replace(/^#/, '')).sort(); }
  // 库里所有属性名，按名字排
  props() {
    const info = this.app.metadataCache.getAllPropertyInfos ? this.app.metadataCache.getAllPropertyInfos() : {};
    return Object.values(info).map((x) => x.name || '').filter(Boolean).sort();
  }
  // 库里所有文件夹路径
  folders() { return this.app.vault.getAllLoadedFiles().filter((f) => f instanceof TFolder && f.path !== '/').map((f) => f.path).sort(); }

  // 一行文字输入
  text(box, name, desc, obj, k) {
    new Setting(box).setName(name).setDesc(desc || '').addText((t) => t.setValue(String(obj[k] ?? '')).onChange((v) => { obj[k] = v.trim(); this.changed(); }));
  }
  // 一行下拉框：选项是 list，另外加一项 emptyLabel 表示空（emptyLabel 不传就没有这一项）
  // 现在的值不在 list 里（比如笔记里还没用过的标签）→ 也放进下拉框，免得显示成别的
  pick(box, name, desc, obj, k, list, emptyLabel) {
    new Setting(box).setName(name).setDesc(desc || '').addDropdown((d) => {
      if (emptyLabel !== undefined) d.addOption('', emptyLabel);
      const all = [...new Set([...(obj[k] ? [obj[k]] : []), ...list])];
      all.forEach((x) => d.addOption(x, x));
      d.setValue(obj[k] || '').onChange((v) => { obj[k] = v; this.changed(); });
    });
  }
  // 一行开关
  toggle(box, name, obj, k) {
    new Setting(box).setName(name).addToggle((t) => t.setValue(!!obj[k]).onChange((v) => { obj[k] = v; this.changed(); }));
  }
  // 一行颜色：一排色块，点一下就选它；最后一个是自己调颜色
  color(box, name, obj, k) {
    const s = new Setting(box).setName(name);
    const row = s.controlEl.createDiv('onl-game-swatches');
    const mark = () => row.querySelectorAll('.onl-game-swatch').forEach((el) => el.toggleClass('is-on', el.dataset.hex === obj[k]));
    for (const c of GAME_COLORS) {
      const sw = row.createDiv({ cls: 'onl-game-swatch', attr: { 'aria-label': c.name } });
      sw.dataset.hex = c.hex;
      sw.style.background = c.hex;
      sw.onclick = () => { obj[k] = c.hex; mark(); this.changed(); };
    }
    const custom = row.createEl('input', { type: 'color', cls: 'onl-game-colorinput' });
    custom.value = /^#[0-9a-f]{6}$/i.test(obj[k] || '') ? obj[k] : '#8b5cf6';
    custom.oninput = () => { obj[k] = custom.value; mark(); this.changed(); };
    mark();
  }

  // 重画设置窗口；重画前后窗口的滚动位置不变（点了下面某个分组的色块，不会跳回最上面）
  draw() {
    const box = this.contentEl;
    const keep = this.modalEl.scrollTop;
    requestAnimationFrame(() => { this.modalEl.scrollTop = keep; });
    box.empty();
    const c = this.c;
    const names = { banner: '横幅', heat: '热力图', nums: '数字', cal: '日程日历', board: '项目看板', focus: '专注计时', anki: 'Anki' };
    this.titleEl.setText(`编辑${names[this.key]}`);
    if (this.key === 'banner') {
      const sources = { unsplash: '每天从 Unsplash 换一张', folder: '每天从我的文件夹换一张', image: '一直用同一张' };
      new Setting(box).setName('图从哪里来').addDropdown((d) => {
        Object.entries(sources).forEach(([k, v]) => d.addOption(k, v));
        d.setValue(c.source).onChange((v) => { c.source = v; c.today = null; this.changed(); this.draw(); });
      });
      if (c.source === 'unsplash') {
        new Setting(box).setName('Unsplash Access Key').setDesc('在 unsplash.com/developers 里你的应用页面上的 Access Key；Secret key 用不上')
          .addText((t) => { t.inputEl.type = 'password'; t.setValue(c.key).onChange((v) => { c.key = v.trim(); c.today = null; this.changed(); }); });
        new Setting(box).setName('什么样的图').setDesc('用英文关键词效果最好，比如 landscape、mountain、ocean、forest、snow mountain；留空表示随便')
          .addText((t) => t.setValue(c.query).onChange((v) => { c.query = v.trim(); this.plugin.save(); }));
      }
      if (c.source === 'folder') this.pick(box, '图片文件夹', '这个文件夹里的图片每天按名字顺序换一张', c, 'folder', this.folders());
      if (c.source === 'image') this.text(box, '图片', '库里图片的路径（比如 assets/images/山.jpg），或者一个 https 开头的图片链接', c, 'image');
      this.text(box, '标题', '"按时间问候"开着时，这里写的字接在问候后面（比如写"小沈"→"晚上好，小沈"），也可以空着', c, 'title');
      this.toggle(box, '按时间问候', c, 'greet');
      this.toggle(box, '显示标题', c, 'showTitle');
      this.text(box, '副标题', '', c, 'subtitle');
      this.toggle(box, '显示副标题', c, 'showSub');
      this.text(box, '右上角小字', '图右上角一行字距很宽的小字，比如 STILLNESS · FOCUS · GROWTH；空着就不显示', c, 'tag');
      const places = { hero: '图上 · 左边大标题（带日期）', below: '图下面', 'top-left': '图上 · 左上角', 'bottom-left': '图上 · 左下角', center: '图上 · 正中', 'bottom-right': '图上 · 右下角' };
      new Setting(box).setName('标题和副标题放在哪').addDropdown((d) => {
        Object.entries(places).forEach(([k, v]) => d.addOption(k, v));
        d.setValue(c.textPos || 'below').onChange((v) => { c.textPos = v; this.changed(); });
      });
      this.toggle(box, '显示摘句卡', c, 'showQuote');
      this.text(box, '摘句卡上的小字', '句子上面一行小字，比如"我的划线"；空着就不显示', c, 'quoteLabel');
      new Setting(box).setName('摘句').setDesc('一行一句：句子 | 出处 | 配图（库里图片路径或 https 链接）；出处和配图可以不写')
        .addTextArea((t) => {
          t.inputEl.rows = 6; t.inputEl.style.width = '100%';
          t.setValue((c.quotes || []).map((q) => [q.text, q.from, q.image].filter((x, i) => x || i === 0).join(' | ').replace(/( \| )+$/, '')).join('\n'));
          t.onChange((v) => {
            c.quotes = v.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((a) => a[0]).map(([text, from, image]) => ({ text, from: from || '', image: image || '' }));
            c.qi = 0; this.changed();
          });
        });
      this.text(box, '喜欢的图另存到', '右键横幅或笔记头图 →"另存这张图"，存进这个文件夹（没有会新建）', c, 'saveFolder');
      new Setting(box).addButton((b) => b.setButtonText('换一张').onClick(() => this.plugin.nextGameBanner()));
    }
    if (this.key === 'heat') {
      new Setting(box).setName('数什么').addDropdown((d) => {
        d.addOption('edits', '每天编辑了几次（同一篇 10 分钟内算一次）');
        d.addOption('notes', '每天有几篇笔记（按日期属性）');
        d.setValue(c.count || 'edits').onChange((v) => { c.count = v; this.changed(); this.draw(); });
      });
      this.pick(box, '数哪些笔记', '有这个标签的笔记才数', c, 'tag', this.tags(), '所有笔记');
      if (c.count === 'notes') this.pick(box, '按哪个属性算日期', '', c, 'dateProp', this.props());
      // 看月还是看年（卡片顶上那条里的"月 年"、右键"显示"改的也是它）
      new Setting(box).setName('显示').addDropdown((d) => {
        d.addOption('month', '月'); d.addOption('year', '年');
        d.setValue(c.view === 'month' ? 'month' : 'year').onChange((v) => { c.view = v; this.changed(); });
      });
    }
    if (this.key === 'cal') {
      this.text(box, '标题', '', c, 'title');
      this.pick(box, '日程笔记的标签', '有这个标签的笔记放进日历；新建的日程也带上这个标签', c, 'tag', this.tags(), '所有笔记');
      this.pick(box, '日期属性', '笔记放在这个属性写的那一天', c, 'dateProp', this.props());
      this.pick(box, '新建的日程放在', '', c, 'folder', this.folders());
      this.toggle(box, '卡片里显示任务', c, 'showTasks');
      new Setting(box).setName('今天这一栏的宽度').setDesc('别的天的几倍宽（右键日程日历也能选）；日历上每两天中间的竖线拖的是两边那两天的宽，和这个倍数叠在一起')
        .addSlider((sl) => sl.setLimits(1, 5, 0.1).setValue(c.todayWidth || 2).setDynamicTooltip().onChange((v) => { c.todayWidth = v; this.changed(); }));
      this.color(box, '卡片颜色', c, 'color');
    }
    if (this.key === 'focus') {
      this.text(box, '标题', '', c, 'title');
      new Setting(box).setName('时长按钮').setDesc('几个分钟数，用逗号隔开，例：15, 20, 25, 30, 45')
        .addText((t) => t.setValue(c.durations.join(', ')).onChange((v) => {
          const list = [...new Set(v.split(/[,，\s]+/).map(Number).filter((n) => n >= 1 && n <= 600).map(Math.round))].sort((a, b) => a - b);
          if (!list.length) return;
          c.durations = list;
          if (!list.includes(c.minutes)) c.minutes = list[0];
          this.changed();
        }));
      this.color(box, '颜色', c, 'color');
    }
    if (this.key === 'anki') {
      this.text(box, '标题', '', c, 'title');
      new Setting(box).setName('AnkiConnect 端口').setDesc('Anki 里装的 AnkiConnect 插件监听的端口，没改过就是 8765')
        .addText((t) => t.setValue(String(c.port || 8765)).onChange((v) => { const n = Number(v); if (n > 0 && n < 65536) { c.port = n; this.changed(); } }));
      this.color(box, '颜色', c, 'color');
    }
    if (this.key === 'board') {
      this.text(box, '标题', '', c, 'title');
      this.pick(box, '项目笔记的标签', '有这个标签的笔记进看板；新建的项目也带上这个标签', c, 'tag', this.tags(), '所有笔记');
      this.pick(box, '按哪个属性分列', '', c, 'prop', this.props());
      this.pick(box, '卡片上的日期属性', '', c, 'dateProp', this.props());
      this.pick(box, '新建的项目放在', '', c, 'folder', this.folders());
      this.text(box, '哪一列算完成', '拖进这一列时记下 doneTime；这一列标题右边有归档按钮', c, 'doneValue');
      this.pick(box, '右上角＋新建的项目放进', '', c, 'newGroup', c.groups.map((x) => x.name));
      this.text(box, '完成的项目归档到', '根文件夹下面的这个文件夹，左栏里是一个笔记本：一年一个分区，一个月一个小节', c, 'archive');
      this.toggle(box, '卡片显示日期', c, 'showDate');
      this.toggle(box, '卡片显示分组标签', c, 'showChip');
      this.toggle(box, '卡片显示任务', c, 'showTasks');
      this.color(box, '进度条颜色', c, 'color');
      box.createEl('h4', { text: '分组（从左到右）' });
      c.groups.forEach((g, i) => {
        const s = new Setting(box).setName(g.name);
        const row = s.controlEl.createDiv('onl-game-swatches');
        for (const col of GAME_COLORS) {
          const sw = row.createDiv({ cls: 'onl-game-swatch', attr: { 'aria-label': col.name } });
          sw.style.background = col.hex;
          if (col.hex === g.color) sw.addClass('is-on');
          sw.onclick = () => { g.color = col.hex; this.changed(); this.draw(); };
        }
        s.addExtraButton((b) => b.setIcon('pencil').setTooltip('改名').onClick(() => {
          const files = this.app.vault.getMarkdownFiles().filter((f) => gameHasTag(this.app, f, c.tag) && String(gameFm(this.app, f)[c.prop] ?? '') === g.name);
          new NameModal(this.app, `把分组"${g.name}"改名（${files.length} 篇笔记的 ${c.prop} 一起改）`, g.name, async (nn) => { await this.plugin.renameGameGroup(g.name, nn, files); this.draw(); }).open();
        }));
        if (i > 0) s.addExtraButton((b) => b.setIcon('arrow-up').setTooltip('往左').onClick(() => { c.groups.splice(i - 1, 0, c.groups.splice(i, 1)[0]); this.changed(); this.draw(); }));
        if (i < c.groups.length - 1) s.addExtraButton((b) => b.setIcon('arrow-down').setTooltip('往右').onClick(() => { c.groups.splice(i + 1, 0, c.groups.splice(i, 1)[0]); this.changed(); this.draw(); }));
        s.addExtraButton((b) => b.setIcon('trash').setTooltip('删除').onClick(() => {
          const files = this.app.vault.getMarkdownFiles().filter((f) => gameHasTag(this.app, f, c.tag) && String(gameFm(this.app, f)[c.prop] ?? '') === g.name);
          this.plugin.deleteGameGroup(g.name, files, () => this.draw());
        }));
      });
      new Setting(box).addButton((b) => b.setButtonText('+ 添加分组').onClick(() => new NameModal(this.app, `新分组的名字（就是 ${c.prop} 的值）`, '', (name) => {
        if (!c.groups.some((x) => x.name === name)) c.groups.push({ name, color: gameAutoColor(name) });
        this.changed(); this.draw();
      }).open()));
    }
    if (this.key === 'nums') {
      const kinds = { count: '数一数有几篇', ratio: '占百分之几（带进度条）' };
      for (const [k, [name]] of Object.entries(GAME_PERIODS)) kinds[k] = `${name}过了多少（带进度条）`;
      c.tiles.forEach((t, i) => {
        const sec = box.createDiv('onl-game-tileedit');
        const h = new Setting(sec).setName(`第 ${i + 1} 个`).setHeading();
        if (i > 0) h.addExtraButton((b) => b.setIcon('arrow-up').setTooltip('往前').onClick(() => { c.tiles.splice(i - 1, 0, c.tiles.splice(i, 1)[0]); this.changed(); this.draw(); }));
        if (i < c.tiles.length - 1) h.addExtraButton((b) => b.setIcon('arrow-down').setTooltip('往后').onClick(() => { c.tiles.splice(i + 1, 0, c.tiles.splice(i, 1)[0]); this.changed(); this.draw(); }));
        h.addExtraButton((b) => b.setIcon('trash').setTooltip('删除').onClick(() => { c.tiles.splice(i, 1); this.changed(); this.draw(); }));
        this.text(sec, '标题', '', t, 'title');
        new Setting(sec).setName('算什么').addDropdown((d) => {
          Object.entries(kinds).forEach(([k, v]) => d.addOption(k, v));
          d.setValue(t.kind).onChange((v) => {
            // 标题还是上一种的默认标题（比如"今年过了""新数字"）→ 换成新选的这一种的标题
            const auto = ['新数字'].concat(Object.values(GAME_PERIODS).map(([n]) => `${n}过了`));
            if (GAME_PERIODS[v] && auto.includes(t.title)) t.title = `${GAME_PERIODS[v][0]}过了`;
            t.kind = v; this.changed(); this.draw();
          });
        });
        if (!GAME_PERIODS[t.kind]) {
          this.pick(sec, '哪些笔记', '有这个标签的笔记', t, 'tag', this.tags(), '所有笔记');
          this.pick(sec, '条件：属性', '不填条件 → 只看标签', t, 'prop', this.props(), '（不看属性）');
          this.text(sec, '条件：等于', '比如 DOING', t, 'value');
        }
        this.color(sec, '颜色', t, 'color');
      });
      new Setting(box).addButton((b) => b.setButtonText('+ 添加一个').onClick(() => {
        c.tiles.push({ kind: 'count', title: '新数字', tag: 'project', prop: 'status', value: '', color: '#3b82f6' });
        this.changed(); this.draw();
      }));
    }
  }
}

// 浮在主页上面的笔记窗口：里面是一个真的笔记编辑窗口，可以直接改
// 一步一步：
//   1. 在主窗口中间最近用过的那一页旁边，新开一个标签组、里面一个标签页（createLeafBySplit），整个标签组藏起来（styles.css 里的 .onl-modal-host）
//      为什么要单独一个标签组：标签页直接挂在中间分栏下面（不在标签组里）时，Obsidian 不画最上面那一行，
//      而且这个结构会被存进 workspace.json；以前用 createLeafInParent(中间分栏) 就是这样，主页上面那一行会不见
//   2. 在这个窗口里打开笔记，再把它整个搬进弹窗里
//   3. 关弹窗（Esc、点外面、点右上角 ×）→ 关掉这个窗口
// 打开期间插件不把这篇笔记记成"当前页"，左栏和右栏不跟着跳
class GameNoteModal extends Modal {
  constructor(plugin, file) {
    super(plugin.app);
    this.plugin = plugin;
    this.file = file;
    // 在卡片的浮动窗口里按一个快捷键，交给谁处理？
    //   Esc → 浮动窗口自己处理：关掉窗口
    //   其他快捷键（Ctrl+B 加粗、Ctrl+I 斜体、用户自己给"高亮"设的快捷键……）→ 交给 Obsidian 全局的快捷键表，和在普通笔记里按一样
    //   全局也没有这个快捷键 → 照常，当普通打字
    // 例：在卡片里选中"背单词"按 Ctrl+B → 变成 **背单词**
    // 浮动窗口原本的快捷键表没有上一级，全局快捷键传不进来，所以换一张以全局为上一级的表
    this.scope = new Scope(this.app.scope);
    this.scope.register([], 'Escape', () => { this.close(); return false; });
  }
  async onOpen() {
    const ws = this.app.workspace;
    this.modalEl.addClass('onl-note-modal');
    const base = this.plugin.mainLeaf();
    const leaf = ws.createLeafBySplit(base, 'vertical', false);
    this.leaf = leaf;
    this.plugin.modalLeaf = leaf;
    if (leaf.parent && leaf.parent.containerEl) leaf.parent.containerEl.addClass('onl-modal-host');
    await leaf.openFile(this.file);
    this.contentEl.appendChild(leaf.containerEl);
    ws.setActiveLeaf(leaf, { focus: true });
  }
  onClose() {
    this.plugin.modalLeaf = null;
    if (this.leaf) this.leaf.detach();
    this.plugin.renderGameSoon();
  }
}

// 桌面上单独看一天的小窗口：从日历把某一天的日期那一行拖到 Obsidian 外面（或者右键那一天"在桌面小窗口里看这一天"）时打开
// 上面一行是日期和星期几，下面和日历里那一天的格子一样（新建、日程卡片、勾任务、拖卡片进来改日期）
// 记着看的是哪一天（state.date，比如 '2026-11-10'），Obsidian 重开时这个小窗口还在、还是那一天
// 桌面上单独的计时小窗口：只画一张计时卡片（drawFocusCard），窗口和卡片一样大
class FocusView extends GameView {
  getViewType() { return FOCUS_VIEW; }
  getDisplayText() { return '专注'; }
  getIcon() { return 'timer'; }
  async onOpen() { this.render(); }
  async render() {
    const id = ++this.renderId;
    const wrap = createDiv('onl-focus onl-focus-popwrap');
    await this.drawFocusCard(wrap);
    if (id !== this.renderId) return;
    this.contentEl.empty();
    this.contentEl.addClass('onl-focus-popview');
    this.contentEl.appendChild(wrap);
    this.plugin.fitFocusWindow();
  }
}

class GameDayView extends GameView {
  constructor(leaf, plugin) { super(leaf, plugin); this.date = moment().format('YYYY-MM-DD'); }
  getViewType() { return GAME_DAY_VIEW; }
  getDisplayText() { return `${moment(this.date).format('M月D日')}的日程`; }
  getIcon() { return 'calendar-days'; }
  getState() { return { date: this.date }; }
  async setState(state, result) {
    if (state && state.date) this.date = state.date;
    await super.setState(state, result);
    // 窗口最上面和标签上写的"几月几日的日程"换成这一天（Obsidian 打开视图时先按默认的今天写了一次）
    if (this.leaf.updateHeader) this.leaf.updateHeader();
    if (this.titleEl) this.titleEl.setText(this.getDisplayText());
    this.render();
  }
  // 主页"日程日历"这一块的右键选项（上移下移这一块、回到这一周、卡片颜色……）改的是主页，在小窗口里不放（见 addBlockItems）
  addBlockItems() {}

  async render() {
    const id = ++this.renderId;
    const day = moment(this.date, 'YYYY-MM-DD');
    // 卡片右键"移到哪一天"列的是这一天所在那一周的七天
    this.weekStart = day.clone().startOf('isoWeek');
    const cal = this.g.cal;
    const files = this.app.vault.getMarkdownFiles().filter((f) => {
      if (!gameHasTag(this.app, f, cal.tag)) return false;
      const d = gameDate(this.app, f, cal.dateProp);
      return d && d.isSame(day, 'day');
    });
    const box = createDiv('onl-game-dayview');
    const names = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    const head = box.createDiv({ cls: 'onl-game-dayviewhead', text: `${day.format('M月D日')} ${names[day.isoWeekday() - 1]}` });
    if (day.isSame(moment(), 'day')) head.addClass('is-today');
    const cell = box.createDiv('onl-game-daycell');
    await this.fillDay(cell, day, files, '');
    if (id !== this.renderId) return;
    const top = this.contentEl.scrollTop;
    this.contentEl.empty();
    this.contentEl.addClass('onl-game-root');
    this.contentEl.appendChild(box);
    this.contentEl.scrollTop = top;
  }
}

// ---------- 随记：打开 Game Life 时，右边那一栏 ----------
// 一条随记就是一篇小笔记，放在"随记"文件夹里（看 settings.game.murmur.folder）：笔记名是标题，正文是内容，
//   属性"分类"写它属于哪一类，createTime 写它是什么时候记的
// 右栏从上到下：
//   1. 写随记的地方：一行标题、一块内容（两个框里都没有提示字）、选哪一类；Ctrl+Enter 或点"记录" → 新建一篇，放在这一类的最上面
//   2. 按分类分组列出所有随记：每组上面一行是分类名和条数，点它收起或展开；右键改名、换颜色、上移下移、删除
//      卡片拖到另一张卡片的上半截 / 下半截 → 放到它前面 / 后面，并且换成它那一类；拖到某一组的标题上 → 换成那一类，放在最上面
//      点卡片 → 在浮动窗口里打开；右键卡片 → 打开、移到分类、改名、删除
//   3. 最下面"+ 添加分类"
// 例：标题写"咖啡"，内容写"今天这杯好苦"，分类选"心情"，Ctrl+Enter
//     → 随记/咖啡.md，属性 分类: 心情、createTime: 2026-11-09T11:30:00，正文"今天这杯好苦"；它出现在"心情"那一组的最上面
// 先在一个还没放进页面的盒子里画好，画完再换上去；画到一半又要重画（又调了一次）→ 这一次的结果不要了
async function drawMurmur(view, target) {
  const p = view.plugin;
  const app = p.app;
  const m = p.gameConfig().murmur;
  const id = view._murmurId = (view._murmurId || 0) + 1;
  const box = createDiv('onl-murmur-inner');
  box.createDiv({ cls: 'onl-murmur-head', text: '随记' });

  // ---- 1. 写随记 ----
  if (!m.cardFold) m.cardFold = {};
  const groups = m.groups.map((g) => g.name);
  const form = box.createDiv('onl-murmur-form');
  const title = form.createEl('input', { type: 'text', cls: 'onl-murmur-title' });
  const body = form.createEl('textarea', { cls: 'onl-murmur-body', attr: { rows: '3' } });
  const row = form.createDiv('onl-murmur-row');
  const sel = row.createEl('select', { cls: 'dropdown onl-murmur-sel' });
  sel.createEl('option', { text: '未分类', value: '' });
  groups.forEach((g) => sel.createEl('option', { text: g, value: g }));
  sel.value = groups.includes(m.last) ? m.last : '';
  // 听雨来信主题开着 → "记录"左边一个信封按钮（写字间），点了铺满窗口写
  if (p.tylTheme.ready) {
    const room = row.createEl('button', { cls: 'onl-murmur-room', attr: { 'aria-label': '到写字间里写（雨雪、灯光、打字头）' } });
    tylIcon(room, 'envelope');
    room.onclick = () => new TylRoom(p.tylTheme).open();
  }
  const send = row.createEl('button', { cls: 'mod-cta onl-murmur-send', text: '记录' });
  // 草稿：写到一半切走再回来，标题和内容还在（只放在内存里，重开 Obsidian 就没了）
  title.value = p._murmurDraft ? p._murmurDraft.title : '';
  body.value = p._murmurDraft ? p._murmurDraft.body : '';
  const keep = () => { p._murmurDraft = { title: title.value, body: body.value }; };
  title.oninput = keep; body.oninput = keep;
  const save = async () => {
    const t = title.value.trim(), c = body.value.trim();
    if (!t && !c) return;
    m.last = sel.value;
    p._murmurDraft = null;
    title.value = ''; body.value = '';
    await p.newMurmur(t, c, sel.value);
    // 记录以后马上重画（光标还在框里，平时会推迟重画），再把光标放回标题，接着写下一条
    await drawMurmur(view, view.contentEl);
    const nt = view.contentEl.querySelector('.onl-murmur-title');
    if (nt) nt.focus();
  };
  send.onclick = save;
  view._murmurSave = save;
  title.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (e.ctrlKey || e.metaKey) save(); else body.focus(); } };
  body.onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } };

  // ---- 2. 按分类列出 ----
  const files = p.murmurFiles();
  const catOf = (f) => { const v = gameFm(app, f)[m.prop]; return v === undefined || v === null || v === '' ? '' : String(v); };
  const names = [...groups];
  for (const f of files) { const c = catOf(f); if (c && !names.includes(c)) names.push(c); }
  names.push('');
  const list = box.createDiv('onl-murmur-list');
  for (const name of names) {
    const items = files.filter((f) => catOf(f) === name);
    if (name === '' && !items.length && names.length > 1) continue; // 没有未分类的随记、又已经有分类 → 不画"未分类"这一组
    const color = name ? ((m.groups.find((g) => g.name === name) || {}).color || gameAutoColor(name)) : '#8a8a8a';
    const grp = list.createDiv('onl-murmur-group');
    const head = grp.createDiv('onl-murmur-ghead');
    const folded = !!m.collapsed[name];
    setIcon(head.createSpan('onl-murmur-chev'), folded ? 'chevron-right' : 'chevron-down');
    const chip = head.createSpan({ cls: 'onl-game-chip', text: name || '未分类' });
    chip.style.background = gameAlpha(color, 0.16); chip.style.color = color;
    head.createSpan({ cls: 'onl-murmur-count', text: String(items.length) });
    head.onclick = () => { m.collapsed[name] = !folded; p.save(); view.render(true); };
    head.oncontextmenu = (e) => p.murmurGroupMenu(e, name, items, view);
    murmurDrop(view, head, (f) => p.moveMurmur(f, name, null, false));
    if (folded) continue;
    for (const f of items) {
      const card = grp.createDiv('onl-murmur-card');
      card.style.borderLeftColor = color;
      // 标题左边的箭头：点它收起或展开这张卡片的详情（正文和时间）；收起来留标题和正文前 3 行，记在 m.cardFold 里（笔记路径 → true），重开 Obsidian 还是收着
      card.toggleClass('is-folded', !!m.cardFold[f.path]);
      const chead = card.createDiv('onl-murmur-chead');
      const chev = chead.createSpan('onl-murmur-chev');
      setIcon(chev, m.cardFold[f.path] ? 'chevron-right' : 'chevron-down');
      chev.onclick = (e) => {
        e.stopPropagation(); // 不然会连带打开这条随记
        if (m.cardFold[f.path]) delete m.cardFold[f.path]; else m.cardFold[f.path] = true;
        p.sound.play(m.cardFold[f.path] ? 'drop' : 'cardUnfold', { vol: 0.5, gap: 200 });
        card.toggleClass('is-folded', !!m.cardFold[f.path]);
        setIcon(chev, m.cardFold[f.path] ? 'chevron-right' : 'chevron-down');
        p.save();
      };
      chead.createDiv({ cls: 'onl-murmur-ctitle', text: f.basename });
      const text = (await app.vault.cachedRead(f)).replace(/^---\n[\s\S]*?\n---\n?/, '').trim();
      if (text) {
        const shown = text.length > 140 ? text.slice(0, 140) + '…' : text;
        card.createDiv({ cls: 'onl-murmur-ctext', text: shown });
        // 收起时显示的文字：去掉空行，这样留下的 3 行都有字；超过 3 行的部分由 styles.css 截掉，末尾显示省略号
        // 例：正文"你好、你好、十个空行、啊" → 收起时显示"你好、你好、啊"三行
        card.createDiv({ cls: 'onl-murmur-cpreview', text: shown.replace(/\n\s*\n+/g, '\n') });
      }
      const d = gameDate(app, f, 'createTime') || moment(f.stat.ctime);
      card.createDiv({ cls: 'onl-murmur-time', text: d.format(d.isSame(moment(), 'year') ? 'M月D日 HH:mm' : 'YYYY年M月D日 HH:mm') });
      card.onclick = () => new GameNoteModal(p, f).open();
      card.oncontextmenu = (e) => p.murmurCardMenu(e, f, view);
      card.draggable = true;
      card.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/onl-murmur', f.path); e.dataTransfer.effectAllowed = 'move'; card.addClass('is-dragging'); p.gameDragging = true; });
      // 松手的地方在 Obsidian 窗口外面（比如桌面上），而且没有落进能接住它的地方 → 在松手的位置开一个小窗口，里面是这条随记
      card.addEventListener('dragend', (e) => {
        card.removeClass('is-dragging'); p.gameDragging = false;
        if (e.dataTransfer.dropEffect !== 'none') return;
        const w = card.win || window;
        const out = e.screenX <= w.screenX || e.screenX >= w.screenX + w.outerWidth || e.screenY <= w.screenY || e.screenY >= w.screenY + w.outerHeight;
        if (out) p.openDesktopCard(f, e.screenX - 40, e.screenY - 20);
      });
      // 拖到这张卡片上：上半截 → 放到它前面，下半截 → 放到它后面；都换成它这一类
      card.addEventListener('dragover', (e) => {
        if (!e.dataTransfer.types.includes('text/onl-murmur')) return;
        e.preventDefault();
        const r = card.getBoundingClientRect();
        const after = e.clientY > r.top + r.height / 2;
        card.toggleClass('is-drop-before', !after); card.toggleClass('is-drop-after', after);
      });
      card.addEventListener('dragleave', () => { card.removeClass('is-drop-before'); card.removeClass('is-drop-after'); });
      card.addEventListener('drop', (e) => {
        const path = e.dataTransfer.getData('text/onl-murmur');
        const after = card.hasClass('is-drop-after');
        card.removeClass('is-drop-before'); card.removeClass('is-drop-after');
        if (!path || path === f.path) return;
        e.preventDefault(); e.stopPropagation();
        const src = app.vault.getAbstractFileByPath(path);
        if (src instanceof TFile) p.moveMurmur(src, name, f.path, after);
      });
    }
  }
  const addCat = box.createDiv({ cls: 'onl-murmur-addcat', text: '+ 添加分类' });
  addCat.onclick = () => new NameModal(app, '新分类的名字', '', async (n) => {
    if (!m.groups.some((g) => g.name === n)) m.groups.push({ name: n, color: gameAutoColor(n) });
    await p.save();
    view.render(true);
  }).open();
  if (id !== view._murmurId) return;
  target.empty();
  target.addClass('onl-murmur');
  target.appendChild(box);
}

// 随记分组标题可以接住拖过来的卡片：拖到上面变色，放下 → onDrop(那篇随记)
function murmurDrop(view, el, onDrop) {
  el.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/onl-murmur')) { e.preventDefault(); el.addClass('is-over'); } });
  el.addEventListener('dragleave', () => el.removeClass('is-over'));
  el.addEventListener('drop', (e) => {
    el.removeClass('is-over');
    const path = e.dataTransfer.getData('text/onl-murmur');
    if (!path) return;
    e.preventDefault();
    const f = view.app.vault.getAbstractFileByPath(path);
    if (f instanceof TFile) onDrop(f);
  });
}


// ---------- 听雨来信主题 ----------
// 照纸桌的"雪国来信"（letter.html，一比一还原听雨来信的写信页）搬过来，颜色、字、雨雪、灯光、声音的数都用它的
// 打开主题（左边图标栏的雨云图标，或命令"听雨来信主题：开 / 关"）以后：
//   1. 整个 Obsidian 换成深橄榄炭色、米色宋体字；窗口最底下铺一张雨景或雪景照片，上面压一层暗色（TylTheme.applyLook）
//   2. 整个窗口落雨或落雪；落到正在写的笔记上的那一下，留一圈微光（TylTheme.frame）
//   3. 雨声、雪夜风声、轻钢琴或柔和氛围音乐，都是现场合成的，没有音频文件（TYL_SOUND）
//   4. 正在写的笔记底下有一条导轨和打字头：打字头跟着光标横着走，灯光从打字头往上照，每打一个字顿一下、闪一下火花、"嗒"一声（TylTheme.updateHead）
//   5. 右下角一排小按钮：雪、雨（再点一次关掉）、此刻的天气（设置）、声音
// 关掉主题 → 以上全部拿掉，Obsidian 回到原来的样子
// 设置都记在 settings.tyl 里（见 TYL_DEFAULTS），下次打开还是这样

const TYL_DEFAULTS = {
  on: false,          // 主题开着没有
  weather: 'rain',    // 'rain' 雨、'snow' 雪、'none' 不下
  size: 45, speed: 40, density: 45, ambient: 45, // 雨雪的大小、速度、密度，环境声音量（都是 0–100）
  music: 'none', musicVolume: 25,                // 背景音乐：'none' 只听天气、'piano' 轻钢琴、'ambient' 柔和氛围；音乐音量
  light: 65, spread: 144, reach: 160,            // 打字头灯光的亮度、照射角度、照射范围
  daylight: false,    // 明亮信纸：笔记底色换成米白，灯光不显示
  impact: true,       // 雨雪落到笔记上留微光
  head: true,         // 写笔记时显示打字头和灯光
  muted: false,       // 你自己关过声音 → 不再自动开
  draft: { title: '', text: '', cat: '' },       // 随记写字间里没写完的
};

// 声音：环境声 = 一段 6 秒的褐噪声循环，过低通（雨 1800 + 速度×16 Hz，雪 480 + 速度×3 Hz），音量 = 环境声音量 ×（雨 .65 / 雪 .28）；
// 打字声 = 三角波 185–265 Hz 在 40 ms 里降到 55 Hz，65 ms 消失；背景音乐 = 一串十六个音（钢琴每 1.15 秒一个、氛围每 2.4 秒一个）
// （和 letter.html 里的 sound 一样，只是读设置的地方换成 S()）
function makeTylSound(S) {
  return {
    ctx: null, on: false, notes: [], next: 0, step: 0, timer: 0,
    async start() {
      if (!this.ctx) {
        const A = window.AudioContext || window.webkitAudioContext; if (!A) throw Error('no audio');
        const c = this.ctx = new A();
        this.master = c.createGain(); this.master.gain.value = 0; this.master.connect(c.destination);
        this.env = c.createGain(); this.env.connect(this.master); this.mus = c.createGain(); this.mus.connect(this.master);
        const n = c.sampleRate * 6, b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0); let br = 0;
        for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; br = (br + 0.02 * w) / 1.02; d[i] = br * 3.5 + w * 0.16; }
        this.noise = b; const src = c.createBufferSource(); src.buffer = b; src.loop = true;
        this.filter = c.createBiquadFilter(); this.filter.type = 'lowpass'; src.connect(this.filter); this.filter.connect(this.env); src.start();
        this.timer = window.setInterval(() => { if (this.on && !document.hidden) this.music(); }, 500);
      }
      await this.ctx.resume(); this.on = true; this.master.gain.setTargetAtTime(0.65, this.ctx.currentTime, 0.3); this.update(); this.music();
    },
    stop() { this.on = false; if (this.ctx) { this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12); this.clear(); } },
    close() { this.stop(); window.clearInterval(this.timer); if (this.ctx) { try { this.ctx.close(); } catch (e) { /* 已经关了 */ } } this.ctx = null; },
    update() {
      if (!this.ctx) return;
      const s = S(), t = this.ctx.currentTime;
      this.env.gain.setTargetAtTime(s.weather === 'none' ? 0 : s.ambient / 100 * (s.weather === 'rain' ? 0.65 : 0.28), t, 0.4);
      this.filter.frequency.setTargetAtTime(s.weather === 'rain' ? 1800 + s.speed * 16 : 480 + s.speed * 3, t, 0.5);
      this.mus.gain.setTargetAtTime(s.music === 'none' ? 0 : s.musicVolume / 100 * 0.6, t, 0.3);
    },
    clear() { for (const n of this.notes) { try { n.stop(); } catch (e) { /* 已经停了 */ } } this.notes = []; this.next = 0; },
    music(reset) {
      if (reset) { this.clear(); this.step = 0; }
      const s = S();
      if (!this.ctx || !this.on || s.music === 'none') return;
      const c = this.ctx; if (this.next > c.currentTime + 0.8) return;
      const F = [261.63, 329.63, 392, 493.88, 440, 392, 329.63, 293.66, 220, 329.63, 392, 440, 329.63, 293.66, 261.63, 196], piano = s.music === 'piano';
      const f = F[this.step++ % F.length], t = Math.max(c.currentTime + 0.05, this.next), dur = piano ? 2.8 : 5.6;
      const o = c.createOscillator(), ov = c.createOscillator(), g = c.createGain(), og = c.createGain();
      o.type = 'sine'; ov.type = piano ? 'triangle' : 'sine'; o.frequency.value = f; ov.frequency.value = f * (piano ? 2 : 0.5); og.gain.value = 0.1;
      o.connect(g); ov.connect(og); og.connect(g); g.connect(this.mus);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(piano ? 0.26 : 0.12, t + (piano ? 0.018 : 1.1)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.start(t); ov.start(t); o.stop(t + dur + 0.05); ov.stop(t + dur + 0.05); this.notes.push(o, ov);
      o.onended = () => { this.notes = this.notes.filter((x) => x !== o && x !== ov); g.disconnect(); };
      this.next = t + (piano ? 1.15 : 2.4);
    },
    type() {
      if (!this.on || !this.ctx) return; const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain();
      o.type = 'triangle'; o.frequency.setValueAtTime(185 + Math.random() * 80, t); o.frequency.exponentialRampToValueAtTime(55, t + 0.04);
      g.gain.setValueAtTime(0.065, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.065); o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.07); o.onended = () => g.disconnect();
    },
    paper() {
      if (!this.on || !this.ctx) return; const c = this.ctx, g = c.createGain(), f = c.createBiquadFilter(), src = c.createBufferSource();
      f.type = 'highpass'; f.frequency.value = 1700; src.buffer = this.noise; src.connect(f); f.connect(g); g.connect(this.master);
      const t = c.currentTime; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.22, t + 0.15); g.gain.exponentialRampToValueAtTime(0.001, t + 0.8); src.start(t); src.stop(t + 0.9);
    },
  };
}

// 图标：和 letter.html 里的一样（线条图标，24×24）
const TYL_ICONS = {
  snow: 'M12 2v20M3.4 7l17.2 10M3.4 17L20.6 7M8.5 4.5L12 7l3.5-2.5M8.5 19.5L12 17l3.5 2.5M3.5 11l3.9-.8-.8-3.8M17.4 17.6l-.8-3.8 3.9-.8M3.5 13l3.9.8-.8 3.8M17.4 6.4l-.8 3.8 3.9.8',
  rain: 'M5 15a4 4 0 0 1-.2-8A6 6 0 0 1 16 5a5 5 0 0 1 3 10H5ZM7 18l-1 3m6-3-1 3m6-3-1 3',
  settings: 'M3 5h9m4 0h5M3 12h3m4 0h11M3 19h12m4 0h2',
  envelope: 'M3 5h18v14H3zM3 5l9 8 9-8',
  sun: 'M12 1v3m0 16v3M1 12h3m16 0h3M4.2 4.2l2 2m11.6 11.6 2 2M4.2 19.8l2-2M17.8 6.2l2-2',
  audio: 'M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
  back: 'm10 4-8 8 8 8M2 12h20',
  close: 'm5 5 14 14M19 5 5 19',
};
// 在 parent 里放一个 TYL_ICONS[name] 的线条图标（设置图标多三个小圆，太阳多一个圆）
function tylIcon(parent, name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.classList.add('onl-tyl-svg');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', TYL_ICONS[name]);
  svg.appendChild(path);
  const circle = (cx, cy, r) => { const c = document.createElementNS(ns, 'circle'); c.setAttribute('cx', cx); c.setAttribute('cy', cy); c.setAttribute('r', r); svg.appendChild(c); };
  if (name === 'settings') { circle(14, 5, 2); circle(8, 12, 2); circle(17, 19, 2); }
  if (name === 'sun') circle(12, 12, 5);
  parent.appendChild(svg);
  return svg;
}

class TylTheme {
  constructor(plugin) {
    this.plugin = plugin;
    this.sound = makeTylSound(() => this.S);
    this.parts = []; this.lastF = 0; this.impactLast = 0; this.raf = 0;
  }
  get S() { return this.plugin.settings.tyl; }
  // 插件文件夹里 tyl/ 下面一个文件的地址（雨景、雪景照片和打字头图片放在那里）
  asset(name) { return this.plugin.app.vault.adapter.getResourcePath(`${this.plugin.manifest.dir}/tyl/${name}`); }

  // 打开主题：换颜色、铺照片、放画布和右下角按钮，开始每一帧画雨雪
  enable() {
    if (this.ready) return;
    this.ready = true;
    const body = document.body;
    // 原来是浅色模式 → 先换成深色模式（关主题时换回来），Obsidian 自带的颜色才会都是深色的
    this.wasLight = body.hasClass('theme-light');
    if (this.wasLight) { body.removeClass('theme-light'); body.addClass('theme-dark'); }
    body.addClass('onl-tyl');
    this.scenery = body.createDiv('onl-tyl-scenery');
    this.rainScene = this.scenery.createDiv('onl-tyl-scene');
    this.rainScene.style.backgroundImage = `url("${this.asset('rain-background.webp')}")`;
    this.snowScene = this.scenery.createDiv('onl-tyl-scene');
    this.snowScene.style.backgroundImage = `url("${this.asset('snow-background.webp')}")`;
    this.scenery.createDiv('onl-tyl-shade');
    this.canvas = body.createEl('canvas', { cls: 'onl-tyl-weather' });
    this.cx = this.canvas.getContext('2d');
    this.impacts = body.createDiv('onl-tyl-impacts');
    this.drawDock();
    this.onResize = () => this.fit();
    window.addEventListener('resize', this.onResize);
    // 点进笔记（获得焦点）时自动开声音，除非你自己关过
    this.onFocus = (e) => { if (!this.S.muted && e.target && e.target.closest && e.target.closest('.cm-editor')) this.startSound(); };
    document.addEventListener('focusin', this.onFocus);
    this.fit();
    this.applyLook();
    this.raf = requestAnimationFrame((t) => this.frame(t));
    this.plugin.app.workspace.iterateAllLeaves((l) => this.attachHead(l.view));
    this.updateHead();
  }

  // 关掉主题：拿掉上面加的所有东西，停掉声音和动画；原来是浅色模式就换回去
  disable() {
    if (!this.ready) return;
    this.ready = false;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('focusin', this.onFocus);
    this.sound.stop();
    [this.scenery, this.canvas, this.impacts, this.dock].forEach((el) => el && el.remove());
    document.querySelectorAll('.onl-tyl-mech, .onl-tyl-spot').forEach((el) => el.remove());
    document.querySelectorAll('.onl-tyl-has-head').forEach((el) => el.removeClass('onl-tyl-has-head'));
    const body = document.body;
    body.removeClass('onl-tyl'); body.removeClass('onl-tyl-day');
    if (this.wasLight) { body.removeClass('theme-dark'); body.addClass('theme-light'); }
  }

  // 按设置更新样子：哪张照片亮着、明亮信纸、灯光三个数、右下角按钮的亮暗、声音
  applyLook() {
    if (!this.ready) return;
    const s = this.S, body = document.body;
    this.rainScene.toggleClass('is-on', s.weather === 'rain');
    this.snowScene.toggleClass('is-on', s.weather === 'snow');
    body.toggleClass('onl-tyl-day', !!s.daylight);
    body.style.setProperty('--tyl-light', String(s.light / 100));
    body.style.setProperty('--tyl-reach', String(s.reach / 100));
    body.style.setProperty('--tyl-spread', `${s.spread / 2}%`);
    if (this.dock) {
      this.dock.querySelectorAll('[data-weather]').forEach((b) => b.toggleClass('is-on', b.dataset.weather === s.weather));
      this.soundBtn.toggleClass('is-on', this.sound.on);
      this.soundBtn.setAttr('aria-label', this.sound.on ? '声音已开启（点一下关掉）' : '开启声音');
    }
    document.querySelectorAll('.onl-tyl-mech, .onl-tyl-spot').forEach((el) => el.toggleClass('is-hidden', !s.head));
    this.sound.update();
    if (this.room) this.room.refresh();
  }

  save() { this.plugin.save(); }

  // 右下角一排按钮：雪、雨（再点一次同一个就关掉）、此刻的天气、声音
  drawDock() {
    this.dock = document.body.createDiv('onl-tyl-dock');
    for (const w of ['snow', 'rain']) {
      const b = this.dock.createEl('button', { cls: 'onl-tyl-btn', attr: { 'aria-label': w === 'snow' ? '雪天 · 再点一次关闭' : '雨天 · 再点一次关闭' } });
      b.dataset.weather = w;
      tylIcon(b, w);
      b.onclick = () => this.setWeather(w);
    }
    const set = this.dock.createEl('button', { cls: 'onl-tyl-btn', attr: { 'aria-label': '调节天气和声音' } });
    tylIcon(set, 'settings');
    set.onclick = () => new TylWeatherModal(this).open();
    this.soundBtn = this.dock.createEl('button', { cls: 'onl-tyl-btn' });
    tylIcon(this.soundBtn, 'audio');
    this.soundBtn.onclick = () => this.toggleSound();
  }

  // 点雪或雨：现在就是它 → 关掉（不下）；不是 → 换成它；画面上的雨雪清空重来
  setWeather(w) {
    this.S.weather = this.S.weather === w ? 'none' : w;
    this.parts = [];
    this.applyLook(); this.save();
    if (!this.S.muted) this.startSound();
  }

  async startSound() { try { await this.sound.start(); } catch (e) { /* 这台机器放不了声音 */ } this.applyLook(); }
  // 声音按钮：开着 → 关掉，并记下"你自己关过"（以后不再自动开）；关着 → 打开
  async toggleSound() {
    if (this.sound.on) { this.sound.stop(); this.S.muted = true; } else { this.S.muted = false; await this.startSound(); }
    this.applyLook(); this.save();
  }

  // 窗口大小变了：画布跟着变（最多按 1.7 倍像素密度画），雨雪清空重来
  fit() {
    if (!this.canvas) return;
    this.W = window.innerWidth; this.H = window.innerHeight;
    const d = Math.min(window.devicePixelRatio || 1, 1.7);
    this.canvas.width = this.W * d; this.canvas.height = this.H * d;
    this.cx.setTransform(d, 0, 0, d, 0, 0);
    this.parts = [];
    this.updateHead();
  }

  // 雨雪落到的"信纸"：随记写字间开着 → 写字间的信纸；不然 → 正在写的那篇笔记的编辑区；都没有 → null（不留微光）
  paperRect() {
    if (this.room && this.room.paper) return this.room.paper.getBoundingClientRect();
    const v = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    return v ? v.contentEl.getBoundingClientRect() : null;
  }

  // 新的一粒雨或雪：top 为 true → 从顶上落下；不然 → 随机放在画面里（刚开始时铺满）
  // z：远近（0.35–1.2，越近越大越快）；target：这一粒落到信纸多高的地方时留微光（信纸高度的 12%–77%）
  newPart(top) { return { x: Math.random() * this.W, y: top ? -30 : Math.random() * this.H, z: 0.35 + Math.random() * 0.85, drift: Math.random() * Math.PI * 2, target: 0.12 + Math.random() * 0.65 }; }

  // 在信纸上 (x, y)（屏幕坐标）留一圈微光：雨是一圈水光，雪是一朵小雪花；信纸上同时最多 8 个
  addImpact(x, y) {
    const s = this.S;
    if (!s.impact || document.hidden || this.impacts.children.length > 7) return;
    const el = this.impacts.createSpan('onl-tyl-impact' + (s.weather === 'snow' ? ' is-snow' : ''));
    const size = 24 + s.size * 0.38;
    el.style.left = `${x}px`; el.style.top = `${y}px`; el.style.width = el.style.height = `${size}px`;
    el.addEventListener('animationend', () => el.remove(), { once: true });
    window.setTimeout(() => el.remove(), 1400);
  }

  // 每一帧：画雨雪（数量 = 密度 ×（雨 1.4 / 雪 0.75）+ 10），画打字头导轨上的九股细线
  // 雪：每秒往下 14 + 速度×1.15（乘远近），左右飘；雨：每秒往下 220 + 速度×7，斜着落
  // 一粒落过它的目标高度、又在信纸左右范围里、离上一次微光超过 0.23 秒 → 留一圈微光，这一粒从顶上重新落
  frame(time) {
    this.raf = requestAnimationFrame((t) => this.frame(t));
    if (document.hidden || !this.cx) return;
    const s = this.S, cx = this.cx, W = this.W, H = this.H;
    const dt = Math.min((time - this.lastF) / 1000 || 0.016, 0.05); this.lastF = time;
    cx.clearRect(0, 0, W, H);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (s.weather !== 'none' && s.density > 0 && !reduced) {
      const max = Math.round(s.density * (s.weather === 'rain' ? 1.4 : 0.75) + 10);
      while (this.parts.length < max) this.parts.push(this.newPart());
      if (this.parts.length > max) this.parts.length = max;
      const snow = s.weather === 'snow', r = this.paperRect();
      for (let i = 0; i < this.parts.length; i++) {
        const p = this.parts[i], oy = p.y;
        p.y += dt * (snow ? 14 + s.speed * 1.15 : 220 + s.speed * 7) * p.z; p.x += dt * (snow ? Math.sin(time * 0.0006 + p.drift) * 15 + 4 : 14) * p.z;
        const size = (snow ? 1.4 + s.size * 0.06 : 0.4 + s.size * 0.012) * p.z;
        cx.globalAlpha = snow ? 0.4 + p.z * 0.28 : 0.12 + p.z * 0.17; cx.strokeStyle = snow ? '#eff6fa' : '#d9e8e5'; cx.fillStyle = '#eef5fa'; cx.lineWidth = snow ? 0.8 : size; cx.beginPath();
        if (snow && size > 3.3) { for (let a = 0; a < 3; a++) { const an = a * Math.PI / 3; cx.moveTo(p.x - Math.cos(an) * size, p.y - Math.sin(an) * size); cx.lineTo(p.x + Math.cos(an) * size, p.y + Math.sin(an) * size); } cx.stroke(); }
        else if (snow) { cx.arc(p.x, p.y, size * 0.65, 0, Math.PI * 2); cx.fill(); }
        else { cx.moveTo(p.x, p.y); cx.lineTo(p.x - 2, p.y - (9 + s.size * 0.17) * p.z); cx.stroke(); }
        if (r && r.width > 40 && p.x > r.left + 20 && p.x < r.right - 20) {
          const tg = r.top + Math.min(r.height * p.target, r.height - 105);
          if (oy < tg && p.y >= tg && time - this.impactLast > 230) { this.addImpact(p.x, p.y); this.impactLast = time; this.parts[i] = this.newPart(true); continue; }
        }
        if (p.y > H + 40 || p.x > W + 30) this.parts[i] = this.newPart(true);
      }
      cx.globalAlpha = 1;
    }
    this.drawWaves(time, reduced);
  }

  // ---- 打字头和灯光（写笔记时） ----
  // 给一个笔记窗口加上导轨、打字头和灯光（已经加过就不再加）；不是笔记窗口 → 不加
  attachHead(view) {
    if (!this.ready || !(view instanceof MarkdownView) || view.contentEl.querySelector('.onl-tyl-mech')) return;
    const host = view.contentEl;
    host.addClass('onl-tyl-has-head');
    const spot = host.createDiv('onl-tyl-spot');
    const mech = host.createDiv('onl-tyl-mech');
    mech.createDiv('onl-tyl-rail');
    mech.createEl('canvas', { cls: 'onl-tyl-wave' });
    const car = mech.createDiv('onl-tyl-carriage');
    car.createEl('img', { attr: { src: this.asset('mechanical-head.webp'), alt: '' } });
    car.createSpan('onl-tyl-spark');
    spot.toggleClass('is-hidden', !this.S.head);
    mech.toggleClass('is-hidden', !this.S.head);
  }

  // 打字头停在哪：正在写的那篇笔记里，光标所在位置的横坐标占编辑区宽度的百分之几（13%–86% 之间；笔记是空的 → 25%）
  // 阅读模式（不能写字）→ 藏起导轨和打字头
  updateHead() {
    if (!this.ready) return;
    const v = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (!v) return;
    this.attachHead(v);
    const host = v.contentEl;
    const reading = v.getMode && v.getMode() === 'preview';
    host.toggleClass('onl-tyl-reading', !!reading);
    if (reading) return;
    const cm = v.editor && v.editor.cm;
    let x = 25;
    if (cm && v.editor.getValue().length) {
      const c = cm.coordsAtPos(cm.state.selection.main.head);
      const r = host.getBoundingClientRect();
      if (c && r.width) x = (c.left - r.left + 8) / r.width * 100;
    }
    x = Math.max(13, Math.min(86, x));
    host.style.setProperty('--tyl-head-x', `${x}%`);
  }

  // 每打一个字：打字头往下顿 2 px（0.12 秒），右边闪一下火花，"嗒"一声（声音开着时）
  strike() {
    if (!this.ready) return;
    this.sound.type();
    const v = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    const car = v && v.contentEl.querySelector('.onl-tyl-carriage');
    if (car) { car.removeClass('is-strike'); void car.offsetWidth; car.addClass('is-strike'); }
    this.updateHead();
  }

  // 导轨上九股细线，慢慢扭动（正在写的那篇笔记的导轨，和写字间的导轨）
  drawWaves(time, reduced) {
    const v = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    const list = [];
    if (v && this.S.head) { const c = v.contentEl.querySelector('.onl-tyl-wave'); if (c) list.push(c); }
    if (this.room && this.room.wave) list.push(this.room.wave);
    for (const cv of list) {
      const w = cv.parentElement.clientWidth, h = 100;
      if (cv.width !== Math.round(w * 1.5)) { cv.width = Math.round(w * 1.5); cv.height = h * 1.5; }
      const g = cv.getContext('2d');
      g.setTransform(1.5, 0, 0, 1.5, 0, 0);
      g.clearRect(0, 0, w, h); g.lineWidth = 0.55; g.strokeStyle = '#ccd1b4';
      for (let n = 0; n < 9; n++) {
        g.beginPath();
        for (let x = 0; x < w; x += 5) {
          const ph = x * 0.021 + (reduced ? 0 : time * 0.0004), amp = 11 + 9 * Math.sin(x * 0.016 + time * 0.0002), y = 50 + Math.sin(ph + n * 0.16) * amp * Math.sin(x * 0.007 + n * 0.04);
          if (x) g.lineTo(x, y); else g.moveTo(x, y);
        }
        g.stroke();
      }
    }
  }
}

// "此刻的天气"设置窗：雨雪的大小、速度、密度，环境声音量；背景音乐和音乐音量；
// 打字头的灯光（亮度、照射角度、照射范围）、明亮信纸、打字头开关、雨雪触纸微光；试听声音
// 每改一项马上生效、马上存下来
class TylWeatherModal extends Modal {
  constructor(tyl) { super(tyl.plugin.app); this.tyl = tyl; }
  onOpen() {
    const t = this.tyl, s = t.S, box = this.contentEl;
    this.modalEl.addClass('onl-tyl-dlg');
    this.titleEl.setText('此刻的天气');
    box.createEl('p', { cls: 'onl-tyl-secondary', text: s.weather === 'rain' ? '雨声落在窗边' : s.weather === 'snow' ? '雪夜的微风，轻轻掠过' : '留一点安静' });
    const changed = () => { t.applyLook(); t.save(); };
    const slider = (parent, label, key, min, max, fmt) => {
      const l = parent.createEl('label', { cls: 'onl-tyl-slider' });
      const head = l.createDiv('onl-tyl-slider-head');
      head.createSpan({ text: label });
      const out = head.createEl('output', { text: fmt(s[key]) });
      const input = l.createEl('input', { type: 'range', attr: { min: String(min), max: String(max) } });
      input.value = String(s[key]);
      input.oninput = () => { s[key] = +input.value; out.setText(fmt(s[key])); if (key === 'density') t.parts = []; changed(); };
    };
    const pct = (v) => `${v}%`;
    const grid = box.createDiv('onl-tyl-grid');
    slider(grid, '大小', 'size', 10, 100, pct);
    slider(grid, '速度', 'speed', 10, 100, pct);
    slider(grid, '密度', 'density', 0, 100, pct);
    slider(grid, '环境声音量', 'ambient', 0, 100, pct);
    box.createDiv('onl-tyl-divider');
    box.createEl('label', { cls: 'onl-tyl-label', text: '背景音乐' });
    const sel = box.createEl('select', { cls: 'onl-tyl-select' });
    [['none', '只听天气'], ['piano', '慢慢 · 轻钢琴'], ['ambient', '晚安 · 柔和氛围']].forEach(([v, n]) => sel.createEl('option', { value: v, text: n }));
    sel.value = s.music;
    sel.onchange = () => { s.music = sel.value; t.sound.music(true); changed(); if (!s.muted) t.startSound(); };
    slider(box, '音乐音量', 'musicVolume', 0, 100, pct);
    box.createDiv('onl-tyl-divider');
    const grid2 = box.createDiv('onl-tyl-grid onl-tyl-grid3');
    slider(grid2, 'LIGHT', 'light', 10, 100, (v) => (v < 35 ? '微光' : v > 75 ? '明亮' : '柔光'));
    slider(grid2, 'SPREAD', 'spread', 60, 170, (v) => `${v}°`);
    slider(grid2, 'REACH', 'reach', 70, 220, pct);
    const checks = box.createDiv('onl-tyl-checks');
    const check = (label, key) => {
      const l = checks.createEl('label', { cls: 'onl-tyl-check' });
      const c = l.createEl('input', { type: 'checkbox' });
      c.checked = !!s[key];
      l.appendText(` ${label}`);
      c.onchange = () => { s[key] = c.checked; changed(); };
    };
    check('写笔记时显示打字头和灯光', 'head');
    check('明亮信纸', 'daylight');
    check('雨雪触纸微光', 'impact');
    const bottom = box.createDiv('onl-tyl-bottom');
    const listen = bottom.createEl('button', { cls: 'onl-tyl-quiet', text: t.sound.on ? '暂停声音' : '试听声音' });
    listen.onclick = async () => { await t.toggleSound(); listen.setText(t.sound.on ? '暂停声音' : '试听声音'); };
  }
  onClose() { this.contentEl.empty(); }
}

// 随记写字间：照雪国来信的写信页，铺满整个 Obsidian 窗口
// 从上到下：顶栏（返回、"随记"、字数"n / 3 000"、信封按钮）；天气一行（雪、雨、此刻的天气）；
//   信纸（一行标题、多行正文；纸纹；灯光从打字头往上照；打字头跟着光标；灯光三根滑块和明亮信纸按钮）；底栏（声音、分类、草稿状态）
// 点信封按钮（或 Ctrl+Enter）= 记录：标题和正文记成一条随记，分类用底栏选的；属性里另外记下当时的天气和灯光；
//   信纸淡出、写字间关上；草稿清空
// 写到一半关掉 → 草稿留着（settings.tyl.draft），下次打开还在
class TylRoom {
  constructor(tyl) { this.tyl = tyl; this.plugin = tyl.plugin; }
  get S() { return this.tyl.S; }

  open() {
    const t = this.tyl, s = this.S, p = this.plugin;
    if (!t.ready) { new Notice('先打开听雨来信主题（左边图标栏的雨云图标）'); return; }
    t.room = this;
    document.body.addClass('onl-tyl-inroom');
    const board = this.board = document.body.createDiv('onl-tyl-room');
    const shell = board.createDiv('onl-tyl-shell');
    const top = shell.createDiv('onl-tyl-topbar');
    const back = top.createEl('button', { cls: 'onl-tyl-iconbtn', attr: { 'aria-label': '回去（草稿会留着）' } });
    tylIcon(back, 'back');
    back.onclick = () => this.close();
    top.createSpan({ cls: 'onl-tyl-wordmark', text: '随记' });
    const acts = top.createDiv('onl-tyl-actions');
    this.count = acts.createSpan({ cls: 'onl-tyl-count' });
    const env = acts.createEl('button', { cls: 'onl-tyl-iconbtn', attr: { 'aria-label': '装进信封（记录这条随记）' } });
    tylIcon(env, 'envelope');
    env.onclick = () => this.send();
    const wbar = shell.createDiv('onl-tyl-wbar');
    for (const w of ['snow', 'rain']) {
      const b = wbar.createEl('button', { cls: 'onl-tyl-iconbtn onl-tyl-wchoice', attr: { 'aria-label': w === 'snow' ? '雪天 · 再点一次关闭' : '雨天 · 再点一次关闭' } });
      b.dataset.weather = w; tylIcon(b, w);
      b.onclick = () => t.setWeather(w);
    }
    const sb = wbar.createEl('button', { cls: 'onl-tyl-iconbtn', attr: { 'aria-label': '调节天气和声音' } });
    tylIcon(sb, 'settings');
    sb.onclick = () => new TylWeatherModal(t).open();

    const paper = this.paper = shell.createDiv('onl-tyl-paper');
    paper.createDiv('onl-tyl-grain');
    this.spot = paper.createDiv('onl-tyl-roomspot');
    const area = paper.createDiv('onl-tyl-typing');
    this.title = area.createEl('input', { type: 'text', cls: 'onl-tyl-rtitle', attr: { placeholder: '标题（可以不写）', spellcheck: 'false' } });
    this.text = area.createEl('textarea', { cls: 'onl-tyl-rtext', attr: { placeholder: '写下你的第一句话。', spellcheck: 'false' } });
    this.mirror = area.createDiv('onl-tyl-mirror');
    const mech = paper.createDiv('onl-tyl-roommech');
    mech.createDiv('onl-tyl-rail');
    this.wave = mech.createEl('canvas', { cls: 'onl-tyl-wave' });
    this.car = mech.createDiv('onl-tyl-carriage');
    this.car.createEl('img', { attr: { src: t.asset('mechanical-head.webp'), alt: '' } });
    this.car.createSpan('onl-tyl-spark');
    const lc = paper.createDiv('onl-tyl-lights');
    const slider = (label, key, min, max, fmt) => {
      const l = lc.createEl('label');
      const head = l.createSpan(); head.appendText(label);
      const out = head.createEl('output', { text: fmt(s[key]) });
      const input = l.createEl('input', { type: 'range', attr: { min: String(min), max: String(max) } });
      input.value = String(s[key]);
      input.oninput = () => { s[key] = +input.value; out.setText(fmt(s[key])); t.applyLook(); t.save(); };
    };
    slider('LIGHT ', 'light', 10, 100, (v) => (v < 35 ? '微光' : v > 75 ? '明亮' : '柔光'));
    slider('SPREAD ', 'spread', 60, 170, (v) => `${v}°`);
    slider('REACH ', 'reach', 70, 220, (v) => `${v}%`);
    const day = lc.createEl('button', { cls: 'onl-tyl-iconbtn', attr: { 'aria-label': '切换明亮信纸' } });
    tylIcon(day, 'sun');
    day.onclick = () => { s.daylight = !s.daylight; t.applyLook(); t.save(); };

    const foot = shell.createDiv('onl-tyl-foot');
    this.soundBtn = foot.createEl('button', { cls: 'onl-tyl-quiet' });
    tylIcon(this.soundBtn, 'audio');
    this.soundLabel = this.soundBtn.createSpan();
    this.soundBtn.onclick = () => t.toggleSound();
    const m = p.gameConfig().murmur;
    this.cat = foot.createEl('select', { cls: 'onl-tyl-cat' });
    this.cat.createEl('option', { value: '', text: '未分类' });
    m.groups.forEach((g) => this.cat.createEl('option', { value: g.name, text: g.name }));
    this.status = foot.createSpan({ cls: 'onl-tyl-status', text: '草稿留在这个笔记库' });

    // 草稿：上次没写完的放回来
    const d = s.draft || {};
    this.title.value = d.title || '';
    this.text.value = d.text || '';
    this.cat.value = m.groups.some((g) => g.name === d.cat) ? d.cat : (m.groups.some((g) => g.name === m.last) ? m.last : '');
    this.prev = this.text.value;
    this.composing = false;
    this.text.addEventListener('compositionstart', () => { this.composing = true; });
    this.text.addEventListener('compositionend', () => { this.composing = false; this.onText(); });
    this.text.addEventListener('input', () => this.onText());
    this.title.addEventListener('input', () => this.keep());
    this.cat.addEventListener('change', () => this.keep());
    ['keyup', 'click', 'scroll'].forEach((ev) => this.text.addEventListener(ev, () => this.moveHead()));
    this.text.addEventListener('focus', () => { if (!s.muted) t.startSound(); });
    this.onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); this.close(); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); this.send(); }
      if (e.key === 'Enter' && e.target === this.title && !e.isComposing) { e.preventDefault(); this.text.focus(); }
    };
    board.addEventListener('keydown', this.onKey, true);
    this.refresh();
    this.onText(false);
    window.requestAnimationFrame(() => { board.addClass('is-open'); (this.title.value ? this.text : this.title).focus(); });
  }

  // 按设置更新：背景照片（雪天 → 雪景，别的 → 雨景，上面压暗色）、天气按钮亮哪个、声音按钮的字、明亮信纸
  refresh() {
    if (!this.board) return;
    const s = this.S;
    const img = this.tyl.asset(s.weather === 'snow' ? 'snow-background.webp' : 'rain-background.webp');
    this.board.style.backgroundImage = `linear-gradient(#0c131930, #10171442 60%, #0a110f77), url("${img}")`;
    this.board.querySelectorAll('.onl-tyl-wchoice').forEach((b) => b.toggleClass('is-on', b.dataset.weather === s.weather));
    this.soundLabel.setText(this.tyl.sound.on ? '声音已开启' : '开启声音');
    this.board.toggleClass('is-day', !!s.daylight);
  }

  // 正文变了：字数最多 3000（多出来的截掉）；真的变了 → 打字头顿一下、"嗒"一声；存草稿
  onText(play = true) {
    if (this.composing) return;
    let v = this.text.value;
    const chars = Array.from(v);
    if (chars.length > 3000) { v = chars.slice(0, 3000).join(''); this.text.value = v; }
    this.count.setText(`${Array.from(v).length} / 3 000`);
    if (play && v !== this.prev) {
      this.tyl.sound.type();
      this.car.removeClass('is-strike'); void this.car.offsetWidth; this.car.addClass('is-strike');
    }
    this.prev = v;
    this.moveHead();
    this.keep();
  }

  // 打字头停在光标所在那个字的后面：用一个看不见的、和正文一样排版的影子算出光标横坐标，占信纸宽度的百分比（13%–86%，空着时 25%）
  moveHead() {
    if (!this.board) return;
    this.mirror.textContent = this.text.value.slice(0, this.text.selectionStart);
    const mark = this.mirror.createSpan({ text: '​' });
    const area = this.text.parentElement;
    let x = (area.offsetLeft + mark.offsetLeft + 8) / this.paper.offsetWidth * 100;
    if (!this.text.value) x = 25;
    x = Math.max(13, Math.min(86, x));
    this.board.style.setProperty('--tyl-head-x', `${x}%`);
  }

  // 存草稿（停手 0.35 秒后存）
  keep() {
    window.clearTimeout(this.keepT);
    this.keepT = window.setTimeout(() => {
      this.S.draft = { title: this.title.value, text: this.text.value, cat: this.cat.value };
      this.tyl.save();
      this.status.setText('草稿已留在这个笔记库');
    }, 350);
  }

  // 装进信封：标题和正文都空 → 提示一句；不然记成一条随记（属性多记天气、灯光），信纸淡出，写字间关上，草稿清空
  async send() {
    const title = this.title.value.trim(), text = this.text.value.trim();
    if (!title && !text) { new Notice('先在信纸上写几句话吧'); this.text.focus(); return; }
    const s = this.S, p = this.plugin;
    const extra = {
      天气: s.weather === 'rain' ? '雨' : s.weather === 'snow' ? '雪' : '无',
      灯光: s.daylight ? '明亮信纸' : s.light < 35 ? '微光' : s.light > 75 ? '明亮' : '柔光',
    };
    p.gameConfig().murmur.last = this.cat.value;
    await p.newMurmur(title, text, this.cat.value, extra);
    this.tyl.sound.paper();
    s.draft = { title: '', text: '', cat: this.cat.value };
    this.tyl.save();
    this.board.addClass('is-sent');
    window.setTimeout(() => this.close(true), 900);
    new Notice(`已记录${title ? `"${title}"` : '一条随记'}`);
  }

  // 关上写字间（sent 为 false 时草稿留着）
  close() {
    if (!this.board) return;
    window.clearTimeout(this.keepT);
    if (!this.board.hasClass('is-sent')) this.S.draft = { title: this.title.value, text: this.text.value, cat: this.cat.value };
    this.tyl.save();
    this.board.removeEventListener('keydown', this.onKey, true);
    const b = this.board;
    b.removeClass('is-open');
    window.setTimeout(() => b.remove(), 400);
    this.board = null; this.paper = null; this.wave = null;
    this.tyl.room = null;
    document.body.removeClass('onl-tyl-inroom');
  }
}


// ---------- 头图主题：取色部分 ----------
// 下面从 DEFAULT_CONTROLS 到 generateTheme 是原样搬来的 Research OS 的 theme-engine.js（只去掉了最后一行 module.exports），
// 来源：https://github.com/kivvng726/obsidian-research-os（MIT 许可，Copyright (c) 2026 kivvng and Research OS contributors，
// 许可全文见插件文件夹里的 third-party/research-os-LICENSE.txt）
// 它做的事，按顺序：
//   analyzePixels：把图片缩成 160×100 以后的每个点读出来 → 去掉透明的、接近纯黑和纯白的点 → 剩下的颜色分成 6 堆，按点数从多到少排；
//                  另外分别算左边 22%（侧栏）、上面 18%（顶部栏）、其余（内容区）这三块有多亮、明暗差多大
//   generateTheme：点数最多的那堆当底色，最鲜艳的那堆当强调色 → 算出侧栏、顶部栏、正文底、边框、三级文字、强调色这些颜色；
//                  文字和正文底的对比度不到 4.5:1 → 把文字往白或黑推，直到够为止
const DEFAULT_CONTROLS = Object.freeze({
  overlayStrength: 0.32,
  glassOpacity: 0.48,
  glassBlur: 22,
  contrastBoost: 0.12,
  accentStrength: 0.55,
  locked: false
});

const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, Number(value)));
const channel = value => {
  value /= 255;
  return value <= .04045 ? value / 12.92 : Math.pow((value + .055) / 1.055, 2.4);
};
const luminance = rgb => .2126 * channel(rgb[0]) + .7152 * channel(rgb[1]) + .0722 * channel(rgb[2]);
const contrastRatio = (a, b) => {
  const l1 = luminance(a), l2 = luminance(b);
  return (Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05);
};
const hex = rgb => `#${rgb.map(value => Math.round(clamp(value, 0, 255)).toString(16).padStart(2, "0")).join("")}`;
const rgba = (rgb, alpha) => `rgba(${rgb.map(Math.round).join(", ")}, ${clamp(alpha).toFixed(3)})`;
const mix = (a, b, amount) => a.map((value, index) => value + (b[index] - value) * clamp(amount));

function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  let h = 0;
  if (delta) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h = (h * 60 + 360) % 360;
  }
  const l = (max + min) / 2;
  const s = delta ? delta / (1 - Math.abs(2 * l - 1)) : 0;
  return [h, s, l];
}

function hslToRgb([h, s, l]) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = l - c / 2;
  let base = h < 60 ? [c,x,0] : h < 120 ? [x,c,0] : h < 180 ? [0,c,x] : h < 240 ? [0,x,c] : h < 300 ? [x,0,c] : [c,0,x];
  return base.map(value => (value + m) * 255);
}

function clusterColors(samples, count = 6) {
  if (!samples.length) return [[103,127,72]];
  const sorted = [...samples].sort((a, b) => luminance(a) - luminance(b));
  let centers = Array.from({ length: Math.min(count, sorted.length) }, (_, index) => sorted[Math.floor(index * (sorted.length - 1) / Math.max(1, count - 1))].slice());
  for (let iteration = 0; iteration < 10; iteration++) {
    const groups = centers.map(() => []);
    samples.forEach(sample => {
      let best = 0, distance = Infinity;
      centers.forEach((center, index) => {
        const next = Math.pow(sample[0] - center[0], 2) + Math.pow(sample[1] - center[1], 2) + Math.pow(sample[2] - center[2], 2);
        if (next < distance) { distance = next; best = index; }
      });
      groups[best].push(sample);
    });
    centers = centers.map((center, index) => groups[index].length
      ? [0,1,2].map(channelIndex => groups[index].reduce((sum, value) => sum + value[channelIndex], 0) / groups[index].length)
      : center);
  }
  return centers.map(center => ({ rgb: center, population: samples.filter(sample => {
    let best = 0, distance = Infinity;
    centers.forEach((candidate, index) => {
      const next = Math.pow(sample[0] - candidate[0], 2) + Math.pow(sample[1] - candidate[1], 2) + Math.pow(sample[2] - candidate[2], 2);
      if (next < distance) { distance = next; best = index; }
    });
    return centers[best] === center;
  }).length })).sort((a, b) => b.population - a.population);
}

function regionMetrics(samples) {
  if (!samples.length) return { luminance: .35, spread: .2, complexity: .2 };
  const values = samples.map(luminance).sort((a,b) => a-b);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const spread = values[Math.floor(values.length * .9)] - values[Math.floor(values.length * .1)];
  const variance = values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / values.length;
  return { luminance: mean, spread, complexity: Math.sqrt(variance) };
}

function analyzePixels(data, width, height) {
  const regions = { global: [], sidebar: [], topbar: [], content: [] };
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 9000)));
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
    const index = (y * width + x) * 4;
    if (data[index + 3] < 200) continue;
    const rgb = [data[index], data[index + 1], data[index + 2]];
    const light = luminance(rgb);
    if (light < .008 || light > .985) continue;
    regions.global.push(rgb);
    if (x / width < .22) regions.sidebar.push(rgb);
    if (y / height < .18) regions.topbar.push(rgb);
    if (x / width >= .18 && y / height >= .12) regions.content.push(rgb);
  }
  const clusters = clusterColors(regions.global);
  return {
    clusters,
    metrics: Object.fromEntries(Object.entries(regions).map(([key, value]) => [key, regionMetrics(value)]))
  };
}

function ensureText(surface, preferred, minimum) {
  if (contrastRatio(surface, preferred) >= minimum) return preferred;
  const white = [248,252,249], black = [13,18,15];
  return contrastRatio(surface, white) >= contrastRatio(surface, black) ? white : black;
}

function ensureContrast(surface, candidate, target, anchor) {
  let result = candidate;
  for (let step = 0; step < 24 && contrastRatio(surface, result) < target; step++) {
    result = mix(result, anchor, .12);
  }
  return contrastRatio(surface, result) >= target ? result : anchor;
}

function generateTheme(analysis, inputControls = {}) {
  const controls = { ...DEFAULT_CONTROLS, ...inputControls };
  const clusters = analysis?.clusters?.length ? analysis.clusters : [{ rgb: [103,127,72], population: 1 }];
  const dominant = clusters[0].rgb;
  const accentCandidate = [...clusters].sort((a, b) => {
    const ah = rgbToHsl(a.rgb), bh = rgbToHsl(b.rgb);
    return (bh[1] * .75 + bh[2] * .25) - (ah[1] * .75 + ah[2] * .25);
  })[0].rgb;
  const [accentHue, accentSat, accentLight] = rgbToHsl(accentCandidate);
  const accent = hslToRgb([accentHue, clamp(accentSat * (.75 + controls.accentStrength * .55), .28, .72), clamp(accentLight, .44, .68)]);
  const onAccent = ensureText(accent, [250,253,251], 4.5);
  const base = mix(dominant, [10,18,13], .72);
  const surface = mix(base, [255,255,255], .06 + controls.contrastBoost * .08);
  const text = ensureText(surface, [246,252,248], 4.5);
  const lightText = luminance(text) > .5;
  const secondary = ensureContrast(surface, mix(text, surface, .12), 4.5, text);
  const muted = ensureContrast(surface, mix(text, surface, .18), 4.5, text);
  const metric = key => analysis?.metrics?.[key] || analysis?.metrics?.global || { luminance: .35, spread: .2, complexity: .2 };
  const regionAlpha = key => clamp(controls.glassOpacity + metric(key).luminance * .16 + metric(key).complexity * .28, .30, .78);
  const overlay = clamp(controls.overlayStrength + metric("global").spread * .18, .08, .72);
  return {
    controls,
    palette: { dominant: hex(dominant), accent: hex(accent), text: hex(text), surface: hex(surface) },
    tokens: {
      "--skin-sidebar": rgba(base, regionAlpha("sidebar")),
      "--skin-topbar": rgba(base, regionAlpha("topbar")),
      "--skin-surface": rgba(surface, regionAlpha("content")),
      "--skin-surface-hover": rgba(mix(surface, accent, .12), clamp(regionAlpha("content") + .08)),
      "--skin-border": rgba(mix(text, accent, .16), .18 + controls.contrastBoost * .24),
      "--skin-border-strong": rgba(mix(text, accent, .12), .32 + controls.contrastBoost * .28),
      "--skin-text": hex(text),
      "--skin-text-secondary": hex(secondary),
      "--skin-text-muted": hex(muted),
      "--skin-accent": hex(accent),
      "--skin-on-accent": hex(onAccent),
      "--skin-accent-soft": rgba(accent, .14 + controls.accentStrength * .18),
      "--skin-graph-node": hex(mix(accent, text, .48)),
      "--skin-graph-glow": rgba(accent, .34 + controls.accentStrength * .34),
      "--skin-graph-line": rgba(mix(accent, text, .35), .22),
      "--skin-overlay": rgba(base, overlay),
      "--skin-blur": `${Math.round(clamp(controls.glassBlur, 0, 40))}px`
    },
    contrast: { body: contrastRatio(surface, text), secondary: contrastRatio(surface, secondary) }
  };
}



// ---------- 头图主题 ----------
// 照 Research OS 的"自定义动态皮肤"做的，只是背景图换成 Game Life 当天的头图（跟着头图每天换）
// 打开主题（左边图标栏的图片图标，或命令"头图主题：开 / 关"）以后：
//   1. 整个 Obsidian 底下铺当天的头图，上面压一层底色（遮罩，浓淡 = 背景遮罩强度）
//   2. 左栏、右栏、顶部标签栏、正文、Game Life 的卡片都是毛玻璃：半透明，透出来的头图是模糊的
//   3. 所有颜色（侧栏、正文底、边框、三级文字、强调色）都是从头图里取的（analyzePixels → generateTheme）
// 和听雨来信主题、阅读样式、Tufte 样式四个只能开一个：开这个会关掉另外三个，反过来也一样
// 什么时候重新取色？
//   头图换了（第二天、右键横幅"换一张"、横幅设置改了）→ 重新取色
//   锁定配色开着 → 头图照换，颜色不重新算
//   头图还是同一张 → 用存着的颜色，不重新算
// 设置记在 settings.skin 里：on 开没开；controls 五个滑块和锁定配色（默认值是 DEFAULT_CONTROLS）；
//   theme 上一次取色的结果 { src: 头图地址, analysis: 分析结果, tokens: 算出的颜色, palette: 主色/强调/文字/表面 }

const SKIN_DEFAULTS = { on: false, controls: null, theme: null };

// 浅色版：照 generateTheme 的步骤算，只有这几处不一样（深色版是 Research OS 原样的，浅色版是我们加的）：
//   底色：头图主色往米白 (250,248,244) 里混 86%（深色版是往接近黑的 (10,18,13) 里混 72%）
//   正文底：底色再往纯白里混 30%–40%（文字对比度越高越白）
//   文字：先试深色 (28,30,28)，和正文底对比度不到 4.5:1 → 换成纯黑或纯白里对比度高的那个
//   强调色：亮度限制在 30%–48%（深色版是 44%–68%），在浅底上当字用也看得清；和正文底对比度不到 3:1 → 往文字色里混，直到够
//   遮罩：一层白雾（底色），深色版是一层暗色
// 例：头图是橙色晚霞 → 底色是带一点橙的米白，字是深灰，选中项和按钮是深橙色
function generateThemeLight(analysis, inputControls = {}) {
  const controls = { ...DEFAULT_CONTROLS, ...inputControls };
  const clusters = analysis?.clusters?.length ? analysis.clusters : [{ rgb: [103,127,72], population: 1 }];
  const dominant = clusters[0].rgb;
  const accentCandidate = [...clusters].sort((a, b) => {
    const ah = rgbToHsl(a.rgb), bh = rgbToHsl(b.rgb);
    return (bh[1] * .75 + bh[2] * .25) - (ah[1] * .75 + ah[2] * .25);
  })[0].rgb;
  const [accentHue, accentSat] = rgbToHsl(accentCandidate);
  const base = mix(dominant, [250,248,244], .86);
  const surface = mix(base, [255,255,255], .30 + controls.contrastBoost * .35);
  const text = ensureText(surface, [28,30,28], 4.5);
  const accent = ensureContrast(surface, hslToRgb([accentHue, clamp(accentSat * (.75 + controls.accentStrength * .55), .28, .72), .30 + (1 - controls.accentStrength) * .18]), 3, text);
  const onAccent = ensureText(accent, [250,253,251], 4.5);
  const secondary = ensureContrast(surface, mix(text, surface, .22), 4.5, text);
  const muted = ensureContrast(surface, mix(text, surface, .34), 4.5, text);
  const metric = key => analysis?.metrics?.[key] || analysis?.metrics?.global || { luminance: .35, spread: .2, complexity: .2 };
  const regionAlpha = key => clamp(controls.glassOpacity + (1 - metric(key).luminance) * .16 + metric(key).complexity * .28, .30, .82);
  const overlay = clamp(controls.overlayStrength + metric("global").spread * .18, .08, .72);
  return {
    controls,
    palette: { dominant: hex(dominant), accent: hex(accent), text: hex(text), surface: hex(surface) },
    tokens: {
      "--skin-sidebar": rgba(base, regionAlpha("sidebar")),
      "--skin-topbar": rgba(base, regionAlpha("topbar")),
      "--skin-surface": rgba(surface, regionAlpha("content")),
      "--skin-surface-hover": rgba(mix(surface, accent, .10), clamp(regionAlpha("content") + .08)),
      "--skin-border": rgba(mix(text, accent, .16), .12 + controls.contrastBoost * .24),
      "--skin-border-strong": rgba(mix(text, accent, .12), .24 + controls.contrastBoost * .28),
      "--skin-text": hex(text),
      "--skin-text-secondary": hex(secondary),
      "--skin-text-muted": hex(muted),
      "--skin-accent": hex(accent),
      "--skin-on-accent": hex(onAccent),
      "--skin-accent-soft": rgba(accent, .10 + controls.accentStrength * .14),
      "--skin-graph-node": hex(mix(accent, text, .48)),
      "--skin-graph-glow": rgba(accent, .24 + controls.accentStrength * .3),
      "--skin-graph-line": rgba(mix(accent, text, .35), .22),
      "--skin-overlay": rgba(base, overlay),
      "--skin-blur": `${Math.round(clamp(controls.glassBlur, 0, 40))}px`
    },
    contrast: { body: contrastRatio(surface, text), secondary: contrastRatio(surface, secondary) }
  };
}

// 按 controls.mode 用哪一版算：'light' 浅色（默认）→ generateThemeLight；'dark' 深色 → generateTheme（Research OS 原样）
function generateSkin(analysis, controls) {
  return (controls.mode || 'light') === 'dark' ? generateTheme(analysis, controls) : generateThemeLight(analysis, controls);
}

// 五个滑块：照 Research OS 的 theme-settings.js（键、名字、说明、最小、最大、步长、显示格式）
const SKIN_CONTROL_DEFS = [
  ['overlayStrength', '背景遮罩强度', '降低复杂背景对文字的干扰', 0.08, 0.72, 0.01, (v) => `${Math.round(v * 100)}%`],
  ['glassOpacity', '玻璃透明度', '控制前景玻璃的实度', 0.30, 0.78, 0.01, (v) => `${Math.round(v * 100)}%`],
  ['glassBlur', '玻璃模糊', '控制背景透过卡片时的模糊程度', 0, 40, 1, (v) => `${Math.round(v)}px`],
  ['contrastBoost', '文字对比度', '增强边框和文字的清晰度', 0, 0.30, 0.01, (v) => `${Math.round(v * 100)}%`],
  ['accentStrength', '强调色强度', '控制按钮、选中和进度条的颜色', 0.15, 1, 0.01, (v) => `${Math.round(v * 100)}%`],
];

class SkinTheme {
  constructor(plugin) { this.plugin = plugin; this.preview = null; }
  get S() { return this.plugin.settings.skin; }
  controls() { return Object.assign({ mode: 'light' }, DEFAULT_CONTROLS, this.S.controls || {}); }

  // 打开：换成深色模式（原来是浅色的，关掉时换回来），铺底图，取色
  async enable() {
    if (this.ready) return;
    this.ready = true;
    const body = document.body;
    // 原来是浅色还是深色模式：关主题时换回去；开着时跟着选的浅色 / 深色换（applyTokens）
    this.wasLight = body.hasClass('theme-light');
    body.addClass('onl-skin');
    this.scenery = body.createDiv('onl-skin-scenery');
    this.applyTokens();
    this.day = moment().format('YYYY-MM-DD');
    // 隔天再回到 Obsidian（窗口重新拿到焦点）→ 头图可能换了，重新看一次
    this.onFocus = () => { const d = moment().format('YYYY-MM-DD'); if (d !== this.day) { this.day = d; this.refresh(); } };
    window.addEventListener('focus', this.onFocus);
    await this.refresh();
  }

  // 关掉：拿掉底图和所有颜色，原来是浅色模式就换回去
  disable() {
    if (!this.ready) return;
    this.ready = false;
    window.removeEventListener('focus', this.onFocus);
    if (this.scenery) this.scenery.remove();
    const body = document.body;
    body.removeClass('onl-skin'); body.removeClass('onl-skin-light');
    this.clearTokens();
    body.toggleClass('theme-light', !!this.wasLight); body.toggleClass('theme-dark', !this.wasLight);
  }

  // 看今天的头图是哪张：
  //   和上次取色的是同一张 → 只铺图，颜色用存着的
  //   换了，锁定配色开着 → 只换图，颜色不动
  //   换了，没锁定 → 读这张图、取色、存下来
  //   取不到头图（没填 Access Key、网络不通）→ 用上次那张；一张都没有过 → 用听雨来信的雨景照片
  async refresh() {
    if (!this.ready) return;
    if (this._job) return this._job;
    this._job = (async () => {
      try {
        const pic = await this.plugin.gameBannerImage();
        const s = this.S;
        let src = pic && pic.src;
        if (!src) src = (s.theme && s.theme.src) || this.plugin.tylTheme.asset('rain-background.webp');
        const old = s.theme;
        if (old && old.src === src && old.analysis && old.mode !== this.controls().mode && !this._force) {
          // 同一张头图，只是换了浅色 / 深色 → 不用重新读图，用存着的分析结果重新算颜色
          s.theme = Object.assign({ src, analysis: old.analysis, mode: this.controls().mode }, generateSkin(old.analysis, this.controls()));
          delete s.theme.controls;
          await this.plugin.save();
        } else if (!old || old.src !== src || this._force) {
          if (old && old.tokens && this.controls().locked && !this._force) s.theme = Object.assign({}, old, { src });
          else {
            const analysis = await this.analyze(src);
            s.theme = Object.assign({ src, analysis, mode: this.controls().mode }, generateSkin(analysis, this.controls()));
            delete s.theme.controls;
          }
          await this.plugin.save();
        }
        this.applyTokens();
      } catch (e) {
        new Notice(`头图主题取色失败：${e.message || e}`);
      } finally { this._job = null; this._force = false; }
    })();
    return this._job;
  }

  // 读 src 这张图（https 开头的用 requestUrl 下载，库里的图直接读），缩成 160×100 画到画布上，交给 analyzePixels
  async analyze(src) {
    let blob;
    if (/^https?:\/\//.test(src)) blob = new Blob([(await requestUrl({ url: src })).arrayBuffer]);
    else blob = await (await fetch(src)).blob();
    const canvas = document.createElement('canvas');
    canvas.width = 160; canvas.height = 100;
    const cx = canvas.getContext('2d', { willReadFrequently: true });
    const bmp = await createImageBitmap(blob);
    cx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    if (bmp.close) bmp.close();
    const data = cx.getImageData(0, 0, canvas.width, canvas.height);
    return analyzePixels(data.data, canvas.width, canvas.height);
  }

  // 现在用哪一套颜色：设置窗里正在拖滑块 → 预览的那套；不然 → 存着的那套
  current() { return this.preview || this.S.theme; }

  // 把颜色写到 body 上（--skin-* 这些），底图换成这一套的头图
  applyTokens() {
    if (!this.ready) return;
    const t = this.current();
    this.clearTokens();
    if (!t || !t.tokens) return;
    // 浅色 → Obsidian 用浅色模式（自带的颜色都是浅的）；深色 → 深色模式
    const light = ((t.controls && t.controls.mode) || t.mode || 'light') !== 'dark';
    const body = document.body;
    body.toggleClass('theme-light', light); body.toggleClass('theme-dark', !light); body.toggleClass('onl-skin-light', light);
    for (const [k, v] of Object.entries(t.tokens)) document.body.style.setProperty(k, v);
    this.scenery.style.backgroundImage = `linear-gradient(var(--skin-overlay), var(--skin-overlay)), url("${t.src}")`;
  }

  clearTokens() {
    ['--skin-sidebar', '--skin-topbar', '--skin-surface', '--skin-surface-hover', '--skin-border', '--skin-border-strong', '--skin-text',
      '--skin-text-secondary', '--skin-text-muted', '--skin-accent', '--skin-on-accent', '--skin-accent-soft', '--skin-graph-node',
      '--skin-graph-glow', '--skin-graph-line', '--skin-overlay', '--skin-blur'].forEach((k) => document.body.style.removeProperty(k));
  }

  // 设置窗里拖了滑块：用新的滑块值重新算一套颜色，先预览，不存
  previewControls(patch) {
    const base = this.preview || this.S.theme;
    if (!base || !base.analysis) return;
    const controls = Object.assign({}, this.controls(), (this.preview && this.preview.controls) || {}, patch);
    this.preview = Object.assign({}, base, generateSkin(base.analysis, controls), { controls });
    this.applyTokens();
  }

  // "应用"：把预览的那套和滑块值存下来
  async applyPreview() {
    if (!this.preview) return;
    this.S.controls = this.preview.controls;
    const t = Object.assign({}, this.preview, { mode: this.preview.controls.mode }); delete t.controls;
    this.S.theme = t;
    this.preview = null;
    await this.plugin.save();
    this.applyTokens();
  }

  // "取消预览"：回到存着的那套
  cancelPreview() { this.preview = null; this.applyTokens(); }

  // "重新分析"：不管头图换没换，重新读一遍、重新取色（马上存下来）
  async reanalyze() {
    this.preview = null;
    await this._job;
    this._force = true;
    await this.refresh();
  }
}

// 头图主题设置窗：照 Research OS 设置页里"自定义动态皮肤"那一段
// 从上到下：现在的头图来源；四个色块（主色、强调、文字、表面）；五个滑块；锁定配色；应用 / 取消预览 / 重新分析
// 拖滑块 → 马上预览；点"应用"才存；没点"应用"就关掉窗口 → 回到原来的颜色
class SkinModal extends Modal {
  constructor(skin) { super(skin.plugin.app); this.skin = skin; }
  onOpen() { this.modalEl.addClass('onl-skin-dlg'); this.titleEl.setText('头图主题'); this.draw(); }
  onClose() { if (this.skin.preview) this.skin.cancelPreview(); this.contentEl.empty(); }
  draw() {
    const k = this.skin, box = this.contentEl;
    box.empty();
    const t = k.current();
    const bn = k.plugin.gameConfig().banner;
    const from = bn.source === 'unsplash' ? 'Unsplash 每天一张' : bn.source === 'folder' ? `文件夹"${bn.folder}"每天一张` : '固定一张图';
    new Setting(box).setName('背景').setDesc(`Game Life 的头图（${from}）${k.preview ? ' · 正在预览，还没保存' : ''}`)
      .addButton((b) => b.setButtonText('重新分析').onClick(async () => { b.setDisabled(true); await k.reanalyze(); this.draw(); }));
    if (t && t.palette) {
      const pal = box.createDiv('onl-skin-palette');
      [['主色', t.palette.dominant], ['强调', t.palette.accent], ['文字', t.palette.text], ['表面', t.palette.surface]].forEach(([label, c]) => {
        const it = pal.createDiv('onl-skin-swatch');
        it.createSpan({ attr: { style: `background:${c}` } });
        it.createEl('small', { text: `${label} ${c}` });
      });
    }
    const controls = Object.assign({}, k.controls(), (k.preview && k.preview.controls) || {});
    new Setting(box).setName('浅色 / 深色').setDesc('浅色：底色是带一点头图颜色的米白，字是深色。深色：Research OS 原样。')
      .addDropdown((d) => d.addOption('light', '浅色').addOption('dark', '深色').setValue(controls.mode || 'light')
        .onChange((v) => { k.previewControls({ mode: v }); this.draw(); }));
    SKIN_CONTROL_DEFS.forEach(([key, name, desc, min, max, step, fmt]) => {
      const st = new Setting(box).setName(name).setDesc(desc);
      st.addSlider((sl) => {
        sl.setLimits(min, max, step).setValue(controls[key]).setDynamicTooltip();
        const val = st.controlEl.createSpan({ cls: 'onl-skin-value', text: fmt(controls[key]) });
        sl.onChange((v) => { k.previewControls({ [key]: v }); val.setText(fmt(v)); this.cancel.disabled = false; });
      });
    });
    new Setting(box).setName('锁定配色').setDesc('锁定后头图换了只换图片，不重新计算现有颜色。')
      .addToggle((tg) => tg.setValue(!!controls.locked).onChange((v) => { k.previewControls({ locked: v }); this.cancel.disabled = false; }));
    const acts = box.createDiv('onl-skin-actions');
    const apply = acts.createEl('button', { cls: 'mod-cta', text: '应用' });
    apply.onclick = async () => { await k.applyPreview(); new Notice('头图主题的颜色已保存'); this.draw(); };
    const cancel = this.cancel = acts.createEl('button', { text: '取消预览' });
    cancel.disabled = !k.preview;
    cancel.onclick = () => { k.cancelPreview(); this.draw(); };
  }
}


// ---------- 阅读样式 ----------
// 每篇笔记顶上一张头图：从笔记区最左铺到最右、贴着顶部（宽高比照你给的 WORLD 文章页，1024:425，最高 425 像素）；
// 头图下面就是平时的白底笔记，页标题、日期时间和平时一样（OneNote 的样子），正文的字体、字号、颜色、边距都是 Obsidian 原版的
// 笔记属性不显示；引用块、分隔线、脚注的样子照 LessWrong（见 styles.css）
// 打开方式：左边图标栏的书本图标，或命令"阅读样式：开 / 关"，或设置页的开关；和听雨来信、头图主题、Tufte 样式四个只能开一个
// 每篇笔记的头图记在这篇笔记的 cover 属性里：
//   cover 没有 → 第一次在阅读样式下打开这篇时，按 Game Life 头图的设置取一张，写进 cover（取 Unsplash 的还会写 coverCredit：摄影师名字|摄影师主页）
//   cover 是 none → 这篇不要头图
//   cover 是 https 开头的地址 → 用这张
//   cover 是库里的图片（[[壁纸/01.jpg]] 或 壁纸/01.jpg）→ 用这张
// 按 Game Life 头图的设置取一张是怎么取？
//   设置的是 Unsplash → 按关键词要一张横的随机图（每篇各不一样）
//   设置的是图片文件夹 → 按这篇笔记的路径挑文件夹里的一张（同一篇每次挑到的都一样，不同的笔记大多挑到不同的）
//   设置的是固定一张 → 就是那张
//   取不到（没填 Access Key、网络不通、文件夹是空的）→ 这次不加头图，也不写 cover，下次打开再试
// 右键头图：摄影师名字（图是从 Unsplash 取的才有，点了打开摄影师主页；图上不写名字）、换一张（重新取一张，写进 cover）、
//   另存这张图（网上的图才有，存进横幅设置里的 saveFolder）、不要头图（cover 写成 none）


class GameLifePlugin {
  constructor(app, settings) {
    this.app = app;
    this.settings = settings;
  }
  // ---- 插件里和笔记本有关、Game Life 也调到的几个方法：新程序里没有笔记本，换成简单版本 ----
  refresh() {}
  refreshNavExtras() {}
  deferGrab() {}
  // 把文件 file 移到文件夹 folder 里（文件夹没有就建）
  async moveInto(file, folder) {
    const path = (folder && folder.path ? folder.path : folder) + '/' + file.name;
    await this.app.fileManager.renameFile(file, path);
  }
  // 笔记显示的名字：文件名去掉 .md
  displayName(file) { return file.basename || file.name; }

  // 一个方框任务的名字：笔记路径加两个冒号再加方框后面的字。例：项目/测试项目.md 里的"- [ ] 测试1" → "项目/测试项目.md::测试1"
  focusKey(path, text) { return `${path}::${text}`; }

  // 这一段已经专注了多少毫秒；没在计时 → 0
  focusUsed() {
    const r = this.settings.focusRun;
    return r ? r.used + (r.since ? Date.now() - r.since : 0) : 0;
  }

  // 按"开始"或"继续"：没在计时 → 按现在选的时长和绑定的任务开始一段；暂停着 → 接着走
  // 上一段刚走完（停在 00:00）时按"开始"也一样：照选好的时长重新开一段
  // 时长超过 5 分钟 → ramp 记成 true，先走 5 分钟（见 focusSeg）
  // 例：选了 30、点开始 → 先倒数 05:00，到点庆祝一下，接着倒数 25:00
  focusStart() {
    const f = this.gameConfig().focus;
    this.settings.focusDone = null;
    const r = this.settings.focusRun;
    if (!r) {
      const total = f.minutes * 60000;
      this.settings.focusRun = { start: Date.now(), total, used: 0, since: Date.now(), task: f.task || '', ramp: total > FOCUS_RAMP };
    }
    else if (!r.since) { r.since = Date.now(); delete r.rampAsk; }
    this.save();
    this.updateFocusUI();
  }

  // 按"暂停"：把这次走的时间加进 used，since 记成 0
  focusPause() {
    const r = this.settings.focusRun;
    if (!r || !r.since) return;
    r.used += Date.now() - r.since;
    r.since = 0;
    this.save();
    this.updateFocusUI();
  }

  // 结束这一段（按"完成"，或者时间到了 auto 是 true）
  // 专注满 1 分钟了吗？
  //   满了 → 记进 settings.focusLog，柱状图和任务上的专注时间都算上它
  //   没满 → 不记
  // 时间到了自动结束 → 庆祝一下（见 focusCelebrate）
  focusFinish(auto) {
    const r = this.settings.focusRun;
    if (!r) return;
    const used = Math.min(this.focusUsed(), r.total);
    this.settings.focusRun = null;
    if (used >= 60000) this.settings.focusLog.push({ start: r.start, end: Date.now(), min: Math.round(used / 6000) / 10, task: r.task || '' });
    this.save();
    // 时间到了自动结束 → 停在 00:00、弧线走满，庆祝一下；主按钮变回"开始"，点了照选好的时长开新的一段
    if (auto) { this._focusDoneAt = Date.now(); this.settings.focusDone = { total: r.total }; this.focusCelebrate(used); }
    this.updateFocusUI();
    this.renderGameSoon();
    this.refresh();
  }

  // 按"✓ 完成"：结束这一段专注（满 1 分钟就记下），再把绑定的那个方框勾上，绑定清空
  // ---- 自定义任务：不在任何笔记里的方框，名字记在 gameConfig().focus.customTasks（最近新建的在最前面） ----
  // 绑定的任务写成 '::名字'（路径那半是空的），专注记录 settings.focusLog 里也是这么记
  // 例：新建"读 DPO 论文" → customTasks 是 ['读 DPO 论文']，专注计时绑定 '::读 DPO 论文'

  // 改了自定义任务以后：存设置 → 重新算任务列表 → 主页卡片和桌面小窗口都重画
  focusTasksChanged() {
    this.save();
    this.refreshFocusTasks().then(() => { this.updateFocusUI(); this.pushFocusDesktop(); });
    this.renderGameSoon();
  }

  // 新建：name 给了（桌面小窗口、管理窗口里写好的）→ 直接用；没给 → 弹出输入框问名字
  //   名字已经有了 → 挪到最前面；bind 不是 false → 专注计时绑定这个任务
  askCustomTask(name, bind = true) {
    const set = (v) => {
      const g = this.gameConfig().focus;
      g.customTasks = [v, ...(g.customTasks || []).filter((x) => x !== v)];
      if (bind) {
        g.task = this.focusKey('', v);
        g.mode = 'task';
        if (this.settings.focusRun) this.settings.focusRun.task = g.task;
      }
      this.focusTasksChanged();
    };
    const v = String(name || '').trim();
    if (v) set(v); else new NameModal(this.app, '新建自定义任务', '', set).open();
  }

  // 改名：from 改成 to → 列表里原地换掉，专注记录、绑定的任务、正在计时的任务里的 '::from' 都换成 '::to'（已专注的时间跟着走）
  //   to 是空的或者没变 → 什么也不做；to 和别的自定义任务重名 → 提示一下，不改，返回 false
  // 例：把"读 DPO 论文"改成"读 DPO 和 KTO 论文" → 之前专注的 50 分钟还算在它头上
  renameCustomTask(from, to) {
    const g = this.gameConfig().focus, list = g.customTasks || [];
    to = String(to || '').trim();
    if (!to || to === from) return true;
    if (list.includes(to)) { new Notice(`已经有叫「${to}」的自定义任务了`); return false; }
    g.customTasks = list.map((x) => (x === from ? to : x));
    const a = this.focusKey('', from), b = this.focusKey('', to);
    for (const s of this.settings.focusLog) if (s.task === a) s.task = b;
    if (g.task === a) g.task = b;
    if (this.settings.focusRun && this.settings.focusRun.task === a) this.settings.focusRun.task = b;
    this.focusTasksChanged();
    return true;
  }

  // 删除：从列表里拿掉；正绑定着它 → 改成不绑定任务（正在计时的照常走完，只是不记在它头上）；专注记录不删，柱状图里的时间还在
  deleteCustomTask(name) {
    const g = this.gameConfig().focus, key = this.focusKey('', name);
    g.customTasks = (g.customTasks || []).filter((x) => x !== name);
    if (g.task === key) g.task = '';
    if (this.settings.focusRun && this.settings.focusRun.task === key) this.settings.focusRun.task = '';
    this.focusTasksChanged();
  }

  // 方框在哪一行：按笔记路径找到笔记，再按方框后面的字找到还没勾的那一行
  // 例：绑定的是"项目/学习RSI.md::读核心代码" → 学习RSI.md 里"- [ ] 读核心代码"变成"- [x] 读核心代码"
  async focusCompleteTask() {
    const f = this.gameConfig().focus;
    const r = this.settings.focusRun;
    const key = (r ? r.task : f.task) || '';
    if (!key) return;
    if (r) this.focusFinish(false);
    const path = key.split('::')[0], text = key.split('::').slice(1).join('::');
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      const t = (await gameTasks(this.app, file)).find((x) => !x.done && x.text === text);
      if (t) await this.toggleGameTask(file, t.line);
    }
    // 自定义任务（路径那半是空的）完成了 → 从 g.customTasks 里拿掉
    if (!path) f.customTasks = (f.customTasks || []).filter((x) => x !== text);
    f.task = '';
    await this.save();
    this.renderGameSoon();
  }

  // 按"重置"：这一段不要了，不记
  // gaveUp 是 true：是点"放弃"（右下角的 ×）走到这里的 → 记一次放弃（专注统计里那朵灰云的数字），这一段走了不到 10 秒的不算
  focusReset(gaveUp) {
    const r0 = this.settings.focusRun;
    if (gaveUp && r0 && this.focusUsed() >= 10000) (this.settings.focusGiveups = this.settings.focusGiveups || []).push({ at: Date.now(), min: Math.round(this.focusUsed() / 6000) / 10, task: r0.task || '' });
    this.settings.focusRun = null;
    this.settings.focusDone = null;
    this.save();
    this.updateFocusUI();
    this.renderGameSoon();
  }

  // 每秒调用一次：在计时、而且时间到了 → 结束这一段；没到 → 更新主页上的时间和月亮
  focusTick() {
    this.watchFocusWindow();
    const r = this.settings.focusRun;
    if (!r || !r.since) return;
    const used = this.focusUsed();
    if (used >= r.total) { this.focusFinish(true); return; }
    // 先走的 5 分钟刚走完（只庆祝一次，rampDone 记下来）→ 庆祝动画 + 提示音，然后看"5 分钟到了之后"选的是哪个：
    //   'auto'（默认）→ 计时不停，接着走剩下的
    //   'ask' → 停在这里（和按了暂停一样），rampAsk 记成 true，主按钮显示"再来 N 分钟"，点了才接着走
    // 例：总共 45 分钟、选了 'ask' → 走到 5 分钟庆祝一下停住，按钮写"再来 40 分钟"
    if (r.ramp && !r.rampDone && used >= FOCUS_RAMP) {
      r.rampDone = true;
      if (this.gameConfig().focus.afterRamp === 'ask') { r.used = FOCUS_RAMP; r.since = 0; r.rampAsk = true; }
      this.save(); this.focusCheer();
    }
    this.updateFocusUI();
  }

  // 右键菜单里"5 分钟到了之后"的两个选项（主页计时卡片用）；选了哪个打勾
  afterRampItems(sub, then) {
    const f = this.gameConfig().focus;
    for (const [v, label] of [['auto', '自动接着走'], ['ask', '停下来，问"再来几分钟"']]) {
      sub.addItem((i) => i.setTitle(label).setChecked((f.afterRamp || 'auto') === v).onClick(async () => { f.afterRamp = v; await this.save(); then && then(); }));
    }
  }

  // 主按钮上的字：没开始"开始"，专注中"暂停"，暂停中"继续"，整段走完（停在 00:00）也是"开始"；
  // 5 分钟到了停下来问（rampAsk）→ "再来 N 分钟"，N 是剩下的分钟数（例：总共 45 分钟 → 再来 40 分钟）
  focusBtnText(state, r) {
    if (state === 'paused' && r && r.rampAsk) return `再来 ${Math.round((r.total - (r.used || 0)) / 60000)} 分钟`;
    return state === 'running' ? '暂停' : state === 'paused' ? '继续' : '开始';
  }

  // 弧线和时间一直按整段算：返回 [0, 整段]（时间倒数整段剩下的，弧线走的是整段里的比例）
  // 先走的 5 分钟不另起一段：太阳走到 5 分钟的位置庆祝一下，再从那里接着往前走
  // 例：总共 45 分钟，走了 5 分钟 → 显示 40:00、弧线走了 5/45
  focusSeg(r, total) { return [0, total]; }

  // 5 分钟到了的庆祝：主页、左栏、桌面小窗口里的每张计时卡片都放一遍庆祝动画，响三声往上走的提示音
  focusCheer() {
    this.focusChime([1047, 1319, 1568], 0.13, 0.14);
    window.setTimeout(() => this.focusChime([1047, 1319, 1568, 2093], 0.11, 0.1), 1500);
    new Notice('已经专注 5 分钟了，状态来了 🎉', 5000);
    this.focusCheerCards();
  }

  // 整段时间到了的庆祝：右上角提示"专注 N 分钟，完成了 🎉"，每张计时卡片放庆祝动画（和 5 分钟到了的一样），
  // 响一串往上走、最后落在高音上的提示音（比 5 分钟那次长一点），1.6 秒后再放一遍动画、再响一声
  // used：这一段专注了多少毫秒。例：45 分钟走完 → "专注 45 分钟，完成了 🎉"
  focusCelebrate(used) {
    new Notice(`专注 ${Math.round(used / 60000)} 分钟，完成了 🎉`, 8000);
    this.focusChime([784, 1047, 1319, 1568, 2093], 0.12, 0.16);
    this.focusCheerCards();
    window.setTimeout(() => { this.focusChime([1568, 2093], 0.16, 0.12); this.focusCheerCards(); }, 1700);
  }

  // 主页、左栏、桌面小窗口里的每张计时卡片都放一遍庆祝动画（太阳一下一下地跳、往外冒光圈和火星，卡片整张发光）
  focusCheerCards() {
    for (const el of this._focusEls || []) if (el.isConnected && el.onlCheer) el.onlCheer();
    const win = this._fwin;
    if (win && !win.isDestroyed()) win.webContents.executeJavaScript('window.onlCheer && window.onlCheer()').catch(() => {});
  }

  // 主页上每个计时器（.onl-focus）在画的时候都放了一个 onlUpdate，这里挨个调用
  updateFocusUI() {
    this.pushFocusDesktop();
    this.focusKeepAwake();
    this.syncFocusNoise();
    for (const el of this._focusEls || []) {
      if (!el.isConnected) { this._focusEls.delete(el); continue; }
      if (el.onlUpdate) el.onlUpdate();
    }
  }

  // 记下画好的计时卡片（主页上的、桌面小窗口里的），updateFocusUI 每秒挨个更新
  trackFocusEl(el) { (this._focusEls = this._focusEls || new Set()).add(el); }

  // 开桌面计时窗口：x、y 是卡片左上角在屏幕上的位置（拖出主页时就是松手的地方减去按住的点在卡片里的位置）；不给 → 用上次记下的位置
  // 已经开着 → 只把它挪到前面
  async openFocusWindow(x, y) {
    if (!Platform.isDesktopApp) return;
    // 已经开着 → 拖到了新地方就挪过去，再显示出来
    if (this._fwin && !this._fwin.isDestroyed()) {
      if (typeof x === 'number') { const fw0 = this.settings.focusWin; fw0.x = Math.round(x) - 24; fw0.y = Math.round(y) - 20; this._fwin.setPosition(fw0.x, fw0.y); this.save(); }
      this._fwin.show();
      return;
    }
    const remote = window.electron.remote;
    const fw = this.settings.focusWin = Object.assign({ out: false, x: null, y: null, top: true }, this.settings.focusWin);
    // 窗口比卡片大一圈（留给阴影和浮动），卡片在窗口里离左边 24、上边 20
    if (typeof x === 'number') { fw.x = Math.round(x) - 24; fw.y = Math.round(y) - 20; }
    if (typeof fw.x !== 'number') { const c = remote.screen.getCursorScreenPoint(); fw.x = c.x - 160; fw.y = c.y - 120; }
    // 有一部分跑到屏幕外面 → 挪回那块屏幕以内
    const area = remote.screen.getDisplayNearestPoint({ x: fw.x, y: fw.y }).workArea;
    fw.x = Math.min(Math.max(fw.x, area.x), area.x + area.width - 330);
    fw.y = Math.min(Math.max(fw.y, area.y), area.y + area.height - 250);
    fw.out = true;
    await this.save();
    const win = new remote.BrowserWindow({
      x: fw.x, y: fw.y, width: 330, height: 250, transparent: true, frame: false, resizable: false, hasShadow: false,
      minimizable: false, maximizable: false, // 不带最小化、最大化 → WindowTabs 不把它收进标签组（见 applyDerivedWindow）
      skipTaskbar: true, alwaysOnTop: fw.top !== false, show: false, backgroundColor: '#00000000', title: '专注',
      webPreferences: { nodeIntegration: false, contextIsolation: true },
    });
    this._fwin = win;
    this._fwinKeep = false;
    // 页面写在控制台里的命令（Electron 新版本只传一个 event，旧版本传 level、message 几个参数）
    win.webContents.on('console-message', (ev, level, msg) => {
      const text = ev && typeof ev.message === 'string' ? ev.message : msg;
      if (typeof text === 'string' && text.startsWith('ONL:')) { try { this.focusDesktopCmd(JSON.parse(text.slice(4))); } catch (e) { console.error(e); } }
    });
    // 记下窗口位置：Windows、macOS 拖完发 moved；Linux 只发 move（拖的过程中一直发），停下 0.4 秒后再记
    const savePos = () => { if (win.isDestroyed()) return; const [nx, ny] = win.getPosition(); fw.x = nx; fw.y = ny; this.save(); };
    let posTimer = null;
    win.on('moved', savePos);
    win.on('move', () => { clearTimeout(posTimer); posTimer = setTimeout(savePos, 400); });
    // 窗口被关掉了：是插件自己关的（Obsidian 退出、插件停用、放回主页）→ 什么都不改；是你用 Alt+F4 关的 → 记成放回主页
    win.on('closed', () => {
      if (this._fwin === win) this._fwin = null;
      if (this._fwinKeep) return;
      fw.out = false; this.save(); this.renderGameSoon();
    });
    let css = '';
    try { css = await this.app.vault.adapter.read(`${this.manifest.dir}/styles.css`); } catch (e) { /* 读不到样式就不带 */ }
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(FOCUS_DESKTOP_PAGE(css)));
    await this.refreshFocusTasks();
    this.pushFocusDesktop();
    win.showInactive();
    this.renderGameSoon();
  }

  // 关掉桌面计时窗口，不改 settings.focusWin（Obsidian 退出、插件停用时用：下次打开还在桌面上）
  hideFocusWindow() {
    if (!this._fwin || this._fwin.isDestroyed()) return;
    this._fwinKeep = true;
    this._fwin.destroy();
    this._fwin = null;
  }

  // 放回主页：记下"不在桌面上"，关掉桌面窗口
  closeFocusWindow() {
    this.settings.focusWin = Object.assign({}, this.settings.focusWin, { out: false });
    this.save();
    this.hideFocusWindow();
    for (const l of this.app.workspace.getLeavesOfType(FOCUS_VIEW)) l.detach();
    this.renderGameSoon();
  }

  // 项目、日程笔记里还没勾的方框，按"项目 · 学习RSI"分组，给桌面窗口的下拉框用；项目在完成那一列、或者已经归档 → 不列
  async refreshFocusTasks() {
    const b = this.gameConfig().board, groups = [];
    for (const f of this.app.vault.getMarkdownFiles()) {
      const kind = this.taskKind(f);
      if (!kind) continue;
      if (kind === '项目' && (this.isGameArchived(f) || String(gameFm(this.app, f)[b.prop] ?? '') === b.doneValue)) continue;
      const tasks = (await gameTasks(this.app, f)).filter((t) => !t.done && t.text.trim());
      if (tasks.length) groups.push({ label: `${kind} · ${f.basename}`, items: tasks.map((t) => ({ key: this.focusKey(f.path, t.text), text: t.text })) });
    }
    groups.sort((x, y) => x.label.localeCompare(y.label));
    const customs = this.gameConfig().focus.customTasks || [];
    if (customs.length) groups.push({ label: '自定义', items: customs.map((n) => ({ key: this.focusKey('', n), text: n })) });
    this._focusTasks = groups;
  }

  // 桌面窗口这一秒要显示的东西（和主页卡片的 onlUpdate 算法一样）
  focusViewState() {
    const g = this.gameConfig().focus;
    const r = this.settings.focusRun, done = !r && this.settings.focusDone;
    const hour = new Date().getHours();
    const theme = g.theme === 'day' || g.theme === 'night' ? g.theme : hour >= 21 || hour < 6 ? 'night' : 'day';
    const state = done ? 'complete' : !r ? 'idle' : r.since ? 'running' : 'paused';
    const mode = g.mode === 'free' ? 'free' : 'task';
    const total = r ? r.total : done ? done.total : g.minutes * 60000;
    const used = done ? total : Math.min(this.focusUsed(), total);
    const [from, to] = this.focusSeg(r, total, used);
    const left = Math.max(0, Math.ceil((to - used) / 1000));
    const task = mode === 'task' ? (r ? r.task : g.task) || '' : '';
    const name = task.split('::').slice(1).join('::');
    const sec = Math.round((task ? this.focusMinutes(task) * 60000 + (r && r.task === task ? used : 0) : 0) / 1000);
    return {
      theme, state, mode, expanded: !!g.expanded,
      time: `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`,
      t: to > from ? (used - from) / (to - from) : 0,
      total: to - from, leftMs: to - used, scale: this.settings.focusWin.scale || 1,
      noiseOn: this.focusNoiseList(g), noiseVol: g.noiseVol ?? 40, noises: FOCUS_NOISES,
      taskKey: task, taskName: task ? name : '点这里选一个方框任务',
      focus: `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`,
      status: state === 'complete' ? '完成了' : state === 'idle' ? '准备好了' : `${state === 'running' ? '专注中' : '已暂停'}${task ? ' · ' + name : ''}`,
      btn: this.focusBtnText(state, r),
      modeText: mode === 'free' ? '自由专注 · 切换任务' : '任务专注 · 切换自由',
      chips: g.durations.map((d) => ({ min: d, on: d === Math.round(total / 60000) })),
      tasks: this._focusTasks || [],
      customs: g.customTasks || [],
    };
  }

  // 把 focusViewState 送进桌面窗口
  pushFocusDesktop() {
    const win = this._fwin;
    if (!win || win.isDestroyed()) return;
    win.webContents.executeJavaScript(`window.onlRender && window.onlRender(${JSON.stringify(this.focusViewState())})`).catch(() => {});
  }

  // 桌面窗口里点了什么（页面在控制台写的 ONL:{cmd…}）
  async focusDesktopCmd(c) {
    const g = this.gameConfig().focus, win = this._fwin;
    const run = this.settings.focusRun;
    // 在桌面小窗里点了按钮（开始、重置、完成、展开、时长、白噪音…）→ 响一声按键声；拖窗口、缩放、音量、自己数到 0 不算
    if (!['tick', 'scale', 'dragstart', 'drag', 'dragend', 'vol', 'size'].includes(c.cmd)) this.sound.play('tab', { vol: 0.7 });
    // 小窗口自己数到 0 了 → 按时间到了处理（主窗口最小化时插件自己的每秒计时会被放慢）
    if (c.cmd === 'tick') { this.focusTick(); return; }
    if (c.cmd === 'giveup') { this.focusReset(true); return; }
    if (c.cmd === 'noise') { this.toggleFocusNoise(c.key); return; }
    if (c.cmd === 'vol') {
      const step = Math.round(c.v / 5);
      if (step !== this._volStep) { this._volStep = step; this.sound.tick(c.v === 0 || c.v === 100 ? 'month' : 'line'); }
      g.noiseVol = c.v; this.previewFocusNoise(); this.save(); return;
    }
    if (c.cmd === 'scale') { this.settings.focusWin.scale = c.v; this.save(); return; }
    if (c.cmd === 'dragstart' && win && !win.isDestroyed()) { this._fdragFrom = win.getPosition(); return; }
    if (c.cmd === 'drag' && win && !win.isDestroyed() && this._fdragFrom) { win.setPosition(Math.round(this._fdragFrom[0] + c.dx), Math.round(this._fdragFrom[1] + c.dy)); return; }
    if (c.cmd === 'dragend') { this._fdragFrom = null; return; }
    if (c.cmd === 'main') { if (run && run.since) this.focusPause(); else this.focusStart(); }
    if (c.cmd === 'reset') this.focusReset();
    if (c.cmd === 'complete') await this.focusCompleteTask();
    if (c.cmd === 'expand') { g.expanded = !g.expanded; if (g.expanded) await this.refreshFocusTasks(); }
    if (c.cmd === 'mode') { g.mode = g.mode === 'free' ? 'task' : 'free'; if (run) run.task = g.mode === 'free' ? '' : g.task || ''; }
    if (c.cmd === 'theme') g.theme = { auto: 'day', day: 'night', night: 'auto' }[g.theme || 'auto'];
    if (c.cmd === 'task') { g.task = c.key || ''; g.mode = 'task'; if (run) run.task = g.task; }
    if (c.cmd === 'newTask') { this.askCustomTask(c.name, c.bind !== false); return; }
    if (c.cmd === 'renameTask') { this.renameCustomTask(c.from, c.to); return; }
    if (c.cmd === 'delTask') { this.deleteCustomTask(c.name); return; }
    if ((c.cmd === 'minutes' || c.cmd === 'custom') && !(run && run.since)) {
      const n = Math.round(Number(c.min));
      if (n >= 1 && n <= 600) {
        if (!g.durations.includes(n)) g.durations = g.durations.concat(n).sort((x, y) => x - y);
        g.minutes = n; this.settings.focusDone = null;
        if (run) run.total = n * 60000;
      }
    }
    if (c.cmd === 'size' && win && !win.isDestroyed()) { win.setContentSize(Math.max(1, c.w), Math.max(1, c.h)); return; }
    if (c.cmd === 'menu' && win && !win.isDestroyed()) {
      const fw = this.settings.focusWin;
      window.electron.remote.Menu.buildFromTemplate([
        { label: '一直在最上面', type: 'checkbox', checked: fw.top !== false, click: () => { fw.top = fw.top === false; win.setAlwaysOnTop(fw.top); this.save(); } },
        { type: 'separator' },
        { label: '5 分钟到了之后', submenu: [['auto', '自动接着走'], ['ask', '停下来，问"再来几分钟"']].map(([v, label]) => ({ label, type: 'radio', checked: (g.afterRamp || 'auto') === v, click: () => { g.afterRamp = v; this.save(); } })) },
        { type: 'separator' },
        { label: '关掉桌面小窗', click: () => this.closeFocusWindow() },
      ]).popup({ window: win });
      return;
    }
    await this.save();
    this.updateFocusUI();
    this.renderGameSoon();
  }

  // 主页卡片和桌面窗口都有的时候以后不用了：以前版本留下的 Obsidian 小窗口（FocusView）关掉
  fitFocusWindow() {}

  watchFocusWindow() {}

  // 专注进行中 → 告诉 Electron 别给 Obsidian 主窗口的定时器降频（主窗口最小化时它默认一分钟才走一次，时间到了也不会马上结束、不会马上响）；
  // 不在专注 → 恢复默认。只在状态变了的时候说一次
  focusKeepAwake() {
    const want = !!(this.settings.focusRun && this.settings.focusRun.since);
    if (this._keepAwake === want) return;
    this._keepAwake = want;
    try { window.electron.remote.getCurrentWebContents().setBackgroundThrottling(!want); } catch (e) { /* 不是桌面版 Obsidian 就算了 */ }
  }

  // ---- 计时器的白噪音 ----
  // gameConfig().focus.noises 选了哪几种（空的就不放，可以几种叠在一起），noiseVol 总音量 0–100；只在专注进行中放，暂停、结束、重置就渐渐停
  // 声音都是现场合成的 8 秒循环，没有音频文件。先做两种底子：
  //   沙沙底（Paul Kellet 的做法）：随便取的数过一组滤波，低音多、刺耳的高音少，像持续的雨
  //   低沉底：每个点在上一个点的基础上随便挪一点点，声音很低沉，像远处的瀑布
  // 五种声音：
  //   雨 rain：沙沙底去掉太低和太高的部分，再撒上零星的雨点声
  //   浪 waves：低沉底，音量每 11 秒慢慢涨落一次
  //   风 wind：沙沙底只留中间一段音高，这段音高和音量每 14 秒慢慢起伏一次
  //   瀑 falls：低沉底，原样
  //   火 fire：低沉底小声垫着，上面随机撒噼啪的爆裂声
  // 例：选了"雨"、音量 40 → 点开始就听到雨声，点暂停雨声在半秒左右淡出
  focusNoiseBuffer(c, kind) {
    const rate = c.sampleRate, fade = Math.round(rate * 0.5), n = rate * 8 + fade;
    const buf = c.createBuffer(1, n - fade, rate), raw = new Float32Array(n);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, br = 0, drop = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === 'falls' || kind === 'waves') { br = (br + 0.02 * w) / 1.02; raw[i] = br * 3.2; continue; }
      // 篝火：低沉底 × 0.5，再随机来一下"噼"（大约每秒 10 次，1 毫秒左右就没了），偶尔一下大的"啪"
      if (kind === 'fire') {
        br = (br + 0.02 * w) / 1.02;
        if (Math.random() < 0.0002) drop = 0.4 + Math.random() * 0.6;
        if (Math.random() < 0.00002) drop = 1.4;
        drop *= 0.93;
        raw[i] = br * 1.6 + w * drop;
        continue;
      }
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
      let v = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
      if (kind === 'rain') { if (Math.random() < 0.0004) drop = 0.5 + Math.random() * 0.5; drop *= 0.996; v = v * 0.8 + w * drop * 0.35; }
      raw[i] = v;
    }
    // 循环的接头：最后半秒和开头半秒交叉淡入淡出，循环时听不出"咔"的一下
    const d = buf.getChannelData(0);
    for (let i = 0; i < n - fade; i++) d[i] = i < fade ? raw[i] * (i / fade) + raw[n - fade + i] * (1 - i / fade) : raw[i];
    return buf;
  }

  // 点了声音按钮、拖了音量条：没在专注也先放 4 秒给你听，4 秒后（还没开始专注）淡出
  previewFocusNoise() {
    this._noisePreviewUntil = Date.now() + 4000;
    window.clearTimeout(this._noisePreviewTimer);
    this._noisePreviewTimer = window.setTimeout(() => this.syncFocusNoise(), 4100);
    this.syncFocusNoise();
  }

  // 选了哪几种声音（focus.noises，可以同时选好几种叠在一起）；只留认得的
  // 例：["rain", "fire"] → 雨声和篝火一起放
  focusNoiseList(g) { return (Array.isArray(g.noises) ? g.noises : []).filter((k) => FOCUS_NOISES.some((n) => n.key === k)); }

  // 点了某一种声音：没选 → 加上（和已经选的叠在一起放）；已经选了 → 去掉
  toggleFocusNoise(key) {
    const g = this.gameConfig().focus, list = this.focusNoiseList(g);
    g.noises = list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
    this.save(); this.updateFocusUI(); this.previewFocusNoise();
  }

  // 给 kind 这一种声音搭一条线路，接到总音量 out 上，0.3 秒淡入；返回 { g 这一层的音量, stop 停掉 }
  focusNoiseChain(c, kind, out) {
    const t = c.currentTime;
    const g2 = c.createGain(); g2.gain.value = 0; g2.gain.setTargetAtTime(1, t, 0.3);
    const nodes = [];
    if (kind === 'brain') {
      // 脑波（双耳节拍）：左耳 200 赫兹、右耳 210 赫兹两个很轻的纯音，两耳差出来每秒 10 次的起伏（放松专注时的节奏）；要戴耳机，外放时两个音混在一起就没有这个效果
      const merge = c.createChannelMerger(2);
      [[200, 0], [210, 1]].forEach(([hz, ch]) => {
        const o = c.createOscillator(); o.frequency.value = hz;
        const og = c.createGain(); og.gain.value = 0.35;
        o.connect(og); og.connect(merge, 0, ch); o.start(); nodes.push(o);
      });
      merge.connect(g2);
    } else {
      const src = c.createBufferSource(); src.buffer = this.focusNoiseBuffer(c, kind); src.loop = true;
      nodes.push(src);
      let last = src;
      if (kind === 'rain') { const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 350; const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5200; last.connect(hp); hp.connect(lp); last = lp; }
      if (kind === 'wind') {
        const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.8; bp.frequency.value = 650; last.connect(bp);
        const lfo = c.createOscillator(); lfo.frequency.value = 1 / 14; const fd = c.createGain(); fd.gain.value = 380; lfo.connect(fd); fd.connect(bp.frequency);
        const swell = c.createGain(); swell.gain.value = 1.6; const ad = c.createGain(); ad.gain.value = 0.9; lfo.connect(ad); ad.connect(swell.gain);
        lfo.start(); nodes.push(lfo); bp.connect(swell); last = swell;
      }
      if (kind === 'waves') {
        const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; last.connect(lp); last = lp;
        const swell = c.createGain(); swell.gain.value = 0.55; const lfo = c.createOscillator(); lfo.frequency.value = 1 / 11; const depth = c.createGain(); depth.gain.value = 0.45;
        lfo.connect(depth); depth.connect(swell.gain); lfo.start(); nodes.push(lfo); last.connect(swell); last = swell;
      }
      last.connect(g2); src.start();
    }
    g2.connect(out);
    return { g: g2, stop: () => { for (const x of nodes) { try { x.stop(); } catch (e) { /* 已经停了 */ } } g2.disconnect(); } };
  }

  // 按现在的状态开、关声音：专注进行中，或者刚点过声音按钮、拖过音量条（试听 4 秒，见 previewFocusNoise）→ 选了的几种都放；否则都停
  // 每种声音一条线路（N.chains），选了几种开几条；取消哪种就只把那一条淡出停掉，别的照放
  // 同时放的越多，每条越小声（总音量 ÷ 层数的平方根），叠起来不会太吵
  // 例：放着雨声时再点"火" → 雨声不断，篝火淡入，两样一起放；再点"雨" → 只剩篝火
  syncFocusNoise() {
    const g = this.gameConfig().focus, r = this.settings.focusRun;
    const on = (r && r.since) || Date.now() < (this._noisePreviewUntil || 0);
    const want = on ? this.focusNoiseList(g) : [];
    const vol = (g.noiseVol ?? 40) / 100, key = want.join(',');
    let N = this._noise;
    if (!N) { if (!want.length) return; N = this._noise = { chains: {} }; }
    if (N.key === key && N.vol === vol) return;
    N.key = key; N.vol = vol;
    try {
      if (!N.ctx) { N.ctx = new (window.AudioContext || window.webkitAudioContext)(); N.out = N.ctx.createGain(); N.out.gain.value = 0; N.out.connect(N.ctx.destination); }
      const c = N.ctx, t = c.currentTime;
      for (const k of Object.keys(N.chains)) {
        if (want.includes(k)) continue;
        const ch = N.chains[k]; delete N.chains[k];
        ch.g.gain.setTargetAtTime(0, t, 0.25); window.setTimeout(() => ch.stop(), 1500);
      }
      for (const k of want) if (!N.chains[k]) N.chains[k] = this.focusNoiseChain(c, k, N.out);
      if (want.length) c.resume();
      N.out.gain.setTargetAtTime(want.length ? vol * 0.6 / Math.sqrt(want.length) : 0, t, want.length ? 0.4 : 0.2);
      // 都不放了 → 淡出之后让声卡歇着
      window.clearTimeout(N.stopTimer);
      if (!want.length) N.stopTimer = window.setTimeout(() => { if (!N.key) c.suspend(); }, 1500);
    } catch (e) { /* 没有声音也没关系 */ }
  }

  // 时间到了响两声：先 660Hz 再 880Hz，各 0.35 秒，声音慢慢变小
  // notes：依次响的几个音高（赫兹），默认是结束时的两声；gap：两个音隔几秒；vol：多响
  // 例：5 分钟到了 → focusChime([1047, 1319, 1568], 0.13, 0.14)，do mi sol 三声，比结束时轻快
  focusChime(notes = [660, 880], gap = 0.28, vol = 0.2) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      notes.map((hz, i) => [hz, i * gap]).forEach(([hz, at]) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = hz;
        g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
        g.gain.exponentialRampToValueAtTime(vol, ctx.currentTime + at + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.35);
        o.connect(g).connect(ctx.destination);
        o.start(ctx.currentTime + at);
        o.stop(ctx.currentTime + at + 0.4);
      });
      window.setTimeout(() => ctx.close(), 1200);
    } catch (e) { /* 没有声音也没关系 */ }
  }

  // 在 key 这个方框任务上一共专注了多少分钟（做完的每一段加起来，正在计时的那一段不算）
  focusMinutes(key) {
    let n = 0;
    for (const s of this.settings.focusLog) if (s.task === key) n += s.min;
    return Math.round(n);
  }

  // 今天专注了多少分钟（做完的每一段，按结束的时间算是不是今天）
  todayFocusMinutes() {
    const t0 = moment().startOf('day').valueOf();
    return Math.round(this.settings.focusLog.filter((s) => s.end >= t0).reduce((a, s) => a + s.min, 0));
  }

  // ---------- Anki ----------
  // 首页调用 AnkiConnect：action 是动作名，params 是参数；10 秒没有回答或 Anki 未启动时抛错。
  // 例：ankiCall('deckNames') → ['日语', '英语']
  async ankiCall(action, params) {
    const port = this.gameConfig().anki.port || 8765;
    const ask = requestUrl({ url: `http://127.0.0.1:${port}`, method: 'POST', contentType: 'application/json', body: JSON.stringify({ action, version: 6, params: params || {} }), throw: false });
    const late = new Promise((_, no) => window.setTimeout(() => no(new Error('Anki 没有回答')), 10000));
    const res = await Promise.race([ask, late]);
    const j = res.json;
    if (!j || j.error) throw new Error((j && j.error) || 'Anki 没有回答');
    return j.result;
  }

  // 今天在 Anki 里复习了多少张、每个牌组各多少张、最近每天复习了多少张；1 分钟内问过就用上次的结果（force 为 true 时重新问）
  // 返回 { ok: true, total: 今天复习了几张, ms: 一共用了多少毫秒, decks: [{ name, count }]（多的在前）, days: { '2026-11-09': 120, … } }
  // 连不上 → { ok: false, error: 原因 }
  // "今天"从今天 0 点算起；每张卡片只算在它自己所在的那个牌组里（父牌组不重复算子牌组的）
  async ankiToday(force) {
    if (!force && this._anki && Date.now() - this._anki.at < 60000) return this._anki.data;
    let data;
    try {
      const start = moment().startOf('day').valueOf();
      const names = await this.ankiCall('deckNames');
      const reviews = new Array(names.length);
      let next = 0;
      // 每个查询完成后再读取下一个牌组，同时最多发出 4 个请求，避免大量请求排队超时。
      await Promise.all(Array.from({ length: Math.min(4, names.length) }, async () => {
        while (next < names.length) {
          const i = next++;
          reviews[i] = await this.ankiCall('cardReviews', { deck: names[i], startID: start });
        }
      }));
      const decks = [];
      let total = 0, ms = 0;
      names.forEach((name, i) => {
        const list = (reviews[i] || []).filter((r) => r[0] > start);
        if (!list.length) return;
        decks.push({ name, count: list.length });
        total += list.length;
        ms += list.reduce((a, r) => a + (r[7] || 0), 0);
      });
      decks.sort((a, b) => b.count - a.count);
      const days = {};
      for (const [d, n] of (await this.ankiCall('getNumCardsReviewedByDay')) || []) days[d] = n;
      data = { ok: true, total, ms, decks, days };
      // 记下最近一次成功的数字：Anki 关掉以后卡片还显示这一份（存进 data.json，重启 Obsidian 也还在）
      const sig = JSON.stringify([total, ms, decks, days]);
      if (sig !== this._ankiSig) {
        this._ankiSig = sig;
        this.settings.ankiLast = Object.assign({ at: Date.now() }, data);
        this.save();
      }
    } catch (e) {
      data = { ok: false, error: String((e && e.message) || e), last: this.settings.ankiLast || null };
    }
    this._anki = { at: Date.now(), data };
    return data;
  }

  // 在 win 这个桌面小窗口的最上面放一条便笺样子的细条：左边 +，右边 ⋯ 和 ×，空白处按住能拖动窗口
  // 鼠标不在窗口里时细条透明、按钮藏起来，位置不变；什么时候显示由 watchTopBar 决定；要不要用细条由 updateStickyBars 决定
  // + ：马上新建一篇空白便笺（newStickyNote），不先问标题，在这张便笺旁边开出来
  // ⋯ ：便笺菜单（openStickyMenu）
  // × ：关掉这个桌面小窗口
  addStickyBar(win) {
    const doc = win.document;
    const bar = doc.createElement('div');
    bar.className = 'onl-sticky-bar';
    const addButton = (icon, label, onClick) => {
      const b = doc.createElement('div');
      b.className = 'onl-sticky-btn';
      b.setAttribute('aria-label', label);
      setIcon(b, icon);
      b.addEventListener('click', onClick);
      bar.appendChild(b);
      return b;
    };
    addButton('plus', '新建', () => this.newStickyNote(win));
    const space = doc.createElement('div');
    space.className = 'onl-sticky-space';
    bar.appendChild(space);
    addButton('more-horizontal', '菜单', () => this.openStickyMenu(win));
    addButton('x', '关闭', () => win.electronWindow.close());
    doc.body.appendChild(bar);
    // Obsidian 重启时恢复的窗口也会发"大小变了"的事件，先记下窗口现在的大小，没变就不算你调的
    const [openWidth, openHeight] = win.electronWindow.getSize();
    win.onlOpenSize = { width: openWidth, height: openHeight };
    // 窗口大小变了，停下来 0.4 秒后：这是便笺样子的卡片 → 把它现在的大小记到这篇笔记名下
    let sizeTimer = null;
    this.registerDomEvent(win, 'resize', () => {
      window.clearTimeout(sizeTimer);
      sizeTimer = window.setTimeout(() => {
        if (win.closed || !doc.body.hasClass('onl-sticky') || doc.body.hasClass('gl-dock')) return;   // 停靠着（收起、拉下来）时窗口大小由停靠决定，不记
        const path = this.stickyPath(win);
        if (!path) return;
        const [width, height] = win.electronWindow.getSize();
        // 比这块屏幕能放窗口的区域还宽或还高 → 是别的程序（例如 WindowTabs 把它收进标签组）撑大的，不是你拖的，不记
        try {
          const area = win.electron.remote.screen.getDisplayMatching(win.electronWindow.getBounds()).workArea;
          if (width > area.width * 0.9 || height > area.height * 0.95) return;
        } catch (e) { /* 问不到屏幕就照常记 */ }
        // 和窗口开好时的大小只差 2 以内（屏幕缩放时 Electron 会四舍五入）→ 不是你调的，不记
        if (Math.abs(win.onlOpenSize.width - width) <= 2 && Math.abs(win.onlOpenSize.height - height) <= 2) return;
        win.onlOpenSize = { width, height };
        this.settings.stickySizes[path] = { width, height };
        this.save();
      }, 400);
    });
    this.register(() => { bar.remove(); if (!win.closed) doc.body.removeClass('onl-sticky'); });
  }

  // 点 + 时调用：照 Windows 便笺，马上新建一篇空白笔记，不问标题；新笔记和原来这张便笺放在同一个组里
  // 同一个组 = 同一个文件夹，加上这些属性和原来的一样：
  //   随记（随记文件夹里）：分类属性（默认"分类"）；排在这一类的最前面
  //   项目（项目文件夹里）：项目标签、状态属性（默认 status），也就是看板上的同一列；日期属性写成现在
  //   日程（日程文件夹里）：日程标签、日期属性，也就是日历上的同一天
  //   别的文件夹里的笔记：只放进同一个文件夹，tags 照抄
  // 名字先叫"未命名"（重名的后面加编号："未命名 2"），马上在 win 这张卡片右下 24 像素的地方开出新的小窗（和写笔记同时进行，不等笔记写好）；
  // 新小窗里标题框是空的（灰字提示"标题"），光标在里面，自己写标题，停手 0.8 秒笔记就改成这个名字；按回车到正文
  // 例：便笺是"项目/写论文.md"，状态是 DOING → 新建"项目/未命名.md"，tags 和 status: DOING 照抄，在看板的 DOING 那一列
  async newStickyNote(win) {
    if (this._newingSticky) return;   // 连点两下只新建一张
    this._newingSticky = true;
    window.setTimeout(() => { this._newingSticky = false; }, 800);
    const cfg = this.gameConfig();
    const src = this.app.vault.getAbstractFileByPath(this.stickyPath(win) || '');
    const fm = src ? (gameFm(this.app, src) || {}) : {};
    const srcDir = src && src.parent && src.parent.path !== '/' ? src.parent.path : '/';
    const inFolder = (f) => !!src && !!f && (srcDir === f || srcDir.startsWith(f + '/'));
    const m = cfg.murmur, bd = cfg.board, cal = cfg.cal;
    // 新笔记放在哪个文件夹：原来这张在随记里（或者找不到原来这张）→ 随记文件夹；否则和原来这张同一个文件夹
    const murmur = !src || inFolder(m.folder);
    const dir = normalizePath(murmur ? (m.folder || '随记') : srcDir);
    // 先定好名字（"未命名"，重名加编号），马上开窗口（不等笔记写好：窗口开出来、网页加载要零点几秒，这段时间里笔记就写好了）
    const name = this.freeName(dir, '未命名', '.md');
    const path = normalizePath((dir === '/' ? '' : dir + '/') + name + '.md');
    const opening = this.openDesktopCard({ path, basename: name }, win.screenX + 24, win.screenY + 24, true);   // true：新窗口里光标在标题框，自己填标题
    if (murmur) await this.newMurmur(name, '', fm[m.prop] == null ? '' : String(fm[m.prop]));
    else {
      const keep = {};
      if (fm.tags != null) keep.tags = fm.tags;
      if (inFolder(bd.folder)) {
        if (fm[bd.prop] != null) keep[bd.prop] = fm[bd.prop];
        keep[bd.dateProp] = moment().format('YYYY-MM-DDTHH:mm:ss');
      } else if (inFolder(cal.folder) && fm[cal.dateProp] != null) keep[cal.dateProp] = fm[cal.dateProp];
      const head = Object.keys(keep).length ? '---\n' + window.jsyaml.dump(keep, { lineWidth: -1, noRefs: true, schema: window.jsyaml.CORE_SCHEMA }).trimEnd() + '\n---\n' : '';
      await this.createGameNote(dir, name, head);
    }
    await opening;
  }

  // （不再用）在 win 这张卡片最上面盖一个输入框，光标放在里面，输入新卡片的标题
  // 按回车，框里写了字吗？
  //   写了 → 用这个标题新建一条随记，在这张卡片右下 24 像素的地方开新卡片，输入框关掉
  //   没写 → 什么都不做，继续等你写
  // 按 Esc，或者点输入框以外的地方 → 输入框关掉，不新建
  // 例：写"周末计划"按回车 → 随记文件夹里多一篇"周末计划.md"，同时开一张标题是它的卡片
  askStickyTitle(win) {
    const doc = win.document;
    const mask = doc.createElement('div');
    mask.className = 'onl-sticky-mask';
    const menu = doc.createElement('div');
    menu.className = 'onl-sticky-menu';
    const input = doc.createElement('input');
    input.type = 'text';
    input.className = 'onl-sticky-title';
    menu.appendChild(input);
    const close = this.stickySlide(win, mask, menu);
    mask.addEventListener('click', close);
    input.addEventListener('keydown', async (e) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') close();
      if (e.key !== 'Enter' || !input.value.trim()) return;
      const title = input.value.trim();
      close();
      const file = await this.newMurmur(title, '', '');
      await this.openDesktopCard(file, win.screenX + 24, win.screenY + 24);
    });
    doc.body.appendChild(mask);
    doc.body.appendChild(menu);
    input.focus();
  }

  // 便笺顶上的菜单怎么出现、怎么收回（照 Windows 便笺，用 Fluent 的动效曲线）：
  //   出现：放进页面的下一帧加 is-open → 菜单 300 毫秒从卡片顶上滑下来（先快后慢），下面的笔记同时蒙上一层淡白
  //   收回：返回的 close 被调用 → 去掉 is-open、加 is-closing → 200 毫秒加速收回去，淡白同时退掉，之后把两块从页面拿掉
  // 例：点 ⋯ → 菜单从上往下滑出；点色块 → 换颜色，菜单往上收走
  stickySlide(win, mask, menu) {
    win.requestAnimationFrame(() => win.requestAnimationFrame(() => { mask.classList.add('is-open'); menu.classList.add('is-open'); }));
    let closed = false;
    return () => {
      if (closed) return;
      closed = true;
      mask.classList.remove('is-open'); menu.classList.remove('is-open');
      mask.classList.add('is-closing'); menu.classList.add('is-closing');
      win.setTimeout(() => { mask.remove(); menu.remove(); }, 210);
    };
  }

  // 点 ⋯ 时调用：在 win 这张卡片最上面盖一块菜单，照 Windows 便笺：第一行 7 个色块（当前颜色打勾），下面"便笺列表"和"删除笔记"
  // 点色块 → 这篇笔记换成那个颜色，记进 settings.stickyColors，菜单关掉
  // 点"便笺列表" → 回到主窗口的 Game Life，菜单关掉
  // 点"删除笔记" → 先在主窗口问一次要不要删，删了卡片自己关掉（vault 的 delete 事件里关）
  // 点菜单以外的地方 → 菜单关掉
  openStickyMenu(win) {
    this.sound.play('cardUnfold', { vol: 0.5, gap: 200 });
    const doc = win.document;
    const path = this.stickyPath(win);
    if (!path) return;
    const mask = doc.createElement('div');
    mask.className = 'onl-sticky-mask';
    const menu = doc.createElement('div');
    menu.className = 'onl-sticky-menu';
    const close = this.stickySlide(win, mask, menu);
    mask.addEventListener('click', close);

    const row = doc.createElement('div');
    row.className = 'onl-sticky-colors';
    const current = this.settings.stickyColors[path] || 0;
    STICKY_COLORS.forEach((c, i) => {
      const cell = doc.createElement('div');
      cell.className = 'onl-sticky-color';
      cell.style.background = c.swatch;
      if (i === current) setIcon(cell, 'check');
      cell.addEventListener('click', async () => {
        if (i) this.settings.stickyColors[path] = i; else delete this.settings.stickyColors[path];
        await this.save();
        this.updateStickyBars();
        close();
      });
      row.appendChild(cell);
    });
    menu.appendChild(row);

    const addItem = (icon, text, cls, onClick) => {
      const item = doc.createElement('div');
      item.className = 'onl-sticky-item ' + cls;
      const ic = doc.createElement('span');
      ic.className = 'onl-sticky-item-icon';
      setIcon(ic, icon);
      item.appendChild(ic);
      item.appendChild(doc.createTextNode(text));
      item.addEventListener('click', () => { close(); onClick(); });
      menu.appendChild(item);
    };
    // 这篇便笺现在是不是置顶的（默认是）。点一下改成相反，记进 settings.stickyTops，卡片马上跟着变
    const pinned = this.settings.stickyTops[path] !== false;
    addItem(pinned ? 'pin' : 'pin-off', pinned ? '取消始终置顶' : '始终置顶', '', async () => {
      if (pinned) this.settings.stickyTops[path] = false; else delete this.settings.stickyTops[path];
      await this.save();
      this.updateStickyBars();
    });
    if (this.stickyMenuExtra) this.stickyMenuExtra(win, addItem);   // Game Life 自己加的菜单项（停靠在屏幕上方）
    addItem('align-left', '便笺列表', '', async () => {
      await this.openOverview();
      window.electronWindow.show();
      window.electronWindow.focus();
    });
    // 导出这篇、在访达（Windows 上是资源管理器）里显示它
    const stickyFile = () => this.app.vault.getAbstractFileByPath(path);
    addItem('download', '导出为 Markdown（带图片）…', '', () => { const f = stickyFile(); if (f) this.exportMarkdownTo([f]); });
    addItem('file-output', '导出为 PDF…', '', () => { const f = stickyFile(); if (f) this.exportPdf(f); });
    addItem('folder-open', Platform.isMacOS === false ? '在资源管理器中显示' : '在访达中显示', '', () => { const f = stickyFile(); if (f) this.showInSystem(f); });
    addItem('trash-2', '删除笔记', 'is-danger', () => {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file) { window.electronWindow.focus(); this.remove(file, '笔记'); }
    });
    doc.body.appendChild(mask);
    doc.body.appendChild(menu);
  }

  // 返回 win 这个窗口里那篇笔记的路径；窗口里没有笔记 → 返回 ''
  // Obsidian 刚恢复窗口、笔记还没读进来时 view.file 是空的，这时从 leaf 的状态里取
  stickyPath(win) {
    const leaf = this.leavesOfWindow(win)[0];
    if (!leaf) return '';
    return (leaf.view.file && leaf.view.file.path) || (leaf.getViewState().state || {}).file || '';
  }

  // 给每个桌面小窗口决定是不是便笺：布局变了、文件打开了、改了"窗口最上面那一行"都会调用，不传参数，不返回东西
  // 这个小窗口只有一个标签页、里面是一篇笔记吗？
  //   是 → 便笺：涂成这张便笺的颜色（默认奶黄），只留便笺细条，文件标签那一行、"← →"那一行、最小化最大化按钮都不显示
  //        不管设置"窗口最上面那一行"选的是什么（那一项只管主窗口和不是便笺的小窗口）
  //   否 → 普通小窗口，白色，上面的行按"窗口最上面那一行"显示（比如拖进来好几个标签页时，要靠文件标签切换）
  // 例：从 Game Life 拖出来的卡片 11.17完成事项，主窗口设置成"一直显示" → 卡片还是奶黄色，只有细条，鼠标在卡片里按一下细条才出来
  updateStickyBars() {
    // 主窗口上不该有只给小窗口用的 class（有了会藏掉主窗口的文件标签那一行和"← →"那一行）→ 有就拿掉
    document.body.removeClass('onl-pop-auto', 'onl-pop-peek', 'onl-sticky', 'onl-focus-pop', 'onl-outline-pop');
    (this._barWins || new Set()).forEach((win) => {
      if (win === window || win.closed) return;
      const leaves = this.leavesOfWindow(win);
      const on = leaves.length === 1 && leaves[0].view.getViewType() === 'markdown';
      const body = win.document.body;
      body.toggleClass('onl-focus-pop', leaves.length === 1 && leaves[0].view.getViewType() === FOCUS_VIEW);
      body.toggleClass('onl-sticky', on);
      this.applyDerivedWindow(win, leaves.length === 1 && ['markdown', FOCUS_VIEW, OUTLINE_VIEW, OUTLINE_PDF_VIEW, GAME_DAY_VIEW].includes(leaves[0].view.getViewType()));
      if (!on) return;
      const path = this.stickyPath(win);
      body.dataset.onlStickyPath = path;
      this.fitStickyToScreen(win, path);
      this.applyStickyTop(win, path);
      // 这张卡片的颜色写在它自己窗口的 body 上，styles.css 里 body.onl-sticky 的规则读这几个变量
      const c = STICKY_COLORS[this.settings.stickyColors[path] || 0];
      body.style.setProperty('--onl-paper', c.paper);
      body.style.setProperty('--onl-bar', c.bar);
      body.style.setProperty('--onl-ink', c.ink);
      body.style.setProperty('--onl-icon', c.icon);
    });
  }

  // 便笺窗口比它所在屏幕能放窗口的区域还宽或还高（以前被 WindowTabs 收进标签组撑大，Obsidian 重启又按这个大小恢复）
  //   → 缩回这篇笔记记着的大小（settings.stickySizes），没记过 → 默认的屏幕上 222×482 像素；位置挪回这块屏幕里
  //   没超出 → 不动
  fitStickyToScreen(win, path) {
    const ew = win && !win.closed && win.electronWindow;
    if (!ew) return;
    try {
      const remote = win.electron.remote;
      const disp = remote.screen.getDisplayMatching(ew.getBounds());
      const area = disp.workArea;
      const [w, h] = ew.getSize();
      if (w <= area.width * 0.9 && h <= area.height * 0.95) return;
      const saved = this.settings.stickySizes[path];
      const ok = saved && saved.width <= area.width * 0.9 && saved.height <= area.height * 0.95;
      const size = ok ? saved : { width: Math.round(222 / disp.scaleFactor), height: Math.round(482 / disp.scaleFactor) };
      win.onlOpenSize = size; // 这次缩小不算你调的，不记进 stickySizes
      ew.setBounds({ x: Math.max(area.x, Math.min(ew.getBounds().x, area.x + area.width - size.width)), y: Math.max(area.y, Math.min(ew.getBounds().y, area.y + area.height - size.height)), width: size.width, height: size.height });
    } catch (e) { /* 问不到屏幕就不动 */ }
  }

  // 便笺要不要一直置顶：和计时卡片一样走 Electron 的 alwaysOnTop，不经过 WindowTop
  //   settings.stickyTops 里没记这篇笔记 → 置顶（默认）；记成 false → 不置顶（在便笺 ⋯ 菜单里点"取消始终置顶"）
  // 只在状态变了的时候调用 setAlwaysOnTop：布局变化时会被反复调用，不能每次都把窗口提到最前
  // Obsidian 重启会把桌面便笺窗口恢复回来，恢复时 updateStickyBars 又调到这里 → 自动重新置顶
  applyStickyTop(win, path) {
    if (win === window || win.closed || !win.electronWindow) return;
    const want = this.settings.stickyTops[path] !== false;
    if (win.onlStickyTop === want) return;
    win.onlStickyTop = want;
    try { win.electronWindow.setAlwaysOnTop(want); } catch (e) { console.warn('onl: 便笺置顶没设上', e); }
  }

  // 存设置：
  //   这次启动没读出设置（saveBlocked，见 loadSettingsSafe）→ 不存，免得用默认设置盖掉你原来的设置
  //   桌面版 → 先写拆出去的四块（变了才写），再写其余的；每个文件都是先写 .tmp，写完再一下子换掉原文件，不会留下写了一半的文件
  //   不是桌面版（读不了电脑上的文件）→ 照 Obsidian 的办法整份存（saveData）
  //   正在新阅读器里拖动页面（pvGrabbing）→ 这次先不存，松手后再存（存设置要把整份设置变成文字，拖动时做会卡一下）
  //   排队存：上一次存还没写完时又调了 save → 这一次等上一次写完再写（存的是那时候最新的设置）
  //     不排队的话，两次会同时写同一个 data.json.tmp：先写完的那次把它改名拿走，后一次改名时找不到文件（ENOENT），
  //     而且 data.json 最后可能是旧的那一份。例：刚启用插件时连着存了好几次设置
  save() {
    if (this.saveBlocked) return Promise.resolve();
    if (this.pvGrabbing) { this.deferGrab('save', () => this.save()); return Promise.resolve(); }
    const run = () => this.saveNow();
    this.saveQueue = (this.saveQueue || Promise.resolve()).then(run, run);
    return this.saveQueue;
  }

  // 真正写文件（只由 save 排队调用）
  async saveNow() {
    if (this.saveBlocked) return;
    const fs = this.nodeFs();
    const file = this.dataPath();
    if (!fs || !file) return this.saveData(this.settings);
    const writeAtomic = async (path, text) => {
      await fs.promises.writeFile(`${path}.tmp`, text, 'utf8');
      await fs.promises.rename(`${path}.tmp`, path);
    };
    try {
      const big = {}, small = Object.assign({}, this.settings);
      for (const k of BIG_SETTING_KEYS) { big[k] = this.settings[k]; delete small[k]; }
      const bigText = JSON.stringify(big);
      if (bigText !== this._bigText) { await writeAtomic(`${file}.order`, bigText); this._bigText = bigText; }
      await writeAtomic(file, JSON.stringify(small, null, 2));
    } catch (e) {
      console.warn('[onenote-layout] 存设置：写文件失败，改用 Obsidian 的办法整份存', e);
      this._bigText = null;
      return this.saveData(this.settings);
    }
  }

  // 电脑上的 fs（Node 的读写文件）：桌面版才有；手机上是 null
  nodeFs() { try { return Platform.isDesktopApp ? require('fs') : null; } catch (e) { return null; } }

  // 插件目录里 data.json 在电脑上的完整路径；拿不到（不是桌面版）→ null
  dataPath() {
    const ad = this.app.vault.adapter;
    if (!ad || typeof ad.getFullPath !== 'function') return null;
    return ad.getFullPath(`${this.manifest.dir}/data.json`);
  }

  // 存设置，但等 0.4 秒：这 0.4 秒里又要存 → 只存一次
  saveSoon() { if (this._saveSoonT) return; this._saveSoonT = window.setTimeout(() => { this._saveSoonT = 0; this.save(); }, 400); }

  root() {
    const p = (this.settings.rootPath || '').trim();
    if (!p) return this.app.vault.getRoot();
    const f = this.app.vault.getAbstractFileByPath(normalizePath(p));
    return f instanceof TFolder ? f : null;
  }

  // 这个笔记本是不是 Game Life 用的：主页新建项目、日程、随记放的文件夹，以前今日完成白板放的文件夹（每日总结），和项目归档的笔记本，在它里面（或者就是它）→ 是
  // 例：设置里"新建的项目放在"是"项目" → 笔记本"项目"是 Game Life 的；"Anki同步"不是
  isGameNotebook(nb) {
    const g = this.gameConfig();
    const dirs = [g.board.folder, g.cal.folder, g.murmur.folder || '随记', g.summary.folder || '每日总结', this.gameArchivePath()]
      .filter(Boolean).map((d) => normalizePath(d));
    return dirs.some((d) => d === nb.path || d.startsWith(nb.path + '/'));
  }

  // 在左栏 container 里画计时卡片（drawFocusCard 和主页用的是同一个）；卡片在桌面上 → 只画一行字和"放回主页"
  // 左栏比卡片窄时整张卡片按比例缩小：左栏宽度变了就重新算
  async drawNavFocus(container) {
    const fw = this.settings.focusWin;
    const id = this._navFocusId = (this._navFocusId || 0) + 1;
    const box = createDiv('onl-nav-focus-inner');
    // 卡片拖到桌面以后左栏这张也留着：两张用的是同一份计时记录（settings.focusRun），每秒一起更新
    {
      const ctx = Object.create(GameView.prototype);
      ctx.plugin = this; ctx.app = this.app; ctx.renderId = 1000 + id;
      ctx.render = () => this.drawNavFocus(container);
      await GameView.prototype.drawFocusCard.call(ctx, box.createDiv('onl-focus'));
    }
    if (id !== this._navFocusId) return;
    container.empty();
    container.appendChild(box);
    // 缩放比例 = 左栏能放卡片的宽度 ÷ 卡片的宽度（收起 280、展开 306）；左栏宽度变了、卡片展开收起了都重新算
    const fit = () => {
      const card = container.querySelector('.onl-fp');
      const cw = card && card.dataset.expanded === 'true' ? 306 : 280;
      container.style.setProperty('--onl-navzoom', String(Math.min(1, (container.clientWidth - 8) / cw)));
    };
    fit();
    if (!container.onlObserved) { container.onlObserved = true; new ResizeObserver(() => requestAnimationFrame(fit)).observe(container); }
    const card = container.querySelector('.onl-fp');
    if (card) new MutationObserver(fit).observe(card, { attributes: true, attributeFilter: ['data-expanded'] });
  }

  // 点左栏"Game Life"那一行
  // 现在左栏是 Game Life 那边、中间开着 Game Life 主页吗？
  //   是 → 回到正式笔记：打开上次看的那一页；没有记录 → 打开第一个正式笔记本的第一个分区
  //   否 → 打开 Game Life 主页，左栏换到 Game Life 那边
  async clickGameLife() {
    if (this.settings.navMode === 'game' && this.onGameLife()) { await this.openNavTab('notes'); return; }
    this.setNavMode('game');
    await this.openOverview();
  }

  // 分区的颜色：第一次见到的分区按顺序分一个颜色并记下来
  //   记着的不是调色板里的第几种（没记过、或者是坏数据：字符串、空、负数）→ 按现有颜色个数轮一个新的记上
  //   例：colors['笔记本/书/第1章'] 是 '#ff0000'（不是第几种）→ 重新分一个，不会画不出来、也不会让左栏整个画不出来
  color(section) {
    let i = this.settings.colors[section.path];
    if (!Number.isInteger(i) || i < 0) {
      i = Object.keys(this.settings.colors).length % PALETTE.length;
      this.settings.colors[section.path] = i;
      this.saveSoon();
    }
    return PALETTE[i % PALETTE.length];
  }

  // 在 parentPath 这个文件夹里找一个还没被占用的名字
  // 例：已有 "新分区 1" 和 "新分区 2" → 返回 "新分区 3"；"无标题页" 被占用 → 返回 "无标题页 2"
  freeName(parentPath, base, ext, startAt) {
    const prefix = parentPath === '/' ? '' : parentPath + '/';
    const taken = (name) => this.app.vault.getAbstractFileByPath(normalizePath(prefix + name + ext));
    if (startAt === undefined && !taken(base)) return base;
    for (let n = startAt || 2; ; n++) if (!taken(`${base} ${n}`)) return `${base} ${n}`;
  }

  // 打开插件自己的 Game Life 主页
  // 已经开着了吗？
  //   开着 → 切到那个窗口
  //   没开 → 在最近用过的那个窗口里打开（和点一页一样，原来那一页被换掉）
  async openGameLife() {
    const ws = this.app.workspace;
    this.clearReaderPdf();
    // 主页只放在 Obsidian 主窗口里：已经跑进桌面小窗（便笺、日程小窗）的主页先关掉，再在主窗口里打开
    // 例：上次主页被放进了便笺小窗 → 这次点 Game Life：小窗里那个关掉，主窗口中间打开主页
    const all = ws.getLeavesOfType(GAME_VIEW);
    const inMain = all.find((l) => l.getRoot() === ws.rootSplit);
    for (const l of all) if (l !== inMain) l.detach();
    if (inMain) { ws.setActiveLeaf(inMain, { focus: true }); this.refresh(); return; }
    const leaf = this.mainLeaf();
    await leaf.setViewState({ type: GAME_VIEW, active: true });
    ws.setActiveLeaf(leaf, { focus: true });
    this.refresh();
  }

  //   主页卡片的浮动笔记窗口（modalLeaf）借用的那个标签页不算：它藏在弹窗里，东西开进去会跟着弹窗一起关掉
  //   主窗口中间一个能用的标签页都没有（只在 Obsidian 刚启动、布局还没摆好时才会这样）→ 新建一个
  //     放进中间已有的标签组里；连标签组都没有 → 只能直接挂在中间分栏下，布局摆好后 repairMainTabs 会给它补上标签组
  mainLeaf() {
    const ws = this.app.workspace;
    const ok = (l) => l && l !== this.modalLeaf && l.getRoot() === ws.rootSplit;
    let leaf = ws.getMostRecentLeaf(ws.rootSplit);
    if (!ok(leaf)) { leaf = null; ws.iterateRootLeaves((l) => { if (!leaf && ok(l)) leaf = l; }); }
    if (ok(leaf)) return leaf;
    let tabs = null;
    const stack = [ws.rootSplit];
    while (stack.length && !tabs) {
      const n = stack.shift();
      for (const c of n.children || []) {
        if (c.type === 'tabs' && !(c.containerEl && c.containerEl.hasClass('onl-modal-host'))) { tabs = c; break; }
        if (c.children) stack.push(c);
      }
    }
    return tabs ? ws.createLeafInParent(tabs, tabs.children.length) : ws.createLeafInParent(ws.rootSplit, 0);
  }

  // Game Life 主页的设置：settings.game 里四块各一份（heat 热力图、nums 数字、cal 日程日历、board 项目看板）
  // 旧版本（1.3.0）的设置是一层平铺的，第一次读到时搬进新的四块里，你改过的分组名不会丢
  gameConfig() {
    const g = this.settings.game || {};
    // 已经是新的几块了 → 每块里缺的项（以后版本新加的）用默认值补上
    if (g.board && g.cal && g.heat && g.nums) {
      // 以前的设置里没有"这个月过了""这周过了"（periodV 还没记过）→ 在最后补上这两个方块，只补一次
      // 要在下面补默认值之前看：补默认值时 periodV 会被填成 1
      // 以前的横幅（heroV 还没记过）→ 标题换到图上左边，横幅拖过的高度也清掉，用新的默认高度；只换一次
      // 白噪音以前的三种（白、粉、棕）换成听得懂的名字：粉 → 风，棕 → 瀑，白 → 不放
      if (g.focus && ({ white: 1, pink: 1, brown: 1 })[g.focus.noise]) g.focus.noise = { white: '', pink: 'wind', brown: 'falls' }[g.focus.noise];
      // 以前只能选一种声音（noise 是一个字符串）→ 换成可以叠加的列表 noises
      if (g.focus && !Array.isArray(g.focus.noises)) { g.focus.noises = g.focus.noise ? [g.focus.noise] : []; delete g.focus.noise; }
      // 以前标题写成"下午好"这种问候语的 → 第一次读到时把"按时间问候"打开（greet 还没记过才这样做）
      if (g.banner && g.banner.greet === undefined) g.banner.greet = /^(早上好|上午好|中午好|下午好|晚上好)/.test(g.banner.title || '');
      // 专注这一块换成了 Forest 那样的云台（isleV 还没记过）→ 以前拖出来的固定高度清掉，按内容自动撑开；只清一次
      if (g.focus && !g.focus.isleV) { if (g.layout && g.layout.focus) delete g.layout.focus.h; g.focus.isleV = 1; }
      if (g.banner && g.banner.heroV === undefined) { g.banner.textPos = 'hero'; if (g.layout) delete g.layout.banner; }
      if (g.nums.periodV === undefined) {
        for (const kind of ['month', 'week']) {
          if (!g.nums.tiles.some((t) => t.kind === kind)) g.nums.tiles.push(JSON.parse(JSON.stringify(GAME_DEFAULTS.nums.tiles.find((t) => t.kind === kind))));
        }
      }
      for (const k of Object.keys(GAME_DEFAULTS)) {
        if (!g[k]) { g[k] = JSON.parse(JSON.stringify(GAME_DEFAULTS[k])); continue; } // 整块都没有（比如新加的横幅）→ 整块用默认值
        for (const [kk, vv] of Object.entries(GAME_DEFAULTS[k])) if (g[k][kk] === undefined) g[k][kk] = JSON.parse(JSON.stringify(vv));
      }
      // 每一块拖出来的宽和高：块的名字 → { w: 宽多少像素, h: 高多少像素 }；没拖过的没有记
      if (!g.layout) g.layout = {};
      // 每天编辑了几次：'2026-11-09' → 12；heatLogStart 是开始记的那一天（装上这一版的那天），这天以前没有记录
      if (!g.heatLog) g.heatLog = {};
      if (!g.heatLogStart) g.heatLogStart = moment().format('YYYY-MM-DD');
      return g;
    }
    const old = g;
    const d = JSON.parse(JSON.stringify(GAME_DEFAULTS));
    if (old.tag) { d.board.tag = old.tag; d.nums.tiles.forEach((t) => { if (!GAME_PERIODS[t.kind]) t.tag = old.tag; }); }
    if (old.statusProp) d.board.prop = old.statusProp;
    if (old.dateProp) { d.board.dateProp = old.dateProp; d.heat.dateProp = old.dateProp; }
    if (old.heatTag !== undefined) d.heat.tag = old.heatTag;
    if (old.heatTitle) d.heat.title = old.heatTitle;
    if (old.newFolder) d.board.folder = old.newFolder;
    if (old.doneValue) d.board.doneValue = old.doneValue;
    if (Array.isArray(old.groups)) {
      d.board.groups = old.groups.map((name) => ({ name, color: (d.board.groups.find((x) => x.name === name) || {}).color || gameAutoColor(name) }));
    }
    if (old.collapsed) d.board.collapsed = old.collapsed;
    this.settings.game = d;
    this.save();
    return d;
  }

  // 过 300 毫秒重画开着的 Game Life 主页；这 300 毫秒里又有变化 → 从头再等 300 毫秒（连着改很多次只画一次）
  // 正在拖卡片 → 先不画，等放下以后再画
  renderGameSoon() {
    clearTimeout(this._gameTimer);
    this._gameTimer = setTimeout(() => {
      if (this.gameDragging) { this.renderGameSoon(); return; }
      this.refreshNavExtras();
      // 每个 Game Life 主页、单独一天的小窗口：现在看得见吗？
      //   看得见 → 马上重画
      //   看不见（被别的标签页盖住、在没打开的那一栏里）→ 先不画，记一个 _stale；等它露出来再画（见 renderStaleGame）
      // 例：主页开在后台标签页、你在另一篇笔记里打字 → 主页不重画；切回主页那一下重画一次
      [GAME_VIEW, GAME_DAY_VIEW, FOCUS_VIEW].forEach((t) => this.app.workspace.getLeavesOfType(t).forEach((l) => {
        if (!l.view.render) return;
        if (l.view.containerEl.isShown()) { l.view._stale = false; l.view.render(); } else l.view._stale = true;
      }));
    }, 300);
  }

  // 切标签页、换布局以后：之前因为看不见而没重画的主页（_stale）现在露出来了 → 重画一次
  renderStaleGame() {
    [GAME_VIEW, GAME_DAY_VIEW, FOCUS_VIEW].forEach((t) => this.app.workspace.getLeavesOfType(t).forEach((l) => {
      if (l.view._stale && l.view.render && l.view.containerEl.isShown()) { l.view._stale = false; l.view.render(); }
    }));
  }

  // 现在中间是不是 Game Life 主页（或者主页上打开的浮动窗口）；是 → 右栏显示随记，不是 → 右栏照常列页
  // 只看主窗口中间最近用过的那个窗口：点了桌面小窗口（单独一篇笔记、单独一天）时，主窗口右栏不跟着换
  onGameLife() {
    const leaf = this.app.workspace.getMostRecentLeaf(this.app.workspace.rootSplit);
    return !!leaf && (leaf === this.modalLeaf || (leaf.view && leaf.view.getViewType() === GAME_VIEW));
  }

  // 所有随记：随记文件夹（含子文件夹）里的 .md 文件，按 murmur.order 里记的顺序排；
  // order 里没有的（比如在别处新建的）排在最前面，它们之间新的在前
  murmurFiles() {
    const m = this.gameConfig().murmur;
    const dir = normalizePath(m.folder || '随记') + '/';
    const files = this.app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(dir));
    const at = new Map(m.order.map((x, i) => [x, i]));
    const fresh = files.filter((f) => !at.has(f.path)).sort((a, b) => b.stat.ctime - a.stat.ctime);
    const known = files.filter((f) => at.has(f.path)).sort((a, b) => at.get(a.path) - at.get(b.path));
    return fresh.concat(known);
  }

  // 记一条随记：在随记文件夹里新建一篇，笔记名是 title（没写标题 → 用现在的时间，比如"2026-11-09 1130"），
  // 正文是 text，属性写上分类（cat 空 → 不写，就是未分类）和 createTime；放在顺序的最前面
  // extra：另外要写进属性的（写字间记录时带上当时的天气和灯光，比如 { 天气: '雨', 灯光: '柔光' }）
  async newMurmur(title, text, cat, extra) {
    this.sound.play('paperRustle', { vol: 0.5 });
    const m = this.gameConfig().murmur;
    const name = (title || moment().format('YYYY-MM-DD HHmm')).replace(/[\\/:*?"<>|#^[\]]/g, ' ').trim();
    const lines = ['---'];
    if (cat) lines.push(`${m.prop}: ${cat}`);
    lines.push(`createTime: ${moment().format('YYYY-MM-DDTHH:mm:ss')}`);
    for (const [k, v] of Object.entries(extra || {})) lines.push(`${k}: ${v}`);
    lines.push('---', '', text || '');
    const f = await this.createGameNote(m.folder || '随记', name, lines.join('\n'));
    m.order = [f.path].concat(m.order.filter((x) => x !== f.path));
    await this.save();
    this.renderMurmurSoon();
    return f;
  }

  // 拖一篇随记：分类换成 cat（空 = 未分类）；
  // target 是另一篇随记的路径 → 放到它前面（after 为 false）或后面（after 为 true）；target 是 null → 放到这一类的最前面
  async moveMurmur(file, cat, target, after) {
    const m = this.gameConfig().murmur;
    await this.app.fileManager.processFrontMatter(file, (fm) => { if (cat) fm[m.prop] = cat; else delete fm[m.prop]; });
    const order = this.murmurFiles().map((f) => f.path).filter((x) => x !== file.path);
    let at;
    if (target) at = order.indexOf(target) + (after ? 1 : 0);
    else {
      // 这一类最前面：第一篇属于这一类的随记的位置（这一类还没有 → 最前面）
      const first = this.murmurFiles().find((f) => f.path !== file.path && String(gameFm(this.app, f)[m.prop] ?? '') === cat);
      at = first ? order.indexOf(first.path) : 0;
    }
    order.splice(Math.max(0, at), 0, file.path);
    m.order = order;
    await this.save();
    this.renderMurmurSoon();
  }

  // 过一会儿重画右栏的随记（只在中间是 Game Life 时）
  renderMurmurSoon() {
    clearTimeout(this._murmurTimer);
    this._murmurTimer = setTimeout(() => {
      if (this.gameDragging) { this.renderMurmurSoon(); return; }
      // 左栏的随记（Game Life 那边才有）
      for (const leaf of this.app.workspace.getLeavesOfType(NAV_VIEW)) {
        const box = leaf.view.contentEl.querySelector('.onl-nav-murmur');
        if (box && box.onlCtx && !(document.activeElement && document.activeElement.closest && document.activeElement.closest('.onl-nav-murmur .onl-murmur-form'))) drawMurmur(box.onlCtx, box);
      }
      if (!this.onGameLife()) return;
      // 正在写随记（光标在标题或内容框里）→ 先不重画，免得光标跳走；过一会儿再看
      const a = document.activeElement;
      if (a && a.closest && a.closest('.onl-murmur-form')) { this.renderMurmurSoon(); return; }
    }, 300);
  }

  // 随记分类标题右键：改名（这一类所有随记的分类一起改）、颜色、上移、下移、删除（这一类的随记回到未分类，笔记不删）
  murmurGroupMenu(e, name, items, view) {
    e.preventDefault(); e.stopPropagation();
    const m = this.gameConfig().murmur;
    const menu = new Menu();
    const redraw = async () => { await this.save(); view.render(true); };
    menu.addItem((i) => i.setTitle('在这一类记一条').setIcon('plus').onClick(() => {
      m.last = name; this.save(); view.render(true);
      setTimeout(() => { const t = view.contentEl.querySelector('.onl-murmur-title'); if (t) t.focus(); }, 50);
    }));
    if (name) {
      menu.addItem((i) => i.setTitle('重命名…').setIcon('pencil').onClick(() => new NameModal(this.app, `把分类"${name}"改名（${items.length} 条随记一起改）`, name, async (nn) => {
        if (nn === name) return;
        for (const f of items) await this.app.fileManager.processFrontMatter(f, (fm) => { fm[m.prop] = nn; });
        const g = m.groups.find((x) => x.name === name);
        if (g) g.name = nn; else m.groups.push({ name: nn, color: gameAutoColor(nn) });
        await redraw();
      }).open()));
      let g = m.groups.find((x) => x.name === name);
      this.addSubmenu(menu, '颜色', 'palette', e, (sub) => {
        GAME_COLORS.forEach((c) => sub.addItem((i) => {
          i.setTitle(c.name).setChecked(!!g && g.color === c.hex).onClick(async () => { if (!g) { g = { name, color: c.hex }; m.groups.push(g); } g.color = c.hex; await redraw(); });
          const dot = i.dom.querySelector('.menu-item-icon');
          if (dot) dot.innerHTML = `<span class="onl-menu-dot" style="background:${c.hex}"></span>`;
        }));
      });
      const at = m.groups.findIndex((x) => x.name === name);
      if (at > 0) menu.addItem((i) => i.setTitle('上移').setIcon('arrow-up').onClick(async () => { const [x] = m.groups.splice(at, 1); m.groups.splice(at - 1, 0, x); await redraw(); }));
      if (at >= 0 && at < m.groups.length - 1) menu.addItem((i) => i.setTitle('下移').setIcon('arrow-down').onClick(async () => { const [x] = m.groups.splice(at, 1); m.groups.splice(at + 1, 0, x); await redraw(); }));
      menu.addSeparator();
      menu.addItem((i) => {
        i.setTitle('删除分类').setIcon('trash').onClick(async () => {
          for (const f of items) await this.app.fileManager.processFrontMatter(f, (fm) => { delete fm[m.prop]; });
          m.groups = m.groups.filter((x) => x.name !== name);
          await redraw();
          new Notice(`已删除分类"${name}"，${items.length} 条随记回到"未分类"`);
        });
        if (i.setWarning) i.setWarning(true);
      });
    }
    menu.showAtMouseEvent(e);
  }

  // 随记卡片右键：打开、在新标签页打开、在桌面小窗口里打开、移到分类、改名、在文件列表中显示、删除
  murmurCardMenu(e, f, view) {
    e.preventDefault(); e.stopPropagation();
    const m = this.gameConfig().murmur;
    const cur = String(gameFm(this.app, f)[m.prop] ?? '');
    const menu = new Menu();
    menu.addItem((i) => i.setTitle('打开').setIcon('file-text').onClick(() => new GameNoteModal(this, f).open()));
    menu.addItem((i) => i.setTitle('在新标签页中打开').setIcon('file-plus').onClick(() => this.app.workspace.getLeaf('tab').openFile(f)));
    menu.addItem((i) => i.setTitle('在桌面小窗口里打开').setIcon('picture-in-picture-2').onClick(() => this.openDesktopCard(f)));
    this.addSubmenu(menu, '移到分类', 'tag', e, (sub) => {
      m.groups.forEach((g) => sub.addItem((i) => i.setTitle(g.name).setChecked(cur === g.name).onClick(() => this.moveMurmur(f, g.name, null, false))));
      sub.addItem((i) => i.setTitle('未分类').setChecked(cur === '').onClick(() => this.moveMurmur(f, '', null, false)));
    });
    menu.addItem((i) => i.setTitle('重命名…').setIcon('pencil').onClick(() => this.rename(f)));
    menu.addSeparator();
    this.addRevealItems(menu, f);
    menu.addItem((i) => { i.setTitle('删除').setIcon('trash').onClick(() => this.remove(f, '随记')); if (i.setWarning) i.setWarning(true); });
    menu.showAtMouseEvent(e);
  }

  // 记一次编辑：笔记库里一篇 .md 文件被改动并保存时调用（vault 的 modify 事件）
  // 这篇笔记带着热力图设置里的标签吗（没设标签 → 都算）？
  //   不带 → 不记
  //   带 → 这篇笔记上一次被记下离现在不到 10 分钟 → 不记（打字时 Obsidian 每隔几秒自动保存一次，连着写算一次编辑）
  //        超过 10 分钟或者没记过 → 今天的编辑次数 +1
  // 例：9:00 开始写 A，一直写到 9:20（期间保存了几十次）→ 记 9:00、9:10、9:20 各一次，共 3 次
  //     9:05 顺手改了一下 B → B 记 1 次
  logGameEdit(file) {
    if (!(file instanceof TFile) || file.extension !== 'md') return;
    if (this._quiet && this._quiet.has(file.path)) return; // 插件自己改的属性（比如写进头图）不算编辑
    const g = this.gameConfig();
    if (!gameHasTag(this.app, file, g.heat.tag)) return;
    const now = Date.now();
    this._lastEdit = this._lastEdit || {};
    if (now - (this._lastEdit[file.path] || 0) < 10 * 60 * 1000) return;
    this._lastEdit[file.path] = now;
    const k = moment().format('YYYY-MM-DD');
    g.heatLog[k] = (g.heatLog[k] || 0) + 1;
    clearTimeout(this._logTimer);
    this._logTimer = setTimeout(() => this.save(), 5000);
  }

  // 横幅今天用哪张图；返回 { src: 图的地址, credit: 摄影师名字, link: 摄影师主页, page: 这张图在 Unsplash 上的页面 }，
  // 取不到时返回 { error: 原因 }
  // 横幅设置里的 source 是什么？
  //   'image' → 设置里填的那张：https 开头就直接用，不然当成库里的图片路径
  //   'folder' → 文件夹里的图片按名字排好，今天用第 (从 1970-01-01 起的第几天 + 手动换过几次) 张，转一圈再从头开始
  //   'unsplash' → 今天已经取过、关键词也没改 → 用存着的那张（同一天打开多少次都是同一张，一天只问 Unsplash 一次）
  //                没取过 → 问 Unsplash 要一张横的随机图（按关键词），存下来；没填 Access Key 或者网络不通 → 返回原因，昨天那张还在的话先用昨天那张
  async gameBannerImage(force) {
    const bn = this.gameConfig().banner;
    const today = moment().format('YYYY-MM-DD');
    const imgExt = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif'];
    if (bn.source === 'image') {
      if (!bn.image) return { error: '右键横幅 → 编辑…，填一张图片' };
      if (/^https?:\/\//.test(bn.image)) return { src: bn.image };
      const f = this.app.vault.getAbstractFileByPath(normalizePath(bn.image));
      return f instanceof TFile ? { src: this.app.vault.getResourcePath(f) } : { error: `找不到图片"${bn.image}"` };
    }
    if (bn.source === 'folder') {
      const dir = this.app.vault.getAbstractFileByPath(normalizePath(bn.folder || '/'));
      if (!bn.folder || !(dir instanceof TFolder)) return { error: '右键横幅 → 编辑…，选一个图片文件夹' };
      const pics = dir.children.filter((f) => f instanceof TFile && imgExt.includes(f.extension.toLowerCase())).sort(byName);
      if (!pics.length) return { error: `文件夹"${bn.folder}"里没有图片` };
      const day = Math.floor(moment().startOf('day').valueOf() / 86400000);
      return { src: this.app.vault.getResourcePath(pics[(day + (bn.shift || 0)) % pics.length]) };
    }
    if (!force && bn.today && bn.today.date === today && bn.today.query === bn.query) return bn.today;
    if (!bn.key) return { error: '右键横幅 → 编辑…，填 Unsplash 的 Access Key' };
    // 正在问 Unsplash 的时候又要一次（比如连着重画了两次）→ 等同一次的结果，不再多问
    if (!this._bannerJob) {
      this._bannerJob = (async () => {
        try {
          const q = bn.query ? `&query=${encodeURIComponent(bn.query)}` : '';
          const res = await requestUrl({
            url: `https://api.unsplash.com/photos/random?orientation=landscape&content_filter=high${q}`,
            headers: { Authorization: `Client-ID ${bn.key}`, 'Accept-Version': 'v1' },
          });
          const j = res.json;
          const raw = j.urls.raw;
          bn.today = {
            date: today, query: bn.query,
            src: `${raw}${raw.includes('?') ? '&' : '?'}w=2400&q=80&fm=jpg&fit=crop`,
            credit: (j.user && j.user.name) || '', link: (j.user && j.user.links && j.user.links.html) || 'https://unsplash.com',
            page: (j.links && j.links.html) || '',
          };
          await this.save();
          return bn.today;
        } catch (e) {
          const why = e && e.status === 401 ? 'Access Key 不对' : e && e.status === 403 ? '这一小时问 Unsplash 的次数用完了，过一会儿再试'
            : e && e.status === 404 ? `Unsplash 上没有"${bn.query}"的图，换个关键词` : '连不上 Unsplash';
          return bn.today ? Object.assign({}, bn.today, { stale: why }) : { error: `取图失败：${why}` };
        } finally { this._bannerJob = null; }
      })();
    }
    return this._bannerJob;
  }

  // 在一个单独的小窗口里打开 file：420×560，像一张卡片，可以拖到桌面任何地方，和 Obsidian 主窗口分开
  // x、y 是小窗口左上角在屏幕上的位置（从 Game Life 把卡片拖出窗口时，就是松手的地方）；不给 → 让 Obsidian 自己放
  // 这台电脑上开不了单独窗口（手机、平板）→ 在新标签页打开
  async openDesktopCard(file, x, y) {
    if (!Platform.isDesktopApp || !this.app.workspace.openPopoutLeaf) { await this.app.workspace.getLeaf('tab').openFile(file); return; }
    // 这篇笔记的卡片以前调过大小 → 用记下的大小
    // 没调过 → Windows：屏幕上 222×482 像素；Electron 的窗口大小不是屏幕像素，要除以这块屏幕的缩放（Windows 缩放 125% → 178×386）
    //          Mac：222×482（Mac 的窗口大小本来就按"点"算，Retina 屏也不除以 2，和 Game Life 拖出来的便笺一样大）
    const remote = window.electron.remote;
    const scale = Platform.isMacOS ? 1 : (typeof x === 'number' && typeof y === 'number' ? remote.screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }) : remote.screen.getPrimaryDisplay()).scaleFactor;
    let size = this.settings.stickySizes[file.path] || { width: Math.round(222 / scale), height: Math.round(482 / scale) };
    // 以前记下的大小比屏幕能放窗口的区域还大（以前被 WindowTabs 撑大时记下的）→ 不用它，换回默认大小，并且忘掉它
    const area = (typeof x === 'number' && typeof y === 'number' ? remote.screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }) : remote.screen.getPrimaryDisplay()).workArea;
    if (size.width > area.width * 0.9 || size.height > area.height * 0.95) {
      size = { width: Math.round(222 / scale), height: Math.round(482 / scale) };
      delete this.settings.stickySizes[file.path];
      this.saveSoon();
    }
    const data = { size };
    if (typeof x === 'number' && typeof y === 'number') { data.x = Math.max(0, Math.round(x)); data.y = Math.max(0, Math.round(y)); }
    const leaf = this.app.workspace.openPopoutLeaf(data);
    // Obsidian 开窗口时不一定用传进去的大小，宽度小于 300、高度小于 200 还会改大 → 窗口显示出来之前再设一次
    // openSize 记下这个大小：窗口因此变大变小时不算你调的，不写进 settings.stickySizes
    const win = leaf.getContainer().win;
    win.onlOpenSize = size;
    win.electronWindow.setSize(size.width, size.height);
    await leaf.openFile(file);
  }

  // 在一个单独的小窗口里看 day 这一天的日程（GameDayView）：300×560，可以放在桌面任何地方
  // x、y 是小窗口左上角在屏幕上的位置（从日历把那一天拖出窗口时，就是松手的地方）；不给 → 让 Obsidian 自己放
  // 这台电脑上开不了单独窗口（手机、平板）→ 在新标签页打开
  async openDesktopDay(day, x, y) {
    const state = { type: GAME_DAY_VIEW, state: { date: moment(day).format('YYYY-MM-DD') }, active: true };
    if (!Platform.isDesktopApp || !this.app.workspace.openPopoutLeaf) { await this.app.workspace.getLeaf('tab').setViewState(state); return; }
    const data = { size: { width: 300, height: 560 } };
    if (typeof x === 'number' && typeof y === 'number') { data.x = Math.max(0, Math.round(x)); data.y = Math.max(0, Math.round(y)); }
    await this.app.workspace.openPopoutLeaf(data).setViewState(state);
  }

  // 右键横幅或笔记头图"另存这张图"：把 src（https 开头的图片地址）下载下来，存进横幅设置里的 saveFolder（默认"头图收藏"，没有就新建）
  // 文件名：摄影师名字 - Unsplash 今天的日期.jpg（没有摄影师名字 → 头图 今天的日期时间.jpg）；同名已经有了 → 后面加编号
  // 例：Hendrik Cornelissen 拍的、2026-11-09 另存 → 头图收藏/Hendrik Cornelissen - Unsplash 2026-11-09.jpg
  // 存好以后：横幅的"图从哪里来"选"每天从我的文件夹换一张"、文件夹选它，就能每天轮流用你存下的这些图
  async saveCoverImage(src, credit) {
    const bn = this.gameConfig().banner;
    const dir = normalizePath((bn.saveFolder || '头图收藏').trim() || '头图收藏');
    try {
      const res = await requestUrl({ url: src });
      const type = (res.headers['content-type'] || res.headers['Content-Type'] || '').toLowerCase();
      const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
      let cur = '';
      for (const part of dir.split('/')) {
        cur = cur ? `${cur}/${part}` : part;
        if (!this.app.vault.getAbstractFileByPath(cur)) await this.app.vault.createFolder(cur);
      }
      const base = (credit ? `${credit} - Unsplash ${moment().format('YYYY-MM-DD')}` : `头图 ${moment().format('YYYY-MM-DD HHmm')}`).replace(/[\\/:*?"<>|#^[\]]/g, ' ').trim();
      const name = this.freeName(dir, base, '.' + ext);
      await this.app.vault.createBinary(`${dir}/${name}.${ext}`, res.arrayBuffer);
      new Notice(`已另存到"${dir}/${name}.${ext}"`);
    } catch (e) {
      new Notice(`另存失败：${(e && e.message) || e}`);
    }
  }

  // 右键横幅"换一张"：Unsplash → 马上再要一张；文件夹 → 换成下一张；一直用同一张 → 没有别的可换
  async nextGameBanner() {
    const bn = this.gameConfig().banner;
    if (bn.source === 'folder') { bn.shift = (bn.shift || 0) + 1; await this.save(); }
    else if (bn.source === 'unsplash') {
      const r = await this.gameBannerImage(true);
      if (r && (r.error || r.stale)) new Notice(r.error || `取图失败：${r.stale}`);
    } else new Notice('现在设的是"一直用同一张"，右键 → 编辑… 可以换成每天自动换');
    this.renderGameSoon();
  }

  // 勾或取消勾 file 第 line 行的任务：把这一行里的 [ ] 换成 [x]，或者反过来
  // 例：第 3 行 "- [ ] 你好" → "- [x] 你好"
  async toggleGameTask(file, line) {
    await this.app.vault.process(file, (data) => {
      const lines = data.split('\n');
      const l = lines[line];
      if (l === undefined) return data;
      lines[line] = l.replace(/\[( |x|X)\]/, (m, c) => (c === ' ' ? '[x]' : '[ ]'));
      return lines.join('\n');
    });
  }

  // 日程日历：卡片拖到 day 这一天 → 日程笔记的日期属性换成 day
  // 原来的值带着几点几分吗？
  //   带着 → 换成 day 的同一时刻（例：2026-11-12T09:30:00 拖到 14 号 → 2026-11-14T09:30:00）
  //   只有日期 → 换成 day 的日期（例：2026-11-12 → 2026-11-14）
  async moveGameDate(file, day) {
    const cal = this.gameConfig().cal;
    await this.app.fileManager.processFrontMatter(file, (fm) => {
      const raw = fm[cal.dateProp] ? String(fm[cal.dateProp]) : '';
      const old = gameDate(this.app, file, cal.dateProp);
      if (old && /\d{1,2}:\d{2}/.test(raw)) fm[cal.dateProp] = day.clone().set({ hour: old.hour(), minute: old.minute(), second: old.second() }).format('YYYY-MM-DDTHH:mm:ss');
      else fm[cal.dateProp] = day.format('YYYY-MM-DD');
    });
  }

  // 日程日历和项目看板之间互相拖卡片：把笔记 file 从一边换到另一边
  //   fromTag → toTag：属性 tags 里去掉 fromTag（连同 fromTag/子标签），加上 toTag（已经有就不重复加；标签是空的就不动这一项）
  //     tags 原来是一个字符串（例：tags: project）→ 改写成列表
  //   笔记在 fromFolder 文件夹里（包括它的子文件夹）→ 搬到 toFolder 文件夹（同名的已经有了 → 名字后面加" 2"）；在别的地方 → 不搬
  //   edit(fm)：顺便改别的属性（日期、状态）
  // 例：项目/背单词.md（tags: [project]、status: DOING）拖到日历 11/12 → 日程/背单词.md（tags: [schedule]、status: DOING 还留着、date: 2026-11-12）
  async gameSwitchNote(file, fromTag, toTag, fromFolder, toFolder, edit) {
    const strip = (t) => String(t).replace(/^#/, '').toLowerCase();
    await this.app.fileManager.processFrontMatter(file, (fm) => {
      if (fromTag || toTag) {
        let tags = fm.tags === undefined || fm.tags === null ? [] : Array.isArray(fm.tags) ? fm.tags.slice() : String(fm.tags).split(/[,\s]+/).filter(Boolean);
        if (fromTag) { const w = strip(fromTag); tags = tags.filter((t) => strip(t) !== w && !strip(t).startsWith(w + '/')); }
        if (toTag && !tags.some((t) => strip(t) === strip(toTag))) tags.push(toTag.replace(/^#/, ''));
        fm.tags = tags;
      }
      edit(fm);
    });
    const from = normalizePath(fromFolder || '/'), to = normalizePath(toFolder || '/');
    if (from === '/' || from === to || !file.path.startsWith(from + '/')) return;
    if (!this.app.vault.getAbstractFileByPath(to)) await this.app.vault.createFolder(to);
    await this.app.fileManager.renameFile(file, normalizePath(`${to}/${this.freeName(to, file.basename, '.md')}.md`));
  }

  // 卡片拖进日程日历的 day 这一天：
  //   这篇笔记是项目（有项目标签、没有日程标签）→ 换成日程（见 gameSwitchNote），日期属性写成 day
  //   本来就是日程 → 只改日期（见 moveGameDate）
  async dropOnGameDay(file, day) {
    const cal = this.gameConfig().cal, b = this.gameConfig().board;
    const isProject = b.tag && gameHasTag(this.app, file, b.tag) && !(cal.tag && gameHasTag(this.app, file, cal.tag));
    if (!isProject) return this.moveGameDate(file, day);
    await this.gameSwitchNote(file, b.tag, cal.tag, b.folder, cal.folder, (fm) => { fm[cal.dateProp] = day.format('YYYY-MM-DD'); });
  }

  // 卡片拖进项目看板的 status 这一列（null 是"未分组"）：
  //   这篇笔记是日程（有日程标签、没有项目标签）→ 换成项目（见 gameSwitchNote），状态写成这一列；没有项目的日期属性（默认 createTime）→ 写成现在
  //   本来就是项目 → 只改状态（见 setGameStatus）
  async dropOnGameColumn(file, status) {
    const cal = this.gameConfig().cal, b = this.gameConfig().board;
    const isSchedule = cal.tag && gameHasTag(this.app, file, cal.tag) && !(b.tag && gameHasTag(this.app, file, b.tag));
    if (!isSchedule) return this.setGameStatus(file, status);
    await this.gameSwitchNote(file, cal.tag, b.tag, cal.folder, b.folder, (fm) => {
      if (status === null) delete fm[b.prop]; else fm[b.prop] = status;
      if (!fm[b.dateProp]) fm[b.dateProp] = moment().format('YYYY-MM-DDTHH:mm:ss');
    });
  }

  // 日程日历某一天点"＋"：输入名字 → 在日程文件夹（默认"日程"）里新建一篇笔记，
  // 属性写上 tags（日程标签，默认 schedule）和日期属性（默认 date，值是这一天），然后在浮动窗口里打开它
  // 例：在 11/12 点＋，输入"组会" → 日程/组会.md，属性 tags: [schedule]、date: 2026-11-12
  newGameEvent(day) {
    const cal = this.gameConfig().cal;
    new NameModal(this.app, `${day.format('M月D日')}的新日程`, '', async (name) => {
      const lines = ['---'];
      if (cal.tag) lines.push('tags:', `  - ${cal.tag}`);
      lines.push(`${cal.dateProp}: ${day.format('YYYY-MM-DD')}`, '---', '');
      const f = await this.createGameNote(cal.folder, name, lines.join('\n'));
      new GameNoteModal(this, f).open();
    }).open();
  }

  // 在 folder 文件夹里新建一篇叫 name 的笔记，内容是 text；文件夹不在就先建；同名的已经有了 → 名字后面加" 2"
  async createGameNote(folder, name, text) {
    const dir = normalizePath(folder || '/');
    if (dir !== '/' && !this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
    const base = dir === '/' ? '' : dir + '/';
    return this.app.vault.create(normalizePath(base + this.freeName(dir, name, '.md') + '.md'), text);
  }

  // 项目看板：卡片拖到 status 这一列 → 改笔记的分列属性（默认 status）；status 是 null（"未分组"那一列）→ 删掉这个属性
  // 拖进"算完成的那一列"（看板设置里的 doneValue，默认 DONE），并且笔记里有 doneTime 属性 → 顺便把 doneTime 记成现在
  async setGameStatus(file, status) {
    const b = this.gameConfig().board;
    await this.app.fileManager.processFrontMatter(file, (fm) => {
      if (status === null) delete fm[b.prop];
      else fm[b.prop] = status;
      if (status === b.doneValue && 'doneTime' in fm) fm.doneTime = moment().format('YYYY-MM-DDTHH:mm:ss');
    });
  }

  // 项目看板某一列里点"新建"：输入名字 → 在项目文件夹（默认 project）里新建一篇笔记，
  // 属性写上 tags（项目标签）、分列属性（这一列）、日期属性（现在），然后在浮动窗口里打开它
  // 例：在 DOING 列点新建，输入"背单词" → 项目/背单词.md，属性 tags: [project]、status: DOING、createTime: 现在
  newGameProject(status) {
    const b = this.gameConfig().board;
    new NameModal(this.app, '新项目的名字', '', async (name) => {
      const lines = ['---'];
      if (b.tag) lines.push('tags:', `  - ${b.tag}`);
      if (status !== null) lines.push(`${b.prop}: ${status}`);
      lines.push(`${b.dateProp}: ${moment().format('YYYY-MM-DDTHH:mm:ss')}`, '---', '');
      const f = await this.createGameNote(b.folder, name, lines.join('\n'));
      new GameNoteModal(this, f).open();
    }).open();
  }

  // 项目看板里把一列改名：这一列里所有笔记的分列属性一起改成新名字，看板设置里这一列的名字也改
  async renameGameGroup(name, newName, files) {
    const b = this.gameConfig().board;
    if (!newName || newName === name) return;
    for (const f of files) await this.app.fileManager.processFrontMatter(f, (fm) => { fm[b.prop] = newName; });
    const g = b.groups.find((x) => x.name === name);
    if (g) g.name = newName; else b.groups.push({ name: newName, color: gameAutoColor(newName) });
    b.groups = b.groups.filter((x, k) => b.groups.findIndex((y) => y.name === x.name) === k);
    await this.save();
    this.renderGameSoon();
  }

  // 项目看板里删掉一列：不问；这一列从看板上拿掉，这一列里笔记的分列属性被删掉（笔记本身不删），它们回到"未分组"；右上角提示一句
  async deleteGameGroup(name, files, after) {
    const b = this.gameConfig().board;
    const text = files.length
      ? `已删除分组"${name}"：这一组 ${files.length} 篇笔记回到"未分组"，笔记本身没删`
      : `已删除分组"${name}"`;
    for (const f of files) await this.app.fileManager.processFrontMatter(f, (fm) => { delete fm[b.prop]; });
    b.groups = b.groups.filter((x) => x.name !== name);
    await this.save();
    this.renderGameSoon();
    if (after) after();
    new Notice(text);
  }

  // 归档笔记本的路径：根文件夹 + 看板设置里的"归档到"（默认"项目归档"）
  // 例：根文件夹是"笔记本" → "笔记本/项目归档"；根文件夹是整个笔记库 → "项目归档"；没填 → null
  gameArchivePath() {
    const name = (this.gameConfig().board.archive || '').trim();
    const r = this.root();
    if (!name || !r) return null;
    return normalizePath(r.path === '/' ? name : `${r.path}/${name}`);
  }

  // 项目看板里归档项目：files 是要归档的项目笔记（"完成"那一列标题的归档按钮、列标题右键"归档这一列"、卡片右键"归档这个项目"都调这里）
  // 先问一句，再把 files 一篇一篇搬进归档笔记本
  // 每篇放在哪：按它完成的年、月 → 归档笔记本/年/月，比如 项目归档/2026/1月
  //   完成的年月按 doneTime 属性算；没有 doneTime → 按看板的日期属性（默认 createTime）；也没有 → 按文件最后修改的时间
  // 这些文件夹在左栏里就是：笔记本"项目归档" → 分区"2026" → 小节"1月" → 页是项目笔记；没有的文件夹先建
  // 搬的时候 Obsidian 会把别的笔记里指向它们的链接一起改好；笔记的属性不动（还是 status: DONE）
  // 每篇搬之前在哪，记在看板设置的 archivedFrom 里（右键"复原"时按它搬回去）
  // 例：neel nanda博客-系统整理，doneTime 空、createTime 2026-01-07 → 项目归档/2026/1月/neel nanda博客-系统整理.md
  // ask 为 false（卡片右键"归档这个项目"）→ 不问，直接搬，搬完提示一句搬到了哪里
  archiveGameDone(files, ask = true) {
    const b = this.gameConfig().board;
    const arch = this.gameArchivePath();
    if (!arch) { new Notice('先在项目看板的编辑窗口里填"完成的项目归档到"'); return; }
    const run = async () => {
      const ensure = async (path) => {
        let f = this.app.vault.getAbstractFileByPath(path);
        if (!f) { await this.app.vault.createFolder(path); f = this.app.vault.getAbstractFileByPath(path); }
        return f;
      };
      await ensure(arch);
      let n = 0;
      for (const f of files) {
        const d = gameDate(this.app, f, 'doneTime') || gameDate(this.app, f, b.dateProp) || moment(f.stat.mtime);
        await ensure(`${arch}/${d.year()}`);
        const folder = await ensure(`${arch}/${d.year()}/${d.month() + 1}月`);
        const from = f.path;
        const to = await this.moveInto(f, folder);
        if (to) { n++; b.archivedFrom = b.archivedFrom || {}; b.archivedFrom[to] = from; }
      }
      if (files.length === 1 && n === 1) {
        const d = gameDate(this.app, files[0], 'doneTime') || gameDate(this.app, files[0], b.dateProp) || moment(files[0].stat.mtime);
        new Notice(`已把"${files[0].basename}"归档到"${b.archive} / ${d.year()} / ${d.month() + 1}月"`);
      } else new Notice(`已归档 ${n} 个项目到"${b.archive}"`);
      await this.save();
      this.refresh();
      this.renderGameSoon();
    };
    if (!ask) { run(); return; }
    new ConfirmModal(this.app, `把这 ${files.length} 个项目按完成的月份搬进笔记本"${b.archive}"（一年一个分区、一个月一个小节）？`, run, '归档').open();
  }

  // file 在不在归档笔记本里（看板设置里"归档到"的那个文件夹）
  isGameArchived(file) {
    const arch = this.gameArchivePath();
    return !!(arch && file instanceof TFile && file.path.startsWith(arch + '/'));
  }

  // 右键"复原"：把 files（归档笔记本里的项目笔记）搬回去，回到项目看板上（属性不动，还在原来那一列，比如 DONE）
  // 搬回哪里？
  //   归档时记过原来的位置（archivedFrom）→ 搬回原来那个文件夹（文件夹已经没了就重新建）
  //   没记过（这个功能之前归档的）→ 搬进看板设置里"新建的项目放在"的文件夹（默认 project）
  // 原来的位置已经有同名笔记 → 名字后面加编号，不覆盖
  // 例：项目归档/2026/1月/neel nanda博客-系统整理.md，记着原来是 project/neel nanda博客-系统整理.md → 搬回 project/
  async restoreGameArchived(files) {
    const b = this.gameConfig().board;
    b.archivedFrom = b.archivedFrom || {};
    const ensure = async (path) => {
      const parts = normalizePath(path).split('/');
      let cur = '';
      for (const part of parts) {
        cur = cur ? `${cur}/${part}` : part;
        if (!this.app.vault.getAbstractFileByPath(cur)) await this.app.vault.createFolder(cur);
      }
      return this.app.vault.getAbstractFileByPath(normalizePath(path));
    };
    let n = 0, where = '';
    for (const f of files) {
      const from = b.archivedFrom[f.path];
      const dir = from ? from.split('/').slice(0, -1).join('/') : (b.folder || '');
      const folder = dir ? await ensure(dir) : this.app.vault.getRoot();
      // 先删记录再搬：搬的时候 Obsidian 发出改名事件，记录还在的话会被挪到搬回去的新路径上留下来
      const old = f.path;
      delete b.archivedFrom[old];
      if (await this.moveInto(f, folder)) { n++; where = dir || '笔记库根目录'; } else if (from) b.archivedFrom[old] = from;
    }
    await this.save();
    new Notice(files.length === 1 && n === 1 ? `已把"${files[0].basename}"复原到"${where}"` : `已复原 ${n} 个项目`);
    this.refresh();
    this.renderGameSoon();
  }

  // 项目看板列标题右键；name 是这一列的名字，"未分组"那一列是 null；files 是这一列里的项目笔记；view 是 Game Life 主页
  //   在这一列新建、收起/展开、归档这一列的项目；
  //   不是"未分组"时还有：改名、颜色、左移、右移、删除这一列；
  //   最后是项目看板这一块的选项
  gameGroupMenu(e, name, files, view) {
    e.preventDefault(); e.stopPropagation();
    const b = this.gameConfig().board;
    const m = new Menu();
    const redraw = async () => { await this.save(); this.renderGameSoon(); };
    const key = name === null ? '' : name;
    m.addItem((i) => i.setTitle('在这一列新建').setIcon('plus').onClick(() => this.newGameProject(name)));
    m.addItem((i) => i.setTitle(b.collapsed[key] ? '展开这一列' : '收起这一列').setIcon(b.collapsed[key] ? 'chevron-down' : 'chevron-right')
      .onClick(async () => { b.collapsed[key] = !b.collapsed[key]; await redraw(); }));
    if (files.length) m.addItem((i) => i.setTitle(`归档这一列的 ${files.length} 个项目…`).setIcon('archive').onClick(() => this.archiveGameDone(files)));
    if (name !== null) {
      m.addSeparator();
      m.addItem((i) => i.setTitle('重命名…').setIcon('pencil').onClick(() => {
        new NameModal(this.app, `把分组"${name}"改名（${files.length} 篇笔记的 ${b.prop} 一起改）`, name, (nn) => this.renameGameGroup(name, nn, files)).open();
      }));
      let g = b.groups.find((x) => x.name === name);
      this.addSubmenu(m, '颜色', 'palette', e, (sub) => {
        GAME_COLORS.forEach((c) => sub.addItem((i) => {
          i.setTitle(c.name).setChecked(!!g && g.color === c.hex).onClick(async () => {
            if (!g) { g = { name, color: c.hex }; b.groups.push(g); }
            g.color = c.hex;
            await redraw();
          });
          const dot = i.dom.querySelector('.menu-item-icon');
          if (dot) dot.innerHTML = `<span class="onl-menu-dot" style="background:${c.hex}"></span>`;
        }));
      });
      const at = b.groups.findIndex((x) => x.name === name);
      if (at > 0) m.addItem((i) => i.setTitle('左移').setIcon('arrow-left').onClick(async () => { const [x] = b.groups.splice(at, 1); b.groups.splice(at - 1, 0, x); await redraw(); }));
      if (at >= 0 && at < b.groups.length - 1) m.addItem((i) => i.setTitle('右移').setIcon('arrow-right').onClick(async () => { const [x] = b.groups.splice(at, 1); b.groups.splice(at + 1, 0, x); await redraw(); }));
      m.addItem((i) => {
        i.setTitle('删除分组').setIcon('trash').onClick(() => this.deleteGameGroup(name, files));
        if (i.setWarning) i.setWarning(true);
      });
    }
    if (view) { m.addSeparator(); view.addBlockSub(m, e, 'board'); }
    m.showAtMouseEvent(e);
  }

  // item（分区、小节文件夹，或者页）在左栏、标签栏、右栏里显示的名字
  //   它所在的笔记本勾了"显示编号"→ 编号 + 空格 + 去掉原来编号的名字，比如 "2.1 均值"
  //   没勾 → 原来的名字（页不带 .md）
  // 在 menu 里加一项带二级菜单的条目；Obsidian 支持二级菜单就直接展开，不支持就点了以后在同一位置弹出第二个菜单
  addSubmenu(menu, title, icon, evt, build) {
    menu.addItem((i) => {
      i.setTitle(title).setIcon(icon);
      if (typeof i.setSubmenu === 'function') build(i.setSubmenu());
      else i.onClick(() => { const m = new Menu(); build(m); m.showAtPosition({ x: evt.clientX, y: evt.clientY }); });
    });
  }

  // 颜色二级菜单的每一项：colors 是颜色值，names 是颜色名，map[key] 记着选的是第几个
  // 颜色子菜单：colors 每种颜色一行（前面一个色点），选中的打勾；map[key] 记选了第几个
  // custom 为 true（笔记本、书架）→ 最后多一行"自定义…"：点它弹出系统取色器，挑完把颜色（'#rrggbb'）记进 map[key]；已经是自定义色时这一行打勾、色点是这个颜色
  colorChoices(sub, colors, names, map, key, custom) {
    colors.forEach((c, idx) => sub.addItem((i) => {
      i.setTitle(names[idx]).setChecked(map[key] === idx).onClick(() => { map[key] = idx; this.save(); this.refresh(); });
      const dot = i.dom.querySelector('.menu-item-icon');
      if (dot) dot.innerHTML = `<span class="onl-menu-dot" style="background:${c}"></span>`;
    }));
    if (!custom) return;
    const cur = typeof map[key] === 'string' ? map[key] : null;
    sub.addSeparator();
    sub.addItem((i) => {
      i.setTitle('自定义…').setChecked(!!cur).onClick(() => {
        const input = document.createElement('input');
        input.type = 'color';
        input.value = cur || '#592c8e';
        input.style.cssText = 'position:fixed;left:50%;top:40%;opacity:0;width:1px;height:1px';
        document.body.appendChild(input);
        input.addEventListener('change', () => { map[key] = input.value; this.save(); this.refresh(); });
        input.addEventListener('blur', () => setTimeout(() => input.remove(), 200));
        input.click();
      });
      const dot = i.dom.querySelector('.menu-item-icon');
      if (dot) dot.innerHTML = `<span class="onl-menu-dot" style="background:${cur || 'conic-gradient(red,yellow,lime,aqua,blue,magenta,red)'}"></span>`;
    });
  }

  // ---------- 方框任务 ----------
  // 这篇笔记是项目还是日程？有日程的标签 → '日程'；有项目看板的标签 → '项目'；都没有 → ''
  taskKind(f) {
    if (!(f instanceof TFile) || f.extension !== 'md') return '';
    const g = this.gameConfig();
    if (g.cal.tag && gameHasTag(this.app, f, g.cal.tag)) return '日程';
    if (g.board.tag && gameHasTag(this.app, f, g.board.tag)) return '项目';
    return '';
  }

  // 笔记改名、搬走：专注记录里记着的路径跟着换
  renameInLogs(path, oldPath) {
    let changed = false;
    for (const s of this.settings.focusLog) {
      if (s.task && s.task.startsWith(oldPath + '::')) { s.task = path + s.task.slice(oldPath.length); changed = true; }
    }
    const f = this.gameConfig().focus;
    if (f.task && f.task.startsWith(oldPath + '::')) { f.task = path + f.task.slice(oldPath.length); changed = true; }
    if (changed) this.save();
  }

  rename(item) {
    const isFile = item instanceof TFile;
    new NameModal(this.app, '重命名', isFile ? item.basename : item.name, async (name) => {
      const parent = item.parent.path === '/' ? '' : item.parent.path + '/';
      await this.app.fileManager.renameFile(item, normalizePath(parent + name + (isFile ? '.' + item.extension : '')));
    }).open();
  }

  // 删除笔记或文件夹：不问，直接移到废纸篓 → 右上角提示"已移到废纸篓"，8 秒内点"撤销"放回原处（过了 8 秒也能在主页右上角的废纸篓里还原）
  remove(item, what) {
    const name = item.name.replace(/\.md$/, ''), path = item.path;
    (async () => {
      const r = this.app.fileManager.trashFile ? await this.app.fileManager.trashFile(item) : await this.app.vault.trash(item, true);
      if (!(r && r.to && this.app.vault.untrash)) { new Notice(`已把${what}"${name}"移到废纸篓`); return; }
      let n = null;
      const frag = createFragment((f) => {
        f.createSpan({ text: `已把"${name}"移到废纸篓　` });
        const u = f.createEl('button', { cls: 'onl-undo', text: '撤销' });
        u.onclick = async (ev) => {
          ev.stopPropagation(); if (n) n.hide();
          try { await this.app.vault.untrash(r, path); new Notice(`"${name}"放回原处了`); } catch (e) { new Notice(String(e.message || e)); }
        };
      });
      n = new Notice(frag, 8000);
    })();
  }


  async copyLink(page) {
    const from = this.app.workspace.getActiveFile();
    const link = this.app.fileManager.generateMarkdownLink(page, from ? from.path : '');
    await navigator.clipboard.writeText(link);
    new Notice(`已复制：${link}`);
  }
}
