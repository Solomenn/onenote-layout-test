// Game Life 的笔记编辑器：CodeMirror 6 + 照 Obsidian 实时预览的样子显示（ixora）
// 打包成 game-life/web/lib/editor.js（esbuild），网页里用 window.GLEditor.create(放编辑器的元素, 选项)
// 选项：doc 正文；onChange(新正文)；imageUrl(名字或路径) → 图片的网址（找不到返回 null）；
//       pasteFiles(文件列表) → 存好图片、返回要插进正文的 Markdown（例 '![[Pasted image 20261206.png]]'）；onUpAtTop() 光标在第一行按 ↑
// 显示规则（照 Obsidian 实时预览）：光标不在的那一行，# ** [ ]( ) 这些符号藏起来，只看到效果；光标移到那一行，符号露出来可以改
//   - [ ] / - [x] → 能点的方框；- 列表 → 圆点；# 标题 → 大字；> 引用 → 左边一条竖线；``` 代码 → 灰底块；[[链接]] → 链接颜色；| 表格 | → 画成表格；![[图.png]] → 图片
//   $公式$、$$公式$$ → 排好的公式（KaTeX）
// 快捷键照你 Obsidian 里的设置（settings/obsidian/hotkeys.json）：⌘B 加粗、⌘R 高亮、⌘Y 行内公式、⌘` 代码块；再加 Obsidian 默认的 ⌘I 斜体、⌘K 链接
import { EditorState, StateField, EditorSelection } from '@codemirror/state';
import { EditorView, keymap, drawSelection, ViewPlugin, Decoration, MatchDecorator, placeholder, WidgetType } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxHighlighting, HighlightStyle, indentUnit, syntaxTree } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { headingSlugField, headings, hideMarks, lists, links, blockquote, codeblock } from '@retronav/ixora';
import katex from 'katex';

// 字的样子：加粗、斜体、删除线、行内代码、链接
const style = HighlightStyle.define([
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through', color: 'var(--text-muted)' },
  { tag: t.monospace, fontFamily: 'var(--font-monospace, Menlo, monospace)', fontSize: '0.875em', background: 'var(--code-background)', borderRadius: '4px', padding: '0.15em 0.3em' },
  { tag: t.link, color: 'var(--text-accent, #705dcf)' },
  { tag: t.url, color: 'var(--text-faint)' },
  { tag: t.processingInstruction, color: 'var(--text-faint)' },
]);

// [[笔记名]]：链接的颜色（Obsidian 的双链）；==字==：黄底高亮（Obsidian 的高亮）
// 光标不在这一行时，两边的 [[ ]]、== == 藏起来，只看到效果；光标在这一行时露出来
const wikiDeco = new MatchDecorator({
  regexp: /\[\[([^\]\n]+)\]\]|==([^=\n]+)==/g,
  decorate: (add, from, to, m, view) => {
    const cls = m[1] != null ? 'cm-wikilink' : 'cm-highlight';
    const sel = view.state.selection.main;
    const line = view.state.doc.lineAt(from);
    const here = sel.from <= line.to && sel.to >= line.from;
    if (here) { add(from, to, Decoration.mark({ class: cls })); return; }
    add(from, from + 2, Decoration.replace({}));
    add(from + 2, to - 2, Decoration.mark({ class: cls }));
    add(to - 2, to, Decoration.replace({}));
  },
});
const wikilinks = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = wikiDeco.createDeco(view); }
  update(u) { if (u.docChanged || u.viewportChanged || u.selectionSet) this.decorations = wikiDeco.createDeco(u.view); }
}, { decorations: (v) => v.decorations });

// 列表前面的 - ：光标不在这一行时换成圆点；方框那一行（- [ ] 事情）连 "- " 一起藏起来，只留方框（照 Obsidian）
// ixora 自己的 lists() 里画圆点的那一个不用（它把 - 原样留着），只用它的方框
class Bullet extends WidgetType {
  eq() { return true; }
  toDOM() { const s = document.createElement('span'); s.className = 'cm-list-bullet'; s.textContent = '•'; return s; }
}
const bullets = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = this.build(view); }
  update(u) { if (u.docChanged || u.viewportChanged || u.selectionSet) this.decorations = this.build(u.view); }
  build(view) {
    const out = [];
    const sel = view.state.selection.main;
    for (const { from, to } of view.visibleRanges) {
      syntaxTree(view.state).iterate({
        from, to,
        enter: (n) => {
          if (n.name !== 'ListMark') return;
          const mark = view.state.sliceDoc(n.from, n.to);
          if (!/^[-+*]$/.test(mark)) return;
          const line = view.state.doc.lineAt(n.from);
          if (sel.from <= line.to && sel.to >= line.from) return;
          const after = view.state.sliceDoc(n.to, Math.min(line.to, n.to + 5));
          if (/^ \[[ xX]\]/.test(after)) out.push(Decoration.replace({}).range(n.from, n.to + 1));
          else out.push(Decoration.replace({ widget: new Bullet() }).range(n.from, n.to));
        },
      });
    }
    return Decoration.set(out, true);
  }
}, { decorations: (v) => v.decorations });
const [, taskBoxes, listTheme] = lists();

// 表格（| 甲 | 乙 | 这样写的几行）：光标不在表格里时，整张表画成表格（照 Obsidian 实时预览）；点一下表格 → 光标进去，露出原文可以改
// 第一行是表头（加粗），第二行 | --- | --- | 是分隔、不画，后面每一行一行格子；格子里的字原样显示
// 例：'| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |' → 两列的表：表头 甲、乙，一行 1、2
const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
class TableWidget extends WidgetType {
  constructor(src) { super(); this.src = src; }
  eq(o) { return o.src === this.src; }
  toDOM(view) {
    const wrap = document.createElement('div');
    wrap.className = 'cm-table-widget';
    const table = wrap.appendChild(document.createElement('table'));
    const rows = this.src.split('\n').filter((l) => l.trim());
    rows.forEach((line, i) => {
      if (i === 1 && /^[\s|:-]+$/.test(line)) return;
      const tr = (i === 0 ? table.appendChild(document.createElement('thead')) : (table.tBodies[0] || table.appendChild(document.createElement('tbody')))).appendChild(document.createElement('tr'));
      for (const c of cells(line)) tr.appendChild(document.createElement(i === 0 ? 'th' : 'td')).textContent = c;
    });
    wrap.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const pos = view.posAtDOM(wrap);
      view.dispatch({ selection: { anchor: pos } });
      view.focus();
    });
    return wrap;
  }
  ignoreEvent() { return false; }
}
function tableDecos(state) {
  const out = [];
  const sel = state.selection.main;
  syntaxTree(state).iterate({
    enter: (n) => {
      if (n.name !== 'Table') return;
      const from = state.doc.lineAt(n.from).from, to = state.doc.lineAt(n.to).to;
      if (!(sel.from <= to && sel.to >= from)) out.push(Decoration.replace({ widget: new TableWidget(state.sliceDoc(from, to)), block: true }).range(from, to));
      return false;
    },
  });
  return Decoration.set(out, true);
}
const tables = StateField.define({
  create: tableDecos,
  update: (v, tr) => (tr.docChanged || tr.selection ? tableDecos(tr.state) : v),
  provide: (f) => EditorView.decorations.from(f),
});

// 图片：![[图.png]]、![[图.png|300]]（300 是宽）、![说明](图.png 或 网址) —— 光标不在这一行时换成图片本身（照 Obsidian 实时预览），光标在这一行时露出原文、图片照样显示在下面
// 例：'![[Pasted image 20261206093000.png]]' → 一张图，网址由 imageUrl('Pasted image 20261206093000.png') 给
const IMG_RE = /!\[\[([^\]|\n]+\.(?:png|jpe?g|gif|webp|svg|bmp|avif))(?:\|(\d+)(?:x\d+)?)?\]\]|!\[[^\]\n]*\]\(<?([^)>\n]+?)>?\)/gi;
class ImageWidget extends WidgetType {
  constructor(url, width) { super(); this.url = url; this.width = width; }
  eq(o) { return o.url === this.url && o.width === this.width; }
  toDOM() {
    const img = document.createElement('img');
    img.className = 'cm-image-embed';
    img.src = this.url;
    if (this.width) img.style.width = this.width + 'px';
    return img;
  }
  ignoreEvent() { return false; }
}
function imagePlugin(imageUrl) {
  const build = (view) => {
    const out = [];
    const sel = view.state.selection.main;
    for (const { from, to } of view.visibleRanges) {
      const text = view.state.sliceDoc(from, to);
      IMG_RE.lastIndex = 0;
      let m;
      while ((m = IMG_RE.exec(text))) {
        const a = from + m.index, b = a + m[0].length;
        const url = imageUrl ? imageUrl((m[1] || m[3] || '').trim()) : null;
        if (!url) continue;
        const line = view.state.doc.lineAt(a);
        const here = sel.from <= line.to && sel.to >= line.from;
        const w = new ImageWidget(url, m[2] ? Number(m[2]) : 0);
        // 光标在这一行：原文留着，图片放在原文后面；不在：原文换成图片
        out.push(here ? Decoration.widget({ widget: w, side: 1 }).range(b) : Decoration.replace({ widget: w }).range(a, b));
      }
    }
    return Decoration.set(out, true);
  };
  return ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = build(view); }
    update(u) { if (u.docChanged || u.viewportChanged || u.selectionSet) this.decorations = build(u.view); }
  }, { decorations: (v) => v.decorations });
}

// ---------- 公式 ----------
// 先让 Markdown 认得公式（照 Obsidian）：不认的话，公式里的 _ 会被当成斜体，\underbrace{…}_{…} 就变成一段斜体字
//   行内：$…$（开头的 $ 后面不能是空格，结尾的 $ 前面不能是空格、后面不能紧跟数字，例 $5 和 $6 不算公式）；一行里的 $$…$$ 也算
//   成块：一行开头是 $$，到下一个 $$ 为止，可以跨好几行
// 认出来的叫 InlineMath、BlockMath（语法树里的节点名），下面 mathDecos 按它们画公式
const DOLLAR = 36, SPACE = 32, BACKSLASH = 92;
const mathSyntax = {
  defineNodes: [{ name: 'InlineMath' }, { name: 'BlockMath', block: true }],
  parseInline: [{
    name: 'InlineMath',
    before: 'Emphasis',
    parse(cx, next, pos) {
      if (next !== DOLLAR) return -1;
      const dbl = cx.char(pos + 1) === DOLLAR;
      const start = pos + (dbl ? 2 : 1);
      if (!dbl && (start >= cx.end || cx.char(start) === SPACE || cx.char(start) === DOLLAR)) return -1;
      for (let i = start; i < cx.end; i++) {
        const c = cx.char(i);
        if (c === BACKSLASH) { i++; continue; }
        if (c !== DOLLAR) continue;
        if (dbl) { if (cx.char(i + 1) === DOLLAR && i > start) return cx.addElement(cx.elt('InlineMath', pos, i + 2)); continue; }
        if (i === start || cx.char(i - 1) === SPACE) return -1;
        const after = cx.char(i + 1);
        if (after >= 48 && after <= 57) continue;
        return cx.addElement(cx.elt('InlineMath', pos, i + 1));
      }
      return -1;
    },
  }],
  parseBlock: [{
    name: 'BlockMath',
    before: 'FencedCode',
    // 一段字的下一行是 $$ 开头 → 那一段到此为止，$$ 开始一块公式（照 Obsidian）
    endLeaf: (cx, line) => line.next === DOLLAR && line.text.charCodeAt(line.pos + 1) === DOLLAR,
    parse(cx, line) {
      if (line.next !== DOLLAR || line.text.charCodeAt(line.pos + 1) !== DOLLAR) return false;
      const from = cx.lineStart + line.pos;
      const rest = line.text.slice(line.pos + 2);
      let end = cx.lineStart + line.text.length;
      // 同一行里还有一个 $$（例 $$ x^2 $$）→ 这一行就是整块公式；没有 → 一行一行往下找，找到有 $$ 的那一行为止（找不到 → 到正文最后）
      if (!rest.includes('$$')) {
        while (cx.nextLine()) {
          end = cx.lineStart + line.text.length;
          if (line.text.includes('$$')) break;
        }
      }
      cx.nextLine();
      cx.addElement(cx.elt('BlockMath', from, end));
      return true;
    },
  }],
};

// 一个排好的公式：tex 是去掉两边 $ 的原文；display 为真 → 单独一行居中（$$），否则跟着字走（$）
// 公式写错了 → KaTeX 把错的地方标红，不会整段消失
class MathWidget extends WidgetType {
  constructor(tex, display) { super(); this.tex = tex; this.display = display; }
  eq(o) { return o.tex === this.tex && o.display === this.display; }
  toDOM(view) {
    const el = document.createElement(this.display ? 'div' : 'span');
    el.className = this.display ? 'cm-math cm-math-block' : 'cm-math cm-math-inline';
    try { el.innerHTML = katex.renderToString(this.tex, { displayMode: this.display, throwOnError: false, output: 'html', strict: 'ignore', trust: false }); }
    catch (e) { el.textContent = this.tex; }
    // 点公式 → 光标放到公式原文上，露出原文可以改
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const pos = view.posAtDOM(el);
      view.dispatch({ selection: { anchor: pos + (this.display ? 2 : 1) } });
      view.focus();
    });
    return el;
  }
  ignoreEvent() { return false; }
}

// 光标碰到公式（在公式里，或者紧挨着两头的 $）→ 露出原文（灰底、正体，不再被当成斜体）；成块的公式下面照样显示排好的样子
// 光标不在 → 原文换成排好的公式
// 例：'速度 $v = \frac{s}{t}$ 很快' 光标在别处 → 显示"速度 v = s/t（分数） 很快"
function mathDecos(state) {
  const out = [];
  const sel = state.selection.main;
  syntaxTree(state).iterate({
    enter: (n) => {
      if (n.name !== 'InlineMath' && n.name !== 'BlockMath') return;
      const src = state.sliceDoc(n.from, n.to);
      const dbl = src.startsWith('$$');
      const tex = src.slice(dbl ? 2 : 1, src.endsWith(dbl ? '$$' : '$') && src.length > (dbl ? 3 : 1) ? -(dbl ? 2 : 1) : undefined).trim();
      const here = sel.from <= n.to && sel.to >= n.from;
      if (n.name === 'BlockMath') {
        const a = state.doc.lineAt(n.from).from, b = state.doc.lineAt(n.to).to;
        if (here) {
          out.push(Decoration.mark({ class: 'cm-math-src' }).range(n.from, n.to));
          out.push(Decoration.widget({ widget: new MathWidget(tex, true), block: true, side: 1 }).range(b));
        } else out.push(Decoration.replace({ widget: new MathWidget(tex, true), block: true }).range(a, b));
      } else if (here) out.push(Decoration.mark({ class: 'cm-math-src' }).range(n.from, n.to));
      else out.push(Decoration.replace({ widget: new MathWidget(tex, dbl) }).range(n.from, n.to));
      return false;
    },
  });
  return Decoration.set(out, true);
}
const math = StateField.define({
  create: mathDecos,
  update: (v, tr) => (tr.docChanged || tr.selection || syntaxTree(tr.state) !== syntaxTree(tr.startState) ? mathDecos(tr.state) : v),
  provide: (f) => EditorView.decorations.from(f),
});

// ---------- 快捷键（照 Obsidian） ----------
// wrap(左, 右)：选中的字两边加上 左…右；选中的字两边已经有 → 去掉（再按一次取消）；没选字 → 放一对，光标在中间
// 例：选中"重点"按 ⌘B → **重点**；再按 ⌘B → 重点；没选字按 ⌘R → ==|==（| 是光标）
function wrap(left, right = left) {
  return (view) => {
    view.dispatch(view.state.changeByRange((r) => {
      const doc = view.state.doc;
      const before = doc.sliceString(Math.max(0, r.from - left.length), r.from);
      const after = doc.sliceString(r.to, r.to + right.length);
      if (before === left && after === right) {
        return { changes: [{ from: r.from - left.length, to: r.from }, { from: r.to, to: r.to + right.length }],
          range: EditorSelection.range(r.from - left.length, r.to - left.length) };
      }
      const text = doc.sliceString(r.from, r.to);
      if (text.length >= left.length + right.length && text.startsWith(left) && text.endsWith(right)) {
        return { changes: { from: r.from, to: r.to, insert: text.slice(left.length, text.length - right.length) },
          range: EditorSelection.range(r.from, r.to - left.length - right.length) };
      }
      return { changes: [{ from: r.from, insert: left }, { from: r.to, insert: right }],
        range: EditorSelection.range(r.from + left.length, r.to + left.length) };
    }));
    return true;
  };
}
// ⌘K：选中的字变成 [字]()，光标放进 ( ) 里写网址；没选字 → [](|)
const insertLink = (view) => {
  const r = view.state.selection.main;
  const text = view.state.sliceDoc(r.from, r.to);
  view.dispatch({ changes: { from: r.from, to: r.to, insert: `[${text}]()` }, selection: { anchor: r.from + text.length + 3 } });
  return true;
};
// ⌘`：插一个代码块，光标在中间那一行；选了字 → 选中的字放进代码块里
const insertCodeBlock = (view) => {
  const r = view.state.selection.main;
  const text = view.state.sliceDoc(r.from, r.to);
  const line = view.state.doc.lineAt(r.from);
  const lead = r.from === line.from ? '' : '\n';
  view.dispatch({ changes: { from: r.from, to: r.to, insert: `${lead}\`\`\`\n${text}\n\`\`\`` }, selection: { anchor: r.from + lead.length + 4 + text.length } });
  return true;
};
const formatKeys = [
  { key: 'Mod-b', run: wrap('**') },
  { key: 'Mod-i', run: wrap('*') },
  { key: 'Mod-r', run: wrap('==') },
  { key: 'Mod-y', run: wrap('$') },
  { key: 'Mod-k', run: insertLink },
  { key: 'Mod-`', run: insertCodeBlock },
];

// 粘贴、拖进来的图片：交给 pasteFiles 存成文件，返回的 Markdown 插在光标处（拖进来的插在放下的位置）
function filesIn(dt) { return dt ? [...dt.files].filter((f) => /^image\//.test(f.type)) : []; }
function pasteHandler(pasteFiles) {
  const insert = async (view, files, pos) => {
    const md = await pasteFiles(files);
    if (!md) return;
    view.dispatch({ changes: { from: pos, insert: md }, selection: { anchor: pos + md.length } });
    view.focus();
  };
  return EditorView.domEventHandlers({
    paste: (e, view) => {
      const files = filesIn(e.clipboardData);
      if (!files.length || !pasteFiles) return false;
      e.preventDefault();
      const sel = view.state.selection.main;
      if (!sel.empty) view.dispatch({ changes: { from: sel.from, to: sel.to } });
      insert(view, files, view.state.selection.main.head);
      return true;
    },
    drop: (e, view) => {
      const files = filesIn(e.dataTransfer);
      if (!files.length || !pasteFiles) return false;
      e.preventDefault();
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head;
      insert(view, files, pos);
      return true;
    },
  });
}

function create(parent, opts) {
  const o = opts || {};
  // 光标在第一行按 ↑ → 交给 onUpAtTop（便笺、笔记窗口里是回到标题）
  const upKey = { key: 'ArrowUp', run: (v) => { const h = v.state.selection.main.head; if (o.onUpAtTop && v.state.doc.lineAt(h).number === 1 && v.state.selection.main.empty) { const r = v.coordsAtPos(h), top = v.coordsAtPos(0); if (!r || !top || Math.abs(r.top - top.top) < 2) { o.onUpAtTop(); return true; } } return false; } };
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: o.doc || '',
      extensions: [
        history(),
        drawSelection(),
        indentUnit.of('    '),
        keymap.of([upKey, ...formatKeys, indentWithTab, ...defaultKeymap, ...historyKeymap]),
        markdown({ base: markdownLanguage, extensions: [mathSyntax] }),
        syntaxHighlighting(style),
        EditorView.lineWrapping,
        headingSlugField, headings(), hideMarks(), bullets, taskBoxes, listTheme, links(), blockquote(), codeblock(),
        wikilinks, tables, math, imagePlugin(o.imageUrl), pasteHandler(o.pasteFiles),
        placeholder(o.placeholder || ''),
        EditorView.updateListener.of((u) => { if (u.docChanged && !view._setting && o.onChange) o.onChange(u.state.doc.toString()); }),
      ],
    }),
  });
  return {
    view,
    getDoc: () => view.state.doc.toString(),
    // 换成别的窗口存的新内容：光标尽量留在原来的位置
    setDoc: (text) => {
      if (text === view.state.doc.toString()) return;
      const head = Math.min(view.state.selection.main.head, text.length);
      view._setting = true;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: head } });
      view._setting = false;
    },
    focus: () => view.focus(),
    // 光标放到正文最前面（标题上按回车、按 ↓ 时用）
    focusStart: () => { view.dispatch({ selection: { anchor: 0 }, scrollIntoView: true }); view.focus(); },
    hasFocus: () => view.hasFocus,
    destroy: () => view.destroy(),
  };
}

window.GLEditor = { create };
