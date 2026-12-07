# Obsidian 卡片文字（Markdown）和 Anki 字段（HTML）互相转换
# 谁调用：anki_obsidian_sync.py 往 Anki 写卡片前调 md_to_html，从 Anki 读回卡片后调 html_to_md
# 要求：md_to_html 转出去的 HTML，再用 html_to_md 转回来，和原来的 Markdown 一字不差
#
# 两边写法的对照：
#   Obsidian                    Anki
#   $x^2$                       \(x^2\)
#   $$ … $$                     \[ … \]
#   ![[paste-abc.jpg]]          <img src="paste-abc.jpg">
#   ![[paste-abc.jpg|300]]      <img src="paste-abc.jpg" width="300">
#   `代码`                      <code>代码</code>
#   ```python … ```             <pre><code class="language-python">…</code></pre>
#   **粗体**                    <b>粗体</b>
#   换行                        <br>
#   < > &                       &lt; &gt; &amp;
#   \<think>（尖括号是字）        &lt;think&gt;
#
# 尖括号写的字（例 <think>、<answer>）：Obsidian 会把没写在 ` ` 里的 <think> 当成 HTML 标签，
# 后面的 Markdown 全都不显示了 → Obsidian 这边写成 \<think>（前面一个反斜杠，Obsidian 显示成 <think>）

import html as htmllib
import json
import re

# 一段 Markdown 里要原样保护、单独转换的东西，按出现顺序一个一个找：
#   行内代码 `…`、块公式 $$…$$（可以跨行）、行内公式 $…$（不跨行，$ 后面和前面不能是空格）、图片 ![[…]]
_INLINE = re.compile(
    r'(?P<code>`[^`\n]+`)'
    r'|(?P<block>\$\$[\s\S]+?\$\$)'
    r'|(?P<math>(?<![\\$])\$(?=[^\s$])[^$\n]*?(?<=[^\s\\])\$(?!\$))'
    r'|(?P<img>!\[\[[^\]\n]+\]\])'
)
_FENCE = re.compile(r'^(\s*)(```|~~~)(.*)$')
_BOLD = re.compile(r'\*\*(?=\S)(.+?)(?<=\S)\*\*')


def _esc(s):
    return s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')


def _text_to_html(s):
    # 普通文字：先把 \< 的反斜杠去掉（它只是告诉 Obsidian"这是字，不是标签"），把 & < > 换掉，再把 **粗体** 换成 <b>，换行换成 <br>
    return _BOLD.sub(r'<b>\1</b>', _esc(s.replace('\\<', '<'))).replace('\n', '<br>')


# 长得像 HTML 标签的一段字：<think>、</answer>、<a href="x">、<br/>（< 后面紧跟字母或 /字母，同一行里有 >）
_TAGLIKE = re.compile(r'(?<!\\)<(/?)([A-Za-z][A-Za-z0-9-]*)((?:\s[^<>\n]*?)?/?)>')
# Obsidian 认得的 HTML 标签：写成这些的，当作你有意写的 HTML，不动
HTML_TAGS = set('''a abbr address area article aside audio b bdi bdo blockquote br button canvas caption cite code col colgroup
data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure font footer form h1 h2 h3 h4 h5 h6
header hr i iframe img input ins kbd label legend li link main map mark meter nav ol optgroup option output p picture pre
progress q rp rt ruby s samp section select small source span strong sub summary sup svg table tbody td template textarea
tfoot th thead time tr track u ul var video wbr center big tt strike'''.split())
# 一行里不能动的地方：行内代码 `…`、公式 $…$ / $$…$$
_SKIP = re.compile(r'`[^`\n]+`|\$\$[\s\S]+?\$\$|(?<![\\$])\$(?=[^\s$])[^$\n]*?(?<=[^\s\\])\$(?!\$)')


def escape_tags(md):
    # Obsidian 文件里没写在代码里的 <think> 这种（不是 HTML 认得的标签名）→ 前面加反斜杠，写成 \<think>
    #   代码块（``` 或 ~~~ 围起来的）、行内代码 `…`、公式 $…$ 里的不动；<br>、<span …> 这些 HTML 标签不动
    # 例：'模板以 step.\n<think> 结尾' → '模板以 step.\n\\<think> 结尾'；'`<think>`' 不变；'<br>' 不变
    out, fence = [], None
    for line in md.split('\n'):
        fm = _FENCE.match(line)
        if fence:
            if fm and fm.group(2) == fence:
                fence = None
            out.append(line)
            continue
        if fm:
            fence = fm.group(2)
            out.append(line)
            continue
        parts, pos = [], 0
        for m in _SKIP.finditer(line):
            parts.append(_TAGLIKE.sub(lambda t: t.group(0) if t.group(2).lower() in HTML_TAGS else '\\' + t.group(0), line[pos:m.start()]))
            parts.append(m.group(0))
            pos = m.end()
        parts.append(_TAGLIKE.sub(lambda t: t.group(0) if t.group(2).lower() in HTML_TAGS else '\\' + t.group(0), line[pos:]))
        out.append(''.join(parts))
    return '\n'.join(out)


def _inline_to_html(s):
    out = []
    pos = 0
    for m in _INLINE.finditer(s):
        out.append(_text_to_html(s[pos:m.start()]))
        t = m.group(0)
        if m.group('code'):
            out.append('<code>' + _esc(t[1:-1]) + '</code>')
        elif m.group('block'):
            out.append('\\[' + _esc(t[2:-2]) + '\\]')
        elif m.group('math'):
            out.append('\\(' + _esc(t[1:-1]) + '\\)')
        else:
            name, _, size = t[3:-2].partition('|')
            attr = ' width="%s"' % _esc(size) if size else ''
            out.append('<img src="%s"%s>' % (_esc(name), attr))
        pos = m.end()
    out.append(_text_to_html(s[pos:]))
    return ''.join(out)


def md_to_html(md):
    # 传入：一张卡片的问题或答案（Markdown 文字）；返回：写进 Anki 字段的 HTML
    # 代码块单独处理：围栏里的每一行原样保留，只换 & < >，外面包 <pre><code>
    # 例：'a\n```py\nx<1\n```\nb' → 'a<pre><code class="language-py">x&lt;1</code></pre>b'
    lines = md.split('\n')
    parts = []       # 每一项是 ('text', 文字) 或 ('code', 语言, 代码)
    buf = []
    i = 0
    while i < len(lines):
        m = _FENCE.match(lines[i])
        if m:
            mark = m.group(2)
            j = i + 1
            while j < len(lines) and not lines[j].strip().startswith(mark):
                j += 1
            if j < len(lines):
                parts.append(('text', '\n'.join(buf)) if buf else None)
                buf = []
                parts.append(('code', m.group(1), mark, m.group(3), '\n'.join(lines[i + 1:j]), lines[j]))
                i = j + 1
                continue
        buf.append(lines[i])
        i += 1
    if buf:
        parts.append(('text', '\n'.join(buf)))
    out = []
    for p in parts:
        if p is None:
            continue
        if p[0] == 'text':
            out.append(_inline_to_html(p[1]))
        else:
            _, indent, mark, info, code, close = p
            # 围栏前面的缩进、用的是 ``` 还是 ~~~、语言名、结尾那一行，都记在属性里，转回来时原样还原
            attrs = ' class="language-%s"' % _esc(info.strip()) if info.strip() else ''
            extra = ''
            if indent or mark != '```' or info != info.strip() or close != indent + mark:
                extra = ' data-fence="%s"' % _esc(json.dumps([indent, mark, info, close], ensure_ascii=False))
            out.append('<pre%s><code%s>%s</code></pre>' % (extra, attrs, _esc(code)))
    return ''.join(out)


_PRE = re.compile(r'<pre([^>]*)>\s*<code([^>]*)>([\s\S]*?)</code>\s*</pre>', re.I)
_CODE = re.compile(r'<code[^>]*>([\s\S]*?)</code>', re.I)
_IMG = re.compile(r'<img\b([^>]*)>', re.I)
_ATTR = re.compile(r'([\w-]+)\s*=\s*("([^"]*)"|\'([^\']*)\'|([^\s>]+))')
_BLOCKMATH = re.compile(r'\\\[([\s\S]*?)\\\]')
_INLMATH = re.compile(r'\\\(([\s\S]*?)\\\)')


def _attrs(s):
    d = {}
    for m in _ATTR.finditer(s):
        d[m.group(1).lower()] = htmllib.unescape(m.group(3) if m.group(3) is not None else (m.group(4) if m.group(4) is not None else m.group(5)))
    return d


def html_to_md(h):
    # 传入：Anki 字段里的 HTML；返回：写回 Obsidian 的 Markdown
    # 先把代码块、行内代码、公式、图片换成占位符（里面的文字不能再被当成标签处理），
    # 再处理换行和粗体、去掉别的标签、把 &lt; 这些换回字符，最后把占位符换回来
    keep = []

    def hold(s):
        keep.append(s)
        return '\x00%d\x00' % (len(keep) - 1)

    def pre(m):
        pa, ca, code = _attrs(m.group(1)), _attrs(m.group(2)), m.group(3)
        code = re.sub(r'<br\s*/?>', '\n', code, flags=re.I)
        code = htmllib.unescape(re.sub(r'<[^>]+>', '', code))
        lang = ca.get('class', '')
        lang = lang[9:] if lang.startswith('language-') else ''
        indent, mark, info, close = '', '```', lang, '```'
        if 'data-fence' in pa:
            try:
                indent, mark, info, close = json.loads(pa['data-fence'])
            except Exception:
                pass
        return '\x01' + hold('%s%s%s\n%s\n%s' % (indent, mark, info, code, close)) + '\x01'

    h = h.replace('\r\n', '\n')
    h = _PRE.sub(pre, h)
    h = _CODE.sub(lambda m: hold('`' + htmllib.unescape(re.sub(r'<[^>]+>', '', m.group(1))) + '`'), h)
    h = _BLOCKMATH.sub(lambda m: hold('$$' + htmllib.unescape(re.sub(r'<br\s*/?>', '\n', m.group(1), flags=re.I)) + '$$'), h)
    h = _INLMATH.sub(lambda m: hold('$' + htmllib.unescape(m.group(1)) + '$'), h)

    def img(m):
        a = _attrs(m.group(1))
        src = a.get('src', '')
        w = a.get('width', '')
        return hold('![[' + src + ('|' + w if w else '') + ']]')

    h = _IMG.sub(img, h)
    # Anki 编辑器自己改过的卡片：一行一个 <div>…</div>，空行是 <div><br></div>
    h = re.sub(r'<div><br\s*/?></div>', '\n', h, flags=re.I)
    h = re.sub(r'<br\s*/?>', '\n', h, flags=re.I)
    h = re.sub(r'</(div|p)>\s*<(div|p)[^>]*>', '\n', h, flags=re.I)
    h = re.sub(r'<(div|p)[^>]*>', '\n', h, flags=re.I)
    h = re.sub(r'</(div|p)>', '', h, flags=re.I)
    h = re.sub(r'<(b|strong)>([\s\S]*?)</(b|strong)>', r'**\2**', h, flags=re.I)
    h = re.sub(r'<[^>]+>', '', h)
    # Anki 里写成字的尖括号 &lt;think&gt; → Obsidian 里写成 \<think>（不然 Obsidian 当成标签，后面的 Markdown 都不显示）
    h = re.sub(r'&lt;(/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>\n]*?)?/?)&gt;', r'\\&lt;\1&gt;', h)
    h = htmllib.unescape(h).replace('\xa0', ' ')
    # 代码块前后各要一个换行，自己占几行
    h = re.sub(r'\x01(\x00\d+\x00)\x01', r'\n\1\n', h)
    if h.startswith('\n\x00'):
        h = h[1:]
    if h.endswith('\x00\n'):
        h = h[:-1]
    for _ in range(3):
        h = re.sub(r'\x00(\d+)\x00', lambda m: keep[int(m.group(1))], h)
    return h


def plain_md(md):
    # 比较两边内容是不是"实质一样"时用：Markdown 去掉空白、公式和粗体记号，只留文字
    # 例：'$x$\na' → 'xa'
    return re.sub(r'[\s$*`]|\\(?=<)', '', md)


def plain_html(h):
    # 同上，Anki 那边的 HTML：先转回 Markdown 再去掉空白和记号
    # 例：'\\(x\\)<br>a' → 'xa'
    return plain_md(html_to_md(h))
