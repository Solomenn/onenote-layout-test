/*
 * OneNote 布局插件
 *
 * 文件夹和笔记的对应关系（根文件夹在设置里改，默认是"笔记本"）：
 *   根文件夹/我的笔记本/                  → 一个笔记本（左栏的一行，带紫色本子图标）
 *   根文件夹/我的笔记本/新分区 1/          → 这个笔记本里的一个分区（左栏的一行）
 *   根文件夹/我的笔记本/新分区 1/大萨.md    → 这个分区里的一页（右栏页列表里的一行）
 *   根文件夹/我的笔记本/新分区 1/线性代数/甲.md → 也是这个分区里的一页：分区里还有子文件夹（以前叫小节）时，右栏把里面的页一起列出来，一个文件夹接一个文件夹
 * 从 PDF 工作台导入的书：笔记本是书，分区是章，小节是节，页是节里的内容（例：概率论/2 基本概率/2.1 样本空间/2.1 样本空间.md）
 *
 * 插件画出四样东西：
 *   1. 左侧栏视图 NavView：笔记本和分区
 *   2. 每个打开的页：decorateMarkdownView 往 Obsidian 的笔记视图里加日期
 *   3. 右侧栏视图 PagesView：当前分区里的全部页（见 pageGroups）+ "添加页"
 *   4. 页标题下面的日期和时间：也是 decorateMarkdownView 加的，取自这一页文件的创建时间
 */
const {
  Plugin, ItemView, FileView, Menu, Modal, FuzzySuggestModal, EditorSuggest, Notice, Setting, PluginSettingTab,
  TFolder, TFile, MarkdownView, Platform, setIcon, moment, normalizePath, requestUrl,
  loadPdfJs, setTooltip, Scope, MarkdownRenderer, MarkdownRenderChild, renderMath, finishRenderMath, loadMathJax,
} = require('obsidian');

const NAV_VIEW = 'onenote-nav';
const PAGE_EXTS = ['md', 'pdf']; // 哪些文件算"页"：笔记和 PDF
const PAGES_VIEW = 'onenote-pages';

// 分区颜色：pill 是左栏分区名前面那条竖线的颜色，tab 是正文上方标签的底色
const PALETTE = [
  // 前四种是从你的 OneNote 截图上取的颜色
  { name: '橙色', pill: '#f2610c', tab: '#ffc39f' },
  { name: '绿色', pill: '#00b24a', tab: '#99e0cb' },
  { name: '蓝色', pill: '#0166ac', tab: '#b3c5f0' },
  { name: '青色', pill: '#1cc2b2', tab: '#67e0bc' },
  { name: '紫色', pill: '#8a4fd6', tab: '#d4bff4' },
  { name: '粉色', pill: '#e3418c', tab: '#f7bad5' },
  { name: '黄色', pill: '#d9a400', tab: '#f7df8c' },
  { name: '红色', pill: '#d13438', tab: '#f4b1b3' },
];

// 右栏页的标记，照 Things：红旗（Things 里截止日期的小旗）、黄星（Things 里"今天"的星星）
//   icon 是 Obsidian 自带的 Lucide 图标名，color 是图标的颜色；fill 为真 → 图标里面也涂满颜色（星星是实心的）
const PAGE_MARKS = {
  flag: { name: '红旗', icon: 'flag', color: '#e5383b', fill: false },
  star: { name: '黄星', icon: 'star', color: '#f2b600', fill: true },
};

const STRIKE_PICK = '删除线'; // 目录顶上齿轮里，删除线在 outlineHideMarks 里记成这个名字
const FLAG_PICK = '红旗'; // 目录顶上的筛选里，旗子在 outlineMarkColors 里记成这个名字

// Windows 便笺的 7 种颜色，顺序和便笺菜单一样：swatch 是菜单里的色块，paper 是纸，bar 是上栏，ink 是字，icon 是上栏图标
const STICKY_COLORS = [
  { swatch: '#FFE66E', paper: '#FFF7D1', bar: '#FFF2AB', ink: '#333333', icon: 'rgba(0, 0, 0, 0.6)' },
  { swatch: '#A1EF9B', paper: '#E4F9E0', bar: '#CBF1C4', ink: '#333333', icon: 'rgba(0, 0, 0, 0.6)' },
  { swatch: '#FFAFDF', paper: '#FFE4F1', bar: '#FFCCE5', ink: '#333333', icon: 'rgba(0, 0, 0, 0.6)' },
  { swatch: '#D7AFFF', paper: '#F2E6FF', bar: '#E7CFFF', ink: '#333333', icon: 'rgba(0, 0, 0, 0.6)' },
  { swatch: '#9EDFFF', paper: '#E2F1FF', bar: '#CDE9FF', ink: '#333333', icon: 'rgba(0, 0, 0, 0.6)' },
  { swatch: '#E0E0E0', paper: '#F3F2F1', bar: '#E1DFDD', ink: '#333333', icon: 'rgba(0, 0, 0, 0.6)' },
  { swatch: '#767676', paper: '#696969', bar: '#494745', ink: '#FFFFFF', icon: 'rgba(255, 255, 255, 0.8)' },
];

// 没调过大小的便笺开出来多大：照真的 Windows 便笺（Windows 测试机上量的，100% 缩放下看得见的 304×311）
//   Electron 的窗口大小、Windows 便笺的大小都跟着屏幕缩放走，所以两边都直接用这个数
const STICKY_SIZE = { width: 304, height: 311 };
// 便笺列表那个小窗口多大：照真的 Windows 便笺的列表（320×611）
const STICKY_LIST_SIZE = { width: 320, height: 611 };

const DEFAULT_SETTINGS = {
  soundOn: true,       // 音效（按键、翻页、展开、拖卡片…，见 DeskSound）开着吗
  typeSound: false,    // 在笔记里打字时响打字声吗（默认关：一直响可能会吵）
  soundVol: {},        // 每一类音效的音量 0–100（0 就是这一类不响），没设过的用 SOUND_VOL_DEFAULTS
  rootPath: '笔记本',   // 根文件夹：它下面的每个文件夹是一个笔记本；留空表示整个笔记库
  read: {},             // 阅读样式开没开，默认值见 READ_DEFAULTS
  tufte: {},            // Tufte 样式开没开，默认值见 TUFTE_DEFAULTS（Tufte Suite 自己的设置在插件文件夹的 tufte/data.json）
  showProps: false,     // 笔记顶上显示不显示"笔记属性"那一块：false（默认）→ 藏起来，不管开没开阅读样式；true → 照 Obsidian 原样显示
  bodyWidth: 0,        // 笔记正文宽度（像素）：0 = 自适应，铺满笔记区（右边不留一大块空白）；大于 0 = 最宽这么多像素、放在窗口中间
  tufteGutter: 30,     // Tufte 样式右侧页边（旁注区）的宽度，占笔记区的百分之几：只在这篇笔记里有旁注（[!sidenote] 等）时才留；30 = Tufte 原来的样子
  skin: {},             // 头图主题的设置（开没开、五个滑块、上一次取色的结果），默认值见 SKIN_DEFAULTS
  tyl: {},              // 听雨来信主题的设置（开没开、天气、声音、灯光），默认值见 TYL_DEFAULTS
  game: {},             // Game Life 的设置（主页已经搬到独立程序 game-life/ 里）；插件里只有头图主题、阅读样式还读其中的头图设置 banner，见 gameConfig、gameBannerImage

  colors: {},          // 分区文件夹路径 → PALETTE 里的序号，比如 {"笔记本/我的笔记本/新分区 1": 0}
  sort: 'created',     // 右栏页的排序：'created' 按创建时间，'name' 按名称，'manual' 按你拖动排的顺序（拖动一次就自动换成它）
  pageOrder: {},       // 分区文件夹路径 → 这个分区里页的顺序（页文件路径列表），右栏拖动排序时写进来
  lastPage: {},        // 页所在的文件夹（分区或子文件夹）的路径 → 上次在这里打开的页的路径，点分区、点分组时回到这一页
  currentSub: {},      // 分区文件夹路径 → 这个分区里上次看的那一页所在的文件夹（分区自己，或者它的子文件夹）
  stashed: {},         // 收起的笔记本：笔记本文件夹路径 → true；左栏列表里不显示，列表最后"已收起"那一块里一行（见 setStashed）
  focusBack: null,     // 正在专注模式里：进入之前左右栏开没开 { left, right }；不在专注模式里是 null（见 setupFocusMode）
  stashOpen: false,    // 列表最后"已收起"那一块是不是展开着
  closedSideTabs: [],  // 你关掉的 Obsidian 自带左栏标签（文件列表 file-explorer、搜索 search、书签 bookmarks）；Obsidian 每次启动会重新打开，插件启动后再关掉（见 closeSideTabs）
  lastSection: {},     // 笔记本文件夹路径 → 这个笔记本里上次看的分区路径；点左栏笔记本那一行时打开它
  pageLevel: {},       // 页文件路径 → 这一页在右栏里往右缩进几级（1 或 2，就是子页、子页的子页）；没记的是 0
  pageFold: {},        // 页文件路径 → true 表示右栏里这一页的子页是收起来的
  autoNumber: {},      // 笔记本文件夹路径 → true 表示这个笔记本显示自动编号（右键"自动编号 → 显示编号"）
  collapsed: {},       // 笔记本文件夹路径 → true 表示左栏里这个笔记本是收起来的
  pdfLang: 'zh',       // 论文库的 PDF 默认看哪一份：'zh' = （译文）纯中文；'dual' = （双语·中左）
  showBookNote: false, // 打开论文时要不要同时显示它配套的笔记本（书页）；默认不显示，只看 PDF
  order: {},           // 文件夹路径 → 它下面笔记本或分区的显示顺序（路径列表），新建的排在最后
  currentSection: '',  // 当前分区的文件夹路径（左栏选中的那一行）
  nbColors: {},        // 笔记本文件夹路径 → NOTEBOOK_COLORS 里的序号
  shelfColors: {},     // 书架 id → SHELF_COLORS 里的序号；子书架跟着最上面那个书架的色，不单独记
  sized: false,        // 有没有把左右两栏的宽度设成 OneNote 的宽度；只在第一次启用插件时设一次，之后你自己拖的宽度不会被改回去
  navMode: 'notes',    // 左栏显示哪一栏（左栏顶上的选项）：'notes' 笔记本（正式笔记本），'library' 资源库，或者你自己新建的一栏的 id（见 libs）；怎么变见 setNavMode
  library: {},         // 放在资源库或你新建的栏里的笔记本：笔记本文件夹的路径 → true（资源库）或那一栏的 id（例 { '原稿档案': true, '面试真题': 'lib-1795235517969' }）；文件夹在磁盘上不动，只是左栏分开显示；没记的笔记本在"笔记本"那一栏
  lastLibPath: '',     // 上次在主窗口中间看的资源库里的那一页；点左栏"资源库"时回到这一页
  libs: [],            // 你在左栏顶上自己新建的栏，按从左到右的顺序：每个是 { id, name }（例 { id: 'lib-1795235517969', name: '面经' }）；点选项那一行最后的加号时加一个
  lastLibPaths: {},    // 你新建的每一栏上次在主窗口中间看的那一页：栏的 id → 页的路径；点那一栏时回到这一页
  navOrder: [],        // 左栏顶上那一排选项的顺序（你拖着排过以后才有）：从左到右的 key，'notes' / 'library' 或你新建的栏的 id；空着就是默认顺序 笔记本、资源库、新建的栏；见 navTabs、moveNavTab
  shelves: [],         // 书架：左栏里把笔记本归在一起的一行标题，按从上到下的顺序；每个是 { id, name, tab }，tab 是书架所在的库（'notes'、'library' 或你新建的库的 id）
                       // 例 { id: 'shelf-1795236000000', name: 'DeepSeek', tab: 'library' }；书架只是插件记的标签，磁盘上没有对应的文件夹
  shelfOf: {},         // 笔记本放在哪个书架上：笔记本文件夹的路径 → 书架的 id（例 { '2501.12948_DeepSeek-R1': 'shelf-1795236000000' }）；没记的笔记本不在任何书架上
  shelfCollapsed: {},  // 收起来的书架：书架的 id → true；收起时只显示书架那一行，下面的笔记本藏起来
  pinned: [],          // 左栏最上面"置顶"那一块里的东西，从上到下：{ kind: 'notebook' | 'section' | 'sub' | 'page', path: 文件夹或文件的路径 }
                       // 例 [{ kind: 'section', path: 'Anki同步/2026项目-新' }, { kind: 'page', path: '概率论/2 基本概率/2.3 概率公理.md' }]；右键"置顶"加到最后，右键"取消置顶"去掉
  lastNotePath: '',    // 上次在主窗口中间看的那一页（正式笔记本里的页，或不在任何笔记本里的文件）；点左栏"笔记本"时回到这一页
  rightOpenNotes: true, // 右栏（页列表）是不是展开的：你自己收起、展开时记下，切页面、重开 Obsidian 都照这个
  stickySizes: {},     // 桌面小窗口卡片的大小：笔记路径 → { width, height }（屏幕上的窗口大小）；拖动窗口边缘时记下，下次打开这篇笔记的卡片用它
  pageMark: {},        // 右栏页名左边的标记（照 Things）：页的路径 → 'flag'（红旗，急）或 'star'（黄星，重要）；没记的页不画；右键页"标红旗""标黄星"改
  stickyColors: {},    // 桌面小窗口卡片的颜色：笔记路径 → STICKY_COLORS 里的序号；没记的是 0（黄色）
  stickyPos: {},       // 每张便笺关掉时在屏幕上的位置：笔记路径 → { x, y }；再打开时放回那里（从右栏拖出来开 → 放在松手的地方）
  stickyNotes: {},     // 便笺列表里列哪些笔记：笔记路径 → true；一篇笔记开成过桌面便笺就记进来，笔记删了就去掉
  stickyTops: {},      // 桌面小窗口卡片要不要一直置顶（alwaysOnTop）：笔记路径 → false 表示这篇不置顶；没记的默认置顶
  stickyDock: {},      // 停靠在屏幕上方的便笺：笔记路径 → { state: 'tab' 收着 / 'open' 拉下来, pin: 钉住不自己收, full: [展开时的宽, 高], undock: [停靠前的 x, y, 宽, 高] }；没记的没停靠
  frameTries: 0,       // 为了隐藏系统标题栏已经自动重启过几次（applyFrameStyle 改）：标题栏消失后清零
  hideFrame: true,     // 隐藏 Obsidian 原生边框：true 时插件启动后发现窗口样式不是"隐藏"，就改成"隐藏"并弹出重启按钮；你在设置里关掉后是 false，插件不再改
  topBar: 'always',    // 窗口最上面那一行（侧栏图标、文件标签、右边图标）：'always' 一直显示（默认），'hover' 鼠标移到最上面时显示，'never' 一直隐藏
  topBarV: 0,          // 把"窗口最上面那一行"强制改成一直显示到了第几次：小于 2 → 插件加载时改成 'always' 并记成 2；等于 2 → 以后照你在设置里选的
  hidden: { notebook: {}, section: {}, page: {} }, // 右键隐藏掉的笔记本、分区、页：路径 → true；在设置页里可以找回来
  outlineEnabled: true, // 悬浮目录开不开
  outlineMarkOnly: false, // 旧版的开关（只列出带标记的标题）；现在用 outlineMarkColors，这一项为 true、又没选颜色时当作四种颜色都选了
  outlineMarkColors: [],  // 悬浮目录只列出标了这几种颜色的标题（'黄'、'浅红'、'深红'、'暗红'；目录顶上点亮的圆点）；里面有 '红旗' → 也列出插了红旗的标题（圆点右边的旗子点亮了）；空 → 按层级显示
  editorMenuHidden: [],   // 正文右键菜单里不显示的项（按名字记，"查询 “…”"这种只记"查询"）；在设置"正文右键菜单"里勾
  editorMenuSeen: [],     // 正文右键菜单里出现过的每一项的名字（设置里按它列出开关）
  outlineLevel: 3,      // 悬浮目录默认展开到第几级：比它浅的标题下面的子标题都显示
  outlineAuto: true,    // 悬浮目录读到哪一节自动展开那一节
  outlinePinned: false, // 悬浮目录的图钉：true 表示一直展开着
  outlineHeight: null,  // 悬浮目录面板多高（像素）：null 表示默认（内容多长就多长，最长窗口高度的 70%）；拖面板的上下边或四个角时改
  outlineOpacity: 100,  // 悬浮目录的不透明度（百分比）：100 表示完全不透明；越小越透明，能看到目录下面的正文
  outlineWidth: null,   // 悬浮目录面板多宽（像素）：null 表示默认 280；拖面板的左右边或四个角时改
  pdfOutlinePos: null,  // PDF 窗口的悬浮目录放在哪里：和 outlinePos 一样，只是 PDF 窗口单独记一个（读书时左 PDF、右笔记两个目录可以各放各的）
  pdfHighlights: {},    // PDF 里单独的高亮（不写进笔记）：PDF 文件路径 → [{ id, page: 第几页, sel: [起始段号, 段内第几个字, 结束段号, 段内第几个字], color: 'yellow' 等, text: 那段字 }]
  pdfNotes: {},        // PDF 页面上的便笺（文字框、贴进来的图片）：PDF 文件路径 → [{ id, page: 第几页（从 1 数）, kind: 'text' 或 'image', x, y: 左上角离这一页左上角多远（PDF 点）, w: 宽（点）, h: 高（点；文字框的字多了会比这个高）, text: 文字框里的字, color: 颜色（STICKY_COLORS 里第几个，默认 0 黄色）, fs: 字号（点，默认 10.5）, src: 图片在笔记库里的路径 }]
  hlColor: 'yellow',
  lastExcerptPath: '',  // 上次"链接到笔记"写进的是哪篇笔记（路径）：PDF 旁边没开着笔记、又不是导入的书时，写进这一篇的最后    // 右键"高亮"用的颜色：上次在"高亮颜色"里选的那个
  pvTool: 'hand',       // 新阅读器里左键按下去：'hand' 拖动页面（默认），'select' 选字，'marker' 荧光笔
  outlineWinPinned: true, // 目录小窗口的图钉：true（默认）= 一直在所有窗口最前面、不会自动隐藏；false = 和 Obsidian 同一层，焦点离开 Obsidian 时隐藏
  outlinePdfWinSize: null, // PDF 目录单独小窗口的大小，和 outlineWinSize 一样，只是 PDF 的目录小窗口单独记
  outlineLastPath: '',  // 笔记目录小窗口上次显示的是哪篇笔记（路径）：Obsidian 刚启动、看得见的窗口里没有笔记时，显示这一篇的目录
  outlineWinSize: null, // 目录单独小窗口的大小 { width, height }（Electron 窗口单位）：你拖过小窗口的边就记下来，下次拖出来还是这么大；null 表示默认 280×480
  outlinePos: null,     // 悬浮目录放在哪里：null 表示每篇笔记的右上角；{ left, top } 表示你拖过它，停在窗口里离左边 left 像素、离上边 top 像素的地方
  searchScope: 'all',   // 全局搜索的范围：'all' 所有笔记本，'notebook' 当前笔记本，'section' 当前分区，'page' 当前页
  searchKinds: { notebook: true, section: true, page: true, heading: true, content: true }, // 全局搜索搜哪几类
  searchLast: '',       // 上次搜的字，下次打开搜索窗口时还在
  sectionSort: {},      // 分区文件夹路径 → 这个分区自己的页排序方式（'manual' / 'created' / 'name'）；没设过就用上面的 sort
  bookFollow: false,    // 读书时左边 PDF 翻到下一节，右边的笔记跟着换成那一节
  pdfZoom: null,        // 论文资源库里 PDF 的放大比例（全局记一个，所有笔记本共用）：null = 没记，按 Obsidian 默认的"适合宽度"；其它的值就是 pdf.js 的 currentScaleValue（例 1.5、'page-width'）；见 applyGlobalPdfZoom
  outlineHideMarks: [], // 悬浮目录里藏起来的标记（'黄'、'浅红'、'深红'、'暗红'、'删除线'、'红旗'；目录顶上齿轮里点的）：带其中任何一种的标题不出现在目录里；空 → 不藏
  outlineFold: {},      // 文件路径 → 这篇的目录收成什么样：{ level: 点数字选的级别（没选过没有这一项）, open: { 标题的 key: true 点箭头展开的 / false 点箭头收起的 } }，见 FloatingOutline.saveFold
  outlineFlags: {},     // 文件路径 → 这篇目录里插了红旗的标题：{ 标题的字|同样的字第几次出现: true }，例 { '题1|1': true }；只记在这里，不写进笔记；见 FloatingOutline.toggleFlag
  readPos: {},          // 文件路径 → 上次看到哪里（笔记：屏幕最上面第几行；PDF：第几页、这一页几分之几处、缩放），见 rememberPos
  pdfPlace: {},         // 笔记本路径 → {page, scale, ratio}：点笔记里的 PDF 链接重新打开时接着上次看的位置
};

// 名称排序用的比较：中文按拼音，数字按大小（"新分区 2" 排在 "新分区 10" 前面）
const collator = new Intl.Collator('zh', { numeric: true });
const byName = (a, b) => collator.compare(a.name, b.name);

// 笔记本图标的颜色：第一个笔记本紫色、第二个深蓝色（都取自你的 OneNote 截图），之后依次往下
// 前 6 个是最早的颜色，没挑过的笔记本、书架按这 6 个依次分（DEFAULT_COLOR_N）；后面是右键菜单里多出来的颜色，已经记下的序号不变
// 右键菜单最后还有"自定义…"：用取色器挑任意颜色，记下来的是颜色本身（'#rrggbb' 字符串），不是序号
const EXTRA_COLORS = ['#c50f1f', '#e3008c', '#8e562e', '#c19c00', '#6b8e23', '#00b294', '#0078d4', '#4f6bed', '#8764b8', '#00a2e8', '#69797e', '#393939'];
const EXTRA_COLOR_NAMES = ['红色', '玫红色', '棕色', '金色', '橄榄绿', '薄荷绿', '蓝色', '靛蓝色', '淡紫色', '天蓝色', '石板灰', '深灰色'];
const DEFAULT_COLOR_N = 6;
const NOTEBOOK_COLORS = ['#592c8e', '#014e89', '#0f7b0f', '#c239b3', '#ca5010', '#038387', ...EXTRA_COLORS];
const NOTEBOOK_COLOR_NAMES = ['紫色', '深蓝色', '绿色', '品红色', '橙色', '青色', ...EXTRA_COLOR_NAMES];

// 书架图标的颜色：和笔记本图标同一套颜色，右键书架可以自己挑；子书架跟着最上面那个书架，不单独挑
const SHELF_COLORS = NOTEBOOK_COLORS;
const SHELF_COLOR_NAMES = NOTEBOOK_COLOR_NAMES;

// 笔记本图标：照 OneNote 截图逐像素描下来的——19×24 的圆角本子，上方一条白色标签，右边三段装订扣
// 传入 color（比如 '#592c8e'），返回这个图标的 SVG 文本
const notebookSvg = (color) =>
  '<svg viewBox="0 0 22 24" class="onl-nb-svg">' +
  `<rect x="0" y="0" width="19" height="24" rx="2.5" fill="${color}"/>` +
  '<rect x="5" y="4" width="9" height="3.5" rx="0.8" fill="#fff"/>' +
  `<rect x="20" y="6" width="2" height="4" fill="${color}"/>` +
  `<rect x="20" y="12" width="2" height="2" fill="${color}"/>` +
  `<rect x="20" y="16" width="2" height="4" fill="${color}"/>` +
  '</svg>';

module.exports = class OneNoteLayoutPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadSettingsSafe());
    // 还没有 data.json.order（老版本升上来，四块还在 data.json 里）→ 马上存一次，拆成两个文件
    if (!this._bigText && !this.saveBlocked && this.nodeFs()) this.saveSoon();
    delete this.settings.doneLog; // 以前"今日完成"记的勾掉的方框；这个功能删掉了，旧记录也不再存
    // 窗口最上面那一行：以前默认"鼠标移到最上面时显示"，现在改成一直显示；1.30.33 改过一次（topBarV = 1），1.30.34 再改一次（topBarV = 2），以后在设置里改了照你改的
    if ((this.settings.topBarV || 0) < 2) { this.settings.topBar = 'always'; this.settings.topBarV = 2; this.saveSoon(); }
    // 置顶列表单独复制一份，免得改它时连默认设置里的那个空列表一起改了
    this.settings.pinned = Array.isArray(this.settings.pinned) ? this.settings.pinned.slice() : [];
    // 你新建的栏、各栏上次看的页也一样单独复制一份
    this.settings.libs = Array.isArray(this.settings.libs) ? this.settings.libs.slice() : [];
    this.settings.lastLibPaths = Object.assign({}, this.settings.lastLibPaths);
    // 左栏顶上选项的顺序也单独复制一份（见 navTabs、moveNavTab）
    this.settings.navOrder = Array.isArray(this.settings.navOrder) ? this.settings.navOrder.slice() : [];
    this.settings.shelves = Array.isArray(this.settings.shelves) ? this.settings.shelves.slice() : [];
    this.settings.shelfOf = Object.assign({}, this.settings.shelfOf);
    this.settings.shelfCollapsed = Object.assign({}, this.settings.shelfCollapsed);
    this.settings.hidden = Object.assign({ notebook: {}, section: {}, page: {} }, this.settings.hidden);
    // 正文右键菜单里"这一页"那一项，以前记成"这一页的菜单（页名 ›）" → 换成新名字，你在设置里关没关它不变
    for (const f of ['editorMenuHidden', 'editorMenuSeen']) if (Array.isArray(this.settings[f])) this.settings[f] = this.settings[f].map((x) => (x === '这一页的菜单（页名 ›）' ? '这一页' : x));
    this.settings.searchKinds = Object.assign({ notebook: true, section: true, page: true, heading: true, content: true }, this.settings.searchKinds);
    // 1.9.13 到 1.9.16 把 Obsidian 开窗口时的 600×600 也当成你调的大小记下了 → 只在升级后第一次清空一次
    if (this.settings.stickySizesV !== 2) { this.settings.stickySizes = {}; this.settings.stickySizesV = 2; }
    this.settings.tyl = Object.assign({}, TYL_DEFAULTS, this.settings.tyl);
    this.settings.read = Object.assign({}, READ_DEFAULTS, this.settings.read);
    this.settings.tufte = Object.assign({}, TUFTE_DEFAULTS, this.settings.tufte);
    // 笔记属性藏不藏：body 上有 onl-hide-props 这个记号就藏（styles.css）；插件停用时拿掉
    document.body.toggleClass('onl-hide-props', !this.settings.showProps);
    this.register(() => document.body.removeClass('onl-hide-props'));
    // 笔记正文宽度、Tufte 右侧页边：body 上有 onl-bodyw 这个记号、两个变量写在一段自己的样式里（styles.css）；插件停用时拿掉
    this.applyWidths();
    this.register(() => document.body.removeClass('onl-bodyw'));
    this.readStyle = new ReadStyle(this);
    this.setupRead();
    this.tufteStyle = new TufteStyle(this);
    this.setupTufte();
    // 图片：拖右下角改大小、右键剪切和复制原图（见 ImageTools）
    this.imageTools = new ImageTools(this);
    this.imageTools.enable();
    this.tylTheme = new TylTheme(this);
    this.sound = new DeskSound(this);
    this.register(() => this.sound.close());
    this.watchSounds(document);
    this.registerEvent(this.app.workspace.on('window-open', (_, win) => this.watchSounds(win.document)));
    this.addCommand({ id: 'toggle-sound', name: '音效：开 / 关', callback: async () => { this.settings.soundOn = !this.settings.soundOn; await this.save(); new Notice(this.settings.soundOn ? '音效开了' : '音效关了'); if (this.settings.soundOn) this.sound.play('tab'); } });
    this.addCommand({ id: 'toggle-type-sound', name: '打字声：开 / 关', callback: async () => { this.settings.typeSound = !this.settings.typeSound; await this.save(); new Notice(this.settings.typeSound ? '打字声开了' : '打字声关了'); } });
    this.setupTyl();
    this.settings.skin = Object.assign({}, SKIN_DEFAULTS, this.settings.skin);
    this.skinTheme = new SkinTheme(this);
    this.setupSkin();

    // 尺寸换算：styles.css 里所有尺寸都写成"OneNote 截图上的像素数 × --onl-u"
    // 一张 OneNote 截图是在 125% 的笔记本屏上量的，所以一个单位 = 0.8 个 DIP（DIP = 100% 缩放时的 1 个 CSS 像素）
    // --onl-u = 0.8 × 显示器缩放 ÷ devicePixelRatio 个 CSS 像素；devicePixelRatio = 显示器缩放 × Obsidian 的页面缩放
    //   → 换到 200% 的副屏、或者按 Ctrl+加号/减号 改 Obsidian 缩放，面板在屏幕上看着一样大（不跟着变）
    // 例：125% 屏、Obsidian 不缩放 → devicePixelRatio = 1.25 → 写 14.5 的字显示成 11.6 个 CSS 像素
    //     200% 副屏、Obsidian 缩放 83% → devicePixelRatio = 1.667 → 写 14.5 的字显示成 13.9 个 CSS 像素（屏幕上还是那么大）
    // 你按 Ctrl+加号/减号 改 Obsidian 缩放时窗口会触发 resize，这里跟着重新算
    this.keepUnit(window);
    // Obsidian 窗口变小时，拖出来的目录可能跑到窗口外面 → 重新放一次（attach 里会把它挪回窗口里）
    this.registerDomEvent(window, 'resize', () => { if (this.settings.outlinePos || this.settings.pdfOutlinePos) this.syncOutlines(); });

    // 窗口最上面那一行：主窗口和每个桌面小窗口各管各的（watchTopBar）
    this.applyTopBar();
    this.watchTopBar(window);
    // 命令"PDF 测速"：接下来 8 秒你在 PDF 里拖几下、滚轮放大几下，结束后弹出结果并复制到剪贴板（见 pdfSpeedTest）
    this.addCommand({ id: 'pdf-speed-test', name: 'PDF 测速：拖动和放大卡在哪里', callback: () => this.pdfSpeedTest() });
    // 中间那一行（文件标签）如果是因为标签页没放进标签组而整个不存在，这里补回来（见 repairMainTabs）
    this.app.workspace.onLayoutReady(() => window.setTimeout(() => this.repairMainTabs(), 800));
    // 新阅读器开着时：界面摆好 3 秒后在后台先备好一个引擎线程，第一次打开 PDF 也不用等引擎启动（见 takePdfWorker）
    this.app.workspace.onLayoutReady(() => window.setTimeout(() => {
      const pool = (this._pdfPool = this._pdfPool || []);
      if (!pool.length) pool.push(this.newPdfWorker());
    }, 3000));
    // 用的过程中也查：布局一变（开、关、挪标签页）就过 0.3 秒查一次，中间又出现不在标签组里的标签页 → 当场补上，并提示是在什么之后出现的
    this.app.workspace.onLayoutReady(() => this.registerEvent(this.app.workspace.on('layout-change', () => {
      clearTimeout(this._repairT);
      this._repairT = window.setTimeout(() => {
        if (this.repairMainTabs()) new Notice('OneNote 布局：中间的标签页刚才跑出了标签组（最上面那一行会不见），已经放回去了', 6000);
      }, 300);
    })));
    // 以前的版本把浮动笔记窗口的标签页直接挂在中间分栏下，"藏起来"的 class（onl-modal-host）因此加到了中间分栏上，一直没拿掉 → 拿掉
    this.app.workspace.onLayoutReady(() => { const r = this.app.workspace.rootSplit; if (r && r.containerEl) r.containerEl.removeClass('onl-modal-host'); });
    this.app.workspace.onLayoutReady(() => this.applyFrameStyle());
    // Obsidian 自带的文件列表、搜索、书签：你关掉过的，Obsidian 下次启动会重新打开 → 启动 1.5 秒后再关掉（closeSideTabs）
    this.app.workspace.onLayoutReady(() => window.setTimeout(() => this.closeSideTabs(), 1500));
    // 单击选中、按回车改名（照 Mac 访达）
    this.setupRenameKeys();
    // 正文右键菜单：设置里关掉的项不显示；"标记颜色"弹色块面板
    this.setupEditorMenuFilter();
    // 启动 3 秒后（等 Obsidian 读完所有文件）把笔记本文件夹里直接放着、没有分区的页放进分区（见 checkAllLoose）
    this.app.workspace.onLayoutReady(() => window.setTimeout(() => this.checkAllLoose(), 3000));
    // 每秒记一下右栏是你收着还是开着（见 syncRightMemory）
    this.registerInterval(window.setInterval(() => this.syncRightMemory(), 1000));
    // PDF 工作台（pdf2zh.exe）导入的书：工作台在库里建好笔记本以后，在笔记本文件夹里留一个 onl-import.json（说明见 pickupImport）
    //   Obsidian 开着时导入 → 工作台最后写这个文件，Obsidian 发现新文件就调 pickupImport
    //   Obsidian 关着时导入 → 下次打开 Obsidian、布局准备好以后，把库里所有的 onl-import.json 处理一遍
    this.app.workspace.onLayoutReady(() => {
      for (const f of this.app.vault.getFiles()) if (f.name === 'onl-import.json') this.pickupImport(f);
      this.registerEvent(this.app.vault.on('create', (f) => {
        if (f instanceof TFile && f.name === 'onl-import.json') window.setTimeout(() => this.pickupImport(f), 1500);
      }));
    });
    this.setupNewNoteFolder();
    this.setupFocusMode();
    // 新开桌面小窗口时 Obsidian 发 window-open，第二个参数是这个小窗口的 window
    this.registerEvent(this.app.workspace.on('window-open', (_, win) => this.watchTopBar(win)));
    this.registerEvent(this.app.workspace.on('window-close', () => this.refreshStickyList()));
    // 便笺里的字变了 → 底部按钮的开关跟着变；笔记的内容变了、多了、少了 → 便笺列表跟着变
    this.registerEvent(this.app.workspace.on('editor-change', (editor, info) => {
      const win = info && info.containerEl && info.containerEl.win;
      if (win && win !== window && win.onlPaintFormat) win.onlPaintFormat();
    }));
    for (const ev of ['modify', 'delete', 'rename']) this.registerEvent(this.app.vault.on(ev, () => this.refreshStickyList()));
    // 以前开过的便笺（记过颜色、大小、置顶、停靠的）也列进便笺列表
    for (const map of [this.settings.stickyColors, this.settings.stickySizes, this.settings.stickyTops, this.settings.stickyDock]) for (const path of Object.keys(map)) this.settings.stickyNotes[path] = true;
    this.registerEvent(this.app.workspace.on('layout-change', () => this.updateStickyBars()));
    this.registerEvent(this.app.workspace.on('file-open', () => this.updateStickyBars()));
    // 笔记改名、搬走 → 便笺的颜色、大小、置顶、停靠跟着新路径走；停靠着的便笺口上的名字也马上换
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      for (const map of [this.settings.stickyColors, this.settings.stickySizes, this.settings.stickyTops, this.settings.stickyDock, this.settings.pageMark, this.settings.stickyNotes, this.settings.stickyPos]) {
        if (map[oldPath] === undefined) continue;
        map[file.path] = map[oldPath];
        delete map[oldPath];
        this.save();
      }
      this.updateStickyBars();
    }));
    // 笔记删了 → 忘掉它的便笺颜色、大小、置顶、停靠、右栏的标记；显示这篇笔记的便笺（它只有这一个标签页）一起关掉
    // 这时 leaf 上的文件可能已经清空，所以看窗口 body 上 updateStickyBars 记下的路径
    this.registerEvent(this.app.vault.on('delete', (file) => {
      for (const map of [this.settings.stickyColors, this.settings.stickySizes, this.settings.stickyTops, this.settings.stickyDock, this.settings.pageMark, this.settings.stickyNotes, this.settings.stickyPos]) {
        if (map[file.path] !== undefined) { delete map[file.path]; this.save(); }
      }
      (this._barWins || new Set()).forEach((win) => {
        if (win !== window && !win.closed && win.document.body.hasClass('onl-sticky') && win.document.body.dataset.onlStickyPath === file.path) this.closeSmallWindow(win);
      });
    }));
    // Obsidian 启动时恢复的桌面小窗口可能比插件先开好，window-open 收不到 → 布局好了再把所有窗口过一遍
    this.app.workspace.onLayoutReady(() => this.app.workspace.iterateAllLeaves((l) => {
      const win = l.getContainer() && l.getContainer().win;
      if (win) this.watchTopBar(win);
    }));

    // 拖动在任何地方结束（松手、按 Esc、拖到窗口外面）都清掉拖动状态：正在拖的那一行恢复原样，紫线和浅紫底都拿掉
    const endDrag = () => {
      this.drag = null;
      document.body.removeClass('onl-dragging');
      document.querySelectorAll('.is-dragging').forEach((d) => d.removeClass('is-dragging'));
      document.querySelectorAll('.onl-drop-before, .onl-drop-after, .onl-drop-into')
        .forEach((d) => d.removeClass('onl-drop-before', 'onl-drop-after', 'onl-drop-into'));
    };
    this.registerDomEvent(document, 'dragend', endDrag, true);
    this.registerDomEvent(document, 'drop', () => setTimeout(endDrag, 0), true);
    this.setupSplitDrop();

    // 从电脑里拖文件进 Obsidian：没落在能接住的视图上时（右侧栏标题条、标签栏、空白处……），
    // 浏览器默认会"打开这个 file:// 地址"，被 Obsidian 当成外部链接，弹出"Open external link?"
    // 在窗口上先挡住这种导航。只挡导航，不挡各个视图自己的拖放（正文插入、文件列表复制、右栏页列表都照常）
    const isOsFileDrag = (e) => !!(e.dataTransfer && e.dataTransfer.types && Array.from(e.dataTransfer.types).includes('Files'));
    for (const type of ['dragenter', 'dragover', 'drop']) {
      this.registerDomEvent(document, type, (e) => { if (isOsFileDrag(e)) e.preventDefault(); }, true);
    }

    this.registerView(NAV_VIEW, (leaf) => new NavView(leaf, this));
    this.registerView(PAGES_VIEW, (leaf) => new PagesView(leaf, this));
    this.registerView(OUTLINE_VIEW, (leaf) => new OutlineWindowView(leaf, this, 'md'));
    this.registerView(STICKY_LIST_VIEW, (leaf) => new StickyListView(leaf, this));
    // 便笺全关掉以后也能打开便笺列表：最左边那一列图标里的"便笺列表"，或者命令面板里的"便笺列表"
    if (Platform.isDesktopApp) {
      this.addRibbonIcon('sticky-note', '便笺列表', () => this.openStickyList(window));
      this.addCommand({ id: 'sticky-list', name: '便笺列表', callback: () => this.openStickyList(window) });
    }
    this.registerView(OUTLINE_PDF_VIEW, (leaf) => new OutlineWindowView(leaf, this, 'pdf'));
    this.registerView(PDFIUM_VIEW, (leaf) => new PdfiumView(leaf, this));
    this.applyPdfReader();
    // 上次关 Obsidian 时开着的 PDF 窗口要等界面恢复好才有：那时再查一遍，Obsidian 自带阅读器的窗口换成新阅读器
    this.app.workspace.onLayoutReady(() => this.applyPdfReader());
    this.register(() => { const vr = this.app.viewRegistry; if (vr && vr.typeByExtension && vr.typeByExtension.pdf === PDFIUM_VIEW) vr.typeByExtension.pdf = 'pdf'; });
    // 打开一篇笔记：它在笔记本里 → 左栏换到这个笔记本所在的那一栏，并记下这一页（存进设置，重开 Obsidian 也记得）；
    // 不在任何笔记本里 → 左栏不换边，也记下这一页
    // 桌面小窗口（便笺）、浮动窗口里打开的不算。怎么分？
    //   当前选中的窗口在主窗口外面（便笺），而且它打开的就是这一篇 → 便笺里开的，不记
    //   主窗口中间最近用过的那个窗口，打开的不是这一篇（比如 Obsidian 启动时重新打开了桌面上的便笺）→ 不记
    //   浮动窗口里开的 → 不记
    //   其它（你在右栏页列表、左栏、标签上点一页，它在主窗口中间打开）→ 记下这一页，左栏换到对应那边
    // 例：Obsidian 启动时把桌面上的便笺"RSI项目"重新打开 → 这一次不记，左栏这一栏上次看的还是你上次在主窗口里看的那一页
    // 不管从哪里打开了一个文件（右栏点页、左栏、搜索、链接），右栏页列表的深色底都跟到打开的这一页
    this.registerEvent(this.app.workspace.on('file-open', () => window.setTimeout(() => this.renderPageMarks(), 0)));
    this.registerEvent(this.app.workspace.on('file-open', (f) => {
      if (!(f instanceof TFile)) return;
      const act = this.app.workspace.activeLeaf;
      if (act && act.getRoot() !== this.app.workspace.rootSplit && act.view && act.view.file === f && act.getContainer && act.getContainer().win !== window) return;
      const leaf = this.app.workspace.getMostRecentLeaf(this.app.workspace.rootSplit);
      if (!leaf || !leaf.view || leaf.view.file !== f) return;
      const nb = this.notebookOf(this.sectionOf(f) || f.parent);
      // 不在任何笔记本里的文件（比如用快速切换、搜索、链接打开的库里别处的笔记）→ 也记成上次看的，左栏不换边
      if (!nb) {
        if (this.settings.lastNotePath !== f.path) { this.settings.lastNotePath = f.path; this.save(); }
        return;
      }
      // 这一页在哪一栏的笔记本里（笔记本、资源库、你新建的栏）→ 换到那一栏，并记成那一栏上次看的页
      const tab = this.navTabOf(nb);
      if (this.lastPathOf(tab) !== f.path) { this.setLastPath(tab, f.path); this.save(); }
      this.setNavMode(tab);
    }));
    this.addSettingTab(new OneNoteSettingTab(this.app, this));

    // PDF：高亮、双击跳回笔记、右键摘录、选区上方的"摘录"按钮、笔记里的 PDF 链接在左边打开
    this.registerEvent(this.app.workspace.on('layout-change', () => this.hookPdfViews()));
    this.registerEvent(this.app.metadataCache.on('resolved', () => { this._pdfLinksCache = null; this.redrawHighlightsSoon(); }));
    this.registerEvent(this.app.metadataCache.on('changed', () => { this._pdfLinksCache = null; this.redrawHighlightsSoon(); }));
    this.registerDomEvent(document, 'contextmenu', (e) => this.onPdfContextMenu(e), true);
    this.registerDomEvent(document, 'dblclick', (e) => this.onPdfDblClick(e), true);
    this.registerDomEvent(document, 'mouseup', (e) => this.onPdfMouseUp(e));
    this.registerDomEvent(document, 'mousedown', (e) => { if (this.excerptBtn && e.target !== this.excerptBtn && !this.excerptBtn.contains(e.target)) this.hideExcerptButton(); }, true);
    // 笔记里点链接时，Obsidian 调用 workspace.openLinkText 打开链接指向的文件；插件在它前面先看一眼：
    //   链接指向 PDF、点的时候没按 Ctrl/Cmd（按了是要在新标签页打开）→ 交给 openPdfLinkBeside，在左边的 PDF 窗口里翻到那一处
    //   别的链接 → 照常交给 Obsidian
    // 例：右边笔记里点摘录下面那行 [[书.pdf#page=12&selection=3,0,5,8|书, 第 12 页]] → 左边的 PDF 翻到第 12 页、选中那段字，右边的笔记不动
    // 插件停用时换回 Obsidian 原来的 openLinkText
    const ws = this.app.workspace;
    const origOpenLinkText = ws.openLinkText;
    const plugin = this;
    ws.openLinkText = async function (linktext, sourcePath, newLeaf, openViewState) {
      if (!newLeaf && await plugin.openPdfLinkBeside(linktext, sourcePath)) return;
      return origOpenLinkText.apply(this, arguments);
    };
    this.register(() => { ws.openLinkText = origOpenLinkText; });
    // 记住最近用过的那个笔记窗口：没在读书时，摘录就插进它
    this.registerEvent(this.app.workspace.on('active-leaf-change', (leaf) => { if (leaf && leaf.view instanceof MarkdownView) this.lastMdLeaf = leaf; }));
    this.addCommand({ id: 'excerpt', name: '把 PDF 里选中的文字摘录到右栏', callback: () => this.excerpt() });
    // 目录放进右侧栏 / 放回笔记上（右侧栏里的目录右上角 × 也是放回去）
    this.addCommand({ id: 'outline-side', name: '目录：放到右侧栏 / 放回笔记上', callback: () => {
      const leaf = (this.outlineLeaves || {}).md;
      if (this.outlineWinHost('md') && leaf && leaf.getContainer().win === window) this.closeOutlineWindow('md'); else this.openOutlineSide('md');
    } });

    // 画板：编辑模式里把画板那三行换成可以拖动的画板
    this.registerEditorExtension(boardField(this));
    this.addCommand({
      id: 'insert-board',
      name: '插入画板',
      editorCallback: (editor, view) => this.insertBoard(editor, view),
    });
    // 代码块：Obsidian 自带的"插入代码块"插进去的是 python 代码块（takeOverCodeblock）；在代码块里打字时补全这个代码块前面写过的名字（CodeVarSuggest）
    this.takeOverCodeblock();
    // 导出 PDF 以后不用预览打开 PDF，改成在访达里打开 PDF 所在的文件夹、选中它（pdfShowInFinder）
    this.pdfShowInFinder();
    this.registerEditorSuggest(new CodeVarSuggest(this.app));
    // 代码块的颜色照 claude.ai 渲染的代码页（pyTokens）：编辑模式 pyColorExtension、阅读模式 pyColorPost
    this.registerEditorExtension(pyColorExtension());
    this.registerMarkdownPostProcessor(pyColorPost);
    // 折叠选中的一段字（说明见 FOLD_OPEN 那一节）
    this.registerEditorExtension(foldExtension(this));
    // dp[i][j] 照原样显示，不被 Obsidian 当成链接藏掉 [j]（见 plainRefs）
    this.registerEditorExtension(plainRefExtension());
    this.registerMarkdownPostProcessor(foldReadPost(this), 100);
    const foldPdfBack = foldPdfPatch();
    if (foldPdfBack) this.register(foldPdfBack);
    this.addCommand({ id: 'fold-selection', name: '折叠选中的部分 / 取消折叠', editorCallback: (editor) => { const cm = editor.cm, at = foldsAtSelection(cm); if (at.length && !foldWanted(cm, at)) foldCancel(cm, at); else foldSelection(cm); } });
    this.watchMdPos();   // 记住每篇笔记看到哪里，下次打开翻回去（PDF 的在 PdfiumView 里记）
    this.registerEvent(this.app.workspace.on('editor-menu', (menu, editor, view) => {
      menu._onlEditor = true;
      // 折叠、取消折叠：
      //   右键点在"···"或小箭头上 → 只有"取消折叠"，取消点到的这一个
      //   光标或选中的字碰到折叠 → 有"取消折叠"，取消碰到的那几个
      //   碰到的折叠是展开着的 → 还有"收起"：长答案看到一半，不用滚回开头点小箭头
      //   选中了字，而且不全在折叠里面 → 有"折叠"；里面已经有折叠 → 合成一个大的
      //   Mac 上没选字时右键会自动选中鼠标底下那个词（_ctxEmptySel 是 true）→ 不是你选的，不显示"折叠"
      if (editor.cm) {
        const cm = editor.cm, hit = foldClicked(cm), at = hit ? [hit] : foldsAtSelection(cm);
        const auto = cm.dom.ownerDocument === document && this._ctxEmptySel;
        const item = (key, icon, fn) => menu.addItem((i) => { i._onlKey = key; i.setTitle(key).setIcon(icon).onClick(fn); });
        if (!hit && !auto && foldWanted(cm, at)) item('折叠', 'fold-vertical', () => foldSelection(cm));
        const opened = at.filter((f) => cm.state.field(foldField).open.has(f.from));
        if (opened.length) item('收起', 'chevrons-down-up', () => foldClose(cm, opened));
        if (at.length) item('取消折叠', 'unfold-vertical', () => foldCancel(cm, at));
      }
      menu.addItem((i) => i.setTitle('插入画板').setIcon('layout-dashboard').onClick(() => this.insertBoard(editor, view)));
      // 标记颜色：右键菜单里这一行直接是一排色块（黄、浅红、深红、暗红）和一块橡皮（去掉标记），点哪个标哪个（setMarkColor）
      //   Mac 上右键菜单默认是系统菜单，只能放文字 → 正文的右键菜单改用 Obsidian 自己画的菜单（setUseNativeMenu(false)），色块才放得进去
      //   这个版本的 Obsidian 没有 setUseNativeMenu → 这一行是文字"标记颜色"，点了在右键的地方弹出色块面板（markPalette）
      menu._onlEditor = true;
      if (typeof menu.setUseNativeMenu === 'function') menu.setUseNativeMenu(false);
      menu.addItem((i) => {
        i._onlKey = '标记颜色';
        i.setIcon('highlighter').setTitle('标记颜色');
        if (typeof menu.setUseNativeMenu !== 'function' || !i.titleEl) {
          const wholeLine = this._ctxEmptySel;
          i.onClick(() => this.markPalette(this._ctxAt || null, { onPick: (c) => this.setMarkColor(editor, c, wholeLine), onStrike: () => this.toggleStrike(editor, wholeLine) }));
          return;
        }
        i.titleEl.empty();
        const row = i.titleEl.createDiv('onl-menu-swatches');
        // 右键之前没选中文字（Mac 右键会自动选中鼠标底下那个词）、这一行是标题 → 标整个标题，不只标那个词
        const wholeLine = this._ctxEmptySel;
        const pick = (c) => (e) => { e.preventDefault(); e.stopPropagation(); menu.hide(); this.setMarkColor(editor, c, wholeLine); };
        for (const c of ['黄'].concat(MARK_COLORS)) {
          const d = row.createDiv({ cls: 'onl-markpal-dot onl-markpal-' + c, attr: { 'aria-label': c } });
          d.addEventListener('click', pick(c));
        }
        const er = row.createDiv({ cls: 'onl-markpal-erase', attr: { 'aria-label': '去掉标记' } });
        setIcon(er, 'eraser');
        er.addEventListener('click', pick(null));
        // 删除线：和色块在同一行，点一下加上，再点去掉（toggleStrike）
        const st = row.createDiv({ cls: 'onl-markpal-erase', attr: { 'aria-label': '删除线' } });
        setIcon(st, 'strikethrough');
        st.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); menu.hide(); this.toggleStrike(editor, wholeLine); });
        // 点这一行色块以外的地方：什么都不做（菜单照常关掉）
        i.onClick(() => {});
      });
      // 笔记正文里右键（主窗口、便笺都是）→ 在访达中显示（Windows 上叫"在资源管理器中显示"）：打开这篇笔记所在的文件夹、选中它的 .md 文件
      if (view && view.file && Platform.isDesktopApp) {
        menu.addItem((i) => i.setTitle(Platform.isMacOS ? '在访达中显示' : '在资源管理器中显示').setIcon('folder-open').onClick(() => this.showInSystem(view.file)));
      }
      // 这篇笔记是某个分区里的一页 → 菜单最后加一项"这一页"，鼠标移上去展开的二级菜单和页列表里右键这一页一样
      //   （新建页、置顶、在新标签页中打开、重命名、移动到、导出为 PDF、删除页……）
      // 例：正文里右键"测试页" → 最后一项"这一页 ›" → 导出为 PDF…
      if (view && view.file && view.file.extension === 'md' && this.sectionOf(view.file)) {
        const page = view.file;
        menu.addSeparator();
        this.addSubmenu(menu, '这一页', 'file-text', null, (sub) => this.itemMenu(null, 'page', page, null, sub));
      }
    }));
    this.addCommand({
      id: 'global-search',
      name: '全局搜索',
      // ⌘F（Windows 上 Ctrl+F）→ 插件自己的搜索窗口（见下面 takeCmdF：拿掉 Obsidian"页内查找"默认的 ⌘F）
      hotkeys: [{ modifiers: ['Mod'], key: 'f' }],
      callback: () => new SearchModal(this.app, this).open(),
    });
    this.takeCmdF();
    // ⌘E → 目录上的"专注"（眼睛）：正文变空白、看着标题背；再按 → 正文回来（见 setRecite）
    //   ⌘E 本来是 Obsidian 切换阅读模式的键 → 拿过来（takeKey），阅读模式还能点标签栏右边的菜单切换，或者自己在 Obsidian 快捷键里另设一个
    this.setupRightHeights();
    this.registerEvent(this.app.workspace.on('editor-change', (editor, info) => {
      if (!this.newBoards || !this.newBoards.size || !info || !info.file) return;
      const path = info.file.path;
      window.clearTimeout(this._boardTimer);
      this._boardTimer = window.setTimeout(() => { if (info.file && info.file.path === path) this.tidyBoards(editor, path); }, 800);
    }));
    this.addCommand({ id: 'recite', name: '专注：正文变空白，看着标题背', hotkeys: [{ modifiers: ['Mod'], key: 'e' }], callback: () => this.setRecite(!this.reciteOn) });
    this.takeKey('markdown:toggle-preview', 'e');
    // ⌘I → 删除线（正文见 toggleStrike；鼠标停在目录的标题上 → 给那个标题加，见 outlineKey）。⌘I 本来是 Obsidian 的斜体 → 拿过来
    this.addCommand({ id: 'strike', name: '删除线', hotkeys: [{ modifiers: ['Mod'], key: 'i' }], editorCallback: (editor) => this.toggleStrike(editor) });
    this.takeKey('editor:toggle-italics', 'i');
    // 标红旗：默认没有快捷键，在插件设置"快捷键"里设
    this.addCommand({ id: 'flag', name: '标红旗（目录里的标题）', callback: () => this.flagKey() });
    // 荧光笔：每种颜色一条命令（标黄、标浅红、标深红、标暗红、去掉标记），快捷键在插件设置"荧光笔快捷键"里设（见 MARK_CMDS）
    for (const [id, name, c] of MARK_CMDS) this.addCommand({ id, name, editorCallback: (editor) => this.setMarkColor(editor, c) });
    this.addCommand({
      id: 'open-panels',
      name: '打开笔记本和页列表',
      callback: () => this.openPanels(true),
    });
    // 右键「添加到 Obsidian」：Windows 资源管理器的右键里跑的是插件目录下的 onel-add.ps1，
    //   Mac 访达的右键「快速操作 → 添加到 Obsidian」跑的是 添加到 Obsidian.workflow 里的 onel-add.sh；
    // 这两个脚本都把选中的文件转成 obsidian://onel-add?file=<编码后的路径> 交给 Obsidian，这里接住
    // 收到以后把文件复制成"临时"笔记本里的一页（见 addExternalFile）
    if (this.registerObsidianProtocolHandler) {
      this.registerObsidianProtocolHandler('onel-add', (params) => {
        if (params && params.file) this.addExternalFile(params.file);
      });
    }

    // 打开了别的页：如果这一页在某个分区（或子文件夹）里，就把它记成当前分区（和当前子文件夹），以及这里上次打开的页
    this.registerEvent(this.app.workspace.on('file-open', (file) => {
      const activeLeaf = this.app.workspace.getMostRecentLeaf();
      // 最近用的窗口显示的是不是这个文件？
      //   是 → 照常往下走
      //   不是 → 只刷新左右栏，不配 PDF、不记当前页：这是后台的窗口在加载文件，不是你在那个窗口里打开它
      // 例：上次关 Obsidian 时是"左 PDF、右书页"→ 重新打开：别的窗口先成了最近用的窗口；
      //     这时右边的书页才加载完、发出"打开了文件"→ 以前会把那个窗口当成读这篇书页的窗口，在它旁边再分出一个 PDF
      if (file instanceof TFile && !(activeLeaf && activeLeaf.view && activeLeaf.view.file === file)) { this.refresh(); return; }
      // 打开文件的窗口不在主窗口中间（桌面便笺、桌面小窗口、左右栏）→ 不记成当前分区、不配 PDF、不关读书的 PDF，只刷新
      // 例：读着 DeepSeek-Coder（左 PDF 右书页），点了一下桌面上的便笺"11.23完成事项" → 右栏不会变成便笺所在的分区，左边 PDF 也不会被关掉
      if (activeLeaf && activeLeaf.getRoot() !== this.app.workspace.rootSplit) { this.refresh(); return; }
      // 打开/换到一篇 PDF → 接着上次的页码与比例（点笔记里的 PDF 链接也会走到这里）
      if (file instanceof TFile && file.extension === 'pdf') {
        if (activeLeaf) { this.watchPdfPages(activeLeaf); this.restorePdfPlace(activeLeaf, 500); }
      }
      // 点进了读书时左边的 PDF → 当前分区不换（不然右栏会变成整本书那个分区）
      if (this.pair && activeLeaf === this.pair.pdfLeaf) { this.refresh(); return; }
      // 用别的方式（比如左边文件列表）打开了一篇小节笔记 → 左边也打开 PDF；打开了普通笔记 → 关掉左边的 PDF
      if (file instanceof TFile && activeLeaf && !this.syncing) this.syncBookPane(activeLeaf, file);
      // 这一页在分区（或分区里的子文件夹）里 → 记成当前选中的，并记成这个分区（或子文件夹）上次打开的页
      //   正文盖着空白页、这次报的"打开"就是空白页底下原来那一页（你只是点了一下那个窗口）→ 不换：左栏、右栏留在空白页那个子文件夹
      //     以前会换成底下那一页所在的分区：空白页写着「你好」，右栏却列着别的分区的页
      const underBlank = this.emptyHolder && activeLeaf === this.emptyLeaf && file === this.emptyFile;
      if (file instanceof TFile && !underBlank) {
        const holder = this.holderOf(file);
        if (holder) {
          if (!this.isBookPdf(file)) this.settings.lastPage[holder.path] = file.path;
          this.setCurrent(holder);
          this.revealInNav(holder);
        }
      }
      this.refresh();
    }));
    this.registerEvent(this.app.workspace.on('layout-change', () => this.decorateAll()));
    // 正在新阅读器里拖动页面（pvGrabbing）→ 先不重画，记进 afterGrab，松手后再做（不和拖动抢时间，见 PdfiumView.bindInput）
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => { if (this.pvGrabbing) this.deferGrab('decorate', () => this.decorateAll()); else this.decorateAll(); }));
    // 打开笔记、改了内容（加了或删了旁注）也跟着更新右边要不要留页边
    // 盖着空白页的窗口里换成了别的笔记（不是插件的 openPage 打开的，比如点了链接、快速切换）→ 空白页不要了
    //   只是点了一下那个窗口、点了侧栏（开着的还是原来那一页）→ 空白页留着
    this.registerEvent(this.app.workspace.on('file-open', () => {
      if (this.emptyHolder && (!this.emptyLeaf || !this.emptyLeaf.view || this.emptyLeaf.view.file !== this.emptyFile)) this.emptyHolder = null;
      this.decorateAll();
    }));
    this.registerEvent(this.app.vault.on('modify', (f) => {
      if (f.extension !== 'md') return;
      this.app.workspace.getLeavesOfType('markdown').forEach((l) => { if (l.view.file === f) this.syncMarginNote(l.view); });
    }));

    // 笔记库里新建、删除、改名时重画；改名时把记住的颜色和上次打开页搬到新路径上
    this.registerEvent(this.app.vault.on('create', (f) => { this.refreshSoon(); this.routeLooseSoon(f); }));
    this.registerEvent(this.app.vault.on('delete', (file) => {
      // 删掉的是置顶的东西，或者置顶的东西所在的文件夹 → 从置顶区去掉
      const left = this.settings.pinned.filter((x) => x.path !== file.path && !x.path.startsWith(file.path + '/'));
      if (left.length !== this.settings.pinned.length) { this.settings.pinned = left; this.save(); }
      // 删掉的是收起的笔记本 → 收起的记号也去掉：不然以后建一个同名的，一出生就是收起的
      if (this.settings.stashed[file.path]) { delete this.settings.stashed[file.path]; this.save(); }
      this.refreshSoon();
    }));
    // 新建、改名搬进来的文件落在笔记本最外层、笔记本里已经有分区 → 放进分区（routeLooseSoon）
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      this.movePaths(oldPath, file.path);
      this.refreshSoon();
      this.routeLooseSoon(file);
    }));

    // 悬浮目录：给每个打开的笔记视图配一个
    this.outlines = new Map(); // 笔记视图 → 这个视图上的悬浮目录（FloatingOutline）
    document.body.removeClass('onl-outline-pop'); // 1.30.23 错加在主窗口上的 class（会藏掉主窗口的标签栏）：插件一加载就拿掉
    const syncOutlines = () => { if (this.pvGrabbing) this.deferGrab('outlines', () => this.syncOutlines()); else this.syncOutlines(); };
    this.registerEvent(this.app.workspace.on('layout-change', syncOutlines));
    this.registerEvent(this.app.workspace.on('active-leaf-change', syncOutlines));
    this.registerEvent(this.app.workspace.on('file-open', syncOutlines));
    // 什么时候重新取标题：
    //   笔记内容变了（比如你加了一个标题）→ 'changed'
    //   Obsidian 刚读完一个笔记的标题 → 'resolve'；刚启动时 Obsidian 还在后台读，这时打开的笔记一开始拿不到标题，读完后靠它补上
    //   Obsidian 把改过的笔记都读完了 → 'resolved'（每次改完笔记都会来一次）：只补还没取到标题的笔记目录；
    //     PDF 的目录（书签）和笔记内容无关，不跟着重建（以前每打几个字就把所有目录、包括 PDF 书签都重建一遍，很卡）
    const rebuildFor = (file) => { for (const o of this.outlines.values()) if (o.view.file === file && !o.isPdf) o.rebuild(); };
    this.registerEvent(this.app.metadataCache.on('changed', rebuildFor));
    this.registerEvent(this.app.metadataCache.on('resolve', rebuildFor));
    this.registerEvent(this.app.metadataCache.on('resolved', () => { for (const o of this.outlines.values()) if (!o.isPdf && !(o.nodes && o.nodes.length)) o.rebuild(); }));

    this.app.workspace.onLayoutReady(async () => {
      // 以前单独装过的"悬浮目录"插件：功能已经合进来了，停用它，免得一个笔记上出现两个目录
      const old = 'floating-outline-cn';
      if (this.app.plugins.enabledPlugins.has(old)) {
        await this.app.plugins.disablePluginAndSave(old);
        new Notice('悬浮目录已经合并进"OneNote 布局"，旧的"悬浮目录"插件已停用，可以在第三方插件里删掉它。', 10000);
        // 旧插件停用后，它启动时排好的"画目录"可能还会再跑一次：过一会儿再清一遍它画出来的目录
        setTimeout(() => this.syncOutlines(), 300);
        setTimeout(() => this.syncOutlines(), 1500);
      }
      this.syncOutlines();
      await this.ensureRoot();
      // 右栏现在是什么状态就记成什么状态：你收着，以后切文件、重开 Obsidian 都不会自动弹出来
      const rs = this.app.workspace.rightSplit;
      if (rs) { this.settings.rightOpenNotes = !rs.collapsed; this._rightLast = !!rs.collapsed; }
      await this.openPanels();
      this.sizeSidebarsOnce();
      this.refresh();
    });
  }

  // 在光标所在的那一行下面插入一块空画板（800×450），并先生成一张空白整图
  async insertBoard(editor, view) {
    const file = view.file;
    if (!file) return;
    const id = Math.random().toString(36).slice(2, 8);
    const img = await this.attachmentPath(`画板-${id}.png`, file.path);
    const data = { id, w: 800, h: 450, img, items: [] };
    const rel = relativePath(file.parent ? file.parent.path.replace(/^\/$/, '') : '', img);
    const text = `<!-- onl-board ${JSON.stringify(data)} -->\n![画板](<${rel}>)\n<!-- /onl-board -->\n`;
    const line = editor.getCursor().line;
    const lineText = editor.getLine(line);
    // 光标那一行有字 → 插在它下面；是空行 → 就插在这一行
    if (lineText.trim()) editor.replaceRange('\n' + text, { line, ch: lineText.length });
    else editor.replaceRange(text, { line, ch: 0 });
    await this.renderBoardImage(data);
    (this.newBoards || (this.newBoards = new Map())).set(id, { data, path: file.path, gone: false });
  }
  // 正文改过以后（0.8 秒内不再改）调用：这次打开 Obsidian 以后插入的、还没放过东西的画板
  //   从正文里没了（⌘Z、整块删掉）→ 它那张空白整图移到废纸篓
  //   又回来了（⌘⇧Z、粘到别处）→ 重新生成那张整图
  //   放过东西了 → 不再管它，图片留着
  async tidyBoards(editor, path) {
    if (!this.newBoards || !this.newBoards.size) return;
    const text = editor.getValue();
    for (const [id, b] of this.newBoards) {
      const line = text.split('\n').find((l) => l.includes('<!-- onl-board') && l.includes(`"id":"${id}"`));
      if (line && !line.includes('"items":[]')) { this.newBoards.delete(id); continue; }
      if (line) {
        b.path = path;
        if (b.gone) { b.gone = false; await this.renderBoardImage(b.data); }
      } else if (b.path === path && !b.gone) {
        const img = this.app.vault.getAbstractFileByPath(b.data.img);
        b.gone = true;
        if (img instanceof TFile) await this.app.fileManager.trashFile(img);
      }
    }
  }

  // 新附件放在哪里：按 Obsidian 设置里"新附件的默认位置"；拿不到这个设置时放在笔记旁边
  async attachmentPath(name, notePath) {
    const fm = this.app.fileManager;
    if (fm && typeof fm.getAvailablePathForAttachment === 'function') {
      try { return await fm.getAvailablePathForAttachment(name, notePath); } catch (e) { /* 换下面的办法 */ }
    }
    const dir = notePath.includes('/') ? notePath.slice(0, notePath.lastIndexOf('/')) : '';
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
    // freeName 返回的名字不带扩展名，要自己接上：例 "图" + ".png" → "图.png"（被占用时是 "图 2.png"）
    return normalizePath((dir ? dir + '/' : '') + this.freeName(dir || '/', base, ext) + ext);
  }

  // 把画板里的图按位置拼成一张 PNG，存到 data.img；按 2 倍大小画，在高分辨率屏幕上也清楚
  async renderBoardImage(data) {
    const blob = await this.drawItems(data.items, { x: 0, y: 0, w: data.w, h: data.h });
    const buf = await blob.arrayBuffer();
    const existing = this.app.vault.getAbstractFileByPath(data.img);
    if (existing instanceof TFile) await this.app.vault.modifyBinary(existing, buf);
    else {
      const dir = data.img.includes('/') ? data.img.slice(0, data.img.lastIndexOf('/')) : '';
      if (dir && !this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
      await this.app.vault.createBinary(data.img, buf);
    }
  }

  // 把 items 里的图按各自的位置画到一张图上，返回 PNG
  // box 是要画的那一块（画板坐标）：存整图时是整块画板 { x: 0, y: 0, w, h }；复制几张图时是刚好框住这几张图的那一块
  // 按 2 倍大小画，在高分辨率屏幕上也清楚
  async drawItems(items, box) {
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(box.w * scale));
    canvas.height = Math.max(1, Math.round(box.h * scale));
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.translate(-box.x, -box.y);
    for (const it of items) {
      const file = this.app.vault.getAbstractFileByPath(it.src);
      if (!(file instanceof TFile)) continue;
      // 图片要先从笔记库里读成文件内容再画：直接用 Obsidian 的 app:// 地址加载的图片，画上去以后整块画布会被浏览器锁住，存不成 PNG
      const buf = await this.app.vault.readBinary(file);
      const type = file.extension === 'svg' ? 'image/svg+xml' : `image/${file.extension === 'jpg' ? 'jpeg' : file.extension}`;
      const url = URL.createObjectURL(new Blob([buf], { type }));
      const img = await new Promise((res) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = () => res(null);
        im.src = url;
      });
      if (img) ctx.drawImage(img, it.x, it.y, it.w, it.h);
      URL.revokeObjectURL(url);
    }
    return new Promise((res) => canvas.toBlob(res, 'image/png'));
  }

  // 把一张 PNG 放进系统剪贴板，之后可以粘贴到别的软件里
  // 先用 Electron 自带的剪贴板（马上就写好）；用不了（比如在手机上）再用网页的剪贴板接口
  async copyImageBlob(blob) {
    try {
      const { clipboard, nativeImage } = require('electron');
      clipboard.writeImage(nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer())));
    } catch (e) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    }
  }

  // 第一次启用时把左栏设成 177、右栏设成 178 个屏幕像素宽（你 OneNote 截图上量出来的宽度）
  sizeSidebarsOnce() {
    if (this.settings.sized) return;
    const ws = this.app.workspace;
    const css = (screenPx) => Math.round(screenPx / window.devicePixelRatio);
    for (const [split, w] of [[ws.leftSplit, 177], [ws.rightSplit, 178]]) {
      if (split && typeof split.setSize === 'function') split.setSize(css(w));
    }
    this.settings.sized = true;
    this.save();
  }

  notebookColor(notebook) {
    let i = this.settings.nbColors[notebook.path];
    if (i === undefined) {
      i = Object.keys(this.settings.nbColors).length % DEFAULT_COLOR_N;
      this.settings.nbColors[notebook.path] = i;
      this.save();
    }
    return typeof i === 'string' ? i : (NOTEBOOK_COLORS[i] || NOTEBOOK_COLORS[0]); // 字符串 = 自定义的颜色
  }

  // 书架最上面那个（自己就是顶层 → 返回自己）
  shelfRoot(sh) {
    const seen = new Set();
    let x = sh;
    while (x && !seen.has(x.id)) {
      seen.add(x.id);
      const par = this.shelfParent(x);
      if (!par) break;
      x = par;
    }
    return x;
  }

  // 书架的图标颜色：子书架和最上面那个书架一个颜色（改色也只改最上面那个）
  // 没挑过 → 按它是本库第几个顶层书架分一个，和笔记本图标一样是固定的
  shelfColor(sh) {
    const root = this.shelfRoot(sh);
    if (!root) return SHELF_COLORS[0];
    let i = this.settings.shelfColors[root.id];
    if (i === undefined || i === null) {
      const top = this.settings.shelves.filter((x) => x.tab === root.tab && !this.shelfParent(x));
      i = Math.max(0, top.indexOf(root)) % DEFAULT_COLOR_N;
      this.settings.shelfColors[root.id] = i;
      this.saveSoon();
    }
    return typeof i === 'string' ? i : (SHELF_COLORS[i] || SHELF_COLORS[0]); // 字符串 = 自定义的颜色
  }

  // 按 settings.topBar 给 body 加上对应的 class，styles.css 里按这个 class 决定那一行怎么显示
  applyTopBar() {
    const b = document.body;
    b.removeClass('onl-bar-hover', 'onl-bar-never', 'onl-bar-peek');
    if (this.settings.topBar === 'hover') b.addClass('onl-bar-hover');
    if (this.settings.topBar === 'never') b.addClass('onl-bar-never');
    // Obsidian 会把主窗口 body 上的 class 抄到桌面小窗口，onl-bar-peek 也会被抄过去，所以小窗口用自己的 onl-pop-auto、onl-pop-peek
    // 桌面小窗口没有别的地方能拖动和关闭，所以 topBar 是 'never' 时也按 'hover' 处理
    const auto = this.settings.topBar !== 'always';
    (this._barWins || new Set()).forEach((win) => {
      if (win === window || win.closed) return;
      // Obsidian 开小窗口时会把主窗口 body 上的 class 原样抄一份过去（见 applyTopBar 上面的说明）；抄到 onl-bar-hover / onl-bar-never
      // 会让小窗口最上面那行永远不显示：styles.css 里"鼠标到顶部就出来"的规则只对主窗口生效（:not(.is-popout-window)）
      // 小窗口里没人清这几个记号，所以显示不出来也恢复不了 → 这里每次统一清掉
      win.document.body.removeClass('onl-bar-hover', 'onl-bar-never', 'onl-bar-peek');
      win.document.body.toggleClass('onl-pop-auto', auto);
      if (!auto) win.document.body.removeClass('onl-pop-peek');
    });
    this.updateStickyBars();
  }

  // 一个窗口（主窗口或者桌面小窗）里统一听这几件事，响对应的声音：
  //   在左栏、页面列表里开始拖东西 → 拿起 pickUp；放下 → 卡片落下（中等力度）
  //   在笔记的编辑区里打字（字、回车、退格）→ 打字声（打字声开关开着才响）
  watchSounds(doc) {
    const inPlugin = (el) => el && el.closest && el.closest('.onl-nav, .workspace-leaf-content[data-type="onenote-pages"], .onl-pages');
    this.registerDomEvent(doc, 'dragstart', (e) => { if (inPlugin(e.target)) this.sound.play('pickUp', { vol: 0.5 }); }, true);
    this.registerDomEvent(doc, 'drop', (e) => { if (inPlugin(e.target)) this.sound.impact('card', 0.45); }, true);
    this.registerDomEvent(doc, 'keydown', (e) => {
      if (!this.settings.typeSound) return; // 用中文输入法打拼音时也响（每按一个键一声）
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (!(e.key.length === 1 || e.key === 'Enter' || e.key === 'Backspace' || e.key === 'Process')) return;
      if (e.target && e.target.closest && e.target.closest('.cm-editor, textarea')) this.sound.type();
    }, true);
  }


  // Obsidian 启动完后调用，不传参数，不返回东西
  // settings.hideFrame 开着，而 Obsidian 现在的窗口样式不是"隐藏"吗？
  //   不是"隐藏"，这是第一次发现（frameTries 是 0）→ 改成"隐藏"，frameTries 记成 1，1.5 秒后自动重启 Obsidian（Obsidian 只在启动时读一次窗口样式）
  //   不是"隐藏"，已经自动重启过一次（frameTries 是 1）→ 不再重启，免得一直重启；弹提示让你去 Obsidian 设置里改
  //   已经是"隐藏" → 把 frameTries 清零
  // 例：窗口样式是"native" → 改成"hidden" → 自动重启 → 重新打开后系统标题栏没了，frameTries 清零
  applyFrameStyle() {
    if (!Platform.isDesktopApp || !this.settings.hideFrame) return;
    const { ipcRenderer } = require('electron');
    if ((ipcRenderer.sendSync('frame') || 'hidden') === 'hidden') {
      if (this.settings.frameTries) { this.settings.frameTries = 0; this.save(); }
      return;
    }
    if (this.settings.frameTries) {
      new Notice('自动重启过一次，窗口样式还是没改成"隐藏"。请到 Obsidian 设置 → 外观 → 窗口框架样式里改。', 0);
      return;
    }
    ipcRenderer.sendSync('frame', 'hidden');
    this.settings.frameTries = 1;
    this.save();
    new Notice('正在重启 Obsidian，重启后系统标题栏会消失');
    window.setTimeout(() => this.app.relaunch(), 1500);
  }

  // 在 win 这个桌面小窗口的最上面放一条便笺样子的上栏：左边 +，右边 ⋯ 和 ×，空白处按住能拖动窗口
  // 平时收着，便笺是当前窗口时才滑下来（见 paintStickyActive）；要不要用上栏由 updateStickyBars 决定
  // + ：马上新建一篇空白笔记（newStickyNote），不问标题，在这张便笺右边开一张新便笺
  // ⋯ ：便笺菜单（openStickyMenu）
  // × ：关掉这个桌面小窗口
  addStickyBar(win) {
    const doc = win.document;
    const bar = doc.createElement('div');
    bar.className = 'onl-sticky-bar';
    const addButton = (cls, icon, label, onClick) => {
      const b = doc.createElement('div');
      b.className = 'onl-sticky-btn ' + cls;
      this.stickyTip(b, label, 'bottom');
      setIcon(b, icon);
      b.addEventListener('click', onClick);
      bar.appendChild(b);
      return b;
    };
    addButton('is-add', 'plus', '新建便笺', () => this.newStickyNote(win));
    const space = doc.createElement('div');
    space.className = 'onl-sticky-space';
    bar.appendChild(space);
    // 图钉：只在停靠着、拉下来时看得见；钉住 → 鼠标移开也不自己收起（见 setupStickyDock）
    addButton('onl-dock-pin', 'pin-off', '钉住，鼠标移开也不收起', () => this.toggleDockPin(win));
    addButton('is-more', 'more-horizontal', '菜单', () => this.openStickyMenu(win));
    addButton('is-close', 'x', '关闭便笺', () => this.closeSmallWindow(win));
    doc.body.appendChild(bar);
    this.addStickyFormat(win);
    this.addStickyThumb(win);
    this.setupStickyKeys(win);
    this.setupStickyDock(win);
    // Obsidian 重启时恢复的窗口也会发"大小变了"的事件，先记下窗口现在的大小，没变就不算你调的
    const [openWidth, openHeight] = win.electronWindow.getSize();
    win.onlOpenSize = { width: openWidth, height: openHeight };
    // 窗口大小变了，停下来 0.4 秒后：这是便笺样子的卡片 → 把它现在的大小记到这篇笔记名下
    let sizeTimer = null;
    this.registerDomEvent(win, 'resize', () => {
      window.clearTimeout(sizeTimer);
      sizeTimer = window.setTimeout(() => {
        if (win.closed || !doc.body.hasClass('onl-sticky')) return;
        const path = this.stickyPath(win);
        if (!path) return;
        const [width, height] = win.electronWindow.getSize();
        // 停靠着：拉下来时你拖边改的大小记成展开时的大小（full）；收着（便笺口）不记；都不记进 stickySizes
        const dk = this.settings.stickyDock[path];
        if (dk) {
          if (dk.state === 'open' && !win.onlDockMoving && height > 60) { dk.full = [width, height]; this.save(); }
          return;
        }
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

  // 给小窗口 win 的 body 加上（on 是 true）或去掉 cls 这个 class，加上的一直留着
  //   为什么要留：主窗口 body 的 class 一变，Obsidian 就把主窗口的 class 整个抄到每个小窗口，便笺自己的 class 会被冲掉，便笺变回普通小窗口
  //   → 盯着 body 的 class，少了该有的就马上补回去
  keepClass(win, cls, on) {
    const body = win.document.body;
    if (!win.onlKeep) {
      win.onlKeep = new Set();
      const ob = new win.MutationObserver(() => { for (const c of win.onlKeep) if (!body.classList.contains(c)) body.classList.add(c); });
      ob.observe(body, { attributes: true, attributeFilter: ['class'] });
      this.register(() => { ob.disconnect(); win.onlKeep = null; });
    }
    if (on) win.onlKeep.add(cls); else win.onlKeep.delete(cls);
    body.classList.toggle(cls, on);
  }

  // 便笺上按钮的提示文字：鼠标停 0.9 秒才出来（照真的 Windows 便笺量的 0.85–1 秒）；place 是出现在按钮的哪一边
  stickyTip(el, label, place) {
    if (typeof setTooltip === 'function') setTooltip(el, label, { placement: place, delay: 900 });
    else el.setAttribute('aria-label', label);
  }

  // 关掉小窗口 win（便笺、便笺列表），Obsidian 主窗口不跳到前面来
  //   为什么会跳：Mac 上关掉一个窗口，系统就把同一个软件的下一个窗口换成当前窗口、拉到最前面；便笺关了，下一个就是主窗口
  //   → 关的时候先让主窗口"不能当当前窗口"，等 win 真的关掉了（最多等 3 秒）再过 0.3 秒改回来；主窗口本来就是当前窗口（例：在右栏里删掉一篇开着便笺的笔记）→ 不用管，直接关
  // win 是便笺、没停靠 → 关之前记下它在哪（settings.stickyPos），下次打开放回那里
  closeSmallWindow(win) {
    const path = win.document.body.hasClass('onl-sticky') ? this.stickyPath(win) : '';
    if (path && !this.settings.stickyDock[path] && this.app.vault.getAbstractFileByPath(path)) {
      const b = win.electronWindow.getBounds();
      this.settings.stickyPos[path] = { x: b.x, y: b.y };
      this.save();
    }
    const main = window.electron.remote.getCurrentWindow();
    if (!main.isFocused()) {
      main.setFocusable(false);
      const t0 = Date.now(), back = window.setInterval(() => {
        if (!win.closed && Date.now() - t0 < 3000) return;
        window.clearInterval(back);
        window.setTimeout(() => main.setFocusable(true), 300);
      }, 50);
    }
    win.electronWindow.close();
  }

  // 便笺窗口 win 是不是当前窗口（on）→ 上栏、底部那排按钮跟着变（照真的 Windows 便笺，时间是逐帧录像量的）：
  //   变成当前窗口（点了它一下，或者刚开出来）→ 上栏从露出 8 像素滑到 32，190 毫秒，先快后慢；底部按钮马上出现
  //   不再是当前窗口（点了别的窗口、桌面）→ 上栏、底部按钮马上消失，没有动画；开着的菜单收起
  //   鼠标只是移进来、移到最上面 → 不变
  // 状态写在 body 的 data-onl-active 上，不用 class：Obsidian 会把主窗口 body 的 class 抄过来，写成 class 会被冲掉
  paintStickyActive(win, on) {
    if (win.closed) return;
    const body = win.document.body, was = body.dataset.onlActive === '1';
    if (on === was) return;
    if (on) {
      body.dataset.onlActive = '1';
      this.slideStickyBar(win);
      if (win.onlPaintFormat) win.onlPaintFormat();
    } else {
      delete body.dataset.onlActive;
      if (win.onlCloseMenu) win.onlCloseMenu();
    }
  }

  // 让 win 的上栏从头滑一次（点了便笺、菜单收起时）：拿掉 is-in，让浏览器重算一次，再加回去，CSS 动画就重新开始
  slideStickyBar(win) {
    const bar = win.document.querySelector('.onl-sticky-bar');
    if (!bar) return;
    bar.classList.remove('is-in');
    void bar.offsetWidth;
    bar.classList.add('is-in');
  }

  // 便笺窗口 win 里那篇笔记的编辑器；阅读模式、不是笔记 → null
  stickyEditor(win) {
    const leaf = this.leavesOfWindow(win)[0];
    const v = leaf && leaf.view;
    return v && v.editor && (!v.getMode || v.getMode() === 'source') ? v.editor : null;
  }

  // 便笺最下面那排按钮：加粗、斜体、下划线、删除线、项目符号、添加图片（照真的 Windows 便笺：30×30，一个接一个隔 42）
  //   光标所在的字是加粗的 → "加粗"按钮是按下去的样子，另外几个一样（stickyFormatState）
  //   便笺看得见的宽不到 252 或高不到 200 → 整排不显示（styles.css 里的 @media）
  addStickyFormat(win) {
    const doc = win.document;
    const row = doc.createElement('div');
    row.className = 'onl-sticky-format';
    const list = '<svg viewBox="0 0 18 14" fill="none" stroke="currentColor" stroke-width="1"><path d="M4 1.5h14M4 5.2h14M4 8.9h14M4 12.6h14M0 1.5h1.6M0 5.2h1.6M0 8.9h1.6M0 12.6h1.6"/></svg>';
    const image = '<svg viewBox="0 0 18 14" fill="none" stroke="currentColor" stroke-width="1"><path d="M.5.5h17v13H.5zM.5 10.5l5-5 8 8M10.5 10l3-3 4 4"/><circle cx="13" cy="3.6" r=".6"/></svg>';
    const mod = Platform.isMacOS ? '⌘' : 'Ctrl+', shift = Platform.isMacOS ? '⇧⌘' : 'Ctrl+Shift+';
    const strikeKey = this.hotkeyText(`${this.manifest.id}:strike`), strikeI = this.isStrikeKey((k) => k.key.toLowerCase() === 'i' && k.modifiers.join() === 'Mod');
    const defs = [['bold', '<b>B</b>', `加粗（${mod}B）`], ['italic', '<i>I</i>', strikeI ? '斜体' : `斜体（${mod}I）`], ['underline', '<u>U</u>', `下划线（${mod}U）`], ['strikethrough', '<s>ab</s>', strikeKey ? `删除线（${strikeKey}）` : `删除线（${mod}T）`], ['bullet', list, `项目符号（${shift}L）`], ['image', image, '添加图片']];
    const buttons = {};
    for (const [kind, html, label] of defs) {
      const b = doc.createElement('div');
      b.className = 'onl-sticky-fmt is-' + kind;
      b.innerHTML = html;
      this.stickyTip(b, label, 'top');
      b.addEventListener('mousedown', (e) => e.preventDefault()); // 光标留在字里，不跑到按钮上
      b.addEventListener('click', () => this.stickyFormat(win, kind));
      row.appendChild(b);
      buttons[kind] = b;
    }
    doc.body.appendChild(row);
    let waiting = false;
    const paint = () => {
      waiting = false;
      if (win.closed || !doc.body.hasClass('onl-sticky')) return;
      const ed = this.stickyEditor(win);
      if (ed) delete doc.body.dataset.onlRead; else doc.body.dataset.onlRead = '1'; // 阅读模式改不了字 → 底部这排按钮不显示
      const st = ed ? this.stickyFormatState(ed) : {};
      for (const k of Object.keys(buttons)) buttons[k].toggleClass('is-on', !!st[k]);
    };
    win.onlPaintFormat = () => { if (waiting || win.closed) return; waiting = true; win.setTimeout(paint, 0); };
    this.registerDomEvent(doc, 'selectionchange', () => win.onlPaintFormat());
    this.register(() => row.remove());
  }

  // 光标（或选中的字的最后面）所在的字是什么格式 → { bold, italic, underline, strikethrough, bullet }，每个是 true 或 false
  //   看光标左边：** 出现了单数次（开了还没关），右边又有 ** → 在加粗的字里；* 、~~ 、<u> 一样看
  //   例："早上**背 GR|PO** 流程"，| 是光标 → 左边一个 **，右边有 ** → bold 是 true
  stickyFormatState(ed) {
    const c = ed.getCursor('to'), line = ed.getLine(c.line) || '';
    const bullet = /^\s*[-*+]\s/.test(line);
    const head = bullet ? line.match(/^\s*[-*+]\s/)[0].length : 0;
    const left = line.slice(head, Math.max(head, c.ch)), right = line.slice(Math.max(head, c.ch));
    // 一串星号有几个：1 个是斜体，2 个是加粗，3 个两样都是，4 个是空的加粗（开了又关）
    const stars = (t) => { let b = 0, i = 0; for (const m of t.match(/\*+/g) || []) { i += m.length % 2; b += Math.floor(m.length / 2); } return { b, i }; };
    const l = stars(left), r = stars(right);
    const n = (t, re) => (t.match(re) || []).length;
    return {
      bold: l.b % 2 === 1 && r.b > 0, italic: l.i % 2 === 1 && r.i > 0,
      strikethrough: n(left, /~~/g) % 2 === 1 && right.includes('~~'),
      underline: n(left, /<u>/g) > n(left, /<\/u>/g) && right.includes('</u>'), bullet,
    };
  }

  // 点底部按钮、按快捷键时：给便笺 win 里选中的字加上或去掉 kind 这种格式
  //   选中了字 → 这几个字加粗；本来就加粗 → 去掉
  //   没选字、光标不在加粗的字里 → 放一对 **，光标在中间，接着打的字就是加粗的
  //   没选字、光标在加粗的字的最后面 → 光标跳到后面那个 ** 之后，接着打的字不加粗；中间一个字都没有 → 把这对 ** 去掉
  //   项目符号 → 光标那一行（或选中的几行）开头加上或去掉"- "
  stickyFormat(win, kind) {
    const ed = this.stickyEditor(win);
    if (!ed) return;
    if (kind === 'image') { this.stickyAddImage(win, ed); return; }
    if (kind === 'bullet') { ed.toggleBulletList(); ed.focus(); win.onlPaintFormat(); return; }
    const [open, end] = { bold: ['**', '**'], italic: ['*', '*'], strikethrough: ['~~', '~~'], underline: ['<u>', '</u>'] }[kind];
    const on = this.stickyFormatState(ed)[kind];
    const sel = ed.getSelection();
    const c = ed.getCursor('to'), line = ed.getLine(c.line);
    if (sel) {
      const from = ed.getCursor('from');
      const before = ed.getRange({ line: from.line, ch: Math.max(0, from.ch - open.length) }, from), after = ed.getRange(c, { line: c.line, ch: Math.min(line.length, c.ch + end.length) });
      if (sel.length >= open.length + end.length && sel.startsWith(open) && sel.endsWith(end)) ed.replaceSelection(sel.slice(open.length, sel.length - end.length), 'around');
      else if (on && before === open && after === end) {
        ed.replaceRange(sel, { line: from.line, ch: from.ch - open.length }, { line: c.line, ch: c.ch + end.length });
        ed.setSelection({ line: from.line, ch: from.ch - open.length }, { line: c.line, ch: c.ch - (from.line === c.line ? open.length : 0) });
      } else {
        // 选了好几行 → 每一行各自包起来（** 不能跨段落）；空行不包
        ed.replaceSelection(sel.split('\n').map((t) => (t.trim() ? open + t + end : t)).join('\n'));
        const to = ed.getCursor('to');
        if (from.line === to.line) ed.setSelection({ line: from.line, ch: from.ch + open.length }, { line: to.line, ch: to.ch - end.length });
      }
    } else if (on) {
      const left = line.slice(0, c.ch), right = line.slice(c.ch);
      if (left.endsWith(open) && right.startsWith(end)) ed.replaceRange('', { line: c.line, ch: c.ch - open.length }, { line: c.line, ch: c.ch + end.length });
      else if (right.startsWith(end)) ed.setCursor({ line: c.line, ch: c.ch + end.length });
      else {
        // 光标在加粗的字中间 → 把包着它的这一对去掉
        const i = left.lastIndexOf(open), j = c.ch + right.indexOf(end);
        ed.replaceRange(line.slice(i + open.length, j), { line: c.line, ch: i }, { line: c.line, ch: j + end.length });
        ed.setCursor({ line: c.line, ch: c.ch - open.length });
      }
    } else {
      ed.replaceRange(open + end, c);
      ed.setCursor({ line: c.line, ch: c.ch + open.length });
    }
    ed.focus();
    win.onlPaintFormat();
  }

  // 点"添加图片"：弹出选文件的框 → 选的每张图存进笔记库（放在 Obsidian 设置的附件位置），插到光标那里
  stickyAddImage(win, ed) {
    const path = this.stickyPath(win);
    const input = win.document.createElement('input');
    input.type = 'file'; input.accept = 'image/*'; input.multiple = true;
    input.onchange = async () => {
      for (const f of Array.from(input.files || [])) {
        try {
          const to = await this.attachmentPath(f.name, path);
          const file = await this.app.vault.createBinary(to, await f.arrayBuffer());
          ed.replaceSelection('!' + this.app.fileManager.generateMarkdownLink(file, path).replace(/^!/, '') + '\n');
        } catch (e) { new Notice(`图片没加上：${(e && e.message) || e}`); }
      }
      ed.focus();
    };
    input.click();
  }

  // 便笺的滚动条：平时没有；滚动的时候右边出现一条 2 像素宽的细线，停下来 2 秒后消失（照真的 Windows 便笺）
  addStickyThumb(win) {
    const doc = win.document;
    const thumb = doc.createElement('div');
    thumb.className = 'onl-sticky-thumb';
    doc.body.appendChild(thumb);
    let timer = 0;
    this.registerDomEvent(doc, 'scroll', (e) => {
      const t = e.target;
      if (!doc.body.hasClass('onl-sticky') || !t.matches || !t.matches('.cm-scroller, .markdown-preview-view')) return;
      const r = t.getBoundingClientRect(), all = t.scrollHeight, h = t.clientHeight;
      if (all <= h + 1) return;
      const size = Math.max(24, (h * h) / all);
      thumb.style.height = size + 'px';
      thumb.style.top = r.top + ((r.height - size) * t.scrollTop) / (all - h) + 'px';
      thumb.addClass('is-on');
      win.clearTimeout(timer);
      timer = win.setTimeout(() => thumb.removeClass('is-on'), 2000);
    }, { capture: true, passive: true });
    this.register(() => thumb.remove());
  }

  // 便笺里的快捷键，照真的 Windows 便笺（它的 Ctrl 在 Mac 上换成 ⌘）：
  //   ⌘N 新建　⌘W 关闭　⌘B 加粗　⌘U 下划线　⌘T 删除线　⇧⌘L 项目符号　Esc 收起菜单
  //   ⌘I 和正文一样是删除线（跟着设置里"删除线"那条快捷键走）；设置里把删除线换成别的键 → 便笺里也用那个键，⌘I 变回斜体
  //   便笺列表里只有 ⌘N、⌘W
  // 怎么接到按键：Obsidian 自己的快捷键（例 ⌘T 新标签页）比网页里别的监听先跑，所以挂在这个视图的 scope 上（Obsidian 先问它，再问自己的快捷键）；
  //   便笺里的焦点不在笔记上时 scope 收不到，再在窗口上听一次（已经处理过的 defaultPrevented 是 true，不做第二次）
  setupStickyKeys(win) {
    this.registerDomEvent(win, 'keydown', (e) => { if (!e.defaultPrevented) this.stickyKey(win, e); }, true);
  }
  // 给视图 view 的 scope 挂上便笺的快捷键，一个视图只挂一次；视图后来搬回主窗口 → stickyKey 看窗口不是便笺，什么都不做
  hookStickyKeys(view) {
    if (view.onlKeysHooked) return;
    view.onlKeysHooked = true;
    const scope = view.scope || (view.scope = new Scope(this.app.scope));
    const h = scope.register(null, null, (e) => (e.type === 'keydown' && this.stickyKey(view.containerEl.win, e) ? false : undefined));
    this.register(() => { scope.unregister(h); view.onlKeysHooked = false; });
  }
  // 便笺窗口 win 里按了键 e：是上面那几个快捷键 → 做那件事，返回 true；不是 → 返回 false
  stickyKey(win, e) {
    if (!win || win === window || win.closed) return false;
    const body = win.document.body, list = body.dataset.onlList === '1';
    if (!list && !body.hasClass('onl-sticky')) return false;
    let act = null;
    const same = this.keyMatcher(e);
    if (e.key === 'Escape') act = win.onlCloseMenu;
    else if (!list && same && this.isStrikeKey(same)) act = () => this.stickyFormat(win, 'strikethrough');
    else if ((Platform.isMacOS ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey) {
      const k = e.code.replace(/^Key/, '');
      const kind = e.shiftKey ? { L: 'bullet' }[k] : { B: 'bold', I: 'italic', U: 'underline', T: 'strikethrough' }[k];
      if (!e.shiftKey && k === 'N') act = () => this.newStickyNote(win);
      else if (!e.shiftKey && k === 'W') act = () => this.closeSmallWindow(win);
      else if (!list && kind) act = () => this.stickyFormat(win, kind);
    }
    if (!act && list && win.onlListKey) act = win.onlListKey(e); // 便笺列表里的 ↓ ↑ 回车 Esc（StickyListView 的 onKey）
    if (!act) return false;
    e.preventDefault(); e.stopImmediatePropagation();
    act();
    return true;
  }

  // 删除便笺（便笺 ⋯ 菜单、便笺列表右键菜单里的"删除笔记"）：马上删，不问，和左右栏里的删除一样；删掉的笔记按 Obsidian 设置进废纸篓，找得回来
  //   真的 Windows 便笺会先问一次，这里不问
  // 主窗口也开着这一页吗？
  //   开着 → 走 remove（主窗口换一页，和在右栏删一样）
  //   没开着 → 只删这个文件，主窗口不动、不跳到前面来；便笺窗口由 vault 的 delete 事件关掉
  async deleteSticky(path) {
    const file = path && this.app.vault.getAbstractFileByPath(path);
    if (!file) return;
    let inMain = false;
    this.app.workspace.iterateAllLeaves((l) => { if (l.view && l.view.file === file && l.getContainer() && l.getContainer().win === window) inMain = true; });
    if (inMain) { await this.remove(file, '笔记'); return; }
    await this.app.fileManager.trashFile(file);
    this.refresh();
  }

  // 笔记的原文 → 便笺列表里看的字：去掉最前面的属性（--- 夹着的几行）和 #、**、~~、<u>、[[ ]] 这些符号；图片去掉；"- "换成"• "
  stickyPlain(text) {
    return cutFolds(text).replace(/^---\n[\s\S]*?\n---\n?/, '').replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/^```.*$/gm, '').replace(/^\s*#{1,6}\s+/gm, '').replace(/^(\s*)[-*+]\s+/gm, '$1• ').replace(/\*\*|~~|==|<\/?u>|`/g, '').replace(/\*([^*\n]+)\*/g, '$1').trim();
  }

  // 打开便笺列表（便笺 ⋯ 菜单、主窗口最左边的图标、命令面板都调它）：已经开着 → 拉到最前面
  //   没开，win 是一张便笺 → 开在这张便笺左边、隔 10、上边对齐，左边放不下就放右边
  //   没开，win 是主窗口 → 开在主窗口里面靠右上的地方
  async openStickyList(win) {
    const old = this.app.workspace.getLeavesOfType(STICKY_LIST_VIEW)[0];
    if (old) { const w = old.getContainer().win; if (w !== window) { w.electronWindow.show(); w.electronWindow.focus(); return; } }
    let at;
    if (win === window) {
      const b = window.electron.remote.getCurrentWindow().getBounds(), area = window.electron.remote.screen.getDisplayMatching(b).workArea;
      at = { x: Math.max(area.x, Math.min(b.x + b.width - STICKY_LIST_SIZE.width - 20, area.x + area.width - STICKY_LIST_SIZE.width)), y: Math.max(area.y, Math.min(b.y + 60, area.y + area.height - STICKY_LIST_SIZE.height)) };
    } else at = this.besideSticky(win, STICKY_LIST_SIZE, true);
    const leaf = this.app.workspace.openPopoutLeaf({ x: at.x, y: at.y, size: STICKY_LIST_SIZE });
    const w = leaf.getContainer().win;
    w.electronWindow.setBounds({ x: at.x, y: at.y, ...STICKY_LIST_SIZE });
    await leaf.setViewState({ type: STICKY_LIST_VIEW, active: true });
  }

  // 便笺列表开着 → 0.2 秒后重画一次（连着来几次只画一次）
  refreshStickyList() {
    window.clearTimeout(this._listTimer);
    this._listTimer = window.setTimeout(() => {
      for (const l of this.app.workspace.getLeavesOfType(STICKY_LIST_VIEW)) if (l.view.render) l.view.render();
    }, 200);
  }

  // 在 win 这个窗口旁边放一个 size 大小的新窗口，左上角放哪（照真的 Windows 便笺量的）：
  //   放在右边，隔 10 像素，上边对齐；右边放不下、或者那个位置正好已经有一张便笺 → 放在左边，也隔 10
  //   左边也不行 → 右下错开 24；最后都挪回这块屏幕里
  //   leftFirst 是 true（便笺列表用）→ 先试左边
  // 例：便笺在 x=100、宽 304 → 新便笺在 x=414；屏幕只剩 200 宽 → 新便笺在便笺左边
  besideSticky(win, size, leftFirst) {
    const b = win.electronWindow.getBounds();
    const area = win.electron.remote.screen.getDisplayMatching(b).workArea;
    const taken = [...(this._barWins || [])].filter((w) => w !== window && !w.closed).map((w) => w.electronWindow.getBounds());
    const ok = (x) => x >= area.x && x + size.width <= area.x + area.width && !taken.some((t) => Math.abs(t.x - x) <= 2 && Math.abs(t.y - b.y) <= 2);
    const right = b.x + b.width + 10, left = b.x - 10 - size.width;
    let x = (leftFirst ? [left, right] : [right, left]).find(ok), y = b.y;
    if (x === undefined) { x = b.x + 24; y = b.y + 24; }
    return { x: Math.max(area.x, Math.min(x, area.x + area.width - size.width)), y: Math.max(area.y, Math.min(y, area.y + area.height - size.height)) };
  }

  // ── 便笺停靠在屏幕上方（照 Game Life 的便笺：game-life/web/app.js 的 setupDock、run_gui.py 的 dock）──
  // 便笺 ⋯ 菜单里点"停靠在屏幕上方" → 这张便笺贴到菜单栏下面，平时收成一个便笺口（写着标题、带一个向下的小箭头）
  //   收着：点便笺口，或者按住往下拉 → 便笺拉下来（变回展开时的大小，上边贴着菜单栏）
  //   拉下来：便笺最底下正中一道短横条，点它或者按住往上推 → 收起；鼠标移出便笺 0.8 秒 → 自己收起
  //     顶上细条多一个图钉：钉住 → 鼠标移开也不收；再点一下取消
  //   ⋯ 菜单里点"取消停靠" → 变回普通便笺，回到停靠之前的位置和大小
  //   收起、拉下来时，便笺横着的中线不变（便笺口在便笺正中下面）；"屏幕上方"是这张便笺所在那块屏幕的菜单栏下面
  // 状态记在 settings.stickyDock（笔记路径 → state、pin、full、undock），重开 Obsidian 照样停靠、照样收着或拉着
  // 例：面试速记卡 248×420 停靠 → 收成 26 高的口贴在菜单栏下；点口 → 拉下 248×420；鼠标移开 0.8 秒 → 收回

  // 在便笺窗口 win 里放便笺口和底下的短横条，接上点、拉的动作；鼠标移开 0.8 秒自己收起的检查（所有便笺共用一个，每 0.2 秒看一次）
  setupStickyDock(win) {
    const doc = win.document;
    const tab = doc.createElement('div'); tab.className = 'onl-dock-tab';
    const name = doc.createElement('span'); name.className = 'onl-dock-tab-name';
    const icon = doc.createElement('span'); icon.className = 'onl-dock-tab-icon'; setIcon(icon, 'chevron-down');
    tab.appendChild(name); tab.appendChild(icon);
    const grip = doc.createElement('div'); grip.className = 'onl-dock-grip'; grip.setAttribute('aria-label', '收起');
    doc.body.appendChild(tab); doc.body.appendChild(grip);
    // 点一下，或者按住往 dir 方向（1 往下、-1 往上）拖过 6 像素 → fire
    const dragOrClick = (el, dir, fire) => el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const y0 = e.screenY; let done = false;
      const mv = (ev) => { if (!done && (ev.screenY - y0) * dir > 6) { done = true; fire(); } };
      const up = () => { win.removeEventListener('mousemove', mv); win.removeEventListener('mouseup', up); if (!done) fire(); };
      win.addEventListener('mousemove', mv); win.addEventListener('mouseup', up);
    });
    dragOrClick(tab, 1, () => this.dockGo(win, 'open'));
    dragOrClick(grip, -1, () => this.dockGo(win, 'tab'));
    this.register(() => { tab.remove(); grip.remove(); });
    if (this._dockTimer) return;
    // 拉下来、没钉住的便笺：鼠标在它外面连着 0.8 秒 → 收起（问系统鼠标在哪：Mac 上不是当前窗口时网页收不到"鼠标离开"）
    this._dockTimer = window.setInterval(() => {
      (this._barWins || new Set()).forEach((w) => {
        if (w === window || w.closed || !w.document.body.hasClass('onl-dock-open')) { if (w) w.onlDockOut = 0; return; }
        const d = this.settings.stickyDock[this.stickyPath(w)];
        if (!d || d.state !== 'open' || d.pin) { w.onlDockOut = 0; return; }
        let inside = true;
        try { const pt = window.electron.remote.screen.getCursorScreenPoint(), b = w.electronWindow.getBounds(); inside = pt.x >= b.x && pt.x < b.x + b.width && pt.y >= b.y && pt.y < b.y + b.height; } catch (e) { return; }
        if (inside) w.onlDockWait = false;
        if (inside || w.onlDockWait || w.document.querySelector('.onl-sticky-menu')) { w.onlDockOut = 0; return; }
        if (!w.onlDockOut) w.onlDockOut = Date.now();
        else if (Date.now() - w.onlDockOut >= 800) { w.onlDockOut = 0; this.dockGo(w, 'tab'); }
      });
    }, 200);
    this.register(() => { window.clearInterval(this._dockTimer); this._dockTimer = null; });
  }

  // 便笺口有多宽：放得下标题加小箭头，最窄 96、最宽 220
  dockTabWidth(win) {
    const n = win.document.querySelector('.onl-dock-tab-name');
    return Math.min(220, Math.max(96, Math.ceil(n ? n.scrollWidth : 60) + 46));
  }

  // 便笺窗口 win 换成 next：'tab' 收着、'open' 拉下来、'' 取消停靠；记进 settings.stickyDock，窗口挪到该在的位置、变成该有的大小
  dockGo(win, next) {
    const path = this.stickyPath(win);
    const ew = win && !win.closed && win.electronWindow;
    if (!path || !ew) return;
    const all = this.settings.stickyDock;
    const b = ew.getBounds();
    let d = all[path];
    if (next && !d) { d = all[path] = { state: next, pin: false, full: [b.width, b.height], undock: [b.x, b.y, b.width, b.height] }; }
    if (!next) {
      // 取消停靠：回到停靠之前的位置和大小（没记过 → 展开时的大小，留在原处）
      delete all[path];
      this.save();
      this.paintDock(win, '');
      win.onlDockMoving = true;
      try { ew.setMinimumSize(200, 120); } catch (e) { /* 老版本没有 */ }
      const u = d && d.undock;
      ew.setBounds(u ? { x: u[0], y: u[1], width: u[2], height: u[3] } : { x: b.x, y: b.y, width: (d && d.full[0]) || b.width, height: (d && d.full[1]) || b.height });
      win.setTimeout(() => { win.onlDockMoving = false; }, 600);
      return;
    }
    // 收起前：拉下来时的大小记成展开时的大小；开着的 ⋯ 菜单直接拿掉（不然缩成便笺口时露出菜单的色块）
    if (next === 'tab') {
      if (d.state === 'open' && b.height > 60) d.full = [b.width, b.height];
      if (win.onlCloseMenu) win.onlCloseMenu();
      win.document.querySelectorAll('.onl-sticky-menu, .onl-sticky-mask').forEach((el) => el.remove());
    }
    d.state = next;
    this.save();
    this.paintDock(win, next);
    let area;
    try { area = win.electron.remote.screen.getDisplayMatching(b).workArea; } catch (e) { area = { x: 0, y: 0, width: 1440, height: 900 }; }
    const width = next === 'tab' ? this.dockTabWidth(win) : d.full[0];
    const height = next === 'tab' ? 26 : d.full[1];
    // 中线：上次收成口时口的中线（d.cx）；拉下来以后你又把窗口拖到了别处 → 窗口现在的中线
    //   为什么记着：便笺比口宽，口贴着屏幕边时拉下来要往里挪，再收起时要回到原来那个口的位置
    const cx = next === 'tab' && d.cx != null && win.onlDockX === b.x ? d.cx : b.x + b.width / 2;
    let x = Math.round(Math.max(area.x, Math.min(cx - width / 2, area.x + area.width - width)));
    if (next === 'tab') {
      // 同一条线上已经有别的便笺口 → 挪到离得最近的空位，隔 6 点，不叠在一起
      const taken = [...(this._barWins || [])].filter((w) => w !== win && w !== window && !w.closed && w.document.body.hasClass('onl-dock-tab-on')).map((w) => w.electronWindow.getBounds()).filter((t) => t.y === area.y && t.height <= 40);
      const free = (v) => v >= area.x && v + width <= area.x + area.width && taken.every((t) => v + width <= t.x || v >= t.x + t.width);
      if (!free(x)) {
        const spots = taken.flatMap((t) => [t.x - width - 6, t.x + t.width + 6]).filter(free).sort((m, n) => Math.abs(m - x) - Math.abs(n - x));
        if (spots.length) x = spots[0];
      }
      d.cx = x + width / 2;
      this.save();
    }
    win.onlDockX = x;
    win.onlDockMoving = true;
    try { ew.setMinimumSize(40, 20); } catch (e) { /* 老版本没有 */ }
    ew.setBounds({ x, y: area.y, width: Math.round(width), height: Math.round(height) });
    win.onlOpenSize = { width: Math.round(width), height: Math.round(height) };
    win.setTimeout(() => { win.onlDockMoving = false; }, 600);
  }

  // 便笺窗口 win 页面上的样子跟着状态变：收着只露便笺口；拉下来露出底下的短横条和细条上的图钉；没停靠两样都藏起来
  paintDock(win, state) {
    const body = win.document.body;
    this.keepClass(win, 'onl-dock-tab-on', state === 'tab');
    this.keepClass(win, 'onl-dock-open', state === 'open');
    const d = this.settings.stickyDock[this.stickyPath(win)];
    const pin = win.document.querySelector('.onl-dock-pin');
    if (pin) { pin.toggleClass('is-active', !!(d && d.pin)); setIcon(pin, d && d.pin ? 'pin' : 'pin-off'); }
    const name = win.document.querySelector('.onl-dock-tab-name');
    const f = this.app.vault.getAbstractFileByPath(this.stickyPath(win));
    if (name) name.textContent = (f && f.basename) || '便笺';
  }

  // 顶上细条的图钉：钉住 ↔ 不钉
  toggleDockPin(win) {
    const d = this.settings.stickyDock[this.stickyPath(win)];
    if (!d) return;
    d.pin = !d.pin;
    this.save();
    this.paintDock(win, d.state);
  }

  // 布局变了时（updateStickyBars）：这张便笺记着停靠 → 页面样子对上；窗口还没摆到停靠的位置（刚开、重启 Obsidian 恢复的）→ 摆好
  applyDock(win, path) {
    const d = this.settings.stickyDock[path];
    if (!d) { if (win.onlDockApplied) { this.paintDock(win, ''); win.onlDockApplied = ''; } return; }
    this.paintDock(win, d.state);
    if (win.onlDockApplied === path + ':' + d.state) return;
    win.onlDockApplied = path + ':' + d.state;
    this.dockGo(win, d.state);
  }

  // 点 +、按 ⌘N 时调用：照 Windows 便笺，马上新建一篇空白笔记，不问标题，光标直接在写字的地方
  // 笔记放在 win 这张便笺的笔记所在的文件夹里（从便笺列表新建 → 放在最近改过的那张便笺的文件夹里），名字先叫"未命名"（重名的后面加编号："未命名 2"）；关掉时不删、不改名，要改名用 ⋯ 菜单的"重命名"
  // 新便笺和 win 这张一样大、一样的颜色，开在它右边（besideSticky）
  async newStickyNote(win) {
    if (this._newingSticky) return;
    this._newingSticky = true;
    window.setTimeout(() => { this._newingSticky = false; }, 800);
    const from = this.stickyPath(win) || (this.stickyFiles()[0] || {}).path || '';
    const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
    const name = this.freeName(dir || '/', '未命名', '.md');
    const path = normalizePath((dir ? dir + '/' : '') + name + '.md');
    const b = win.electronWindow.getBounds();
    const size = this.stickyPath(win) && !this.settings.stickyDock[from] ? { width: b.width, height: b.height } : STICKY_SIZE;
    const at = this.besideSticky(win, size);
    if (this.settings.stickyColors[from]) this.settings.stickyColors[path] = this.settings.stickyColors[from];
    const file = await this.app.vault.create(path, '');
    const leaf = await this.openDesktopCard(file, at.x, at.y, size);
    // 光标放进写字的地方：窗口刚开出来时编辑器可能还没好，隔一会儿再放一次
    const focus = () => { const ed = leaf && leaf.view && leaf.view.editor; const w = leaf && leaf.getContainer().win; if (ed && w && !w.closed && !(w.document.activeElement && w.document.activeElement.closest('.cm-content'))) ed.focus(); };
    focus();
    window.setTimeout(focus, 300);
  }

  // 便笺列表里的笔记：settings.stickyNotes 里记着、还在笔记库里的，最近改过的在最前面
  stickyFiles() {
    return Object.keys(this.settings.stickyNotes).map((p) => this.app.vault.getAbstractFileByPath(p)).filter((f) => f instanceof TFile).sort((a, b) => b.stat.mtime - a.stat.mtime);
  }

  // 便笺顶上的菜单怎么出现、怎么收回（照真的 Windows 便笺，时间是逐帧录像量的）：
  //   出现：整块菜单从便笺顶上滑下来，盖住上栏，170 毫秒，先快后慢；下面的字马上变淡，底部按钮变淡、点不了
  //   收回：返回的 close 被调用 → 菜单滑回去，170 毫秒，先快后慢；上栏同时重新滑下来；字和底部按钮恢复
  //   便笺不再是当前窗口、按 Esc → 也收回（win.onlCloseMenu）
  stickySlide(win, mask, menu) {
    const body = win.document.body;
    body.dataset.onlMenu = '1';
    win.requestAnimationFrame(() => win.requestAnimationFrame(() => { menu.classList.add('is-open'); }));
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      if (win.onlCloseMenu === close) win.onlCloseMenu = null;
      delete body.dataset.onlMenu;
      mask.remove();
      menu.classList.remove('is-open');
      if (body.dataset.onlActive === '1') this.slideStickyBar(win);
      win.setTimeout(() => menu.remove(), 180);
    };
    win.onlCloseMenu = close;
    return close;
  }

  // 点 ⋯ 时调用：在 win 这张便笺最上面盖一块菜单，照 Windows 便笺：第一行 7 个色块（当前颜色打勾），下面"便笺列表"和"删除笔记"；中间几行矮一点的是插件自己多出来的
  // 点色块 → 这篇笔记马上换成那个颜色，勾用 190 毫秒淡入，停 330 毫秒让你看清，菜单再收回；记进 settings.stickyColors
  // 点"删除笔记" → 马上删（deleteSticky），便笺自己关掉（vault 的 delete 事件里关）
  // 点菜单以外的地方 → 菜单收回
  openStickyMenu(win) {
    this.sound.play('cardUnfold', { vol: 0.5, gap: 200 });
    const doc = win.document;
    const path = this.stickyPath(win);
    if (!path || doc.body.dataset.onlMenu === '1') return;
    const mask = doc.createElement('div');
    mask.className = 'onl-sticky-mask';
    const menu = doc.createElement('div');
    menu.className = 'onl-sticky-menu';
    const close = this.stickySlide(win, mask, menu);
    mask.addEventListener('mousedown', (e) => { e.preventDefault(); close(); });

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
        row.querySelectorAll('svg').forEach((el) => el.remove());
        setIcon(cell, 'check');
        cell.classList.add('is-new');
        this.updateStickyBars();
        win.setTimeout(close, 330);
        await this.save();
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
    addItem('align-left', '便笺列表', '', () => this.openStickyList(win));
    // 重命名：这一行自己变成输入框（菜单不收），见 renameInSticky
    const nameRow = doc.createElement('div');
    nameRow.className = 'onl-sticky-item is-extra is-rename';
    const nameIcon = doc.createElement('span');
    nameIcon.className = 'onl-sticky-item-icon';
    setIcon(nameIcon, 'pencil');
    nameRow.appendChild(nameIcon);
    nameRow.appendChild(doc.createTextNode('重命名'));
    nameRow.addEventListener('click', () => this.renameInSticky(win, path, nameRow, mask, close));
    menu.appendChild(nameRow);
    // 这篇便笺现在是不是置顶的（默认是）。点一下改成相反，记进 settings.stickyTops，卡片马上跟着变
    const pinned = this.settings.stickyTops[path] !== false;
    addItem(pinned ? 'pin' : 'pin-off', pinned ? '取消始终置顶' : '始终置顶', 'is-extra', async () => {
      if (pinned) this.settings.stickyTops[path] = false; else delete this.settings.stickyTops[path];
      await this.save();
      this.updateStickyBars();
    });
    // 停靠在屏幕上方 / 取消停靠（见 setupStickyDock）
    const docked = !!this.settings.stickyDock[path];
    addItem('panel-top', docked ? '取消停靠' : '停靠在屏幕上方', 'is-extra', () => this.dockGo(win, docked ? '' : 'tab'));
    // 导出这篇、在访达（Windows 上是资源管理器）里显示它
    const stickyFile = () => this.app.vault.getAbstractFileByPath(path);
    addItem('download', '导出为 Markdown（带图片）…', 'is-extra', () => { const f = stickyFile(); if (f) this.exportMarkdownTo([f]); });
    addItem('file-output', '导出为 PDF…', 'is-extra', () => { const f = stickyFile(); if (f) this.exportPdf(f); });
    addItem('folder-open', Platform.isMacOS === false ? '在资源管理器中显示' : '在访达中显示', 'is-extra', () => { const f = stickyFile(); if (f) this.showInSystem(f); });
    addItem('trash-2', '删除笔记', 'is-danger', () => this.deleteSticky(path));
    doc.body.appendChild(mask);
    doc.body.appendChild(menu);
  }

  // 便笺菜单里点了"重命名"：row 这一行的字换成输入框，里面是笔记现在的名字，全选着，直接打字就是换名字（和在访达里改名一样）
  //   按回车、点输入框以外的地方、点别的窗口 → 改名，菜单收回；按 Esc → 不改，菜单收回
  //   名字是空的、没变 → 不改；同一个文件夹里已经有这个名字 → 不改，提示一句，输入框留着让你接着改
  //   改完：右栏、便笺列表、别的笔记里指向它的链接跟着变（fileManager.renameFile）；便笺里不显示名字，还是只有正文
  renameInSticky(win, path, row, mask, close) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || row.querySelector('input')) return;
    const input = win.document.createElement('input');
    input.type = 'text';
    input.className = 'onl-sticky-name';
    input.value = file.basename;
    input.spellcheck = false;
    row.lastChild.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    // 返回 true → 可以收菜单了；false → 重名，留着
    const submit = () => {
      if (done) return true;
      const name = input.value.replace(/[\\/:*?"<>|#^[\]]/g, '').replace(/^[.\s]+/, '').trim();
      if (!name || name === file.basename) { done = true; return true; }
      const full = `${name}.${file.extension}`;
      if (file.parent.children.some((c) => c !== file && c.name.toLowerCase() === full.toLowerCase())) { new Notice(`这里已经有叫"${name}"的页了，换个名字`); return false; }
      done = true;
      this.app.fileManager.renameFile(file, normalizePath((file.parent.path === '/' ? '' : file.parent.path + '/') + full));
      return true;
    };
    input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return; // 拼音还没上屏时的回车是给输入法的
      if (e.key === 'Escape') { done = true; return; } // 菜单由 stickyKey 收
      if (e.key === 'Enter') { e.preventDefault(); if (submit()) close(); }
    });
    // 点输入框以外的地方（菜单外面、菜单里别的行）→ 只改名、收菜单，那一行的功能不做；重名 → 不收，接着改
    const menu = row.parentElement;
    const outside = (e) => {
      if (e.target === input) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (submit()) { menu.style.pointerEvents = 'none'; close(); }
    };
    mask.addEventListener('mousedown', outside, true);
    menu.addEventListener('mousedown', outside, true);
    input.addEventListener('blur', () => { if (!win.document.hasFocus()) submit(); });
  }

  // 返回 win 这个窗口里那篇笔记的路径；窗口里没有笔记 → 返回 ''
  // Obsidian 刚恢复窗口、笔记还没读进来时 view.file 是空的，这时从 leaf 的状态里取
  stickyPath(win) {
    const leaf = this.leavesOfWindow(win)[0];
    if (!leaf) return '';
    return (leaf.view.file && leaf.view.file.path) || (leaf.getViewState().state || {}).file || '';
  }

  // 返回显示在 win 这个窗口里的所有 leaf（Obsidian 里放一个标签页的格子）
  leavesOfWindow(win) {
    const leaves = [];
    this.app.workspace.iterateAllLeaves((l) => { if (l.getContainer() && l.getContainer().win === win) leaves.push(l); });
    return leaves;
  }

  // 给每个桌面小窗口决定是不是便笺：布局变了、文件打开了、改了"窗口最上面那一行"都会调用，不传参数，不返回东西
  // 这个小窗口只有一个标签页、里面是一篇笔记吗？
  //   是 → 便笺：涂成这张便笺的颜色（默认奶黄），只留便笺细条，文件标签那一行、"← →"那一行、最小化最大化按钮都不显示
  //        不管设置"窗口最上面那一行"选的是什么（那一项只管主窗口和不是便笺的小窗口）
  //   否 → 普通小窗口，白色，上面的行按"窗口最上面那一行"显示（比如拖进来好几个标签页时，要靠文件标签切换）
  // 例：便笺 11.17完成事项，主窗口设置成"一直显示" → 卡片还是奶黄色，只有细条，鼠标在卡片里按一下细条才出来
  updateStickyBars() {
    // 主窗口上不该有只给小窗口用的 class（有了会藏掉主窗口的文件标签那一行和"← →"那一行）→ 有就拿掉
    document.body.removeClass('onl-pop-auto', 'onl-pop-peek', 'onl-sticky', 'onl-outline-pop');
    (this._barWins || new Set()).forEach((win) => {
      if (win === window || win.closed) return;
      const leaves = this.leavesOfWindow(win);
      const on = leaves.length === 1 && leaves[0].view.getViewType() === 'markdown';
      const body = win.document.body;
      this.keepClass(win, 'onl-sticky', on);
      this.applyDerivedWindow(win, leaves.length === 1 && ['markdown', OUTLINE_VIEW, OUTLINE_PDF_VIEW, STICKY_LIST_VIEW].includes(leaves[0].view.getViewType()));
      if (!on) return;
      const path = this.stickyPath(win);
      body.dataset.onlStickyPath = path;
      this.hookStickyKeys(leaves[0].view);
      if (path && !this.settings.stickyNotes[path]) { this.settings.stickyNotes[path] = true; this.save(); }
      this.paintStickyActive(win, win.document.hasFocus());
      if (win.onlPaintFormat) win.onlPaintFormat();
      this.applyDock(win, path);
      if (!this.settings.stickyDock[path]) this.fitStickyToScreen(win, path);
      this.applyStickyTop(win, path);
      // 这张卡片的颜色写在它自己窗口的 body 上，styles.css 里 body.onl-sticky 的规则读这几个变量
      const c = STICKY_COLORS[this.settings.stickyColors[path] || 0];
      body.style.setProperty('--onl-paper', c.paper);
      body.style.setProperty('--onl-bar', c.bar);
      body.style.setProperty('--onl-ink', c.ink);
      body.style.setProperty('--onl-icon', c.icon);
      // 深灰便笺（白字）上按钮变亮，别的便笺上按钮变暗
      body.style.setProperty('--onl-tint', c.ink === '#FFFFFF' ? '255, 255, 255' : '0, 0, 0');
    });
    this.refreshStickyList();
  }

  // 插件开出来的衍生窗口（便笺、目录）不让 WindowTabs 收进标签组：
  //   WindowTabs 只收同时带"最小化""最大化"两个按钮样式的窗口（它的 FramelessWindow.isOrdinary），收进去以后按组的大小把窗口撑大
  //   derived 是 true → 关掉这个窗口的最小化、最大化（Electron 会去掉这两个按钮的样式），WindowTabs 就不收它；已经在组里的，它下次检查时放出来
  //   derived 是 false（你自己拖出去、放着好几个标签页的小窗口）→ 恢复最小化、最大化，WindowTabs 照常收
  //   只在和现在不一样时才改：布局变化时会被反复调用
  // 例：在桌面小窗口里打开一张便笺 → 便笺没有最小化、最大化 → WindowTabs 不给它挂标签、不改它大小；主窗口照常被 WindowTabs 收
  applyDerivedWindow(win, derived) {
    const ew = win && !win.closed && win.electronWindow;
    if (!ew || typeof ew.setMaximizable !== 'function') return;
    // 布局每变一次就会调到这里：和上次一样就不再问系统（每问一次都要等一个来回）
    // WindowTabs 之后又把它收进组了 → 最多 5 秒后的下一次再放出来
    if (win.onlDerivedSet === derived && Date.now() - (win.onlDerivedAt || 0) < 5000) return;
    win.onlDerivedSet = derived; win.onlDerivedAt = Date.now();
    try {
      if (ew.isMinimizable() === derived) ew.setMinimizable(!derived);
      if (ew.isMaximizable() === derived) ew.setMaximizable(!derived);
      // Mac：窗口左上角的红黄绿三个按钮会盖在便笺、目录小窗口最上面那一行（目录的级别按钮、便笺的 +）上 → 衍生窗口不显示这三个按钮（它们自己右上角有 ×）
      // 只在和上次不一样时才改：布局变化时会被反复调用
      if (Platform.isMacOS && typeof ew.setWindowButtonVisibility === 'function' && win.onlTrafficHidden !== derived) {
        ew.setWindowButtonVisibility(!derived);
        win.onlTrafficHidden = derived;
      }
    } catch (e) { /* 窗口已经关了 */ }
  }

  // 便笺窗口比它所在屏幕能放窗口的区域还宽或还高（以前被 WindowTabs 收进标签组撑大，Obsidian 重启又按这个大小恢复）
  //   → 缩回这篇笔记记着的大小（settings.stickySizes），没记过 → 默认大小（STICKY_SIZE）；位置挪回这块屏幕里
  //   没超出 → 不动
  fitStickyToScreen(win, path) {
    const ew = win && !win.closed && win.electronWindow;
    if (!ew) return;
    // 布局每变一次就会调到这里，每次要问系统好几个来回 → 每个窗口 3 秒内最多量一次
    if (Date.now() - (win.onlFitAt || 0) < 3000) return;
    win.onlFitAt = Date.now();
    try {
      const remote = win.electron.remote;
      const disp = remote.screen.getDisplayMatching(ew.getBounds());
      const area = disp.workArea;
      const [w, h] = ew.getSize();
      if (w <= area.width * 0.9 && h <= area.height * 0.95) return;
      const saved = this.settings.stickySizes[path];
      const ok = saved && saved.width <= area.width * 0.9 && saved.height <= area.height * 0.95;
      const size = ok ? saved : STICKY_SIZE;
      win.onlOpenSize = size; // 这次缩小不算你调的，不记进 stickySizes
      ew.setBounds({ x: Math.max(area.x, Math.min(ew.getBounds().x, area.x + area.width - size.width)), y: Math.max(area.y, Math.min(ew.getBounds().y, area.y + area.height - size.height)), width: size.width, height: size.height });
    } catch (e) { /* 问不到屏幕就不动 */ }
  }

  // 便笺要不要一直置顶：走 Electron 的 alwaysOnTop，不经过 WindowTop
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

  // 笔记正文宽度、Tufte 样式右侧页边（设置里可调）：
  //   正文宽度 0 → 自适应，不限制最大宽度，铺满笔记区；大于 0 → 最宽这么多像素
  //   Tufte 页边是笔记区宽度的百分之几（0–30）：只给有旁注的笔记留（见 syncMarginNote），没旁注的笔记照常铺满
  // 写在 head 里一段自己的 <style> 上，不写在 body 的 style 上：Obsidian 有时会把 body 的 style 整个换掉，写在上面会丢
  applyWidths() {
    const w = Math.max(0, Number(this.settings.bodyWidth) || 0);
    const raw = Number(this.settings.tufteGutter);
    const g = Number.isFinite(raw) ? Math.max(0, Math.min(30, raw)) : 30;
    document.body.addClass('onl-bodyw');
    let el = document.getElementById('onl-width-vars');
    if (!el) {
      el = document.createElement('style');
      el.id = 'onl-width-vars';
      document.head.appendChild(el);
      this.register(() => el.remove());
    }
    el.textContent =
      (w > 0 ? `body.onl-bodyw { --onl-bodyw: ${w}px; }\n` : '') +
      `body.onl-tufte { --onl-tufte-gutter: ${g}cqi; }`;
  }

  // 这篇笔记里有没有要排在右边页边里的东西（[!sidenote]、[!marginnote]、[!figure…]）：
  //   有 → 给这个笔记窗口加上 onl-margin-note，Tufte 样式才在右边留页边
  //   没有 → 页边收起来，正文铺到右边
  // 按文件的修改时间记结果，没改过不重复读全文
  async syncMarginNote(view) {
    if (!view || view.getViewType() !== 'markdown' || !view.file) return;
    const file = view.file;
    this._marginCheck = this._marginCheck || new Map();
    const prev = this._marginCheck.get(file.path);
    if (prev && prev.mtime === file.stat.mtime) { view.containerEl.toggleClass('onl-margin-note', prev.has); return; }
    let has = false;
    try { has = /\[!(?:sidenote|marginnote|figure)/i.test(await this.app.vault.cachedRead(file)); } catch (e) { /* 读不到就当没有旁注 */ }
    this._marginCheck.set(file.path, { mtime: file.stat.mtime, has });
    if (view.file === file) view.containerEl.toggleClass('onl-margin-note', has);
  }

  // 在 win 这个窗口（主窗口或桌面小窗口）里写好 --onl-u 和 --onl-d，并且一直守着它们，同一个窗口只装一次
  // --onl-u 是什么：1 个 OneNote 屏幕像素等于几个 CSS 像素（= 0.8 × 显示器缩放 ÷ devicePixelRatio）；styles.css 里的尺寸都写成"屏幕像素数 × --onl-u"
  //   为什么不是 1 ÷ devicePixelRatio：那样面板会按物理像素钉死，换到 200% 的副屏就只剩一半大（和 OneNote、Obsidian 自己都不搭了）
  //   现在把"1 个单位 = 0.8 个 DIP"当基准，在哪块屏、Obsidian 缩放多少，面板在屏幕上都是同一个大小
  // 写在哪：页面最外层（html）和 body 上各写一份
  // 什么时候重写？
  //   窗口大小变了（拖到另一块缩放不同的屏幕、按 Ctrl+加减号改 Obsidian 缩放时也会发这个事件）→ 按新的缩放重算
  //   窗口拖到了另一块屏幕 → 按那块屏幕的缩放重算
  //   html 或 body 的 style 被改了，--onl-u、--onl-d 不见了或者不对 → 马上写回去
  //   其它 → 不动
  // 例：屏幕缩放 175% → --onl-u = 0.571px；Obsidian 过一阵把主窗口的样式重新抄给便笺小窗口，便笺 body 上的 --onl-u 被冲掉
  //     → 以前：退回默认的 1px，便笺里所有东西一下子变成 1.75 倍大；现在：马上写回 0.571px
  keepUnit(win) {
    if (!this._unitWins) this._unitWins = new WeakSet();
    if (this._unitWins.has(win)) return;
    this._unitWins.add(win);
    const doc = win.document;
    // --onl-d：Windows 缩放 100% 时的 1 个像素是几个 CSS 像素（= 这块屏幕的缩放 ÷ devicePixelRatio）；Obsidian 不缩放时就是 1px
    //   Windows 便笺按它算大小，便笺样子的卡片也用它（styles.css 里便笺那一段），换到缩放不同的屏幕上两边一起变
    //   例：屏幕 125%、Obsidian 按 Ctrl+加号放大到 110% → devicePixelRatio = 1.375 → --onl-d = 1.25 ÷ 1.375 = 0.909px
    const scaleOf = () => {
      try {
        const remote = win.electron.remote;
        return remote.screen.getDisplayMatching(win.electronWindow.getBounds()).scaleFactor || win.devicePixelRatio;
      } catch (e) { return win.devicePixelRatio; }
    };
    // 问 Windows"这个窗口在哪块屏幕、缩放多少"要等主进程回话，页面会停一下，所以问到的缩放记在 scale 里：
    //   窗口刚打开、拖到别处停下、改完大小停下 0.25 秒 → 重新问一次（ask）
    //   Obsidian 改了页面样式（会把 --onl-u、--onl-d 冲掉）→ 不问，用记下的 scale 补回去（set）
    // 例：拖窗口边改大小，一秒里有几十次 resize → 只在松手 0.25 秒后问一次
    let scale = scaleOf(), askTimer = 0;
    const ask = () => { window.clearTimeout(askTimer); askTimer = window.setTimeout(() => { if (win.closed) return; scale = scaleOf(); set(); }, 250); };
    const set = () => {
      if (win.closed) return;
      // dip：1 个 DIP 是几个 CSS 像素（显示器缩放 ÷ devicePixelRatio，Obsidian 不缩放时就是 1px）
      const dip = scale / win.devicePixelRatio;
      const v = `${0.8 * dip}px`;
      const d = `${dip}px`;
      for (const el of [doc.documentElement, doc.body]) {
        if (!el) continue;
        if (el.style.getPropertyValue('--onl-u') !== v) el.style.setProperty('--onl-u', v);
        if (el.style.getPropertyValue('--onl-d') !== d) el.style.setProperty('--onl-d', d);
      }
    };
    set();
    this.registerDomEvent(win, 'resize', () => { set(); ask(); });
    // 窗口拖到另一块屏幕：Electron 发 moved（Windows、macOS），停下来以后重新问一次缩放
    try { win.electronWindow.on('moved', ask); this.register(() => { try { win.electronWindow.off('moved', ask); } catch (e) { /* 窗口已经关了 */ } }); } catch (e) { /* 不是桌面版 */ }
    const ob = new win.MutationObserver(set);
    ob.observe(doc.documentElement, { attributes: true, attributeFilter: ['style'] });
    ob.observe(doc.body, { attributes: true, attributeFilter: ['style'] });
    (this._unitWatchers = this._unitWatchers || []).push(ob);
  }

  // 请 Windows 把 win 这个桌面小窗口的四个角换成大号圆角（和 Windows 便笺一样），同一个窗口只做一次
  // 为什么要这样：窗口的角是 Windows 画的，网页里的样式管不到；Obsidian 的小窗口默认是小号圆角，Windows 便笺是大号圆角
  // 怎么做：拿到这个窗口在 Windows 里的编号（HWND），开一个看不见的 PowerShell，调用 Windows 的 DwmSetWindowAttribute，
  //   把"圆角样式"（33 号属性）设成"大号圆角"（2）；PowerShell 启动要 1 秒左右，所以窗口开出来稍等一下角才变圆
  // 不是 Windows（macOS、Linux）、或者 Windows 10（没有这个属性）→ 什么都不做
  roundWindowCorners(win) {
    if (!Platform.isWin) return;
    if (!this._roundWins) this._roundWins = new WeakSet();
    if (this._roundWins.has(win)) return;
    this._roundWins.add(win);
    try {
      const buf = win.electronWindow.getNativeWindowHandle();
      const hwnd = buf.length >= 8 ? buf.readBigUInt64LE(0).toString() : String(buf.readUInt32LE(0));
      const script = [
        "$sig = '[DllImport(\"dwmapi.dll\")] public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);'",
        '$t = Add-Type -MemberDefinition $sig -Name Dwm -Namespace OnlCorner -PassThru',
        '$v = 2',
        `exit $t::DwmSetWindowAttribute([IntPtr]::new(${hwnd}), 33, [ref]$v, 4)`,
      ].join('\n');
      // 脚本按 PowerShell 要的格式（UTF-16 再转 Base64）传过去，里面的引号就不用再转义
      const encoded = require('buffer').Buffer.from(script, 'utf16le').toString('base64');
      require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
        { windowsHide: true, timeout: 15000 }, (err) => { if (err) console.warn('onl: 便笺圆角没设上', err.code, err.message); });
    } catch (e) { console.warn('onl: 便笺圆角没设上', e); }
  }

  // 给 win 这个窗口（主窗口或桌面小窗口）装上"鼠标到最上面才显示那一行"，同一个窗口只装一次
  // 什么时候显示？
  //   这是便笺样子的卡片（body 上有 onl-sticky）→ 只看它是不是当前窗口（paintStickyActive）；下面几条都不管便笺
  //   鼠标移到最上面的细边上（主窗口 6 像素高，桌面小窗口 14 像素高）→ 显示
  //   鼠标一下子冲到窗口最上沿 → 显示（窗口没有系统边框时，最上面几个像素归系统管，网页收不到鼠标移动，只收得到"鼠标离开网页"）
  //   其它情况 → 不变
  // 什么时候收回？
  //   鼠标移到这一行以外的地方，0.4 秒后 → 收回
  //   鼠标离开了整个窗口 → 收回
  //   正在改这一行里的笔记标题 → 先不收回
  //   其它情况 → 不变
  // 例：桌面小窗口里鼠标移到最上面 → 文件标签和"← → 文件夹 / 笔记名"两行盖在笔记上面 → 鼠标回到正文 0.4 秒后 → 两行收回
  watchTopBar(win) {
    if (!this._barWins) this._barWins = new Set();
    if (this._barWins.has(win)) return;
    this._barWins.add(win);
    const doc = win.document;
    const isPopout = win !== window;
    // Obsidian 外面那几层框架（整个工作区、左中右三块、标签组、标签页）本来不会滚：它们是 overflow: hidden。
    // 但里面的东西被 focus()、scrollIntoView() 时，浏览器会把这些框架也滚一下，让那个东西露出来；
    // 一旦框架被往上滚了几十像素，文件标签那一行和"← →"那一行就被推到窗口外面，看起来像是"上面那一行没了"，而且不会自己回来。
    // 这里听这个窗口里所有的滚动（滚动事件不往外冒，所以在捕获阶段听）：滚的是这几层框架之一 → 马上滚回 0
    // 例：PDF 里点了一下页码框，标签组被滚上去 80 像素 → 同一帧里滚回 0，上面两行还在原地
    const LAYOUT_BOXES = '.app-container, .horizontal-main-container, .workspace, .workspace-split, .workspace-tabs, .workspace-tab-container, .workspace-leaf, .workspace-leaf-content';
    // PDF 拖动、放大、滚动后还没满 5 秒，你就去按了 PDF 阅读区以外的地方（笔记、目录、左栏）→ 推迟的事马上做（见 PdfiumView.busyRelease）
    this.registerDomEvent(doc, 'pointerdown', (e) => {
      if (!this.pvGrabbing || (e.target && e.target.closest && e.target.closest('.onl-pv-scroll'))) return;
      for (const l of this.app.workspace.getLeavesOfType(PDFIUM_VIEW)) if (l.view.busyRelease) l.view.busyRelease();
    }, { capture: true });
    this.registerDomEvent(doc, 'scroll', (e) => {
      const t = e.target;
      if (!t || !t.matches || !t.matches(LAYOUT_BOXES)) return;
      if (t.closest('.mod-stacked')) return; // 标签页叠放模式：标签组本来就左右滚
      if (t.scrollTop) t.scrollTop = 0;
      if (t.scrollLeft) t.scrollLeft = 0;
    }, { capture: true, passive: true });
    const peekClass = isPopout ? 'onl-pop-peek' : 'onl-bar-peek';
    const barSelector = '.workspace-tab-header-container, .titlebar' + (isPopout ? ', .view-header, .onl-sticky-bar' : '');
    // 这个窗口最上面的行要不要"平时藏着、需要时出来"？
    //   设置是"鼠标移到最上面时显示" → 要
    //   小窗口、设置是"一直隐藏" → 要（不然小窗口拖不动也关不掉）
    //   便笺 → 要，不管设置选什么（便笺一直只有细条，按一下鼠标细条才出来）
    //   其它（主窗口设置是"一直显示"或"一直隐藏"、普通小窗口设置是"一直显示"）→ 不要，照常
    const sticky = () => isPopout && doc.body.hasClass('onl-sticky');
    const active = () => this.settings.topBar === 'hover' || (isPopout && this.settings.topBar === 'never') || sticky();
    if (isPopout) {
      // 小窗口刚开出来时 body 上可能已经带着从主窗口抄过来的 onl-bar-*，先清一遍（见 applyTopBar 里的说明）
      doc.body.removeClass('onl-bar-hover', 'onl-bar-never', 'onl-bar-peek');
      this.keepUnit(win);
      this.roundWindowCorners(win);
      doc.body.toggleClass('onl-pop-auto', this.settings.topBar !== 'always');
      this.addStickyBar(win);
      this.updateStickyBars();
    }

    // 问系统：鼠标现在在不在 win 这个窗口的范围里。问不到 → 当作在，等下一次鼠标移动再决定
    const cursorInside = () => {
      try {
        const p = win.electron.remote.screen.getCursorScreenPoint();
        const b = win.electronWindow.getBounds();
        return p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
      } catch (e) { return true; }
    };
    let hideTimer = null;
    let pollTimer = null;
    const stopPoll = () => { window.clearInterval(pollTimer); pollTimer = null; };
    const hide = () => { window.clearTimeout(hideTimer); stopPoll(); if (!win.closed) doc.body.removeClass(peekClass); };
    const show = () => {
      window.clearTimeout(hideTimer);
      doc.body.addClass(peekClass);
      if (pollTimer) return;
      // 这一行显示着的时候，每 0.3 秒问一次鼠标还在不在窗口里：这一行可以拖动窗口，鼠标在上面时网页收不到任何鼠标事件，从这里移出窗口不会有通知
      pollTimer = window.setInterval(() => { if (win.closed || !cursorInside()) hide(); }, 300);
    };
    this.register(() => {
      window.clearTimeout(hideTimer);
      stopPoll();
      if (isPopout && !win.closed) doc.body.removeClass('onl-pop-auto', 'onl-pop-peek');
      this._barWins.delete(win);
    });

    // 便笺：变成当前窗口 → 上栏滑下来；不再是当前窗口 → 马上收起（paintStickyActive）
    //   上栏收着的时候那一条也能按住拖动窗口（styles.css 里一直是 drag），不用先点一下
    if (isPopout) {
      this.registerDomEvent(win, 'focus', () => { if (sticky()) this.paintStickyActive(win, true); });
      this.registerDomEvent(win, 'blur', () => { if (sticky()) this.paintStickyActive(win, false); });
    }
    this.registerDomEvent(doc, 'mouseover', (e) => {
      if (!active() || sticky()) return;
      // 桌面小窗口里的元素不是主窗口的 Element，不能用 instanceof Element 判断
      const inBar = e.target && e.target.closest && e.target.closest(barSelector);
      window.clearTimeout(hideTimer);
      if (inBar) show();
      else if (doc.body.hasClass(peekClass)) {
        const a = doc.activeElement;
        if (a && a.closest && a.closest('.view-header')) return;
        hideTimer = window.setTimeout(hide, 400);
      }
    });
    this.registerDomEvent(doc.documentElement, 'mouseleave', (e) => {
      if (active() && !sticky() && e.clientY <= 10 && cursorInside()) show();
    });
  }

  // 给每个打开的笔记视图配一个悬浮目录；视图关掉了就把它的目录拿掉；视图换了笔记就重新取标题
  // 设置里关掉了悬浮目录 → 把所有目录都拿掉
  syncOutlines() {
    const on = this.settings.outlineEnabled;
    const mdAll = on ? this.app.workspace.getLeavesOfType('markdown').map((l) => l.view) : [];
    const pdfAll = on ? this.pdfLeaves().map((l) => l.view) : [];
    const views = new Set([...mdAll, ...pdfAll]);
    for (const [view, o] of this.outlines) {
      if (!views.has(view)) { o.destroy(); this.outlines.delete(view); }
    }
    for (const view of views) {
      if (!view.file) continue;
      let o = this.outlines.get(view);
      if (!o) { o = new FloatingOutline(this, view); this.outlines.set(view, o); }
      if (o.file !== view.file || !o.nodes.length) o.rebuild();
      o.attach();
    }
    // 只在"真正看得见"的窗口上画目录：切到后台的标签页宽度是 0，它的目录一律不显示
    const live = (v) => !!v && !!v.containerEl && v.containerEl.offsetWidth > 0;
    // 这个视图在不在主窗口中间（不在便笺、桌面小窗口、目录小窗口、左右栏里）
    const inMain = (v) => !!v && !!v.leaf && v.leaf.getRoot && v.leaf.getRoot() === this.app.workspace.rootSplit && v.leaf.getContainer().win === window;
    const al = this.app.workspace.activeLeaf;
    const act = al && al.view && this.outlines.has(al.view) && inMain(al.view) ? al.view : null;
    const isMd = (v) => !!v && v.getViewType() === 'markdown';
    // 最后一次用过的、主窗口中间的笔记：点便笺、点目录小窗口、点 PDF 时，当前窗口变成了那边，不算
    if (isMd(act)) this._lastOutlineView = act;
    const pairNote = this.pairValid() ? this.pair.noteLeaf.view : null;
    const pairPdf = this.pair ? this.pair.pdfLeaf.view : null;
    const usable = (v) => v && this.outlines.has(v) && live(v);
    // 目录在单独小窗口里（outlineWinHost 有值）时：只放笔记的目录（PDF 的目录留在 PDF 窗口里），同一时间只显示一篇，按顺序找：
    //   1. 当前正在用的主窗口里的笔记
    //   2. 最后一次用过的主窗口里的笔记（点了便笺、点了 PDF、点了小窗口自己、点了左右栏时用这个）
    //   3. 正在读书时右边的笔记
    //   4. 主窗口中间看得见的第一篇笔记
    //   5. 上一次显示的那篇（还开着就行，看不见也留着）：免得切到不是笔记的标签页时小窗口变成空白
    // 例：在读书，点左边 PDF → 小窗口还是右边笔记的标题；点桌面上的便笺 → 小窗口不变
    let popShown = null;
    if (this.outlineWinHost('md')) {
      const anyLive = [...this.outlines.keys()].find((v) => isMd(v) && inMain(v) && live(v));
      popShown = [isMd(act) ? act : null, this._lastOutlineView, pairNote, anyLive].find(usable)
        || (this._popShown && this.outlines.has(this._popShown) ? this._popShown : null);
      // 都没有（例：Obsidian 刚启动，前面是一份 PDF，笔记的标签页都在后面还没加载）→
      //   找主窗口里上次显示的那篇笔记（outlineLastPath）的标签页，没有就找第一个笔记标签页；还没加载的先加载（loadIfDeferred），加载好再来一次
      if (!popShown) {
        let pick = null, first = null;
        this.app.workspace.iterateRootLeaves((l) => {
          const st = l.getViewState && l.getViewState();
          const path = st && st.state && st.state.file;
          if (!st || st.type !== 'markdown' || l.getContainer().win !== window) return;
          if (!first) first = l;
          if (path === this.settings.outlineLastPath && !pick) pick = l;
        });
        const leaf = pick || first;
        if (leaf && leaf.view && this.outlines.has(leaf.view)) popShown = leaf.view;
        else if (leaf && typeof leaf.loadIfDeferred === 'function' && !this._loadingOutline) {
          this._loadingOutline = true;
          Promise.resolve(leaf.loadIfDeferred()).then(() => setTimeout(() => { this._loadingOutline = false; this.syncOutlines(); }, 300));
        }
      }
      this._popShown = popShown;
      if (popShown && popShown.file && this.settings.outlineLastPath !== popShown.file.path) { this.settings.outlineLastPath = popShown.file.path; this.saveSoon(); }
    }
    // PDF 目录在单独小窗口里时：只放 PDF 的目录，同一时间只显示一份，按顺序找：
    //   1. 当前正在用的主窗口里的 PDF  2. 最后一次用过的主窗口里的 PDF  3. 正在读书时左边的 PDF  4. 主窗口中间看得见的第一个 PDF  5. 上一次显示的那份
    if (this.isPdfView(act)) this._lastOutlinePdf = act;
    let popPdf = null;
    if (this.outlineWinHost('pdf')) {
      const anyPdf = [...this.outlines.keys()].find((v) => this.isPdfView(v) && inMain(v) && live(v));
      popPdf = [this.isPdfView(act) ? act : null, this._lastOutlinePdf, pairPdf, anyPdf].find(usable)
        || (this._popPdf && this.outlines.has(this._popPdf) ? this._popPdf : null);
      this._popPdf = popPdf;
    }
    // 目录拖出来放在 Obsidian 窗口上（outlinePos 不是 null）时，所有笔记的目录都在同一个位置，只显示一个，按顺序找：
    //   1. 当前正在用的笔记窗口
    //   2. 最后一次用过的主窗口里的笔记（点了左栏、右栏的页列表、便笺以后用这个；以前这时目录会藏起来，要再点一下正文才出来）
    //   3. 正在读书时右边的笔记窗口
    //   4. 主窗口中间看得见的第一篇笔记（例：刚打开 Obsidian，还没点过任何地方）
    //   都不是（看得见的都不是笔记，比如切到了一份 PDF）→ 一个笔记目录都不显示，免得上一篇文章的目录还留在屏幕上
    let shown = null;
    if (this.settings.outlinePos) {
      const activeMd = act && act.getViewType() === 'markdown' ? act : null;
      const anyMd = [...this.outlines.keys()].find((v) => isMd(v) && inMain(v) && live(v));
      shown = [activeMd, this._lastOutlineView, pairNote, anyMd].find(usable) || null;
    }
    // PDF 窗口的目录拖出来（pdfOutlinePos 不是 null）时也只显示一个，按顺序找：
    //   1. 当前正在用的 PDF 窗口  2. 正在读书时左边的 PDF 窗口  3. 看得见的第一个 PDF 窗口
    let shownPdf = null;
    if (this.settings.pdfOutlinePos) {
      const activePdf = act && this.isPdfView(act) ? act : null;
      const visible = [...this.outlines.keys()].find((v) => this.isPdfView(v) && live(v));
      shownPdf = [activePdf, pairPdf, visible].find(usable) || null;
    }
    for (const [view, o] of this.outlines) {
      const pdf = this.isPdfView(view);
      if (this.outlineWinHost(pdf ? 'pdf' : 'md')) { o.root.toggleClass('is-away', view !== (pdf ? popPdf : popShown)); continue; }
      const pos = pdf ? this.settings.pdfOutlinePos : this.settings.outlinePos;
      o.root.toggleClass('is-away', !!pos && (view !== (pdf ? shownPdf : shown) || !live(view)));
    }
    if (document.body.hasClass('onl-outline-pop')) document.body.removeClass('onl-outline-pop'); // 主窗口不该有这个 class（会藏掉主窗口的标签栏）
    // 目录小窗口（笔记的、PDF 的）自己的窗口要有这个 class：重启后恢复出来时，打开那一刻可能还拿不到小窗口，这里补上
    for (const leaf of Object.values(this.outlineLeaves || {})) {
      const w = leaf && leaf.getContainer && leaf.getContainer().win;
      if (w && w !== window && !w.closed && !w.document.body.hasClass('onl-outline-pop')) w.document.body.addClass('onl-outline-pop');
    }
    // 不是这个插件画的目录（比如旧的"悬浮目录"插件停用时没清干净的）→ 拿掉
    const mine = new Set([...this.outlines.values()].map((o) => o.root));
    document.querySelectorAll('.fo-root').forEach((r) => { if (!mine.has(r)) r.remove(); });
  }

  // 把目录放到 pos（{ left, top }，见设置的 outlinePos）；pos 是 null → 放回每篇笔记的右上角
  // key：'outlinePos'（笔记窗口的目录）或 'pdfOutlinePos'（PDF 窗口的目录）
  setOutlinePos(pos, key = 'outlinePos') {
    this.settings[key] = pos;
    this.save();
    // 双击拖动手柄"放回右上角"时，目录如果在单独小窗口里，小窗口也关掉
    if (!pos) this.closeOutlineWindow(key === 'pdfOutlinePos' ? 'pdf' : 'md');
    this.syncOutlines();
  }

  // 目录现在在单独小窗口里吗？
  //   是 → 返回放目录的那个容器（小窗口里视图的 contentEl）
  //   不是（没开过、小窗口已经关了）→ 返回 null
  //   kind：'md' 笔记目录的小窗口（默认），'pdf' PDF 目录的小窗口；两个各开各的
  outlineWinHost(kind = 'md') {
    const leaf = (this.outlineLeaves || {})[kind];
    const v = leaf && leaf.view;
    return v && v.getViewType() === (kind === 'pdf' ? OUTLINE_PDF_VIEW : OUTLINE_VIEW) && v.contentEl.isConnected ? v.contentEl : null;
  }

  // 把目录放进一个单独的小窗口：x、y 是小窗口左上角在屏幕上的位置（拖出应用窗口时，就是松手的地方）；w、h 是小窗口的宽和高
  //   已经有目录小窗口了 → 不再开第二个，只把它挪到 x、y
  //   这台电脑开不了单独窗口（手机、平板）→ 什么都不做，目录留在原处
  async popOutOutline(x, y, kind = 'md') {
    if (!Platform.isDesktopApp || !this.app.workspace.openPopoutLeaf) return;
    if (this.outlineWinHost(kind)) {
      const win = this.outlineLeaves[kind].getContainer().win;
      win.electronWindow.setPosition(Math.round(x), Math.round(y));
      return;
    }
    // 小窗口多大：记过（笔记的 outlineWinSize、PDF 的 outlinePdfWinSize）→ 用记下的；没记过 → 280×480
    const saved = this.settings[kind === 'pdf' ? 'outlinePdfWinSize' : 'outlineWinSize'];
    const size = saved && saved.width && saved.height ? { width: saved.width, height: saved.height } : { width: 280, height: 480 };
    const data = { size, x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)) };
    const leaf = this.app.workspace.openPopoutLeaf(data);
    // Obsidian 开窗口时不一定用传进去的大小 → 窗口显示出来之前再设一次（和 openDesktopCard 一样）
    leaf.getContainer().win.electronWindow.setSize(size.width, size.height);
    await leaf.setViewState({ type: kind === 'pdf' ? OUTLINE_PDF_VIEW : OUTLINE_VIEW, active: true });
  }

  // 把目录放进右侧栏（页列表下面分出来的一格）：kind 'md' 笔记的目录，'pdf' PDF 的目录
  //   用的和目录小窗口是同一个视图（OutlineWindowView），只是开在右侧栏里，不开单独的窗口；目录一直显示现在看的（或最后看的）那篇笔记的标题
  //   已经开着目录小窗口 → 先关掉小窗口，再放进右侧栏；已经在右侧栏 → 只把那一格显示出来
  //   放回去：点右侧栏目录右上角的 ×（closeOutlineWindow），目录回到笔记右上角（或你拖到的位置）
  async openOutlineSide(kind = 'md') {
    const host = this.outlineWinHost(kind);
    const cur = (this.outlineLeaves || {})[kind];
    if (host && cur && cur.getContainer().win === window) { this.app.workspace.revealLeaf(cur); return; }
    if (host) this.closeOutlineWindow(kind);
    const leaf = this.app.workspace.getRightLeaf(true);
    if (!leaf) return;
    await leaf.setViewState({ type: kind === 'pdf' ? OUTLINE_PDF_VIEW : OUTLINE_VIEW, active: false });
    this.app.workspace.revealLeaf(leaf);
  }

  // 点目录小窗口的图钉：记进设置的 outlineWinPinned，小窗口马上按新的方式摆（见 OutlineWindowView.applyPin），所有目录上的图钉一起变
  setOutlineWinPinned(on) {
    this.settings.outlineWinPinned = on;
    this.save();
    for (const o of this.outlines.values()) o.winPin.toggleClass('is-on', on);
    for (const leaf of Object.values(this.outlineLeaves || {})) { const v = leaf && leaf.view; if (v && v.applyPin) v.applyPin(); }
  }

  // 关掉目录的单独小窗口（没有就什么都不做）：关掉以后目录回到原来的位置（笔记右上角，或者拖到主窗口上的地方）
  closeOutlineWindow(kind = 'md') {
    this.outlineLeaves = this.outlineLeaves || {};
    const leaf = this.outlineLeaves[kind];
    this.outlineLeaves[kind] = null;
    if (leaf && leaf.view && [OUTLINE_VIEW, OUTLINE_PDF_VIEW].includes(leaf.view.getViewType())) leaf.detach();
  }

  // 目录面板的大小：w 宽、h 高（像素，见设置的 outlineWidth、outlineHeight）；是 null → 恢复默认大小
  setOutlineSize(w, h) {
    this.settings.outlineWidth = w;
    this.settings.outlineHeight = h;
    this.save();
    for (const o of this.outlines.values()) o.applySize();
  }

  // 目录上的"专注"按钮：on 为真 → 主窗口里所有笔记的正文变空白（body 加 onl-recite，styles.css 把正文藏起来，标题和目录还在），左栏收起
  //   on 为假 → 正文回来；按下之前左栏是开着的 → 再展开；按下之前本来就收着 → 不动
  //   on 为真的时候笔记的目录一直展开着（不用先固定、鼠标移开也不收）；on 变成假 → 目录照固定没固定来，没固定的收回去（鼠标还在目录上 → 移开再收）
  //   退出：再按一次快捷键、点眼睛、按 Esc（见 setupFocusMode）
  //   不记进设置：重开 Obsidian 时正文照常显示
  // 例：右栏目录里点眼睛 → 正文空白、左栏收起，看着"读空格隔开的文字输入"这些标题背；再点一下 → 正文和左栏都回来
  setRecite(on) {
    if (!!this.reciteOn === on) return;
    this.reciteOn = on;
    const left = this.app.workspace.leftSplit;
    if (on) { this.reciteLeftWasOpen = !left.collapsed; left.collapse(); }
    else if (this.reciteLeftWasOpen) left.expand();
    document.body.toggleClass('onl-recite', on);
    for (const o of this.outlines.values()) if (o.reciteBtn) {
      o.reciteBtn.toggleClass('is-on', on);
      setIcon(o.reciteBtn, on ? 'eye' : 'eye-off');
      o.reciteBtn.setAttr('aria-label', on ? '退出专注：正文显示回来' : '专注：正文变空白，看着标题背');
      if (on) o.setOpen(true); else if (!o.root.matches(':hover')) o.setOpen(false);
    }
  }

  setOutlinePinned(pinned) {
    this.settings.outlinePinned = pinned;
    this.save();
    for (const o of this.outlines.values()) { o.setOpen(pinned); o.applyState(); }
  }

  // 导出 PDF（Obsidian 自带的"导出为 PDF"，插件菜单里的"导出为 PDF…"也是它）以后：不用预览打开 PDF，改成在访达里打开 PDF 所在的文件夹、选中这个 PDF
  //   Obsidian 导出时：先开一个看不见的窗口（window.open('about:blank', …, 'hide=true')），把笔记排好版放进去；
  //   这个窗口用它自己的 ipcRenderer 给后台发一条消息 print-to-pdf，带着 filepath（PDF 存到哪）和 open（存完要不要用默认程序打开，导出时总是真）；
  //   后台把 PDF 写好 → open 是真的就用默认程序（Mac 上是预览）打开 → 回一条 print-to-pdf
  //   这里：每个新开的窗口（window.open）和主窗口，都把 ipcRenderer.send 换成 pdfSendPatch 里的那个
  //   只在 Mac 上这样做；插件停用时换回 Obsidian 原来的 window.open 和主窗口原来的 send
  // 例：导出到 ~/Desktop/代码.pdf → 不弹预览，弹出访达窗口，显示桌面，代码.pdf 被选中
  pdfShowInFinder() {
    if (!Platform.isMacOS || !window.electron) return;
    const undo = pdfSendPatch(window.electron.ipcRenderer);
    if (undo) this.register(undo);
    const open = window.open;
    window.open = function (...args) {
      const w = open.apply(this, args);
      // 新窗口的 electron 是过一会儿才放进去的：每 20 毫秒看一次，拿到 ipcRenderer 就换掉它的 send；最多看 10 秒，窗口关了就不看了
      if (w) {
        let n = 0;
        const timer = window.setInterval(() => {
          let ipc = null;
          try { ipc = w.electron && w.electron.ipcRenderer; } catch (e) { /* 窗口已经关了 */ }
          if (ipc) pdfSendPatch(ipc);
          if (ipc || ++n > 500 || w.closed) window.clearInterval(timer);
        }, 20);
      }
      return w;
    };
    this.register(() => { window.open = open; });
  }

  // 接管 Obsidian 自带的命令"插入代码块"（editor:insert-codeblock）：插进去的代码块第一行是 ```python
  //   设置 → 快捷键里给"插入代码块"设的快捷键照样用，按下去插的就是 python 代码块
  //   插件停用时，把 Obsidian 原来的做法换回去
  //   怎么插见 insertPythonCodeblock
  // 例：光标在空行上按"插入代码块"的快捷键 → 这一行变成 ```python、空行、``` 三行，光标在中间那行
  takeOverCodeblock() {
    const cmd = this.app.commands && this.app.commands.commands['editor:insert-codeblock'];
    if (!cmd) return;
    const old = cmd.editorCheckCallback;
    cmd.editorCheckCallback = (checking, editor) => {
      if (editor.inTableCell) return false; // 光标在表格的格子里 → 这个命令不能用
      if (!checking) insertPythonCodeblock(editor);
      return true;
    };
    this.register(() => { cmd.editorCheckCallback = old; });
  }

  onunload() {
    document.body.removeClass('onl-recite'); // 停用插件时正文不能一直空白
    // 备用的引擎线程都结束掉
    for (const p of this._pdfPool || []) p.then((w) => w && w.terminate());
    this._pdfPool = [];
    this.tylTheme.disable();
    this.tylTheme.sound.close();
    this.skinTheme.disable();
    this.readStyle.disable();
    this.tufteStyle.disable();
    if (this.excerptBtn) this.excerptBtn.remove();
    document.querySelectorAll('.onl-hl-layer').forEach((el) => el.remove());
    for (const o of this.outlines.values()) o.destroy();
    this.outlines.clear();
    document.body.removeClass('onl-bar-hover', 'onl-bar-never', 'onl-bar-peek');
    // 把加到笔记视图里的标签栏和日期都拿掉
    document.querySelectorAll('.onl-tabs, .onl-date, .onl-tools').forEach((el) => el.remove());
    document.body.style.removeProperty('--onl-u');
    document.documentElement.style.removeProperty('--onl-u');
    document.body.style.removeProperty('--onl-d');
    document.documentElement.style.removeProperty('--onl-d');
    (this._unitWatchers || []).forEach((o) => o.disconnect());
    document.querySelectorAll('.onl-page').forEach((el) => el.removeClass('onl-page'));
  }

  // 设置分两个文件存（都在插件目录里，名字都以 data.json 开头，同步软件按"data.json*"一条规则就能都排除）：
  //   data.json.order：最大的四块——每个分区里页的顺序（pageOrder）、文件夹里的顺序（order）、分区的排序方式（sectionSort）、分区颜色（colors）
  //     这四块加起来能有一两 MB，只在它们真的变了的时候才写
  //   data.json：其余所有设置（小，平时改设置只写它）
  //   data.json.backup、data.json.order.backup：上一次读成功的那两份（读不出来时用它们）
  //   data.json.bak-年月日：每天第一次读成功时存一份完整的设置（两部分合在一起），留最近 7 天
  // 例：拖动右栏一页的位置 → data.json.order 和 data.json 都写；改个荧光笔颜色 → 只写几十 KB 的 data.json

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

  // 读设置，读坏了也不让默认设置盖掉原来的设置。返回读出来的设置（两部分合好的对象），或者 null（第一次装，还没有设置）
  // 每个文件（data.json、data.json.order）都这样读：
  //   1. 不存在 → data.json 不存在：看有没有 .tmp（上次换文件前停了）或备份，有就用，没有就是第一次装；data.json.order 不存在：老版本，四块还在 data.json 里，照常
  //   2. 存在 → 读，是完整的 JSON → 用它，并另存为 .backup
  //   3. 读不出来（被同步软件占着、上次没写完、内容坏了）→ 隔 0.3 秒再读，最多读 5 次
  //   4. 还是不行 → 用 .backup，提示"已从备份恢复"
  //   5. 备份也没有或者也坏了 → 这次不存任何设置（saveBlocked），提示你；原文件原样留着，下次启动再试
  // 两部分都读好了 → 合在一起；当天还没有 data.json.bak-年月日 就存一份，并删掉 7 天以前的
  // 例：重启时百度同步正在写 data.json → 第一次读到半个文件 → 0.3 秒后再读就是完整的 → 你的设置都在
  async loadSettingsSafe() {
    const fs = this.nodeFs();
    const file = this.dataPath();
    if (!fs || !file) return this.loadData();
    const parse = (t) => { try { const v = JSON.parse(t); return v && typeof v === 'object' ? v : null; } catch (e) { return null; } };
    const readJsonFile = (path) => { try { return fs.existsSync(path) ? parse(fs.readFileSync(path, 'utf8')) : null; } catch (e) { return null; } };
    const dir = file.replace(/[\\/]data\.json$/, '');
    // 读一个文件：返回 { v: 内容 }、{ missing: true }（文件不存在）或 { bad: true }（读不出来，备份也没有）
    const readOne = async (path, olds) => {
      if (!fs.existsSync(path)) {
        for (const alt of [`${path}.tmp`, `${path}.backup`, ...olds]) {
          const v = readJsonFile(alt);
          if (v) { new Notice('OneNote 布局：设置文件不见了，已从备份恢复', 8000); return { v, fromBackup: true }; }
        }
        return { missing: true };
      }
      for (let i = 0; i < 5; i++) {
        let v = null;
        try { v = parse(await fs.promises.readFile(path, 'utf8')); } catch (e) { /* 被占着：等一下再读 */ }
        if (v) {
          try { await fs.promises.writeFile(`${path}.backup`, JSON.stringify(v), 'utf8'); } catch (e) { /* 备份写不了不要紧 */ }
          return { v };
        }
        await new Promise((r) => setTimeout(r, 300));
      }
      for (const alt of [`${path}.backup`, ...olds]) {
        const v = readJsonFile(alt);
        if (v) { new Notice('OneNote 布局：设置文件读不出来，已从备份恢复', 8000); return { v, fromBackup: true }; }
      }
      return { bad: true };
    };
    const main = await readOne(file, [`${dir}/data.backup.json`]);
    const order = await readOne(`${file}.order`, []);
    if (main.bad || order.bad) {
      this.saveBlocked = true;
      new Notice('OneNote 布局：设置文件读不出来，这次先用默认设置、不保存，免得盖掉原来的设置。重启 Obsidian 再试一次。', 15000);
      return main.v ? Object.assign({}, main.v) : null;
    }
    if (main.missing && order.missing) return null;
    const v = Object.assign({}, main.v || {});
    if (order.v) { for (const k of BIG_SETTING_KEYS) if (order.v[k] !== undefined) v[k] = order.v[k]; }
    // 记下 data.json.order 现在的内容，save 时一样就不写；是从备份恢复的 → 不记，启动后马上重写一份好的 data.json.order
    if (order.v && !order.fromBackup) { const big = {}; for (const k of BIG_SETTING_KEYS) big[k] = v[k]; this._bigText = JSON.stringify(big); }
    // 每天一份完整备份，留最近 7 天
    try {
      const today = moment().format('YYYYMMDD');
      const daily = `${file}.bak-${today}`;
      if (!fs.existsSync(daily)) {
        await fs.promises.writeFile(daily, JSON.stringify(v), 'utf8');
        const olds = fs.readdirSync(dir).filter((n) => /^data\.json\.bak-\d{8}$/.test(n)).sort();
        for (const n of olds.slice(0, Math.max(0, olds.length - 7))) fs.unlinkSync(`${dir}/${n}`);
      }
    } catch (e) { /* 备份失败不影响使用 */ }
    return v;
  }

  // 存设置，但等 0.4 秒：这 0.4 秒里又要存 → 只存一次
  // 记住每篇笔记、每份 PDF 看到哪里：settings.readPos 里 文件路径 → 位置
  //   笔记（.md）：{ scroll: 屏幕最上面是第几行（可以带小数）, t: 记下的时间 }
  //   PDF：{ p: 第几页（从 0 数）, f: 这一页的几分之几处, k: 缩放, t }
  //   最多记 500 个文件：多了把最久没看的删掉
  rememberPos(path, rec) {
    const all = this.settings.readPos = this.settings.readPos || {};
    const old = all[path];
    if (old && JSON.stringify({ ...old, t: 0 }) === JSON.stringify({ ...rec, t: 0 })) return;
    all[path] = { ...rec, t: Date.now() };
    const keys = Object.keys(all);
    if (keys.length > 500) keys.sort((a, b) => (all[a].t || 0) - (all[b].t || 0)).slice(0, keys.length - 500).forEach((k) => delete all[k]);
    this.saveSoon();
  }

  // 笔记（.md）看到哪里：每 2 秒看一遍所有开着的笔记（主窗口、便笺都算），屏幕最上面那一行变了就记下来（rememberPos）
  // 打开一篇笔记（file-open）→ 0.15 秒后看它：
  //   已经不在最上面了（点的是 [[笔记#标题]] 这种带位置的链接、插件自己跳到了某一行、Obsidian 自己恢复了位置）→ 不动
  //   还在最上面、记过位置 → 滚到上次那一行（编辑模式里光标也放到那一行行首）
  // 例：看"梯度策略定理_总结"看到第 80 行，关掉；明天再从笔记本点开它 → 停在第 80 行
  watchMdPos() {
    // 有人让笔记跳到某一行、某个标题（点 [[笔记#标题]]、搜索结果、插件自己翻到某一行，都走 setEphemeralState 带 line / subpath / match）
    //   → 给这个笔记窗口记下时间（_onlJumpAt）：刚跳过的，下面就不翻回上次的位置
    const proto = MarkdownView.prototype, origSet = proto.setEphemeralState;
    proto.setEphemeralState = function (st) {
      if (st && !this._onlRestoring && (st.line != null || st.subpath || st.match)) this._onlJumpAt = Date.now();
      return origSet.call(this, st);
    };
    this.register(() => { proto.setEphemeralState = origSet; });
    this.registerInterval(window.setInterval(() => {
      this.app.workspace.iterateAllLeaves((leaf) => {
        const v = leaf.view;
        if (!(v instanceof MarkdownView) || !v.file || v._onlRestoring) return;
        if (v._onlOpenedPath !== v.file.path || Date.now() - (v._onlOpenedAt || 0) < 1500) return;   // 刚换了笔记、还没翻回去 → 先不记（这时的位置是新笔记的最上面）
        const st = v.getEphemeralState ? v.getEphemeralState() : null;
        if (!st || typeof st.scroll !== 'number') return;
        const old = (this.settings.readPos || {})[v.file.path];
        if (old && Math.abs((old.scroll || 0) - st.scroll) < 0.5) return;
        if (!old && st.scroll < 0.5) return;
        this.rememberPos(v.file.path, { scroll: Math.round(st.scroll * 10) / 10 });
      });
    }, 2000));
    // 你在一个笔记窗口里按了鼠标、按了键、滚了滚轮 → 给这个窗口记下时间（_onlTouchedAt）：打开以后你动过它，下面就不再翻它
    // 例：打开很长的 QA-RSI，还没翻过去你已经点了正文 → 不再翻，不会把你拽到中间，也不会因为鼠标还按着拉出一大片选区
    const touch = (e) => {
      const el = e.target;
      if (!(el instanceof Node)) return;
      this.app.workspace.iterateAllLeaves((leaf) => { if (leaf.view instanceof MarkdownView && leaf.view.containerEl.contains(el)) leaf.view._onlTouchedAt = Date.now(); });
    };
    for (const type of ['mousedown', 'keydown', 'wheel', 'touchstart']) this.registerDomEvent(document, type, touch, true);
    // 你在正文里按下鼠标 → 接下来 1.5 秒盯住你点的那一行：不管什么原因（图片加载完撑开、编辑器把旧光标滚回屏幕……）
    //   它在屏幕上的位置被挪开 30 像素以上 → 马上滚回去，让这一行停在你点的地方
    //   你滚滚轮、按键、点了跳到别处的链接（_onlJumpAt）、又按了一次鼠标 → 不再盯
    // 例：打开很长的 QA-RSI，点第 8 行"答1-2"→ 页面突然想跳到中间 → 同一帧滚回来，"答1-2"还在你点的位置，光标在这一行
    let pin = null;
    this.registerDomEvent(document, 'mousedown', (e) => {
      pin = null;
      if (e.button !== 0 || !(e.target instanceof Element) || !e.target.closest('.cm-content')) return;
      let view = null;
      this.app.workspace.iterateAllLeaves((leaf) => { if (leaf.view instanceof MarkdownView && leaf.view.containerEl.contains(e.target)) view = leaf.view; });
      const cm = view && view.editor && view.editor.cm;
      if (!cm || typeof cm.posAtCoords !== 'function') return;
      let pos = cm.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos == null) return;
      // 点的是藏着字的地方（"···"、小箭头、Obsidian 自己的折叠）→ 盯这一行的行首
      //   为什么：点在"···"的右半边，posAtCoords 给的是藏着的那段字的结尾；盯着结尾，一展开页面就跟着跑到答案的最下面
      const block = cm.lineBlockAt(pos);
      if (e.target.closest('.onl-fold, .cm-foldPlaceholder, .cm-fold-indicator, .collapse-indicator') || cm.state.doc.lineAt(block.from).to < pos) pos = block.from;
      const y0 = e.clientY, t0 = Date.now(), me = { cm, view, pos, y0, t0 };
      const file0 = view.file, doc0 = cm.state.doc;
      pin = me;
      const lineTop = () => {
        const p2 = Math.min(me.pos, cm.state.doc.length);
        const c = cm.coordsAtPos(p2);
        if (c) return (c.top + c.bottom) / 2;
        const b = cm.lineBlockAt(p2);
        return cm.documentTop + b.top + b.height / 2;
      };
      // 按下那一刻被点的字在屏幕上的高度（用字本身的位置，不用鼠标的位置：鼠标可能点在行间空白上）
      try { me.y0 = lineTop(); } catch (err) { return; }
      const tick = () => {
        if (pin !== me || Date.now() - t0 > 1500 || view.editor.cm !== cm) return;
        if ((view._onlJumpAt || 0) > t0 || (cm._onlMovedAt || 0) > t0 || (me.stopAt || 0)) return;
        // 点的是链接，这个窗口已经换成别的笔记（或者正文内容变了）→ 刚才那个位置对新内容没有意义，不再盯
        // 例：在长笔记末尾点 [[长乙]] → 长乙停在开头；以前会被拽到长乙的中间
        if (view.file !== file0 || cm.state.doc !== doc0) return;
        try {
          const y = lineTop();
          if (Math.abs(y - me.y0) > 30) cm.scrollDOM.scrollTop += y - me.y0;
        } catch (err) { /* 量不到就算了 */ }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, true);
    // 你自己滚、按键 → 不再盯（打字时跟着光标走是编辑器自己的事）
    const unpin = () => { if (pin) pin.stopAt = Date.now(); };
    this.registerDomEvent(document, 'wheel', unpin, true);
    this.registerDomEvent(document, 'keydown', unpin, true);
    // 光标被拖着选字、跑到了别的行（按住鼠标往下拖选） → 跟着选区走，不盯了
    this.registerDomEvent(document, 'mousemove', (e) => { if (pin && e.buttons && Math.abs(e.clientY - pin.y0) > 20) pin.stopAt = Date.now(); }, true);
    // 一个笔记窗口装进一篇笔记（MarkdownView 的 onLoadFile 做完：这时正文已经是这篇的内容）→ 翻到上次看到的地方
    //   为什么不用 Obsidian 的 file-open：它在内容装进来之前就报，而且窗口只是变成当前窗口时也会再报一次
    //     （你从右栏点开笔记，焦点还在右栏；一点正文，Obsidian 再报一次"打开了这篇"→ 以前插件又翻一次，把你拽到中间）
    //   翻的时候：当场一次，接下来 3 帧再各对一次（长笔记排版还在变）
    //   每次翻之前：有人让它跳过（_onlJumpAt）、你在这个窗口里动过（_onlTouchedAt）、搜索结果正在跳到这篇（_jumpTo）→ 不再翻
    // 例：打开很长的 QA-RSI（上次看到第 300 行）→ 内容一出来就停在第 300 行，光标在这一行行首；你点正文以后，插件不再动它
    const plugin = this, origLoad = proto.onLoadFile;
    proto.onLoadFile = async function (file) {
      const r = await origLoad.call(this, file);
      try { plugin.restoreMdPos(this, file); } catch (e) { /* 翻不过去不影响打开 */ }
      return r;
    };
    this.register(() => { proto.onLoadFile = origLoad; });
    // 改名、移动 → 记的位置跟着换路径；删掉 → 不再记
    this.registerEvent(this.app.vault.on('rename', (f, oldPath) => {
      const all = this.settings.readPos;
      if (all && all[oldPath]) { all[f.path] = all[oldPath]; delete all[oldPath]; this.saveSoon(); }
    }));
    this.registerEvent(this.app.vault.on('delete', (f) => {
      const all = this.settings.readPos;
      if (all && all[f.path]) { delete all[f.path]; this.saveSoon(); }
      if (this.settings.outlineFold[f.path]) { delete this.settings.outlineFold[f.path]; this.saveSoon(); } // 这篇目录的收起状态也不再记
      if (this.settings.outlineFlags[f.path]) { delete this.settings.outlineFlags[f.path]; this.saveSoon(); } // 这篇目录里的红旗也不再记
    }));
  }

  // 笔记窗口 v 刚装进笔记 file：记下开着的是哪篇（上面每 2 秒一次的记录要等 1.5 秒后才记），记过位置就翻过去（见 watchMdPos）
  restoreMdPos(v, file) {
    if (!(file instanceof TFile) || file.extension !== 'md') return;
    const t0 = Date.now();
    v._onlOpenedPath = file.path; v._onlOpenedAt = t0;
    const rec = (this.settings.readPos || {})[file.path];
    if (!rec || !(rec.scroll > 0)) return;
    let n = 0;
    const go = () => {
      if (v.file !== file || !v.getEphemeralState) return;
      if ((v._onlJumpAt || 0) >= t0 - 300 || (v._onlTouchedAt || 0) >= t0) return;
      const j = this._jumpTo;
      if (j && j.path === file.path && Date.now() - j.at < 5000) return;
      const st = v.getEphemeralState();
      if (!(st && Math.abs((st.scroll || 0) - rec.scroll) < 1)) {
        v._onlRestoring = true;
        // 编辑模式：光标放到那一行行首，这一行滚到屏幕最上面；阅读模式没有光标，用 setEphemeralState
        const cm = v.getMode() === 'source' && v.editor && v.editor.cm;
        if (cm && cm.constructor.scrollIntoView) {
          const line = Math.min(Math.floor(rec.scroll), v.editor.lastLine());
          const pos = v.editor.posToOffset({ line, ch: 0 });
          cm.dispatch({ selection: { anchor: pos }, effects: cm.constructor.scrollIntoView(pos, { y: 'start' }) });
        } else v.setEphemeralState({ scroll: rec.scroll });
        window.setTimeout(() => { v._onlRestoring = false; }, 300);
      }
      if (++n < 4) window.requestAnimationFrame(go);
    };
    go();
  }

  saveSoon() { if (this._saveSoonT) return; this._saveSoonT = window.setTimeout(() => { this._saveSoonT = 0; this.save(); }, 400); }

  // 听雨来信主题：左边图标栏一个雨云图标、两条命令；上次开着 → 启动后自动开
  // 写笔记时：每改一个字 → 打字头顿一下、"嗒"一声；光标动了、换了笔记 → 打字头挪到光标那里
  setupTyl() {
    const t = this.tylTheme;
    this.addRibbonIcon('cloud-rain', '听雨来信主题：开 / 关', () => this.toggleTyl());
    this.addCommand({ id: 'tyl-toggle', name: '听雨来信主题：开 / 关', callback: () => this.toggleTyl() });
    this.app.workspace.onLayoutReady(() => { if (this.settings.tyl.on) t.enable(); });
    this.registerEvent(this.app.workspace.on('editor-change', () => t.strike()));
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => t.updateHead()));
    this.registerEvent(this.app.workspace.on('layout-change', () => t.updateHead()));
    this.registerDomEvent(document, 'selectionchange', () => { if (t.ready) { cancelAnimationFrame(this._tylSel); this._tylSel = requestAnimationFrame(() => t.updateHead()); } });
  }

  // 阅读样式：左边图标栏一个书本图标、一条命令；上次开着 → 启动后自动开
  // 一篇笔记的属性变了（比如刚写进 cover）→ 开着这篇的窗口重新加头图
  setupRead() {
    this.addRibbonIcon('book-open', '阅读样式：开 / 关', () => this.toggleRead());
    this.addCommand({ id: 'read-toggle', name: '阅读样式：开 / 关', callback: () => this.toggleRead() });
    this.app.workspace.onLayoutReady(() => { const s = this.settings; if (s.read.on && !s.tyl.on && !s.skin.on && !s.tufte.on) this.readStyle.enable(); });
    this.registerEvent(this.app.metadataCache.on('changed', (file) => {
      if (!this.readStyle.ready) return;
      this.app.workspace.getLeavesOfType('markdown').forEach((l) => { if (l.view.file === file) this.decorateMarkdownView(l.view); });
    }));
  }

  // 阅读样式开着 → 关；关着 → 开（听雨来信、头图主题或 Tufte 样式开着的话先关掉）；记下来
  toggleRead() {
    const s = this.settings;
    s.read.on = !s.read.on;
    if (s.read.on) {
      if (s.tyl.on) this.toggleTyl();
      if (s.skin.on) this.toggleSkin();
      if (s.tufte.on) this.toggleTufte();
      this.readStyle.enable();
    } else this.readStyle.disable();
    this.save();
  }

  // Tufte 样式：左边图标栏一个羽毛图标、一条命令；上次开着 → 启动后自动开（另外三个样式都没开时）
  // 弹出新的小窗口 → 小窗口里也加上 Tufte 的样式
  setupTufte() {
    this.addRibbonIcon('feather', 'Tufte 样式：开 / 关', () => this.toggleTufte());
    this.addCommand({ id: 'tufte-toggle', name: 'Tufte 样式：开 / 关', callback: () => this.toggleTufte() });
    this.app.workspace.onLayoutReady(async () => {
      const s = this.settings;
      if (s.tufte.on && !s.tyl.on && !s.skin.on && !s.read.on && !(await this.tufteStyle.enable())) { s.tufte.on = false; this.save(); }
    });
    this.registerEvent(this.app.workspace.on('window-open', (_, win) => this.tufteStyle.addCss(win.doc)));
    this.registerEvent(this.app.workspace.on('layout-change', () => this.tufteStyle.watchPreviews()));
    // 编辑模式里旁注、边注放到右边页边（tufteMarginExtension，在 TufteStyle 下面）；Tufte 样式关着时它什么也不改
    this.registerEditorExtension(tufteMarginExtension());
    // 彩色标记 =={浅红}字==：编辑模式里上颜色、藏起 {浅红}（markColorExtension）；阅读模式里同样（markColorPost）
    this.registerEditorExtension(markColorExtension());
    this.registerMarkdownPostProcessor(markColorPost);
  }

  // Tufte 样式开着 → 关；关着 → 开（阅读样式、听雨来信、头图主题开着的话先关掉）；记下来
  // 打不开（另外装的 Tufte Suite 还开着、缺文件）→ 还是关着，另外三个样式也不动
  async toggleTufte() {
    const s = this.settings;
    if (s.tufte.on) {
      s.tufte.on = false;
      this.tufteStyle.disable();
    } else {
      const others = TUFTE_OTHER_PLUGINS.filter((id) => this.app.plugins.plugins[id] || this.app.plugins.enabledPlugins.has(id));
      if (!others.length) {
        if (s.read.on) this.toggleRead();
        if (s.tyl.on) this.toggleTyl();
        if (s.skin.on) this.toggleSkin();
      }
      s.tufte.on = await this.tufteStyle.enable();
    }
    await this.save();
  }

  // 改 file 的属性（edit 收到属性对象，直接改它），但这次修改不算进热力图的编辑次数
  // 例：阅读样式给一篇笔记写进 cover → 这篇的"最后修改时间"会变，但那天的编辑次数不加 1
  async writeFrontmatterQuietly(file, edit) {
    this._quiet = this._quiet || new Set();
    this._quiet.add(file.path);
    try { await this.app.fileManager.processFrontMatter(file, edit); }
    finally { window.setTimeout(() => this._quiet.delete(file.path), 3000); }
  }

  // 头图主题：左边图标栏一个图片图标、两条命令（开 / 关，调颜色）；上次开着 → 启动后自动开
  setupSkin() {
    this.addRibbonIcon('image', '头图主题：开 / 关', () => this.toggleSkin());
    this.addCommand({ id: 'skin-toggle', name: '头图主题：开 / 关', callback: () => this.toggleSkin() });
    this.addCommand({ id: 'skin-settings', name: '头图主题：调颜色', callback: () => this.openSkinSettings() });
    this.app.workspace.onLayoutReady(() => { if (this.settings.skin.on && !this.settings.tyl.on && !this.settings.tufte.on) this.skinTheme.enable(); });
  }

  // 头图主题开着 → 关；关着 → 开（听雨来信开着的话先关掉它）；记下来
  toggleSkin() {
    const s = this.settings.skin;
    s.on = !s.on;
    if (s.on) {
      if (this.settings.tyl.on) this.toggleTyl();
      if (this.settings.read.on) this.toggleRead();
      if (this.settings.tufte.on) this.toggleTufte();
      this.skinTheme.enable();
    } else this.skinTheme.disable();
    this.save();
  }

  // 头图主题的调颜色窗；主题没开 → 先开
  async openSkinSettings() {
    if (!this.settings.skin.on) { this.toggleSkin(); await this.skinTheme.refresh(); }
    new SkinModal(this.skinTheme).open();
  }

  // 开着 → 关；关着 → 开（头图主题开着的话先关掉它）；记下来
  toggleTyl() {
    const s = this.settings.tyl;
    s.on = !s.on;
    if (s.on && this.settings.skin.on) this.toggleSkin();
    if (s.on && this.settings.read.on) this.toggleRead();
    if (s.on && this.settings.tufte.on) this.toggleTufte();
    if (s.on) this.tylTheme.enable(); else this.tylTheme.disable();
    this.save();
    this.app.workspace.getLeavesOfType(PAGES_VIEW).forEach((l) => l.view.render && l.view.render(true));
  }

  // ---------- 文件夹 ↔ 笔记本 / 分区 / 页 ----------

  root() {
    const p = (this.settings.rootPath || '').trim();
    if (!p) return this.app.vault.getRoot();
    const f = this.app.vault.getAbstractFileByPath(normalizePath(p));
    return f instanceof TFolder ? f : null;
  }

  async ensureRoot() {
    const p = (this.settings.rootPath || '').trim();
    if (p && !this.root()) await this.app.vault.createFolder(normalizePath(p));
  }

  notebooks() {
    const r = this.root();
    return r ? this.ordered(r) : [];
  }

  // 一个笔记本里的分区，按显示顺序返回
  // 笔记本文件夹里有没有直接放着的笔记（不在任何子文件夹里的 .md 文件）？
  //   有 → 第一个分区就是笔记本文件夹自己（名字也就是笔记本的名字），后面接着各个子文件夹
  //   没有 → 只有各个子文件夹
  // 例：笔记本/输入-base/ 里有 a.md，还有子文件夹 大模型/、新分区 1/
  //   → 返回 [输入-base, 大模型, 新分区 1]，点"输入-base"这个分区时右栏列出 a
  sections(notebook) {
    const folders = this.ordered(notebook);
    return this.pages(notebook).length ? [notebook].concat(folders) : folders;
  }

  // 这个分区是不是笔记本文件夹自己（就是上面说的"直接放着的笔记"那个分区）？
  isNotebookItself(section) {
    return section.parent === this.root();
  }

  // 分区属于哪个笔记本：笔记本文件夹自己那个分区 → 就是它自己；子文件夹分区 → 它的上一级文件夹
  notebookOf(section) {
    return this.isNotebookItself(section) ? section : section.parent;
  }

  // parent 下面的子文件夹，按 settings.order[parent.path] 里记的顺序排
  // 记过的按记的顺序在前；没记过的（比如你在文件列表里自己建的）按名称排在后面，并补记进去
  // 例：order 里记了 ["…/新分区 1", "…/新分区 2", "…/d"] → 显示顺序就是 新分区 1、新分区 2、d
  // 单页模式的笔记本（有 onl-outline.json）里不按记的顺序：章节、小节按它在 PDF 里的起始页排，和 PDF 的书签顺序一样
  //   例：sections 里 "引言" 第 1 页、"方法" 第 6 页、"实验" 第 19 页 → 显示 引言、方法、实验（按名称排会是 方法、实验、引言）
  //   起始页一样的 → 按 onl-outline.json 里写的先后
  //   onl-outline.json 里没写的文件夹排在最后，按名称
  ordered(parent) {
    const folders = parent.children.filter((c) => c instanceof TFolder);
    const known = (this.settings.order[parent.path] || []);
    let all;
    const nb = this.isSection(parent) || this.isSub(parent) ? this.notebookOf(parent) : null;
    const ol = nb && this.outlineOf(nb);
    if (ol && ol.sections) {
      // 起始页一样（例如"引言"和"技术细节"都记成第 1 页起）→ 按它们在 onl-outline.json 里写的先后排（就是 PDF 目录的先后），不按名称
      //   例：sections 先写"引言"、后写"技术细节"，都从第 1 页起 → 显示 引言、技术细节（按名称会是 技术细节、引言）
      const keys = Object.keys(ol.sections);
      const relOf = (f) => f.path.slice(nb.path.length + 1);
      const startOf = (f) => { const e = ol.sections[relOf(f)]; return e ? Number(e.start) || 1 : Infinity; };
      const posOf = (f) => { const i = keys.indexOf(relOf(f)); return i < 0 ? Infinity : i; };
      all = folders.slice().sort((a, b) => startOf(a) - startOf(b) || posOf(a) - posOf(b) || byName(a, b));
    } else {
      const inOrder = known.map((p) => folders.find((f) => f.path === p)).filter(Boolean);
      const rest = folders.filter((f) => !inOrder.includes(f)).sort(byName);
      all = inOrder.concat(rest);
    }
    const paths = all.map((f) => f.path);
    if (paths.join('\n') !== known.join('\n')) {
      this.settings.order[parent.path] = paths;
      this.saveSoon();
    }
    return all;
  }

  // 一个分区里的页，按 settings.sort 排
  //   'created' → 按文件的创建时间，先建的在上
  //   'name'    → 按名称
  //   'manual'  → 按 settings.pageOrder[分区路径] 里记的顺序（你在右栏拖动排出来的）；没记过的页按创建时间接在后面
  pages(section) {
    // 页 = 分区文件夹里直接放着的笔记（.md）和 PDF（.pdf）
    let files = section.children.filter((c) => c instanceof TFile && PAGE_EXTS.includes(c.extension));
    // 一本笔记本里除了（双语·中左）还有（译文）和（双语）：它们只是换着看的同一本书，不该在左栏各算一页
    const nbOwn = files.length ? this.notebookOf(section) : null;
    const olOwn = nbOwn ? this.outlineOf(nbOwn) : null;
    if (olOwn && olOwn.dualPdf) {
      const zh = olOwn.dualPdf.replace(/（双语·中左）\.pdf$/, '（译文）.pdf');
      files = files.filter((f) => f.extension !== 'pdf' || f.name === olOwn.dualPdf || f.name === zh);
    }
    // 单页模式的章节 / 小节里没有页：用这本的书页代替（右栏固定显示它，点它只让 PDF 跳页）
    if (!files.length) { const bp = this.outlineBookPage(section); if (bp) return [bp]; }
    const byCtime = (a, b) => a.stat.ctime - b.stat.ctime || byName(a, b);
    const mode = this.sortOf(section);
    if (mode === 'name') return files.sort(byName);
    if (mode === 'manual') {
      const known = this.settings.pageOrder[section.path] || [];
      const inOrder = known.map((p) => files.find((f) => f.path === p)).filter(Boolean);
      return inOrder.concat(files.filter((f) => !inOrder.includes(f)).sort(byCtime));
    }
    return files.sort(byCtime);
  }

  // 一个分区的页按什么排：这个分区自己设过（右栏排序按钮、拖动排序、从 PDF 工作台导入书时都会设）就用它，没设过用全局的 settings.sort
  sortOf(section) { return this.settings.sectionSort[section.path] || this.settings.sort; }

  // 这一页是不是导入的书里的小节笔记：是 → 返回 { pdf: PDF 文件, start: 起始页, end: 结束页 }；不是 → null
  // 依据是笔记开头的"原书"和"页码"两个属性
  bookInfo(file) {
    if (!(file instanceof TFile) || file.extension !== 'md') return null;
    const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter;
    if (!fm || !fm['原书']) return null;
    const link = String(fm['原书']).replace(/^\[\[|\]\]$/g, '').split('|')[0].split('#')[0];
    const pdf = this.app.metadataCache.getFirstLinkpathDest(link, file.path);
    if (!(pdf instanceof TFile) || pdf.extension !== 'pdf') return null;
    // 论文库的 PDF 默认看纯中文：（译文）那份存在就优先用它，"原书"里写的（双语·中左）留作 dualPdf
    const chosen = this.settings.pdfLang === 'dual' ? pdf : (this.zhSiblingOf(pdf) || pdf);
    const m = String(fm['页码'] || '').match(/(\d+)\s*[-–~]\s*(\d+)/) || String(fm['页码'] || '').match(/(\d+)/);
    const start = m ? Number(m[1]) : 1;
    const end = m && m[2] ? Number(m[2]) : start;
    return { pdf: chosen, dualPdf: pdf, start, end };
  }

  // 同一本笔记本的另一份 PDF：（双语·中左）.pdf ↔ （译文）.pdf；没有就返回 null
  zhSiblingOf(pdf) {
    if (!(pdf instanceof TFile)) return null;
    const want = pdf.path.replace(/（双语·中左）\.pdf$/, '（译文）.pdf');
    const f = this.app.vault.getAbstractFileByPath(want);
    return f instanceof TFile ? f : null;
  }

  // 这本笔记本现在已经开着 PDF 窗口吗（（译文）/（双语）都算）
  pdfLeafOfNotebook(nb) {
    if (!(nb instanceof TFolder)) return null;
    return this.pdfLeaves().find((l) => {
      const f = l.view && l.view.file;
      return f && f.extension === 'pdf' && this.notebookOf(f.parent) === nb;
    }) || null;
  }

  // 这本笔记本默认该打开哪份 PDF：按 pdfLang（默认（译文））
  preferredPdfOf(nb) {
    const ol = this.outlineOf(nb);
    const bp = ol && this.bookPageOf(nb);
    if (bp) { const bi = this.bookInfo(bp); if (bi) return bi.pdf; }
    if (ol && ol.dualPdf) {
      const dir = nb.path === '/' ? '' : nb.path + '/';
      const d = this.app.vault.getAbstractFileByPath(dir + ol.dualPdf);
      if (d instanceof TFile) return this.settings.pdfLang === 'dual' ? d : (this.zhSiblingOf(d) || d);
    }
    return null;
  }

  // 快速阅览：只在主区域打开这本论文的 PDF（默认（译文）），不打开右边的笔记
  //   pageNo 给了 → 再跳到那一页；没给 → 回到这本书上次看到的那一页和比例
  async openNotebookPdf(nb, pageNo) {
    const pdf = this.preferredPdfOf(nb);
    if (!pdf) return false;
    // 用哪个窗口：已经开着这本书的 PDF 的主窗口窗口 → 它；没有 → 主窗口里最近用的窗口（mainLeaf）
    //   不用"最近用过的窗口"：正在编辑桌面便笺时，最近用过的是便笺，PDF 会开进便笺小窗里
    let leaf = this.pdfLeafOfNotebook(nb);
    if (!leaf || leaf.getRoot() !== this.app.workspace.rootSplit) leaf = this.mainLeaf();
    this.syncing = true;
    try { await leaf.openFile(pdf, { active: true }); } finally { this.syncing = false; }
    this.watchPdfPages(leaf);
    if (pageNo != null) this.jumpPdfLeafTo(leaf, pageNo);
    else { const place = this.settings.pdfPlace[nb.path]; if (place) this.restorePdfPlace(leaf, 400); else this.applyGlobalPdfZoom(leaf); }
    this.refresh();
    return true;
  }

  // 让一个 PDF 窗口直接滚到第 n 页（等阅读器加载好，最多试 5 秒）
  jumpPdfLeafTo(leaf, n) {
    let tries = 0;
    const tick = () => {
      const pv = this.pdfViewerOf(leaf);
      if (!pv || !pv.pdfDocument) { if (++tries < 20) { setTimeout(tick, 250); } return; }
      try { pv.scrollPageIntoView({ pageNumber: n }); pv.currentPageNumber = n; } catch (e) {}
      this.watchPdfPages(leaf);
    };
    setTimeout(tick, 200);
  }

  // ---------- 单页模式（一本书 = 一个书页） ----------
  // 笔记本里有 onl-outline.json → 这本是单页模式：章节、小节只记着起始页，点它们只让 PDF 跳页，
  // 不再有小节页。文件内容：{ book: "书页.md", sections: { "章节/小节": { start, end } } }
  outlineOf(nb) {
    if (!(nb instanceof TFolder) || !nb.children) return null;
    const f = nb.children.find((c) => c.name === 'onl-outline.json');
    if (!(f instanceof TFile)) return null;
    const key = f.path + '|' + f.stat.mtime + '|' + f.stat.size;
    if (this._outlineCache && this._outlineCache[key]) return this._outlineCache[key];
    let data = null;
    try {
      const fs = require('fs');
      data = JSON.parse(fs.readFileSync(this.app.vault.adapter.getBasePath() + '/' + f.path, 'utf8'));
    } catch (e) { data = null; }
    this._outlineCache = this._outlineCache || {};
    this._outlineCache[key] = data;
    return data;
  }

  // folder 所在的笔记本（folder 自己也可以是笔记本）
  notebookOf(folder) {
    const r = this.root();
    let nb = folder;
    while (nb && nb.parent && nb.parent !== r) nb = nb.parent;
    return nb || null;
  }

  // folder 是单页模式的章节 / 小节 → { nb: 笔记本文件夹, start, end }；别的 → null
  outlineEntry(folder) {
    if (!(folder instanceof TFolder)) return null;
    const nb = this.notebookOf(folder);
    const ol = nb && this.outlineOf(nb);
    if (!ol || !ol.sections) return null;
    const rel = folder.path === nb.path ? '' : folder.path.slice(nb.path.length + 1);
    const e = rel && ol.sections[rel];
    return e ? { nb, start: Number(e.start) || 1, end: Number(e.end) || Number(e.start) || 1 } : null;
  }

  // 单页模式笔记本里的那一个书页；别的 → null
  bookPageOf(nb) {
    const ol = this.outlineOf(nb);
    if (!ol || !ol.book) return null;
    const f = this.app.vault.getAbstractFileByPath(normalizePath(nb.path + '/' + ol.book));
    return f instanceof TFile ? f : null;
  }

  // 这页是不是单页模式的书页
  isBookPage(file) {
    const nb = file && file.parent;
    const ol = nb && this.outlineOf(nb);
    return !!(ol && file instanceof TFile && ol.book === file.name);
  }

  // 单页模式的章节 / 小节没有自己的页 → 用书页代替；别的 → null
  outlineBookPage(section) {
    const e = this.outlineEntry(section);
    return e ? this.bookPageOf(e.nb) : null;
  }

  // 这个分区是不是同一个单页笔记本里的（书页要用当前选中的章节来画标签栏）
  sameNotebook(a, b) {
    return !!(a && b && (a === b || a.parent === b || b.parent === a));
  }

  // 打开 / 画标签栏时，这个文件算在哪个分区：单页模式的书页算当前选中的章节
  sectionForView(file) {
    const sec = this.sectionOf(file);
    if (this.isBookPage(file)) {
      const nb = file.parent, cur = this.currentSection();
      if (cur && this.sameNotebook(cur, nb)) return cur;
    }
    return sec;
  }

  // 这个文件夹能不能当分区？
  //   它的上一级是根文件夹（也就是它是笔记本文件夹自己）→ 能
  //   它的上上级是根文件夹（也就是它是笔记本里的子文件夹）→ 能
  //   别的情况 → 不能
  isSection(folder) {
    const r = this.root();
    return !!(r && folder instanceof TFolder && folder.parent &&
      (folder.parent === r || folder.parent.parent === r));
  }

  // 这个文件夹是不是分区里的子文件夹（以前叫小节）？
  //   它的上一级是分区、上上级是笔记本、再上一级是根文件夹（也就是 根文件夹/笔记本/分区/它）→ 是
  //   别的情况 → 不是（笔记本文件夹自己那个分区下面的文件夹不算：它们本来就是分区）
  // 例：笔记本/概率论/2 基本概率/2.1 样本空间 → 是子文件夹；笔记本/概率论/2 基本概率 → 不是（是分区）
  isSub(folder) {
    const r = this.root();
    return !!(r && folder instanceof TFolder && folder.parent && folder.parent.parent &&
      folder.parent.parent.parent === r);
  }

  // 一个分区里的子文件夹，按显示顺序；笔记本文件夹自己那个分区没有子文件夹
  subs(section) { return this.isNotebookItself(section) ? [] : this.ordered(section); }
  shownSubs(section) { return this.subs(section).filter((s) => !this.isHidden('section', s)); }

  // 这个文件在不在某个分区里？在就返回分区文件夹（左栏的那一行），不在返回 null
  // 例：笔记本/我的笔记本/新分区 2/大萨.md → 返回 "笔记本/我的笔记本/新分区 2" 这个文件夹
  // 例：笔记本/待总结/待总结-护栏.md → 返回 "笔记本/待总结" 这个文件夹（笔记本文件夹自己那个分区）
  // 例：笔记本/概率论/2 基本概率/2.1 样本空间/2.1 样本空间.md → 返回 "笔记本/概率论/2 基本概率"（子文件夹所在的分区）
  sectionOf(file) {
    const p = file && file.parent;
    if (this.isSection(p)) return p;
    return this.isSub(p) ? p.parent : null;
  }

  // 这一页直接放在哪个文件夹里：分区文件夹，或者子文件夹；都不是返回 null
  // 例：…/2 基本概率/2.1 样本空间/2.1 样本空间.md → "…/2 基本概率/2.1 样本空间"；…/新分区 2/大萨.md → "…/新分区 2"
  holderOf(file) {
    const p = file && file.parent;
    if (this.isSection(p) || this.isSub(p)) {
      // 单页模式的论文（书页、它的 PDF 都直接放在笔记本文件夹里）：算当前选中的那一章、那一节 → 点哪一章，左栏、右栏就停在哪一章
      if (this.isBookPage(file) || this.isBookPdf(file)) {
        const cur = this.currentSection();
        if (cur && cur !== p && this.sameNotebook(cur, p)) return this.holderFor(cur);
      }
      return p;
    }
    return null;
  }

  // 一个分区里所有的页：直接放在分区里的，加上每个子文件夹里的（隐藏了的页和隐藏了的子文件夹里的页不算）
  allShownPages(section) {
    return this.shownPages(section).concat(...this.shownSubs(section).map((sub) => this.shownPages(sub)));
  }

  currentSection() {
    const f = this.app.vault.getAbstractFileByPath(this.settings.currentSection || '');
    return this.isSection(f) ? f : null;
  }

  // 分区 section（不传 → 当前分区）里，现在用的是哪个文件夹：新建页放进它，右栏标着它里面打开过的页
  //   分区文件夹里直接放着页、里面又有子文件夹（以前叫小节）→ 上次看的那个（settings.currentSub）；没记过、已经没了 → 第一个有页的
  //   一页都没有 → 分区自己
  // 例：分区"2026面试准备"里只有子文件夹"项目"，页都在"项目"里 → 返回"项目"，新页也放进"项目"
  holderFor(section) {
    const sec = section || this.currentSection();
    if (!sec) return null;
    const list = this.pageFolders(sec);
    const remembered = this.app.vault.getAbstractFileByPath(this.settings.currentSub[sec.path] || '');
    return list.includes(remembered) ? remembered : list[0] || sec;
  }
  // 分区 sec 里有页的文件夹，按右栏从上到下的顺序：分区文件夹自己（直接放着页时），再是它的子文件夹（空的、隐藏了的不算）
  //   单页模式的论文：子文件夹里没有页，但 onl-outline.json 里有它的页码 → 也算（右栏里点它，PDF 跳过去）
  pageFolders(sec) {
    if (!sec) return [];
    const subs = this.shownSubs(sec).filter((x) => this.shownPages(x).length);
    return (this.shownPages(sec).length ? [sec] : []).concat(subs);
  }
  // 右栏列出来的页，一个文件夹一段：[{ folder, pages, title }]；几段连着列，中间不写文件夹的名字
  //   title 不是空的（jump 为真）→ 单页模式论文里没有自己的页的一节：列成一行节名，点它让 PDF 跳到那一节
  // 例："napkin数学"里有"线性代数""分析"两个子文件夹 → 右栏先列"线性代数"里的页，接着列"分析"里的页
  pageGroups(sec) {
    return this.pageFolders(sec).map((folder) => {
      const jump = folder !== sec && !!this.outlineEntry(folder) && !folder.children.some((c) => c instanceof TFile && PAGE_EXTS.includes(c.extension));
      return { folder, pages: jump ? [] : this.shownPages(folder), title: jump ? this.displayName(folder) : '', jump };
    });
  }
  // 文件夹 h 里一共能看到哪些页：h 是分区 → 它的全部页（子文件夹里的也算），和右栏的顺序一样；h 是子文件夹 → 它自己的页
  pagesUnder(h) { return this.isSection(h) ? this.pageFolders(h).flatMap((f) => this.shownPages(f)) : this.shownPages(h); }

  // 让左栏看得见 holder（分区文件夹或者子文件夹）所在的分区：它的笔记本收着 → 展开笔记本；笔记本放在收着的书架上 → 展开这个书架和它上面的书架
  //   放进"收起的笔记本"里的笔记本不动（那是你自己收起来的）
  // 例：左栏展开着"手写代码"，"面经"收着；点标签页换到"面经/算法"里的页 → "面经"展开，"算法"标成选中
  revealInNav(holder) {
    const sec = this.isSub(holder) ? holder.parent : holder;
    const nb = this.notebookOf(sec);
    if (!nb) return;
    let changed = false;
    if (this.settings.collapsed[nb.path] !== false) { this.settings.collapsed[nb.path] = false; changed = true; }
    for (let sh = this.shelfOfNb(nb); sh; sh = this.shelfParent(sh)) {
      if (this.settings.shelfCollapsed[sh.id] !== false) { this.settings.shelfCollapsed[sh.id] = false; changed = true; }
    }
    if (changed) this.save();
  }

  // 把 holder（分区文件夹或者子文件夹）记成当前选中的：左栏选中它所在的分区
  setCurrent(holder) {
    const sec = this.isSub(holder) ? holder.parent : holder;
    this.freshNb = null;
    this.settings.currentSection = sec.path;
    this.settings.currentSub[sec.path] = holder.path;
    this.settings.lastSection[this.notebookOf(sec).path] = sec.path;
    this.save();
  }

  // ---------- 隐藏 ----------
  // settings.hidden 分三类记：notebook（笔记本文件夹路径）、section（分区文件夹路径）、page（页文件路径）
  // 笔记本文件夹自己那个分区和笔记本是同一个路径，所以分开记：隐藏这个分区不会把整个笔记本藏掉
  // 改名照 Mac 访达：单击一个笔记本、分区、右栏论文的一节、页 → 记成选中的（renamePick）；焦点不在能打字的地方时按回车 → 改它的名字（rename）
  //   pane：点的那一栏（左栏、右栏）；点完把焦点留在这一栏（keepFocus），回车才不会打进正文
  //   超过 1 分钟没再点 → 不算选中了
  // 例：单击右栏"QA-RSI"，按回车 → 弹改名框，里面是"QA-RSI"
  pickForRename(item, pane) { this.renamePick = { item, at: Date.now(), pane }; }
  keepFocus(pane) {
    if (!pane) return;
    if (!pane.hasAttribute('tabindex')) pane.setAttribute('tabindex', '-1');
    pane.focus({ preventScroll: true });
  }
  // ⌘F 给插件的"全局搜索"：Obsidian 自己的"页内查找"（editor:open-search）默认也是 ⌘F，它会先处理这个键
  //   → 插件开着时拿掉它默认的 ⌘F（只改 Obsidian 记在内存里的默认快捷键，不写你的快捷键设置文件；插件关掉时放回去）
  //   你在设置里给"页内查找"自己设过快捷键 → 不动你设的
  takeCmdF() { this.takeKey('editor:open-search', 'f'); }
  // 拿掉 Obsidian 自己的命令 id 默认的 ⌘ + key，让给插件的命令；你自己在 Obsidian 快捷键里给它设过的键不动；插件停用时还回去
  takeKey(id, key) {
    const hm = this.app.hotkeyManager;
    if (!hm || !hm.defaultKeys) return;
    let old = null;
    const take = () => {
      const keys = hm.defaultKeys[id];
      if (!keys || !keys.length) return;
      const keep = keys.filter((k) => !(k.key && k.key.toLowerCase() === key && k.modifiers && k.modifiers.join(',') === 'Mod'));
      if (keep.length === keys.length) return;
      old = keys;
      hm.defaultKeys[id] = keep;
      if (hm.bake) hm.bake();
    };
    take();
    this.app.workspace.onLayoutReady(take);
    this.register(() => { if (old) { hm.defaultKeys[id] = old; if (hm.bake) hm.bake(); } });
  }

  // 按键 e 带了 ⌘、⌥、⌃、⇧ 里的哪几个、是哪个字母 → 返回一个函数，拿一条快捷键 { key, modifiers } 问它是不是同一个；一个都没带 → null
  keyMatcher(e) {
    const mods = [];
    if (Platform.isMacOS ? e.metaKey : e.ctrlKey) mods.push('Mod');
    if (Platform.isMacOS && e.ctrlKey) mods.push('Ctrl');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (!mods.length) return null;
    const m = /^(?:Key|Digit)(.)$/.exec(e.code), key = (m ? m[1] : e.key).toLowerCase();
    return (k) => k.key.toLowerCase() === key && k.modifiers.slice().sort().join() === mods.slice().sort().join();
  }
  // 是不是删除线的快捷键（默认 ⌘I，设置里能改）
  isStrikeKey(same) {
    const hm = this.app.hotkeyManager, id = `${this.manifest.id}:strike`;
    return ((hm && (hm.getHotkeys(id) || hm.getDefaultHotkeys(id))) || []).some(same);
  }

  // 鼠标正停在目录里的一个标题上时按的键：
  //   ⌘R（Windows 上 Ctrl+R）→ 给这个标题标黄；已经整个是黄的 → 去掉
  //   删除线的快捷键（默认 ⌘I，设置里能改）→ 给这个标题加删除线；已经有 → 去掉
  //   鼠标不在目录的标题上、焦点在正文里而且选中了字 → 不管，按正文的来
  //   ⌘Z / ⌘⇧Z → 刚在目录上标过颜色、删除线、红旗：撤销 / 重做它（见 undoMark）；刚在 PDF 上加、删、改过高亮 → 撤销 / 重做它（见 undoHighlight）
  // 返回 true：这个键是按给目录的，已经处理了；false：不是
  outlineKey(e) {
    const same = this.keyMatcher(e);
    if (!same) return false;
    const redo = same({ key: 'z', modifiers: ['Mod', 'Shift'] });
    if (redo || same({ key: 'z', modifiers: ['Mod'] })) return (this.hlFresh && this.undoHighlight(redo)) || (!!this.markedIn && this.markedIn.undoMark(redo));
    const strike = this.isStrikeKey(same);
    if (!strike && !same({ key: 'r', modifiers: ['Mod'] })) return false;
    const ed = this.app.workspace.activeEditor && this.app.workspace.activeEditor.editor;
    if (ed && ed.hasFocus() && ed.somethingSelected()) return false;
    for (const o of this.outlines.values()) {
      const node = !o.isPdf && o.nodes && o.nodes.find((n) => n.rowEl.isConnected && n.rowEl.matches(':hover'));
      if (!node) continue;
      if (!e.repeat) { if (strike) o.strikeHeading(node); else o.colorHeading(node, '黄', true); }
      return true;
    }
    return false;
  }

  // 按了"标红旗"的快捷键：给哪个标题插旗（已经有 → 拔掉）
  //   鼠标停在目录的一个标题上 → 那个
  //   不在，正文光标在标题那一行 → 那个标题
  //   都不是 → 提示一句怎么用
  flagKey() {
    for (const o of this.outlines.values()) {
      const node = !o.isPdf && o.nodes && o.nodes.find((n) => n.rowEl.isConnected && n.rowEl.matches(':hover'));
      if (node) { o.toggleFlag(node); return; }
    }
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (view && view.getMode() === 'source') {
      const line = view.editor.getCursor().line;
      for (const o of this.outlines.values()) {
        const node = !o.isPdf && o.file === view.file && o.nodes.find((n) => n.h.position.start.line === line);
        if (node) { o.toggleFlag(node); return; }
      }
    }
    new Notice('把鼠标停在目录的标题上再按');
  }

  setupRenameKeys() {
    // Obsidian 所有窗口的按键都先交给 Scope 的 handleKey 去找快捷键 → 在它前面先看是不是按给目录的（outlineKey）
    //   是 → 返回 false：Obsidian 到此为止，正文不会再执行一次同一个快捷键
    //   不是 → 照原来的
    // 例：正文光标在"问题1"里，鼠标停在目录的"问题5"上按 ⌘I → 只有"问题5"加删除线
    const scope = Scope.prototype, orig = scope.handleKey, self = this;
    if (typeof orig === 'function') {
      scope.handleKey = function (e, info) { return self.outlineKey(e) ? false : orig.call(this, e, info); };
      this.register(() => { scope.handleKey = orig; });
    }
    this.registerDomEvent(document, 'keydown', (e) => {
      if (e.key !== 'Enter' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing || e.keyCode === 229) return;
      const pick = this.renamePick;
      if (!pick || Date.now() - pick.at > 60000) return;
      const a = document.activeElement;
      // 焦点在能打字的地方（正文、输入框）、开着菜单或弹窗 → 回车是给它们的，不改名
      if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
      if (document.querySelector('.modal-container, .menu')) return;
      if (!pick.pane || !(pick.pane.contains(a) || a === document.body)) return;
      if (!this.app.vault.getAbstractFileByPath(pick.item.path)) return;
      e.preventDefault(); e.stopPropagation();
      this.renamePick = null;
      this.rename(pick.item);
    }, true);
  }

  // Obsidian 自带的三个左栏标签：文件列表（file-explorer）、搜索（search）、书签（bookmarks）
  //   你关掉其中一个 → 记进 settings.closedSideTabs；你自己又打开它（比如命令"打开文件列表"、右键"在文件列表中显示"）→ 从里面去掉
  //   Obsidian 每次启动，这三个插件发现左栏里没有自己，就会重新开一个 → 插件启动 1.5 秒后把记着的关掉
  //   怎么知道是你关的、你开的：每次布局变了（layout-change）看这三种现在开着哪几个，和上一次比
  //     插件自己正在关（_closingSide）的那一下不算
  // 例：关掉搜索 → closedSideTabs = ['search']；重开 Obsidian → 搜索先被 Obsidian 打开，1.5 秒后插件把它关掉
  closeSideTabs() {
    const types = ['file-explorer', 'search', 'bookmarks'];
    const ws = this.app.workspace;
    const st = this.settings;
    st.closedSideTabs = st.closedSideTabs || [];
    this._closingSide = true;
    for (const t of st.closedSideTabs) for (const l of ws.getLeavesOfType(t)) l.detach();
    this._closingSide = false;
    const openNow = () => new Set(types.filter((t) => ws.getLeavesOfType(t).length));
    this._sideSeen = openNow();
    this.registerEvent(ws.on('layout-change', () => {
      if (this._closingSide) return;
      const now = openNow();
      let changed = false;
      for (const t of types) {
        if (this._sideSeen.has(t) && !now.has(t) && !st.closedSideTabs.includes(t)) { st.closedSideTabs.push(t); changed = true; }
        if (!this._sideSeen.has(t) && now.has(t) && st.closedSideTabs.includes(t)) { st.closedSideTabs = st.closedSideTabs.filter((x) => x !== t); changed = true; }
      }
      this._sideSeen = now;
      if (changed) this.save();
    }));
  }

  // 收起笔记本（on 为 true）或者放回列表（false）；只改插件的记号，文件夹不动，搜索照样搜得到
  //   open 为 true（点了"已收起"里的那一行）→ 放回以后展开它，打开这个笔记本上次看的分区（没记过 → 第一个分区）
  async setStashed(nb, on, open) {
    if (on) this.settings.stashed[nb.path] = true;
    else delete this.settings.stashed[nb.path];
    this.save();
    this.refresh();
    if (!on && open) {
      this.settings.collapsed[nb.path] = false;
      const secs = this.shownSections(nb);
      const last = this.app.vault.getAbstractFileByPath(this.settings.lastSection[nb.path] || '');
      const sec = secs.includes(last) ? last : secs[0];
      if (sec) await this.openSection(sec);
      this.refresh();
    }
  }

  isHidden(kind, item) { return !!this.settings.hidden[kind][item.path]; }

  // 把 items（同一种 kind：notebook、section、page）隐藏起来；正文正开着的就在里面 → 正文换到旁边那一页（和删除一样，见 leaveFirst）
  // 例：正看着"三"，右键"三"选隐藏 → 正文换成它下面那一页，不会正文开着一页、右栏里却没有它
  // 藏完右上角提示一句藏了什么、在哪能放回来（不然看着像被删了）
  async hideItems(kind, items) {
    await this.leaveFirst(items, async () => { for (const it of items) this.setHidden(kind, it, true); });
    const name = items.length === 1 ? `"${items[0].basename || items[0].name}"` : ` ${items.length} 页`;
    new Notice(`已隐藏${name}，右键${kind === 'page' ? '右栏' : '左栏'}空白处能放回来`, 4000);
  }
  setHidden(kind, item, hidden) {
    if (hidden) this.settings.hidden[kind][item.path] = true;
    else delete this.settings.hidden[kind][item.path];
    this.save();
    this.refresh();
  }

  // ---------- 置顶 ----------
  // item（笔记本、分区、子文件夹，或者页文件）在不在置顶区里
  isPinned(item) { return !!item && this.settings.pinned.some((x) => x.path === item.path); }

  // 把 item 放进置顶区（on 为 true，加在最后）或拿出来（on 为 false）；kind 是 'notebook' | 'section' | 'sub' | 'page'
  // 例：右键页"2.3 概率公理"→ 置顶 → pinned 最后多一条 { kind: 'page', path: '概率论/2 基本概率/2.3 概率公理.md' }，左栏置顶区最下面多一行
  setPinned(kind, item, on) {
    this.settings.pinned = this.settings.pinned.filter((x) => x.path !== item.path);
    if (on) this.settings.pinned.push({ kind, path: item.path });
    this.save();
    this.refresh();
  }

  // 置顶区现在要画的东西，从上到下：[{ kind, file }]；file 是文件夹或文件
  // 记着的路径已经找不到了（在别处被删掉、改名时插件没开着）→ 不画这一条
  pinnedItems() {
    return this.settings.pinned.map((x) => ({ kind: x.kind, file: this.app.vault.getAbstractFileByPath(x.path) }))
      .filter((x) => x.file && (x.kind === 'page' ? x.file instanceof TFile : x.file instanceof TFolder));
  }

  // 点了置顶区里的一行，打开什么？
  //   笔记本 → 打开它的第一个分区（和左栏点那个分区一样）；笔记本里没有分区 → 什么都不做
  //   分区 → 和左栏点这个分区一样（openSection：回到上次看的那一页）
  //   子文件夹 → openHolder（回到上次看的那一页，没有就打开第一页）
  //   页 → 直接打开这一页
  // 打开后左栏换到它所在笔记本的那一栏（笔记本、资源库或你新建的栏，见 navTabOf）
  // 从书本（左边 PDF、右边笔记）跳到别的页时，打开文件后换栏的那段判断有时赶不上，所以这里打开后直接换一次
  // 例：在资源库看"2.3 概率公理"，置顶区里点"2026项目-新" → 打开这个分区上次看的"长笔记"，左栏换到笔记本
  async openPinned(x) {
    const f = x.file;
    if (x.kind === 'page') await this.openPage(f);
    else if (x.kind === 'sub') await this.openHolder(f);
    else if (x.kind === 'section') await this.openSection(f);
    else {
      const first = this.shownSections(f)[0];
      if (first) await this.openSection(first);
    }
    const nb = x.kind === 'notebook' ? f : this.notebookOf(x.kind === 'page' ? this.sectionOf(f) || f.parent : x.kind === 'sub' ? f.parent : f);
    if (nb) this.setNavMode(this.navTabOf(nb));
  }

  // 这个笔记本放在哪一栏（资源库或你新建的栏）：返回那一栏的 key，不在这些栏里返回 null
  //   settings.library 里记着 true → 'library'（资源库）
  //   记着一个 id，而且 settings.libs 里还有这一栏 → 这个 id
  //   没记、或者记的那一栏已经删了 → null（在"笔记本"那一栏）
  // 例：settings.library 是 { '面试真题': 'lib-1795235517969' }，libs 里有这个 id 的"面经" → libOf(面试真题) 是 'lib-1795235517969'
  libOf(nb) {
    if (!nb) return null;
    const v = this.settings.library[nb.path];
    if (v === true) return 'library';
    if (typeof v === 'string' && this.settings.libs.some((l) => l.id === v)) return v;
    return null;
  }

  // 这个笔记本在资源库或你新建的栏里吗
  isLibrary(nb) { return !!this.libOf(nb); }

  // 一个笔记本在左栏的哪一栏：'notes' / 'library' / 你新建的栏的 id
  navTabOf(nb) { return this.libOf(nb) || 'notes'; }

  // 左栏顶上所有选项，从左到右：[key, 名字]；key 是 'notes'、'library' 或你新建的栏的 id
  //   默认顺序：笔记本、资源库，后面是你新建的栏
  //   你在左栏顶上拖着排过顺序（settings.navOrder，见 moveNavTab）→ 按那个顺序排；navOrder 里还没记到的（比如新加的栏）按默认顺序排在后面
  // 例：navOrder 是 ['library', 'notes']，你新建了"论文库" → 那一排是 资源库、笔记本、论文库
  navTabs() {
    const all = [['notes', '笔记本'], ['library', '资源库'], ...this.settings.libs.map((l) => [l.id, l.name])];
    const order = Array.isArray(this.settings.navOrder) ? this.settings.navOrder : [];
    if (!order.length) return all;
    const rank = new Map(order.map((k, i) => [k, i]));
    return all
      .map((tab, i) => ({ tab, r: rank.has(tab[0]) ? rank.get(tab[0]) : order.length + i }))
      .sort((a, b) => a.r - b.r)
      .map((x) => x.tab);
  }

  // 把左栏顶上的一个选项 fromKey 挪到 targetKey 的前面（after 是 true 时挪到后面），顺序记到 settings.navOrder，然后重画左栏
  //   当前选中的那一栏不变，只是位置变了
  //   拖到自己身上、或者这两个选项这时已经不在那一排里 → 什么都不做
  // 例：把「论文库」拖到「笔记本」的左半边松手 → 顺序变成 论文库、笔记本、资源库
  moveNavTab(fromKey, targetKey, after) {
    if (fromKey === targetKey) return;
    const keys = this.navTabs().map(([k]) => k);
    if (keys.indexOf(fromKey) < 0 || keys.indexOf(targetKey) < 0) return;
    keys.splice(keys.indexOf(fromKey), 1);
    keys.splice(keys.indexOf(targetKey) + (after ? 1 : 0), 0, fromKey);
    this.settings.navOrder = keys;
    this.save();
    this.refresh();
  }

  // settings.navMode 现在指的那一栏还在吗：在 → 就是它；你新建的栏已经删了 → 'notes'
  navTab() { const m = this.settings.navMode; return this.navTabs().some(([k]) => k === m) ? m : 'notes'; }

  // 一栏上次在主窗口中间看的那一页的路径：笔记本那一栏看 lastNotePath，资源库看 lastLibPath，你新建的栏看 lastLibPaths 里它的 id
  lastPathOf(tab) { return tab === 'notes' ? this.settings.lastNotePath : tab === 'library' ? this.settings.lastLibPath : this.settings.lastLibPaths[tab]; }
  setLastPath(tab, path) {
    if (tab === 'notes') this.settings.lastNotePath = path;
    else if (tab === 'library') this.settings.lastLibPath = path;
    else this.settings.lastLibPaths[tab] = path;
  }

  // 把笔记本 nb 放到 tab 那一栏（'notes' 笔记本、'library' 资源库、或你新建的栏的 id），左栏换到那一栏
  // 只改 settings.library 里的记号，文件夹不动
  // 笔记本原来在某个书架上：书架属于原来的库，换库以后就不在书架上了（拿掉 shelfOf 里的记号）
  setLibrary(nb, tab) {
    if (tab === 'notes') delete this.settings.library[nb.path];
    else this.settings.library[nb.path] = tab === 'library' ? true : tab;
    delete this.settings.shelfOf[nb.path];
    this.save();
    this.setNavMode(tab);
    this.refresh();
  }

  // 点左栏选项那一行最后的加号：问新的库叫什么，在最右边加上这个库，左栏换过去（里面还没有笔记本）
  // 例：输入"面经" → 选项变成 笔记本、资源库、面经，左栏显示"面经"这个库；点右上角加号新建的笔记本就放在"面经"里
  // 名字：在选项那一排的最后原地打（不预先填名字），和已有的选项同名 → 提示，接着改；按 Esc → 不建
  async addLib() {
    let host = null;
    this.app.workspace.getLeavesOfType(NAV_VIEW).forEach((l) => { if (!host) host = l.view.contentEl.querySelector('.onl-nav-tabs'); });
    const isTaken = (v) => this.navTabs().some(([, label]) => label.toLowerCase() === v.toLowerCase());
    const name = host
      ? await this.askNameInline({ host, cls: 'onl-nav-tab', word: '库', isTaken })
      : await this.askNameModal('新建库');
    if (!name) return;
    const id = `lib-${Date.now()}`;
    this.settings.libs.push({ id, name });
    this.save();
    this.setNavMode(id);
    this.refresh();
  }

  // ---------- 资源管理器 / 访达右键「添加到 Obsidian」 ----------
  // Windows 右键菜单里跑的是插件目录下的 onel-add.ps1，Mac 访达的快速操作里跑的是 添加到 Obsidian.workflow 里的 onel-add.sh：
  //   它们把选中的文件转成 obsidian://onel-add?file=<编码后的路径>，
  // 插件接住以后把文件复制成一页，放进 资源库"临时" → 笔记本"临时" → 分区"临时" → 子文件夹"临时"，然后左栏切到"临时"并打开这一页
  //   PDF：整份 PDF 复制进去，当这个小节里的一页（点它就是看这份 PDF）
  //   md ：整篇笔记复制进去，外面原文件不动
  // 这个文件本来就在笔记库里 → 不复制，直接打开它（不给自己再造一份副本）
  // 子文件夹里已经有同名的页 → 不新建，直接打开原来那一页
  // 例：资源管理器里右键 D:\下载\Attention.pdf → 添加到 Obsidian → 笔记本/临时/临时/临时/Attention.pdf
  // 例：访达里右键 /Users/me/Downloads/Attention.pdf → 快速操作 → 添加到 Obsidian → 笔记本/临时/临时/临时/Attention.pdf
  async addExternalFile(raw) {
    const p = this.decodeLocalPath(raw);
    if (!p) { new Notice('添加到 Obsidian：没收到文件路径'); return null; }
    const name = p.split(/[\\/]/).pop() || '';
    const m = name.match(/\.([^.\\/]+)$/);
    const kind = m ? m[1].toLowerCase() : '';
    if (kind !== 'pdf' && kind !== 'md' && kind !== 'markdown') { new Notice('添加到 Obsidian：只支持 PDF 和 Markdown 笔记'); return null; }
    const lib = this.tempLib();
    const r = this.root();
    if (!r) { new Notice('添加到 Obsidian：先在插件设置里填好"根文件夹"'); return null; }
    // 本来就在笔记库里（右键的是库里的文件）→ 直接打开
    const base = this.vaultBasePath();
    const norm = p.replace(/\\/g, '/');
    if (base) {
      const b = base.replace(/\\/g, '/');
      if (norm.toLowerCase().startsWith(b.toLowerCase() + '/')) {
        const f = this.app.vault.getAbstractFileByPath(norm.slice(b.length + 1));
        if (f instanceof TFile) { this.revealInTemp(f, lib); return f; }
      }
    }
    // 3 个文件夹：笔记本 临时 / 分区 临时 / 子文件夹 临时
    const rel = r.path === '/' ? '' : r.path + '/';
    const ensure = async (path) => {
      let f = this.app.vault.getAbstractFileByPath(path);
      if (!f) { await this.app.vault.createFolder(path); f = this.app.vault.getAbstractFileByPath(path); }
      return f;
    };
    const nb = await ensure(normalizePath(rel + '临时'));
    await ensure(normalizePath(rel + '临时/临时'));
    const sub = await ensure(normalizePath(rel + '临时/临时/临时'));
    // 这个笔记本归"临时"这个库（之前在别的库、或者摆在某个书架上 → 一起改过来），展开它
    if (this.settings.library[nb.path] !== lib.id) {
      this.settings.library[nb.path] = lib.id;
      delete this.settings.shelfOf[nb.path];
    }
    this.settings.collapsed[nb.path] = false;
    this.saveSoon();
    // 这个文件夹里已经有同名的页 → 你说的"直接打开原来那一页"
    const same = this.app.vault.getAbstractFileByPath(normalizePath(sub.path + '/' + name));
    if (same instanceof TFile) { this.revealInTemp(same, lib); new Notice(`"临时"里已经有"${name}"了`); return same; }
    // 复制进来（原文件留在原处）
    const fs = require('fs');
    let buf;
    try { buf = fs.readFileSync(p); } catch (e) { new Notice(`添加到 Obsidian：读不到 ${p}`); return null; }
    let dst;
    try {
      const target = normalizePath(sub.path + '/' + name);
      if (kind === 'pdf') dst = await this.app.vault.createBinary(target, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
      else dst = await this.app.vault.create(target, buf.toString('utf8'));
    } catch (e) { new Notice(`添加到 Obsidian：复制失败（${(e && e.message) || e}）`); return null; }
    await this.save();
    this.revealInTemp(dst, lib);
    new Notice(`已添加到"临时"：${name}`);
    return dst;
  }

  // 左栏切到"临时"库（切换时会重画左栏），再把 file 打开：笔记照常翻页打开，PDF 用主窗口打开
  revealInTemp(file, lib) {
    this.setNavMode(lib.id);
    if (file.extension === 'md') { this.openPage(file); return; }
    const leaf = this.mainLeaf() || this.app.workspace.getMostRecentLeaf();
    if (!leaf) return;
    this.syncing = true;
    try { leaf.openFile(file); } finally { this.syncing = false; }
    this.watchPdfPages(leaf);
    this.refresh();
  }

  // 笔记库在硬盘上的那个目录（末尾不带斜杠）；拿不到 → ''
  vaultBasePath() {
    const a = this.app.vault.adapter;
    const b = (a && typeof a.getBasePath === 'function' && a.getBasePath()) || '';
    return String(b).replace(/[\\/]+$/, '');
  }

  // 资源库"临时"：settings.libs 里已经有一栏叫"临时"就是它；没有就现在加一栏
  // 例：第一次右键"添加到 Obsidian" → 左栏顶上多出一项"临时"（id 形如 lib-1795260000000）
  tempLib() {
    let lib = this.settings.libs.find((l) => l.name === '临时');
    if (!lib) { lib = { id: `lib-${Date.now()}`, name: '临时' }; this.settings.libs.push(lib); }
    return lib;
  }

  // 把 obsidian://onel-add?file=… 里的值还原成硬盘路径：可能是 URL 编码过的、带引号的、file:///C:/… 或 file:///Users/… 形式的
  // 是 file:// 开头的吗？
  //   file:///C:/… （Windows 盘符）→ 去掉 file:/// ，斜杠换成反斜杠
  //   file:///Users/… （Mac）→ 只去掉 file:// ，斜杠不动
  //   不是 file:// 开头 → 照常执行
  // 例：%44%3A%5C%E4%B8%8B%E8%BD%BD%5Ca.pdf → D:\下载\a.pdf
  // 例：%2FUsers%2Fme%2FDownloads%2Fa%20b.pdf → /Users/me/Downloads/a b.pdf
  // 例：file:///Users/me/a.pdf → /Users/me/a.pdf
  decodeLocalPath(raw) {
    if (!raw) return null;
    let p = String(raw).trim();
    if (/^file:\/\//i.test(p)) {
      p = p.replace(/^file:\/\//i, '');
      if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1).replace(/\//g, '\\');
    }
    if (/%[0-9A-Fa-f]{2}/.test(p)) { try { p = decodeURIComponent(p); } catch (e) { /* 留着原样 */ } }
    p = p.replace(/^"|"$/g, '');
    return p || null;
  }

  // 右键左栏顶上的一个库：
  //   新建书架（放在这个库里）、新建库
  //   你新建的库还有：重命名、删除库（库里的笔记本回到"笔记本"那个库，它们的书架也删掉；文件夹不动）
  //   笔记本、资源库这两个不能重命名、删除：这两项不显示
  libMenu(e, id) {
    const lib = this.settings.libs.find((l) => l.id === id);
    const m = new Menu();
    m.addItem((i) => i.setTitle('新建书架').setIcon('library').onClick(() => this.addShelf(id)));
    m.addItem((i) => i.setTitle('新建库').setIcon('plus').onClick(() => this.addLib()));
    // 笔记本、资源库这两个库不能改名、删除 → 这两项不显示
    if (lib) m.addSeparator();
    if (lib) m.addItem((i) => {
      i.setTitle('重命名…').setIcon('pencil');
      i.onClick(() => new NameModal(this.app, '重命名', lib.name, (name) => { lib.name = name; this.save(); this.refresh(); }).open());
    });
    if (lib) m.addSeparator();
    if (lib) m.addItem((i) => {
      i.setTitle('删除库').setIcon('trash');
      if (i.setWarning) i.setWarning(true);
      i.onClick(() => {
        this.settings.libs = this.settings.libs.filter((l) => l !== lib);
        for (const [k, v] of Object.entries(this.settings.library)) if (v === id) { delete this.settings.library[k]; delete this.settings.shelfOf[k]; }
        this.settings.shelves = this.settings.shelves.filter((sh) => sh.tab !== id);
        this.settings.navOrder = (this.settings.navOrder || []).filter((k) => k !== id);
        delete this.settings.lastLibPaths[id];
        if (this.settings.navMode === id) this.settings.navMode = 'notes';
        this.save();
        this.refresh();
        new Notice(`"${lib.name}"里的笔记本已放回"笔记本"那个库`);
      });
    });
    m.showAtMouseEvent(e);
  }

  // ---------- 书架 ----------
  // 书架是左栏里的一行标题，下面放着几个笔记本；它只是插件记的标签（settings.shelves、shelfOf），磁盘上的文件夹不动
  // 一个库里：先画书架（按 settings.shelves 的顺序），每个书架下面是放在它上面的笔记本；最后画不在任何书架上的笔记本

  // 笔记本 nb 放在哪个书架上：返回书架（{ id, name, tab }），不在书架上返回 null
  //   shelfOf 里记着一个 id、这个书架还在、而且书架和笔记本在同一个库里 → 这个书架
  //   别的情况（没记、书架删了、笔记本换了库）→ null
  shelfOfNb(nb) {
    const id = nb && this.settings.shelfOf[nb.path];
    const sh = id && this.settings.shelves.find((x) => x.id === id);
    return sh && sh.tab === this.navTabOf(nb) ? sh : null;
  }

  // 书架的父书架：顶层书架、或者父书架已经删了 → null
  shelfParent(sh) {
    const id = sh && sh.parent;
    const par = id && this.settings.shelves.find((x) => x.id === id);
    return par && par !== sh && par.tab === sh.tab ? par : null;
  }

  // 直接放在书架 sh 下面的子书架，按 settings.shelves 里的先后
  shelfChildren(sh) { return this.settings.shelves.filter((x) => x.tab === sh.tab && x.parent === sh.id); }

  // 和书架 sh 同一层的书架：有父书架 → 父书架下面的兄弟；顶层 → 本库的顶层书架
  shelfSiblings(sh) {
    const par = this.shelfParent(sh);
    return par ? this.shelfChildren(par) : this.settings.shelves.filter((x) => x.tab === sh.tab && !this.shelfParent(x));
  }

  // 书架 sh 和它下面所有子书架（先自己，再一层层往下）
  shelfSubtree(sh) {
    const out = [sh];
    for (const c of this.shelfChildren(sh)) out.push(...this.shelfSubtree(c));
    return out;
  }

  // 书架 sh 是不是 ancestor 自己、或者它下面的子书架
  shelfInside(sh, ancestor) { return this.shelfSubtree(ancestor).includes(sh); }

  // 书架在第几层：顶层是 0，子书架是 1，再往下加
  shelfDepth(sh) { let d = 0; let cur = this.shelfParent(sh); while (cur && d < 20) { d++; cur = this.shelfParent(cur); } return d; }

  // 书架 sh 这棵子树里一共有几个笔记本（子书架上的也算）
  shelfNotebooks(sh) {
    const ids = new Set(this.shelfSubtree(sh).map((x) => x.id));
    return this.notebooks().filter((nb) => { const x = this.shelfOfNb(nb); return !!x && ids.has(x.id); });
  }

  // 书架 sh 连同子书架、上面的笔记本一起换到 tab 这个库（只改记号，文件夹不动）
  setShelfTreeTab(sh, tab) {
    const ids = new Set(this.shelfSubtree(sh).map((x) => x.id));
    const nbs = this.notebooks().filter((nb) => { const x = this.settings.shelfOf[nb.path]; return !!x && ids.has(x); });
    for (const x of this.shelfSubtree(sh)) x.tab = tab;
    for (const nb of nbs) {
      if (tab === 'notes') delete this.settings.library[nb.path];
      else this.settings.library[nb.path] = tab === 'library' ? true : tab;
    }
  }

  // 新建一个书架；after 给了 → 放在 after 下面，成为它的子书架（和它同一个库）；没给 → 本库最后，顶层
  // 名字：在左栏原地打（不预先填名字），同一个库里已经有这个名字的书架 → 提示，接着改；按 Esc → 不建
  //   输入框放在哪：给了 after → after 那一行下面；没给 → 不在书架上的第一个笔记本前面（书架都画在它们前面）
  async addShelf(tab, after) {
    const t = after ? after.tab : tab;
    this.setNavMode(t);
    this.refresh();
    let host = null, before = null;
    this.app.workspace.getLeavesOfType(NAV_VIEW).forEach((l) => {
      if (host) return;
      const box = l.view.contentEl;
      if (after) {
        const head = box.querySelector(`.onl-shelf-head[data-shelf="${CSS.escape(after.id)}"]`);
        if (head) { host = head.parentElement; before = head.nextSibling; }
        return;
      }
      host = box;
      before = [...box.children].find((c) => c.classList.contains('onl-group')) || null;
    });
    const isTaken = (v) => this.settings.shelves.some((x) => x.tab === t && x.name.toLowerCase() === v.toLowerCase());
    const name = host
      ? await this.askNameInline({ host, before, cls: 'onl-nb onl-shelf-head' + (after ? ' is-child' : ''), word: '书架', isTaken })
      : await this.askNameModal('新建书架');
    if (!name) return;
    {
      const list = this.settings.shelves;
      const sh = after
        ? { id: `shelf-${Date.now()}`, name, tab: after.tab, parent: after.id }
        : { id: `shelf-${Date.now()}`, name, tab };
      if (after && list.includes(after)) {
        const at = Math.max(...this.shelfSubtree(after).map((x) => list.indexOf(x))) + 1;
        list.splice(at, 0, sh);
      } else list.push(sh);
      this.save();
      this.setNavMode(t);
      this.refresh();
      return sh;
    }
  }

  // 把笔记本 nb 放到书架 sh 上；sh 是 null → 从书架上拿下来，放到这个库里不在书架上的那一堆里
  // 书架在别的库里 → 笔记本也换到那个库（setLibrary 会拿掉旧书架的记号，所以先换库再记书架）
  setShelf(nb, sh) {
    if (sh && sh.tab !== this.navTabOf(nb)) this.setLibrary(nb, sh.tab);
    if (sh) {
      this.settings.shelfOf[nb.path] = sh.id;
      this.settings.shelfCollapsed[sh.id] = false;
    } else delete this.settings.shelfOf[nb.path];
    this.save();
    this.refresh();
  }

  // 把书架 sh 放成 parent 的子书架；parent 为 null → 拿回顶层，排在本库书架最后
  //   不能放进自己、或者自己的子书架里（会转圈）
  setShelfParent(sh, parent) {
    if (!sh) return;
    const list = this.settings.shelves;
    const i = list.indexOf(sh);
    if (i < 0) return;
    if (parent) {
      if (sh === parent || parent.tab !== sh.tab || this.shelfInside(sh, parent)) return;
      sh.parent = parent.id;
      const last = this.shelfSubtree(parent).pop();
      list.splice(i, 1);
      list.splice(last ? list.indexOf(last) + 1 : list.length, 0, sh);
    } else {
      delete sh.parent;
      list.splice(i, 1);
      const same = list.filter((x) => x.tab === sh.tab);
      const at = same.length ? list.indexOf(same[same.length - 1]) + 1 : list.length;
      list.splice(at, 0, sh);
    }
    this.save();
    this.refresh();
  }

  // 书架在同一个库的同一层往上（step = -1）或往下（step = 1）挪一位；已经在同一层最上面或最下面 → 不动
  moveShelf(sh, step) {
    const sibs = this.shelfSiblings(sh);
    const other = sibs[sibs.indexOf(sh) + step];
    if (!other) return;
    const list = this.settings.shelves;
    const i = list.indexOf(sh), j = list.indexOf(other);
    list[i] = other; list[j] = sh;
    this.save();
    this.refresh();
  }

  // 把书架 from 挪到书架 target 的前面（after 为 true 时后面），书架上的笔记本跟着一起走
  //   from 也跟着进 target 所在的那一层（target 是子书架 → from 也变成它的兄弟）
  // 例：左栏里把"DeepSeek"拖到"OpenAI"下半截松手 → shelves 里 DeepSeek 排到 OpenAI 后面
  moveShelfTo(from, target, after) {
    if (!from || !target || from === target || from.tab !== target.tab) return;
    if (this.shelfInside(target, from)) return;
    const par = this.shelfParent(target);
    if (par) from.parent = par.id;
    else delete from.parent;
    const list = this.settings.shelves;
    list.splice(list.indexOf(from), 1);
    const at = list.indexOf(target);
    list.splice(at + (after ? 1 : 0), 0, from);
    this.save();
    this.refresh();
  }

  // 把书架 sh 挪到它所在的库里书架的最后面（拖到左栏最下面的空白处时用），顺便拿回顶层
  moveShelfToEnd(sh) {
    const list = this.settings.shelves;
    const i = list.indexOf(sh);
    if (i < 0) return;
    delete sh.parent;
    list.splice(i, 1);
    const same = list.filter((x) => x.tab === sh.tab);
    const at = same.length ? list.indexOf(same[same.length - 1]) + 1 : list.length;
    list.splice(at, 0, sh);
    this.save();
    this.refresh();
  }

  // 书架默认收起：只有 shelfCollapsed[id] 明确为 false 才算展开
  isShelfCollapsed(sh) { return this.settings.shelfCollapsed[sh.id] !== false; }

  // 收起（collapsed 为 true）或展开书架 sh；只改 shelfCollapsed，不重画整个左栏
  setShelfCollapsed(sh, collapsed) {
    this.settings.shelfCollapsed[sh.id] = collapsed ? true : false;
    this.save();
    this.refresh();
  }

  // 新建一个笔记本，直接放到书架 sh 上（库也是书架所在的库）
  addNotebookOnShelf(sh) {
    if (this.settings.shelfCollapsed[sh.id]) { this.settings.shelfCollapsed[sh.id] = false; this.save(); }
    this.addNotebook((nb) => {
      this.settings.shelfOf[nb.path] = sh.id;
      this.settings.shelfCollapsed[sh.id] = false;
    }, sh.tab, sh);
  }

  // 右键书架那一行：和笔记本、分区的右键一样的分组和顺序
  //   1. 新建笔记本（放在这个书架上）、新建书架（放在这个书架下面）
  //   3. 重命名、上移、下移、移到库…（书架和上面的笔记本一起换库）
  //   5. 展开所有书架、收起所有书架
  //   6. 删除书架…：书架上的笔记本放回这个库里不在书架上的那一堆，文件夹不动
  shelfMenu(evt, sh) {
    const m = new Menu();
    const all = this.settings.shelves.filter((x) => x.tab === sh.tab);
    const sibs = this.shelfSiblings(sh);
    const at = sibs.indexOf(sh);
    // reason 不是空的（这一项现在做不了，比如已经在最上面不能再上移）→ 不显示
    const add = (title, icon, run, reason) => { if (!reason) m.addItem((i) => i.setTitle(title).setIcon(icon).onClick(run)); };
    add('新建笔记本', 'square-pen', () => this.addNotebookOnShelf(sh));
    add('新建子书架', 'library', () => this.addShelf(sh.tab, sh));
    m.addSeparator();
    add('重命名…', 'pencil', () => new NameModal(this.app, '重命名', sh.name, (name) => { sh.name = name; this.save(); this.refresh(); }).open());
    // 书架颜色：改的是最上面那个书架，下面的子书架跟着一起变
    const rootSh = this.shelfRoot(sh);
    this.addSubmenu(m, rootSh && rootSh !== sh ? '书架颜色（子书架跟着最上面那个）' : '书架颜色', 'palette', evt, (sub) => this.colorChoices(sub, SHELF_COLORS, SHELF_COLOR_NAMES, this.settings.shelfColors, rootSh ? rootSh.id : sh.id, true));
    if (sh.parent) add('移出书架（放到顶层）', 'outdent', () => this.setShelfParent(sh, null));
    add('上移', 'arrow-up', () => this.moveShelf(sh, -1), at <= 0 ? '已经在同一层最上面' : '');
    add('下移', 'arrow-down', () => this.moveShelf(sh, 1), at >= sibs.length - 1 ? '已经在同一层最下面' : '');
    this.addSubmenu(m, '移到库', 'folder-input', evt, (sub) => {
      for (const [key, label] of this.navTabs()) {
        sub.addItem((i) => {
          i.setTitle(label).setChecked(key === sh.tab);
          if (key === sh.tab) return;
          i.onClick(() => {
            this.setShelfTreeTab(sh, key);
            this.save();
            this.setNavMode(key);
            this.refresh();
          });
        });
      }
    });
    m.addSeparator();
    add('展开所有书架', 'chevrons-up-down', () => { for (const x of all) this.settings.shelfCollapsed[x.id] = false; this.save(); this.refresh(); });
    add('收起所有书架', 'chevrons-down-up', () => { for (const x of all) this.settings.shelfCollapsed[x.id] = true; this.save(); this.refresh(); });
    m.addSeparator();
    m.addItem((i) => {
      i.setTitle('删除书架').setIcon('trash').onClick(() => {
        // 子书架、子书架上的笔记本不跟着删：子书架拿回顶层，笔记本留在原来的书架上
        for (const x of all) if (x.parent === sh.id) delete x.parent;
        this.settings.shelves = this.settings.shelves.filter((x) => x !== sh);
        for (const [k, v] of Object.entries(this.settings.shelfOf)) if (v === sh.id) delete this.settings.shelfOf[k];
        delete this.settings.shelfCollapsed[sh.id];
        delete this.settings.shelfColors[sh.id];
        this.save();
        this.refresh();
        new Notice(`书架"${sh.name}"已删除，上面的笔记本还在，放回了不在书架上的那一堆`);
      });
      if (i.setWarning) i.setWarning(true);
    });
    m.showAtMouseEvent(evt);
  }

  // 空白处右键：左栏、右栏都一样——上面"新建"这一层的东西，下面"显示隐藏的"这一层的东西
  // 右键左栏里笔记本下面的空白处：新建笔记本、新建书架（都放在现在这个库里）；显示隐藏的笔记本、显示隐藏的分区（现在这个库里的）
  navBlankMenu(evt) {
    const tab = this.navTab();
    const m = new Menu();
    m.addItem((i) => i.setTitle('新建笔记本').setIcon('square-pen').onClick(() => this.addNotebook()));
    m.addItem((i) => i.setTitle('新建书架').setIcon('library').onClick(() => this.addShelf(tab)));
    m.addSeparator();
    const nbs = this.notebooks().filter((n) => this.navTabOf(n) === tab);
    this.hiddenSubmenu(m, evt, '显示隐藏的笔记本', nbs.filter((n) => this.isHidden('notebook', n)), 'notebook', (n) => n.name);
    const secs = nbs.filter((n) => !this.isHidden('notebook', n)).flatMap((n) => this.sections(n).filter((x) => this.isHidden('section', x)));
    this.hiddenSubmenu(m, evt, '显示隐藏的分区', secs, 'section', (x) => `${this.notebookOf(x).name} / ${x.name}`);
    m.showAtMouseEvent(evt);
  }

  // 右键右栏页列表的空白处（不是哪一页上）：新建页；排序方式 ›（手动、按创建时间、按名称，管这个分区里的所有页）；显示隐藏的分组、隐藏的页（这个分区里的）
  pagesBlankMenu(evt, sec) {
    const m = new Menu();
    m.addItem((i) => i.setTitle('新建页').setIcon('square-pen').onClick(() => this.addPage(this.holderFor(sec))));
    const all = [sec].concat(this.subs(sec));
    this.addSubmenu(m, '排序方式', 'arrow-down-wide-narrow', evt, (sub) => {
      const cur = this.sortOf(this.holderFor(sec));
      [['manual', '手动排序（拖动页）'], ['created', '按创建时间'], ['name', '按名称']].forEach(([key, label]) => sub.addItem((i) =>
        i.setTitle(label).setChecked(cur === key).onClick(() => { for (const f of all) this.settings.sectionSort[f.path] = key; this.save(); this.refresh(); })));
    });
    m.addSeparator();
    this.hiddenSubmenu(m, evt, '显示隐藏的分组', this.subs(sec).filter((x) => this.isHidden('section', x)), 'section', (x) => x.name);
    this.hiddenSubmenu(m, evt, '显示隐藏的页', all.flatMap((f) => this.pages(f)).filter((x) => this.isHidden('page', x)), 'page', (x) => x.basename);
    m.showAtMouseEvent(evt);
  }

  // 菜单里"显示隐藏的…"那一项：list 是这一层隐藏了的东西
  //   一个都没有 → 不显示这一项
  //   有 → 二级菜单：每个一行，点它就显示回来；两个以上时最下面多一行"全部显示"
  // 例：分区里的文件夹"草稿"被隐藏了 → 右键右栏空白处 → 显示隐藏的分组 → 草稿 → 右栏上又列出"草稿"里的页了
  hiddenSubmenu(m, evt, title, list, kind, label) {
    if (!list.length) return;
    this.addSubmenu(m, `${title}（${list.length}）`, 'eye', evt, (sub) => {
      for (const x of list) sub.addItem((i) => i.setTitle(label(x)).onClick(() => this.setHidden(kind, x, false)));
      if (list.length > 1) {
        sub.addSeparator();
        sub.addItem((i) => i.setTitle('全部显示').onClick(() => { for (const x of list) delete this.settings.hidden[kind][x.path]; this.save(); this.refresh(); }));
      }
    });
  }

  // 点左栏顶上的一个选项：mode 是 'notes' / 'library' / 你新建的栏的 id
  //   左栏换过去；中间正开着这一栏里的页 → 不换；不然打开这一栏上次看的那一页（lastPathOf）
  //     上次那一页不在了（删了、搬到别的栏）→ 打开这一栏第一个笔记本的第一个分区；这一栏一个笔记本都没有 → 只换左栏
  async openNavTab(mode) {
    this.setNavMode(mode);
    const inTab = (f) => {
      if (!(f instanceof TFile)) return false;
      const nb = this.notebookOf(this.sectionOf(f) || f.parent);
      return nb ? this.navTabOf(nb) === mode : mode === 'notes';
    };
    const cur = this.app.workspace.getActiveFile();
    if (inTab(cur)) return;
    const last = this.app.vault.getAbstractFileByPath(this.lastPathOf(mode) || '');
    if (inTab(last)) { await this.openPage(last); return; }
    const nb = this.shownNotebooks().find((n) => this.navTabOf(n) === mode);
    const sec = nb && this.shownSections(nb)[0];
    if (sec) await this.openSection(sec);
    else this.refresh();
  }

  // 左栏换到哪一栏：mode 是 'notes'、'library' 或你新建的栏的 id；和现在一样就什么都不做
  setNavMode(mode) {
    if (this.settings.navMode === mode) return;
    this.settings.navMode = mode;
    this.save();
    this.refresh();
  }

  // 左栏、右栏用的：去掉隐藏了的笔记本、分区（子文件夹也记在分区里）、页
  shownNotebooks() { return this.notebooks().filter((nb) => !this.isHidden('notebook', nb)); }
  shownSections(nb) { return this.sections(nb).filter((s) => !this.isHidden('section', s)); }
  // 页列表里不列这本书的 PDF 原文件（中英对照、译文两份）：看书点书页，PDF 自己在左边打开；中文/对照用 PDF 工具栏上的按钮换
  //   哪些算：放在笔记本文件夹最外层、这个笔记本有 onl-outline.json（PDF 工作台导入的书）的 .pdf
  //   例：笔记本"Seedance 1.0"里有 Seedance 1.0（双语·中左）.pdf、Seedance 1.0（译文）.pdf、书页 Seedance 1.0 → 右栏只列书页
  shownPages(sec) { return this.pages(sec).filter((f) => !this.isHidden('page', f) && !this.isBookPdf(f)); }
  isBookPdf(f) {
    if (!(f instanceof TFile) || f.extension !== 'pdf') return false;
    const nb = this.notebookOf(f.parent);
    return !!nb && f.parent === nb && !!this.outlineOf(nb);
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

  // 文件夹或文件改名、移动后，把 settings 里记着的旧路径（颜色、上次打开页、选过的子文件夹、收起状态、顺序、当前分区、页的标记）换成新路径
  movePaths(oldPath, newPath) {
    const swap = (p) => (p === oldPath ? newPath
      : p && p.startsWith(oldPath + '/') ? newPath + p.slice(oldPath.length) : p);
    // lastSection（每个笔记本上次看的分区：笔记本路径 → 分区路径）也要换：以前漏了，改名以后单击笔记本打开的是第一个分区
    for (const key of ['colors', 'lastPage', 'currentSub', 'lastSection', 'collapsed', 'order', 'nbColors', 'pageOrder', 'sectionSort', 'pageLevel', 'pageFold', 'pageMark', 'outlineFold', 'outlineFlags', 'library', 'shelfOf']) {
      const next = {};
      for (const [k, v] of Object.entries(this.settings[key] || {})) {
        next[swap(k)] = key === 'lastPage' || key === 'currentSub' || key === 'lastSection' ? swap(v) : Array.isArray(v) ? v.map(swap) : v;
      }
      this.settings[key] = next;
    }
    // 收起的笔记本改名 → 记号跟着换
    { const next = {}; for (const [k, v] of Object.entries(this.settings.stashed || {})) next[swap(k)] = v; this.settings.stashed = next; }
    for (const kind of ['notebook', 'section', 'page']) {
      const next = {};
      for (const [k, v] of Object.entries(this.settings.hidden[kind])) next[swap(k)] = v;
      this.settings.hidden[kind] = next;
    }
    this.settings.currentSection = swap(this.settings.currentSection);
    // PDF 改名、移走 → 它上面的单独高亮跟着换到新路径
    if (this.settings.pdfHighlights) {
      const next = {};
      for (const [k, v] of Object.entries(this.settings.pdfHighlights)) next[swap(k)] = v;
      this.settings.pdfHighlights = next;
    }
    // PDF 改名、移走 → 它上面的便笺也跟着换到新路径
    if (this.settings.pdfNotes) {
      const next = {};
      for (const [k, v] of Object.entries(this.settings.pdfNotes)) next[swap(k)] = v;
      this.settings.pdfNotes = next;
    }
    // 置顶的东西改名或移走了 → 置顶区里记的路径跟着换成新路径，还留在置顶区原来的位置
    this.settings.pinned = this.settings.pinned.map((x) => ({ kind: x.kind, path: swap(x.path) }));
    this.save();
  }

  // 在 parentPath 这个文件夹里找一个还没被占用的名字
  // 例：已有 "新分区 1" 和 "新分区 2" → 返回 "新分区 3"；"无标题页" 被占用 → 返回 "无标题页 2"
  freeName(parentPath, base, ext, startAt) {
    const prefix = parentPath === '/' ? '' : parentPath + '/';
    const taken = (name) => this.app.vault.getAbstractFileByPath(normalizePath(prefix + name + ext));
    if (startAt === undefined && !taken(base)) return base;
    for (let n = startAt || 2; ; n++) if (!taken(`${base} ${n}`)) return `${base} ${n}`;
  }

  // ---------- 打开 / 新建 ----------

  // 在 Obsidian 主窗口中间找一个位置来打开东西（笔记页、PDF），永远不用桌面小窗里的位置
  // 主窗口中间最近用过的那一页 → 用它（原来那一页被换掉，和点一页一样）
  // 主窗口中间一页都没有 → 在主窗口新开一页
  // 为什么不用 getLeaf(false)：桌面便笺是最近用过的窗口时，它返回的是便笺里那个位置，笔记就会被放进便笺小窗
  //   例：Obsidian 启动时先恢复了便笺小窗，再打开一页 → 以前这一页会顶掉便笺里的笔记，跑进小窗
  // PDF 测速：在每个开着新阅读器的窗口里记 8 秒，结束后把结果弹出来、复制到剪贴板
  //   记的东西（按窗口分别记）：
  //     鼠标移动事件：一共几个；每个事件从鼠标动到代码收到晚了多少毫秒（中位数、最大）——大 → 代码那条线被别的事占着
  //     屏幕刷新：每两帧隔多少毫秒（95% 的帧在多少以内、最长一帧）；超过 50 毫秒的帧有几个——大但上一条小 → 卡在画画面（显卡）这一步
  //     长任务：代码一口气跑了 50 毫秒以上的次数、最长一次、加起来多少
  //   再附上：屏幕缩放比例（devicePixelRatio）、PDF 页数、现在的比例、铺了文字层的页数、贴着的清楚图块数、阅读区大小
  // 例：拖了几下 → "鼠标事件 812 个，晚到 0.3 / 4 ms；帧 95% ≤ 17 ms，最长 33 ms；长任务 0 次"
  pdfSpeedTest() {
    const views = this.app.workspace.getLeavesOfType(PDFIUM_VIEW).map((l) => l.view).filter((v) => v.scroller);
    if (!views.length) { new Notice('先打开一个 PDF 再测'); return; }
    const wins = [...new Set(views.map((v) => v.containerEl.win || window))];
    const recs = wins.map((win) => {
      const r = { win, lag: [], frames: [], lt: [], stop: false };
      const onEv = (e) => { r.lag.push(win.performance.now() - e.timeStamp); };
      const ev = 'onpointerrawupdate' in win ? 'pointerrawupdate' : 'pointermove';
      win.addEventListener(ev, onEv, true);
      let last = win.performance.now();
      const fr = () => { if (r.stop) return; const n = win.performance.now(); r.frames.push(n - last); last = n; win.requestAnimationFrame(fr); };
      win.requestAnimationFrame(fr);
      let po = null;
      try { po = new win.PerformanceObserver((l) => l.getEntries().forEach((e) => r.lt.push(e.duration))); po.observe({ entryTypes: ['longtask'] }); } catch (e) { /* 不支持就不记 */ }
      r.done = () => { r.stop = true; win.removeEventListener(ev, onEv, true); if (po) po.disconnect(); };
      return r;
    });
    new Notice('PDF 测速：接下来 8 秒，在 PDF 里按住拖几下、滚轮放大缩小几下', 8000);
    window.setTimeout(() => {
      const q = (a, p) => { if (!a.length) return 0; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(b.length * p))]; };
      const f1 = (x) => Math.round(x * 10) / 10;
      const lines = ['PDF 测速结果（8 秒）'];
      for (const r of recs) {
        r.done();
        const v = views.find((x) => (x.containerEl.win || window) === r.win);
        lines.push(`【窗口】${r.win === window ? '主窗口' : '小窗口'}，屏幕缩放 ${r.win.devicePixelRatio}，阅读区 ${v.scroller.clientWidth}×${v.scroller.clientHeight}`);
        lines.push(`  PDF ${v.pages.length} 页，比例 ${Math.round(v.k * 72 / 96 * 100)}%，铺了文字层的页 ${v.texts.size}，文字层里的字段 ${v.docEl.querySelectorAll('.textLayerNode').length}，清楚图块 ${v.tiles.size}，旧图块 ${v.stale.size}`);
        lines.push(`  鼠标事件 ${r.lag.length} 个，晚到 中位 ${f1(q(r.lag, 0.5))} ms / 最大 ${f1(q(r.lag, 1))} ms`);
        lines.push(`  帧 ${r.frames.length} 个，95% ≤ ${f1(q(r.frames, 0.95))} ms，最长 ${f1(q(r.frames, 1))} ms，超过 50 ms 的 ${r.frames.filter((x) => x > 50).length} 个`);
        lines.push(`  长任务 ${r.lt.length} 次，最长 ${Math.round(q(r.lt, 1))} ms，合计 ${Math.round(r.lt.reduce((a, b) => a + b, 0))} ms`);
      }
      const text = lines.join('\n');
      try { navigator.clipboard.writeText(text); } catch (e) { /* 复制不了就只弹出来 */ }
      new Notice(text + '\n\n（已复制到剪贴板）', 30000);
      console.log(text);
    }, 8000);
  }

  // 新阅读器里正在拖动页面时要推迟的事：name 相同的只留最后一次；松手时（afterGrab）按顺序都做一遍
  deferGrab(name, fn) {
    this._grabJobs = this._grabJobs || new Map();
    this._grabJobs.set(name, fn);
    this.afterGrab = () => { const jobs = [...this._grabJobs.values()]; this._grabJobs.clear(); jobs.forEach((f) => { try { f(); } catch (e) { console.error('[onenote-layout] 拖动后补做的事出错', e); } }); };
    this.pvFlushSoon();
  }

  // 新阅读器现在"忙不忙"（忙的时候别的事都先记进 afterGrab，不做）：每次用的时候现算，不存成开关，所以不会卡在"忙"
  //   有 PDF 正按着鼠标拖、或者正在滚轮放大（pvHolders 里有、而且那个 PDF 还开着）→ 忙
  //   最后一次你自己拖、放大、滚动还不到 5 秒（_pvQuietUntil 还没到）→ 忙
  //   其它 → 不忙
  // 例：拖完松手 3 秒 → 忙；5 秒 → 不忙，记下的事（存设置、重画小节条、目录跟页、铺文字层）马上做（pvFlush）
  get pvGrabbing() {
    if (Date.now() < (this._pvQuietUntil || 0)) return true;
    for (const v of this._pvHolders || []) {
      if (v.containerEl && v.containerEl.isConnected && (v.grabbing || v.zg)) return true;
      this._pvHolders.delete(v); // 这个 PDF 已经关了、或者已经松手：不再算
    }
    return false;
  }

  // 你在某个 PDF 里开始拖、开始放大（view 是那个阅读器）
  pvHold(view) {
    (this._pvHolders = this._pvHolders || new Set()).add(view);
  }

  // 你自己拖、放大、滚动了一下（包括松手、放大停手那一下）：从现在起再数 5 秒
  pvTouch() {
    this._pvQuietUntil = Date.now() + PV_QUIET_MS;
    this.pvFlushSoon();
  }

  // 不等了：你在选字、荧光笔下停下后移鼠标，或者点了 PDF 以外的地方 → 5 秒作废，不按着、不在放大就马上把记下的事做掉
  pvRelease() {
    this._pvQuietUntil = 0;
    this.pvFlush();
  }

  // 到点了把记下的事做掉：还忙 → 过一会儿再看；不忙 → afterGrab 里的事做一遍，所有 PDF 铺文字层
  pvFlushSoon() {
    clearTimeout(this._pvFlushT);
    const wait = Math.max(50, (this._pvQuietUntil || 0) - Date.now() + 20);
    this._pvFlushT = window.setTimeout(() => this.pvFlush(), wait);
  }

  pvFlush() {
    clearTimeout(this._pvFlushT);
    if (this.pvGrabbing) { this._pvFlushT = window.setTimeout(() => this.pvFlush(), Math.max(200, (this._pvQuietUntil || 0) - Date.now() + 20)); return; }
    if (this.afterGrab) { const fn = this.afterGrab; this.afterGrab = null; fn(); }
    for (const l of this.app.workspace.getLeavesOfType(PDFIUM_VIEW)) if (l.view && l.view.textSoon) l.view.textSoon(0);
  }

  // 中间窗口里现在显示的文件（openPage 打开页面的那个窗口：读书时是右边的笔记窗口，不然是最近用过的中间窗口）
  // 例：点右栏的"背包问题总结"后，Obsidian 的 getActiveFile 还是上一页 proton，这里返回"背包问题总结"
  // 那个窗口里不是文件（比如空标签页）→ 退回 getActiveFile
  shownFile() {
    const ws = this.app.workspace;
    let leaf = this.pairValid() ? this.pair.noteLeaf : ws.getMostRecentLeaf(ws.rootSplit);
    if (!leaf || leaf.getRoot() !== ws.rootSplit) leaf = ws.getMostRecentLeaf(ws.rootSplit);
    const f = leaf && leaf.view && leaf.view.file;
    return f || ws.getActiveFile();
  }

  // 中间那一块本来应该是：分栏 → 标签组（workspace-tabs）→ 标签页
  // 只有放在标签组里的标签页才有上面那一行（文件标签、+、右侧三个窗口按钮）
  // 以前某个版本我们自己建标签页时（mainLeaf 的兜底、便笺浮动窗口），把标签页直接挂到了分栏下面：
  //   这种标签页不在标签组里，那一行根本不存在（不是被藏起来），Obsidian 还会把这个结构存进 workspace.json，重开也不回来
  // 这里在打开时检查一次：分栏下面如果直接挂着标签页，就给它补一个标签组，再让 Obsidian 按新结构重建一遍
  // 例：中间只剩一个便笺标签页、最上面那一行不见了 → 补回标签组后标签行和"← →"两行都在
  repairMainTabs() {
    try {
      const ws = this.app.workspace;
      const layout = ws.getLayout();
      const main = layout && layout.main;
      if (!main || !Array.isArray(main.children)) return false;
      // 一层一层往下查（左右并排时分栏里还会套分栏）：分栏下面直接挂着的标签页 → 套上一个标签组
      let fixed = false;
      const walk = (node) => {
        if (!node || node.type !== 'split' || !Array.isArray(node.children)) return;
        node.children = node.children.map((c) => {
          if (c && c.type === 'leaf') { fixed = true; return { type: 'tabs', children: [c] }; }
          walk(c);
          return c;
        });
      };
      walk(main);
      if (!fixed) return false;
      ws.changeLayout(layout);
      return true;
    } catch (e) { return false; }
  }

  //   主窗口中间一个能用的标签页都没有（只在 Obsidian 刚启动、布局还没摆好时才会这样）→ 新建一个
  //     放进中间已有的标签组里；连标签组都没有 → 只能直接挂在中间分栏下，布局摆好后 repairMainTabs 会给它补上标签组
  mainLeaf() {
    const ws = this.app.workspace;
    const ok = (l) => l && l.getRoot() === ws.rootSplit;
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

  // Game Life 头图的设置（settings.game.banner）：缺的项用 GAME_BANNER_DEFAULTS 补上，返回 settings.game
  // 例：bn = this.gameConfig().banner → bn.source 是 'unsplash'，bn.today 是今天取好的那张
  gameConfig() {
    const g = this.settings.game = this.settings.game || {};
    g.banner = Object.assign(JSON.parse(JSON.stringify(GAME_BANNER_DEFAULTS)), g.banner);
    return g;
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

  // 鼠标现在在屏幕上的位置 { x, y }（屏幕坐标，Mac 上按"点"算）：问 Electron 的 screen.getCursorScreenPoint
  //   问不到（不是桌面版）→ 用事件 e 自己带的 screenX、screenY
  cursorPoint(e) {
    try { const p = window.electron.remote.screen.getCursorScreenPoint(); if (p && typeof p.x === 'number') return p; } catch (err) { /* 问不到就用事件里的 */ }
    return { x: e.screenX, y: e.screenY };
  }

  // 在一个单独的小窗口里打开 file：像一张便笺，可以拖到桌面任何地方，和 Obsidian 主窗口分开
  // x、y 是小窗口左上角在屏幕上的位置；不给 → 让 Obsidian 自己放
  // openSize 是开多大（{ width, height }）；不给 → 这篇以前调过的大小，没调过 → STICKY_SIZE
  // 这台电脑上开不了单独窗口（手机、平板）→ 在新标签页打开
  async openDesktopCard(file, x, y, openSize) {
    if (!Platform.isDesktopApp || !this.app.workspace.openPopoutLeaf) { await this.app.workspace.getLeaf('tab').openFile(file); return; }
    // 这篇笔记的卡片已经开着 → 不再开第二张：把它拉回屏幕里、放到最前面
    // 正在开（上一次点还没开好）→ 什么都不做
    this._cardOpening = this._cardOpening || new Set();
    if (this._cardOpening.has(file.path)) return;
    for (const l of this.app.workspace.getLeavesOfType('markdown')) {
      const w = l.getContainer().win;
      if (w === window || w.closed || !l.view.file || l.view.file.path !== file.path || this.leavesOfWindow(w).length !== 1) continue;
      try {
        const ew = w.electronWindow, b = ew.getBounds();
        const area = w.electron.remote.screen.getDisplayMatching(b).workArea;
        ew.setPosition(Math.max(area.x, Math.min(b.x, area.x + area.width - b.width)), Math.max(area.y, Math.min(b.y, area.y + area.height - b.height)));
        ew.show(); ew.focus();
        // 停靠着、收成了便笺口 → 拉下来（你要看的是便笺，不是那个口）；鼠标还没进过便笺之前不自己收起
        const dk = this.settings.stickyDock[file.path];
        if (dk && dk.state === 'tab') { this.dockGo(w, 'open'); w.onlDockWait = true; }
      } catch (e) { /* 拉不回来就算了 */ }
      return;
    }
    this._cardOpening.add(file.path);
    window.setTimeout(() => this._cardOpening.delete(file.path), 3000);
    // 这篇笔记的卡片以前调过大小 → 用记下的大小；没调过 → 和真的 Windows 便笺一样大（STICKY_SIZE）
    const remote = window.electron.remote;
    let size = openSize || this.settings.stickySizes[file.path] || STICKY_SIZE;
    // 以前记下的大小比屏幕能放窗口的区域还大（以前被 WindowTabs 撑大时记下的）→ 不用它，换回默认大小，并且忘掉它
    const area = (typeof x === 'number' && typeof y === 'number' ? remote.screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }) : remote.screen.getPrimaryDisplay()).workArea;
    if (size.width > area.width * 0.9 || size.height > area.height * 0.95) {
      size = STICKY_SIZE;
      delete this.settings.stickySizes[file.path];
      this.saveSoon();
    }
    const data = { size };
    // 位置整个放在它所在的那块屏幕里：松手松在屏幕边上，也不会有一半窗口在屏幕外面
    if (typeof x === 'number' && typeof y === 'number') { data.x = Math.max(area.x, Math.min(Math.round(x), area.x + area.width - size.width)); data.y = Math.max(area.y, Math.min(Math.round(y), area.y + area.height - size.height)); }
    const leaf = this.app.workspace.openPopoutLeaf(data);
    // Obsidian 开窗口时不一定用传进去的大小，宽度小于 300、高度小于 200 还会改大 → 窗口显示出来之前再设一次
    // openSize 记下这个大小：窗口因此变大变小时不算你调的，不写进 settings.stickySizes
    const win = leaf.getContainer().win;
    win.onlOpenSize = size;
    win.electronWindow.setSize(size.width, size.height);
    // 上次关掉时停靠着、收成了便笺口 → 这次打开直接是拉下来的；鼠标还没进过便笺之前不自己收起
    const dk = this.settings.stickyDock[file.path];
    if (dk) { dk.state = 'open'; win.onlDockWait = true; }
    await leaf.openFile(file);
    return leaf;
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

  async openPage(file, rename) {
    this.emptyHolder = null; // 要打开一页了 → 正文上的空白页（applyBlank）不要了
    // 响哪种翻页声：点分区 / 右栏论文的一节打开的（_flip 记着 'section' / 'sub'）→ 那一种；否则是换页
    // 换页时看往前还是往后、跳过了几页：按这一页和现在打开的那页在同一个文件夹里的先后算；本来就开着这一页 → 不响
    const kind = this._flip || 'page'; this._flip = null;
    const cur = this.app.workspace.getActiveFile();
    if (cur !== file) {
      let dir = 1, jump = 1;
      if (kind === 'page' && cur && file.parent && cur.parent === file.parent) {
        const pages = this.shownPages(file.parent), a = pages.indexOf(cur), b = pages.indexOf(file);
        if (a >= 0 && b >= 0) { dir = b >= a ? 1 : -1; jump = Math.abs(b - a); }
      }
      this.sound.flip(kind, dir, jump);
    }
    // 在哪个窗口里打开：正在读书时用右边的笔记窗口；不然用最近用过的那个窗口
    let leaf = this.pairValid() ? this.pair.noteLeaf : this.mainLeaf();
    if (!leaf || leaf.getRoot() !== this.app.workspace.rootSplit) leaf = this.mainLeaf();
    this.syncing = true;
    try { await leaf.openFile(file); } finally { this.syncing = false; }
    await this.syncBookPane(leaf, file);
    this._openedLeaf = leaf; // openAt 用：在打开这一页的那个窗口里滚到那一行
    // 这一页所在的分区（或子文件夹）不是现在选中的 → 选中它：左栏、右栏都换过去
    //   例：右栏列着分区"乙"，从搜索结果打开分区"甲"里的页 → 选中"甲"，右栏列"甲"的页
    //   从右栏点同一个文件夹里的页 → 什么都不改
    const holder = this.holderOf(file);
    if (holder && !this.isBookPage(file)) {
      const sec = this.isSub(holder) ? holder.parent : holder;
      if (this.settings.currentSection !== sec.path || this.holderFor(sec) !== holder) { this.setCurrent(holder); this.refresh(); }
    }
    // 打开的是收起来的子页（从搜索、链接、后退打开）→ 把它上面收着的父页展开，不然右栏里看不到它
    if (holder) {
      const list = this.shownPages(holder), lv = this.pageLevels(holder, list);
      let need = lv.get(file.path) || 0, opened = false;
      for (let i = list.indexOf(file) - 1; i >= 0 && need > 0; i--) {
        const l = lv.get(list[i].path) || 0;
        if (l >= need) continue;
        need = l;
        if (this.settings.pageFold[list[i].path]) { delete this.settings.pageFold[list[i].path]; opened = true; }
      }
      if (opened) { this.save(); this.refresh(); }
    }
    this.renderPageMarks(); // 右栏页列表的深色底换到这一页
    // rename 为 true（新建的页）→ 选中页标题里的整个名字，直接打字就是改名
    // 不用 Obsidian 自带的改名方式：路径栏藏起来以后，它会弹出一个英文的改名窗口
    if (rename) {
      setTimeout(() => {
        const title = leaf.view.containerEl.querySelector('.markdown-source-view .inline-title') ||
          leaf.view.containerEl.querySelector('.inline-title');
        if (!title) return;
        title.focus();
        const range = document.createRange();
        range.selectNodeContents(title);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      }, 50);
    }
  }

  // ---------- 读书：左边 PDF、右边笔记 ----------
  // this.pair = { pdfLeaf: 左边放 PDF 的窗口, noteLeaf: 右边放小节笔记的窗口 }；不在读书时是 null

  // this.pair 里的两个窗口都还开着吗？有一个被关掉了 → 清掉 this.pair，返回 false
  pairValid() {
    if (!this.pair) return false;
    const alive = (l) => l && l.view && this.app.workspace.getLeafById && this.app.workspace.getLeafById(l.id) === l;
    if (alive(this.pair.pdfLeaf) && alive(this.pair.noteLeaf)) return true;
    // 有一边被关掉了 → 不再算读书的一对；另一边留着（关掉右边的笔记，左边的 PDF 还在）
    this.pair = null;
    return false;
  }

  // noteLeaf 这个窗口左边紧挨着的 PDF 窗口；没有返回 null
  // 为什么要找：this.pair 只记在内存里，Obsidian 重启或插件重新加载以后就没了，但 Obsidian 会把上次的窗口原样恢复出来
  //   不找的话：重启 → 恢复出"左 PDF、右笔记" → 打开小节笔记时 this.pair 是空的 → 又在笔记左边新开一个 PDF 窗口 → 每重启一次多一个
  //   找了以后：重启 → 打开小节笔记 → 找到笔记左边原来那个 PDF 窗口 → 接着用，不新开
  // 怎么算"左边紧挨着"：PDF 窗口的右边缘和笔记窗口的左边缘相差不到 12 像素，并且两个窗口上下重叠的部分超过笔记窗口高度的一半
  pdfLeafBeside(noteLeaf) {
    const ws = this.app.workspace;
    const nr = noteLeaf.containerEl.getBoundingClientRect();
    if (!nr.width) return null;
    let best = null, bestGap = 12;
    for (const l of this.pdfLeaves()) {
      if (l === noteLeaf || l.getRoot() !== ws.rootSplit) continue;
      const r = l.containerEl.getBoundingClientRect();
      if (!r.width || Math.min(r.bottom, nr.bottom) - Math.max(r.top, nr.top) < nr.height / 2) continue;
      const gap = Math.abs(nr.left - r.right);
      if (gap < bestGap) { best = l; bestGap = gap; }
    }
    return best;
  }

  // 把 pdfLeaf 和 noteLeaf 记成读书的一对，然后关掉主区域里别的、和 pdfLeaf 显示同一本 PDF 的窗口
  // 那些窗口是以前重启时多开出来的（见 pdfLeafBeside 的说明）；窗口最上面那一行藏起来时，没法手动关掉它们
  //   例：主区域里是"PDF、PDF、PDF、笔记"四个窗口，三个 PDF 都是同一本书 → 记下第三个 PDF 和笔记 → 关掉前两个 PDF
  // pdfLeaf 里还没打开 PDF（刚分出来的空窗口）→ 不知道是哪本书，不关别的窗口
  setPair(pdfLeaf, noteLeaf) {
    // 还是同一对窗口 → 留着 notePath（右边上次让 PDF 翻页的是哪篇笔记，见 syncBookPane）
    const same = this.pair && this.pair.pdfLeaf === pdfLeaf && this.pair.noteLeaf === noteLeaf;
    this.pair = { pdfLeaf, noteLeaf, notePath: same ? this.pair.notePath : null };
    const file = pdfLeaf.view && pdfLeaf.view.file;
    if (!file) return;
    const ws = this.app.workspace;
    for (const l of this.pdfLeaves()) {
      if (l !== pdfLeaf && l.getRoot() === ws.rootSplit && l.view && l.view.file === file) l.detach();
    }
  }

  // noteLeaf 这个窗口刚打开了 file：
  //   file 是小节笔记 → 左边没有 PDF 窗口就在 noteLeaf 左边分出一个（先用 pdfLeafBeside 找紧挨着的现成 PDF 窗口，找到就接着用）；PDF 翻到这一节的起始页
  //   file 不是小节笔记，而 noteLeaf 正是读书时右边那个窗口 → 关掉左边的 PDF 窗口，笔记占满
  //   别的情况 → 什么都不做
  async syncBookPane(noteLeaf, file) {
    const info = this.bookInfo(file);
    const ws = this.app.workspace;
    if (!info) {
      // 切到任何没有"原书"属性的页 → 关掉读书时左边那个 PDF 窗口，不留在分屏里
      if (this.pairValid()) { this.pair.pdfLeaf.detach(); this.pair = null; this.refresh(); }
      return;
    }
    if (!this.pairValid() || this.pair.noteLeaf !== noteLeaf) {
      const beside = this.pdfLeafBeside(noteLeaf);
      if (this.pairValid() && this.pair.pdfLeaf !== beside) this.pair.pdfLeaf.detach();
      this.setPair(beside || ws.createLeafBySplit(noteLeaf, 'vertical', true), noteLeaf);
    }
    const pdfLeaf = this.pair.pdfLeaf;
    // 右边还是刚才那篇笔记、左边还是这本 PDF → PDF 不跳（你在 PDF 里翻到哪、放大到多少都不动）
    //   例：在 PDF 第 5 页选中一段字摘录到右边笔记 → 右边笔记又成了当前窗口 → 以前这里会把 PDF 跳回这一节的第 2 页，现在不跳
    if (this.pair.notePath === file.path && pdfLeaf.view && pdfLeaf.view.file === info.pdf) {
      ws.setActiveLeaf(noteLeaf, { focus: false });
      if (this._jumpTo != null) this.pdfJumpTo(file, this._jumpTo); // 单页模式：同一本书页再点别的章节，PDF 还是要跳
      return;
    }
    this.pair.notePath = file.path;
    // 单页模式的书页（页码 1-N）：点它只是"回到这本书"，不是要跳到第 1 页 → 保持现在看到的那一页和比例
    if (this.isBookPage(file) && this._jumpTo == null && pdfLeaf.view && pdfLeaf.view.file === info.pdf) {
      ws.setActiveLeaf(noteLeaf, { focus: false });
      this.applyGlobalPdfZoom(pdfLeaf);
      this.refresh();
      return;
    }
    const start = this._jumpTo != null ? this._jumpTo : info.start;
    const subpath = `#page=${start}`;
    // 翻到 start 这一页，不套这本书上次看到的位置（见 restorePdfPlace）
    //   只有点的是书页本身（单页模式、没指定章节）时才接着上次的位置
    if (this._jumpTo != null || !this.isBookPage(file)) this.pdfPlaceSkipUntil = Date.now() + 8000;
    // 下面是插件自己让 PDF 翻页，不要触发"右边笔记跟着换"：PDF 真的翻到 info.start 之前（最多等 6 秒）都不跟
    //   以前只等 1.5 秒：PDF 第一次打开、加载得慢时，翻页晚于 1.5 秒才到，右边就被换成了上一节（例：搜到 2.3 节，点完右边却是 2.2 节）
    this.followLockUntil = Date.now() + 6000;
    this.followTarget = start;
    this.syncing = true;
    this._pdfZoomLockUntil = Date.now() + 2000; // 换书打开 PDF 时 Obsidian 会把比例重置成"适合宽度"，这段时间不记它
    try {
      // 点的是书页本身（没指定章节）、这份 PDF 记过看到哪里 → 不带页码打开，新阅读器自己翻回上次的位置（PdfiumView.restorePos）
      const back = this._jumpTo == null && this.isBookPage(file) && (this.settings.readPos || {})[info.pdf.path];
      if (!pdfLeaf.view || pdfLeaf.view.file !== info.pdf) await pdfLeaf.openFile(info.pdf, back ? { active: false } : { active: false, eState: { subpath } });
      else this.pdfGoto(pdfLeaf, subpath);
    } finally { this.syncing = false; }
    this.setPair(pdfLeaf, noteLeaf); // 新分出来的窗口这时才打开了 PDF，再按这本书清一次重复的窗口
    ws.setActiveLeaf(noteLeaf, { focus: false });
    this.watchPdfPages(pdfLeaf);
    this.applyGlobalPdfZoom(pdfLeaf); // 换书后套用全局记住的比例（PDF 刚打开时会晚一点才定下来，这个方法会自己补几次）
    this.refresh();
  }

  // 让 leaf 这个 PDF 窗口翻到 subpath（比如 '#page=12' 或 '#page=12&selection=3,0,5,8'），放大缩小的比例不变
  //   Obsidian 翻页时会把比例改回"适合宽度"（翻页过一会儿才真的发生）：先记下现在的比例，
  //   等它改比例的那一刻（PDF 阅读器发出 scalechanging）再改回去；3 秒内没改 → 不用管
  //   例：你把 PDF 放大到 150%，点笔记里第 12 页的链接 → 翻到第 12 页，还是 150%
  pdfGoto(leaf, subpath) {
    const app = leaf.view && leaf.view.viewer && leaf.view.viewer.child && leaf.view.viewer.child.pdfViewer;
    const pv = app && app.pdfViewer, bus = app && app.eventBus;
    const keep = pv && pv.currentScaleValue;
    if (pv && bus && keep) {
      const back = () => {
        bus.off('scalechanging', back);
        setTimeout(() => { if (pv.currentScaleValue !== keep) pv.currentScaleValue = keep; }, 0);
      };
      bus.on('scalechanging', back);
      setTimeout(() => bus.off('scalechanging', back), 3000);
    }
    leaf.view.setEphemeralState({ subpath });
  }

  // 单页模式：让配对的 PDF 窗口跳到第 n 页（右边笔记是 page）
  //   直接调 PDF 阅读器自己的翻页：只滚到那一页，不改缩放和布局（用 setEphemeralState 跳页会被重置成"适合宽度"）
  pdfJumpTo(page, n) {
    const info = this.bookInfo(page);
    if (!info || !this.pairValid() || !this.pair.pdfLeaf.view || this.pair.pdfLeaf.view.file !== info.pdf) return;
    const view = this.pair.pdfLeaf.view;
    const child = view.viewer && view.viewer.child;
    const app = child && child.pdfViewer;
    const pv = app && (app.pdfViewer || app);
    this.pdfPlaceSkipUntil = Date.now() + 8000; // 翻到第 n 页，不套这本书上次看到的位置（见 restorePdfPlace）
    this.followLockUntil = Date.now() + 6000;
    this.followTarget = n;
    this.syncing = true;
    try {
      if (pv && typeof pv.currentPageNumber === 'number' && pv.currentPageNumber !== n && typeof pv.scrollPageIntoView === 'function') {
        pv.scrollPageIntoView({ pageNumber: n });
        if (typeof pv.updateCurrentPageNumber === 'function') pv.currentPageNumber = n;
      } else {
        this.pdfGoto(this.pair.pdfLeaf, `#page=${n}`);
      }
    } finally { this.syncing = false; }
  }

  // 🔄 在中英对照（双语·中左）与纯中文（译文）之间换：同一个 leaf，页码/比例/页内位置原样带过去
  // 纯中文那份平时不在 vault 里（只留在工作台书库），第一次切过去时按 onl-outline.json 的 zhPdf 复制进来
  async togglePdfLang(leaf) {
    const view = leaf && leaf.view;
    const file = view && view.file;
    if (!(file instanceof TFile)) return;
    const nb = this.notebookOf(file.parent);
    const ol = nb && this.outlineOf(nb);
    if (!ol || !ol.dualPdf || !ol.zhPdf) return;
    const goingZh = !file.name.includes('（译文）');
    this.settings.pdfLang = goingZh ? 'zh' : 'dual';
    this.saveSoon();
    const dualName = ol.dualPdf;
    const zhName = dualName.replace(/（双语·中左）\.pdf$/, '（译文）.pdf');
    const dir = file.parent.path === '/' ? '' : file.parent.path + '/';
    const targetPath = dir + (goingZh ? zhName : dualName);
    let target = this.app.vault.getAbstractFileByPath(targetPath);
    if (!target && goingZh) {
      try {
        const fs = require('fs');
        if (!fs.existsSync(ol.zhPdf)) return;
        const buf = fs.readFileSync(ol.zhPdf);
        target = await this.app.vault.createBinary(targetPath, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
      } catch (e) { console.warn('[onenote-layout] 复制中文 PDF', e); return; }
    }
    if (!(target instanceof TFile)) return;
    const pv = this.pdfViewerOf(leaf);
    let page = 1, scale = null, ratio = 0;
    if (pv) {
      page = pv.currentPageNumber || 1;
      scale = pv.currentScaleValue || null;
      const el = pv.container.querySelector('.page[data-page-number="' + page + '"]');
      if (el) ratio = (pv.container.scrollTop - el.offsetTop) / Math.max(1, el.offsetHeight);
    }
    const restore = () => {
      const nv = this.pdfViewerOf(leaf);
      if (!nv || !nv.pdfDocument) return false;
      try {
        this._pdfZoomRestoring = true;
        if (scale) nv.currentScaleValue = scale;
        this._pdfZoomRestoring = false;
        nv.currentPageNumber = page;
        const el = nv.container.querySelector('.page[data-page-number="' + page + '"]');
        if (el) nv.container.scrollTop = el.offsetTop + ratio * el.offsetHeight;
        return true;
      } catch (e) { return false; }
    };
    await leaf.openFile(target, { active: true });
    if (this.pairValid() && this.pair.pdfLeaf === leaf && this.pair.noteLeaf.view.file) this.pair.notePath = this.pair.noteLeaf.view.file.path;
    let tries = 0;
    const tick = () => { if (!restore() && ++tries < 20) setTimeout(tick, 250); };
    setTimeout(tick, 300);
  }

  // 显示 / 隐藏 PDF 配套的笔记本：开着 → 再点就关掉右边那份笔记；关着 → 在 PDF 旁边打开这本书的书页
  async toggleBookNote(leaf) {
    this.settings.showBookNote = !this.settings.showBookNote;
    this.saveSoon();
    const file = leaf && leaf.view && leaf.view.file;
    if (!this.settings.showBookNote) {
      if (this.pairValid()) { try { this.pair.noteLeaf.detach(); } catch (e) {} this.pair = null; }
      this.refresh();
      return;
    }
    if (!(file instanceof TFile)) return;
    const nb = this.notebookOf(file.parent);
    const bp = nb && this.bookPageOf(nb);
    if (bp) await this.openPage(bp, true);
  }

  // 窗口里那个 pdf.js 阅读器（pdfViewer）本身；没打开 PDF 返回 null
  // 这个视图是不是 PDF 窗口：Obsidian 自带的阅读器（类型 'pdf'）或新阅读器（PDFIUM_VIEW）
  isPdfView(view) { const t = view && view.getViewType && view.getViewType(); return t === 'pdf' || t === PDFIUM_VIEW; }

  // 所有 PDF 窗口：先列自带阅读器的，再列新阅读器的
  pdfLeaves() { return [...this.app.workspace.getLeavesOfType('pdf'), ...this.app.workspace.getLeavesOfType(PDFIUM_VIEW)]; }

  // 摘录链接上显示的文字，例："book, page 12"：有开着的自带 PDF 阅读器 → 用它的写法（跟着 Obsidian 的界面语言）；没有 → 写成"书名, page 页码"
  pdfPageAlias(file, page) {
    const pl = this.app.workspace.getLeavesOfType('pdf').find((l) => l.view && l.view.viewer && l.view.viewer.child && l.view.viewer.child.getPageLinkAlias);
    if (pl) { try { const a = pl.view.viewer.child.getPageLinkAlias(page); if (a) return a.replace(/^[^,]*/, file.basename); } catch (e) { /* 用下面的写法 */ } }
    return `${file.basename}, page ${page}`;
  }

  // PDF 一律用新阅读器（PdfiumView）打开，Obsidian 自带的阅读器（pdf.js 画页面，卡）不再用：
  //   改 Obsidian 记的"pdf 文件用哪种视图打开"（viewRegistry.typeByExtension.pdf）；插件停用时改回 'pdf'
  //   点文件、点链接、插件自己打开 PDF 都走这里
  //   已经开着的 Obsidian 自带阅读器窗口（上次关 Obsidian 时开着、重启后恢复的）→ 原地换成新阅读器，同一份文件
  applyPdfReader() {
    const vr = this.app.viewRegistry;
    if (vr && vr.typeByExtension) vr.typeByExtension.pdf = PDFIUM_VIEW;
    for (const l of this.app.workspace.getLeavesOfType('pdf')) {
      const f = l.view && l.view.file;
      if (f) l.setViewState({ type: PDFIUM_VIEW, state: { file: f.path }, active: l === this.app.workspace.activeLeaf });
    }
  }

  pdfViewerOf(leaf) {
    const child = leaf && leaf.view && leaf.view.viewer && leaf.view.viewer.child;
    const app = child && child.pdfViewer;
    return app && (app.pdfViewer || app) || null;
  }

  // 记下这本笔记本上次看到第几页、多大比例（按笔记本记，不按具体 PDF 文件）
  recordPdfPlace(leaf) {
    if (this._pdfZoomRestoring || this._pdfPlaceBusy) return;
    if (this.pairValid() && this.pair.pdfLeaf !== leaf) return;
    const file = leaf && leaf.view && leaf.view.file;
    const nb = file ? this.notebookOf(file.parent) : null;
    const pv = this.pdfViewerOf(leaf);
    if (!nb || !pv || !pv.pdfDocument) return;
    this.settings.pdfPlace = this.settings.pdfPlace || {};
    this.settings.pdfPlace[nb.path] = { page: pv.currentPageNumber || 1, scale: pv.currentScaleValue || null };
    this.saveSoon();
  }

  // 打开/换到这本 PDF 以后，把这本书上次的页码和比例套回去
  //   Obsidian / pdf.js 打开后会晚一点才定下来，这里反复核对，直到真的对上了才停
  //   插件自己正让 PDF 翻到某一页（点了章节、小节，或者打开一篇小节笔记）→ 不套，免得把 PDF 拉回上次的页
  //     怎么知道：syncBookPane、pdfJumpTo 翻页前把 pdfPlaceSkipUntil 设成 8 秒以后，这 8 秒里不套（已经在反复核对的也停下）
  //     例：上次看到第 20 页，从主页点"2 方法"（第 6 页起）→ PDF 停在第 6 页；点笔记本本身（书页）→ 回到第 20 页
  restorePdfPlace(leaf, delay = 400) {
    const file = leaf && leaf.view && leaf.view.file;
    if (!(file instanceof TFile)) return;
    if (leaf.view.getViewType() === PDFIUM_VIEW && (this.settings.readPos || {})[file.path]) {
      if (Date.now() >= (this.pdfPlaceSkipUntil || 0)) setTimeout(() => leaf.view.restorePos && leaf.view.restorePos(), delay);
      return;
    }
    if (Date.now() < (this.pdfPlaceSkipUntil || 0)) return;
    if (this.pairValid() && this.pair.pdfLeaf !== leaf) return;
    const nb = this.notebookOf(file.parent);
    const place = nb && (this.settings.pdfPlace || {})[nb.path];
    if (!place || !place.page) return;
    const wantScale = place.scale ? String(place.scale) : '';
    const wantPage = Number(place.page) || 1;
    let tries = 0, hits = 0;
    this._pdfPlaceBusy = true;
    const finish = () => { this._pdfPlaceBusy = false; };
    const tick = () => {
      if (Date.now() < (this.pdfPlaceSkipUntil || 0)) { finish(); return; }
      const pv = this.pdfViewerOf(leaf);
      if (!pv || !pv.pdfDocument) { if (++tries < 25) setTimeout(tick, 300); else finish(); return; }
      let ok = true;
      try {
        this._pdfZoomRestoring = true;
        if (wantScale && String(pv.currentScaleValue) !== wantScale) {
          pv.currentScaleValue = wantScale;
          if (String(pv.currentScaleValue) !== wantScale) ok = false;
        }
        this._pdfZoomRestoring = false;
        if ((pv.currentPageNumber || 1) !== wantPage) {
          pv.currentPageNumber = wantPage;
          if ((pv.currentPageNumber || 1) !== wantPage) ok = false;
        }
      } catch (e) { this._pdfZoomRestoring = false; ok = false; }
      hits = ok ? hits + 1 : 0;
      if (hits >= 2) { finish(); return; }
      if (++tries >= 25) { finish(); return; }
      setTimeout(tick, 300);
    };
    setTimeout(tick, delay);
  }

  // 论文资源库的 PDF 放大比例全局记一个：换一本笔记本、重新打开 PDF 都套用同一个比例
  //   例：把 PDF 放大到 150% → 点另一个笔记本 → 新打开的 PDF 也是 150%（不是"适合宽度"）
  //   什么时候记：你用滚轮、工具栏、Ctrl+滚轮改了比例（PDF 阅读器发出 scalechange）→ 记进 settings.pdfZoom
  //   什么时候套：每本书的 PDF 打开以后（syncBookPane / watchPdfPages 里调；打开那一下比例会被重置，稍后再补两次）
  // 比例跟笔记本绑定（不是跟某一份 PDF 文件、也不是全局）：这本书上次看多大，下次打开还是多大
  applyGlobalPdfZoom(leaf, attempt = 0) {
    const f = leaf && leaf.view && leaf.view.file;
    if (f && leaf.view.getViewType() === PDFIUM_VIEW && (this.settings.readPos || {})[f.path]) return;   // 这份 PDF 自己记过缩放（见 PdfiumView.restorePos）
    const nb = f instanceof TFile ? this.notebookOf(f.parent) : null;
    const want = nb && ((this.settings.pdfPlace || {})[nb.path] || {}).scale;
    if (!want) return;
    const pv = this.pdfViewerOf(leaf);
    if (!pv) return;
    if (pv.pdfDocument && String(pv.currentScaleValue) !== String(want)) {
      this._pdfZoomRestoring = true;
      try { pv.currentScaleValue = want; } finally { this._pdfZoomRestoring = false; }
    }
    // PDF 刚打开时 Obsidian 会把它重置成"适合宽度"（打开后过一会儿才发生）→ 过一会儿再补几次
    if (attempt < 3) setTimeout(() => this.applyGlobalPdfZoom(leaf, attempt + 1), 400);
  }

  // 记住全局放大比例（settings.pdfZoom）；改比例时会被调用很多次，等停手 400 毫秒再写 data.json
  rememberPdfZoom(leaf) {
    if (this._pdfZoomRestoring || Date.now() < (this._pdfZoomLockUntil || 0)) return;
    this.recordPdfPlace(leaf);
  }

  // 开了"右边笔记跟着换"时：左边 PDF 翻到另一节的页码范围里 → 右边换成那一节的笔记（PDF 不再跳）
  // 只在右边笔记所在的那个分区（导入的书里就是那一章）里找；翻到别的章去了，右边不换
  watchPdfPages(pdfLeaf) {
    const child = pdfLeaf.view && pdfLeaf.view.viewer && pdfLeaf.view.viewer.child;
    const bus = child && child.pdfViewer && child.pdfViewer.eventBus;
    if (!bus || bus.__onlWatched) return;
    bus.__onlWatched = true;
    bus.on('scalechange', () => { this.rememberPdfZoom(pdfLeaf); this.recordPdfPlace(pdfLeaf); });
    bus.on('pagechanging', () => this.recordPdfPlace(pdfLeaf));
    setTimeout(() => this.applyGlobalPdfZoom(pdfLeaf), 300);
    bus.on('pagechanging', async (e) => {
      if (!this.settings.bookFollow || !this.pairValid() || this.pair.pdfLeaf !== pdfLeaf) return;
      // 是插件自己让 PDF 翻的这一页吗？
      //   翻到了插件要的那一页 → 是，到了，以后的翻页就是你自己翻的了
      //   还没到、还在 6 秒里 → 是，不跟
      //   别的 → 是你自己翻的，往下看
      if (this.followTarget && e.pageNumber === this.followTarget) { this.followTarget = null; this.followLockUntil = 0; return; }
      if (Date.now() < (this.followLockUntil || 0)) return;
      this.followTarget = null;
      const cur = this.pair.noteLeaf.view && this.pair.noteLeaf.view.file;
      // 翻到的页在右边这一节自己的页码范围里 → 不换（节和节首尾页码相接时，不会被换成上一节）
      const own = cur && this.bookInfo(cur);
      if (own && own.pdf === pdfLeaf.view.file && e.pageNumber >= own.start && e.pageNumber <= own.end) return;
      // 在右边这篇笔记所在的整个分区里找（直接放在分区里的页，和每个小节里的页）：导入的书里一章是一个分区，章里的每一节是一个小节
      const sec = this.sectionOf(cur);
      if (!sec) return;
      const hit = this.allShownPages(sec).find((pg) => { const b = this.bookInfo(pg); return b && b.pdf === pdfLeaf.view.file && e.pageNumber >= b.start && e.pageNumber <= b.end; });
      if (hit && hit !== cur) {
        this.syncing = true;
        try { await this.pair.noteLeaf.openFile(hit, { active: false }); } finally { this.syncing = false; }
        this.pair.notePath = hit.path; // 右边换成的这篇是跟着 PDF 换的，之后点进它时 PDF 不跳
        this.settings.lastPage[hit.parent.path] = hit.path;
        this.setCurrent(hit.parent);
        this.refresh();
      }
    });
  }

  // 收下 PDF 工作台导入的一本书
  //   工作台按目录在库里建好了笔记本、分区、小节和页（和以前插件自己拆书时建的一样），
  //   但分区的顺序、页的顺序、子页缩进几级存在插件的设置里，工作台改不了插件的设置，
  //   所以它把这些写进笔记本文件夹里的 file（onl-import.json），内容是：
  //     pageOrder：分区或子文件夹路径 → 里面页的顺序（页文件路径列表）
  //     sectionSort：同一批文件夹路径 → 'manual'（按上面记的顺序排）
  //     pageLevel：页文件路径 → 缩进几级（子页 1、子页的子页 2）
  //     order：笔记本或分区文件夹路径 → 下面分区或子文件夹的顺序
  //     collapsed：笔记本文件夹路径 → false（左栏里展开）
  //     first：第一个分区的路径
  // 这里把前五项合进设置、存盘、删掉 onl-import.json，再打开第一个分区
  // 例：导入"抽象代数" → 笔记本/抽象代数/onl-import.json 被读掉、删掉，左栏出现"抽象代数"，右边打开分区"第一章 群"
  async pickupImport(file) {
    if (!this.app.vault.getAbstractFileByPath(file.path)) return;
    let st;
    try { st = JSON.parse(await this.app.vault.read(file)); } catch (e) { return; }
    for (const k of ['pageOrder', 'sectionSort', 'pageLevel', 'order', 'collapsed']) Object.assign(this.settings[k], st[k] || {});
    await this.save();
    try { await this.app.vault.delete(file); } catch (e) { /* 已经被删了 */ }
    this.refresh();
    new Notice(`已导入笔记本"${file.parent ? file.parent.name : ''}"`);
    // 等 Obsidian 读完新笔记开头的属性（原书、页码），再打开第一个分区
    window.setTimeout(async () => {
      const sec = st.first && this.app.vault.getAbstractFileByPath(st.first);
      if (sec instanceof TFolder) await this.openSection(sec);
    }, 600);
  }

  // 打开 page 并跳到第 line 行（从 0 开始数），这一行停在窗口正中间
  // range 不是 null 时（比如 { from: 6, to: 8 }）再选中这一行里第 from 到第 to 个字，就是搜到的那几个字
  // 先把这一页上方要加的东西都加好、等排版停下来，再滚一次：标题下的日期、阅读样式的头图，开着 Tufte 样式时正文变窄重新折行
  //   （这些平时是打开以后才慢慢加上的；先滚再加，正文会被往下推，那一行就不在正中间了）
  async openAt(page, line, range) {
    // 记下搜到的那一行的文字：开头被写进属性、多出几行以后，靠这行文字找回它现在在第几行
    const want = (await this.app.vault.cachedRead(page)).split('\n')[line];
    // 记下"正要跳到 page 的某一行"：watchMdPos 在打开后 0.2 秒、0.7 秒会把笔记翻回上次看到的地方，
    //   看到这个记录就不翻，不然刚跳到的那一行又被翻走（以前要搜两次才停在那一行：第二次笔记已经开着，不会再翻回去）
    this._jumpTo = { path: page.path, at: Date.now() };
    this._openedLeaf = null;
    await this.openPage(page);
    // 在哪个窗口里滚：openPage 刚刚打开这一页的那个窗口（读书时是右边的笔记窗口）
    //   不用"当前窗口"：读书时左边 PDF 在加载，当前窗口有时是 PDF 那一边，那样会找不到这一页、不滚
    const leaf = this._openedLeaf;
    const view = leaf && leaf.view instanceof MarkdownView && leaf.view.file === page ? leaf.view : null;
    if (!view) return;
    this.app.workspace.setActiveLeaf(leaf, { focus: true });
    // 阅读样式开着、这一页还没有头图 → 先等它取好头图、写进 cover 属性（开头多出 3 行），再等 Obsidian 读到这个属性
    //   没取到图（没设图源、没网）→ 什么也没写，不用再等（以前这时也白等 1 秒，页面先停在最上面，看着像没跳）
    if (this.readStyle.ready && !this.coverOf(page) && (await this.readStyle.assign(page))) {
      for (let i = 0; i < 20 && !this.coverOf(page); i++) await new Promise((r) => setTimeout(r, 50));
    }
    this.decorateMarkdownView(view);
    // 再等这一页排版停下来：开着 Tufte 样式时，打开后正文那一栏会变窄、重新折行，正文高度还要变一阵
    //   每 50 毫秒量一次正文的宽和高，连着 3 次都没变才算停下；最多等 1.5 秒
    const scroller = view.getMode() === 'source' ? view.containerEl.querySelector('.cm-scroller') : view.previewMode.containerEl.querySelector('.markdown-preview-view');
    if (scroller) {
      let last = '', same = 0;
      for (let i = 0; i < 30 && same < 3; i++) {
        await new Promise((r) => setTimeout(r, 50));
        const now = `${scroller.scrollWidth}x${scroller.scrollHeight}`;
        same = now === last ? same + 1 : 0;
        last = now;
      }
    }
    if (view.getMode() !== 'source') {
      // 阅读模式：Obsidian 把这一行滚到最上面，再往回滚半个窗口高，这一行就在正中间
      view.setEphemeralState({ line });
      await new Promise((r) => requestAnimationFrame(r));
      const sc = view.previewMode.containerEl.querySelector('.markdown-preview-view');
      if (sc) sc.scrollTop -= sc.clientHeight / 2;
      return;
    }
    // 编辑模式：从原来的第 line 行往下找文字和 want 一样的那一行（开头多出几行时它往下挪了几行），选中搜到的字，滚到正中间
    //   例：搜到第 660 行，打开时开头写进了 3 行属性 → 第 663 行的文字和原来第 660 行一样 → 跳到第 663 行
    const editor = view.editor;
    let at = line;
    for (let i = line; i < Math.min(editor.lineCount(), line + 20); i++) if (editor.getLine(i) === want) { at = i; break; }
    const from = { line: at, ch: range ? range.from : 0 };
    const to = { line: at, ch: range ? range.to : 0 };
    editor.setSelection(from, to);
    editor.scrollIntoView({ from, to }, true);
    editor.focus();
    // 刚打开的长笔记，下面的行还没画出来，编辑器只是估了它们的高度；第一次滚完、画出来以后高度变了，那一行就不在正中间
    //   → 等两帧（画完）再滚一次
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    editor.scrollIntoView({ from, to }, true);
  }

  // page 的 cover 属性；没有返回 ''
  coverOf(page) {
    const fm = (this.app.metadataCache.getFileCache(page) || {}).frontmatter || {};
    return fm.cover ? String(fm.cover) : '';
  }

  // 点了左栏的一个分区：打开 holderFor 选出来的那个文件夹（分区自己，或者上次选的子文件夹），见 openHolder
  async openSection(section) {
    this._flip = 'section';
    await this.openHolder(this.holderFor(section));
  }

  // 打开一个文件夹里上次看的那一页：holder 是分区文件夹，或者它的子文件夹
  //   回到这里上次打开的页；没有就打开第一页
  //   一页都没有 → 不建页：右栏列出这个空的分区（或子文件夹）；正文那里盖上一块空白页（见 applyBlank），写着"「你」里还没有页"和"添加页"按钮
  //     这时记下 emptyHolder（这个空的文件夹）、emptyLeaf（盖空白页的那个窗口）、emptyFile（空白页底下原来开着的那一页）
  //   例：新建分区"新分区 1" → 左栏多一行、右栏是空的、正文是空白页，不会多出一页"无标题页"
  async openHolder(holder) {
    if (!holder) return;
    // 这个文件夹一页都没有 → 分区里别的地方有页就打开那边；整个分区都空 → 分区自己（显示"「X」里还没有页"）
    if (!this.shownPages(holder).length) { const sec0 = this.isSub(holder) ? holder.parent : holder; holder = this.holderFor(sec0) || sec0; }
    this.setCurrent(holder);
    // 单页模式：这个章节 / 小节没有自己的页 → 打开书页，PDF 跳到这一节的起始页
    const entry = this.outlineEntry(holder);
    if (entry && !holder.children.some((c) => c instanceof TFile && PAGE_EXTS.includes(c.extension))) {
      // 点章节 → 只让 PDF 跳到这一节，不打开右边的书页（书页要看时，点 PDF 工具栏的笔记本按钮，或者点右栏的页）
      //   右边的书页本来就开着 → 留着不动，只翻 PDF
      await this.openNotebookPdf(entry.nb, entry.start);
      this._flip = null;
      this.refresh();
      return;
    }
    const last = this.app.vault.getAbstractFileByPath(this.settings.lastPage[holder.path] || '');
    const pages = this.shownPages(holder);
    const target = last instanceof TFile && last.parent === holder && !this.isHidden('page', last) ? last : pages[0];
    if (target) await this.openPage(target);
    else {
      this.emptyHolder = holder;
      this.emptyLeaf = this.pairValid() ? this.pair.noteLeaf : this.mainLeaf();
      this.emptyFile = this.emptyLeaf && this.emptyLeaf.view ? this.emptyLeaf.view.file : null;
    }
    this._flip = null; // 没走到 openPage（一页都没有）时也清掉，免得下次换页响成分区的声音
    this.refresh();
    // 正文那个窗口里不是笔记（比如开着的页刚被删掉，成了 Obsidian 的空标签页）→ decorateAll 不会管它，这里直接盖空白页
    if (!target && this.emptyLeaf && this.emptyLeaf.view && !(this.emptyLeaf.view instanceof MarkdownView)) this.applyBlank(this.emptyLeaf.view);
  }

  // 在 folder（分区或子文件夹）里新建一页"无标题页"，打开它，并选中标题方便直接改名
  // 读书时（这个文件夹里的页连着一本 PDF）：新页也写上同样的"原书"和"页码"属性，左边 PDF 不关、停在同样的页
  //   照哪一页抄（按顺序，找到第一个连着 PDF 的就用它）：
  //     1. 正开着的那一页，在这个文件夹里
  //     2. 这个文件夹里第一篇连着 PDF 的页
  //     3. 正开着的那一页，不在这个文件夹里（这个文件夹是空的，抄你正开着的那一页）
  //     都没有 → 新页是空的
  //   例：在"1 引言"（原书 attention.pdf，页码 2-3）上点"添加页" → 无标题页.md 里写着 原书: "[[attention.pdf]]"、页码: 2-3
  async addPage(folder) {
    folder = this.pageTarget(folder);
    const name = this.freeName(folder.path, '无标题页', '.md');
    // 新页连不连着 PDF（抄不抄"原书""页码"这两个属性）？按顺序找一页连着 PDF 的页，找到就抄它的：
    //   1. 你正在看的页就在 folder 里、连着 PDF → 抄它
    //   2. folder 里别的页有连着 PDF 的 → 抄第一页
    //   3. folder 是空的子文件夹，你正在看的页在同一个分区里、连着 PDF → 抄它
    //   都没有 → 新页是普通页，不连 PDF
    // 例：看着论文的某一页时新建一个笔记本 → 笔记本和论文不在同一个分区 → 第一页是普通页，不弹出论文 PDF
    const cur = this.app.workspace.getActiveFile();
    const sameSection = cur && cur.parent && folder.parent && !folder.parent.isRoot() && (cur.parent === folder.parent || cur.parent.parent === folder.parent);
    const from = (cur && cur.parent === folder && this.bookInfo(cur) ? cur : null)
      || folder.children.find((f) => this.bookInfo(f))
      || (sameSection && this.bookInfo(cur) ? cur : null);
    let text = '';
    if (from) {
      const fm = this.app.metadataCache.getFileCache(from).frontmatter;
      text = `---\n原书: "${String(fm['原书']).replace(/"/g, '\\"')}"\n页码: ${fm['页码'] != null ? fm['页码'] : ''}\n---\n`;
    }
    const file = await this.app.vault.create(normalizePath(`${folder.path}/${name}.md`), text);
    // 等 Obsidian 读到新页里的属性再打开（最多等 1 秒）：没读到时打开，会当成不连着 PDF，把左边 PDF 关掉
    for (let i = 0; from && i < 20 && !this.bookInfo(file); i++) await new Promise((r) => setTimeout(r, 50));
    await this.openPage(file, true);
  }

  // 插件启动后把所有笔记本查一遍：
  //   笔记本文件夹里直接放着页、同时又有分区（左栏多出一行和笔记本同名的分区）→ 这些页搬进一个和笔记本同名的真分区，排在最前面（convertToSectionNamed）
  async checkAllLoose() {
    for (const nb of this.shownNotebooks()) {
      await this.fixNbLoose(nb);
    }
  }

  // 在 notebook 这个笔记本里新建一个分区：先在左栏笔记本下面出现一个输入框（askSectionName），打名字按回车才建
  //   按 Esc、名字是空的 → 什么都不建，返回 null
  //   建了 → 打开它（不建页）；quiet 为真时不打开；返回这个分区
  //   笔记本文件夹里直接放着页吗（左栏显示成一个和笔记本同名的分区）？
  //     有 → 这些页全部搬进新分区（convertToSectionNamed）；同名的那一行分区就没了
  //     没有 → 新分区是空的
  // 例：右键笔记本"面试"→ 新建分区 → 左栏"面试"下面多一行输入框 → 打"八股文"回车 → 有了 面试/八股文
  async addSection(notebook, quiet) {
    const name = await this.askSectionName(notebook);
    if (!name) return null;
    let sec;
    if (this.nbLoose(notebook).length) sec = await this.convertToSectionNamed(notebook, name, false);
    else {
      const path = normalizePath(`${notebook.path}/${name}`);
      await this.app.vault.createFolder(path);
      sec = this.app.vault.getAbstractFileByPath(path);
    }
    if (!quiet) await this.openSection(sec);
    else { this.setCurrent(sec); this.refresh(); }
    return sec;
  }

  // ---------- 原地起名：新建分区时，先在要放的地方出现一个输入框，起好名字才建 ----------
  // askNameInline 在 host 这个元素里（before 前面；before 是 null → 最后）放一行输入框，样子用 cls（像左栏的分区行、像标签栏的标签）
  //   打名字按回车（或者点别的地方）→ 返回名字；按 Esc、名字是空的 → 返回 null
  //   打中文时按回车是选字（输入法还没上屏），不算
  //   名字里不能有 \ / : * ? " < > |（文件夹名不能用）→ 这些字自动去掉
  //   parentPath 里已经有同名的 → 按回车时框变红、提示一句，接着改；点别的地方 → 提示一句，不建
  //   输入框被左栏、标签栏重画冲掉了 → 当成按了 Esc
  //   isTaken：可选，自己判断名字有没有被占（书架、库不是文件夹，按名字比）；给了它就不看 parentPath
  // 例：askNameInline({ host: 左栏"面试"下面那一块, cls: 'onl-sec', parentPath: '笔记本/面试', word: '分区' }) → 打"八股文"回车 → '八股文'
  askNameInline({ host, before, cls, parentPath, word, pill, isTaken }) {
    return new Promise((resolve) => {
      const row = createDiv(`${cls} onl-inline-new`);
      if (pill) row.createSpan('onl-pill').style.background = pill;
      const input = row.createEl('input', { type: 'text', cls: 'onl-inline-input', attr: { 'aria-label': `${word}名字` } });
      host.insertBefore(row, before || null);
      let done = false;
      const watch = window.setInterval(() => { if (!row.isConnected) finish(null); }, 300);
      const finish = (v) => { if (done) return; done = true; window.clearInterval(watch); row.remove(); resolve(v); };
      const clean = () => input.value.trim().replace(/[\\/:*?"<>|]/g, '');
      // 同一个文件夹里有没有同名的：大小写不同也算（Mac 的文件系统不分大小写，"abc"和"ABC"建不出两个）
      const taken = isTaken || ((v) => {
        const dir = this.app.vault.getAbstractFileByPath(parentPath === '/' || !parentPath ? '/' : parentPath);
        return !!dir && !!dir.children && dir.children.some((c) => c.name.toLowerCase() === v.toLowerCase());
      });
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Escape') { e.preventDefault(); finish(null); return; }
        if (e.key !== 'Enter') { input.removeClass('is-taken'); return; }
        e.preventDefault();
        const v = clean();
        if (!v) { finish(null); return; }
        if (taken(v)) { input.addClass('is-taken'); new Notice(`已经有叫"${v}"的${word}了，换一个名字`); return; }
        finish(v);
      });
      input.addEventListener('blur', () => window.setTimeout(() => {
        if (done || row.ownerDocument.activeElement === input) return;
        const v = clean();
        if (v && taken(v)) new Notice(`已经有叫"${v}"的${word}了，这次没建`);
        finish(v && !taken(v) ? v : null);
      }, 0));
      row.scrollIntoView({ block: 'nearest' });
      input.focus();
    });
  }

  // 没有地方放原地输入框（左栏没开、这个笔记本不在左栏现在这一栏里）→ 退回弹窗问名字；关掉弹窗 = 不建
  askNameModal(title) {
    return new Promise((resolve) => {
      const m = new NameModal(this.app, title, '', (v) => resolve(v));
      const close = m.onClose.bind(m);
      m.onClose = () => { close(); window.setTimeout(() => resolve(null), 0); };
      m.open();
    });
  }

  // 新分区叫什么：在左栏 notebook 那一组最下面（分区行的后面）放输入框；笔记本是收起的 → 先展开
  askSectionName(notebook) {
    this.refresh();
    let host = null;
    this.app.workspace.getLeavesOfType(NAV_VIEW).forEach((l) => {
      const g = l.view.contentEl.querySelector(`.onl-group[data-path="${CSS.escape(notebook.path)}"]`);
      if (g && !host) {
        if (this.nbCollapsed(notebook)) { this.settings.collapsed[notebook.path] = false; this.save(); g.removeClass('is-collapsed'); }
        host = g.querySelector('.onl-secs-inner');
      }
    });
    if (!host) return this.askNameModal(`在"${notebook.name}"里新建分区`);
    return this.askNameInline({ host, cls: 'onl-sec', parentPath: notebook.path, word: '分区', pill: PALETTE[Object.keys(this.settings.colors).length % PALETTE.length].pill });
  }

  // 新建一个笔记本；左栏正在资源库或你新建的库 → 新的笔记本也放在那个库
  // place：可选，建好文件夹以后、打开之前调一下（传入新笔记本），用来把它放到某个书架上（见 addNotebookOnShelf）
  // tab：可选，新笔记本放在哪个库；不给就是左栏现在这个库
  // shelf：可选，放到哪个书架上（输入框出现在这个书架那一行的下面）
  // 名字：和新建分区一样，先在左栏原地出现一个输入框（不预先填名字），打名字按回车才建；按 Esc → 什么都不建；撞名 → 提示，接着改
  //   输入框放在哪：给了 shelf → 那个书架那一行下面；没给 → 不在书架上的那些笔记本的最后
  // 起好笔记本名字以后，接着在左栏它下面原地问第一个分区的名字（addSection）；按 Esc → 笔记本里先什么都没有
  async addNotebook(place, tab, shelf) {
    const r = this.root();
    if (!r) return;
    const t = tab || this.navTab();
    this.setNavMode(t);
    this.refresh();
    let host = null, before = null;
    this.app.workspace.getLeavesOfType(NAV_VIEW).forEach((l) => {
      if (host) return;
      const box = l.view.contentEl;
      const head = shelf && box.querySelector(`.onl-shelf-head[data-shelf="${CSS.escape(shelf.id)}"]`);
      if (head) { host = head.parentElement; before = head.nextSibling; return; }
      if (!shelf) { host = box; before = null; }
    });
    const name = host
      ? await this.askNameInline({ host, before, cls: 'onl-nb', parentPath: r.path, word: '笔记本' })
      : await this.askNameModal('新建笔记本');
    if (!name) return;
    const path = normalizePath((r.path === '/' ? '' : r.path + '/') + this.freeName(r.path === '/' ? '' : r.path, name, ''));
    await this.app.vault.createFolder(path);
    const nb = this.app.vault.getAbstractFileByPath(path);
    if (t !== 'notes') this.settings.library[path] = t === 'library' ? true : t;
    if (place) place(nb);
    await this.save();
    this.refresh();
    // 分区那一步按了 Esc：笔记本是空的 → 记下它（freshNb）：接着新建的笔记放进这个新笔记本；你点开别的分区、别的页 → 不记了（setCurrent）
    if (!(await this.addSection(nb))) this.freshNb = nb;
  }

  // 改名：弹窗里改好按回车
  //   同一个文件夹里已经有这个名字（大小写不同也算，Mac 的文件系统不分大小写）→ 不改，提示"已经有叫…的子文件夹了"，改名框重新弹出来，里面是你刚打的名字
  // 例：分区里有子文件夹"乙"，把子文件夹"丙"改成"乙" → 提示"这里已经有叫"乙"的子文件夹了，换个名字"，改名框里是"乙"
  rename(item, value) {
    const isFile = item instanceof TFile;
    const word = isFile ? '页' : this.isSub(item) ? '分组' : item.parent === this.root() ? '笔记本' : '分区';
    new NameModal(this.app, '重命名', value || (isFile ? item.basename : item.name), async (name) => {
      const parent = item.parent.path === '/' ? '' : item.parent.path + '/';
      const path = normalizePath(parent + name + (isFile ? '.' + item.extension : ''));
      if (path === item.path) return;
      const clash = item.parent.children.find((c) => c !== item && c.name.toLowerCase() === path.split('/').pop().toLowerCase());
      if (clash) { new Notice(`这里已经有叫"${name}"的${word}了，换个名字`); this.rename(item, name); return; }
      await this.app.fileManager.renameFile(item, path);
    }).open();
  }

  // 删除页、子文件夹、分区、笔记本：不问，右上角提示一句"已删除"名字""，2 秒后消失
  //   item 是笔记本文件夹、what 是"分区"（右键笔记本文件夹自己那个分区 → 删除分区）→ 删的是笔记本文件夹里直接放着的页（nbLoose），不删笔记本
  //   删之前：删的东西里有你正开着的那一页 → 先换一页开着（nextAfterRemove），正文不会变成 Obsidian 的空标签页
  //   删的时候：照 Obsidian 设置里的"删除文件"处理（系统废纸篓 / 笔记库的 .trash 文件夹 / 永久删除）
  // 例：正开着子文件夹"甲"里的"第二页"，右键它删除 → 正文换成"第三页"，右上角"已删除"第二页""
  // 右键菜单里的"删除…"：删的是笔记本、分区、分组，里面有页 → 先问一句，写明里面有多少页、删到哪里去；里面没有页，或者删的是一页 → 直接删
  // 例：右键"面经"删除笔记本 → "面经"里有 12 页，一起移到废纸篓？
  askRemove(item, what) {
    const count = (f) => (f instanceof TFile ? (/^(md|pdf)$/i.test(f.extension) ? 1 : 0) : f.children.reduce((n, c) => n + count(c), 0));
    const own = this.isNotebookItself(item) && what === '分区';
    const n = item instanceof TFile ? 0 : own ? this.nbLoose(item).length : count(item);
    if (!n) { this.remove(item, what); return; }
    const to = this.app.vault.getConfig('trashOption');
    const ask = to === 'none' ? '一起永久删除？删了找不回来' : to === 'local' ? '一起移到笔记库的 .trash 文件夹？' : '一起移到废纸篓？';
    new ConfirmModal(this.app, `"${item.name}"里有 ${n} 页，${ask}`, () => this.remove(item, what)).open();
  }

  async remove(item, what) {
    const items = this.isNotebookItself(item) && what === '分区' ? this.nbLoose(item) : [item];
    if (!items.length) return;
    const name = items.length === 1 ? items[0].name.replace(/\.md$/, '') : `${items.length} 页`;
    await this.trashItems(items, `已删除"${name}"`);
  }

  // 把 items（文件或文件夹，都在笔记库里）删掉：remove 和多选删除页都走这里；msg 是右上角那句话
  //   照 Obsidian 设置里的"删除文件"处理（fileManager.trashFile）：系统废纸篓 → 放进系统废纸篓；.trash 文件夹 → 放进笔记库的 .trash；永久删除 → 删掉
  async trashItems(items, msg) {
    const active = this.app.workspace.getActiveFile();
    const wasOpen = active && items.some((it) => active === it || active.path.startsWith(it.path + '/'));
    // 正文盖着空白页（emptyHolder：点进了一页都没有的子文件夹或分区），要删的就是它（或者它所在的分区）→ 也算"正开着"
    //   为什么：空白页底下开着的那一页可能在别的笔记本（比如刚把这个子文件夹里最后一页移走），
    //   以前只看底下那一页 → 不换；删完空白页拿掉，露出那一页 → 看着像跳到了别的笔记本
    const eh = this.emptyHolder;
    const blankGone = !wasOpen && eh && items.some((it) => eh === it || eh.path.startsWith(it.path + '/'));
    // 先换一页开着；没有别的页能换 → blank 是删完要显示空白页的那个文件夹
    const blank = wasOpen ? await this.nextAfterRemove(items, active) : blankGone ? await this.nextAfterRemove(items, eh) : null;
    // 删的是正开着的页、又没有别的页能换（blank）→ 先把正文那个窗口换成空标签页，再删
    //   不先换：Obsidian 发现开着的文件被删，会关掉这个窗口、另开一个空标签页，插件记着的还是关掉的那个窗口，空白页盖不上去
    if (blank && wasOpen) {
      const leaf = this.pairValid() ? this.pair.noteLeaf : this.mainLeaf();
      if (leaf) await leaf.setViewState({ type: 'empty' });
    }
    for (const it of items) await this.app.fileManager.trashFile(it);
    // 放进系统废纸篓时，Obsidian 要过一会儿才发现文件没了 → 等到库里找不到这些文件（最多 3 秒），再刷新、盖空白页
    //   不等：右栏还列着刚删的页，删掉子文件夹里最后一页时也不会盖上空白页
    for (let i = 0; i < 30 && items.some((it) => this.app.vault.getAbstractFileByPath(it.path)); i++) await new Promise((r) => setTimeout(r, 100));
    this.refresh();
    // 删的是正开着的、又没有别的页能换 → 正文是空白页
    if (blank) await this.openHolder(blank);
    new Notice(msg, 2000);
  }

  // 把 items（子文件夹、分区文件夹）移走或合并走之前调用：run 是真正移动的那一步
  //   items 里有你正开着的那一页、或者正文盖着的空白页（emptyHolder）在 items 里 → 和删除一样，先换到旁边的（nextAfterRemove），移完再打开要显示空白页的那个
  //   都没有 → 只做 run
  // 为什么：移走正开着的子文件夹时，正文会跟着那一页到别的笔记本，左栏、右栏却还停在原来的分区，三处对不上
  // 例：分区 A1 里有子文件夹 a甲（开着 a甲 里的 p1）、a乙；把 a甲 拖到别的笔记本的分区 B1 → 先打开 a乙，再移；正文、左栏、右栏都在 A1/a乙
  async leaveFirst(items, run) {
    const active = this.app.workspace.getActiveFile();
    const eh = this.emptyHolder;
    const under = (x) => x && items.some((it) => x === it || x.path.startsWith(it.path + '/'));
    let blank = null;
    if (under(active)) blank = await this.nextAfterRemove(items, active);
    else if (under(eh)) blank = await this.nextAfterRemove(items, eh);
    const r = await run();
    this.refresh();
    if (blank) await this.openHolder(blank);
    return r;
  }

  // 删掉的东西里有你正开着的那一页（active）时，先换一页开着；在 trashItems 里、真正删之前调用
  //   删的是页 → 右栏里它下面那一页（下面没有就上面那一页）；这个文件夹里不剩页了 → 返回这个文件夹，删完显示空白页
  //   删的是分区里的子文件夹 → 旁边有页的那个（后面没有就前面）；分区里一页都不剩 → 返回分区，删完显示空白页
  //   删的是分区 → 同一个笔记本里旁边的分区；一个都不剩 → 不换
  //   删的是笔记本 → 同一个库里旁边的笔记本，打开它的第一个分区；一个都不剩 → 不换
  //   换好了、或者不换 → 返回 null
  //   active 也可以是正文上盖着空白页的那个文件夹（emptyHolder）：照样按它在哪儿找旁边的
  async nextAfterRemove(items, active) {
    const gone = (f) => items.some((it) => f === it || f.path.startsWith(it.path + '/'));
    const it = items.find((x) => active === x || active.path.startsWith(x.path + '/'));
    const pick = (list, cur) => { const i = list.indexOf(cur); return list.slice(i + 1).find((x) => !gone(x)) || list.slice(0, Math.max(i, 0)).reverse().find((x) => !gone(x)) || null; };
    if (it instanceof TFile) {
      const sec = this.sectionOf(it) || it.parent;
      const next = pick(this.pagesUnder(sec), it);
      if (next) { await this.openPage(next); return null; }
      return sec;
    }
    // 换到的那个分区一页都没有 → 现在不开，返回它：删完（或移完）再打开它，显示空白页
    //   为什么不现在开：正开着的那一页马上要被删掉，现在盖上的空白页，删完会跟着那个窗口一起变成 Obsidian 的空标签页
    const go = async (holder) => { if (!holder) return null; if (this.shownPages(holder).length) { await this.openHolder(holder); return null; } return holder; };
    if (it instanceof TFolder && it.parent === this.root() && this.notebooks().includes(it)) {
      const tab = this.navTabOf(it);
      const next = pick(this.shownNotebooks().filter((n) => n === it || this.navTabOf(n) === tab), it);
      const first = next && this.shownSections(next)[0];
      return first ? go(this.holderFor(first)) : null;
    }
    if (this.isSub(it)) {
      const next = pick(this.pageFolders(it.parent), it);
      return next ? go(next) : it.parent;
    }
    if (this.isSection(it) && !this.isNotebookItself(it)) {
      const next = pick(this.shownSections(it.parent), it);
      return next ? go(this.holderFor(next)) : null;
    }
    return null;
  }


  // ---------- 移动、排序、复制 ----------

  // 把 item（一页 TFile，或者一个分区/笔记本 TFolder）移进 target 这个文件夹
  // 返回移动后的新路径；没有移动（已经在里面、或者想把文件夹移进它自己里面）返回 null
  // 例：moveInto(大萨.md, 笔记本/测试/新分区 1) → 文件变成 笔记本/测试/新分区 1/大萨.md
  //     目标里已经有同名的 → 自动改成 "大萨 2"
  async moveInto(item, target) {
    if (item.parent === target) return null;
    const isFile = item instanceof TFile;
    if (!isFile && (target === item || target.path.startsWith(item.path + '/'))) return null;
    const ext = isFile ? '.' + item.extension : '';
    const name = this.freeName(target.path, isFile ? item.basename : item.name, ext);
    const prefix = target.path === '/' ? '' : target.path + '/';
    const newPath = normalizePath(prefix + name + ext);
    await this.app.fileManager.renameFile(item, newPath);
    this.refresh();
    return newPath;
  }

  // 把分区里的子文件夹 sub移进分区 to；正开着它里面的页 → 先换到旁边（leaveFirst）
  async moveSubTo(sub, to) { await this.leaveFirst([sub], () => this.moveInto(sub, to)); }

  // 页要放进 folder 时，实际放进哪个文件夹（新建页、拖页、移动页都先问它）
  //   folder 是笔记本、笔记本里已经有分区（不是导入的书）→ 这个笔记本里选中的分区；没选过 → 第一个分区
  //   （上一步得到的）是分区，它的页全在同一个子文件夹里 → 那个子文件夹（和别的页放在一起）
  //   别的情况 → folder 自己
  // 例：把一页拖到左栏"2026面试准备"上，它的页都在"项目"里 → 放进"项目"
  // 例：拖到"napkin数学"上（里面有好几个子文件夹）→ 直接放在"napkin数学"里，右栏列在最上面
  pageTarget(folder) {
    let f = folder;
    if (this.isNotebookItself(f) && !this.outlineOf(f) && this.ordered(f).length) {
      const cur = this.currentSection();
      f = cur && cur.parent === f ? cur : this.ordered(f)[0];
    }
    if (this.isSection(f) && !this.isNotebookItself(f)) { const list = this.pageFolders(f); if (list.length === 1) f = list[0]; }
    return f;
  }

  // 笔记本 nb 里既有分区、又直接放着页（左栏会多出一行和笔记本同名的分区）→ 把这些页搬走：
  //   笔记本里已经有一个和笔记本同名的分区 → 搬进这个分区（分区里有子文件夹 → 搬进它选中的子文件夹，见 pageTarget），不再新建
  //   没有 → 新建一个和笔记本同名的分区，搬进去，排在最前面
  //   谁调用：插件启动后（checkAllLoose）、分区移进一个笔记本以后（不用等下次启动）
  // 例：笔记本"Clippings"里有分区"Clippings"，它里面有子文件夹"你"；最外层又多了两篇剪藏 → 两篇都搬进"你"，不会多出分区"Clippings 2"
  async fixNbLoose(nb) {
    if (!nb || !this.isNotebookItself(nb) || !this.ordered(nb).length || !this.nbLoose(nb).length) return;
    const same = this.shownSections(nb).find((x) => x !== nb && x.name === nb.name);
    if (same) {
      const to = this.pageTarget(same);
      const loose = this.nbLoose(nb);
      for (const pg of loose) await this.moveInto(pg, to);
      new Notice(`笔记本"${nb.name}"里直接放着的 ${loose.length} 页已放进"${to.name}"`);
      this.refresh();
      return;
    }
    const folder = await this.convertToSectionNamed(nb, nb.name, true);
    new Notice(`笔记本"${nb.name}"里直接放着的页已搬进分区"${folder.name}"`);
  }

  // 库里新出现一个文件（别的插件新建的、比如网页剪藏存进来的文章；或者在 Obsidian 左边的文件列表里拖进来的）
  //   → 等 1.5 秒（等写文件的插件写完），再看它落在哪儿：
  //   落在笔记本最外层，这个笔记本里已经有分区（导入的书、论文不算）→ 放进去，放到哪儿和 fixNbLoose 一样：
  //     有和笔记本同名的分区 → 那个分区（有子文件夹 → 它选中的子文件夹）；没有 → 这个笔记本里选中的分区（pageTarget）
  //   别的情况（已经在最里面那一层、不是 .md 或 .pdf、Obsidian 还没打开完）→ 不动
  //   放好以后右上角提示一句放到了哪里
  // 例：笔记本"Clippings"里有分区"Clippings"，它里面上次选的子文件夹是"你"；网页剪藏把新文章存进 Clippings 文件夹
  //   → 1.5 秒后文章进了"你"，右上角"已把"…"放进"你""
  //   落在笔记库最外层的一篇空白笔记（新建那一刻是空的：新标签页上的"新建笔记"、⌘N、点了还不存在的 [[链接]]，Obsidian 默认都建在最外层）
  //     → 放进当前笔记本里你正在看的那一层：
  //       正文上是空白页 → 那个空的分区或子文件夹
  //       否则 → 左栏选中的分区（有子文件夹 → 它选中的子文件夹）
  //       都没有 → "未分类"笔记本（没有就新建一个，建在放笔记本的文件夹里）
  //     不放进去的话它不在任何笔记本里，左栏、右栏、插件的搜索都看不到它
  //     例：正在看"2026面试准备 › 项目"，在新标签页上点"新建笔记"、起名"手写代码-模型结构" → 1.5 秒后它出现在"项目"的页列表里
  //     别的程序存进最外层、建的时候就有内容的文件（Anki 同步、剪藏）→ 不动
  routeLooseSoon(f) {
    if (!this.app.workspace.layoutReady || !(f instanceof TFile) || !['md', 'pdf'].includes(f.extension)) return;
    const blankAtRoot = f.extension === 'md' && f.parent && f.parent.isRoot() && f.stat && f.stat.size === 0;
    window.setTimeout(() => (blankAtRoot ? this.routeRootNote(f) : this.routeLoose(f)), 1500);
  }
  // ── 专注模式：主窗口里只剩正在看的这一篇 ──
  // 进入：点文件标签那一行右端的斜箭头（topTools，鼠标移过去才出现），或者按快捷键（默认 ⌘⇧E，在插件设置"快捷键"里改）
  //   左栏、右栏收起来；最左边那一竖条图标、文件标签那一行、悬浮目录、状态栏、左右分屏里的另一篇都不显示（styles.css 的 body.onl-focus）
  //   窗口左上角的红黄绿按钮也藏起来
  // 鼠标移到窗口最上面 44 像素里 → 右上角浮出退出按钮，红黄绿按钮也出来；这一条空白处按住能拖动窗口
  //   刚进入时退出按钮先露 2.5 秒，让你知道它在哪
  // 退出：点那个按钮、按 Esc、再执行一次命令 → 左右栏回到进入之前的样子（原来开着的才打开）
  // 在专注模式里照样能用 ⌘F 搜索、⌘O 打开别的文件、点链接：打开以后还是只剩那一篇
  // settings.focusBack：进入之前左右栏开没开 { left, right }；开着专注模式时关掉 Obsidian → 下次打开时照它恢复左右栏，不会一直收着
  setupFocusMode() {
    const btn = document.body.createDiv({ cls: 'onl-focus-top' });
    const x = btn.createDiv({ cls: 'onl-focus-exit', attr: { 'aria-label': '退出专注模式' } });
    setIcon(x, 'minimize-2');
    x.onclick = () => this.setFocusMode(false);
    this.register(() => { btn.remove(); if (document.body.hasClass('onl-focus')) this.setFocusMode(false); });
    this.addCommand({ id: 'focus-mode', name: '专注模式（只显示当前文件）', hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 'e' }], callback: () => this.setFocusMode(!document.body.hasClass('onl-focus')) });
    this.registerDomEvent(document, 'mousemove', (e) => { if (document.body.hasClass('onl-focus')) this.focusPeek(e.clientY < 44); });
    this.registerDomEvent(document.documentElement, 'mouseleave', () => { if (document.body.hasClass('onl-focus')) this.focusPeek(false); });
    // 目录的"专注"（正文变空白，setRecite）也按 Esc 退出，规则一样；两个都开着 → 先让正文回来，再按一次才退出专注模式
    // Esc 退出；下面这些时候 Esc 是给别人的，不退出：正在用输入法、开着弹窗或菜单、正在出补全（打 # 出标签、打 [[ 出页名）、光标在输入框或页标题里
    //   弹窗、菜单、补全：Obsidian 比这里先收到 Esc，轮到这里时它们已经关掉了 → 看它们是不是刚刚（0.2 秒内）才没的（popGone）
    const POP = '.modal-container, .menu, .suggestion-container, .document-search-container, .onl-markpal';
    let popGone = 0;
    const watch = new MutationObserver((list) => { if (list.some((m) => [...m.removedNodes].some((n) => n instanceof Element && (n.matches(POP) || n.querySelector(POP))))) popGone = Date.now(); });
    watch.observe(document.body, { childList: true });
    this.register(() => watch.disconnect());
    this.registerDomEvent(document, 'keydown', (e) => {
      if (e.key !== 'Escape' || !(this.reciteOn || document.body.hasClass('onl-focus')) || e.isComposing || e.keyCode === 229) return;
      if (e.defaultPrevented || document.querySelector(POP) || Date.now() - popGone < 200) return;
      const a = document.activeElement;
      if (a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.closest('.inline-title'))) return;
      e.preventDefault(); e.stopPropagation();
      if (this.reciteOn) this.setRecite(false); else this.setFocusMode(false);
    }, true);
    const keep = () => this.focusKeep();
    this.registerEvent(this.app.workspace.on('active-leaf-change', keep));
    this.registerEvent(this.app.workspace.on('layout-change', keep));
    this.app.workspace.onLayoutReady(() => { if (this.settings.focusBack) this.focusRestore(); });
  }
  setFocusMode(on) {
    const body = document.body, ws = this.app.workspace;
    if (on === body.hasClass('onl-focus')) return;
    if (on) {
      this.settings.focusBack = { left: !ws.leftSplit.collapsed, right: !ws.rightSplit.collapsed };
      this.save();
      body.addClass('onl-focus');
      this.focusKeep();
      ws.leftSplit.collapse(); ws.rightSplit.collapse();
      this.focusPeek(true);
      window.clearTimeout(this._focusHint);
      this._focusHint = window.setTimeout(() => this.focusPeek(false), 2500);
    } else {
      window.clearTimeout(this._focusHint);
      body.removeClass('onl-focus', 'onl-focus-peek');
      this.focusLights(true);
      this.focusRestore();
      this.decorateAll();
    }
  }
  // 左右栏回到进入专注模式之前的样子
  focusRestore() {
    const b = this.settings.focusBack, ws = this.app.workspace;
    this.settings.focusBack = null;
    this.save();
    if (!b) return;
    if (b.left) ws.leftSplit.expand();
    if (b.right) ws.rightSplit.expand();
  }
  // 露出（on）或藏起最上面那一条里的退出按钮和红黄绿按钮；和现在一样就不动
  focusPeek(on) {
    if (document.body.hasClass('onl-focus-peek') !== on) document.body.toggleClass('onl-focus-peek', on);
    this.focusLights(on);
  }
  focusLights(on) {
    if (!Platform.isMacOS || this._lightsOn === on) return;
    this._lightsOn = on;
    try { window.electronWindow.setWindowButtonVisibility(on); } catch (e) { /* 老版本没有 */ }
  }
  // 正在看的那一篇所在的那一格标上 onl-focus-keep，styles.css 只显示它；换到分屏的另一边、打开新标签页 → 跟着换
  focusKeep() {
    if (!document.body.hasClass('onl-focus')) return;
    const leaf = this.mainLeaf(), box = leaf && leaf.containerEl && leaf.containerEl.closest('.workspace-tabs');
    document.querySelectorAll('.workspace-tabs.onl-focus-keep').forEach((x) => { if (x !== box) x.removeClass('onl-focus-keep'); });
    if (box) box.addClass('onl-focus-keep');
  }

  // Obsidian 新建笔记之前会问"建在哪个文件夹"（fileManager.getNewFileParent）：新标签页上的"新建笔记"、⌘N、点还不存在的 [[链接]] 都问
  //   它答的是笔记库最外层 → 换成 newNoteHolder 给的文件夹，笔记一开始就建在对的地方，不用建好再搬（搬家会打断你正在打的名字）
  //   它答的是别的文件夹（你在 Obsidian 设置里指定过新笔记放哪）、或者 newNoteHolder 给不出来 → 照它的
  setupNewNoteFolder() {
    const fm = this.app.fileManager, plugin = this, orig = fm.getNewFileParent;
    if (typeof orig !== 'function') return;
    const patched = function (...args) {
      const dir = orig.apply(this, args);
      try { if (dir && dir.isRoot && dir.isRoot()) return plugin.newNoteHolder() || dir; } catch (e) { console.warn('OneNote 布局：新笔记放哪没算出来', e); }
      return dir;
    };
    fm.getNewFileParent = patched;
    this.register(() => { if (fm.getNewFileParent === patched) fm.getNewFileParent = orig; });
  }
  // 新笔记该放进哪个文件夹：正文上是空白页 → 那个空的分区或子文件夹；否则 → 左栏选中的分区（有子文件夹 → 它选中的子文件夹）；都没有 → null
  newNoteHolder() {
    let to = null;
    // 刚建好、还没有分区的笔记本 → 就放进它
    if (this.freshNb && this.app.vault.getAbstractFileByPath(this.freshNb.path) === this.freshNb && !this.ordered(this.freshNb).length) return this.freshNb;
    if (this.emptyHolder && this.app.vault.getAbstractFileByPath(this.emptyHolder.path)) to = this.emptyHolder;
    if (!to) { const sec = this.currentSection(); if (sec) to = this.holderFor(sec); }
    return to ? this.pageTarget(to) : null;
  }
  // f 是不是 Obsidian 核心插件"日记"建的那一篇：它按名字在最外层找今天的日记，搬走了它就找不到，下次又建一篇 → 不搬
  isDailyNote(f) {
    try {
      const d = this.app.internalPlugins.getPluginById('daily-notes');
      if (!d || !d.enabled) return false;
      const fmt = (d.instance && d.instance.options && d.instance.options.format) || 'YYYY-MM-DD';
      return window.moment(f.path.replace(/\.md$/, ''), fmt, true).isValid();
    } catch (e) { return false; }
  }
  async routeRootNote(f) {
    if (!this.app.vault.getAbstractFileByPath(f.path) || !f.parent || !f.parent.isRoot() || this.staysPut(f) || this.isDailyNote(f)) return;
    // 你正在给笔记打名字（光标在某个窗口的标题里）→ 等你打完再搬：搬家会把标题重置，打了一半的名字就丢了
    const naming = [document].concat([...(this._barWins || [])].filter((w) => !w.closed).map((w) => w.document)).some((d) => d.activeElement && d.activeElement.closest && d.activeElement.closest('.inline-title, .view-header-title'));
    if (naming) { window.setTimeout(() => this.routeRootNote(f), 600); return; }
    let to = this.newNoteHolder();
    if (!to) {
      // "未分类"笔记本：放笔记本的文件夹（root）里的"未分类"，没有就建
      const r = this.root();
      if (!r) return;
      const path = normalizePath((r.path === '/' ? '' : r.path + '/') + '未分类');
      if (!this.app.vault.getAbstractFileByPath(path)) await this.app.vault.createFolder(path);
      to = this.app.vault.getAbstractFileByPath(path);
    }
    if (!(to instanceof TFolder)) return;
    to = this.pageTarget(to);
    if (f.parent === to) return;
    await this.moveInto(f, to);
    new Notice(`新建的"${f.basename}"已放进"${to.name}"`);
    this.refresh();
  }
  async routeLoose(f) {
    if (!this.app.vault.getAbstractFileByPath(f.path)) return;
    const dir = f.parent;
    if (!this.isSection(dir) || this.isBookPdf(f) || this.isBookPage(f) || this.staysPut(f)) return;
    let to = null;
    if (this.isNotebookItself(dir)) {
      if (this.outlineOf(dir) || !this.ordered(dir).length) return;
      const same = this.shownSections(dir).find((x) => x !== dir && x.name === dir.name);
      to = this.pageTarget(same || dir);
    }
    if (!to || to === dir) return;
    await this.moveInto(f, to);
    new Notice(`已把"${f.basename}"放进"${to.name}"`);
    this.refresh();
  }

  // 把一串页（pages）都移进 target 这个文件夹（分区、子文件夹或笔记本文件夹），一页一页移；已经在里面的跳过
  //   实际放进哪个文件夹先问 pageTarget（target 是有分区的笔记本、有子文件夹的分区时，放进选中的那个）
  // 移完以后你还留在原来的分区（或子文件夹），方便接着整理：
  //   移走的页里有你正打开着的那一页 → 正文换成原来那里紧挨着它的下一页（下面没有了就换成上一页）
  //   原来那里一页都不剩 → 正文不换，右栏显示原来那个空的分区（或子文件夹）
  //   移走的页里没有你正打开着的那一页 → 什么都不换
  // 移了不止一页时弹一个提示，说移了几页、移到了哪里
  async moveMany(pages, target) {
    target = this.pageTarget(target);
    const active = this.app.workspace.getActiveFile();
    const src = active && pages.includes(active) ? this.sectionOf(active) || active.parent : null;
    let next = null;
    if (src && src !== (this.isSub(target) ? target.parent : target)) {
      const list = this.pagesUnder(src);
      const at = list.indexOf(active);
      const rest = list.filter((pg) => !pages.includes(pg));
      next = rest.find((pg) => list.indexOf(pg) > at) || rest[rest.length - 1] || null;
    }
    let n = 0;
    for (const pg of pages) {
      if (pg.parent === target) continue;
      if (await this.moveInto(pg, target)) n++;
    }
    // 移走的有正开着的那一页（src 是它原来所在的分区）：
    //   移到同一个分区里的别处 → 还开着它
    //   原来的分区还剩别的页 → 打开它后面那一页（没有后面的 → 最后一页）
    //   原来的分区空了 → 正文显示"「X」里还没有页"（openHolder），不留着已经搬到别处的那一页
    if (src) {
      if (src === (this.isSub(target) ? target.parent : target)) { if (active.parent === target) this.setCurrent(target); }
      else if (next) await this.openPage(next);
      else await this.openHolder(src);
    }
    if (n > 1) new Notice(`已把 ${n} 页移到"${target.name}"`);
    this.refresh();
    return n;
  }

  // 新建一个分区，然后把 pages 都移进去
  // 新分区建在哪个笔记本：pages 第一页所在的笔记本；名字和新建分区一样，在左栏这个笔记本下面原地打（askSectionName），按 Esc → 什么都不做
  async moveToNewSection(pages) {
    const first = pages[0];
    const sec = first && this.sectionOf(first);
    if (!sec) return;
    const nb = this.notebookOf(sec);
    const name = await this.askSectionName(nb);
    if (!name) return;
    const path = normalizePath(`${nb.path}/${this.freeName(nb.path, name, '')}`);
    await this.app.vault.createFolder(path);
    const folder = this.app.vault.getAbstractFileByPath(path);
    await this.moveMany(pages, folder);
  }

  // 右键左栏里笔记本文件夹自己那个分区（和笔记本同名、放着笔记本里直接放着的页）→ "转成普通分区"
  // 这个分区不是一个单独的文件夹：在笔记本文件夹里建的文件夹会变成新分区而不是子文件夹，拖它就是拖整个笔记本，
  // 所以它的右键菜单里没有"重命名""移动"。转成普通分区以后就都有了。
  // 一步一步：
  //   1. 弹窗让你输入新分区的名字，默认填笔记本的名字
  //   2. 在笔记本文件夹里新建这个名字的文件夹（同名的已经有了 → 名字后面加" 2"）
  //   3. 把笔记本文件夹里直接放着的页（.md 和 .pdf，包括隐藏了的）一页一页移进去
  //   4. 原来那个分区的页顺序、颜色、排序方式、上次打开的页，都改记到新文件夹上
  //      子页层级和收起状态记在每一页的路径上，移动页的时候已经跟着改了
  //   5. 新分区排在这个笔记本所有分区的最前面，也就是原来那一行的位置；原来选中的是它 → 选中新分区
  // 例：笔记本"待总结"里直接放着"待总结.md""阅读.md" → 右键左栏的"待总结"分区 → "转成普通分区" → 输入"收件箱" →
  //     有了 笔记本/待总结/收件箱/待总结.md 和 笔记本/待总结/收件箱/阅读.md；
  //     左栏原来"待总结"分区那一行变成"收件箱"，颜色不变，右键它能移动到别的笔记本
  // 可选的 then：转完以后调用，传入新分区的文件夹；title：弹窗的标题
  convertToSection(nb, then, title) {
    new NameModal(this.app, title || '转成普通分区：新分区叫什么？', nb.name, async (name) => {
      const folder = await this.convertToSectionNamed(nb, name, true);
      new Notice(`已转成普通分区"${folder.name}"`);
      if (then) await then(folder);
    }).open();
  }

  // 不弹窗的"转成普通分区"：在笔记本 nb 里建一个叫 name 的分区，把笔记本文件夹里直接放着的页搬进去，返回这个分区
  //   搬哪些页：nbLoose(nb)（导入的书的原书 PDF、书页不搬）
  //   first 为 true → 新分区排在这个笔记本所有分区的最前面（原来那一行"和笔记本同名的分区"的位置）；false → 排在最后
  //   页顺序、颜色、排序方式、上次打开的页、"你正在看这个分区"都改记到新分区上
  async convertToSectionNamed(nb, name, first) {
    const st = this.settings;
    const path = normalizePath(`${nb.path}/${this.freeName(nb.path, name, '')}`);
    await this.app.vault.createFolder(path);
    const folder = this.app.vault.getAbstractFileByPath(path);
    const wasCurrent = st.currentSection === nb.path;
    for (const pg of this.nbLoose(nb)) await this.moveInto(pg, folder);
    for (const key of ['pageOrder', 'colors', 'sectionSort', 'lastPage']) {
      if (st[key][nb.path] === undefined) continue;
      st[key][path] = st[key][nb.path];
      delete st[key][nb.path];
    }
    const rest = (st.order[nb.path] || []).filter((x) => x !== path);
    st.order[nb.path] = first ? [path].concat(rest) : rest.concat([path]);
    if (wasCurrent) this.setCurrent(folder);
    await this.save();
    this.refresh();
    return folder;
  }

  // 笔记本 nb 文件夹里直接放着的页（.md、.pdf，隐藏了的也算），按右栏的顺序
  //   不算：导入的书、论文（笔记本里有 onl-outline.json）—— 这种笔记本最外层本来就放着原书 PDF 和书页，整个不动，返回空的
  nbLoose(nb) {
    if (this.outlineOf(nb)) return [];
    return this.pages(nb).filter((f) => !this.isBookPdf(f) && !this.isBookPage(f) && !this.staysPut(f));
  }

  // 插件自己从不挪的文件：Anki 同步程序（anki-craft 的 Anki同步软件/anki_obsidian_sync.py）的回收站 _回收站.md
  //   为什么：同步程序把 Anki 里删掉的卡片写进同步文件夹最外层的 _回收站.md，读卡片时跳过叫这个名字的文件；
  //   插件把它挪进分区以后，同步程序下次又在最外层新建一个，插件再挪就和已经挪过去的那个重名，
  //   新的只能改叫"_回收站 2.md"，同步程序不再跳过它，里面删掉的卡片会被当成新卡片加回 Anki
  staysPut(f) { return f && f.name === '_回收站.md'; }

  // ---------- 自动编号 ----------
  // 笔记本右键"自动编号"：分区编 1、2、3，子文件夹编 1.1、1.2，页编 1.1.1，子页再往下一级 1.1.1.1
  // 两种用法：
  //   显示编号（勾上、取消）：文件名不动，只在左栏、右栏显示时加上编号；调整顺序后编号跟着变
  //   把编号写进名字：点一次，把现在算出来的编号真的改进文件夹名和文件名

  // 名字前面原来的编号去掉：数字和点、后面跟空格的那一段
  //   例："2.1 均值" → "均值"；"2 基本概率" → "基本概率"；"2026项目-新" → 不变（数字后面没有空格）
  stripNumber(name) {
    return name.replace(/^\s*\d+(?:\.\d+)*\.?\s+/, '') || name;
  }

  // 笔记本 nb 里每个分区、子文件夹、页该编的号；返回 Map：路径 → 编号，比如 "2"、"2.1"、"2.1.1"
  // 按左栏、右栏显示的顺序编；隐藏了的不编，也不占号
  //   笔记本文件夹自己那个分区（导入的书放整本 PDF 的那个）不编号
  //   叫"总述"的子文件夹（去掉原来的编号后叫"总述"，比如"2.0 总述"）编 N.0，不占后面的号
  //   分区里直接放着的页：分区里还有几个放着页的子文件夹 → 按 N.0 往下编；没有 → 按 N 往下编
  //   页的名字（去掉原来的编号后）和所在子文件夹或分区一样、并且这一页没有子页 → 用子文件夹或分区的号，不占页的号
  //     例：子文件夹"2.1 均值"里的页"均值" → 编 2.1（不是 2.1.1）；后面的页"算术均值"编 2.1.1
  numbersOf(nb) {
    const out = new Map();
    const strip = (x) => this.stripNumber(x instanceof TFile ? x.basename : x.name);
    // folder（分区或子文件夹）里的页，编在 prefix 后面；sec 是它所在的分区
    const numberPages = (folder, prefix, sec) => {
      const pages = this.shownPages(folder);
      const levels = this.pageLevels(folder, pages);
      const counters = [0, 0, 0];
      const parents = [prefix, prefix, prefix]; // 第 L 级的页编在 parents[L] 后面
      pages.forEach((pg, i) => {
        const lv = levels.get(pg.path) || 0;
        const hasKids = i + 1 < pages.length && (levels.get(pages[i + 1].path) || 0) > lv;
        let num;
        if (lv === 0 && !hasKids && (strip(pg) === strip(folder) || strip(pg) === strip(sec))) num = strip(pg) === strip(folder) ? prefix : out.get(sec.path);
        else {
          num = `${parents[lv]}.${++counters[lv]}`;
          for (let d = lv + 1; d < 3; d++) { counters[d] = 0; parents[d] = num; }
        }
        out.set(pg.path, num);
      });
    };
    let n = 0;
    for (const sec of this.shownSections(nb)) {
      if (this.isNotebookItself(sec)) continue;
      const sn = String(++n);
      out.set(sec.path, sn);
      const folders = this.pageFolders(sec), subs = folders.filter((x) => x !== sec);
      // 分区里的页全在一个子文件夹里 → 直接按 N 往下编
      if (subs.length === 1 && folders.length === 1 && !this.outlineEntry(subs[0])) { numberPages(subs[0], sn, sec); continue; }
      numberPages(sec, subs.length ? `${sn}.0` : sn, sec);
      let m = 0;
      for (const sub of subs) {
        const num = strip(sub) === '总述' ? `${sn}.0` : `${sn}.${++m}`;
        out.set(sub.path, num);
        numberPages(sub, num, sec);
      }
    }
    return out;
  }

  // item（分区、子文件夹，或者页）在左栏、右栏里显示的名字
  //   它所在的笔记本勾了"显示编号"→ 编号 + 空格 + 去掉原来编号的名字，比如 "2.1 均值"
  //   没勾 → 原来的名字（页不带 .md）
  displayName(item) {
    const raw = item instanceof TFile ? item.basename : item.name;
    const sec = item instanceof TFile ? this.sectionOf(item) : this.isSub(item) ? item.parent : item;
    const nb = sec && this.notebookOf(sec);
    if (!nb || !this.settings.autoNumber[nb.path]) return raw;
    if (!this._numbers || this._numbers.nb !== nb) this._numbers = { nb, map: this.numbersOf(nb) };
    const num = this._numbers.map.get(item.path);
    return num ? `${num} ${this.stripNumber(raw)}` : raw;
  }

  // 笔记本 nb 的"把编号写进名字"：先弹窗确认，再把每一页、每个子文件夹、每个分区改名成"编号 名字"
  // 先改页、再改子文件夹、最后改分区：改文件夹名会让里面所有东西的路径变掉，从最里面往外改不会乱
  // 名字已经是这样的跳过；改出来的名字被占用时自动加编号（"2.1 均值 2"）
  renameByNumbers(nb) {
    const map = this.numbersOf(nb);
    const items = [];
    for (const sec of this.shownSections(nb)) {
      if (this.isNotebookItself(sec)) continue;
      for (const sub of this.shownSubs(sec)) items.push(...this.shownPages(sub).map((pg) => [pg, 0]), [sub, 1]);
      items.push(...this.shownPages(sec).map((pg) => [pg, 0]));
      items.push([sec, 2]);
    }
    items.sort((a, b) => a[1] - b[1]);
    const plan = items.map(([it]) => {
      const raw = it instanceof TFile ? it.basename : it.name;
      return { it, name: `${map.get(it.path)} ${this.stripNumber(raw)}`, raw };
    }).filter((x) => map.has(x.it.path) && x.name !== x.raw);
    if (!plan.length) { new Notice('名字已经都带着这些编号了'); return; }
    new ConfirmModal(this.app, `把编号写进"${nb.name}"里 ${plan.length} 个分区、分组和页的名字？（例："${plan[0].raw}" → "${plan[0].name}"）`, async () => {
      for (const { it, name } of plan) {
        const isFile = it instanceof TFile;
        const ext = isFile ? '.' + it.extension : '';
        const parent = it.parent.path === '/' ? '' : it.parent.path + '/';
        const free = this.freeName(it.parent.path, safeName(name), ext);
        if (free + ext !== it.name) await this.app.fileManager.renameFile(it, normalizePath(parent + free + ext));
      }
      new Notice(`已改好 ${plan.length} 个名字`);
      this.refresh();
    }, '改名').open();
  }

  // 右键菜单里的"自动编号"二级菜单（笔记本、分区的右键菜单都有，管的是整个笔记本 nb）
  addNumberMenu(m, evt, nb) {
    this.addSubmenu(m, '自动编号', 'list-ordered', evt, (sub) => {
      sub.addItem((i) => i.setTitle('显示编号').setChecked(!!this.settings.autoNumber[nb.path]).onClick(() => {
        if (this.settings.autoNumber[nb.path]) delete this.settings.autoNumber[nb.path];
        else this.settings.autoNumber[nb.path] = true;
        this.save();
        this.refresh();
      }));
      sub.addItem((i) => i.setTitle('把编号写进名字…').onClick(() => this.renameByNumbers(nb)));
    });
  }

  // ---------- 子页 ----------
  // 和 OneNote 一样：子页不是放进父页里面，文件还是平放在同一个文件夹里，只是在右栏里往右缩进一格，排在父页下面
  // 缩进几级记在 settings.pageLevel 里（最多 2 级）；父页就是"上面离它最近、缩进比它少一级的那一页"

  // folder（分区或子文件夹）里的页 pages（按右栏的顺序）各缩进几级；返回 Map：页文件路径 → 0、1 或 2
  // 不是"手动排序"时都是 0：按名称、按创建时间排时页的先后会变，父页和子页就对不上了
  // 记的级别对不上时（比如父页被删了、或者被拖走了）→ 每一页最多比它上面那一页多缩进一级；第一页总是 0
  //   例：记的是 A 0、B 1、C 2，A 被删了 → B 变成 0（第一页），C 变成 1
  pageLevels(folder, pages) {
    const out = new Map();
    const manual = this.sortOf(folder) === 'manual';
    let prev = -1;
    for (const pg of pages) {
      const lv = manual ? Math.max(0, Math.min(this.settings.pageLevel[pg.path] || 0, prev + 1, 2)) : 0;
      out.set(pg.path, lv);
      prev = lv;
    }
    return out;
  }

  // page 和它所有的子页：page 下面紧跟着的、缩进比它多的那些页（遇到缩进和它一样或更少的就停）
  //   例：A 0、B 1、C 2、D 1、E 0 → A 的是 [A、B、C、D]，B 的是 [B、C]
  pageBlock(pages, levels, page) {
    const i = pages.indexOf(page);
    const lv = levels.get(page.path);
    const out = [page];
    for (let j = i + 1; j < pages.length && levels.get(pages[j].path) > lv; j++) out.push(pages[j]);
    return out;
  }

  // page 不能"设为子页"（delta = 1）或"提升一级"（delta = -1）的原因；能 → 返回空字符串（右键菜单里做不到时灰着显示这个原因）
  shiftReason(page, delta) {
    if (this.canShiftPage(page, delta)) return '';
    const pages = this.shownPages(page.parent);
    const levels = this.pageLevels(page.parent, pages);
    const i = pages.indexOf(page);
    if (delta < 0) return '已经在最外一层';
    if (i <= 0) return '它是第一页，上面没有页';
    if (levels.get(page.path) > levels.get(pages[i - 1].path)) return '已经是上面那一页的子页';
    return '最多缩进两级';
  }

  // page 能不能"设为子页"（delta = 1）或"提升一级"（delta = -1）？能 → 返回 true
  //   设为子页：它不是第一页；它的缩进不比上面那一页多（多了的话已经是那一页的子页了）；它和它的子页里最深的那一页再缩一级也不超过 2
  //   提升一级：它现在缩进了至少一级
  canShiftPage(page, delta) {
    const folder = page.parent;
    const pages = this.shownPages(folder);
    const levels = this.pageLevels(folder, pages);
    const i = pages.indexOf(page);
    const lv = levels.get(page.path);
    if (delta < 0) return lv > 0;
    if (i <= 0 || lv > levels.get(pages[i - 1].path)) return false;
    return Math.max(...this.pageBlock(pages, levels, page).map((pg) => levels.get(pg.path))) < 2;
  }

  // 把 page 连同它的子页一起往右缩一级（delta = 1，"设为子页"）或往左退一级（delta = -1，"提升一级"）
  // 按时间顺序：
  //   1. 这个文件夹不是"手动排序"→ 先换成手动排序，并把右栏现在的顺序记下来（不然子页会被排乱）
  //   2. 把这个文件夹里每一页现在的缩进记进 settings.pageLevel（把对不上的级别改成实际显示的级别）
  //   3. page 和它的子页的缩进都加上 delta
  // 例：A 0、B 0、C 1（C 是 B 的子页）→ 对 B 设为子页 → A 0、B 1、C 2（B 成了 A 的子页，C 还是 B 的子页）
  shiftPage(page, delta) {
    if (!this.canShiftPage(page, delta)) return;
    const folder = page.parent;
    if (this.sortOf(folder) !== 'manual') {
      this.settings.pageOrder[folder.path] = this.pages(folder).map((f) => f.path);
      this.settings.sectionSort[folder.path] = 'manual';
    }
    const pages = this.shownPages(folder);
    const levels = this.pageLevels(folder, pages);
    for (const pg of pages) this.setPageLevel(pg, levels.get(pg.path));
    for (const pg of this.pageBlock(pages, levels, page)) this.setPageLevel(pg, levels.get(pg.path) + delta);
    this.save();
    this.refresh();
  }

  // 在右栏里拖页时，放下的位置和缩进由 PagesView 算好，这里照做：
  // items（拖的页，第一页是最上面那一页，后面是它的子页或者一起多选的页）放到 target 的前面或后面（after），
  // 第一页缩进 lvl 级，其余的页保持和第一页原来的相对缩进
  //   例：拖"B（0 级）和它的子页 C（1 级）"，lvl 是 1 → B 变成 1 级、C 变成 2 级
  // target 是 items 里的第一页自己（原地左右拖）→ 不挪位置，只改缩进
  dropPages(folder, items, target, after, lvl) {
    if (this.sortOf(folder) !== 'manual') {
      this.settings.pageOrder[folder.path] = this.pages(folder).map((f) => f.path);
      this.settings.sectionSort[folder.path] = 'manual';
    }
    const pages = this.shownPages(folder);
    const levels = this.pageLevels(folder, pages);
    for (const pg of pages) this.setPageLevel(pg, levels.get(pg.path));
    const base = levels.get(items[0].path) || 0;
    for (const pg of items) this.setPageLevel(pg, Math.min(2, lvl + (levels.get(pg.path) || 0) - base));
    if (target === items[0]) { this.save(); this.refresh(); return; }
    this.reorderPages(folder, items, target, after);
  }

  setPageLevel(page, lv) {
    if (lv > 0) this.settings.pageLevel[page.path] = lv;
    else delete this.settings.pageLevel[page.path];
  }

  // 收起或展开 page 的子页（右栏里父页前面的箭头）
  togglePageFold(page) {
    if (this.settings.pageFold[page.path]) delete this.settings.pageFold[page.path];
    else this.settings.pageFold[page.path] = true;
    this.save();
    this.refresh();
  }

  // 在 parent 下面的笔记本或分区之间调整顺序：把 dragged 放到 target 的前面（after 为 false）或后面（after 为 true）
  // target 为 null 表示放到最前面
  reorderFolders(parent, dragged, target, after) {
    const list = this.ordered(parent).map((f) => f.path).filter((p) => p !== dragged.path);
    let idx = target ? list.indexOf(target.path) : 0;
    if (target && after) idx += 1;
    if (idx < 0) idx = list.length;
    list.splice(idx, 0, dragged.path);
    this.settings.order[parent.path] = list;
    this.save();
    this.refresh();
  }

  // 在一个分区（或子文件夹）folder 里调整页的顺序，规则同上；调过一次以后这里的排序自动换成"手动排序"
  // dragged 可以是一页，也可以是一串页（多选后拖动）：这几页按它们原来的先后顺序，一起放到 target 前面或后面
  reorderPages(folder, dragged, target, after) {
    const moving = (Array.isArray(dragged) ? dragged : [dragged]).map((f) => f.path);
    const all = this.pages(folder).map((f) => f.path);
    const block = all.filter((p) => moving.includes(p));
    const list = all.filter((p) => !moving.includes(p));
    let idx = list.indexOf(target.path);
    if (after) idx += 1;
    list.splice(idx, 0, ...block);
    this.settings.pageOrder[folder.path] = list;
    this.settings.sectionSort[folder.path] = 'manual';
    this.save();
    this.refresh();
  }

  // 复制一页：在同一个分区里建一个 "原名 副本" 的新页，内容一样
  async duplicatePage(page) {
    const ext = '.' + page.extension;
    const name = this.freeName(page.parent.path, `${page.basename} 副本`, ext);
    // 手动排的顺序：副本紧跟在原来那页下面；按时间、按名字排的照那个规则
    const folder = page.parent;
    const before = this.sortOf(folder) === 'manual' ? this.pages(folder).map((f) => f.path) : null;
    const copy = await this.app.vault.copy(page, normalizePath(`${page.parent.path}/${name}${ext}`));
    if (before) {
      before.splice(before.indexOf(page.path) + 1, 0, copy.path);
      this.settings.pageOrder[folder.path] = before;
      if (this.settings.pageLevel[page.path]) this.settings.pageLevel[copy.path] = this.settings.pageLevel[page.path];
      this.save();
      this.refresh();
    }
    await this.openPage(copy);
  }

  // 复制一个文件夹（笔记本、分区、子文件夹）：在它旁边建一个 "原名 副本" 的文件夹，把里面所有文件（包括子文件夹里的）都复制过去
  async duplicateFolder(section) { return this.duplicateSection(section); }
  async duplicateSection(section) {
    const parent = section.parent;
    const name = this.freeName(parent.path, `${section.name} 副本`, '');
    const dest = normalizePath(`${parent.path === '/' ? '' : parent.path + '/'}${name}`);
    const copyTree = async (from, to) => {
      await this.app.vault.createFolder(to);
      for (const c of from.children) {
        if (c instanceof TFolder) await copyTree(c, `${to}/${c.name}`);
        else await this.app.vault.copy(c, `${to}/${c.name}`);
      }
    };
    await copyTree(section, dest);
    this.settings.colors[dest] = this.settings.colors[section.path];
    this.refresh();
  }

  // 把 from 这个分区里的页和子文件夹全部移进 to 这个分区，然后删掉已经空了的 from 文件夹
  //   from 是笔记本文件夹自己那个分区 → 只搬 nbLoose（导入的书的原书 PDF、书页不搬）
  // from 是笔记本文件夹自己那个分区时，只移页，不删文件夹（它下面的子文件夹是别的分区，不能搬）
  //   from 里直接放着的页放进 to（to 的页全在一个子文件夹里 → 放进那个子文件夹，见 pageTarget）；from 的子文件夹整个移过去
  //   合并走的是正开着的分区（或正盖着它的空白页）→ 先换到旁边的分区（leaveFirst）
  async mergeSection(from, to) {
    return this.leaveFirst(this.isNotebookItself(from) ? this.nbLoose(from) : [from], () => this.mergeSectionNow(from, to));
  }
  async mergeSectionNow(from, to) {
    const pageTo = this.pageTarget(to);
    for (const page of (this.isNotebookItself(from) ? this.nbLoose(from) : this.pages(from))) await this.moveInto(page, pageTo);
    for (const sub of this.subs(from)) await this.moveInto(sub, to);
    // 直接问磁盘这个文件夹空了没有：刚移动完时 Obsidian 自己的文件列表可能还没更新
    if (!this.isNotebookItself(from)) {
      const left = await this.app.vault.adapter.list(from.path);
      if (left.files.length === 0 && left.folders.length === 0) await this.app.vault.delete(from, true);
    }
    await this.openSection(to);
  }

  // 能放页（forPages 为 true）或能选的分区：[{ label: '笔记本 / 分区', folder }]
  allSections(forPages) {
    const out = [];
    for (const nb of this.shownNotebooks()) {
      const secs = this.shownSections(nb);
      // 笔记本里还没有直接放着的笔记时，sections() 不会列出笔记本自己；这里也把它列出来，可以把页直接放进笔记本文件夹
      //   forPages 为 true（要放的是页）、笔记本里已经有分区 → 不列：页放进分区，不直接放在笔记本文件夹里
      if (!secs.includes(nb) && (!forPages || !this.ordered(nb).length)) out.push({ label: nb.name, folder: nb });
      for (const s of secs) {
        const label = s === nb ? nb.name : `${nb.name} / ${s.name}`;
        const list = this.pageFolders(s);
        out.push({ label, folder: forPages && list.length === 1 ? list[0] : s });
      }
    }
    return out;
  }

  // 在 Obsidian 自带的文件列表里找到并选中 item
  revealInExplorer(item) {
    const fe = this.app.internalPlugins && this.app.internalPlugins.getPluginById('file-explorer');
    if (fe && fe.enabled && fe.instance && fe.instance.revealInFolder) fe.instance.revealInFolder(item);
  }

  async copyLink(page) {
    const from = this.app.workspace.getActiveFile();
    const link = this.app.fileManager.generateMarkdownLink(page, from ? from.path : '');
    await navigator.clipboard.writeText(link);
    new Notice(`已复制：${link}`);
  }

  // 命令 full（例 'onenote-layout:mark-yellow'）现在的快捷键，写成 ⌥1 这样；没有 → ''
  hotkeyText(full) {
    const hm = this.app.hotkeyManager;
    if (!hm) return '';
    const keys = (hm.getHotkeys && hm.getHotkeys(full)) || (hm.getDefaultHotkeys && hm.getDefaultHotkeys(full)) || [];
    const k = keys[0];
    if (!k) return '';
    const sym = { Mod: Platform.isMacOS ? '⌘' : 'Ctrl+', Ctrl: '⌃', Alt: Platform.isMacOS ? '⌥' : 'Alt+', Shift: Platform.isMacOS ? '⇧' : 'Shift+' };
    return (k.modifiers || []).map((x) => sym[x] || x).join('') + (k.key.length === 1 ? k.key.toUpperCase() : k.key);
  }
  // 把命令 full 的快捷键换成 keys（空 → 清掉），存进 Obsidian 自己的快捷键设置（.obsidian/hotkeys.json）
  setHotkey(full, keys) {
    const hm = this.app.hotkeyManager;
    if (!hm || !hm.setHotkeys) { new Notice('这个版本的 Obsidian 改不了快捷键，请到"设置 → 快捷键"里改'); return; }
    hm.setHotkeys(full, keys);
    if (hm.save) hm.save();
  }

  // ---------- 色块面板（标记颜色、目录按颜色筛选都用它） ----------
  // at：面板出现在哪——一个元素（出现在它下面）或者 { x, y }（屏幕上的位置，比如右键的地方）
  // opts.multi 为 false（正文右键"标记颜色"）：黄、浅红、深红、暗红四个色块 + 一块橡皮（去掉标记）；点一个 → onPick(颜色名或 null)，面板关掉
  // opts.multi 为 true（目录的荧光笔）：四个色块，点一个亮一个、再点灭掉；每点一下 → onPick(亮着的颜色列表)，面板不关
  // 点面板外面、按 Esc → 关掉；鼠标停在色块上显示颜色名
  // opts.hide 为 true（目录顶上的齿轮）：最前面写"隐藏"，后面是四个色块、删除线、旗子；点一个 → 划一条斜线（藏起来），再点 → 去掉斜线；每点一下 → onPick(划着斜线的列表)，面板不关
  markPalette(at, opts) {
    const doc = opts.doc || (at && at.ownerDocument ? at.ownerDocument : document); // opts.doc：目录在单独小窗口里 → 色块也画在那个窗口里
    doc.querySelectorAll('.onl-markpal').forEach((x) => x.remove());
    const pal = doc.body.createDiv('onl-markpal');
    const sel = new Set(opts.selected || []);
    const close = () => { pal.remove(); doc.removeEventListener('pointerdown', outside, true); doc.removeEventListener('keydown', esc, true); };
    const outside = (e) => { if (!pal.contains(e.target) && e.target !== at && !(at && at.contains && at.contains(e.target))) close(); };
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
    if (opts.hide) {
      pal.createDiv({ cls: 'onl-markpal-word', text: '隐藏' });
      const marks = ['黄'].concat(MARK_COLORS, STRIKE_PICK, FLAG_PICK);
      for (const c of marks) {
        const icon = c === STRIKE_PICK ? 'strikethrough' : c === FLAG_PICK ? PAGE_MARKS.flag.icon : null;
        const d = pal.createDiv({ cls: (icon ? 'onl-markpal-erase' : 'onl-markpal-dot onl-markpal-' + c) });
        d.dataset.c = c;
        if (icon) setIcon(d, icon);
        if (c === FLAG_PICK) d.style.color = PAGE_MARKS.flag.color;
        const show = () => {
          d.toggleClass('is-off', sel.has(c));
          const what = icon ? '有' + c : '标了' + c;
          d.setAttr('aria-label', sel.has(c) ? `${what}的标题藏着，点一下放回来` : `藏起${what}的标题`);
        };
        show();
        d.onclick = () => { if (sel.has(c)) sel.delete(c); else sel.add(c); show(); opts.onPick(marks.filter((x) => sel.has(x))); };
      }
    } else for (const c of ['黄'].concat(MARK_COLORS)) {
      const d = pal.createDiv({ cls: 'onl-markpal-dot onl-markpal-' + c + (sel.has(c) ? ' is-on' : ''), attr: { 'aria-label': c } });
      d.onclick = () => {
        if (!opts.multi) { close(); opts.onPick(c); return; }
        if (sel.has(c)) sel.delete(c); else sel.add(c);
        d.toggleClass('is-on', sel.has(c));
        opts.onPick(['黄'].concat(MARK_COLORS).filter((x) => sel.has(x)));
      };
    }
    if (!opts.multi && !opts.hide) {
      const er = pal.createDiv({ cls: 'onl-markpal-erase', attr: { 'aria-label': '去掉标记' } });
      setIcon(er, 'eraser');
      er.onclick = () => { close(); opts.onPick(null); };
      // opts.onStrike：最右边再加一个删除线图标；opts.struck 为真（已经有删除线）→ 图标亮着
      if (opts.onStrike) {
        const st = pal.createDiv({ cls: 'onl-markpal-erase' + (opts.struck ? ' is-on' : ''), attr: { 'aria-label': '删除线' } });
        setIcon(st, 'strikethrough');
        st.onclick = () => { close(); opts.onStrike(); };
      }
      // opts.onFlag（目录右键才有）：删除线右边再加一面旗子；opts.flagged 为真（已经插了红旗）→ 旗子是红的
      if (opts.onFlag) {
        const fl = pal.createDiv({ cls: 'onl-markpal-erase onl-markpal-flag' + (opts.flagged ? ' is-on' : ''), attr: { 'aria-label': opts.flagged ? '取消红旗' : '标红旗' } });
        setIcon(fl, PAGE_MARKS.flag.icon);
        fl.onclick = () => { close(); opts.onFlag(); };
      }
    }
    // 放的位置：元素 → 它正下方、左边对齐；{ x, y } → 那个点的右下；超出窗口就往回挪
    const r = at && at.getBoundingClientRect ? at.getBoundingClientRect() : null;
    let x = r ? r.left : (at ? at.x : 200), y = r ? r.bottom + 6 : (at ? at.y : 200);
    const win = doc.defaultView || window;
    const w = pal.offsetWidth, h = pal.offsetHeight;
    x = Math.max(6, Math.min(x, win.innerWidth - w - 6));
    y = Math.max(6, Math.min(y, win.innerHeight - h - 6));
    pal.style.left = x + 'px';
    pal.style.top = y + 'px';
    window.setTimeout(() => { doc.addEventListener('pointerdown', outside, true); doc.addEventListener('keydown', esc, true); }, 0);
    return pal;
  }

  // ---------- 正文右键菜单：设置里关掉的项不显示 ----------
  // 每一项的名字（key）：插件自己的项记在 _onlKey；别的项取菜单上的字，"查询 “…”""查找 “…”"这种只取引号前面的
  editorMenuKey(item) {
    if (item._onlKey) return item._onlKey;
    const t = item.titleEl ? item.titleEl.textContent : '';
    return (t || '').split(/[“"「]/)[0].trim();
  }
  // 正文右键菜单弹出来之前（Menu 的 showAtPosition 里）调用：
  //   1. 记下这次菜单里有哪些项（editorMenuSeen，设置里按它列开关）
  //   2. editorMenuHidden 里的项从菜单里拿掉
  //   3. 拿掉以后，开头、结尾、连着的分隔线去掉
  filterEditorMenu(menu) {
    const st = this.settings;
    const hidden = new Set(st.editorMenuHidden || []);
    st.editorMenuSeen = st.editorMenuSeen || [];
    let seenChanged = false;
    const isSep = (it) => !it.titleEl;
    const keep = [];
    for (const it of menu.items || []) {
      if (isSep(it)) { keep.push(it); continue; }
      const k = this.editorMenuKey(it);
      if (k && !st.editorMenuSeen.includes(k)) { st.editorMenuSeen.push(k); seenChanged = true; }
      if (k && hidden.has(k)) { if (it.dom) it.dom.remove(); continue; }
      keep.push(it);
    }
    const out = [];
    for (const it of keep) {
      if (isSep(it) && (!out.length || isSep(out[out.length - 1]))) { if (it.dom) it.dom.remove(); continue; }
      out.push(it);
    }
    while (out.length && isSep(out[out.length - 1])) { const it = out.pop(); if (it.dom) it.dom.remove(); }
    menu.items = out;
    if (seenChanged) this.saveSoon();
  }
  setupEditorMenuFilter() {
    const plugin = this, proto = Menu.prototype, orig = proto.showAtPosition;
    proto.showAtPosition = function (pos, doc) {
      if (this._onlEditor && !this._onlFiltered) { this._onlFiltered = true; try { plugin.filterEditorMenu(this); } catch (e) { /* 出错就照原样显示 */ } }
      return orig.call(this, pos, doc);
    };
    this.register(() => { proto.showAtPosition = orig; });
    // 记下最近一次右键的位置：色块面板出现在那里
    this.registerDomEvent(document, 'contextmenu', (e) => { this._ctxAt = { x: e.clientX, y: e.clientY }; }, true);
    // 右键按下的那一刻（Mac 会紧接着自动选中鼠标底下那个词）：正文里原来有没有选中文字 → _ctxEmptySel
    this.registerDomEvent(document, 'mousedown', (e) => {
      if (e.button !== 2 && !(e.button === 0 && e.ctrlKey)) return;
      const v = this.app.workspace.getActiveViewOfType(MarkdownView);
      this._ctxEmptySel = !!(v && v.editor && !v.editor.somethingSelected());
    }, true);
  }

  // 正文里右键 → 标记颜色 › 某一项：给文字加上（或换成、去掉）标记
  //   color：'黄' → ==字==；'浅红' / '深红' / '暗红' → =={浅红}字==；null → 去掉标记，只留字
  //   给哪段字：
  //     选中了文字 → 选中的这段
  //     没选中、光标在标题那一行（# 开头）→ 整个标题；行末的 #暂停（Anki 同步用的）留在标记外面
  //     没选中、也不在标题行 → 提示先选中文字
  //   这段字本来就整个标着（==…== 或 =={颜色}…==）→ 先去掉原来的，再按 color 标
  // 例：光标在"#### 为什么采样用500题？ #暂停"这一行，点"标浅红" → "#### =={浅红}为什么采样用500题？== #暂停"
  //   wholeLine 为 true（右键之前没选中文字，选中的是 Mac 右键自动选的那个词）、光标所在行是标题 → 当作没选中，标整个标题
  // 把 mk 这一段划线（findMarks 返回的一个）整段换成 color：'黄' → "==字=="；'浅红' 这些 → "=={浅红}字=="；null → 只留字；光标留在原来那个字上
  recolorMark(editor, mk, color) {
    const at = editor.posToOffset(editor.getCursor());
    const newHead = !color ? 0 : color === '黄' ? 2 : 4 + color.length;
    const out = !color ? mk.body : color === '黄' ? `==${mk.body}==` : `=={${color}}${mk.body}==`;
    editor.replaceRange(out, editor.offsetToPos(mk.from), editor.offsetToPos(mk.to));
    const inBody = Math.min(Math.max(at - mk.bodyFrom, 0), mk.body.length);
    editor.setCursor(editor.offsetToPos(mk.from + newHead + inBody));
  }

  // 给一段字 t 标色：
  //   t 里原来带的标记（==、=={浅红} 这些记号）先全部去掉，再按 color 包一层（null → 只去掉）；不会套成 =={浅红}=={深红}…
  //   t 跨了好几行 → 每一行分别包（标记不能跨行：跨行会露出"{暗红}"这几个字），空行不包
  // 例：选中"要是以…instruction,\ninput，output，" 标暗红 → "=={暗红}要是以…instruction,==\n=={暗红}input，output，=="
  //   每一行开头的 Markdown 记号（####、- 、1. 、> ）和标题行末的 #暂停 留在标记外面
  //   行首行末的折叠记号（<!--折叠-->）留在标记外面：包进去的话，阅读模式里折叠的字去掉以后会剩下光秃秃的 ==
  //   段首段尾的空格留在标记外面：Obsidian 不认 "== 字 =="
  //   行内代码 `a == b` 里面的 ==、正文里单独的 a == b 都不是标记，不动
  markWrap(t, color) {
    // 去掉 t 里原来的标记（整段一起认：旧版本的标记会跨行）
    const strip = (t) => findMarks(t).reverse().reduce((x, k) => x.slice(0, k.from) + k.body + x.slice(k.to), t);
    return strip(t).split('\n').map((ln) => {
      const [head, body, tail] = this.lineParts(ln);
      const inner = body.replace(/(?:==)?\{(?:浅红|深红|暗红)\}/g, '');
      if (!color || !inner.trim()) return head + inner + tail;
      return head + (color === '黄' ? `==${inner}==` : `=={${color}}${inner}==`) + tail;
    }).join('\n');
  }

  // 一行字 → [开头的记号, 字, 结尾]：开头的记号是 ####、- 、1. 、> 、<!--折叠-->；结尾是标题行末的 #暂停、空格、<!--/折叠-->
  // 例："#### 问题4 #暂停" → ["#### ", "问题4", " #暂停"]
  lineParts(ln) {
    const m = ln.match(/^(\s*(?:#{1,6}\s+|[-*+]\s+(?:\[.\]\s+)?|\d+[.)]\s+|>\s*|<!--\/?折叠-->)*)(.*?)(\s+#暂停)?((?:\s|<!--\/?折叠-->)*)$/);
    return m ? [m[1], m[2], (m[3] || '') + m[4]] : ['', ln, ''];
  }

  // 给一段字 t 加删除线；t 里每一行本来就整行都有 → 去掉
  //   每行分别加（删除线不能跨行），空行不加；开头的 ####、- 和行末的 #暂停 留在外面；里面原来零碎的 ~~ 先去掉，不会套两层
  //   整行标着颜色 → 删除线加在颜色里面：换颜色、去掉颜色时删除线还在
  // 例："#### =={浅红}问题2==" → "#### =={浅红}~~问题2~~=="；再来一次 → "#### =={浅红}问题2=="
  strikeWrap(t) {
    const rows = t.split('\n').map((ln) => {
      let [head, body, tail] = this.lineParts(ln);
      const mk = findMarks(body)[0];
      if (mk && mk.from === 0 && mk.to === body.length) { head += body.slice(0, mk.bodyFrom); tail = '==' + tail; body = mk.body; }
      return { head, body, tail, on: /^~~(?:(?!~~).)+~~$/.test(body) };
    });
    const off = rows.every((r) => r.on || !r.body.trim());
    return rows.map((r) => {
      const plain = r.body.replace(/~~/g, '');
      return r.head + (off || !plain.trim() ? plain : `~~${plain}~~`) + r.tail;
    }).join('\n');
  }

  // 正文里加、去掉删除线（⌘I，或者右键菜单色块那一行的删除线图标）
  //   没选中字、光标在一段删除线里，或者选中的字全在同一段删除线里 → 去掉这一段
  //   选中了字 → 这些字加上；选中的字已经都有 → 去掉
  //   没选中字、光标在标题那一行 → 整个标题；在别的行 → 这一行的字
  //   wholeLine：右键之前没选中字（Mac 右键会自动选中鼠标底下那个词），和标颜色一样
  toggleStrike(editor, wholeLine) {
    const all = editor.getValue(), line = editor.getCursor().line, text = editor.getLine(line);
    let from = editor.posToOffset(editor.getCursor('from')), to = editor.posToOffset(editor.getCursor('to'));
    if (codeBlocks(all).some(([x, y]) => from < y && to > x)) { new Notice('代码块里不能加删除线'); return; }
    const whole = from === to || (wholeLine && /^#{1,6}\s/.test(text));
    const start = editor.posToOffset({ line, ch: 0 });
    const cur = editor.posToOffset(editor.getCursor());
    const segs = [];
    for (const m of all.matchAll(/~~(?=[^\s~])((?:(?!~~)[^\n])*?[^\s~])~~/g)) segs.push([m.index, m.index + m[0].length, m[1]]);
    const a = whole ? cur : from, b = whole ? cur : to;
    const inside = segs.find(([x, y]) => a >= x && b <= y);
    if (inside) {
      editor.replaceRange(inside[2], editor.offsetToPos(inside[0]), editor.offsetToPos(inside[1]));
      const at = (o) => editor.offsetToPos(inside[0] + Math.max(0, Math.min(o - inside[0] - 2, inside[2].length)));
      editor.setSelection(at(a), at(b));
      return;
    }
    if (whole) {
      const out = this.strikeWrap(text);
      if (out !== text) { editor.replaceRange(out, { line, ch: 0 }, { line, ch: text.length }); editor.setCursor({ line, ch: Math.min(out.length, cur - start + (out.length > text.length ? 2 : 0)) }); }
      return;
    }
    // 选中的一头落在一段删除线中间 → 把那一段整个算进来，免得留下半截 ~~
    for (const [x, y] of segs) if (x < to && y > from) { from = Math.min(from, x); to = Math.max(to, y); }
    const out = this.strikeWrap(all.slice(from, to));
    editor.replaceRange(out, editor.offsetToPos(from), editor.offsetToPos(to));
    editor.setSelection(editor.offsetToPos(from), editor.offsetToPos(from + out.length)); // 还选着这些字：再按一次就去掉
  }

  setMarkColor(editor, color, wholeLine) {
    const wrap = (t) => this.markWrap(t, color); // 给一段字标色
    const all = editor.getValue();
    const line = editor.getCursor().line;
    const isHead = /^#{1,6}\s/.test(editor.getLine(line));
    let from = editor.posToOffset(editor.getCursor('from')), to = editor.posToOffset(editor.getCursor('to'));
    // 光标或选中的字碰到了代码块（``` 围起来的）→ 不标：代码里加了 == 就不是原来的代码了
    if (codeBlocks(all).some(([x, y]) => from < y && to > x)) { new Notice('代码块里不能标颜色'); return; }
    const marks = findMarks(all);
    const at = editor.posToOffset(editor.getCursor());
    const wholeSel = wholeLine ? at : from, wholeTo = wholeLine ? at : to;
    // 没选中字、光标在一段划线里，或者选中的字全在同一段划线里 → 这一整段换成 color（null → 去掉这段划线）
    //   例："=={暗红}问题二==" 光标在"题"字上（或者只选中"问题"），标浅红 → "=={浅红}问题二=="；点橡皮 → "问题二"
    const inside = marks.find((k) => wholeSel >= k.from && wholeTo <= k.to);
    if (inside) { this.recolorMark(editor, inside, color); return; }
    // 选中了字（右键时 Mac 会自动选中鼠标下的词：这一行是标题 → 标整个标题，不只标那个词）
    if (from !== to && !(wholeLine && isHead)) {
      // 选中的一头落在一段划线中间 → 把那段整个算进来，免得留下半截 ==
      for (const k of marks) if (k.from < to && k.to > from) { from = Math.min(from, k.from); to = Math.max(to, k.to); }
      editor.replaceRange(wrap(all.slice(from, to)), editor.offsetToPos(from), editor.offsetToPos(to));
      return;
    }
    const text = editor.getLine(line);
    const m = text.match(/^(#{1,6}\s+)(.*?)(\s+#暂停)?\s*$/);
    if (!m || !m[2]) { new Notice('先选中要标的文字，或者把光标放在标题那一行'); return; }
    editor.replaceRange(m[1] + wrap(m[2]) + (m[3] || ''), { line, ch: 0 }, { line, ch: text.length });
  }

  // ---------- 右键菜单 ----------

  // 在 menu 里加一项带二级菜单的条目；Obsidian 支持二级菜单就直接展开，不支持就点了以后在同一位置弹出第二个菜单
  addSubmenu(menu, title, icon, evt, build) {
    menu.addItem((i) => {
      i.setTitle(title).setIcon(icon);
      if (typeof i.setSubmenu === 'function') build(i.setSubmenu());
      else i.onClick(() => { const m = new Menu(); build(m); m.showAtPosition({ x: evt.clientX, y: evt.clientY }); });
    });
  }

  // 两项放在每个菜单靠后的位置：在文件列表中显示（Obsidian 左边的文件列表）、在访达中显示（Windows 上叫"在资源管理器中显示"）
  addRevealItems(m, item) {
    m.addItem((i) => i.setTitle('在文件列表中显示').setIcon('folder-search').onClick(() => this.revealInExplorer(item)));
    if (Platform.isDesktopApp) {
      m.addItem((i) => i.setTitle(Platform.isMacOS ? '在访达中显示' : '在资源管理器中显示').setIcon('folder-open').onClick(() => this.showInSystem(item)));
    }
    m.addItem((i) => i.setTitle('复制文件路径').setIcon('copy').onClick(() => this.copyFullPath(item)));
  }

  // 复制 item 在电脑上的完整路径（例 /Users/xx/vPara/项目/学习RSI.md）；拿不到完整路径（手机、平板）→ 复制库里的路径（例 项目/学习RSI.md）
  async copyFullPath(item) {
    let full = item.path;
    try { if (this.app.vault.adapter.getFullPath) full = this.app.vault.adapter.getFullPath(item.path); } catch (e) { /* 用库里的路径 */ }
    await navigator.clipboard.writeText(full);
    new Notice(`已复制：${full}`);
  }

  // 在访达（Windows 上是资源管理器）里打开 item 所在的文件夹、选中它
  //   Obsidian 有 app.showInFolder → 用它；没有（有的版本没有）→ 用 Electron 的 shell.showItemInFolder，传这个文件在电脑上的完整路径
  showInSystem(item) {
    if (typeof this.app.showInFolder === 'function') { this.app.showInFolder(item.path); return; }
    try {
      const full = this.app.vault.adapter.getFullPath(item.path);
      require('electron').shell.showItemInFolder(full);
    } catch (e) { new Notice('打不开文件夹：' + e.message); }
  }

  // ---------- 右键菜单 ----------
  // 笔记本、分区、子文件夹、页的右键菜单都由 itemMenu 画，同样的分组、同样的顺序、同样的叫法：
  //   1. 置顶；页还有标红旗、标黄星
  //   2. 打开（只有页有）
  //   3. 重命名、颜色、创建副本、合并到…、自动编号（移动到… 不常用，放进"更多"）
  //   4. 导出为 PDF（页）
  //   5. 在文件列表中显示、在访达中显示（Windows 上是资源管理器）、隐藏
  //   6. 删除
  // 没有"新建页""新建分区""新建笔记本"：右栏的"添加页"、左栏的"+"已经能建；没有"设为子页""提升一级"：子页靠拖动设
  // 某一层做不到的那一项不显示
  // 例：右键笔记本 → 没有"移动到…"（笔记本已经在最外层）；右键页 → 没有"颜色"（页跟着分区的颜色）
  // kind：'notebook' 笔记本、'section' 分区、'sub' 子文件夹、'page' 页
  notebookMenu(evt, notebook) { this.itemMenu(evt, 'notebook', notebook); }
  sectionMenu(evt, section) { this.itemMenu(evt, 'section', section); }
  subMenu(evt, holder) { this.itemMenu(evt, 'sub', holder); }

  // top：可选，在菜单最上面先加几项（归档项目的"复原这个项目"）
  // into：可选，一个已有的菜单（正文右键里"这一页"的二级菜单）→ 各项加进它里面，不另弹菜单
  itemMenu(evt, kind, item, top, into) {
    const m = into || new Menu();
    if (top) top(m);
    const nb = kind === 'notebook' ? item : this.notebookOf(kind === 'page' ? this.sectionOf(item) || item.parent : item);
    // 笔记本同名的那个分区：它的文件夹就是笔记本文件夹本身
    const own = kind === 'section' && this.isNotebookItself(item);
    const sec = kind === 'section' ? item : kind === 'sub' ? item.parent : kind === 'page' ? this.sectionOf(item) : null;
    const word = { notebook: '笔记本', section: '分区', sub: '分组', page: '页' }[kind];
    // 加一项：reason 不是空的（这一项对它做不了）→ 不显示（以前灰着显示、括号里写原因，菜单太长）
    const add = (title, icon, run, reason) => { if (!reason) m.addItem((i) => i.setTitle(title).setIcon(icon).onClick(run)); };
    // 不常用的放进菜单最后的"更多 ›"：more 里每一项是"往二级菜单 s 里加东西"的函数，最后一起加
    const more = [];
    const toMore = (title, icon, run, reason) => { if (!reason) more.push((s) => s.addItem((i) => i.setTitle(title).setIcon(icon).onClick(run))); };

    // 置顶：放进左栏最上面的"置顶"区（见 NavView.buildPinned）；已经在里面 → 这一项变成"取消置顶"
    //   上面加过别的（top）或者加进已有的菜单（into）→ 先画一条分隔线
    if (top || into) m.addSeparator();
    const pinKind = own ? 'section' : kind;
    if (this.isPinned(item)) add('取消置顶', 'pin-off', () => this.setPinned(pinKind, item, false));
    else add('置顶', 'pin', () => this.setPinned(pinKind, item, true));
    // 页的标记（红旗、黄星）和置顶一样是让它更显眼，放在同一组：没标 → "标红旗""标黄星"；标着哪个 → 那一项变成"取消红旗"/"取消黄星"
    if (kind === 'page') for (const [key, mk] of Object.entries(PAGE_MARKS)) {
      const on = this.settings.pageMark[item.path] === key;
      add(on ? `取消${mk.name}` : `标${mk.name}`, mk.icon, () => this.setMark([item], on ? null : key));
    }

    // 2. 打开（页）
    if (kind === 'page') {
      m.addSeparator();
      add('在新标签页中打开', 'file-plus', () => this.app.workspace.getLeaf('tab').openFile(item));
      // 在桌面便笺打开：和把这一页拖到窗口外面松手一样，开一张便笺（openDesktopCard）；以前开过 → 放回上次关掉时的位置，没开过 → 放在右键时鼠标的位置
      if (item instanceof TFile && item.extension === 'md') add('在桌面便笺打开', 'sticky-note', () => { const pt = this.cursorPoint(evt), at = this.settings.stickyPos[item.path] || { x: pt.x - 40, y: pt.y - 20 }; this.openDesktopCard(item, at.x, at.y); });
      toMore('在右侧分屏中打开', 'separator-vertical', () => this.app.workspace.getLeaf('split', 'vertical').openFile(item));
    }

    // 3. 改
    m.addSeparator();
    add(own ? '重命名…（和笔记本一起改）' : '重命名…', 'pencil', () => this.rename(own ? nb : item));
    if (kind === 'notebook') this.addSubmenu(m, '笔记本颜色', 'palette', evt, (s) => this.colorChoices(s, NOTEBOOK_COLORS, NOTEBOOK_COLOR_NAMES, this.settings.nbColors, item.path, true));
    else if (kind !== 'page') this.addSubmenu(m, kind === 'sub' ? '分区颜色' : '分区颜色', 'palette', evt, (s) => this.colorChoices(s, PALETTE.map((x) => x.pill), PALETTE.map((x) => x.name), this.settings.colors, sec.path));
    const pick = (items, title, run) => new PickModal(this.app, items, title, (t) => run(t.folder)).open();
    if (kind === 'notebook') {
      // 笔记本不能移进别的文件夹（它已经在最外层），能换的是放在哪个书架、哪个库上；这两项都只改插件的记号，文件夹不动
      const tab = this.navTabOf(item);
      this.addSubmenu(m, '放到书架', 'library', evt, (sub) => {
        const cur = this.shelfOfNb(item);
        for (const sh of this.settings.shelves.filter((x) => x.tab === tab)) {
          sub.addItem((i) => i.setTitle('　'.repeat(this.shelfDepth(sh)) + sh.name).setChecked(sh === cur).onClick(() => this.setShelf(item, sh)));
        }
        sub.addItem((i) => i.setTitle('不放书架').setChecked(!cur).onClick(() => this.setShelf(item, null)));
        sub.addSeparator();
        // 新建书架：和左栏空白处右键"新建书架"一样原地打名字（addShelf），建好把这个笔记本放上去
        sub.addItem((i) => i.setTitle('新建书架…').setIcon('plus').onClick(async () => {
          const sh = await this.addShelf(tab);
          if (sh) this.setShelf(item, sh);
        }));
      });
      more.push((s) => this.addSubmenu(s, '移到库', 'folder-input', evt, (sub) => {
        for (const [key, label] of this.navTabs()) {
          sub.addItem((i) => { i.setTitle(label).setChecked(key === tab); if (key !== tab) i.onClick(() => this.setLibrary(item, key)); });
        }
      }));
    }
    // 笔记本文件夹自己那个分区（笔记本里直接放着页）→ 先在笔记本里转成一个同名的普通分区，再把它移到选的笔记本
    else if (own) toMore('移动到…', 'folder-input', () => pick(this.shownNotebooks().filter((n) => n !== nb).map((n) => ({ label: n.name, folder: n })), `把分区"${item.name}"移动到哪个笔记本？`, async (t) => { const folder = await this.convertToSectionNamed(nb, nb.name, true); await this.leaveFirst([folder], async () => { await this.moveInto(folder, t); await this.fixNbLoose(t); }); }));
    else if (kind === 'section') toMore('移动到…', 'folder-input', () => pick(this.shownNotebooks().filter((n) => n !== nb).map((n) => ({ label: n.name, folder: n })), `把分区"${item.name}"移动到哪个笔记本？`, (t) => this.leaveFirst([item], async () => { await this.moveInto(item, t); await this.fixNbLoose(t); })));
    else if (kind === 'sub') toMore('移动到…', 'folder-input', () => pick(this.allSections().filter((t) => this.isSection(t.folder) && !this.isNotebookItself(t.folder) && t.folder !== item.parent), `把分组"${item.name}"移动到哪个分区？`, (t) => this.moveSubTo(item, t.folder)));
    else toMore('移动到…', 'folder-input', () => pick(this.allSections(true).filter((t) => t.folder !== item.parent), `把"${item.basename}"移动到哪个分区？`, (t) => this.moveMany([item], t)));
    if (kind === 'page') toMore('移动到新分区…', 'folder-plus', () => this.moveToNewSection([item]));
    if (!own) add('创建副本', 'copy', () => (kind === 'page' ? this.duplicatePage(item) : this.duplicateFolder(item))); // 常用，放在主菜单上，不进"更多"
    if (kind === 'section') add('合并到另一个分区…', 'merge', () => pick(this.allSections().filter((t) => t.folder !== item && !this.isSub(t.folder)), `把分区"${item.name}"里的页全部移到哪个分区？`, (t) => this.mergeSection(item, t)));
    else if (kind === 'sub') add('合并到…', 'merge', () => pick(this.allSections(true).filter((t) => t.folder !== item), `把分组"${item.name}"里的页全部移到哪里？`, (t) => this.mergeSub(item, t)));
    else add('合并到…', 'merge', null, `${word}不能合并，只有分区、分组能`);
    if (own) toMore('转成普通分区…', 'folder-output', () => this.convertToSection(item));
    if (kind !== 'page') more.push((s) => this.addNumberMenu(s, evt, nb));

    // 4. 导出：导出为 PDF 常用，放在主菜单上；别的导出放进"更多"
    const pages = () => (kind === 'notebook' ? this.shownSections(item).flatMap((s) => this.allShownPages(s))
      : kind === 'section' ? this.allShownPages(item) : kind === 'sub' ? this.shownPages(item) : [item]);
    toMore(kind === 'page' ? '导出为 Markdown（带图片）…' : `导出整个${word}为 Markdown（带图片）…`, 'download', () => {
      const list = pages();
      if (list.length) this.exportMarkdownTo(list); else new Notice(`这个${word}里没有页`);
    });
    if (kind === 'page') {
      if (item.extension === 'md') { m.addSeparator(); add('导出为 PDF…', 'file-output', () => this.exportPdf(item)); } // 常用，放在主菜单上，不进"更多"
      toMore('复制页面链接', 'link', () => this.copyLink(item));
    }

    // 5. 显示
    m.addSeparator();
    more.push((s) => this.addRevealItems(s, item));
    add(`隐藏${word}`, 'eye-off', () => this.hideItems(kind === 'notebook' ? 'notebook' : kind === 'page' ? 'page' : 'section', [item]));
    if (kind === 'notebook') {
      // 收起：左栏列表里不显示这个笔记本，挪到列表最后"已收起"那一块里（在那里照样能展开、打开分区）
      // 已经收起的笔记本 → 这一项变成"放回列表"
      if (this.settings.stashed[item.path]) add('放回列表', 'archive-restore', () => this.setStashed(item, false));
      else add('收起', 'archive', () => this.setStashed(item, true));
      toMore('展开所有笔记本', 'chevrons-up-down', () => this.setAllCollapsed(false));
      toMore('收起所有笔记本', 'chevrons-down-up', () => this.setAllCollapsed(true));
    }
    if (more.length) this.addSubmenu(m, '更多', 'more-horizontal', evt, (s) => more.forEach((f) => f(s)));

    // 6. 删除
    m.addSeparator();
    m.addItem((i) => {
      // 笔记本文件夹自己那个分区（笔记本里直接放着页）→ 删的是这几页，笔记本还在（见 remove）
      i.setTitle(`删除${word}`).setIcon('trash').onClick(() => this.askRemove(item, word));
      if (i.setWarning) i.setWarning(true);
    });
    if (!into) m.showAtMouseEvent(evt);
  }

  // 颜色二级菜单的每一项：colors 是颜色值，names 是颜色名，map[key] 记着选的是第几个
  // 颜色子菜单：colors 每种颜色一行（前面一个色点），选中的打勾；map[key] 记选了第几个
  // custom 为 true（笔记本、书架）→ 最后多一行"自定义…"：点它弹出系统取色器，挑完把颜色（'#rrggbb'）记进 map[key]；已经是自定义色时这一行打勾、色点是这个颜色
  // 给 pages 里每一页标上 key（'flag' 红旗 / 'star' 黄星，见 PAGE_MARKS）；key 是 null → 去掉标记；记进 settings.pageMark，右栏页名左边跟着变
  // 例：右键"QA-重要题目" → 标红旗 → 右栏"QA-重要题目"左边一面红色小旗；再右键 → 取消红旗 → 小旗没了
  setMark(pages, key) {
    for (const pg of pages) { if (key) this.settings.pageMark[pg.path] = key; else delete this.settings.pageMark[pg.path]; }
    this.save();
    this.refresh();
  }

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

  // 把子文件夹 sub 里的页全部移进 to（分区或子文件夹），然后删掉已经空了的 sub 文件夹
  //   合并走的是正开着的子文件夹（或正盖着它的空白页）→ 先换到旁边的子文件夹（leaveFirst）
  async mergeSub(sub, to) {
    return this.leaveFirst([sub], () => this.mergeSubNow(sub, to));
  }
  async mergeSubNow(sub, to) {
    for (const page of this.pages(sub)) await this.moveInto(page, to);
    const left = await this.app.vault.adapter.list(sub.path);
    if (left.files.length === 0 && left.folders.length === 0) await this.app.vault.delete(sub, true);
    this.refresh();
  }

  // 笔记本默认收起：只有 collapsed[id] 明确为 false 才算展开
  nbCollapsed(nb) { return this.settings.collapsed[nb.path] !== false; }

  setAllCollapsed(collapsed) {
    for (const nb of this.shownNotebooks()) this.settings.collapsed[nb.path] = collapsed ? true : false;
    this.save();
    this.refresh();
  }

  pageMenu(evt, page, selected) {
    const m = new Menu();
    if (selected && selected.length > 1 && selected.includes(page)) {
      const n = selected.length;
      m.addItem((i) => i.setTitle(`移动这 ${n} 页到…`).setIcon('folder-input').onClick(() => {
        const items = this.allSections(true).filter((t) => !selected.every((pg) => pg.parent === t.folder));
        new PickModal(this.app, items, `把这 ${n} 页移动到哪个分区？`, (t) => this.moveMany(selected, t.folder)).open();
      }));
      m.addItem((i) => i.setTitle(`移动这 ${n} 页到新分区…`).setIcon('folder-plus').onClick(() => this.moveToNewSection(selected)));
      m.addItem((i) => i.setTitle(`导出这 ${n} 页为 Markdown（带图片）…`).setIcon('download').onClick(() => this.exportMarkdownTo(selected)));
      for (const [key, mk] of Object.entries(PAGE_MARKS)) m.addItem((i) => i.setTitle(`给这 ${n} 页标${mk.name}`).setIcon(mk.icon).onClick(() => this.setMark(selected, key)));
      if (selected.some((pg) => this.settings.pageMark[pg.path])) m.addItem((i) => i.setTitle(`取消这 ${n} 页的标记`).setIcon('flag-off').onClick(() => this.setMark(selected, null)));
      m.addSeparator();
      m.addItem((i) => i.setTitle(`隐藏这 ${n} 页`).setIcon('eye-off').onClick(() => this.hideItems('page', selected)));
      m.addItem((i) => {
        i.setTitle(`删除这 ${n} 页`).setIcon('trash').onClick(() => this.trashItems(selected, `已删除 ${n} 页`));
        if (i.setWarning) i.setWarning(true);
      });
      m.showAtMouseEvent(evt);
      return;
    }
    this.itemMenu(evt, 'page', page, null);
  }

  // 让 el 能接住从外面拖进来的页（PDF、笔记）：
  //   从电脑的文件夹拖进来 → 先复制进笔记库的根文件夹，再交给 onPages
  //   从 Obsidian 左边的文件列表拖进来 → 直接交给 onPages
  //   拖的文件不在 accept 里 → 仍然挡住"打开这个文件"的默认行为，只提示一下
  //   插件内部在拖页、分区 → 不管
  // onPages 收到的是笔记库里的文件（TFile）列表
  makeFileDropZone(el, onPages, accept = PAGE_EXTS) {
    const okFile = (f) => accept.includes((f.name.split('.').pop() || '').toLowerCase());
    const vaultPages = () => {
      const dm = this.app.dragManager && this.app.dragManager.draggable;
      const files = dm ? (dm.files || (dm.file ? [dm.file] : [])) : [];
      return files.filter((f) => f instanceof TFile && accept.includes(f.extension));
    };
    const isOsFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    el.addEventListener('dragover', (e) => {
      if (this.drag) return;
      if (isOsFiles(e)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; el.addClass('onl-file-drop'); return; }
      if (!vaultPages().length) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      el.addClass('onl-file-drop');
    });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.removeClass('onl-file-drop'); });
    el.addEventListener('drop', async (e) => {
      el.removeClass('onl-file-drop');
      if (this.drag) return;
      const fromVault = vaultPages();
      const osFiles = Array.from(e.dataTransfer ? e.dataTransfer.files : []);
      if (!fromVault.length && !osFiles.length) return;
      e.preventDefault();
      e.stopPropagation();
      const fromOs = osFiles.filter(okFile);
      if (!fromOs.length) { new Notice(`这里只支持 ${accept.map((x) => x.toUpperCase()).join(' / ')}`); return; }
      const pages = fromVault.slice();
      const root = this.root();
      for (const f of fromOs) {
        const ext = '.' + (f.name.split('.').pop() || '').toLowerCase();
        const base = f.name.slice(0, f.name.length - ext.length);
        const dir = root.path === '/' ? '' : root.path;
        const path = normalizePath(`${dir ? dir + '/' : ''}${this.freeName(root.path, safeName(base), ext)}${ext}`);
        const notice = new Notice(`正在复制"${f.name}"…`, 0);
        try { pages.push(await this.app.vault.createBinary(path, await f.arrayBuffer())); } finally { notice.hide(); }
      }
      await onPages(pages);
    });
  }

  // ---------- 拖动 ----------
  // this.drag 记着正在拖的东西：{ kind: 'page' | 'sub' | 'section' | 'notebook', item }，没在拖时是 null（'sub' 是右栏论文的一节）

  // 让 el 可以被拖动；kind 和 item 说明拖的是什么
  // 从右栏页列表把一页拖进正文区：
  // 拖着页移到正文区的某个窗格上时，这个窗格要不要分开、从哪边分开？
  //   鼠标在窗格左半边 → 窗格左半边盖一层浅紫色；松手 → 窗格从中间竖着分成两半，左边一半打开拖过来的页
  //   鼠标在窗格右半边 → 同样，右边一半打开拖过来的页
  //   拖的不是右栏的页（是笔记本、分区、子文件夹，或者从别处拖来的文字、文件）→ 照常，交给 Obsidian 自己处理
  //   鼠标在左栏、右栏上 → 照常，不分开
  // 例：正文开着 2.3 概率公理，从右栏把 2.4 条件概率拖到正文右半边松手 → 左边 2.3、右边 2.4，两页并排
  // 浏览器拖动松手时默认会把这一页的路径当文字插进笔记，所以在 document 上抢先接住（捕获阶段）、不让编辑器收到
  setupSplitDrop() {
    const ws = this.app.workspace;
    let shade = null;
    const hide = () => { if (shade) { shade.remove(); shade = null; } };
    // 鼠标下面是哪个正文窗格、在它的哪半边；不在正文窗格上 → null
    const spot = (e) => {
      if (!this.drag || this.drag.kind !== 'page' || !(e.target instanceof Element)) return null;
      if (e.target.closest('.onl-tabs')) return null;
      const content = e.target.closest('.workspace-leaf');
      if (!content || content.closest('.modal-container')) return null;
      let hit = null;
      ws.iterateAllLeaves((l) => { if (l.containerEl === content && l.getRoot() === ws.rootSplit) hit = l; });
      if (!hit) return null;
      const r = content.getBoundingClientRect();
      return { leaf: hit, rect: r, left: e.clientX < r.left + r.width / 2 };
    };
    this.registerDomEvent(document, 'dragover', (e) => {
      const s = spot(e);
      if (!s) { hide(); return; }
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      if (!shade) shade = document.body.createDiv('onl-split-shade');
      const w = s.rect.width / 2;
      Object.assign(shade.style, { left: `${s.left ? s.rect.left : s.rect.left + w}px`, top: `${s.rect.top}px`, width: `${w}px`, height: `${s.rect.height}px` });
    }, true);
    this.registerDomEvent(document, 'drop', async (e) => {
      const s = spot(e);
      hide();
      if (!s) return;
      e.preventDefault();
      e.stopPropagation();
      const file = this.drag.item;
      const leaf = ws.createLeafBySplit(s.leaf, 'vertical', s.left);
      await leaf.openFile(file);
      ws.setActiveLeaf(leaf, { focus: true });
    }, true);
    this.registerDomEvent(document, 'dragend', hide, true);
    this.register(hide);
  }

  makeDraggable(el, kind, item) {
    el.draggable = true;
    el.addEventListener('dragstart', (e) => {
      this.drag = { kind, item };
      // 拖到左栏顶上的选项上停半秒会换一栏、左栏整个重画，拖着的这一行可能被换掉、收不到 dragend → 窗口上也收一次，清掉拖动状态
      const end = () => {
        window.removeEventListener('dragend', end, true);
        window.removeEventListener('drop', endSoon, true);
        this.drag = null;
        document.body.removeClass('onl-dragging');
        document.querySelectorAll('.onl-drop-before, .onl-drop-after, .onl-drop-into').forEach((d) => d.removeClass('onl-drop-before', 'onl-drop-after', 'onl-drop-into'));
      };
      const endSoon = () => window.setTimeout(end, 0); // 放下时先让接住它的地方用完 this.drag，再清
      window.addEventListener('dragend', end, true);
      window.addEventListener('drop', endSoon, true);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', (item && item.path) || '');
      el.addClass('is-dragging');
      document.body.addClass('onl-dragging');
    });
    el.addEventListener('dragend', (e) => {
      this.drag = null;
      el.removeClass('is-dragging');
      document.body.removeClass('onl-dragging');
      document.querySelectorAll('.onl-drop-before, .onl-drop-after, .onl-drop-into')
        .forEach((d) => d.removeClass('onl-drop-before', 'onl-drop-after', 'onl-drop-into'));
      // 拖的是一页笔记（.md），松手的地方在 Obsidian 窗口外面（比如桌面上），也没有落进能接住它的地方
      //   → 在松手的位置开一张便笺（openDesktopCard：单独的小窗口，便笺的颜色和细条，照 Game Life 把卡片拖出主页）
      //   松手在窗口里面 → 照常（落在别的分区、子文件夹就移过去，落在空白处什么都不做）
      // 例：把右栏的"面试速记卡"拖到桌面上松手 → 桌面上松手的地方出现一张奶黄色便笺，里面是"面试速记卡"
      if (kind !== 'page' || !(item instanceof TFile) || item.extension !== 'md') return;
      // 松手的位置：问系统鼠标现在在屏幕上的哪里（cursorPoint）
      //   不用这个事件自己带的 e.screenX、e.screenY：Mac 上拖到应用窗口外面松手时，它们常常是 0, 0
      //   也不看 dropEffect（有没有别的东西接住）：WindowTabs 盖在窗口上的标签栏、Finder 会把它说成"接住了"，其实什么都没做
      // 松手的位置在 Obsidian 这个窗口外面 → 开便笺；在窗口里面 → 照常（上面 makeDropTarget 已经处理过）
      const w = el.win || window;
      const pt = this.cursorPoint(e);
      let b;
      try { b = w.electronWindow.getBounds(); } catch (err) { b = { x: w.screenX, y: w.screenY, width: w.outerWidth, height: w.outerHeight }; }
      const out = pt.x < b.x || pt.x >= b.x + b.width || pt.y < b.y || pt.y >= b.y + b.height;
      if (out) this.openDesktopCard(item, pt.x - 40, pt.y - 20);
    });
  }

  // 让 el 可以接住拖过来的东西
  // decide(drag, side, e) 决定能不能放、放了做什么：
  //   side 是鼠标在 el 的前半（'before'）还是后半（'after'）；horizontal 为 true 时按左右分，否则按上下分
  //   e 是这一刻的鼠标事件（右栏的页要看鼠标往右拖了多远，决定放下后缩进几级）
  //   返回 { mark: 'before' | 'after' | 'into', run: 放下时要执行的函数, lvl: 缩进几级（只有右栏的页有） }；返回 null 表示这里不能放
  // mark 决定拖到上面时的提示：'before' 前面出现一条紫线，'after' 后面出现一条紫线，'into' 整个变浅紫色
  // 有 lvl 时，紫线从第 lvl 级缩进的位置开始画（styles.css 里的 --onl-drop-lvl），看得出放下后是第几级的子页
  makeDropTarget(el, horizontal, decide) {
    const sideOf = (e) => {
      const r = el.getBoundingClientRect();
      return (horizontal ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2) ? 'after' : 'before';
    };
    const clear = () => { el.removeClass('onl-drop-before', 'onl-drop-after', 'onl-drop-into'); el.style.removeProperty('--onl-drop-lvl'); };
    el.addEventListener('dragover', (e) => {
      if (!this.drag) return;
      const a = decide(this.drag, sideOf(e), e);
      clear();
      if (!a) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      el.addClass(`onl-drop-${a.mark}`);
      if (a.lvl !== undefined) el.style.setProperty('--onl-drop-lvl', String(a.lvl));
    });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) clear(); });
    el.addEventListener('drop', (e) => {
      clear();
      if (!this.drag) return;
      const a = decide(this.drag, sideOf(e), e);
      if (!a) return;
      e.preventDefault();
      e.stopPropagation();
      a.run();
    });
  }

  // 拖到左栏的一个分区行上时怎么办（拖到右栏论文的一节上见 dropOnSub）：
  //   拖的是右栏论文的一节，这一节不在这个分区里 → 整个文件夹移进这个分区
  //   拖的是页，页不在这个分区里 → 移进这个分区（分区里有子文件夹 → 移进它选中的子文件夹，见 pageTarget）
  //   拖的是同一个笔记本里的另一个分区 → 调整顺序，放到这个分区的前面或后面
  //   拖的是别的笔记本里的分区 → 移进这个分区所在的笔记本，放在这个分区的前面或后面；那个笔记本原来直接放着页 → fixNbLoose
  //   别的情况 → 不能放
  // 笔记本文件夹自己那个分区永远排第一：往它前面放和往它后面放，都是放到第一个子文件夹的位置
  dropOnSection(target, drag, side) {
    const nb = this.notebookOf(target);
    const own = this.isNotebookItself(target);
    // 拖的是右栏论文的一节 → 移进这个分区（moveSubTo）；放到笔记本文件夹自己那个分区上 → 当成放到笔记本上（dropOnNotebook）
    if (drag.kind === 'sub') {
      if (own) return this.dropOnNotebook(nb, drag, side);
      if (drag.item.parent === target) return null;
      return { mark: 'into', run: () => this.moveSubTo(drag.item, target) };
    }
    if (drag.kind === 'page') {
      // drag.items：右栏里多选后拖动时，所有选中的页；只拖一页时就是这一页
      const pages = drag.items || [drag.item];
      if (pages.every((pg) => this.sectionOf(pg) === target)) return null;
      return { mark: 'into', run: () => this.moveMany(pages, target) };
    }
    if (drag.kind === 'section') {
      const sec = drag.item;
      if (sec === target) return null;
      const mark = own ? 'after' : side;
      const place = () => this.reorderFolders(nb, this.app.vault.getAbstractFileByPath(sec.path), own ? null : target, mark === 'after');
      if (sec.parent === nb) return { mark, run: place };
      return {
        mark,
        run: () => this.leaveFirst([sec], async () => {
          const newPath = await this.moveInto(sec, nb);
          if (!newPath) return;
          const moved = this.app.vault.getAbstractFileByPath(newPath);
          this.reorderFolders(nb, moved, own ? null : target, mark === 'after');
          await this.fixNbLoose(nb);
        }),
      };
    }
    return null;
  }

  // 拖到右栏论文的一节上时怎么办；target 是这一节的文件夹
  //   拖的是页，页不在这里 → 移进这一节的文件夹
  //   拖的是同一个分区里论文的另一节 → 调整这几节的先后，放到它的前面或后面
  //   别的情况 → 不能放
  dropOnSub(target, drag, side) {
    if (drag.kind === 'page') {
      const pages = drag.items || [drag.item];
      if (pages.every((pg) => pg.parent === target)) return null;
      return { mark: 'into', run: () => this.moveMany(pages, target) };
    }
    if (drag.kind === 'sub' && this.isSub(target) && drag.item !== target && drag.item.parent === target.parent) {
      return { mark: side, run: () => this.reorderFolders(target.parent, drag.item, target, side === 'after') };
    }
    return null;
  }

  // 拖到左栏的笔记本行上时怎么办：
  //   拖的是页 → 笔记本里没有分区 → 移进笔记本文件夹自己（显示在和笔记本同名的那个分区里）；有分区 → 移进选中的分区（见 pageTarget）
  //   拖的是别的笔记本里的分区、或者右栏论文的一节 → 移进这个笔记本（子文件夹就成了这个笔记本的一个分区），排在最后；这个笔记本原来直接放着页 → 这些页搬进同名的真分区（fixNbLoose）
  //   拖的是另一个笔记本 → 调整笔记本的顺序，放到它的前面或后面
  //   别的情况 → 不能放
  dropOnNotebook(target, drag, side) {
    if (drag.kind === 'page') {
      const pages = drag.items || [drag.item];
      if (pages.every((pg) => pg.parent === target)) return null;
      return { mark: 'into', run: () => this.moveMany(pages, target) };
    }
    // 拖的是分区，或者右栏论文的一节 → 移进这个笔记本，成为它的一个分区；这个笔记本原来直接放着页 → 这些页搬进同名的真分区（fixNbLoose）
    if (drag.kind === 'section' || drag.kind === 'sub') {
      if (drag.item.parent === target) return null;
      return { mark: 'into', run: () => this.leaveFirst([drag.item], async () => { await this.moveInto(drag.item, target); await this.fixNbLoose(target); }) };
    }
    // 拖的是笔记本、放到另一个笔记本的上半或下半：调整顺序，放到它前面或后面
    //   两个笔记本不在同一个书架上 → 拖的笔记本也换到目标所在的书架（目标不在书架上 → 拖的也拿下书架）
    if (drag.kind === 'notebook') {
      if (drag.item === target) return null;
      return {
        mark: side,
        run: () => {
          const sh = this.shelfOfNb(target);
          if (sh !== this.shelfOfNb(drag.item)) this.setShelf(drag.item, sh);
          this.reorderFolders(this.root(), drag.item, target, side === 'after');
        },
      };
    }
    return null;
  }

  // ---------- 重画 ----------

  // force：明确要求展开右栏（命令"打开笔记本和页列表"用）；否则右栏你自己收着就保持收着
  async openPanels(force = false) {
    const ws = this.app.workspace;
    if (!ws.getLeavesOfType(NAV_VIEW).length) {
      await ws.getLeftLeaf(false).setViewState({ type: NAV_VIEW, active: true });
    }
    if (!ws.getLeavesOfType(PAGES_VIEW).length) {
      await ws.getRightLeaf(false).setViewState({ type: PAGES_VIEW, active: true });
    }
    // 插件重新加载后可能出现两个同样的面板：只留第一个，其余关掉
    for (const type of [NAV_VIEW, PAGES_VIEW]) {
      const leaves = ws.getLeavesOfType(type);
      leaves.slice(1).forEach((l) => l.detach());
    }
    const navLeaf = ws.getLeavesOfType(NAV_VIEW)[0];
    if (navLeaf) ws.revealLeaf(navLeaf);
    // 右栏（页列表）只有你自己留着它开着、或者明确点这个命令时才展开；收着的时候不要自动弹出来
    const pageLeaf = ws.getLeavesOfType(PAGES_VIEW)[0];
    const wantRight = force || this.settings.rightOpenNotes;
    if (pageLeaf && wantRight) ws.revealLeaf(pageLeaf);
  }

  // ---------- 右栏上下几格的高度（页列表、目录、PDF 目录）：记住你拖的 ----------
  // Obsidian 自己的毛病：右栏里多一格或者少一格（目录关掉再放回来、开关 PDF 目录）→ 把所有格子重新平分，你拖好的高度没了
  // 这里：你拖完上下两格中间那条线 → 每格占几分之几记进 settings.rightHeights；高度不是你拖的、却变了 → 改回记着的
  // settings.rightHeights 是 { sets: { '页|目录': [0.25, 0.75] }, last: '页|目录' }：几格的组合 → 从上到下每格占多少；last 是最近用的那个组合
  //   没记过的组合（例：第一次多出 PDF 目录）→ 新来的那一格占平均的一份，剩下的按 last 里的比例分
  // 例：页列表拖成四分之一、目录四分之三 → 打开 PDF 目录再关掉 → 还是四分之一、四分之三
  setupRightHeights() {
    const ws = this.app.workspace;
    const isBar = (e) => e.target instanceof Element && e.target.matches('.mod-right-split .workspace-leaf-resize-handle') && !e.target.parentElement.matches('.mod-right-split');
    this.registerDomEvent(document, 'pointerdown', (e) => {
      if (e.button !== 0 || !isBar(e)) return;
      this._heightDrag = true;
      const done = () => {
        document.removeEventListener('pointerup', done, true); document.removeEventListener('pointercancel', done, true);
        window.setTimeout(() => { this._heightDrag = false; this.saveRightHeights(); }, 50); // 等 Obsidian 先把新的高度算好
      };
      document.addEventListener('pointerup', done, true); document.addEventListener('pointercancel', done, true);
    }, true);
    this.registerEvent(ws.on('layout-change', () => this.keepRightHeights()));
    ws.onLayoutReady(() => this.keepRightHeights());
  }
  // 右栏现在从上到下有哪几格：[{ item, key }]，key 是这一格的名字（页列表在里面 → 页，目录 → 目录，PDF 目录 → PDF目录，别的 → 第一个标签的种类）；不到两格 → 空的
  rightCells() {
    const sp = this.app.workspace.rightSplit;
    if (!sp || !sp.children || sp.children.length < 2 || sp.direction !== 'horizontal') return [];
    const seen = {};
    return sp.children.map((item) => {
      const types = [];
      const walk = (x) => { if (x.view) types.push(x.view.getViewType()); else (x.children || []).forEach(walk); };
      walk(item);
      let key = types.includes(PAGES_VIEW) ? '页' : types.includes(OUTLINE_VIEW) ? '目录' : types.includes(OUTLINE_PDF_VIEW) ? 'PDF目录' : types[0] || '空';
      seen[key] = (seen[key] || 0) + 1;
      if (seen[key] > 1) key += seen[key];
      return { item, key };
    });
  }
  saveRightHeights() {
    const cells = this.rightCells();
    if (!cells.length) return;
    const even = cells.some((c) => !c.item.dimension), sum = cells.reduce((n, c) => n + (c.item.dimension || 0), 0);
    const name = cells.map((c) => c.key).join('|'), st = this.settings;
    st.rightHeights = { sets: { ...(st.rightHeights || {}).sets, [name]: cells.map((c) => (even ? 1 / cells.length : c.item.dimension / sum)) }, last: name };
    this.saveSoon();
  }
  keepRightHeights() {
    if (this._heightDrag) return;
    const cells = this.rightCells();
    if (!cells.length) return;
    const st = this.settings, name = cells.map((c) => c.key).join('|'), rec = st.rightHeights;
    let want = rec && rec.sets[name];
    if (!want) {
      // 这个组合没记过：Obsidian 里存着高度（以前拖过的）→ 就用它，记下来；没有 → 按最近那个组合的比例分
      if (cells.every((c) => c.item.dimension)) { this.saveRightHeights(); return; }
      const old = rec && rec.sets[rec.last], names = old ? rec.last.split('|') : [];
      const known = cells.map((c) => (names.includes(c.key) ? old[names.indexOf(c.key)] : 0)), sum = known.reduce((a, b) => a + b, 0);
      if (!sum) return;
      const fresh = known.filter((x) => !x).length, rest = 1 - fresh / cells.length;
      want = known.map((x) => (x ? x / sum * rest : 1 / cells.length));
    }
    const total = cells.reduce((n, c) => n + (c.item.dimension || 0), 0) || 1;
    if (cells.every((c, i) => c.item.dimension && Math.abs(c.item.dimension / total - want[i]) < 0.004)) return;
    cells.forEach((c, i) => c.item.setDimension(want[i] * 100));
    if (rec && rec.sets[name] && rec.last !== name) { rec.last = name; this.saveSoon(); }
    this.app.workspace.requestSaveLayout();
    if (this.app.workspace.requestResize) this.app.workspace.requestResize();
  }

  // 右栏（页列表）是你自己收着的还是开着的 → 记进设置：切页面、重开 Obsidian 都按这个来
  //   插件自己收放（恢复上次状态）的时候会顺手把 _rightLast 改成新状态，
  //   所以这里只有"你自己手动收/放"才会落到设置里
  syncRightMemory() {
    const right = this.app.workspace.rightSplit;
    if (!right) return;
    const c = !!right.collapsed;
    if (this._rightLast === undefined) { this._rightLast = c; return; }
    if (c === this._rightLast) return;
    this._rightLast = c;
    this.settings.rightOpenNotes = !c;
    this.saveSoon();
  }

  refreshSoon() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.refresh(), 50);
  }

  // 右栏页列表重画一次：哪一页开着，深色底就在哪一页（列表没变时 render 只改选中状态，很轻）
  renderPageMarks() {
    this.app.workspace.getLeavesOfType(PAGES_VIEW).forEach((l) => l.view.render && l.view.render());
  }

  refresh() {
    this._numbers = null; // 算好的编号作废：顺序、名字、缩进可能变了，下次用到时重新算
    for (const type of [NAV_VIEW, PAGES_VIEW]) {
      // 每个视图单独画：一个画的时候出错 → 控制台记一条，别的视图照画，调用 refresh 的后续步骤（比如点左栏顶上的栏以后打开那一栏的页）也照常往下走
      this.app.workspace.getLeavesOfType(type).forEach((l) => {
        try { if (l.view.render) l.view.render(); } catch (e) {
          console.error('[onenote-layout] 重画左栏 / 右栏出错', e);
          // 同一条错误 10 秒内只提示一次；提示里带上错误信息和出错的位置，截图发出来就能查
          const msg = `${e && e.message}`;
          if (this._renderErrMsg !== msg || Date.now() - (this._renderErrAt || 0) > 10000) {
            this._renderErrMsg = msg; this._renderErrAt = Date.now();
            new Notice(`OneNote 布局：重画${type === NAV_VIEW ? '左栏' : '右栏'}出错：${msg}\n${String(e && e.stack || '').split('\n').slice(1, 3).join('\n')}`, 15000);
          }
        }
      });
    }
    this.decorateAll();
  }

  // 文件标签那一行（窗口最上面）右端的两个按钮：放大镜 → 打开全局搜索；斜箭头 → 专注模式
  //   平时看不见，也不占正文的地方；鼠标移到这两个按钮的位置、或者移到这一行的文件标签上 → 出现；移开 → 又看不见（styles.css 的 .onl-tools）
  //   左右分屏时这一行有几段 → 只放在最右边那一段；Obsidian 重画了这一行、或者分屏变了 → decorateAll 再调一次，放回该在的地方
  topTools() {
    const heads = [...document.querySelectorAll('.mod-root .workspace-tabs.mod-top > .workspace-tab-header-container')];
    const head = heads[heads.length - 1];
    const old = document.querySelector('.onl-tools');
    if (!head || (old && old.parentElement === head)) return;
    if (old) old.remove();
    const tools = createDiv('onl-tools');
    const add = (cls, icon, label, run) => { const b = tools.createDiv({ cls: 'onl-tool ' + cls, attr: { 'aria-label': label } }); setIcon(b, icon); b.onclick = run; };
    add('onl-tool-search', 'search', '搜索', () => new SearchModal(this.app, this).open());
    add('onl-tool-focus', 'maximize-2', '专注模式', () => this.setFocusMode(true));
    head.insertBefore(tools, head.querySelector(':scope > .workspace-tab-header-tab-list'));
  }
  decorateAll() {
    this.topTools();
    for (const type of ['markdown', 'pdf', PDFIUM_VIEW]) {
      this.app.workspace.getLeavesOfType(type).forEach((l) => this.decorateMarkdownView(l.view));
    }
    // 每篇笔记有没有旁注 → 决定 Tufte 样式要不要在右边留页边
    this.app.workspace.getLeavesOfType('markdown').forEach((l) => this.syncMarginNote(l.view));
    this.redrawHighlightsSoon();
  }

  // 滚动、拖动 PDF 时，新露出来的页先只画图，等停下来 0.3 秒再给它铺文字层
  // 为什么：pdf.js 给一页铺文字层（textLayer：盖在页上、看不见的一层字，用来选字、搜索、划重点）时，
  //   要把这页每一段字都量一遍宽度，再按顺序比一遍每段字的位置；论文的双语页字很密，一页要占住 100 到 300 毫秒，
  //   这段时间里鼠标、滚轮都收不到，画面就停在那里（跨页时一卡一卡的就是它）；画页上的图是一小段一小段画的，不会卡
  // 怎么做：把 pdf.js 的 TextLayerBuilder.prototype.render 换成先等一等再铺的版本（所有 PDF 窗口共用，只换一次）
  //   这一页的文字层已经铺好过（只是放大缩小）→ 不等，马上照原来的做
  //   还没铺过 → 等到所有 PDF 阅读区都停下来 0.3 秒、而且没有在手形拖动，再铺
  //     等的时候 pdf.js 把这一页作废了（翻过去又滚回来、缩放）→ 不铺了，下次画这一页时会重新来
  // 每个 PDF 阅读区滚动时记下时间（pdfScrollAt），等的时候看这个时间
  // 例：滚轮一路往下滚过 5 页 → 滚的时候只看到 5 页的图，一下都不卡；停下 0.3 秒 → 停在的那一两页铺上文字层，就能选字了
  deferPdfTextLayers(pv, box) {
    if (!box._onlScrollAt) {
      box._onlScrollAt = true;
      box.addEventListener('scroll', () => { this.pdfScrollAt = Date.now(); }, { passive: true });
      box.addEventListener('pointerdown', () => { this.pdfScrollAt = Date.now(); }, { passive: true });
    }
    if (this._textLayerDeferred) return;
    const patch = () => {
      if (this._textLayerDeferred) return true;
      const page = (pv._pages || []).find((x) => x && x.textLayer);
      const proto = page && Object.getPrototypeOf(page.textLayer);
      if (!proto || typeof proto.render !== 'function' || typeof proto.cancel !== 'function') return false;
      if (proto._onlDeferred) { this._textLayerDeferred = true; return true; }
      const render = proto.render, cancel = proto.cancel;
      const plugin = this;
      const busy = () => Date.now() - (plugin.pdfScrollAt || 0) < 300 || document.querySelector('.pdf-viewer-container.onl-pdf-dragging');
      proto.cancel = function (...a) { this._onlGen = (this._onlGen || 0) + 1; return cancel.apply(this, a); };
      proto.render = async function (...a) {
        if (this.renderingDone) return render.apply(this, a);
        const gen = this._onlGen || 0;
        while (busy()) await new Promise((r) => setTimeout(r, 100));
        if ((this._onlGen || 0) !== gen) return;
        return render.apply(this, a);
      };
      proto._onlDeferred = true;
      this._textLayerDeferred = true;
      return true;
    };
    if (patch()) return;
    // 这个 PDF 还没有哪一页建好文字层（刚打开）→ 等第一页画好再换
    const bus = pv.eventBus;
    if (!bus) return;
    const once = () => { if (patch()) bus.off('pagerendered', once); };
    bus.on('pagerendered', once);
  }

  // PDF 窗口的工具栏上、页码后面加两个按钮：箭头、手，点哪个就用哪种
  //   箭头（默认）→ 和平时一样：鼠标能选字、点链接，滚轮上下翻页
  //   手 → 鼠标按住拖动页面（上下左右都能拖），滚轮放大缩小：往上滚放大、往下滚缩小，每次 10%，鼠标底下那一点不动
  //     滚轮转一格 Obsidian 收到的滚动量大约是 100：攒够 100 才缩放一次（触控板一次滑动会来很多小的滚动量，不攒会一下缩放很多次）
  //   例：点手 → 往上滚两格 → 从 100% 放大到 120%；按住往左拖 → 看到页的右半边；点箭头 → 又能选字、滚轮翻页
  // 每个 PDF 窗口各记各的（view.onlHand：true 是手，没设是箭头）
  // 谁调用：decorateMarkdownView 碰到 PDF 窗口时；按钮和鼠标动作每个窗口只加一次
  // 新 PDF 阅读器要的两个文件（插件目录下的 pdfium-worker.js 引擎线程代码、pdfium.wasm 引擎本体）：第一次用时读进来，之后一直留着
  // 返回 { code, wasm }；插件目录里缺文件 → 提示，返回 null
  async pdfiumAssets() {
    if (this._pdfium) return this._pdfium;
    const dir = this.manifest.dir;
    const ad = this.app.vault.adapter;
    try {
      const [code, wasm] = await Promise.all([ad.read(`${dir}/pdfium-worker.js`), ad.readBinary(`${dir}/pdfium.wasm`)]);
      this._pdfium = { code, wasm };
      return this._pdfium;
    } catch (e) {
      new Notice('新阅读器少了文件：插件目录里要有 pdfium-worker.js 和 pdfium.wasm（在插件的 zip 里）', 10000);
      return null;
    }
  }

  // 新阅读器的引擎：pdfium.wasm 只编译一次（WebAssembly.compile），编译好的模块交给每个引擎线程，线程里不用再编译
  //   读不到文件、编译失败 → null（阅读器会提示少了文件）
  pdfiumModule() {
    if (!this._pdfiumModule) {
      this._pdfiumModule = this.pdfiumAssets().then((a) => (a ? WebAssembly.compile(a.wasm) : null)).catch((e) => {
        console.warn('[onenote-layout] 新阅读器：编译 pdfium.wasm 失败', e);
        this._pdfiumModule = null;
        return null;
      });
    }
    return this._pdfiumModule;
  }

  // 新建一个引擎线程并启动好（装好引擎和备用中文字体）：返回一个 Promise，启动好了给出这个 Worker；启动不了给出 null
  //   中文字体（十几 MB）复制一份、整份转交给线程（不再复制第二遍）
  async newPdfWorker() {
    const [assets, module] = await Promise.all([this.pdfiumAssets(), this.pdfiumModule()]);
    if (!assets || !module) return null;
    const url = URL.createObjectURL(new Blob([assets.code], { type: 'text/javascript' }));
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    const cjk = this.pdfiumCjkFont();
    const font = cjk ? cjk.slice(0) : null;
    return new Promise((resolve) => {
      worker.onmessage = (e) => {
        if (e.data && e.data.cmd === 'ready') { worker.onmessage = null; resolve(worker); }
        else if (e.data && e.data.cmd === 'error') { console.warn('[onenote-layout] 新阅读器：引擎启动失败', e.data.message); worker.terminate(); resolve(null); }
      };
      worker.postMessage({ cmd: 'init', module, cjk: font }, font ? [font] : []);
    });
  }

  // 阅读器打开 PDF 时要一个引擎线程：
  //   有备用的（之前关掉的 PDF 还回来的、或者提前启动好的）→ 直接给，不用等启动
  //   没有 → 现在新建一个，等它启动好
  //   给出去以后，过 1.5 秒在后台再备一个（下次打开 PDF 就不用等了）
  // 例：从笔记本点论文库 → 论文的 PDF 拿到备用线程，马上开始读文件、画页面；后台再启动一个备着
  async takePdfWorker() {
    const pool = (this._pdfPool = this._pdfPool || []);
    const w = pool.length ? await pool.shift() : await this.newPdfWorker();
    clearTimeout(this._pdfPoolT);
    this._pdfPoolT = window.setTimeout(() => { if (!this._pdfPool.length) this._pdfPool.push(this.newPdfWorker()); }, 1500);
    return w;
  }

  // 阅读器关掉 PDF、换下一份 PDF 时把线程还回来：让线程关掉这份 PDF，留着备用（最多留 2 个，多了就结束掉）
  returnPdfWorker(worker) {
    if (!worker) return;
    worker.onmessage = null;
    const pool = (this._pdfPool = this._pdfPool || []);
    if (pool.length >= 2) { worker.terminate(); return; }
    worker.postMessage({ cmd: 'close' });
    pool.push(Promise.resolve(worker));
  }

  // 新阅读器的备用中文字体（见 pdfium-worker.js 的 setupFonts）：从这台电脑上找一份中文字体文件读进来，第一次用时读，之后一直留着
  //   按顺序找，用找到的第一份：Windows 的宋体、微软雅黑、黑体，Mac 的苹方，Linux 的思源宋体、思源黑体
  //   都没有（或者不是桌面版，读不了电脑上的文件）→ 返回 null：没嵌字体的中文 PDF 上的字画不出来，别的照常
  pdfiumCjkFont() {
    if (this._cjkFont !== undefined) return this._cjkFont;
    this._cjkFont = null;
    let fs = null;
    try { fs = require('fs'); } catch (e) { return null; }
    const win = (process.env && process.env.WINDIR) || 'C:\\Windows';
    const paths = [
      `${win}\\Fonts\\simsun.ttc`, `${win}\\Fonts\\msyh.ttc`, `${win}\\Fonts\\simhei.ttf`,
      '/System/Library/Fonts/PingFang.ttc',
      '/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc', '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    ];
    for (const fp of paths) {
      try {
        if (!fs.existsSync(fp)) continue;
        const buf = fs.readFileSync(fp);
        this._cjkFont = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
        break;
      } catch (e) { /* 读不了就找下一份 */ }
    }
    return this._cjkFont;
  }

  // 给一个打开的页加上标题下的日期时间
  // 这一页不在任何分区里（比如你原来的笔记）→ 把加过的东西拿掉，照常显示
  // 传进来的可以是笔记视图，也可以是 PDF 视图；PDF 视图没有页标题，所以不加日期
  decorateMarkdownView(view) {
    this.decorateView(view);
    this.applyBlank(view);
  }

  // 正文上的空白页：点进一个一页都没有的分区（openHolder 记下了 emptyHolder）时，盖在那个窗口的正文上
  //   要不要盖？这个窗口是 emptyLeaf、emptyHolder 这个文件夹还在、里面还是一页都没有 → 盖；否则拿掉
  //   盖的时候：
  //     空白页中间写"「你」里还没有页"，下面一个"添加页"按钮：点了在 emptyHolder 里建一页、打开它（空白页随之拿掉）
  //     光标原来在底下那一页里 → 移走，免得打字打进看不见的那一页
  applyBlank(view) {
    if (!view || !view.containerEl || view.containerEl.win !== window) return;
    const el = view.containerEl;
    const h = this.emptyHolder;
    const on = !!h && view.leaf === this.emptyLeaf && this.app.vault.getAbstractFileByPath(h.path) === h && !this.pagesUnder(h).length;
    el.toggleClass('onl-blank', on);
    // 这个窗口的悬浮目录列的是底下原来那一页的标题 → 盖着空白页时藏起来
    const o = this.outlines && this.outlines.get(view);
    if (o && o.root) o.root.toggleClass('onl-blank-hide', on);
    let cover = el.querySelector(':scope > .view-content > .onl-blank-cover');
    if (!on) { if (cover) cover.remove(); return; }
    if (cover && cover.dataset.path === h.path) return;
    if (cover) cover.remove();
    const vc = el.querySelector(':scope > .view-content');
    if (!vc) return;
    cover = vc.createDiv('onl-blank-cover');
    cover.dataset.path = h.path;
    const add = cover.createDiv({ cls: 'onl-add', attr: { 'aria-label': '添加页' } });
    setIcon(add.createSpan('onl-add-icon'), 'square-pen');
    add.onclick = () => this.addPage(h);
    if (el.contains(document.activeElement)) document.activeElement.blur();
  }

  decorateView(view) {
    if (!view || !view.containerEl || !(view instanceof MarkdownView || this.isPdfView(view))) return;
    // 桌面小窗口（拖到桌面、或右键"在桌面小窗口里打开"的那种单独窗口）里的笔记 → 和浮动窗口一样，照 Obsidian 原样显示：
    // 不加日期、头图；以前加过的拿掉
    const el0 = view.containerEl;
    if (el0.win && el0.win !== window) {
      el0.querySelectorAll(':scope > .onl-tabs, .onl-date, .onl-cover').forEach((d) => d.remove());
      el0.removeClass('onl-page', 'onl-no-tabs', 'onl-book-pdf', 'onl-book-note');
      return;
    }
    if (view instanceof MarkdownView) this.readStyle.decorate(view); // 阅读样式开着 → 页标题上面加头图
    const el = view.containerEl;
    let sec = this.sectionForView(view.file);
    // 这个窗口正盖着空白页（点进了一页都没有的分区，见 applyBlank）→ 按空白页那个分区的颜色画，不按底下开着的那一页
    const eh = this.emptyHolder;
    const blank = !!eh && view.leaf === this.emptyLeaf && this.app.vault.getAbstractFileByPath(eh.path) === eh && !this.pagesUnder(eh).length;
    if (blank) sec = this.isSub(eh) ? eh.parent : eh;
    // 读书时：右边的书页笔记和普通笔记一模一样（日期照常）；左边 PDF 窗口只留 PDF 自己的工具栏
    const pair = this.pairValid() ? this.pair : null;
    const role = pair && view.leaf === pair.pdfLeaf ? 'pdf' : null;
    el.toggleClass('onl-book-pdf', role === 'pdf');
    el.removeClass('onl-book-note');
    if (role === 'pdf' || (this.isPdfView(view) && !sec)) sec = null;
    el.querySelectorAll(':scope > .onl-tabs').forEach((d) => d.remove()); // 以前的版本画过的小节标签栏
    if (!sec) {
      el.querySelectorAll('.onl-date').forEach((d) => d.remove());
      el.removeClass('onl-page', 'onl-no-tabs');
      return;
    }
    el.addClass('onl-page');

    // 正文上方没有标签栏：悬浮目录靠上放（styles.css 里的 .onl-no-tabs）
    el.addClass('onl-no-tabs');

    // 日期时间：放在每个页标题（编辑模式和阅读模式各有一个）的下面
    const t = moment(view.file.stat.ctime);
    el.querySelectorAll('.inline-title').forEach((title) => {
      let d = title.nextElementSibling;
      if (!d || !d.hasClass('onl-date')) {
        title.parentElement.querySelectorAll(':scope > .onl-date').forEach((x) => x.remove());
        d = createDiv('onl-date');
        title.insertAdjacentElement('afterend', d);
      }
      d.empty();
      d.createSpan({ text: t.format('YYYY年M月D日') });
      d.createSpan({ text: t.format('HH:mm') });
    });
  }
};

// ---------- 左栏：笔记本和分区 ----------
// 每个笔记本是一个 .onl-group：里面是笔记本那一行 .onl-nb，加上一个装分区行的 .onl-secs
// 收起笔记本 = 给 .onl-group 加 is-collapsed，.onl-secs 的高度从原来的高度过渡到 0，箭头转 90 度
class NavView extends ItemView {
  constructor(leaf, plugin) { super(leaf); this.plugin = plugin; this.sig = ''; }
  getViewType() { return NAV_VIEW; }
  getDisplayText() { return '笔记本'; }
  getIcon() { return 'book'; }
  async onOpen() {
    this.render();
  }

  render() {
    const p = this.plugin;
    // 左栏这一栏的笔记本：笔记本只有正式笔记本，资源库和你新建的栏只有 settings.library 里记成这一栏的
    const mode = p.navTab();
    // 收起的笔记本不在列表里画，画在列表最后"已收起"那一块里（stashed）
    const all = p.shownNotebooks().filter((nb) => p.navTabOf(nb) === mode);
    const notebooks = all.filter((nb) => !p.settings.stashed[nb.path]);
    const stashed = all.filter((nb) => p.settings.stashed[nb.path]);
    this.stashedNbs = stashed;
    // 笔记本和分区（名字、颜色、顺序）和上次画的一样吗？
    //   一样 → 不重画，只更新哪一行是选中的（选中的白底会有过渡动画）
    //   不一样 → 整个重画
    const pins = p.pinnedItems().map((x) => `${x.kind}:${x.file.path}:${x.kind === 'notebook' ? p.notebookColor(x.file) : x.kind === 'page' ? '' : p.color(x.kind === 'sub' ? x.file.parent : x.file).pill}`).join(',');
    const shelves = p.settings.shelves.filter((sh) => sh.tab === mode);
    const sig = `${stashed.map((nb) => nb.path + ':' + p.notebookColor(nb)).join(',')}|${p.settings.stashOpen ? 1 : 0}${stashed.includes(p.currentSection() && p.notebookOf(p.currentSection())) ? 'c' : ''}|${mode}|${p.navTabs().map((t) => t.join('=')).join(',')}|${pins}|`
      + shelves.map((sh) => `${sh.id}=${sh.name}:${sh.parent || ''}:${p.shelfColor(sh)}`).join(',') + '|' + notebooks.map((nb) => (p.shelfOfNb(nb) || {}).id || '').join(',') + '|' + notebooks.map((nb) => `${nb.path}:${p.notebookColor(nb)}:${p.settings.autoNumber[nb.path] ? 1 : 0}[` +
      p.shownSections(nb).map((s) => `${s.path}:${p.color(s).pill}`).join(',') + ']').join(';');
    if (sig !== this.sig) {
      this.sig = sig;
      this.build(notebooks);
    }
    this.updateState();
  }

  build(notebooks) {
    const p = this.plugin;
    const box = this.contentEl;
    box.empty();
    box.addClass('onl-nav');

    const head = box.createDiv('onl-nav-head');
    // 顶上的选项：笔记本、资源库，后面是你新建的栏（navTabs）；现在这一栏的那个是选中的样子；最后一个加号新建一栏（addLib）
    //   点一个 → openNavTab（打开这一栏上次看的页）
    //   右键你新建的栏 → 改名、删除（libMenu）
    //   拖着这个选项自己到别的选项上 → 换位置（moveNavTab）；紫线画在左边或右边，表示放下后排在前面还是后面
    //   拖着别的东西到一个选项上：
    //     拖的是笔记本、放到别的选项上 → 移到那一栏（setLibrary）
    //     拖的是别的（分区、子文件夹、页）、停半秒 → 左栏换到那一栏，再放到那边的笔记本或分区上
    const mode = p.navTab();
    const tabs = head.createDiv('onl-nav-tabs');
    for (const [key, label] of p.navTabs()) {
      const t = tabs.createDiv({ cls: 'onl-nav-tab' + (key === mode ? ' is-active' : ''), text: label });
      t.dataset.tab = key;
      t.onclick = () => p.openNavTab(key);
      t.oncontextmenu = (e) => p.libMenu(e, key);
      // 拖着这个选项到别的选项上 → 换位置（见 moveNavTab）；拖的东西记成这一栏的 key
      p.makeDraggable(t, 'navtab', key);
      let hover = 0;
      p.makeDropTarget(t, true, (drag, side) => {
        if (drag.kind === 'navtab') {
          if (drag.item === key) return null;
          return { mark: side, run: () => p.moveNavTab(drag.item, key, side === 'after') };
        }
        if (drag.kind === 'notebook' && p.navTabOf(drag.item) !== key) {
          return { mark: 'into', run: () => p.setLibrary(drag.item, key) };
        }
        startHover();
        return null;
      });
      // 拖着东西停在这个选项上半秒，要不要切到这个选项？
      //   正拖着东西、而且这个选项不是当前选项 → 半秒后切过去，左栏换成这个选项的笔记本，好继续往里放
      //   没在拖、或者本来就是当前选项 → 照常，什么都不做
      // 例：在资源库里拖起页 2.4，停在「笔记本」上半秒 → 左栏换成笔记本列表，再拖到分区 2026项目-新 上松开
      // dragenter 和 dragover 都会调这里：鼠标刚进来就开始计时，不用等后面的 dragover
      const startHover = () => {
        if (!p.drag || p.drag.kind === 'navtab' || key === p.settings.navMode || hover) return;
        hover = window.setTimeout(() => { hover = 0; if (p.drag) p.setNavMode(key); }, 500);
      };
      t.addEventListener('dragenter', startHover);
      // 鼠标离开这个选项时，要不要停掉计时？
      //   移到了选项外面 → 停掉，不切换
      //   只是移到选项里面的文字上 → 照常计时
      t.addEventListener('dragleave', (e) => { if (e.relatedTarget && t.contains(e.relatedTarget)) return; window.clearTimeout(hover); hover = 0; });
    }
    // 选项多了一行放不下 → 这一行可以左右滚：鼠标滚轮上下滚也会左右移（竖着滚的滚轮默认不会让横向的东西动）
    //   当前选中的那个选项自动滚到看得见的位置；滚动那一行右边是"+"（新建笔记本、书架、库）
    tabs.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      tabs.scrollLeft += e.deltaY;
    }, { passive: false });
    window.requestAnimationFrame(() => {
      const on = tabs.querySelector('.onl-nav-tab.is-active');
      if (!on) return;
      if (on.offsetLeft < tabs.scrollLeft) tabs.scrollLeft = on.offsetLeft;
      else if (on.offsetLeft + on.offsetWidth > tabs.scrollLeft + tabs.clientWidth) tabs.scrollLeft = on.offsetLeft + on.offsetWidth - tabs.clientWidth;
    });
    // 库名后面只有一个"+"：点它弹出小菜单——新建笔记本、新建书架、新建库（书架建在现在这个库里）
    //   以前是两个"+"（浅色的新建库、粗的新建笔记本，看不出区别）加一个图钉（点了是收起左栏，和图钉"固定住"的意思相反）
    //   收起左栏：用 Obsidian 左上角自带的侧栏按钮
    const add = head.createDiv({ cls: 'onl-icon-btn onl-nav-add', attr: { 'aria-label': '新建' } });
    setIcon(add, 'plus');
    add.onclick = (e) => {
      const m = new Menu();
      m.addItem((i) => i.setTitle('新建笔记本').setIcon('book-plus').onClick(() => p.addNotebook()));
      m.addItem((i) => i.setTitle('新建书架').setIcon('library').onClick(() => p.addShelf(mode)));
      m.addItem((i) => i.setTitle('新建库').setIcon('folder-plus').onClick(() => p.addLib()));
      const r = add.getBoundingClientRect();
      m.showAtPosition({ x: r.left, y: r.bottom + 4 });
    };

    // 每一栏最上面都画"置顶"区：同一个置顶列表，哪一栏都看得到（见 buildPinned）
    this.buildPinned(box);
    const list = box;
    box.createDiv('onl-sep');

    // 先画这个库的书架（书架还能嵌书架：一个书架下面是它的子书架和直接放在它上面的笔记本）；再画不在任何书架上的笔记本
    // 书架那一行：点 → 收起或展开；右键 → shelfMenu；拖笔记本到这一行上 → 放到这个书架（setShelf）
    //   拖着书架放到这一行中间 → 变成它的子书架（setShelfParent）；放到上半 / 下半 → 排到它前面 / 后面（moveShelfTo）
    //   拖着页、分区停在收起的书架上半秒 → 书架展开，好接着放到里面的笔记本、分区上
    let first = true;
    const shelves = p.settings.shelves.filter((sh) => sh.tab === mode);
    const drawn = new Set();
    const drawShelfRow = (sh, depth, into) => {
      if (drawn.has(sh.id)) return;
      drawn.add(sh.id);
      const shelfHead = into.createDiv({ cls: 'onl-nb onl-gl-head onl-shelf-head' + (depth ? ' is-child' : '') });
      shelfHead.dataset.shelf = sh.id;
      setIcon(shelfHead.createDiv('onl-chev'), 'chevron-down');
      const shelfIcon = shelfHead.createSpan('onl-nb-icon');
      setIcon(shelfIcon, 'library');
      shelfIcon.style.color = p.shelfColor(sh);
      shelfHead.createSpan({ cls: 'onl-name', text: sh.name });
      shelfHead.createSpan({ cls: 'onl-shelf-count', text: String(p.shelfNotebooks(sh).length) });
      shelfHead.onclick = () => p.setShelfCollapsed(sh, !p.isShelfCollapsed(sh));
      shelfHead.oncontextmenu = (e) => p.shelfMenu(e, sh);
      p.makeDraggable(shelfHead, 'shelf', sh);
      let hover = 0;
      p.makeDropTarget(shelfHead, false, (drag, side, e) => {
        // 拖的是书架、放到同一个库的另一个书架行上 → 中间一截变子书架，靠上 / 靠下排到前面 / 后面
        if (drag.kind === 'shelf') {
          if (drag.item === sh || drag.item.tab !== sh.tab || p.shelfInside(drag.item, sh) || p.shelfInside(sh, drag.item)) return null;
          const r = shelfHead.getBoundingClientRect();
          const y = e && e.clientY != null ? e.clientY - r.top : r.height / 2;
          if (y > r.height * 0.3 && y < r.height * 0.7) return { mark: 'into', run: () => p.setShelfParent(drag.item, sh) };
          return { mark: side, run: () => p.moveShelfTo(drag.item, sh, side === 'after') };
        }
        // 拖的是笔记本、放到这一行上 → 放到这个书架
        if (drag.kind === 'notebook' && p.shelfOfNb(drag.item) !== sh) return { mark: 'into', run: () => p.setShelf(drag.item, sh) };
        if (p.isShelfCollapsed(sh) && !hover) hover = window.setTimeout(() => { hover = 0; if (p.drag) p.setShelfCollapsed(sh, false); }, 500);
        return null;
      });
      shelfHead.addEventListener('dragleave', (e) => { if (e.relatedTarget && shelfHead.contains(e.relatedTarget)) return; window.clearTimeout(hover); hover = 0; });
      const shelfList = into.createDiv('onl-gl-list onl-shelf-list' + (depth ? ' onl-shelf-children' : ''));
      shelfList.dataset.shelf = sh.id;
      // 子书架先画（缩进一层），再画直接放在这个书架上的笔记本
      for (const kid of p.shelfChildren(sh)) drawShelfRow(kid, depth + 1, shelfList);
      const nbs = notebooks.filter((nb) => p.shelfOfNb(nb) === sh);
      nbs.forEach((nb, i) => { if (i) shelfList.createDiv('onl-sep'); this.drawNotebook(shelfList, nb); });
      // 拖着笔记本放到这个书架里面的空白处 → 放进这个书架；拖着书架放进来 → 变成它的最后一个子书架
      p.makeDropTarget(shelfList, false, (drag, side, e) => {
        if (e.target !== shelfList) return null;
        if (drag.kind === 'shelf' && drag.item !== sh && drag.item.tab === sh.tab && !p.shelfInside(drag.item, sh) && !p.shelfInside(sh, drag.item)) return { mark: 'into', run: () => p.setShelfParent(drag.item, sh) };
        if (drag.kind !== 'notebook' || p.shelfOfNb(drag.item) === sh) return null;
        return { mark: 'into', run: () => p.setShelf(drag.item, sh) };
      });
    };
    for (const sh of shelves.filter((x) => !p.shelfParent(x))) {
      if (!first) list.createDiv('onl-sep');
      first = false;
      drawShelfRow(sh, 0, list);
    }
    const unfiled = notebooks.filter((nb) => !shelves.includes(p.shelfOfNb(nb)));
    unfiled.forEach((nb, i) => { if (i || !first) list.createDiv('onl-sep'); first = false; this.drawNotebook(list, nb); });
    // 拖着书架放到左栏最下面的空白处 → 拿回顶层，移到本库书架的最后面
    p.makeDropTarget(list, false, (drag, side, e) => {
      if (e.target !== list) return null;
      if (drag.kind === 'shelf' && drag.item.tab === mode) return { mark: 'into', run: () => p.moveShelfToEnd(drag.item) };
      return null;
    });
    // 右键左栏下面的空白处（不在任何一行上）→ 新建笔记本、新建书架
    box.oncontextmenu = (e) => { if (e.target === box || e.target === list) { e.preventDefault(); p.navBlankMenu(e); } };
    // 收起的笔记本：这一栏有收起来的笔记本才出现，贴在笔记本这一栏的最底下（笔记本少 → 待在底部；多到要滚 → 固定在底部不跟着走）
    //   最底下一行：淡色的收纳盒图标 + 收起了几个；点它 → 展开或折起收起的笔记本（settings.stashOpen 记着，默认折起）
    //   展开时收起的笔记本出现在这一行上面，和列表里的笔记本一样能展开、打开分区，名字淡一些；太多 → 这一块自己滚
    //   打开收起的笔记本里的分区，不会把它放回列表；要放回 → 右键它选"放回列表"
    //   把列表里的笔记本拖到这一行上 → 收进来
    // 例：收起了 5 个 → 这一栏最底下"🗃 5"；点它 → 上面多出这 5 个笔记本
    if (this.stashedNbs.length) {
      const wrap = list.createDiv('onl-stash');
      if (p.settings.stashOpen) {
        const box2 = wrap.createDiv('onl-stash-list');
        this.stashedNbs.forEach((nb, i) => { if (i) box2.createDiv('onl-sep'); this.drawNotebook(box2, nb); });
      }
      // 你正在看的分区在某个收起的笔记本里、这一块又折着 → 图标深一些（has-current），看得出现在在这里面
      const curNb = p.currentSection() && p.notebookOf(p.currentSection());
      const head = wrap.createDiv({ cls: 'onl-stash-head' + (p.settings.stashOpen ? ' is-open' : '') + (!p.settings.stashOpen && this.stashedNbs.includes(curNb) ? ' has-current' : ''), attr: { 'aria-label': `收起的笔记本（${this.stashedNbs.length} 个）` } });
      setIcon(head.createSpan('onl-stash-icon'), 'archive');
      head.createSpan({ cls: 'onl-stash-count', text: String(this.stashedNbs.length) });
      head.onclick = () => { p.settings.stashOpen = !p.settings.stashOpen; p.save(); p.refresh(); };
      p.makeDropTarget(head, false, (drag) => (drag.kind === 'notebook' && !p.settings.stashed[drag.item.path] ? { mark: 'into', run: () => p.setStashed(drag.item, true) } : null));
      // 笔记本少、下面有空：把这一块往下推到底（上边距 = 空出来的高度）；这一栏大小变了、内容变了 → 重新算
      const fit = () => {
        if (!wrap.isConnected) return;
        wrap.style.marginTop = '';
        // 空出来的高度 = 这一栏的底边（去掉下内边距）− 这一块的底边；内容多到要滚时是负的 → 不推
        const gap = box.getBoundingClientRect().bottom - parseFloat(getComputedStyle(box).paddingBottom || '0') - wrap.getBoundingClientRect().bottom;
        if (gap > 1) wrap.style.marginTop = (parseFloat(getComputedStyle(wrap).marginTop) + gap) + 'px';
        // 内容多到要滚（gap 不大于 1）→ 这一块固定在底部，铺上左栏实际的底色，盖住滚上来的行；不滚 → 不铺底色
        let bg = '';
        if (gap <= 1) for (let el = box; el && !bg; el = el.parentElement) { const c = getComputedStyle(el).backgroundColor; if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') bg = c; }
        wrap.style.backgroundColor = bg;
      };
      requestAnimationFrame(fit);
      if (this._stashRO) this._stashRO.disconnect();
      this._stashRO = new ResizeObserver(() => requestAnimationFrame(fit));
      this._stashRO.observe(box);
    } else if (this._stashRO) { this._stashRO.disconnect(); this._stashRO = null; }
  }

  // 画一个笔记本：笔记本那一行，加上它下面的分区
  drawNotebook(list, nb) {
    const p = this.plugin;
    const box = list;
    const secs = p.shownSections(nb);
    const group = box.createDiv('onl-group');
    group.dataset.path = nb.path;
    const row = group.createDiv('onl-nb');
    // 这个笔记本里有没有分区？
    //   有 → 显示箭头（展开时朝下，收起时转成朝右）
    //   没有 → 箭头位置留空，免得箭头朝下、下面却什么都没有
    const chev = row.createDiv('onl-chev');
    if (secs.length) setIcon(chev, 'chevron-down');
    row.createDiv('onl-nb-icon').innerHTML = notebookSvg(p.notebookColor(nb));
    row.createSpan({ cls: 'onl-name', text: nb.name });
    // 展开 / 收起这个笔记本（左栏下面的分区露出来 / 藏起来）
    const setOpen = (open) => {
      p.settings.collapsed[nb.path] = !open;
      p.sound.play(open ? 'coverOpen' : 'coverClose', { vol: 0.6 });
      p.save();
      group.toggleClass('is-collapsed', !open);
    };
    // 点笔记本这一行（照 OneNote：点笔记本就是打开它）：
    //   点的是前面的箭头 → 只展开或收起，不打开
    //   导入的论文（笔记本里有 PDF）、收着、PDF 还没开 → 第一下只开 PDF（快速阅览），不展开
    //   一个分区都没有 → 展开，在它下面出现"新建分区"的输入框（按 Esc 取消）
    //   展开着、而且是现在选中的笔记本（正在看的分区在它里面）→ 收起，正文不换
    //   别的情况 → 展开，打开这个笔记本里上次看的分区（lastSection；没记过 → 第一个分区）；已经开着这个分区 → 不动
    //   离上一下不到 0.45 秒（双击的第二下）→ 不管：双击和单击一样，不会收起又展开、闪一下
    // 例：左栏"面试"收着，上次看的是"八股" → 点"面试" → 展开，正文换成"八股"上次看的那一页；再点一下"面试" → 收起
    row.onclick = async (e) => {
      // 记成选中的（按回车改名，见 pickForRename）
      p.pickForRename(nb, this.contentEl);
      if (e.target instanceof Element && e.target.closest('.onl-chev')) { setOpen(p.nbCollapsed(nb)); return; }
      const quick = Date.now() - (row._t || 0) < 450;
      row._t = Date.now();
      if (quick) return;
      const cur = p.currentSection();
      if (!p.nbCollapsed(nb) && cur && p.notebookOf(cur) === nb) { setOpen(false); return; }
      if (p.nbCollapsed(nb) && !p.pdfLeafOfNotebook(nb)) {
        const opened = await p.openNotebookPdf(nb);
        if (opened) { p.sound.play('coverOpen', { vol: 0.6 }); return; }
      }
      if (p.nbCollapsed(nb)) setOpen(true);
      if (!secs.length) { p.addSection(nb).then((sec) => { if (!sec) p.freshNb = nb; }); return; } // 按了 Esc → 记下这个空笔记本，接着新建的笔记放进它（newNoteHolder）
      const last = p.app.vault.getAbstractFileByPath(p.settings.lastSection[nb.path] || '');
      const sec = secs.includes(last) ? last : secs[0];
      if (p.currentSection() !== sec) await p.openSection(sec);
      p.keepFocus(this.contentEl);
    };
    // 改名：单击选中，再按回车（和 Mac 访达一样，见 pickForRename）
    row.oncontextmenu = (e) => p.notebookMenu(e, nb);
    p.makeDraggable(row, 'notebook', nb);
    p.makeDropTarget(row, false, (drag, side) => p.dropOnNotebook(nb, drag, side));

    const wrap = group.createDiv('onl-secs');
    const inner = wrap.createDiv('onl-secs-inner');
    for (const sec of secs) {
      const s = inner.createDiv('onl-sec');
      s.dataset.path = sec.path;
      s.createSpan('onl-pill').style.background = p.color(sec).pill;
      s.createSpan({ cls: 'onl-name', text: p.displayName(sec) });
      // 单击 → 打开，并记成选中的：再按回车改名（pickForRename）；笔记本文件夹自己那个分区和笔记本同名，改的是笔记本的名字
      s.onclick = async () => { p.pickForRename(sec, this.contentEl); await p.openSection(sec); p.keepFocus(this.contentEl); };
      s.oncontextmenu = (e) => p.sectionMenu(e, sec);
      if (!p.isNotebookItself(sec)) p.makeDraggable(s, 'section', sec);
      p.makeDropTarget(s, false, (drag, side) => p.dropOnSection(sec, drag, side));
    }
  }

  // 笔记本、资源库两栏最上面的"置顶"区：右键笔记本、分区、子文件夹、页选"置顶"放进来的东西（settings.pinned），不管它在哪个笔记本、哪一栏
  // 置顶区里一个都没有 → 不画这一块
  // 每一行：前面一个小图标（笔记本是本子、分区和子文件夹是分区颜色的竖条、页是一张纸），后面是名字
  //   点一行 → openPinned（打开它）
  //   右键一行 → 和在原来的地方右键它一样的菜单（里面有"取消置顶"）
  //   拖一行到另一行的上半截 / 下半截 → 放到那一行前面 / 后面
  // 例：置顶了分区"2026项目-新"和页"2.3 概率公理" → 置顶区两行，点"2.3 概率公理"打开这一页，左栏换到资源库
  buildPinned(box) {
    const p = this.plugin;
    const items = p.pinnedItems();
    if (!items.length) return;
    const wrap = box.createDiv('onl-pins');
    wrap.createDiv({ cls: 'onl-pins-head', text: '置顶' });
    for (const x of items) {
      const f = x.file;
      const row = wrap.createDiv(`onl-pin-item is-${x.kind}`);
      row.dataset.path = f.path;
      const icon = row.createSpan('onl-pin-icon');
      if (x.kind === 'notebook') icon.innerHTML = notebookSvg(p.notebookColor(f));
      else if (x.kind === 'page') setIcon(icon, 'file-text');
      else icon.createSpan('onl-pill').style.background = p.color(x.kind === 'sub' ? f.parent : f).pill;
      row.createSpan({ cls: 'onl-name', text: x.kind === 'page' ? f.basename : x.kind === 'section' ? p.displayName(f) : f.name });
      row.onclick = () => p.openPinned(x);
      row.oncontextmenu = (e) => (x.kind === 'page' ? p.pageMenu(e, f) : p.itemMenu(e, x.kind, f));
      p.makeDraggable(row, 'pin', f);
      p.makeDropTarget(row, false, (drag, side) => {
        if (drag.kind !== 'pin' || drag.item === f) return null;
        return { mark: side, run: () => {
          const list = p.settings.pinned, from = list.find((y) => y.path === drag.item.path);
          if (!from) return;
          list.splice(list.indexOf(from), 1);
          const at = list.findIndex((y) => y.path === f.path);
          list.splice(at + (side === 'after' ? 1 : 0), 0, from);
          p.save();
          p.refresh();
        } };
      });
    }
  }

  // 只更新状态，不重画：哪个笔记本、哪个分区是选中的，哪些笔记本是收起的
  updateState() {
    const p = this.plugin;
    const active = this.app.workspace.getActiveFile();
    const cur = p.currentSection();
    const curNb = cur ? p.notebookOf(cur).path : '';
    this.contentEl.querySelectorAll('.onl-group').forEach((g) => {
      g.toggleClass('is-collapsed', p.settings.collapsed[g.dataset.path] !== false);
      g.querySelector('.onl-nb').toggleClass('is-active', g.dataset.path === curNb);
    });
    this.contentEl.querySelectorAll('.onl-sec').forEach((s) => s.toggleClass('is-active', !!cur && s.dataset.path === cur.path));
    // 书架收起了没有（shelfCollapsed）：收起 → 箭头朝右，下面的笔记本藏起来；展开 → 箭头朝下，笔记本显示
    this.contentEl.querySelectorAll('.onl-shelf-head').forEach((h) => {
      const shut = p.settings.shelfCollapsed[h.dataset.shelf] !== false;
      h.toggleClass('is-collapsed', shut);
      h.nextElementSibling.toggle(!shut);
    });
    // 置顶区里哪一行白底：页 → 正在看的就是这一页；子文件夹 → 正在看的页在这个子文件夹里；分区、笔记本 → 是左栏现在选中的那个分区、笔记本
    const holder = active ? p.holderOf(active) : null;
    this.contentEl.querySelectorAll('.onl-pin-item').forEach((r) => {
      const path = r.dataset.path;
      const on = r.hasClass('is-page') ? !!active && active.path === path
        : r.hasClass('is-sub') ? !!holder && holder.path === path
        : r.hasClass('is-section') ? !!cur && cur.path === path
        : curNb === path;
      r.toggleClass('is-active', on);
    });
  }
}

// ---------- 右栏：当前分区里的页 ----------
class PagesView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.sig = null;
    this.selected = new Set(); // 多选中的页（页文件路径）；换了分区就清空
    this.anchor = null;        // 上一次单击或 Ctrl+单击的那一页的路径，Shift+单击时从它选到点的那一页
  }
  getViewType() { return PAGES_VIEW; }
  getDisplayText() { return '页'; }
  getIcon() { return 'files'; }
  async onOpen() {
    // 键盘：先点一下右栏，再按
    //   Ctrl+A → 选中这个分区里的所有页
    //   Esc    → 取消选择
    this.contentEl.tabIndex = 0;
    this.registerDomEvent(this.contentEl, 'keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        this.pages.forEach((pg) => this.selected.add(pg.path));
        this.applySelection();
      } else if (e.key === 'Escape' && this.selected.size) {
        this.selected.clear();
        this.applySelection();
      }
    });
    // 从电脑文件夹（或 Obsidian 左边的文件列表）把 PDF、笔记拖到这一栏 → 放进当前分区，作为一页
    // 挂在 containerEl 上：页列表和上面的标题条都算这一栏，落在哪儿都能接住
    this.plugin.makeFileDropZone(this.containerEl, async (pages) => {
      const sec = this.plugin.holderFor();
      if (!sec) { new Notice('先在左栏选一个分区'); return; }
      await this.plugin.moveMany(pages, sec);
      new Notice(pages.length > 1 ? `已把 ${pages.length} 个文件放进"${sec.name}"` : `已把"${pages[0].basename}"放进"${sec.name}"`);
    });
    this.render();
  }

  // force 为 true → 不管和上次画的一不一样，整个重画
  render(force) {
    const p = this.plugin;
    // sec：当前分区。右栏列它的全部页：直接放在分区里的，再是每个子文件夹里的（pageGroups）
    const sec = p.currentSection();
    const groups = sec ? p.pageGroups(sec) : [];
    const all = [], pages = [], levels = new Map();
    // 子页：每一页缩进几级；父页收起时它的子页不列出来
    for (const g of groups) {
      const lvs = p.pageLevels(g.folder, g.pages);
      g.rows = [];
      let hideDeeperThan = Infinity; // 正在跳过某个收起的父页的子页：缩进比这个数多的都跳过
      for (const pg of g.pages) {
        const lv = lvs.get(pg.path);
        levels.set(pg.path, lv);
        all.push(pg);
        if (lv > hideDeeperThan) continue;
        hideDeeperThan = p.settings.pageFold[pg.path] ? lv : Infinity;
        g.rows.push(pg); pages.push(pg);
      }
    }
    this.all = all;
    this.levels = levels;
    this.pages = pages;
    this.sec = sec;
    // 分区、每个文件夹、页（名字和顺序）、排序方式、缩进、收起和上次画的一样吗？一样 → 只更新选中的那一页；不一样 → 整个重画
    const sig = (sec ? sec.path : '') + '|' + groups.map((g) => `${g.folder.path}:${g.title}:${p.sortOf(g.folder)}`).join(',') + '|' + pages.map((f) => `${f.path}:${levels.get(f.path)}:${p.settings.pageFold[f.path] ? 1 : 0}:${p.settings.pageMark[f.path] || ''}:${p.displayName(f)}`).join(',') + '|' +
      pages.map((f) => { const b = p.bookInfo(f); return b ? `${b.start}-${b.end}` : ''; }).join(',');
    if (sig !== this.sig) {
      // 换了分区 → 页列表淡入一次、清空多选；同一个地方改名、拖动 → 不做淡入，多选里去掉已经不在的页
      const switched = !this.sig || this.sig.split('|')[0] !== (sec ? sec.path : '');
      if (switched) { this.selected.clear(); this.anchor = null; }
      else { const keep = new Set(pages.map((f) => f.path)); for (const x of [...this.selected]) if (!keep.has(x)) this.selected.delete(x); }
      this.sig = sig;
      this.build(sec, groups, switched);
    }
    // 哪一页标成选中：中间开着的那一页在这一栏的列表里 → 它；不在 → 这个分区上次打开的页
    //   单页模式的书页不放在章节文件夹里，但每个章节、小节都列着它 → 开着书页时，点哪个章节都标着它
    // "中间开着的那一页"看打开页面的那个窗口里实际开着哪个文件（shownFile），不用 getActiveFile：
    //   在右栏点一页时，插件在中间窗口里打开它，但没有把中间窗口设成当前窗口，getActiveFile 还是上一页 → 深色底会停在上一页
    const active = p.shownFile();
    const cur = p.holderFor(sec);
    const openPath = active && pages.includes(active) ? active.path : (sec && p.settings.lastPage[cur.path]) || '';
    this.contentEl.querySelectorAll('.onl-page-item').forEach((r) => r.toggleClass('is-active', r.dataset.path === openPath));
    // 单页模式的论文：现在 PDF 停在哪一节 → 那一节的那一行深一些
    this.contentEl.querySelectorAll('.onl-page-group.is-jump').forEach((r) => r.toggleClass('is-active', !!cur && r.dataset.path === cur.path));
    this.applySelection();
  }

  // 多选中的页（按右栏里从上到下的顺序）
  selectedPages() { return this.pages.filter((pg) => this.selected.has(pg.path)); }

  // 按 this.selected 给每一行加或去掉 is-selected，并显示或藏起上方的"已选 N 页"条
  applySelection() {
    const n = this.selected.size;
    this.contentEl.querySelectorAll('.onl-page-item').forEach((r) => r.toggleClass('is-selected', this.selected.has(r.dataset.path)));
    if (this.selBar) {
      this.selBar.toggleClass('is-shown', n > 1);
      this.selCount.setText(`已选 ${n} 页`);
    }
  }

  build(sec, groups, switched) {
    const p = this.plugin;
    const box = this.contentEl;
    box.empty();
    box.addClass('onl-pages');

    // 以前最上面一排是"添加页"大按钮和排序按钮，占地方 → 添加页改成页列表最下面一行浅色的"+"；排序挪进右键空白处的菜单（pagesBlankMenu）

    // 选中两页以上时出现的一条：已选几页 + 三个按钮（移动到…、移动到新分区…、取消选择）
    this.selBar = box.createDiv('onl-selbar');
    this.selCount = this.selBar.createSpan('onl-selbar-count');
    const btn = (icon, label, fn) => {
      const b = this.selBar.createDiv({ cls: 'onl-icon-btn', attr: { 'aria-label': label } });
      setIcon(b, icon);
      b.onclick = fn;
    };
    btn('folder-input', '移动到…', () => {
      const sel = this.selectedPages();
      const items = p.allSections(true).filter((t) => !sel.every((pg) => pg.parent === t.folder));
      new PickModal(this.app, items, `把这 ${sel.length} 页移动到哪个分区？`, (t) => p.moveMany(sel, t.folder)).open();
    });
    btn('folder-plus', '移动到新分区…', () => p.moveToNewSection(this.selectedPages()));
    btn('x', '取消选择', () => { this.selected.clear(); this.applySelection(); });

    if (!sec) return;
    // 单击页列表下面的空白处（不是哪一页、不是上面的按钮）→ 取消多选
    box.onclick = (e) => {
      if (!(e.target instanceof Element) || e.target.closest('.onl-page-item, .onl-page-group, .onl-page-add, .onl-selbar')) return;
      if (this.selected.size) { this.selected.clear(); this.applySelection(); }
    };
    // 右键页列表下面的空白处（不是哪一页、不是上面的按钮）→ pagesBlankMenu
    box.oncontextmenu = (e) => {
      if (!(e.target instanceof Element) || e.target.closest('.onl-page-item, .onl-page-group, .onl-page-add, .onl-selbar')) return;
      e.preventDefault();
      p.pagesBlankMenu(e, sec);
    };
    const list = box.createDiv('onl-page-list' + (switched ? ' is-fresh' : ''));
    // 页列表最下面一行浅色的"+"：点了新建一页（addPage），放在正看着的那一页旁边；一页都没有时它就在最上面
    const addRow = box.createDiv({ cls: 'onl-page-add', attr: { 'aria-label': '添加页' } });
    setIcon(addRow.createSpan('onl-page-add-icon'), 'plus');
    addRow.onclick = () => p.addPage(p.holderFor(sec));
    for (const g of groups) {
      if (g.jump) this.drawJump(list, g);
      for (const page of g.rows) this.drawPage(list, page, g);
    }
  }

  // 单页模式论文里的一节（g.folder 是这一节的文件夹）：节名 + 页码；点它 → PDF 跳到这一节；右键 → 这一节的菜单
  drawJump(list, g) {
    const p = this.plugin;
    const row = list.createDiv({ cls: 'onl-page-group is-jump' });
    row.dataset.path = g.folder.path;
    row.createSpan({ cls: 'onl-page-name', text: g.title, attr: { title: g.title } });
    const e0 = p.outlineEntry(g.folder);
    row.createSpan({ cls: 'onl-page-range', text: e0.start === e0.end ? `${e0.start}` : `${e0.start}–${e0.end}` });
    row.onclick = () => p.openHolder(g.folder);
    row.oncontextmenu = (e) => { e.preventDefault(); p.subMenu(e, g.folder); };
    p.makeDraggable(row, 'sub', g.folder);
    p.makeDropTarget(row, true, (drag, side) => p.dropOnSub(g.folder, drag, side));
  }

  // 一页一行；g.folder 是它所在的文件夹
  drawPage(list, page, g) {
      const p = this.plugin, sec = g.folder;
      const row = list.createDiv({ cls: 'onl-page-item' });
      // 子页往右缩进：每一级多缩进一格（styles.css 里的 --onl-lvl）
      const lv = this.levels.get(page.path) || 0;
      row.style.setProperty('--onl-lvl', String(lv));
      // 有子页的页（下面紧跟着缩进更多的页）：左边一个箭头，点它收起或展开子页（不打开这一页）
      const idx = this.all.indexOf(page);
      const next = this.all[idx + 1];
      if (next && this.levels.get(next.path) > lv) {
        const chev = row.createSpan({ cls: 'onl-page-chev' + (p.settings.pageFold[page.path] ? ' is-folded' : ''), attr: { 'aria-label': p.settings.pageFold[page.path] ? '展开子页' : '收起子页' } });
        setIcon(chev, 'chevron-down');
        chev.onclick = (e) => { e.stopPropagation(); p.togglePageFold(page); };
      }
      // 右键"标红旗""标黄星"过的页：名字左边挂一个红旗或黄星（照 Things），放在名字左边本来就空着的地方，名字的位置不动
      //   这一页有折叠箭头（左边那块空地被箭头占了）→ 标记排在箭头和名字之间，名字往右让出一个标记的位置（is-marked）
      const mk = PAGE_MARKS[p.settings.pageMark[page.path]];
      if (mk) {
        const ic = row.createSpan({ cls: 'onl-page-mark onl-mark-icon' + (mk.fill ? ' is-filled' : ''), attr: { 'aria-label': mk.name } });
        setIcon(ic, mk.icon);
        ic.style.color = mk.color;
        row.addClass('is-marked');
      }
      // PDF 页：名字前面加一个小小的 PDF 图标，和笔记区分开
      if (page.extension === 'pdf') setIcon(row.createSpan('onl-page-pdf'), 'file-text');
      row.createSpan({ cls: 'onl-page-name', text: p.displayName(page) });
      // 导入的书里的小节页：后面淡淡地写上它对应 PDF 的页码，比如"4–8"
      //   单页模式的书页列在章节、小节下面时，写这个章节、小节自己的页码（outlineEntry），不写整本书的
      //   例：选中"2 方法"（onl-outline.json 里是 6–18）→ 书页后面写"6–18"，不是"1–30"
      const bi = (p.isBookPage(page) && p.outlineEntry(sec)) || p.bookInfo(page);
      if (bi) row.createSpan({ cls: 'onl-page-range', text: bi.start === bi.end ? `${bi.start}` : `${bi.start}–${bi.end}` });
      row.dataset.path = page.path;
      // 单击：
      //   按着 Ctrl（Mac 上是 Command）→ 这一页加进多选，或者从多选里去掉；不打开
      //   按着 Shift → 从上一次点的那一页到这一页，中间的全部选中；不打开
      //   都没按 → 清空多选，打开这一页
      row.onclick = (e) => {
        if (e.ctrlKey || e.metaKey) {
          if (this.selected.has(page.path)) this.selected.delete(page.path);
          else this.selected.add(page.path);
          this.anchor = page.path;
          this.applySelection();
          return;
        }
        if (e.shiftKey && this.anchor) {
          const order = this.pages.map((f) => f.path);
          const a = order.indexOf(this.anchor), b = order.indexOf(page.path);
          if (a >= 0 && b >= 0) {
            for (let i = Math.min(a, b); i <= Math.max(a, b); i++) this.selected.add(order[i]);
            this.applySelection();
            return;
          }
        }
        this.selected.clear();
        this.anchor = page.path;
        this.applySelection();
        // 单击 → 打开，并记成选中的：再按回车改名（pickForRename）；焦点留在右栏，回车才不会打进正文
        p.pickForRename(page, this.contentEl);
        p.openPage(page).then(() => p.keepFocus(this.contentEl));
      };
      // 改名：单击选中，再按回车（和 Mac 访达一样，见 pickForRename）；双击不改名
      row.oncontextmenu = (e) => p.pageMenu(e, page, this.selectedPages());
      p.makeDraggable(row, 'page', page);
      // 拖的这一页在多选里、并且选了不止一页 → 选中的页一起拖；拖动时鼠标旁边显示"N 页"
      // 不是多选、但这一页有子页 → 子页跟着一起拖（和 OneNote 一样）
      row.addEventListener('dragstart', (e) => {
        const sel = this.selectedPages();
        const block = p.pageBlock(this.all, this.levels, page);
        if (!(sel.length > 1 && this.selected.has(page.path)) && block.length > 1 && p.drag) p.drag.items = block;
        // 记下开始拖时鼠标的横坐标：放下时按往右（往左）拖了多远决定缩进几级
        if (p.drag) p.drag.startX = e.clientX;
        if (sel.length > 1 && this.selected.has(page.path) && p.drag) {
          p.drag.items = sel;
          list.querySelectorAll('.onl-page-item.is-selected').forEach((r) => r.addClass('is-dragging'));
          const ghost = document.body.createDiv({ cls: 'onl-drag-ghost', text: `${sel.length} 页` });
          e.dataTransfer.setDragImage(ghost, 12, 12);
          setTimeout(() => ghost.remove(), 0);
        }
      });
      // 拖到右栏里的另一页上 → 放到这一页的前面或后面（多选拖动时，选中的几页按原来的先后一起放过去）
      // 放下后缩进几级（是不是谁的子页）由鼠标往右拖了多远决定，和 OneNote 一样：
      //   1. 想要的级别 = 拖的那一页原来的级别 + 鼠标往右移了几个 24 像素（往左移就是减）
      //   2. 最少 0 级；最多比放下后紧挨在它上面的那一页多 1 级（上面没有页时只能是 0 级）；也不能让它的子页超过 2 级
      //   例：拖 0 级的"无标题页"，往右拖了 30 像素，放到"2.2.1 定义"（0 级）的下面 → 1 级，成为"2.2.1 定义"的子页
      // 拖到自己身上（原地左右拖）→ 位置不变，只按上面的规则改缩进
      p.makeDropTarget(row, false, (drag, side, e) => {
        if (drag.kind !== 'page') return null;
        const items = drag.items || [drag.item];
        const self = items[0] === page;
        if (items.includes(page) && !self) return null;
        // 放下后紧挨在拖的页上面的那一页：放在 page 后面 → page；放在 page 前面（或原地）→ page 上面那一行（跳过正在拖的页）
        const vis = this.pages.filter((pg) => !items.includes(pg) || pg === page);
        let above = side === 'after' && !self ? page : vis[vis.indexOf(page) - 1];
        if (above && items.includes(above)) above = null;
        const lv0 = this.levels.get(items[0].path) || 0;
        const depth = Math.max(...items.map((it) => this.levels.get(it.path) || 0)) - lv0;
        const want = lv0 + Math.round(((e ? e.clientX : drag.startX) - (drag.startX || 0)) / 24);
        const max = Math.min(above ? (this.levels.get(above.path) || 0) + 1 : 0, 2 - depth);
        const lvl = Math.max(0, Math.min(want, max));
        if (self && lvl === lv0) return null;
        return { mark: self ? 'after' : side, lvl, run: async () => {
          // 从别的组拖来的 → 先放进这一页所在的文件夹（正开着的那一页还开着），再排到这个位置
          for (const it of items) if (it.parent !== sec) await p.moveInto(it, sec);
          p.dropPages(sec, items, page, side === 'after', lvl);
          const act = p.shownFile();
          if (act && items.includes(act)) p.setCurrent(sec);
        } };
      });
  }
}

// ---------- 弹窗 ----------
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
    // 拼音还没上屏时的回车是给输入法的，不提交
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) submit(); });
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

// 从一串目标里选一个：输入文字可以筛选；items 每个是 { label, folder }，选中后调用 onPick(选中的那一个)
class PickModal extends FuzzySuggestModal {
  constructor(app, items, label, onPick) {
    super(app);
    this.items = items; this.onPick = onPick;
    this.inputEl.setAttr('aria-label', label);
  }
  getItems() { return this.items; }
  getItemText(item) { return item.label; }
  onChooseItem(item) { this.onPick(item); }
}

// ---------- 设置页 ----------
// ---- 音效（从纸桌 paper-desk 搬来：录好的音效来自 sasshi，AGPL-3.0，见 third-party/paper-desk-sasshi-sounds-LICENSE.txt）----
// 录好的音效放在插件文件夹的 sounds/ 里，sounds/manifest.json 写着每种声音有哪几段（take）、每段的音量修正 gainDb、从第几秒开始 lead、放多久 duration
// play(kind)：kind 是 manifest 里的名字（tab 按键、pageTurn 翻页、coverOpen / coverClose 书封开合、pickUp 拿起、paperRustle 纸张沙沙、cardUnfold 卡片展开…），
//   每次随机挑一段，音高随机差一点点，听着不机械；60 毫秒内同一种只响一声
// impact(material, strength)：东西落下，material 是 card 或 paper，strength 0–1 越大越重（分轻、中、重三档）
// tick(kind)：刻度尺的"咔哒"（现场算出来的，照纸桌切换页面那条刻度尺）：line 一格一格、month 跨大格、travel 快速滑过
// type()：打字声（照听雨来信）
// 设置里 soundOn 关了 → 都不响；typeSound 只管打字声
// 例：左栏点开一页 → play('pageTurn')，响一声翻页；拖页 → play('pickUp')，响一声拿起
// 音效分成这几类，每类一根音量条（插件设置里），0 就是这一类不响；master 是总音量
// 例：觉得翻页太吵 → 把"换页"拖到 0，换页就不响了，换子文件夹、换分区照响
const SOUND_CATS = [
  ['master', '总音量', 60], ['button', '按键', 70],
  ['page', '换页', 0], ['section', '换分区（点左栏的分区）', 60],
  ['cover', '笔记本展开、收起', 60], ['drag', '拖卡片（拿起、放下）', 60], ['paper', '纸张（便笺菜单）', 60],
  ['tick', '刻度咔哒（拖音量条）', 50], ['type', '打字声', 60],
];
const SOUND_VOL_DEFAULTS = Object.fromEntries(SOUND_CATS.map(([k, , v]) => [k, v]));
// 每种声音默认属于哪一类（翻页那几种由 flip 按换页 / 换子文件夹 / 换分区另外指定）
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
  // 例：总音量 60、换子文件夹 60 → 0.36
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
  // kind：'page' 换页 / 'sub' 换子文件夹（点正文上方的彩色标签）/ 'section' 换分区（点左栏的分区）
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

// 设置里的一行 row：名字前面放图标 icon；返回 row，后面可以接着加开关、滑块
function setIconRow(row, icon) {
  const el = createSpan('onl-set-icon');
  setIcon(el, icon);
  row.nameEl.prepend(el);
  return row;
}

class OneNoteSettingTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const p = this.plugin;
    const s = p.settings;
    const box = this.containerEl;
    box.empty();
    box.addClass('onl-settings');
    setIconRow(new Setting(box).setName('根文件夹'), 'folder-root')
      .addText((t) => t.setValue(s.rootPath).onChange(async (v) => {
        s.rootPath = v;
        await p.save();
        p.refresh();
      }));
    // 正文右键菜单：每一项一个开关，关掉的不显示（见 filterEditorMenu）；列的是你右键时出现过的项
    //   macOS 自己加在最下面的"自动填充""服务"插件管不到，不列
    const seen = s.editorMenuSeen || [];
    if (seen.length) new Setting(box).setName('正文右键菜单').setHeading(); // 还没右键过 → 没有东西可列，这一块不显示
    for (const k of seen) {
      new Setting(box).setName(k).addToggle((t) => t.setValue(!(s.editorMenuHidden || []).includes(k)).onChange(async (v) => {
        s.editorMenuHidden = (s.editorMenuHidden || []).filter((x) => x !== k);
        if (!v) s.editorMenuHidden.push(k);
        await p.save();
      }));
    }
    // 快捷键：搜索、专注模式、荧光笔五种颜色，每条命令一行；点右边的框 → 按下想要的组合键（要带 ⌘ ⌥ ⌃ ⇧ 里至少一个）→ 记进 Obsidian 自己的快捷键设置（hotkeyManager）
    //   × → 清掉这一条的快捷键；按 Esc → 不改
    //   在 Obsidian 的"设置 → 快捷键"里搜"OneNote 布局"也能看到、改这几条
    // mark：荧光笔那几行前面画一个这种颜色的色块（null → 橡皮）；不传 → 不画
    // icon：没有色块的那几行，名字前面放的图标
    const keyRow = (id, name, mark, icon) => {
      const full = `${p.manifest.id}:${id}`;
      const row = new Setting(box).setName(name);
      if (mark !== undefined) {
        const sw = row.nameEl.createSpan({ cls: 'onl-markpal-dot onl-key-dot ' + (mark ? 'onl-markpal-' + mark : 'onl-key-erase') });
        row.nameEl.prepend(sw);
        if (!mark) setIcon(sw, 'eraser');
      }
      if (icon) setIconRow(row, icon);
      const field = row.controlEl.createDiv({ cls: 'onl-key-field', attr: { 'aria-label': '点一下，再按快捷键' } });
      const show = () => { const k = p.hotkeyText(full); if (k) field.setText(k); else { field.empty(); setIcon(field, 'keyboard'); } }; // 没设过快捷键 → 键盘图标
      show();
      field.setAttr('tabindex', '0');
      field.onclick = () => {
        field.empty(); setIcon(field, 'keyboard'); // 等你按键：框变蓝，键盘图标一明一暗
        field.addClass('is-recording');
        const onKey = (e) => {
          if (['Meta', 'Control', 'Alt', 'Shift'].includes(e.key)) return;
          e.preventDefault(); e.stopPropagation();
          field.removeEventListener('keydown', onKey, true);
          field.removeClass('is-recording');
          if (e.key === 'Escape') { show(); return; }
          const mods = [];
          if (Platform.isMacOS ? e.metaKey : e.ctrlKey) mods.push('Mod');
          if (Platform.isMacOS && e.ctrlKey) mods.push('Ctrl');
          if (e.altKey) mods.push('Alt');
          if (e.shiftKey) mods.push('Shift');
          if (!mods.length) { new Notice('快捷键要带 ⌘、⌥、⌃、⇧ 里至少一个'); show(); return; }
          // 按键名：字母、数字用键盘上那个键（e.code），按着 ⌥ 时 e.key 会变成特殊符号
          const m = /^(Key|Digit)(.)$/.exec(e.code);
          const key = m ? m[2] : e.key.length === 1 ? e.key.toUpperCase() : e.key;
          p.setHotkey(full, [{ modifiers: mods, key }]);
          show();
        };
        field.addEventListener('keydown', onKey, true);
        field.focus();
      };
      row.addExtraButton((b) => b.setIcon('x').setTooltip('清掉这条快捷键').onClick(() => { p.setHotkey(full, []); show(); }));
    };
    new Setting(box).setName('快捷键').setHeading();
    keyRow('global-search', '搜索', undefined, 'search');
    keyRow('recite', '专注（正文变空白）', undefined, 'eye-off');
    keyRow('focus-mode', '专注模式（只显示当前文件）', undefined, 'maximize-2');
    keyRow('strike', '删除线', undefined, 'strikethrough');
    keyRow('flag', '标红旗', undefined, 'flag');
    new Setting(box).setName('荧光笔快捷键').setHeading();
    for (const [id, name, c] of MARK_CMDS) keyRow(id, name, c);
    setIconRow(new Setting(box).setName('音效'), 'volume-2')
      .addToggle((t) => t.setValue(s.soundOn).onChange(async (v) => { s.soundOn = v; await p.save(); if (v) p.sound.play('tab'); }));
    setIconRow(new Setting(box).setName('打字声'), 'keyboard')
      .addToggle((t) => t.setValue(s.typeSound).onChange(async (v) => { s.typeSound = v; await p.save(); }));
    // 每一类音效一根音量条：拖到 0 这一类就不响；拖的时候放一声这一类的声音
    const vols = box.createDiv('onl-sound-vols');
    for (const [k, name] of SOUND_CATS) {
      new Setting(vols).setName(name).addSlider((sl) => sl.setLimits(0, 100, 5).setDynamicTooltip()
        .setValue(Object.assign({}, SOUND_VOL_DEFAULTS, s.soundVol || {})[k])
        .onChange(async (v) => { s.soundVol = Object.assign({}, s.soundVol || {}, { [k]: v }); p.sound.sample(k); await p.save(); }));
    }
    setIconRow(new Setting(box).setName('听雨来信主题'), 'cloud-rain')
      .addToggle((t) => t.setValue(s.tyl.on).onChange((v) => { if (v !== s.tyl.on) p.toggleTyl(); this.display(); }));
    setIconRow(new Setting(box).setName('头图主题'), 'image')
      .addButton((b) => b.setButtonText('调颜色…').onClick(() => p.openSkinSettings()))
      .addToggle((t) => t.setValue(s.skin.on).onChange((v) => { if (v !== s.skin.on) p.toggleSkin(); this.display(); }));
    setIconRow(new Setting(box).setName('笔记里显示属性'), 'list')
      .addToggle((t) => t.setValue(!!s.showProps).onChange(async (v) => {
        s.showProps = v;
        document.body.toggleClass('onl-hide-props', !v);
        await p.save();
      }));
    setIconRow(new Setting(box).setName('笔记正文宽度'), 'move-horizontal')
      .addSlider((sl) => sl.setLimits(0, 1600, 20).setValue(Math.max(0, Number(s.bodyWidth) || 0)).setDynamicTooltip()
        .onChange((v) => { s.bodyWidth = v; p.applyWidths(); p.save(); }));
    setIconRow(new Setting(box).setName('阅读样式'), 'book-open')
      .addToggle((t) => t.setValue(s.read.on).onChange((v) => { if (v !== s.read.on) p.toggleRead(); this.display(); }));
    setIconRow(new Setting(box).setName('Tufte 样式'), 'text-quote')
      .addToggle((t) => t.setValue(s.tufte.on).onChange(async (v) => { if (v !== s.tufte.on) await p.toggleTufte(); this.display(); }));
    setIconRow(new Setting(box).setName('Tufte 的右侧页边'), 'panel-right')
      .addSlider((sl) => sl.setLimits(0, 30, 1).setValue(Math.max(0, Math.min(30, Number.isFinite(Number(s.tufteGutter)) ? Number(s.tufteGutter) : 30))).setDynamicTooltip()
        .onChange((v) => { s.tufteGutter = v; p.applyWidths(); p.save(); }));
    setIconRow(new Setting(box).setName('窗口最上面那一行'), 'panel-top')
      .addDropdown((d) => d
        .addOption('always', '一直显示')
        .addOption('hover', '鼠标移到最上面时显示')
        .addOption('never', '一直隐藏')
        .setValue(s.topBar)
        .onChange(async (v) => {
          s.topBar = v;
          await p.save();
          p.applyTopBar();
        }));

    if (Platform.isDesktopApp) {
      // Obsidian 只在启动时读一次窗口样式，改完要重启整个 Obsidian；这个样式对主窗口和桌面小窗口同时生效
      const { ipcRenderer } = require('electron');
      let relaunchBtn = null;
      setIconRow(new Setting(box).setName('隐藏 Obsidian 原生边框'), 'app-window')
        .addButton((b) => { relaunchBtn = b; b.setCta().setButtonText('重启').onClick(() => this.app.relaunch()); b.buttonEl.hide(); })
        .addToggle((t) => t
          .setValue((ipcRenderer.sendSync('frame') || 'hidden') === 'hidden')
          .onChange(async (v) => { s.hideFrame = v; s.frameTries = 0; await p.save(); ipcRenderer.sendSync('frame', v ? 'hidden' : 'native'); relaunchBtn.buttonEl.show(); }));
    }

    new Setting(box).setName('读书').setHeading();
    setIconRow(new Setting(box).setName('左边 PDF 翻到下一节时，右边笔记跟着换'), 'arrow-right-left')
      .addToggle((t) => t.setValue(s.bookFollow).onChange((v) => { s.bookFollow = v; p.save(); }));

    new Setting(box).setName('悬浮目录').setHeading();
    const redrawOutlines = () => { p.save(); for (const o of p.outlines.values()) o.applyState(); };
    setIconRow(new Setting(box).setName('显示悬浮目录'), 'list-tree')
      .addToggle((t) => t.setValue(s.outlineEnabled).onChange((v) => { s.outlineEnabled = v; p.save(); p.syncOutlines(); }));
    setIconRow(new Setting(box).setName('目录的位置'), 'move')
      .addButton((b) => b.setButtonText('放回笔记右上角').onClick(() => p.setOutlinePos(null)));
    setIconRow(new Setting(box).setName('目录的大小'), 'scaling')
      .addButton((b) => b.setButtonText('恢复默认大小').onClick(() => p.setOutlineSize(null, null)));
    setIconRow(new Setting(box).setName('目录的透明度'), 'blend')
      .addSlider((sl) => sl.setLimits(20, 100, 5).setValue(s.outlineOpacity).setDynamicTooltip()
        .onChange((v) => { s.outlineOpacity = v; p.save(); for (const o of p.outlines.values()) o.applySize(); }));
    setIconRow(new Setting(box).setName('默认展开到第几级'), 'chevrons-up-down')
      .addDropdown((d) => {
        for (let i = 1; i <= 6; i++) d.addOption(String(i), `第 ${i} 级`);
        d.setValue(String(s.outlineLevel)).onChange((v) => { s.outlineLevel = Number(v); redrawOutlines(); });
      });
    setIconRow(new Setting(box).setName('读到哪一节自动展开那一节'), 'scan-eye')
      .addToggle((t) => t.setValue(s.outlineAuto).onChange((v) => { s.outlineAuto = v; redrawOutlines(); }));

    // 隐藏了的笔记本、分区、页：每一项后面一个"显示"按钮，点了就恢复显示
    const head = new Setting(box).setName('已隐藏').setHeading();
    const kinds = [['notebook', '笔记本'], ['section', '分区'], ['page', '页']];
    let any = false;
    for (const [kind, label] of kinds) {
      for (const path of Object.keys(s.hidden[kind]).sort()) {
        any = true;
        const f = p.app.vault.getAbstractFileByPath(path);
        const exists = !!f;
        // 子文件夹和分区都记在 hidden.section 里，显示时按文件夹的位置分开叫
        const name = kind === 'section' && p.isSub(f) ? '分组' : label;
        new Setting(box)
          .setName(`${name}：${path.replace(/\.md$/, '')}`)
          .setDesc(exists ? '' : '这个文件或文件夹已经不在了')
          .addButton((b) => b.setButtonText(exists ? '显示' : '移除').onClick(() => {
            delete s.hidden[kind][path];
            p.save();
            p.refresh();
            this.display();
          }));
      }
    }
    if (!any) head.settingEl.remove(); // 没有隐藏的东西 → 这一块不显示
    else {
      new Setting(box).addButton((b) => b.setButtonText('全部显示').onClick(() => {
        s.hidden = { notebook: {}, section: {}, page: {} };
        p.save();
        p.refresh();
        this.display();
      }));
    }
  }
}

// ---------- 悬浮目录 ----------
// 每个打开的笔记右上方浮着一个目录，它有两种样子：
//   收起时：一排短横线，一条横线代表目录里显示出来的一个标题，越深的标题横线越短；你正在读的那个标题的横线是紫色
//   展开时：一个白色面板，里面是标题树
// 什么时候展开（整个目录）：
//   鼠标移到横线上 0.12 秒 → 展开；鼠标离开面板 0.3 秒 → 收起
//   点面板右上角的图钉 → 一直展开，再点一次取消
// 标题树里哪些标题显示出来（目录里的层级）：
//   比"默认展开到第几级"（设置里改，默认 3）浅的标题，下面的子标题都显示
//   你正在读的那个标题和它所有上级标题，下面的子标题也显示（读到哪一节，那一节自动展开）
//   点标题前面的箭头 → 手动展开或收起这个标题；手动设过的以手动为准，直到这个视图换了别的笔记
//   例：默认展开到第 3 级，你正在读"奖励函数怎么设计"这个三级标题
//     → 一级、二级标题下面全显示，所有三级标题都显示
//     → 只有"奖励函数怎么设计"下面的四级问答显示，别的三级标题下面的问答收着
// 为了动画顺滑：整棵标题树只在标题变了的时候画一次；滚动、展开收起时只改 class，让 CSS 做过渡
// 目录的位置 pos（{ left, top }）→ 不出 Obsidian 窗口的位置
//   左右：目录宽 w 像素（设置的 outlineWidth，没设过是 280），left 在 0 到"窗口宽 - w"之间
//   上下：top 在 0 到"窗口高 - 60"之间（至少留 60 像素在窗口里，能抓到拖动手柄）
// 例：窗口宽 1500，拖到 left = 1400 → 改成 1220

function clampOutlinePos(pos, w = 280) {
  return {
    left: Math.max(0, Math.min(pos.left, window.innerWidth - w)),
    top: Math.max(0, Math.min(pos.top, window.innerHeight - 60)),
  };
}

// 便笺列表小窗口里的视图，照真的 Windows 便笺的列表（Windows 测试机上量的大小、颜色）：
//   最上面一行：+ 新建、齿轮（打开这个插件的设置）、× 关闭；下面是标题"便笺"、搜索框、一张张小卡片
//   卡片：最近改过的在最前面；底色是那张便笺的颜色，最多显示 5 行字，右上角是改动的时间；正开着的右下角有个折角
//   鼠标移到卡片上 → 底色变深一点，时间换成"…"；点"…"或右键 → 打开便笺 / 关闭便笺、删除笔记；双击 → 打开便笺
//   单击 → 选中这张；键盘 ↓ ↑ 换着选，回车打开，Esc 清空搜索框（onKey）
//   搜索框里打字 → 只留正文或笔记名字里有这几个字的卡片，正文里搜到的字涂黄（卡片上不显示笔记名字）
class StickyListView extends ItemView {
  constructor(leaf, plugin) { super(leaf); this.plugin = plugin; this.query = ''; plugin.hookStickyKeys(this); }
  getViewType() { return STICKY_LIST_VIEW; }
  getDisplayText() { return '便笺列表'; }
  getIcon() { return 'sticky-note'; }
  async onOpen() {
    const win = this.leaf.getContainer().win, p = this.plugin;
    if (win !== window) { win.document.body.dataset.onlList = '1'; p.applyDerivedWindow(win, true); }
    const root = this.contentEl;
    root.empty(); root.addClass('onl-slist');
    const top = root.createDiv('onl-slist-top');
    const button = (icon, label, fn) => { const b = top.createDiv('onl-slist-btn'); setIcon(b, icon); p.stickyTip(b, label, 'bottom'); b.onclick = fn; return b; };
    button('plus', '新建便笺', () => p.newStickyNote(win)).addClass('is-add');
    top.createDiv('onl-slist-space');
    button('settings', '设置', () => { window.electronWindow.focus(); this.app.setting.open(); this.app.setting.openTabById(p.manifest.id); }).addClass('is-set');
    button('x', '关闭', () => p.closeSmallWindow(this.leaf.getContainer().win)).addClass('is-close');
    root.createDiv({ cls: 'onl-slist-title', text: '便笺' });
    const box = root.createDiv('onl-slist-search');
    const input = box.createEl('input', { type: 'text', attr: { 'aria-label': '搜索', spellcheck: 'false' } });
    const clear = box.createDiv('onl-slist-clear'); setIcon(clear, 'x');
    const icon = box.createDiv('onl-slist-icon'); setIcon(icon, 'search');
    const changed = () => { this.query = input.value.trim(); clear.toggleClass('is-on', !!input.value); this.render(); };
    input.oninput = changed;
    clear.onclick = () => { input.value = ''; changed(); input.focus(); };
    this.cards = root.createDiv('onl-slist-cards');
    win.onlListKey = (e) => this.onKey(e, input, clear);
    await this.render();
  }
  async onClose() { const win = this.leaf.getContainer() && this.leaf.getContainer().win; if (win && win !== window && !win.closed) delete win.document.body.dataset.onlList; }

  // 选中第 i 张卡片（描一圈边），滚到看得见的地方；选中的是哪篇笔记记在 this.sel，重画以后还选着
  select(i) {
    const cards = [...this.cards.children], card = cards[Math.max(0, Math.min(i, cards.length - 1))];
    if (!card) return;
    cards.forEach((c) => c.toggleClass('is-sel', c === card));
    this.sel = card.dataset.path;
    card.scrollIntoView({ block: 'nearest' });
  }

  // 便笺列表里按键：
  //   ↓ ↑ → 选下一张、上一张；还没选过 → 选第一张
  //   回车 → 打开选中的那张；没选 → 什么都不做
  //   Esc → 搜索框里有字就清空（卡片的小菜单开着时，Esc 先收小菜单，见 stickyKey）
  // 返回要做的那件事（一个函数，由 stickyKey 去做）；不归它管的键 → 返回 null
  //   为什么不自己听键盘：Obsidian 比网页里的监听先拿到按键，Esc 会被它先用掉
  onKey(e, input, clear) {
    if (e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey) return null;
    const cards = [...this.cards.children], at = cards.findIndex((c) => c.dataset.path === this.sel);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') return () => this.select(at < 0 ? 0 : at + (e.key === 'ArrowDown' ? 1 : -1));
    const file = at >= 0 && this.app.vault.getAbstractFileByPath(this.sel);
    if (e.key === 'Enter' && file) return () => this.openCard(file);
    if (e.key === 'Escape' && input.value) return () => clear.click();
    return null;
  }

  // 正开着这篇笔记的便笺窗口；没开着 → null
  openWin(file) {
    for (const w of this.plugin._barWins || []) if (w !== window && !w.closed && w.document.body.hasClass('onl-sticky') && this.plugin.stickyPath(w) === file.path) return w;
    return null;
  }

  // 重画所有卡片；画的中途又来一次（turn 变了）→ 这一次不要了
  async render() {
    if (!this.cards) return;
    const turn = this.turn = (this.turn || 0) + 1, p = this.plugin, q = this.query.toLowerCase();
    const items = [];
    for (const file of p.stickyFiles()) {
      const body = p.stickyPlain(await this.app.vault.cachedRead(file));
      if (q && !body.toLowerCase().includes(q) && !file.basename.toLowerCase().includes(q)) continue;
      items.push({ file, body });
    }
    if (turn !== this.turn) return;
    const at = this.cards.scrollTop;
    this.cards.empty();
    // text 写进 el，里面和搜索框里一样的字包上 mark（涂黄）
    const fill = (el, text) => {
      if (!q) { el.appendText(text); return; }
      const low = text.toLowerCase(); let i = 0;
      for (let j = low.indexOf(q); j >= 0; j = low.indexOf(q, i)) { el.appendText(text.slice(i, j)); el.createEl('mark', { text: text.slice(j, j + q.length) }); i = j + q.length; }
      el.appendText(text.slice(i));
    };
    for (const { file, body } of items) {
      const c = STICKY_COLORS[p.settings.stickyColors[file.path] || 0];
      const card = this.cards.createDiv('onl-slist-card');
      card.style.setProperty('--onl-paper', c.paper); card.style.setProperty('--onl-ink', c.ink);
      card.toggleClass('is-dark', c.ink === '#FFFFFF');
      card.toggleClass('is-open', !!this.openWin(file));
      card.dataset.path = file.path;
      card.toggleClass('is-sel', file.path === this.sel);
      card.onclick = () => this.select([...this.cards.children].indexOf(card));
      const t = moment(file.stat.mtime);
      card.createDiv({ cls: 'onl-slist-time', text: t.isSame(moment(), 'day') ? t.format('HH:mm') : t.isSame(moment(), 'year') ? t.format('M月D日') : t.format('YYYY年M月D日') });
      const more = card.createDiv('onl-slist-more'); setIcon(more, 'more-horizontal');
      const text = card.createDiv('onl-slist-text');
      // 搜到的字在第 5 行以后 → 从有它的那一行开始显示，看得见涂黄的字
      const rows = body.split('\n'), hit = q ? rows.findIndex((t) => t.toLowerCase().includes(q)) : -1;
      if (body) fill(text.createDiv(), rows.slice(hit >= 4 ? hit : 0).slice(0, 5).join('\n'));
      const menu = (e) => { e.preventDefault(); e.stopPropagation(); this.cardMenu(file, more); };
      more.onclick = menu; card.oncontextmenu = menu;
      card.ondblclick = () => this.openCard(file);
    }
    this.cards.scrollTop = at;
  }

  // 打开 file 这张便笺：放回上次关掉时的位置，没记过 → 开在列表右边；已经开着 → 拉到最前面
  openCard(file) {
    const win = this.leaf.getContainer().win, p = this.plugin;
    const at = p.settings.stickyPos[file.path] || p.besideSticky(win, p.settings.stickySizes[file.path] || STICKY_SIZE);
    return p.openDesktopCard(file, at.x, at.y);
  }

  // 卡片的小菜单，出现在"…"按钮下面：开着 → 关闭便笺；没开着 → 打开便笺；删除笔记（右栏里那一页也没了，和便笺 ⋯ 菜单里的"删除笔记"一样）
  cardMenu(file, more) {
    const win = this.leaf.getContainer().win, doc = win.document, p = this.plugin, open = this.openWin(file);
    if (win.onlCloseMenu) win.onlCloseMenu();
    const mask = doc.body.createDiv('onl-slist-mask'), menu = doc.body.createDiv('onl-slist-menu');
    const close = () => { mask.remove(); menu.remove(); if (win.onlCloseMenu === close) win.onlCloseMenu = null; };
    win.onlCloseMenu = close;
    mask.onmousedown = (e) => { e.preventDefault(); close(); };
    const add = (icon, text, fn) => { const it = menu.createDiv('onl-slist-item'); setIcon(it.createSpan(), icon); it.appendText(text); it.onclick = () => { close(); fn(); }; };
    if (open) add('minimize-2', '关闭便笺', () => p.closeSmallWindow(open)); else add('maximize-2', '打开便笺', () => this.openCard(file));
    add('trash-2', '删除笔记', () => p.deleteSticky(file.path));
    const r = more.getBoundingClientRect();
    menu.style.left = Math.max(4, r.left + 9 - menu.offsetWidth) + 'px';
    menu.style.top = Math.min(r.bottom - 5, win.innerHeight - menu.offsetHeight - 4) + 'px';
  }
}

// 目录的单独小窗口里的视图：只是一个空容器，目录（FloatingOutline.root）由 attach 放进来
//   打开时（onOpen）：告诉插件"目录小窗口开好了"（outlineLeaves.md 或 outlineLeaves.pdf），让目录搬进来；窗口 body 加 onl-outline-pop，styles.css 据此隐藏视图自己的标题行
//   关掉时（onClose）：告诉插件小窗口没了，目录回到原来的位置
class OutlineWindowView extends ItemView {
  // kind：'md' 放笔记的目录，'pdf' 放 PDF 的目录
  constructor(leaf, plugin, kind) { super(leaf); this.plugin = plugin; this.kind = kind; }
  getViewType() { return this.kind === 'pdf' ? OUTLINE_PDF_VIEW : OUTLINE_VIEW; }
  getDisplayText() { return this.kind === 'pdf' ? 'PDF 目录' : '目录'; }
  // 右侧栏标签上的图标：笔记的目录是一棵标题树，PDF 的目录是一本书
  getIcon() { return this.kind === 'pdf' ? 'book-open-text' : 'list-tree'; }
  async onOpen() {
    this.contentEl.addClass('fo-pop-host');
    // 现在看的不是笔记（比如 PDF），或者这篇笔记没有标题 → 没有目录可显示：空着，单独的目录小窗口留一个关闭按钮（styles.css 里只在没有目录时显示）
    const empty = this.contentEl.createDiv('fo-pop-empty');
    const x = empty.createDiv({ cls: 'fo-close', attr: { 'aria-label': '关闭目录窗口' } });
    setIcon(x, 'x');
    x.onclick = () => this.plugin.closeOutlineWindow(this.kind);
    // 这个视图所在的窗口：用 leaf.getContainer().win（目录小窗口），不用 containerEl.win（打开时可能还指着主窗口）
    const win = this.leaf.getContainer().win;
    if (win !== window) win.document.body.addClass('onl-outline-pop');
    // 单独的目录小窗口：一开好就去掉 Mac 左上角的红黄绿按钮（不然盖住目录顶上的级别按钮），也不让 WindowTabs 收进标签组
    if (win !== window) this.plugin.applyDerivedWindow(win, true);
    // 开在主窗口的右侧栏里（openOutlineSide）→ 加 is-side：styles.css 据此藏掉"固定在最前面"的图钉（那是给单独小窗口用的）
    this.contentEl.toggleClass('is-side', win === window);
    // 以前的版本把这个 class 错加到了主窗口上（主窗口的标签栏会被藏掉）→ 主窗口上的拿掉
    document.body.removeClass('onl-outline-pop');
    this.plugin.outlineLeaves = this.plugin.outlineLeaves || {};
    this.plugin.outlineLeaves[this.kind] = this.leaf;
    this.plugin.syncOutlines();
    this.followObsidian();
  }

  // 小窗口放在哪一层、记住大小：
  //   图钉按下（默认，settings.outlineWinPinned）→ 一直在所有窗口最前面，切到别的程序也不藏
  //   图钉松开 → 挂在 Obsidian 主窗口下面（setParentWindow），只盖在 Obsidian 上面；
  //     焦点离开 Obsidian（主窗口、这个小窗口、别的 Obsidian 小窗口都不是当前窗口）→ 藏起来；回到 Obsidian 主窗口 → 再显示出来（不抢焦点）
  //   拖小窗口的边改大小 → 停手 0.4 秒后把大小记进设置的 outlineWinSize
  // 例：在看笔记时切到 Acrobat → 目录小窗口藏起来；点回 Obsidian → 目录小窗口回到原来的位置
  followObsidian() {
    const win = this.leaf.getContainer().win;
    if (!win || win === window || !win.electronWindow) return;
    let remote = null;
    try { remote = window.electron.remote; } catch (e) { /* 不是桌面版 */ }
    if (!remote) return;
    // 小窗口和主窗口都用主窗口里的 remote 去拿（混用两边拿到的窗口对象，setParentWindow 会报"必须传 BaseWindow"）
    const ew = remote.BrowserWindow.fromId(win.electronWindow.id);
    if (!ew) return;
    let hidden = false;
    // 按图钉（settings.outlineWinPinned）摆小窗口：
    //   固定 → 不挂在主窗口下面、一直在所有窗口最前面；藏着的话马上显示
    //   不固定 → 不置顶，挂在 Obsidian 主窗口下面（只盖在 Obsidian 上面）
    this.applyPin = () => {
      if (win.closed) return;
      const pinned = !!this.plugin.settings.outlineWinPinned;
      try {
        if (pinned) { ew.setParentWindow(null); ew.setAlwaysOnTop(true, 'floating'); }
        else { ew.setAlwaysOnTop(false); ew.setParentWindow(remote.getCurrentWindow()); }
      } catch (e) { console.warn('onl: 目录小窗口没摆好', e); }
      if (pinned && hidden) { hidden = false; ew.showInactive(); }
    };
    this.applyPin();
    // 焦点离开 Obsidian（主窗口、这个小窗口、别的 Obsidian 小窗口都不是当前窗口）、而且没固定 → 藏起来
    const check = () => window.setTimeout(() => {
      if (win.closed || this.plugin.settings.outlineWinPinned) return;
      const focused = remote.BrowserWindow.getFocusedWindow();
      if (!focused && !hidden) { hidden = true; ew.hide(); }
    }, 150);
    const back = () => { if (hidden && !win.closed) { hidden = false; ew.showInactive(); } };
    this.registerDomEvent(window, 'blur', check);
    this.registerDomEvent(win, 'blur', check);
    this.registerDomEvent(window, 'focus', back);
    let t = 0;
    this.registerDomEvent(win, 'resize', () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => {
        if (win.closed || hidden) return;
        const [width, height] = ew.getSize();
        this.plugin.settings[this.kind === 'pdf' ? 'outlinePdfWinSize' : 'outlineWinSize'] = { width, height };
        this.plugin.save();
      }, 400);
    });
  }

  async onClose() {
    if (this.plugin.outlineLeaves && this.plugin.outlineLeaves[this.kind] === this.leaf) this.plugin.outlineLeaves[this.kind] = null;
    this.plugin.syncOutlines();
  }
}

class FloatingOutline {
  constructor(plugin, view) {
    this.plugin = plugin;
    this.view = view;
    this.file = null;
    this.sig = null;          // 上次画的标题（级别 + 文字）连起来的字符串，用来判断标题变了没有
    this.nodes = [];          // 所有标题，按在笔记里出现的顺序；每个是 { h, level, key, parent, children, rowEl, kidsEl, barEl }
    this.roots = [];          // 最上层的标题
    this.current = null;      // 你正在读的那个标题
    this.manual = new Map();  // 标题的 key → 手动设的展开（true）或收起（false）
    this.isPdf = plugin.isPdfView(view); // PDF 窗口的目录：标题是这本书的章节，点了翻页；位置单独记在 pdfOutlinePos
    this.posKey = this.isPdf ? 'pdfOutlinePos' : 'outlinePos';

    this.root = createDiv('fo-root');
    this.strip = this.root.createDiv('fo-strip');
    this.panel = this.root.createDiv('fo-panel');
    const head = this.panel.createDiv('fo-head');
    // 面板顶上左边：一排数字按钮（这篇笔记里有哪几级标题就列哪几个），点几就展开到第几级
    // 数字后面的"设为默认"按钮：选的级别和默认级别不一样时才出现，点了把这一级存成默认
    this.levelsEl = head.createDiv('fo-levels');
    // 数字后面一排四个颜色圆点（黄、浅红、深红、暗红）：这篇笔记有带标记（==字==、=={浅红}字==……）或者插了红旗的标题才出现（PDF 的目录没有）
    //   点一个圆点 → 亮起来，目录只列出标了亮着的这几种颜色的标题，排成一列、不缩进、没有展开收起；横线也只留这些标题的
    //   再点一下 → 灭掉；可以亮好几个；全灭、或者点任何一个数字 → 回到按层级显示
    //   这篇笔记里一个标题都没标的颜色：圆点淡一些（点了也筛不出东西）
    //   圆点右边一面旗子：用法一样，点亮 → 列出插了红旗的标题；旗子和颜色都亮着 → 插了红旗的、标了那几种颜色的都列出来
    //   亮着的颜色（和旗子）存进设置的 outlineMarkColors，所有笔记的目录都跟着变
    // 例：点亮"浅红"→ 目录只剩标了浅红的"问题二"；再点亮"暗红"→ "问题二""问题四"
    this.markBtn = head.createDiv('fo-markdots');
    this.markDots = {};
    for (const c of ['黄'].concat(MARK_COLORS, FLAG_PICK)) {
      const d = c === FLAG_PICK ? this.markBtn.createDiv({ cls: 'fo-markdot fo-markflag', attr: { 'aria-label': '只看标了红旗的标题' } })
        : this.markBtn.createDiv({ cls: 'fo-markdot onl-markpal-' + c, attr: { 'aria-label': '只看标了' + c + '的标题' } });
      if (c === FLAG_PICK) { setIcon(d, PAGE_MARKS.flag.icon); d.style.color = PAGE_MARKS.flag.color; }
      d.dataset.c = c;
      this.markDots[c] = d;
      d.onclick = () => {
        const sel = this.markColors().slice();
        const i = sel.indexOf(c);
        if (i >= 0) sel.splice(i, 1); else sel.push(c);
        this.setMarkColors(sel);
      };
    }
    // 旗子右边的齿轮：点开一排标记（四种颜色、删除线、旗子），点哪个 → 带那种标记的标题从目录里藏起来，正文不动；再点 → 放回来；有藏着的 → 齿轮是蓝的
    //   一个标题带好几种标记、其中一种藏着 → 藏；它下面的子标题不跟着藏
    //   和左边的"只看"撞上（藏的正好是只看的那种）→ 后点的算：藏起它就不再只看它，只看它就把它放回来
    //   存进设置的 outlineHideMarks，所有笔记的目录都跟着变
    // 例：背熟的题加了删除线，齿轮里点删除线 → 目录里只剩没背熟的
    this.hideBtn = this.markBtn.createDiv({ cls: 'fo-hidemarks', attr: { 'aria-label': '隐藏某种标记的标题' } });
    setIcon(this.hideBtn, 'settings');
    this.hideBtn.onclick = () => {
      if (this.pal && this.pal.isConnected && this.pal.hasClass('is-hide')) { this.pal.remove(); return; }
      this.pal = this.plugin.markPalette(this.hideBtn, { hide: true, selected: this.hideMarks(), onPick: (list) => this.setHideMarks(list) });
      this.pal.addClass('is-hide');
    };
    this.defaultBtn = head.createDiv({ cls: 'fo-setdefault', attr: { 'aria-label': '设为默认级别' } });
    setIcon(this.defaultBtn, 'bookmark-check');
    this.defaultBtn.onclick = () => {
      this.plugin.settings.outlineLevel = this.level;
      this.plugin.save();
      for (const o of this.plugin.outlines.values()) o.applyState();
      new Notice(`以后打开的笔记，目录默认展开到第 ${this.level} 级`);
    };
    // 拖动手柄：在数字按钮和图钉中间。按住拖 → 目录跟着走，可以拖出笔记窗口；松手 → 停在那里，位置记进设置的 outlinePos
    // 双击手柄 → 放回每篇笔记的右上角
    //   目录钉住了、或者在右侧栏 / 单独小窗口里 → 拖不动，手柄不显示（styles.css），空出来的地方留给左边的颜色圆点
    this.grip = head.createDiv({ cls: 'fo-grip', attr: { 'aria-label': '拖动目录（拖出应用窗口 = 单独一个窗口；双击放回笔记右上角）' } });
    setIcon(this.grip, 'grip-horizontal');
    this.grip.addEventListener('pointerdown', (e) => this.startDrag(e));
    this.grip.addEventListener('dblclick', () => this.plugin.setOutlinePos(null, this.posKey));
    head.createDiv('fo-head-space');
    // 专注按钮（笔记的目录才有，PDF 的目录没有）：按下 → 主窗口里笔记的正文全变空白，左栏收起，只看着目录里的标题背；再按一下 → 正文回来，左栏回到按下之前的样子（见 setRecite）
    this.reciteBtn = head.createDiv({ cls: 'fo-recite', attr: { 'aria-label': '专注：正文变空白，看着标题背' } });
    setIcon(this.reciteBtn, 'eye-off');
    this.reciteBtn.toggleClass('is-on', !!this.plugin.reciteOn);
    if (this.isPdf) this.reciteBtn.hide();
    this.reciteBtn.onclick = () => this.plugin.setRecite(!this.plugin.reciteOn);
    this.pin = head.createDiv('fo-pin');
    setIcon(this.pin, 'pin');
    // 关闭按钮：只在目录的单独小窗口里显示（那个窗口没有自己的标题栏）；点了关掉小窗口，目录回到原来的位置
    // 固定按钮：只在目录小窗口里显示；按下（默认）→ 小窗口一直在所有窗口最前面、不会自动隐藏；松开 → 和 Obsidian 同一层，焦点离开 Obsidian 时隐藏
    this.winPin = head.createDiv({ cls: 'fo-winpin', attr: { 'aria-label': '固定在最前面' } });
    setIcon(this.winPin, 'pin');
    this.winPin.onclick = () => this.plugin.setOutlineWinPinned(!this.plugin.settings.outlineWinPinned);
    // 放到右侧栏的按钮：在笔记上、拖到窗口上的目录才有（目录在小窗口、右侧栏里时藏起来，见 styles.css 的 .fo-side）
    this.sideBtn = head.createDiv({ cls: 'fo-side', attr: { 'aria-label': '放到右侧栏' } });
    setIcon(this.sideBtn, 'panel-right');
    this.sideBtn.onclick = () => this.plugin.openOutlineSide(this.isPdf ? 'pdf' : 'md');
    this.closeBtn = head.createDiv({ cls: 'fo-close', attr: { 'aria-label': '关闭目录窗口（放回笔记上）' } });
    setIcon(this.closeBtn, 'x');
    this.closeBtn.onclick = () => this.plugin.closeOutlineWindow(this.isPdf ? 'pdf' : 'md');
    this.pin.onclick = () => this.plugin.setOutlinePinned(!this.plugin.settings.outlinePinned);
    this.list = this.panel.createDiv('fo-list');
    // 面板四条边和四个角上各有一条看不见的拖动边：按住拖 → 面板跟着变大变小；松手后大小记进设置的 outlineWidth、outlineHeight
    // dir 是这条边在哪：n 上、s 下、w 左、e 右，两个字母是角（比如 nw 左上角）
    // 双击任何一条边或角 → 恢复默认大小
    for (const dir of ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se']) {
      const edge = this.panel.createDiv({ cls: `fo-resize fo-resize-${dir}` });
      edge.addEventListener('pointerdown', (e) => this.startResize(e, dir));
      edge.addEventListener('dblclick', () => this.plugin.setOutlineSize(null, null));
    }

    this.root.addEventListener('mouseenter', () => {
      clearTimeout(this.closeTimer);
      this.openTimer = setTimeout(() => this.setOpen(true), 120);
    });
    this.root.addEventListener('mouseleave', () => {
      clearTimeout(this.openTimer);
      // 右键弹出来的色块还开着 → 目录先不收，选完再收
      const shut = () => { if (this.pal && this.pal.isConnected) this.closeTimer = setTimeout(shut, 300); else this.setOpen(false); };
      this.closeTimer = setTimeout(shut, 300);
    });

    // 正文滚动时找出你正在读的标题；scroll 事件不会往外冒，所以在捕获阶段听；每一帧最多算一次
    //   正在新阅读器里拖动页面（plugin.pvGrabbing）→ 先不算，松手后算一次
    this.onScroll = () => {
      if (this.plugin.pvGrabbing) { this.plugin.deferGrab(`outline-cur:${this.view.leaf.id}`, () => this.updateCurrent()); return; }
      if (this.raf) return;
      this.raf = requestAnimationFrame(() => { this.raf = 0; this.updateCurrent(); });
    };
    view.containerEl.addEventListener('scroll', this.onScroll, true);
    // 光标挪了（点了正文、按方向键、打字换行）→ 也重新算你正在读的标题（光标所在的那个标题）
    this.onCaret = () => { if (view.containerEl.contains(document.activeElement)) this.onScroll(); };
    document.addEventListener('selectionchange', this.onCaret);
  }

  // 把目录放到该放的地方
  // 设置里的 outlinePos 是什么？
  //   null（没拖过）：放进这篇笔记的窗口里，在右上角（styles.css 里的 .fo-root）
  //   { left, top }（拖过）：放进整个 Obsidian 窗口（document.body），停在 left、top 那里，可以在笔记窗口外面
  //     例：拖到右栏页列表上 → outlinePos 是 { left: 1350, top: 200 } → 每篇笔记的目录都出现在页列表上（同一时间只显示当前那篇的，见 syncOutlines）
  attach() {
    const pos = this.plugin.settings[this.posKey];
    // 目录在单独小窗口里 → 放进小窗口的视图里，铺满整个小窗口（笔记的进笔记目录小窗口，PDF 的进 PDF 目录小窗口；syncOutlines 决定显示哪一个）
    const popHost = this.plugin.outlineWinHost(this.isPdf ? 'pdf' : 'md');
    const host = popHost || (pos ? document.body : this.view.containerEl);
    this.view.containerEl.toggleClass('fo-host', !pos && !popHost);
    if (this.root.parentElement !== host) host.appendChild(this.root);
    this.root.toggleClass('is-popped', !!popHost);
    this.winPin.toggleClass('is-on', !!this.plugin.settings.outlineWinPinned);
    this.root.toggleClass('is-floating', !!pos && !popHost);
    this.applySize();
    if (popHost) {
      this.root.style.left = '';
      this.root.style.top = '';
    } else if (pos) {
      const p = clampOutlinePos(pos, this.plugin.settings.outlineWidth || 280);
      this.root.style.left = `${p.left}px`;
      this.root.style.top = `${p.top}px`;
    } else {
      this.root.style.left = '';
      this.root.style.top = '';
    }
  }

  // 面板多大、多透明：
  //   设置的 outlineWidth 有值 → 面板就这么宽（像素）；是 null → 用 styles.css 里的默认 280
  //   设置的 outlineHeight 有值 → 面板就这么高（像素），标题多了在面板里上下滚动；
  //     是 null → 用 styles.css 里的默认：标题少就只有内容那么高，最高窗口高度的 70%
  applySize() {
    const { outlineWidth: w, outlineHeight: h } = this.plugin.settings;
    this.root.style.width = w ? `${w}px` : '';
    this.panel.style.width = w ? `${w}px` : '';
    this.panel.style.height = h ? `${h}px` : '';
    this.panel.style.maxHeight = h ? 'none' : '';
    // 透明度：设置的 outlineOpacity（百分比）写成 --fo-opacity，styles.css 里横线和展开的面板用它；例：60 → 0.6
    this.root.style.setProperty('--fo-opacity', String((this.plugin.settings.outlineOpacity ?? 100) / 100));
  }

  // 按住面板的一条边或一个角（dir，见 constructor）开始拖：按时间顺序
  //   1. 记下按下时面板的上下左右四条边在窗口里的位置、鼠标的位置；这时面板还不变
  //   2. 鼠标每动一下，只挪 dir 里那几条边：鼠标往哪移了多少，那条边就跟着移多少，对面的边不动
  //      面板最窄 200 像素、最矮 120 像素；不出 Obsidian 窗口
  //      目录还放在笔记右上角时，挪的是上边或右边、或者面板要伸出这篇笔记的窗口 → 目录先挪到整个 Obsidian 窗口上（和拖手柄拖出来一样），
  //      不然上边、右边动不了，伸出去的部分也会被笔记窗口遮掉
  //   3. 松手：鼠标移动过 3 像素以上 → 把宽、高存进设置的 outlineWidth、outlineHeight；目录挪到了 Obsidian 窗口上 → 位置也存进 outlinePos
  //            没怎么动（只是点了一下，比如双击的那两下）→ 什么都不存，面板不变
  // 例：面板宽 280、高 400，按住左下角（sw），鼠标往左移 100、往下移 50 → 面板宽 380、高 450，右边和上边不动
  startResize(e, dir) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const b = this.panel.getBoundingClientRect();
    const x0 = e.clientX, y0 = e.clientY;
    let moved = false;
    this.dragging = true;
    this.root.addClass('is-dragging');
    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) <= 3) return;
      let { left, top, right, bottom } = b;
      const dx = ev.clientX - x0, dy = ev.clientY - y0;
      if (dir.includes('w')) left = Math.max(0, Math.min(left + dx, right - 200));
      if (dir.includes('e')) right = Math.min(window.innerWidth, Math.max(right + dx, left + 200));
      if (dir.includes('n')) top = Math.max(0, Math.min(top + dy, bottom - 120));
      if (dir.includes('s')) bottom = Math.min(window.innerHeight - 8, Math.max(bottom + dy, top + 120));
      moved = true;
      // 目录还放在笔记右上角时：要挪上边、右边，或者面板要伸出这篇笔记的窗口（笔记窗口会把伸出去的部分遮掉）→ 挪到整个 Obsidian 窗口上
      // 例：笔记窗口左边在 600，按住左下角往左拖到 540 → 目录挪到 Obsidian 窗口上，左边停在 540，能盖在左栏上
      if (!this.root.hasClass('is-floating')) {
        const host = this.view.containerEl.getBoundingClientRect();
        if (dir.includes('n') || dir.includes('e') || left < host.left || bottom > host.bottom) {
          document.body.appendChild(this.root);
          this.root.addClass('is-floating');
        }
      }
      const w = right - left, h = bottom - top;
      this.root.style.width = `${w}px`;
      this.panel.style.width = `${w}px`;
      this.panel.style.height = `${h}px`;
      this.panel.style.maxHeight = 'none';
      if (this.root.hasClass('is-floating')) {
        this.root.style.left = `${left}px`;
        this.root.style.top = `${top}px`;
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      this.dragging = false;
      this.root.removeClass('is-dragging');
      if (!moved) return;
      const s = this.plugin.settings;
      if (this.root.hasClass('is-floating')) s[this.posKey] = { left: parseFloat(this.root.style.left), top: parseFloat(this.root.style.top) };
      this.plugin.setOutlineSize(parseFloat(this.panel.style.width), parseFloat(this.panel.style.height));
      this.plugin.syncOutlines();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  // 按住拖动手柄开始拖：按时间顺序
  //   1. 记下鼠标按在目录左上角往右、往下多少像素（拖的时候保持这个距离，目录不会跳）；这时目录还不动
  //   2. 鼠标移动超过 3 像素：目录挪到整个 Obsidian 窗口上（document.body），这样能拖出笔记窗口
  //   3. 之后鼠标每动一下，目录跟着动；不让它拖出 Obsidian 窗口（clampOutlinePos）
  //   4. 松手：鼠标在 Obsidian 窗口外面 → 在松手的位置开一个单独小窗口，目录放进去（见 popOutOutline）；位置设置 outlinePos 不改
  //            鼠标还在窗口里，拖动过 → 把位置存进设置的 outlinePos，所有笔记的目录都挪到这个位置
  //            没怎么动（只是点了一下，比如双击的那两下）→ 什么都不存，目录留在原来的地方
  //   例：窗口左上角在屏幕 (100, 50)、宽 1400；目录拖到屏幕横坐标 1700 处松手 → 1700 超过 100 + 1400，算在窗口外面 → 在那里开小窗口
  startDrag(e) {
    if (e.button !== 0) return;
    if (this.root.hasClass('is-popped')) return; // 已经在单独小窗口里：窗口本身能拖，手柄不起拖动（双击手柄仍然放回笔记右上角）
    e.preventDefault();
    const r = this.root.getBoundingClientRect();
    const dx = e.clientX - r.left, dy = e.clientY - r.top;
    let moved = false;
    this.dragging = true;
    this.root.addClass('is-dragging');
    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) <= 3) return;
      if (!moved) {
        moved = true;
        if (this.root.parentElement !== document.body) document.body.appendChild(this.root);
        this.root.addClass('is-floating');
      }
      const p = clampOutlinePos({ left: ev.clientX - dx, top: ev.clientY - dy }, this.plugin.settings.outlineWidth || 280);
      this.root.style.left = `${p.left}px`;
      this.root.style.top = `${p.top}px`;
    };
    const up = (ev) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      this.dragging = false;
      this.root.removeClass('is-dragging');
      if (!moved) return;
      const out = ev.screenX <= window.screenX || ev.screenX >= window.screenX + window.outerWidth
        || ev.screenY <= window.screenY || ev.screenY >= window.screenY + window.outerHeight;
      if (out) {
        // 目录先放回拖之前的地方（不让它留在窗口边缘），再开小窗口；小窗口的宽高 = 目录面板现在的宽高，高度再加上小窗口上面那一行
        this.plugin.syncOutlines();
        this.plugin.popOutOutline(ev.screenX - dx, ev.screenY - dy, this.isPdf ? 'pdf' : 'md');
        return;
      }
      this.plugin.setOutlinePos({ left: parseFloat(this.root.style.left), top: parseFloat(this.root.style.top) }, this.posKey);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  destroy() {
    clearTimeout(this.settleTimer);
    this.endJumpSettle();
    this.view.containerEl.removeEventListener('scroll', this.onScroll, true);
    document.removeEventListener('selectionchange', this.onCaret);
    this.view.containerEl.removeClass('fo-host');
    this.hidePics();
    this.root.remove(); // 拖出来放在 document.body 上的也一起拿掉
  }

  // 目录要不要一直展开着：固定了 → 要；正文变空白看着标题背的时候（plugin.reciteOn），笔记的目录 → 要
  stayOpen() { return !!(this.plugin.settings.outlinePinned || (this.plugin.reciteOn && !this.isPdf)); }

  setOpen(open) {
    // 正在拖目录里的标题时不收起面板（拖的时候鼠标可能会短暂离开面板）
    if (!open && this.plugin.drag && this.plugin.drag.kind === 'heading') return;
    // 正在拖整个目录、或者正在拖面板的边或角调整大小时也不收起（鼠标可能会跑到面板外面）
    if (!open && this.dragging) return;
    // 目录刚从收着变成展开 → 滚到你正在读的标题；本来就展开着（钉住了）→ 鼠标移进来时列表不动，不然你滚到哪、鼠标一进来又跳回去
    const was = this.root.hasClass('is-open');
    this.root.toggleClass('is-open', open || this.stayOpen());
    if (open && !was) this.scrollToCurrent(false);
  }

  // 目录里列哪些标题：返回 [{ heading: 文字, level: 第几级, position: { start: { line } } }]，按从上到下的顺序
  // 这个窗口是笔记还是 PDF？
  //   笔记 → Obsidian 元数据里这篇笔记自己的 #、## 标题（line 是标题在第几行）
  //   PDF → 先看这份 PDF 自己的书签（PDF 工作台翻译时会写上中文书签，几级就显示几级，line 是起始页）
  //     书签要等 PDF 加载好才读得到，读到以前先返回空的，读到以后存进 this.pdfMarks 再重画一次（见 loadPdfMarks）
  //   这份 PDF 没有书签 → 退回所在笔记本 onl-outline.json 里 sections 记的章节、小节（line 是起始页）
  //     级别：章节是 1，小节是 2（"章节/小节"里有几层就是第几级）；同一页开始的，章节排在小节前面
  //     例：sections 里有 "2 方法" 6–18、"2 方法/2.1 GRPO" 6–11 → 目录是 2 方法（第 6 页）下面一个 2.1 GRPO（第 6 页）
  headingsFor(file) {
    if (!file) return [];
    if (!this.isPdf) {
      const list = (this.plugin.app.metadataCache.getFileCache(file) || {}).headings || [];
      // 折叠里的标题：编辑模式 → 折叠收着就不列，展开就列；阅读模式 → 不列（正文里也不显示）
      const cm = this.view.getMode && this.view.getMode() === 'source' && this.view.editor && this.view.editor.cm;
      const v = cm && cm.state ? cm.state.field(foldField, false) : null;
      const hidden = v ? v.folds.filter((f) => !v.open.has(f.from)) : findFolds((this.view.getViewData && this.view.getViewData()) || '');
      return hidden.length ? list.filter((h) => !hidden.some((f) => h.position.start.offset >= f.openTo && h.position.start.offset < f.closeFrom)) : list;
    }
    // PDF：先看这份 PDF 自己的书签 —— 书签有几级就显示几级（这本书 3 级，按章节文件夹来的话只有两级）
    //   还没读出来 → 先返回空的，loadPdfMarks 读完会 rebuild 一次
    //   书签读出来了但是空的（PDF 没有书签）→ 退回下面按 onl-outline.json 的章节
    if (this.pdfMarks && this.pdfMarks.path === file.path) {
      if (this.pdfMarks.list.length) return this.pdfMarks.list;
    } else {
      this.loadPdfMarks(file);
      return [];
    }
    const pl = this.plugin;
    const nb = pl.notebookOf(file.parent);
    const ol = pl.isSection(nb) ? pl.outlineOf(nb) : null;
    if (ol && ol.sections) {
      // 起始页一样、层级也一样 → 按 onl-outline.json 里写的先后（i，就是 PDF 目录的先后），不按名称
      return Object.keys(ol.sections)
        .map((rel, i) => ({ rel, i, level: rel.split('/').length, page: Number(ol.sections[rel].start) || 1 }))
        .sort((a, b) => a.page - b.page || a.level - b.level || a.i - b.i)
        .map((x) => ({ heading: x.rel.split('/').pop(), level: x.level, position: { start: { line: x.page } } }));
    }
    return [];
  }

  // 读这份 PDF 自己的书签，排成 headingsFor 要的样子，存进 this.pdfMarks = { path: PDF 的路径, list }，然后重画目录
  // PDF 还没加载好（pdf.js 的 pdfDocument 还没有）→ 0.5 秒后再试，最多试 20 次（10 秒）
  // 书签指向的位置换算成页码：pdf.js 的 getDestination 取出位置、getPageIndex 换成第几页（从 0 数，所以 +1）
  // 例：书签"1 引言"指向第 3 页、下面"1.1 背景"指向第 4 页 → [{ 1 引言, level 1, line 3 }, { 1.1 背景, level 2, line 4 }]
  async loadPdfMarks(file, tries = 0) {
    if (this.loadingMarks === file.path) return;
    const pv = this.plugin.pdfViewerOf(this.view.leaf);
    const doc = pv && pv.pdfDocument;
    if (!doc) {
      if (tries < 20) setTimeout(() => { if (this.view.file === file) this.loadPdfMarks(file, tries + 1); }, 500);
      return;
    }
    this.loadingMarks = file.path;
    const list = [];
    try {
      const walk = async (items, level) => {
        for (const it of items || []) {
          let page = 0;
          try {
            const dest = typeof it.dest === 'string' ? await doc.getDestination(it.dest) : it.dest;
            if (Array.isArray(dest) && dest[0]) page = typeof dest[0] === 'number' ? dest[0] + 1 : (await doc.getPageIndex(dest[0])) + 1;
          } catch (e) { page = 0; }
          list.push({ heading: it.title || '', level, position: { start: { line: page || 1 } } });
          await walk(it.items, level + 1);
        }
      };
      await walk(await doc.getOutline(), 1);
    } catch (e) { console.warn('[onenote-layout] 读 PDF 书签', e); }
    this.loadingMarks = null;
    if (this.view.file !== file) return;
    this.pdfMarks = { path: file.path, list };
    this.sig = null;
    this.rebuild();
  }

  // 从 Obsidian 的元数据里取这个笔记的标题，排成树
  // 例：# A、## B、### C、### D、## E → A 下面是 B、E；B 下面是 C、D
  // 标题和上次一样（比如只是改了正文）→ 不重画，只重新找你正在读的标题
  rebuild() {
    const file = this.view.file;
    if (file !== this.file) {
      this.manual.clear();
      this.sig = null;
      // 这篇以前收起、展开过标题，或者选过级别 → 照那时的样子；没有 → 用默认级别（level 为 null）
      const was = (file && this.plugin.settings.outlineFold[file.path]) || {};
      for (const [k, v] of Object.entries(was.open || {})) this.manual.set(k, v);
      this.level = was.level || null;
    }
    this.file = file;
    const headings = this.headingsFor(file);
    const sig = headings.map((h) => `${h.level}|${h.heading}`).join('\n');
    if (sig === this.sig) {
      // 标题文字没变，但行号可能变了（比如上面插了一段）：把新的位置记上
      headings.forEach((h, i) => { if (this.nodes[i]) this.nodes[i].h = h; });
      this.updateCurrent(true);
      return;
    }
    this.sig = sig;

    this.nodes = [];
    this.roots = [];
    const seen = new Map();
    const stack = [];
    for (const h of headings) {
      // key：级别 + 标题文字 + 同样的标题出现的第几次；加了别的标题以后，手动展开的状态还能对上
      const base = `${h.level}|${h.heading}`;
      const n = (seen.get(base) || 0) + 1;
      seen.set(base, n);
      const node = { h, level: h.level, key: `${base}|${n}`, parent: null, children: [] };
      while (stack.length && stack[stack.length - 1].level >= h.level) stack.pop();
      if (stack.length) {
        node.parent = stack[stack.length - 1];
        node.parent.children.push(node);
      } else {
        this.roots.push(node);
      }
      stack.push(node);
      this.nodes.push(node);
    }
    // 刚在目录里标过颜色（5 秒内）→ 重画以后，目录列表还停在原来滚到的地方，方便接着标下一个
    const top = this.list.scrollTop;
    this.buildDom();
    if (performance.now() < (this.keepUntil || 0)) this.list.scrollTop = top;
    this.flashKey = null; // 刚拖过的那个标题只在这一次重画时闪一下
    this.current = null;
    this.updateCurrent(true);
  }

  // 把整棵标题树和横线画出来（只在标题变了时调用）
  // 树的结构：每个标题是一个 .fo-node，里面是标题这一行 .fo-item，有子标题的再跟一个装子标题的 .fo-kids
  // 收起一个标题 = 给它的 .fo-kids 加 is-collapsed，高度过渡到 0
  buildDom() {
    this.root.toggleClass('is-empty', this.nodes.length === 0);
    // 标题里有没有 ==标黄==：有 → marked（荧光笔按钮点亮时只列出这些）
    // 每个标题标了哪几种颜色：==字== 是黄，=={浅红}字== 是浅红……（PDF 的目录没有）
    for (const n of this.nodes) this.readColors(n);
    this.readFlagKeys();
    this.showMarkDots();
    this.strip.empty();
    this.list.empty();
    this.levelsEl.empty();
    this.hidePics();
    if (!this.nodes.length) return;
    // 数字按钮：这篇笔记里出现过的标题级别，从小到大
    const levels = [...new Set(this.nodes.map((n) => n.level))].sort((a, b) => a - b);
    for (const n of levels) {
      const b = this.levelsEl.createDiv({ cls: 'fo-level', text: String(n), attr: { 'aria-label': `展开到第 ${n} 级` } });
      b.dataset.level = String(n);
      b.onclick = () => this.setLevel(n);
    }
    const minLevel = Math.min(...this.nodes.map((n) => n.level));

    for (const node of this.nodes) {
      // 横线：最浅的标题 22 像素长，每深一级短 4 像素，最短 8 像素
      node.barEl = this.strip.createDiv('fo-bar');
      node.barEl.style.width = `${Math.max(8, 22 - (node.level - minLevel) * 4)}px`;
      node.barEl.onclick = () => this.jump(node);
    }

    const add = (node, box) => {
      const wrap = box.createDiv('fo-node');
      const row = wrap.createDiv('fo-item');
      const arrow = row.createDiv('fo-arrow');
      row.toggleClass('has-kids', node.children.length > 0);
      if (node.children.length) {
        setIcon(arrow, 'chevron-down');
        arrow.onclick = (e) => {
          e.stopPropagation();
          this.manual.set(node.key, !this.isExpanded(node));
          this.saveFold();
          this.applyState();
        };
      }
      // 笔记的标题：**加粗**、==高亮== 照正文的样子画出来；PDF 的书签名字原样放
      const text = row.createDiv('fo-text');
      //   标题里的图片链接（![[paste-….png]]、![说明](图.png)）在目录里不显示，只在正文里
      //   例："84_完全平方数 ![[paste-c6427ef….png]]" → 目录里是"84_完全平方数"
      node.textEl = text;
      this.fillText(node);
      if (!this.isPdf) row.oncontextmenu = (e) => { e.preventDefault(); this.colorMenu(e, node); };
      row.onclick = () => this.jump(node);
      if (!this.isPdf) this.hoverPics(row, node);
      node.rowEl = row;
      if (this.flashKey === node.key) {
        row.addClass('fo-flash');
        setTimeout(() => row.removeClass('fo-flash'), 900);
      }
      // 拖动：把这个标题（连同它下面的子标题和正文）拖到另一个标题的前面或后面
      // PDF 的章节是印在 PDF 里的，不能拖着换顺序 → PDF 窗口的目录不加拖动
      if (!this.isPdf) this.plugin.makeDraggable(row, 'heading', { path: this.file.path, outline: this, node });
      if (!this.isPdf) this.plugin.makeDropTarget(row, false, (drag, side) => {
        if (drag.kind !== 'heading' || drag.item.outline !== this) return null;
        const moving = drag.item.node;
        // 不能拖到自己身上，也不能拖到自己下面的子标题上
        for (let n = node; n; n = n.parent) if (n === moving) return null;
        return { mark: side, run: () => this.moveSection(moving, node, side === 'after') };
      });
      if (node.children.length) {
        node.kidsEl = wrap.createDiv('fo-kids');
        const inner = node.kidsEl.createDiv('fo-kids-inner');
        for (const c of node.children) add(c, inner);
      }
    };
    for (const r of this.roots) add(r, this.list);
    this.paintFlags();
  }

  // 目录里 node 这一行的字
  fillText(node) {
    const text = node.textEl;
    text.empty();
    if (this.isPdf) text.setText(node.h.heading); else headingInto(text, cutFolds(node.h.heading).replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, '').replace(/\s+/g, ' ').trim());
  }
  // node 这个标题标了哪几种颜色 → 记在 node.colors
  readColors(node) {
    node.colors = new Set();
    if (!this.isPdf) for (const m of node.h.heading.matchAll(/==(.+?)==/g)) { const c = m[1].match(MARK_PREFIX); node.colors.add(c ? c[1] : '黄'); }
    node.struck = !this.isPdf && this.isStruck(node);
    node.marked = node.colors.size > 0;
  }

  // 右键目录里的一个标题 → 在鼠标那里弹出一排色块（黄、浅红、深红、暗红、橡皮）和删除线，和正文右键里的一样，最右边多一面旗子；这个标题现在的颜色外面有一圈蓝线
  colorMenu(e, node) {
    this.hidePics();
    this.pal = this.plugin.markPalette({ x: e.clientX, y: e.clientY }, { doc: node.rowEl.ownerDocument, selected: [...node.colors], onPick: (c) => this.colorHeading(node, c),
      struck: this.isStruck(node), onStrike: () => this.strikeHeading(node),
      flagged: this.flags()[node.flagKey], onFlag: () => this.toggleFlag(node) });
  }

  // ---------- 目录里的红旗（要优先看的题）：和右栏页名左边的红旗一样 ----------
  // 记在 settings.outlineFlags，不写进笔记；旗子挂在标题左边：没有折叠箭头 → 就在箭头那个空位上；有 → 排在箭头和字之间
  flags() { return (this.file && this.plugin.settings.outlineFlags[this.file.path]) || {}; }
  // 右键标题点旗子：没有 → 插上；有 → 拔掉。记进设置，按 ⌘Z 能撤回（见 undoMark）
  toggleFlag(node, again) {
    const p = this.plugin, all = p.settings.outlineFlags, path = this.file.path, k = node.flagKey;
    const rec = all[path] || (all[path] = {});
    if (rec[k]) delete rec[k]; else rec[k] = true;
    if (!Object.keys(rec).length) delete all[path];
    p.save();
    for (const o of p.outlines.values()) if (o.file && o.file.path === path) { o.paintFlags(); o.showMarkDots(); o.applyState(); }
    if (!again) { this.noteMark({ flag: k }); this.tellHidden(node, FLAG_PICK); }
  }
  isFlagged(node) { return !this.isPdf && !!this.flags()[node.flagKey]; }
  // 目录顶上那排圆点和旗子：这篇有标了颜色、加了删除线或插了红旗的标题才出现
  showMarkDots() { this.markBtn.toggleClass('is-shown', this.nodes.some((n) => n.marked || n.struck || this.isFlagged(n))); }
  // 照设置里记的，把这篇目录每一行的旗子画上或去掉
  paintFlags() {
    if (this.isPdf) return;
    const on = this.flags();
    for (const n of this.nodes) {
      if (!n.rowEl) continue;
      const cur = n.rowEl.querySelector(':scope > .fo-flag');
      n.rowEl.toggleClass('is-flagged', !!on[n.flagKey]);
      if (!on[n.flagKey]) { if (cur) cur.remove(); continue; }
      if (cur) continue;
      const ic = createSpan({ cls: 'fo-flag', attr: { 'aria-label': PAGE_MARKS.flag.name } });
      setIcon(ic, PAGE_MARKS.flag.icon);
      ic.style.color = PAGE_MARKS.flag.color;
      n.rowEl.insertBefore(ic, n.textEl);
    }
  }
  // 每个标题认旗子用的名字 flagKey：标题的字（去掉颜色、删除线、加粗、行末的 #暂停、折叠记号）+ 同样的字第几次出现
  //   所以给标题标颜色、加删除线、在 Anki 里暂停，旗子都不会丢
  // 标题的字在正文里改了 → 旗子跟过去：拿改之前的一串标题和现在的比
  //   开头、结尾一样的各自对上；中间的，字一样的先对上，剩下的个数一样 → 按顺序一个对一个；个数不一样（删了、加了）→ 不动，删掉的标题又写回来旗子还在
  // 例："题1"插着旗，正文里把它改成"题1 两数之和" → 旗子在"题1 两数之和"上
  readFlagKeys() {
    if (this.isPdf || !this.nodes.length) return;
    const p = this.plugin, seen = new Map();
    for (const n of this.nodes) {
      const t = cutFolds(n.h.heading).replace(/<!--\/?折叠-->/g, '').replace(/==(?:\{(?:浅红|深红|暗红)\})?|~~|\*\*/g, '').replace(/\s+#暂停\s*$/, '').replace(/\s+/g, ' ').trim();
      const i = (seen.get(t) || 0) + 1;
      seen.set(t, i);
      n.flagKey = `${t}|${i}`;
    }
    const now = this.nodes.map((n) => n.flagKey), path = this.file.path;
    p.flagTitles = p.flagTitles || new Map(); // 文件路径 → 上次看到的一串标题（同一篇开在两个窗口里也只比一次）
    const was = p.flagTitles.get(path), rec = p.settings.outlineFlags[path];
    p.flagTitles.set(path, now);
    if (!was || !rec || was.join('\n') === now.join('\n')) return;
    let a = 0, z = 0;
    const word = (k) => k.slice(0, k.lastIndexOf('|'));
    while (a < was.length && a < now.length && word(was[a]) === word(now[a])) a++;
    while (z < was.length - a && z < now.length - a && word(was[was.length - 1 - z]) === word(now[now.length - 1 - z])) z++;
    const pairs = [];
    for (let i = 0; i < a; i++) pairs.push([was[i], now[i]]);
    for (let i = 1; i <= z; i++) pairs.push([was[was.length - i], now[now.length - i]]);
    let from = was.slice(a, was.length - z), to = now.slice(a, now.length - z);
    const same = new Set(from.filter((k) => to.includes(k)));
    from = from.filter((k) => !same.has(k)); to = to.filter((k) => !same.has(k));
    if (from.length === to.length) from.forEach((k, i) => pairs.push([k, to[i]]));
    const moved = pairs.filter(([x, y]) => x !== y && rec[x]);
    if (!moved.length) return;
    for (const [x] of moved) delete rec[x];
    for (const [, y] of moved) rec[y] = true;
    p.saveSoon();
  }

  // 刚给标题 node 加上标记 c（颜色名、'删除线'、'红旗'），而这种标记正藏着（齿轮里划了斜线）→ 标题当场从目录里消失，右上角提示一句为什么
  tellHidden(node, c) {
    if (!c || !this.hideMarks().includes(c) || !this.hasMark(node, c)) return;
    new Notice(`${c === STRIKE_PICK ? '已加' : '已标'}${c}。带${c}的标题现在藏着，点目录顶上的齿轮能放回来`, 5000);
  }

  // 给目录里的一个标题 node 标上 color（null → 去掉）：改的是笔记里那一行标题，和在正文里标的一样；下面的子标题和正文不动
  //   toggle 为 true（⌘R）、整个标题已经是这种颜色 → 去掉
  // 例：右键"为什么采样用500题？"点浅红 → 笔记里那一行变成 "#### =={浅红}为什么采样用500题？=="
  //   编辑模式 → 在编辑器里改，正文不滚动，⌘Z 能撤销；阅读模式 → 直接改文件
  async colorHeading(node, color, toggle) {
    const wrap = (t, c) => this.plugin.markWrap(t, c);
    await this.editHeading(node, (old) => { const out = wrap(old, color); return toggle && out === old ? wrap(old, null) : out; });
    this.tellHidden(node, color);
  }
  // 给目录里的一个标题 node 加删除线；已经有 → 去掉
  async strikeHeading(node) { await this.editHeading(node, (old) => this.plugin.strikeWrap(old)); this.tellHidden(node, STRIKE_PICK); }
  isStruck(node) { const t = '# ' + node.h.heading; return t.includes('~~') && this.plugin.strikeWrap(t).length < t.length; }
  // 改笔记里 node 这个标题那一行：paint 收到原来的一行，返回新的一行；again 为 true（撤销、重做时）→ 不再记成新的一步
  async editHeading(node, paint, again) {
    this.keepUntil = performance.now() + 5000;
    const file = this.file;
    const editor = this.view.getMode() === 'source' ? this.view.editor : null;
    // 这个标题在 lines 的第几行：同样级别、同样文字的标题里，离 Obsidian 记的位置最近的那个；没有 → -1
    const find = (lines) => {
      const at = node.h.position.start.line;
      const same = parseHeadings(lines).filter((h) => h.level === node.level && h.text === node.h.heading.trim());
      return same.length ? same.reduce((a, b) => (Math.abs(b.line - at) < Math.abs(a.line - at) ? b : a)).line : -1;
    };
    let done = null;
    if (editor) {
      const n = find(editor.getValue().split('\n'));
      if (n >= 0) {
        const old = editor.getLine(n);
        done = paint(old);
        if (done !== old) { editor.replaceRange(done, { line: n, ch: 0 }, { line: n, ch: old.length }); this.noteMark({ doc: editor.cm.state.doc }); }
      }
    } else {
      await this.plugin.app.vault.process(file, (t) => {
        const lines = t.split('\n'), n = find(lines);
        if (n < 0) return t;
        const old = lines[n];
        lines[n] = done = paint(old);
        if (done !== old && !again) this.noteMark({ was: old, now: done });
        return lines.join('\n');
      });
    }
    if (done === null) { new Notice('没找到这个标题，可能刚改过文字，稍等一下再试'); return; }
    this.relabel([[node, done]]);
    // 马上保存：Obsidian 保存后才会更新它记的标题
    if (editor && typeof this.view.save === 'function') await this.view.save();
  }

  // 目录里只换这几行的字：list 每个是 [标题 node, 笔记里新的那一行]；不整个重画，目录停在原来滚到的地方，手动展开收起的也不变
  relabel(list) {
    for (const [node, line] of list) node.h = Object.assign({}, node.h, { heading: line.replace(/^#{1,6}[ \t]+/, '').trim() });
    const seen = new Map(), keep = new Map(this.manual);
    this.manual.clear();
    for (const x of this.nodes) {
      const base = `${x.h.level}|${x.h.heading}`, n = (seen.get(base) || 0) + 1, was = x.key;
      seen.set(base, n);
      x.key = `${base}|${n}`;
      if (keep.has(was)) this.manual.set(x.key, keep.get(was));
    }
    if (keep.size) this.saveFold();
    this.sig = this.nodes.map((x) => `${x.h.level}|${x.h.heading}`).join('\n');
    for (const [node] of list) { this.readColors(node); this.fillText(node); }
    this.showMarkDots();
    this.applyState();
  }

  // 刚在目录上标过一次 → 记下来，按 ⌘Z 时用（见 undoMark）
  //   编辑模式：markDoc 是标完以后的正文；阅读模式：markLog 里加一步 { was: 原来那一行, now: 标完那一行 }，markRedo 是撤销掉、还能重做的
  //   红旗不在笔记里，另外记：flagLog 里加一步 { flag: 哪个标题, at: 插（拔）旗时笔记是什么样 }，flagRedo 是撤回掉、还能重做的
  noteMark(step) {
    this.plugin.markedIn = this;
    this.plugin.hlFresh = false;
    if (this.markPath !== this.file.path) { this.markPath = this.file.path; this.markLog = []; this.markRedo = []; this.flagLog = []; this.flagRedo = []; }
    this.flagRedo = [];
    if (step.flag) this.flagLog.push({ flag: step.flag, at: this.markAt() });
    else if (step.doc) this.markDoc = step.doc;
    else { this.markLog.push(step); this.markRedo = []; }
  }

  // 笔记现在是什么样：编辑模式 → 正文；阅读模式 → 在目录上标过几步
  markAt() { const cm = this.view.getMode() === 'source' && this.view.editor && this.view.editor.cm; return cm ? cm.state.doc : this.markLog.length; }

  // 在目录上标完以后按 ⌘Z（redo 为 true：⌘⇧Z）。返回 true：处理了；false：不归这里管，照 Obsidian 原来的来
  //   为什么要管：在目录上右键、点标题以后，光标不在正文里，Obsidian 不知道 ⌘Z 是给谁的，什么都不做
  //   换了别的笔记，或者光标在输入框、页标题里 → 不管
  //   编辑模式：光标在正文里、标完以后又打过字 → 不管（Obsidian 自己会撤销打的字）；其余 → 撤销正文的上一步，正文停在原来滚到的地方
  //   阅读模式：把那一行改回标之前的样子
  // 例：右键"问题1"点浅红，按 ⌘Z → "问题1"的浅红没了，正文不动
  undoMark(redo) {
    const p = this.plugin, view = this.view, a = document.activeElement;
    if (!this.root.isConnected || !this.file || this.markPath !== this.file.path || p.app.workspace.getActiveFile() !== this.file) return false;
    if (document.querySelector('.modal-container, .menu')) return false;
    if (a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.closest('.inline-title'))) return false;
    // 最近一步是插旗或拔旗（那以后笔记没变过，或者变了又撤销回来了）→ 撤回它
    const flagFrom = redo ? this.flagRedo : this.flagLog, last = flagFrom[flagFrom.length - 1], at = this.markAt();
    if (last && (last.at === at || (last.at.eq && at.eq && last.at.eq(at)))) {
      const node = this.nodes.find((n) => n.flagKey === last.flag);
      flagFrom.pop();
      if (node) { (redo ? this.flagLog : this.flagRedo).push(last); this.toggleFlag(node, true); return true; }
    }
    if (view.getMode() !== 'source') {
      const from = redo ? this.markRedo : this.markLog, to = redo ? this.markLog : this.markRedo, step = from[from.length - 1];
      if (!step) return false;
      const now = redo ? step.was : step.now, back = redo ? step.now : step.was;
      const text = now.replace(/^#{1,6}[ \t]+/, '').trim();
      const node = this.nodes.find((n) => n.h.heading.trim() === text);
      if (!node) return false;
      from.pop(); to.push(step);
      this.editHeading(node, (old) => (old === now ? back : old), true);
      return true;
    }
    const cm = view.editor && view.editor.cm;
    if (!cm) return false;
    const before = cm.state.doc;
    if (a && a.isContentEditable && before !== this.markDoc) return false;
    const snap = cm.scrollSnapshot();
    this.keepUntil = performance.now() + 5000;
    if (redo) view.editor.redo(); else view.editor.undo();
    const after = cm.state.doc;
    if (after === before) return true;
    cm.dispatch({ effects: snap }); // 撤销会把正文滚到光标那里 → 滚回来
    this.markDoc = after;
    // 目录里跟着换字：前后行数一样，把变了的标题行找出来
    if (before.lines === after.lines) {
      const list = [];
      for (const n of this.nodes) {
        const i = n.h.position.start.line + 1;
        if (i > after.lines) continue;
        const was = before.line(i).text, now = after.line(i).text;
        if (was !== now && /^#{1,6}[ \t]/.test(now) && was.replace(/^#{1,6}[ \t]+/, '').trim() === n.h.heading.trim()) list.push([n, now]);
      }
      if (list.length) this.relabel(list);
    }
    if (typeof view.save === 'function') view.save();
    return true;
  }

  // 目录里一个标题这一行（row）：标题自己带图片吗（node.h.heading 里写着 ![[图.png]] 或 ![说明](图.png)）？
  //   带 → 鼠标在这一行停 0.5 秒，图片在目录旁边显示出来；鼠标移开、按下鼠标、滚动目录 → 图片消失
  //   不带 → 什么都不做；图片只在标题下面的正文里也算不带
  // 例："84_完全平方数 ![[paste-c6427ef.png]]" → 目录里显示"84_完全平方数"，鼠标停 0.5 秒 → 旁边显示 paste-c6427ef.png
  hoverPics(row, node) {
    if (!this.picsOf(node.h.heading).length) return;
    row.addEventListener('mouseenter', () => {
      this.hidePics();
      this.picTimer = window.setTimeout(() => this.showPics(row, this.picsOf(node.h.heading)), 500);
    });
    for (const ev of ['mouseleave', 'mousedown']) row.addEventListener(ev, () => this.hidePics());
    row.addEventListener('wheel', () => this.hidePics(), { passive: true });
  }

  // 标题的原文 heading 里写着的图片 → 一组能直接放进 <img src> 的地址，按写的先后排；找不到的图片、不是图片的附件不算
  picsOf(heading) {
    const out = [];
    for (const m of heading.matchAll(/!\[\[([^\]]*)\]\]|!\[[^\]]*\]\(([^)]*)\)/g)) {
      let link = (m[1] || m[2] || '').split('|')[0].trim().replace(/^<|>$/g, '');
      if (/^https?:/i.test(link)) { out.push(link); continue; }
      if (m[2]) { try { link = decodeURIComponent(link); } catch (e) { /* 地址里有单独的 % → 照原样找 */ } }
      const f = this.plugin.app.metadataCache.getFirstLinkpathDest(link.split('#')[0], this.file ? this.file.path : '');
      if (f instanceof TFile && /^(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(f.extension)) out.push(this.plugin.app.vault.getResourcePath(f));
    }
    return out;
  }

  // 把 srcs 这几张图片显示在 row 这一行旁边：左边空地方大 → 放目录左边；右边大 → 放右边；两边都窄（目录单独开成小窗口）→ 放这一行下面，下面放不下就放上面
  showPics(row, srcs) {
    const doc = row.ownerDocument, win = doc.defaultView, body = doc.body;
    if (!row.isConnected) return;
    const box = body.createDiv('fo-pics');
    this.picBox = box;
    const p = this.panel.getBoundingClientRect(), r = row.getBoundingClientRect(), gap = 8;
    const left = p.left - gap * 2, right = win.innerWidth - p.right - gap * 2, side = Math.max(left, right);
    const beside = side >= 240;
    box.style.setProperty('--fo-pic-h', Math.floor((win.innerHeight - 30) / srcs.length) - 6 + 'px'); // 几张图片合起来不超过窗口的高
    box.style.setProperty('--fo-pic-w', Math.min(560, beside ? side : win.innerWidth - gap * 2) + 'px');
    const place = () => {
      const w = box.offsetWidth, h = box.offsetHeight;
      let x = beside ? (left >= right ? p.left - gap - w : p.right + gap) : r.left;
      let y = beside ? r.top : r.bottom + gap;
      if (!beside && y + h > win.innerHeight - gap && r.top - gap - h >= gap) y = r.top - gap - h;
      box.style.left = Math.max(gap, Math.min(x, win.innerWidth - w - gap)) + 'px';
      box.style.top = Math.max(gap, Math.min(y, win.innerHeight - h - gap)) + 'px';
      box.addClass('is-on');
    };
    for (const src of srcs) { const img = box.createEl('img'); img.onload = place; img.src = src; }
  }

  // 图片正显示着 → 拿掉；还在等 0.5 秒 → 不等了
  hidePics() {
    window.clearTimeout(this.picTimer);
    if (this.picBox) { this.picBox.remove(); this.picBox = null; }
  }

  // 你正在读的标题 = 最后一个"顶边已经到了正文可见区域最上面 30 像素以内（或者更上面）"的标题
  // 编辑模式：按标题在屏幕上的真实位置算（一段很长的正文折成好几行时，按行号算会差一截）
  // 阅读模式：拿不到每个标题的屏幕位置，按 Obsidian 给的"最上面是第几行"算
  //   编辑器还没量好没显示过的行有多高，滚动的那一刻位置可能还是估的，所以：
  //     放进编辑器自己"量尺寸"的那一步里算（requestMeasure 的 read）
  //     滚动停下 0.12 秒后再算一次
  updateCurrent(force) {
    // PDF 窗口：你正在读的 = 起始页不超过现在这一页的最后一个章节、小节（标题是按起始页从前往后排的）
    // 例：现在第 8 页，目录是 2 方法（6）、2.1 GRPO（6）、2.2 奖励设计（12）→ 高亮 2.1 GRPO
    if (this.isPdf) {
      const pv = this.plugin.pdfViewerOf(this.view.leaf);
      const page = pv ? pv.currentPageNumber || 1 : 1;
      let cur = null;
      for (const node of this.nodes) if (node.h.position.start.line <= page) cur = node;
      this.setCurrent(cur, force);
      return;
    }
    const cm = this.view.getMode && this.view.getMode() === 'source' && this.view.editor && this.view.editor.cm;
    if (cm && typeof cm.requestMeasure === 'function') {
      cm.requestMeasure({ key: this, read: () => this.findCurrentInEditor(cm), write: (cur) => this.setCurrent(cur, force) });
      clearTimeout(this.settleTimer);
      this.settleTimer = setTimeout(() => {
        cm.requestMeasure({ key: this, read: () => this.findCurrentInEditor(cm), write: (cur) => this.setCurrent(cur, false) });
      }, 120);
      return;
    }
    let cur = null;
    const mode = this.view.currentMode;
    const top = mode && typeof mode.getScroll === 'function' ? mode.getScroll() : 0;
    for (const node of this.nodes) {
      if (node.h.position.start.line <= top + 1) cur = node;
      else break;
    }
    // 刚点过目录里的一个标题：它停在正中间，最上面是它前面的内容 → 还是标着点的那个，直到你自己滚动、按键
    if (this.jumped && this.nodes.includes(this.jumped)) cur = this.jumped;
    this.setCurrent(cur, force);
  }

  // 编辑模式下找你正在读的标题：光标在屏幕上 → 光标所在的标题；不在 → 最后一个顶边在可见区域最上面 30 像素以内（或者更上面）的标题
  // 30 像素：点目录跳过去的标题停在离顶边 16 像素的地方，算得上；紧跟在它下面的下一个标题（至少再往下一行字）算不上
  // 已经滚到最底下、再也滚不动时：返回可见区域里最后一个标题（最后几个标题没法滚到最上面，不这样就永远轮不到它们）
  findCurrentInEditor(cm) {
    const box = cm.scrollDOM.getBoundingClientRect();
    // 光标在屏幕上看得见 → 你正在读的就是光标所在的那个标题（光标那一行或它上面最近的一个标题）
    //   例：屏幕最上面还是"LoRA 参数"那一节，光标点在下面"假设第一轮只擅长简单题"标题里 → 高亮"假设第一轮…"
    // 光标被滚出了屏幕（只是滚着看、没点正文）→ 照下面按屏幕最上面的标题算
    const head = cm.state.selection.main.head;
    const cc = cm.coordsAtPos(head);
    if (cc && cc.bottom > box.top && cc.top < box.bottom) {
      const lineNo = cm.state.doc.lineAt(head).number - 1; // Obsidian 的行号从 0 开始
      let byCaret = null;
      for (const node of this.nodes) { if (node.h.position.start.line <= lineNo) byCaret = node; else break; }
      return byCaret;
    }
    const atBottom = cm.scrollDOM.scrollTop + cm.scrollDOM.clientHeight >= cm.scrollDOM.scrollHeight - 2;
    const limit = atBottom ? box.bottom - 40 : box.top + 30;
    const doc = cm.state.doc;
    let cur = null;
    for (const node of this.nodes) {
      const line = node.h.position.start.line + 1; // CodeMirror 的行号从 1 开始，Obsidian 的从 0 开始
      if (line > doc.lines) break;
      const top = cm.documentTop + cm.lineBlockAt(doc.line(line).from).top;
      if (top <= limit) cur = node;
      else break;
    }
    return cur;
  }

  // 你正在读的标题换成 cur：换了才改高亮、滚动目录（force 为 true 时不管换没换都改）
  //   刚点过目录里的标题、正文还在往那里滚（0.8 秒内）→ 不改，免得高亮在中间经过的标题上一闪一闪
  setCurrent(cur, force) {
    if (!force && performance.now() < (this.lockUntil || 0)) return;
    if (cur === this.current && !force) return;
    this.current = cur;
    this.applyState();
    this.scrollToCurrent(true);
  }

  // 这个标题下面的子标题显示不显示？
  //   手动设过 → 按手动设的
  //   标题比"默认展开到第几级"浅 → 显示
  //   开了自动展开，并且它是你正在读的标题或者是它的上级 → 显示
  //   别的情况 → 不显示
  isExpanded(node, skipFold) {
    if (this.manual.has(node.key) && !(skipFold && !this.manual.get(node.key))) return this.manual.get(node.key);
    const s = this.plugin.settings;
    if (node.level < this.effectiveLevel()) return true;
    if (s.outlineAuto) {
      for (let n = this.current; n; n = n.parent) if (n === node) return true;
    }
    return false;
  }

  // 现在展开到第几级：手动选过（this.level）就用选的，没选过用设置里的默认级别
  effectiveLevel() { return this.level || this.plugin.settings.outlineLevel; }

  // 把这篇的目录现在收成什么样记进设置（outlineFold），换到别的页再回来、重开 Obsidian 都照这个样子
  //   笔记里已经没有的标题不记；什么都没收、没选级别 → 这篇不记
  // 例：收起"哈希、双指针与滑动窗口"，去看别的页，再回来 → 它还是收着的
  saveFold() {
    if (!this.file) return;
    const rec = {}, open = {};
    for (const n of this.nodes) if (this.manual.has(n.key)) open[n.key] = this.manual.get(n.key);
    if (this.level) rec.level = this.level;
    if (Object.keys(open).length) rec.open = open;
    if (Object.keys(rec).length) this.plugin.settings.outlineFold[this.file.path] = rec;
    else delete this.plugin.settings.outlineFold[this.file.path];
    this.plugin.save();
  }

  // 点了面板顶上的数字 n：展开到第 n 级，清掉用箭头手动展开收起的状态，并记住这篇笔记选的是第 n 级
  setLevel(n) {
    if (this.markColors().length) this.setMarkColors([]);
    this.level = n;
    this.manual.clear();
    this.saveFold();
    this.applyState();
  }

  // 荧光笔色块里亮着的颜色（outlineMarkColors）；旧版开关 outlineMarkOnly 开着、又没选过颜色 → 当作四种都亮
  markColors() {
    const s = this.plugin.settings;
    if ((!s.outlineMarkColors || !s.outlineMarkColors.length) && s.outlineMarkOnly) return ['黄'].concat(MARK_COLORS);
    return s.outlineMarkColors || [];
  }
  hideMarks() { return (!this.isPdf && this.plugin.settings.outlineHideMarks) || []; }
  // 换成藏起 list 这几种标记的标题（空 → 不藏）；正在"只看"的那几种里有它们 → 不再只看它们
  setHideMarks(list) {
    this.plugin.settings.outlineHideMarks = list.slice();
    this.setMarkColors(this.markColors().filter((c) => !list.includes(c)));
  }
  // 标题 node 有没有标记 c（颜色名、'删除线'、'红旗'）
  hasMark(node, c) { return c === FLAG_PICK ? this.isFlagged(node) : c === STRIKE_PICK ? !!node.struck : !!node.colors && node.colors.has(c); }
  // 换成只列出 sel 这几种颜色的标题（空 → 按层级显示）；存进设置，所有笔记的目录一起重画状态
  setMarkColors(sel) {
    this.plugin.settings.outlineMarkColors = sel.slice();
    this.plugin.settings.outlineMarkOnly = false;
    const hid = this.plugin.settings.outlineHideMarks || [];
    if (sel.some((c) => hid.includes(c))) this.plugin.settings.outlineHideMarks = hid.filter((c) => !sel.includes(c)); // 要只看它 → 不再藏它
    this.plugin.save();
    for (const o of this.plugin.outlines.values()) o.applyState();
  }

  // 按当前状态改 class：哪些子标题收着、哪条横线藏起来、哪个是你正在读的
  applyState() {
    // 只列出标了亮着的颜色的标题：sel 是亮着的颜色（和旗子）；一个标题标了其中任何一种就算（hit）
    const sel = this.markColors();
    //   带了藏起来的标记（off，见 hideMarks）→ 不管怎样都不列
    const has = (n, c) => this.hasMark(n, c), offs = this.hideMarks();
    const off = (n) => offs.some((c) => has(n, c));
    const hit = (n) => sel.some((c) => has(n, c)) && !off(n);
    const markOnly = sel.length > 0 && !this.isPdf && this.nodes.some(hit);
    for (const n of this.nodes) { n.rowEl.toggleClass('is-marked', hit(n)); n.barEl.toggleClass('is-marked', hit(n)); n.rowEl.toggleClass('is-off', off(n)); n.barEl.toggleClass('is-off', off(n)); }
    this.hideBtn.toggleClass('is-on', offs.length > 0);
    this.root.toggleClass('has-filter', sel.length > 0 || offs.length > 0); // 只看、隐藏开着 → 亮着的圆点、旗子和蓝色齿轮一直看得见（styles.css）
    this.root.toggleClass('fo-mark-only', markOnly);
    this.markBtn.toggleClass('is-on', markOnly);
    // 颜色圆点：亮着的加 is-on；这篇笔记里没有标这种颜色的标题 → is-none（淡一些）
    for (const [c, d] of Object.entries(this.markDots)) {
      d.toggleClass('is-on', sel.includes(c));
      d.toggleClass('is-none', !this.nodes.some((n) => has(n, c)));
    }
    this.root.toggleClass('is-pinned', !!this.plugin.settings.outlinePinned);
    this.root.toggleClass('is-open', this.root.hasClass('is-open') || this.stayOpen());
    this.pin.toggleClass('is-on', this.plugin.settings.outlinePinned);
    const lv = this.effectiveLevel();
    this.levelsEl.querySelectorAll('.fo-level').forEach((b) => b.toggleClass('is-on', !markOnly && Number(b.dataset.level) === lv));
    this.defaultBtn.toggleClass('is-shown', !!this.level && this.level !== this.plugin.settings.outlineLevel);
    this.pin.setAttr('aria-label', this.plugin.settings.outlinePinned ? '取消固定' : '固定');
    // 目录里标成"正在读"（蓝色加粗）的是哪个标题：平时就是你正在读的那个（this.current）
    //   只显示标黄的标题时，正在读的那个可能没标黄、不在列表里 → 标它前面最近的一个标黄标题（它自己标黄就是它自己）
    //   正在读的那个藏起来了 → 也一样，标它前面最近的一个没藏的
    // 例：读到"怎么做到8线程并行的？"（没标黄），它前面最近的标黄标题是"为什么每题采样 4 次？"→ 目录里这一条蓝色加粗
    let cur = this.current;
    const seen = (n) => (markOnly ? hit(n) : !off(n));
    if (cur && !seen(cur)) {
      const i = this.nodes.indexOf(cur);
      cur = null;
      for (let k = i - 1; k >= 0; k--) if (seen(this.nodes[k])) { cur = this.nodes[k]; break; }
    }
    // 展开着吗：藏起来的标题看不见箭头，以前点箭头收起过也不算数 → 不然它下面的子标题没法打开
    const open = (n) => this.isExpanded(n, off(n));
    this.shownCurrent = cur;  // scrollToCurrent 滚到它
    for (const node of this.nodes) {
      const expanded = open(node);
      if (node.kidsEl) {
        node.kidsEl.toggleClass('is-collapsed', !expanded);
        node.rowEl.toggleClass('is-folded', !expanded);
      }
      // 横线：它所有的上级标题都展开着才显示
      //   只显示标黄的标题时：带标黄的横线都显示，不管上级收没收起
      let shown = true;
      if (!markOnly) for (let n = node.parent; n; n = n.parent) if (!open(n)) { shown = false; break; }
      node.barEl.toggleClass('is-hidden', !shown);
      node.barEl.toggleClass('is-current', node === cur);
      node.rowEl.toggleClass('is-current', node === cur);
    }
  }

  // 让面板和横线滚到你正在读的标题那里（smooth 为 true 时平滑滚动）
  //   滚到的是目录里标成"正在读"的那一条（shownCurrent，见 applyState）
  scrollToCurrent(smooth) {
    const cur = this.shownCurrent;
    if (!cur || performance.now() < (this.keepUntil || 0)) return; // 刚标过颜色 → 目录列表不动（见 colorHeading）
    const behavior = smooth ? 'smooth' : 'auto';
    if (this.root.hasClass('is-open')) cur.rowEl.scrollIntoView({ block: 'nearest', behavior });
    else cur.barEl.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }

  // 把 moving 这个标题的整节挪到 target 的前面（after 为 false）或者 target 整节的后面（after 为 true）
  // 一节 = 从这个标题那一行开始，到下一个级别相同或更浅（# 更少）的标题之前；最后一节到文件末尾
  // 例：## A（下面有 ### A1、正文）、## B，把 A 拖到 B 后面 → 变成 ## B、## A、### A1、正文
  // 编辑模式下用编辑器改，Ctrl+Z 可以撤销；阅读模式下直接改文件
  async moveSection(moving, target, after) {
    const file = this.file;
    const editor = this.view.getMode() === 'source' ? this.view.editor : null;
    const text = editor ? editor.getValue() : await this.plugin.app.vault.read(file);
    const lines = text.split('\n');
    // 标题直接从现在的文字里找：刚改完文字时，Obsidian 要等保存以后（大约 2 秒）才会更新它记的标题位置，用它会找错行
    const headings = parseHeadings(lines);
    const iMove = headings.findIndex((h) => h.key === moving.key);
    const iTarget = headings.findIndex((h) => h.key === target.key);
    if (iMove < 0 || iTarget < 0) { new Notice('没找到这个标题，可能刚改过文字，稍等一下再拖'); return; }
    // 第 i 个标题那一节的结束行（不含）
    const endOf = (i) => {
      for (let j = i + 1; j < headings.length; j++) if (headings[j].level <= headings[i].level) return headings[j].line;
      return lines.length;
    };
    const s0 = headings[iMove].line, s1 = endOf(iMove);
    let at = after ? endOf(iTarget) : headings[iTarget].line;
    if (at >= s0 && at <= s1) return; // 放回原处，不用动
    const block = lines.slice(s0, s1);
    // 被挪的这一节最后一行有字的话，补一个空行，免得挪过去以后和下一个标题挤在一起
    if (block.length && block[block.length - 1].trim() !== '') block.push('');
    const rest = lines.slice(0, s0).concat(lines.slice(s1));
    if (at > s1) at -= (s1 - s0);
    // 放到文件末尾、而前面最后一行有字时，先补一个空行
    if (at === rest.length && rest.length && rest[rest.length - 1].trim() !== '') { rest.push(''); at = rest.length; }
    const out = rest.slice(0, at).concat(block, rest.slice(at)).join('\n');
    this.flashKey = moving.key;
    if (editor) {
      const last = editor.lastLine();
      editor.transaction({ changes: [{ from: { line: 0, ch: 0 }, to: { line: last, ch: editor.getLine(last).length }, text: out }] });
      // 马上保存：Obsidian 保存后才会更新标题位置，目录跟着重画
      if (typeof this.view.save === 'function') await this.view.save();
    } else {
      await this.plugin.app.vault.modify(file, out);
    }
  }

  // 点了目录里的一个标题（或者一条横线）：
  //   目录马上把这个标题标成你正在读的
  //   编辑模式 → 正文滚动，让这个标题停在可见区域正中间（笔记最前面的标题上面没有东西可滚，停在它自己的位置）；
  //             编辑器只量过看得见的几屏，远处的行一开始是按平均行高估的，滚过去以后高度会变、位置会漂，
  //             所以滚完以后每 0.12 秒再量一次、补一次，连续两次都对上才算停准（最多约 1.3 秒）
  //             那一行已经在屏幕上时（coordsAtPos）按像素差补，比按行高估算的准
  //   阅读模式 → 用 Obsidian 自带的跳转，跳到以后再往回滚半屏，让标题停在中间（见 centerPreview）
  jump(node) {
    this.keepUntil = 0;
    // PDF 窗口：翻到这个章节的起始页，放大比例不变（直接改 pdf.js 的 currentPageNumber，不用会把比例重置的 setEphemeralState）
    if (this.isPdf) {
      this.setCurrent(node, true);
      const pv = this.plugin.pdfViewerOf(this.view.leaf);
      if (pv) pv.currentPageNumber = node.h.position.start.line;
      return;
    }
    this.setCurrent(node, true);
    this.lockUntil = performance.now() + 1600;
    const cm = this.view.getMode && this.view.getMode() === 'source' && this.view.editor && this.view.editor.cm;
    if (!cm || typeof cm.requestMeasure !== 'function') {
      this.view.setEphemeralState({ line: node.h.position.start.line });
      this.centerPreview(node);
      return;
    }
    this.endJumpSettle();
    // 光标也放到这个标题上（行末）：目录是跟着光标亮的，光标留在原处、又还看得见时，目录会变回原来那一项
    { const ln = cm.state.doc.line(Math.min(Math.max(node.h.position.start.line + 1, 1), cm.state.doc.lines)); cm.dispatch({ selection: { anchor: ln.to } }); }
    // 这次要跳的行：CodeMirror 从 1 数行号；刚删短了笔记也不会越界
    const pos = () => cm.state.doc.line(Math.min(Math.max(node.h.position.start.line + 1, 1), cm.state.doc.lines)).from;
    let stable = 0;
    // 量一次该滚到哪：量得到那一行在屏幕上的位置 → 按像素差；量不到（还没渲染） → 按行高估算
    const scrollOnce = (behavior) => cm.requestMeasure({
      key: 'fo-jump',
      read: () => {
        const at = pos();
        const box = cm.scrollDOM.getBoundingClientRect();
        const coords = typeof cm.coordsAtPos === 'function' ? cm.coordsAtPos(at) : null;
        if (coords) return cm.scrollDOM.scrollTop + (coords.top + coords.bottom) / 2 - box.top - box.height / 2;
        return cm.scrollDOM.scrollTop + cm.documentTop + cm.lineBlockAt(at).top - box.top - box.height / 2;
      },
      write: (top) => {
        const max = Math.max(0, cm.scrollDOM.scrollHeight - cm.scrollDOM.clientHeight);
        top = Math.max(0, Math.min(top, max));
        // 差 2 像素以内就不动；连着两次都这么近 → 停准了，收工
        if (Math.abs(top - cm.scrollDOM.scrollTop) <= 2) {
          if (++stable >= 2) this.endJumpSettle();
          return;
        }
        stable = 0;
        cm.scrollDOM.scrollTo({ top, behavior });
      },
    });
    scrollOnce('auto');
    // 之后自动补 8 次；自己滚鼠标、按键、点正文就停，免得和你的操作抢
    const ac = this.jumpAbort = new AbortController();
    const stop = () => { this.lockUntil = 0; this.endJumpSettle(); };
    for (const type of ['wheel', 'pointerdown', 'keydown']) {
      cm.scrollDOM.addEventListener(type, stop, { once: true, passive: true, signal: ac.signal });
    }
    let n = 0;
    const settle = () => {
      if (n++ >= 8) { this.endJumpSettle(); return; }
      scrollOnce('auto');
      this.jumpTimer = setTimeout(settle, n < 3 ? 120 : 220);
    };
    this.jumpTimer = setTimeout(settle, 140);
  }

  // 停掉上一次点击后的"量位置、补滚动"（点别的标题、销毁目录时用）
  // 阅读模式：Obsidian 把标题跳到最上面以后，把它挪到可见区域正中间；下面的内容还在一段段画出来、位置会变 → 每 0.1 秒看一次，挪准两次就停，最多 10 次
  //   你自己滚了鼠标、按了键 → 不再挪；jumped 记着点的是哪个标题，正文没再滚动之前，目录一直标着它（见 updateCurrent）
  centerPreview(node) {
    const box = this.view.containerEl.querySelector('.markdown-preview-view');
    if (!box) return;
    clearTimeout(this.jumpTimer);
    if (this.jumpAbort) this.jumpAbort.abort();
    const ac = this.jumpAbort = new AbortController();
    for (const type of ['wheel', 'pointerdown', 'keydown']) box.addEventListener(type, () => { this.jumped = null; ac.abort(); }, { once: true, passive: true, signal: ac.signal });
    this.jumped = node;
    const words = (t) => t.replace(/[\s*=#`$]|\{(?:浅红|深红|暗红)\}/g, '');
    let n = 0, ok = 0;
    const step = () => {
      if (ac.signal.aborted) return;
      const r = box.getBoundingClientRect();
      // 画出来的同级标题里，字一样、离最上面最近的那个（第一次它就在最上面，之后在中间）
      const want = words(node.h.heading), aim = n ? r.top + r.height / 2 : r.top;
      const el = [...box.querySelectorAll('h' + node.level)].filter((h) => words(h.textContent) === want).sort((a, b) => Math.abs(a.getBoundingClientRect().top - aim) - Math.abs(b.getBoundingClientRect().top - aim))[0];
      if (el) {
        const e = el.getBoundingClientRect(), was = box.scrollTop;
        box.scrollTop += (e.top + e.bottom) / 2 - r.top - r.height / 2;
        ok = Math.abs(box.scrollTop - was) <= 2 ? ok + 1 : 0;
        n++;
      }
      if (ok < 2 && ++this._centerTries < 10) this.jumpTimer = setTimeout(step, 100);
    };
    this._centerTries = 0;
    this.jumpTimer = setTimeout(step, 60);
  }

  endJumpSettle() {
    clearTimeout(this.jumpTimer);
    this.jumpTimer = 0;
    if (this.jumpAbort) { this.jumpAbort.abort(); this.jumpAbort = null; }
  }
}

// ---------- 全局搜索 ----------
// 文件标签那一行右端的放大镜（或者命令"OneNote 布局：全局搜索"）打开这个窗口
// 窗口里从上到下：
//   搜索框 + 范围（所有笔记本 / 当前笔记本 / 当前分区 / 当前页）：打字时不搜，按回车才搜；结果列出来以后再按回车，跳到选中的那一条
//   一排开关：笔记本、分区、页名、标题、正文——打开的才搜、才显示；你的选择记在 settings.searchKinds 里
//   结果：按开关的顺序分组，每组标题后面是条数
//     笔记本、分区、页名：每条第一行是名字（搜到的字高亮），第二行是它在哪里
//     标题、正文：按页归在一起——先一行页名（第二行是它在哪个笔记本、分区），下面缩进列出这一页里搜到的每一处
//   鼠标按下就跳转（不等松开），上下键选、回车也能跳（结果已经是框里这些字搜出来的时候）
//   正文里一页搜到超过 5 处 → 先列前 5 处，下面一行"还有 N 处"，点它（或选中它按回车）把这一页其余的都列出来，搜索窗口不关
//   正文一共搜到超过 1000 处 → 只列前 1000 处，最后一行提示多打几个字缩小范围
// 图片、附件链接（![[图.png]]、![说明](图.png)）不算正文：先从每一行里去掉再搜
// 加了格式的字也搜得到：每一行先变成屏幕上看到的字（plainOf）再搜；原文里搜得到的也算
//   例：原文"重要性**采样**"，屏幕上是"重要性采样" → 搜"重要性采样"搜得到，跳过去时选中原文里"重要性**采样"这一段
// 匹配规则：搜索框里的字按空格分成几个词，一条结果要每个词都出现才算（不分大小写）
//   例：搜"奖励 函数" → 名字或那一行里同时有"奖励"和"函数"才算
// 隐藏了的笔记本、分区、页：里面搜到的先不列，最下面一行写"隐藏的里面还有 N 条"，点它（或选中它按回车）才列出来，后面写着"已隐藏"
const SEARCH_KINDS = [
  ['notebook', '笔记本'],
  ['section', '分区'],
  ['page', '页名'],
  ['heading', '标题'],
  ['content', '正文'],
];
const SEARCH_SCOPES = [
  ['all', '所有笔记本'],
  ['notebook', '当前笔记本'],
  ['section', '当前分区'],
  ['page', '当前页'],
];

class SearchModal extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
    this.results = [];  // 当前显示的所有结果，按显示顺序；每个是 { el, open } 或者"还有 N 处"那一行 { el, expand }
    this.sel = -1;      // 用上下键选中的是第几条
    this.runId = 0;     // 每搜一次加 1；正文是异步读的，读完发现已经不是最新一次搜索了就不显示
  }

  onOpen() {
    const s = this.plugin.settings;
    this.modalEl.addClass('onl-search-modal');
    const box = this.contentEl;
    box.empty();

    const top = box.createDiv('onl-search-top');
    setIcon(top.createDiv('onl-search-icon'), 'search');
    this.input = top.createEl('input', { type: 'text', cls: 'onl-search-input', attr: { 'aria-label': '搜索' } });
    const scope = top.createEl('select', { cls: 'dropdown onl-search-scope' });
    for (const [key, label] of SEARCH_SCOPES) scope.createEl('option', { value: key, text: label });
    scope.value = s.searchScope;
    scope.onchange = () => { s.searchScope = scope.value; this.plugin.save(); this.run(); };

    const chips = box.createDiv('onl-search-chips');
    for (const [key, label] of SEARCH_KINDS) {
      const chip = chips.createDiv({ cls: 'onl-chip' + (s.searchKinds[key] ? ' is-on' : ''), text: label });
      chip.onclick = () => {
        s.searchKinds[key] = !s.searchKinds[key];
        chip.toggleClass('is-on', s.searchKinds[key]);
        this.plugin.save();
        this.run();
      };
    }

    this.list = box.createDiv('onl-search-results');
    // 打字时不搜；按回车才搜（run）
    // 框里的字改得和上次搜的不一样了 → 上次的结果清掉，免得把旧结果当成新的
    this.input.addEventListener('input', () => {
      if (this.input.value.trim() === this.searched || !this.results.length) return;
      this.runId++;
      this.list.empty();
      this.results = [];
      this.sel = -1;
    });
    this.input.addEventListener('keydown', (e) => {
      // 正在用输入法打字吗（拼音还在候选框里，没上屏）？
      //   是 → 这次的回车、上下键是给输入法的（例：打 "grpo" 按回车上屏英文），搜索框不管
      //   不是 → 上下键选结果；回车：
      //     框里的字和上次搜的不一样（刚打完字），或者现在没列着结果 → 搜，列出结果
      //     一样（结果已经列出来了）→ 跳到选中的那一条（没选 → 第一条）
      // 例：打"梯度"按回车 → 列出结果；按下键选第 3 条，再按回车 → 跳过去
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); this.select(this.sel + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); this.select(this.sel - 1); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        if (this.input.value.trim() !== this.searched || !this.results.length) { this.run(); return; }
        const r = this.results[Math.max(0, this.sel)];
        if (r) this.choose(r);
      }
    });
    // 打开搜索框：框里放上次搜的字，并列出上次的结果（上次也是按回车搜出来的）
    this.input.value = s.searchLast || '';
    this.input.select();
    this.run();
  }

  onClose() { this.contentEl.empty(); }

  // 选中第 i 条；scroll 是 false（鼠标移上去）→ 不滚动列表；上下键、刚搜完 → 滚到能看见这一条
  select(i, scroll = true) {
    if (!this.results.length) return;
    this.sel = (i + this.results.length) % this.results.length;
    this.results.forEach((r, k) => r.el.toggleClass('is-selected', k === this.sel));
    if (scroll) this.results[this.sel].el.scrollIntoView({ block: 'nearest' });
  }

  async choose(r) {
    if (r.expand) { r.expand(); return; } // "还有 N 处"那一行：列出这一页其余的，不跳转、不关窗口
    if (this.choosing) return; // 已经在跳了（例：按下以后又触发了一次）→ 不重复跳
    this.choosing = true;
    this.close();
    await r.open();
  }

  // 按范围算出要搜哪些笔记本、分区、页
  // 返回 { notebooks: [...], sections: [{ sec, nb }], pages: [{ page, sec, nb }], hid }
  //   隐藏了的也在里面，排在最后；hid 是一组 Set，装着哪些笔记本、分区、页是隐藏的（自己隐藏了，或者在隐藏的笔记本、分区里）
  collect() {
    const p = this.plugin, shown = this.collectOnce();
    if (!Object.values(p.settings.hidden).some((x) => Object.keys(x).length)) return { ...shown, hid: new Set() };
    let all;
    p.isHidden = () => false; // 先当作什么都没隐藏，再找一遍
    try { all = this.collectOnce(); } finally { delete p.isHidden; }
    const has = new Set([...shown.notebooks, ...shown.sections.map((x) => x.sec), ...shown.pages.map((x) => x.page)]);
    const more = { notebooks: all.notebooks.filter((x) => !has.has(x)), sections: all.sections.filter((x) => !has.has(x.sec)), pages: all.pages.filter((x) => !has.has(x.page)) };
    return {
      notebooks: shown.notebooks.concat(more.notebooks), sections: shown.sections.concat(more.sections), pages: shown.pages.concat(more.pages),
      hid: new Set([...more.notebooks, ...more.sections.map((x) => x.sec), ...more.pages.map((x) => x.page)]),
    };
  }

  collectOnce() {
    const p = this.plugin;
    const scope = p.settings.searchScope;
    const active = this.app.workspace.getActiveFile();
    const curSec = (active && p.sectionOf(active)) || p.currentSection();
    const curNb = curSec ? p.notebookOf(curSec) : null;
    let nbs = p.shownNotebooks();
    if (scope !== 'all') nbs = nbs.filter((nb) => nb === curNb);
    const out = { notebooks: scope === 'all' ? nbs : [], sections: [], pages: [] };
    for (const nb of nbs) {
      for (const sec of p.shownSections(nb)) {
        if ((scope === 'section' || scope === 'page') && sec !== curSec) continue;
        if (scope !== 'page') out.sections.push({ sec, nb });
        // 分区里直接放着的页，加上每个子文件夹里的页
        for (const page of p.allShownPages(sec)) {
          if (scope === 'page' && page !== active) continue;
          out.pages.push({ page, sec, nb });
        }
      }
    }
    // 范围是全部笔记本时，不在任何笔记本里的笔记（.md）也搜：直接放在笔记库最外层的、放得太深（子文件夹里面又套了文件夹）的
    //   sec、nb 是 null；你隐藏了的笔记本、分区、页里的不算
    // 例：vPara/手写代码-模型结构.md 在最外层 → 搜"手写代码"也列出来，后面写"不在笔记本里"
    if (scope === 'all') {
      const hid = Object.values(p.settings.hidden).flatMap((x) => Object.keys(x));
      for (const page of this.app.vault.getMarkdownFiles()) {
        if (p.holderOf(page) || p.isBookPage(page) || p.staysPut(page) || hid.some((h) => page.path === h || page.path.startsWith(h + '/'))) continue;
        out.pages.push({ page, sec: null, nb: null });
      }
    }
    return out;
  }

  async run() {
    const id = ++this.runId;
    const p = this.plugin;
    const s = p.settings;
    const q = this.input.value.trim();
    s.searchLast = q;
    this.searched = q;  // 这次搜的字：回车时框里的字还是它 → 跳转，不再搜
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    this.showHid = false;      // 点过"隐藏的里面还有 N 条" → true；换了搜索的字就变回 false
    this.expanded = new Set(); // 点过"还有 N 处"的页（路径）；换了搜索的字就清空
    this.list.empty();
    this.results = [];
    this.sel = -1;
    if (!terms.length) {
      return;
    }
    const hit = (text) => { const t = text.toLowerCase(); return terms.every((w) => t.includes(w)); };
    // 原文里搜得到，或者变成屏幕上看到的字以后搜得到，都算
    const hitAny = (text) => hit(noEmbeds(text)) || hit(plainText(text));
    // 去掉一行里的图片、附件链接，还有折叠的记号（<!--折叠-->，屏幕上看不到）：例 "见图 ![[重要性采样示意图.png]]" → "见图 "
    const noEmbeds = (text) => text.replace(/<!--\/?折叠-->/g, '').replace(/!\[\[[^\]]*\]\]/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '');
    const where = (...parts) => parts.filter(Boolean).join(' › ');
    const secName = (sec, nb) => (sec === nb ? '' : sec.name);
    // 一页后面写它在哪：笔记本 › 分区；不在笔记本里的（sec 是 null）→ "不在笔记本里"，有文件夹的再写上文件夹
    const placeOf = (page, sec, nb) => (sec ? where(nb.name, secName(sec, nb)) : where('不在笔记本里', page.parent && !page.parent.isRoot() ? page.parent.path : ''));
    const pillOf = (sec) => (sec ? p.color(sec).pill : '#c4c4c4');
    const { notebooks, sections, pages, hid } = this.collect();
    const HID = '已隐藏';
    const groups = [];

    if (s.searchKinds.notebook) {
      groups.push(['笔记本', notebooks.filter((nb) => hit(nb.name)).map((nb) => ({
        title: nb.name, hid: hid.has(nb), sub: hid.has(nb) ? HID : '', icon: notebookSvg(p.notebookColor(nb)),
        open: async () => { p.settings.collapsed[nb.path] = false; const first = p.shownSections(nb)[0]; if (first) await p.openSection(first); else p.refresh(); },
      }))]);
    }
    if (s.searchKinds.section) {
      groups.push(['分区', sections.filter(({ sec }) => hit(sec.name)).map(({ sec, nb }) => ({
        title: sec.name, hid: hid.has(sec), sub: where(nb.name, hid.has(sec) && HID), pill: p.color(sec).pill,
        open: () => p.openSection(sec),
      }))]);
    }
    if (s.searchKinds.page) {
      groups.push(['页', pages.filter(({ page }) => hit(page.basename)).map(({ page, sec, nb }) => ({
        title: page.basename, hid: hid.has(page), sub: where(placeOf(page, sec, nb), hid.has(page) && HID), pill: pillOf(sec),
        open: () => p.openPage(page),
      }))]);
    }
    // 一页的页名那一行（标题、正文两组里，每一页的命中排在它下面）
    const fileRow = (page, sec, nb) => ({ file: true, hid: hid.has(page), title: page.basename, sub: where(placeOf(page, sec, nb), hid.has(page) && HID), pill: pillOf(sec), open: () => p.openPage(page) });
    if (s.searchKinds.heading) {
      const list = [];
      for (const { page, sec, nb } of pages) {
        if (page.extension !== 'md') continue;
        const hs = ((this.app.metadataCache.getFileCache(page) || {}).headings || []).filter((h) => hitAny(h.heading));
        if (!hs.length) continue;
        list.push(fileRow(page, sec, nb));
        for (const h of hs) list.push({ hid: hid.has(page), title: plainText(h.heading), pill: pillOf(sec), open: () => p.openAt(page, h.position.start.line, null) });
      }
      groups.push(['标题', list]);
    }
    this.render(groups, terms);

    // 正文要读文件，放在最后、异步做；读完以后如果你已经又改了搜索框，就不显示这次的结果
    if (s.searchKinds.content) {
      const list = [];
      const MAX_TOTAL = 1000; // 所有页合计最多列多少处；每页先显示几处见 render 里的 SHOW_PER_PAGE
      let total = 0;
      for (const { page, sec, nb } of pages) {
        if (total >= MAX_TOTAL) break;
        if (page.extension !== 'md') continue; // PDF 不搜正文
        const text = await this.app.vault.cachedRead(page);
        if (id !== this.runId) return;
        if (!hitAny(text)) continue;
        const lines = text.split('\n');
        const found = [];
        for (let i = 0; i < lines.length && total + found.length < MAX_TOTAL; i++) {
          const line = lines[i];
          if (/^\s*#{1,6}\s/.test(line) || !hitAny(line)) continue; // 标题行归"标题"那一组；只在图片链接里出现的不算
          const len = terms[0].length;
          let shown, at, col, end;
          const pl = plainOf(line);
          const pc = pl.text.toLowerCase().indexOf(terms[0]);
          if (pc >= 0) {
            // 在屏幕上看到的字里找到了：结果里显示看到的字；光标选中原文里从这个词第一个字到最后一个字那一段（中间夹着的格式符号一起选上）
            //   例：原文"重要性**采样**"，搜"重要性采样" → 选中"重要性**采样"
            shown = pl.text; at = pc; col = pl.map[pc]; end = pl.map[pc + len - 1] + 1;
          } else {
            // 只在原文里找得到（例：搜的字是链接指向的页名，屏幕上显示的是别名）→ 和以前一样，选中原文里这个词；跳过图片链接里的
            shown = noEmbeds(line); at = shown.toLowerCase().indexOf(terms[0]);
            col = line.toLowerCase().indexOf(terms[0]);
            while (col >= 0 && /(!\[\[[^\]]*|<!--\/?折?)$/.test(line.slice(0, col))) col = line.toLowerCase().indexOf(terms[0], col + 1);
            if (col < 0) col = 0;
            end = col + len;
          }
          found.push({ hid: hid.has(page), key: page.path, n: found.length, title: snippet(shown, at, len), pill: pillOf(sec), open: () => p.openAt(page, i, { from: col, to: end }) });
        }
        total += found.length;
        if (found.length) list.push({ ...fileRow(page, sec, nb), key: page.path }, ...found);
      }
      if (id !== this.runId) return;
      if (total >= MAX_TOTAL) list.push({ note: true });
      groups.push(['正文', list]);
      this.render(groups, terms);
    }
  }

  // 把分好组的结果画出来；搜到的字用 <mark> 标出来
  // keep：点"还有 N 处"以后重画时传进来，是重画前选中的第几条；重画后还选它，列表也不滚动
  render(groups, terms, keep = null) {
    const SHOW_PER_PAGE = 5; // 正文里每页先显示几处；多出来的收进"还有 N 处"
    this.groups = groups; this.terms = terms;
    const scrollTop = this.list.scrollTop;
    this.list.empty();
    this.results = [];
    const isHit = (it) => !it.file && !it.note;
    const hidN = this.showHid ? 0 : groups.reduce((n, [, items]) => n + items.filter((it) => it.hid && isHit(it)).length, 0);
    if (!this.showHid) groups = groups.map(([label, items]) => [label, items.filter((it) => !it.hid)]);
    const total = groups.reduce((n, [, items]) => n + items.filter(isHit).length, 0);
    if (!total) {
      setIcon(this.list.createDiv('onl-search-empty'), 'search-x'); // 没有找到
      if (hidN) { this.addHidRow(hidN, 0); this.select(0); }
      return;
    }
    for (const [label, items] of groups) {
      if (!items.length) continue;
      const g = this.list.createDiv('onl-search-group');
      // 条数只算命中，不算页名那一行
      const cut = items.some((it) => it.note); // 正文搜到的超过了上限，没列全
      g.createDiv({ cls: 'onl-search-group-title', text: `${label}  ${items.filter(isHit).length}${cut ? '+' : ''}` });
      // 正文里每页收起来多少处：页路径 → 个数（这一页没点过"还有 N 处"、第 SHOW_PER_PAGE 处以后的）
      const hidden = {};
      for (const it of items) if (it.n >= SHOW_PER_PAGE && !this.expanded.has(it.key)) hidden[it.key] = (hidden[it.key] || 0) + 1;
      items.forEach((it, k) => {
        if (it.note) return; // 没列全：组名后面的条数带一个 +
        if (it.n >= SHOW_PER_PAGE && !this.expanded.has(it.key)) {
          // 收起来的这一处不画；它是这一页的最后一处 → 画一行"还有 N 处"
          const next = items[k + 1];
          if (!next || next.key !== it.key || next.file) this.addMoreRow(g, it.key, hidden[it.key]);
          return;
        }
        this.addRow(g, it, terms);
      });
    }
    if (hidN) this.addHidRow(hidN, this.results.length);
    // 刚搜完默认选中第一处搜到的地方；第一行是页名（下面才是这一页里搜到的句子）→ 选它下面那一处，按回车直接跳到那句
    const first = this.results[0].file && this.results.length > 1 ? 1 : 0;
    this.select(keep == null ? first : Math.min(keep, this.results.length - 1), keep == null);
    if (keep != null) this.list.scrollTop = scrollTop;
  }

  // "还有 N 处"那一行：点它（或选中它按回车）→ 这一页其余的也列出来，重画，选中的还是这个位置
  addMoreRow(g, key, count) {
    const row = g.createDiv('onl-search-item onl-search-hit onl-search-more');
    row.createDiv('onl-search-pill');
    row.createDiv('onl-search-body').createDiv({ cls: 'onl-search-title', text: `还有 ${count} 处` });
    const idx = this.results.length;
    const r = { el: row, expand: () => { this.expanded.add(key); this.render(this.groups, this.terms, idx); } };
    this.hookRow(row, r, idx);
    this.results.push(r);
  }

  // 最下面"隐藏的里面还有 N 条"那一行：点它（或选中它按回车）→ 把隐藏的笔记本、分区、页里搜到的也列出来
  addHidRow(count, idx) {
    const row = this.list.createDiv('onl-search-item onl-search-more onl-search-hid');
    row.createDiv('onl-search-body').createDiv({ cls: 'onl-search-title', text: `隐藏的里面还有 ${count} 条` });
    const r = { el: row, expand: () => { this.showHid = true; this.render(this.groups, this.terms, idx); } };
    this.hookRow(row, r, idx);
    this.results.push(r);
  }

  // 画一条结果
  addRow(g, it, terms) {
    // 页名那一行：加 onl-search-file；它下面的命中（标题、正文里没有 sub 的）缩进：加 onl-search-hit
    const row = g.createDiv('onl-search-item' + (it.file ? ' onl-search-file' : (it.sub == null && !it.icon ? ' onl-search-hit' : '')));
    if (it.icon) row.createDiv('onl-search-nb').innerHTML = it.icon;
    else row.createDiv('onl-search-pill').style.background = it.pill;
    const body = row.createDiv('onl-search-body');
    highlightInto(body.createDiv('onl-search-title'), it.title, terms);
    if (it.sub) body.createDiv({ cls: 'onl-search-sub', text: it.sub });
    const r = { el: row, open: it.open, file: !!it.file };
    const idx = this.results.length;
    this.hookRow(row, r, idx);
    this.results.push(r);
  }

  // 给一条结果接上鼠标：移动 → 选中它；按下 → 跳转（或展开）
  hookRow(row, r, idx) {
    // 鼠标真的移动到这一条上：只改哪一条是选中的，不滚动列表（以前会把露出一半的那条滚进来，按下和松开时鼠标底下就不是同一条了）
    //   鼠标没动、是结果重画以后正好有一条落在鼠标底下 → 不算（以前算：鼠标停在结果区时打字，选中的变成鼠标底下那一条，回车跳到那一条，不是第一条）
    //   怎么判断"真的动了"：和上一次记下的鼠标位置（mx、my）比；这个窗口里还没记过位置 → 只记下、不改选中
    row.onmousemove = (e) => {
      const moved = this.mx !== undefined && (e.screenX !== this.mx || e.screenY !== this.my);
      this.mx = e.screenX; this.my = e.screenY;
      if (moved && this.sel !== idx) this.select(idx, false);
    };
    // 鼠标左键一按下就跳转，不等松开：按下和松开之间列表重画了（正文结果是后补上来的）也不会丢掉这次点击
    row.onmousedown = (e) => { if (e.button !== 0) return; e.preventDefault(); this.choose(r); };
  }
}

// 把标题原文放进 el：**字** 画成加粗（<strong>），==字== 画成高亮（<mark>），其余的字原样放
// 两种可以套着用：**==字==** → 加粗里面套高亮
// 例："策略 **梯度** 与 ==重要性采样==" → 策略 <strong>梯度</strong> 与 <mark>重要性采样</mark>
// 彩色标记 =={浅红}字== → <mark class="onl-mark-浅红">字</mark>（颜色见 styles.css）
// 公式 $…$ → 画成公式；先把公式换成一个占位的字（\uE000 加序号），公式里的 *、= 才不会被当成加粗、高亮
//   例："除以$\\sqrt{d_k}$" → 除以√dₖ
function headingInto(el, text, maths = null) {
  if (!maths) {
    maths = [];
    text = text.replace(/(?<![\\$])\$(?![$\s])((?:\\.|[^$\\])*?(?<!\s))\$(?![\d$])/g, (all, tex) => String.fromCharCode(0xE000 + maths.push(tex) - 1));
  }
  const put = (t) => {
    let from = 0;
    for (let k = 0; k < t.length; k++) {
      const tex = maths[t.charCodeAt(k) - 0xE000];
      if (tex === undefined) continue;
      if (k > from) el.appendText(t.slice(from, k));
      mathInto(el.createSpan('onl-math'), tex);
      from = k + 1;
    }
    if (from < t.length) el.appendText(t.slice(from));
  };
  const re = /\*\*(.+?)\*\*|==(.+?)==|~~(.+?)~~/g;
  let i = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > i) put(text.slice(i, m.index));
    if (m[1] != null) headingInto(el.createEl('strong'), m[1], maths);
    else if (m[3] != null) headingInto(el.createEl('del'), m[3], maths);
    else {
      const c = m[2].match(MARK_PREFIX);
      const mk = el.createEl('mark');
      if (c) mk.addClass('onl-mark-' + c[1]);
      headingInto(mk, c ? m[2].slice(c[0].length) : m[2], maths);
    }
    i = m.index + m[0].length;
  }
  if (i < text.length) put(text.slice(i));
}

// 把公式 tex 画进 el；Obsidian 的公式库（MathJax）还没加载 → 先放原文，加载好了马上换成公式
function mathInto(el, tex) {
  const draw = () => { el.empty(); el.appendChild(renderMath(tex, false)); finishRenderMath(); };
  if (window.MathJax && window.MathJax.tex2chtml) { draw(); return; }
  el.setText(tex);
  loadMathJax().then(draw);
}

// 把一行 Markdown 原文变成屏幕上看到的字，同时记下看到的每个字在原文里是第几个字
// 返回 { text, map }：text 是看到的字，map[k] 是 text 里第 k 个字在原文 line 里的位置
// 怎么变：
//   图片、附件链接（![[图.png]]、![说明](图.png)）→ 整个去掉
//   [[页|显示名]] → 显示名；[[页]] → 页
//   [说明](网址) → 说明
//   ** * ~~ == ` $ 这几种格式符号 → 去掉（_ 不去：代码名里常有，例 pack_replay_row）
// 例："用 **重要性**采样，见 [[PPO|近端策略优化]]" → text "用 重要性采样，见 近端策略优化"
function plainOf(line) {
  let text = '', i = 0;
  const map = [];
  const keep = (from, to) => { for (let k = from; k < to; k++) { text += line[k]; map.push(k); } };
  const re = /<!--\/?折叠-->|!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)|\[\[([^\]|]*)(?:\|([^\]]*))?\]\]|\[([^\]]*)\]\([^)]*\)|\*\*|~~|==|[*`$]/g;
  let m;
  while ((m = re.exec(line))) {
    keep(i, m.index);
    if (m[0].startsWith('[[')) {
      // 显示名从哪里开始：有 | → 在 "[[页|" 后面；没有 → 在 "[[" 后面
      const from = m.index + 2 + (m[2] != null ? m[1].length + 1 : 0);
      keep(from, from + (m[2] != null ? m[2] : m[1]).length);
    } else if (m[0].startsWith('[')) keep(m.index + 1, m.index + 1 + m[3].length);
    i = m.index + m[0].length;
  }
  keep(i, line.length);
  return { text, map };
}

// 和 plainOf 一样变成屏幕上看到的字，只是不记位置；整页先筛一遍、判断一行搜不搜得到时用（快）
function plainText(text) {
  return text.replace(/<!--\/?折叠-->/g, '')
    .replace(/!\[\[[^\]]*\]\]/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2').replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|~~|==|[*`$]/g, '');
}

// 从一行很长的字里截出搜到的字前后一段，最长 80 个字；前后被截掉的地方加"…"
function snippet(line, col, len) {
  const text = line.trim();
  const start = Math.max(0, col - (line.length - line.trimStart().length) - 30);
  const end = Math.min(text.length, start + 80);
  return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
}

// 把 text 放进 el，里面每一处出现 terms 里任意一个词的地方用 <mark> 包起来
function highlightInto(el, text, terms) {
  const lower = text.toLowerCase();
  const marks = [];
  for (const w of terms) {
    for (let i = lower.indexOf(w); i >= 0; i = lower.indexOf(w, i + w.length)) marks.push([i, i + w.length]);
  }
  marks.sort((a, b) => a[0] - b[0]);
  let pos = 0;
  for (const [a, b] of marks) {
    if (a < pos) continue;
    if (a > pos) el.appendText(text.slice(pos, a));
    el.createEl('mark', { text: text.slice(a, b) });
    pos = b;
  }
  if (pos < text.length) el.appendText(text.slice(pos));
}

// 从一篇笔记的文字里找出所有标题，跳过开头的属性区（--- 之间）和代码块（``` 或 ~~~ 之间）
// 传入 lines（文字按行切开的数组），返回 [{ level, text, line, key }]，line 从 0 开始数
// key 和目录里每个标题的 key 用同一个规则：级别|标题文字|同样的标题出现的第几次
function parseHeadings(lines) {
  const out = [];
  const seen = new Map();
  let i = 0;
  if (lines[0] === '---') {
    for (i = 1; i < lines.length && lines[i] !== '---'; i++);
    i++;
  }
  let fence = null;
  for (; i < lines.length; i++) {
    const line = lines[i];
    const f = line.match(/^\s*(```|~~~)/);
    if (f) { if (!fence) fence = f[1]; else if (f[1] === fence) fence = null; continue; }
    if (fence) continue;
    const m = line.match(/^(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/);
    if (!m) continue;
    const level = m[1].length, text = m[2].trim();
    const base = `${level}|${text}`;
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    out.push({ level, text, line: i, key: `${base}|${n}` });
  }
  return out;
}

// ---------- 画板 ----------
// 画板在笔记里写成挨在一起的三行（中间不能插别的行）：
//   <!-- onl-board {"id":"k3f9","w":800,"h":450,"img":"附件/画板-k3f9.png","items":[{"src":"附件/图1.png","x":40,"y":20,"w":300,"h":200}]} -->
//   ![画板](<../附件/画板-k3f9.png>)
//   <!-- /onl-board -->
// 第一行和第三行是注释：Typora、GitHub 都不显示；第一行里记着画板多大（w、h）、整图存在哪（img）、每张图是哪个文件（src）、放在哪（x、y）、多大（w、h），
//   items 里越靠后的图越在上层
// 第二行是一张普通的图片：插件每次你改完画板就把所有图按位置拼成这一张，所以 Typora、GitHub 里看到的就是你排好的样子
// 在 Obsidian 的编辑模式里，这三行被换成一块可以拖动的画板（BoardEditor）；阅读模式里照常显示那张整图
const { StateField, StateEffect: OnlStateEffect, Prec, EditorState, Transaction } = require('@codemirror/state');
const { EditorView, Decoration, WidgetType, keymap, layer: OnlLayer, RectangleMarker } = require('@codemirror/view');

const BOARD_START = /^<!-- onl-board (\{.*\}) -->\s*$/;
const BOARD_END = /^<!-- \/onl-board -->\s*$/;
const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif'];

// 在编辑器的文字里找出所有画板：返回 [{ from, to, data, raw }]
// from、to 是这三行在文字里的起止位置；data 是第一行里那段 JSON 解析出来的对象；raw 是那段 JSON 原文
function findBoards(doc) {
  const out = [];
  for (let i = 1; i <= doc.lines; i++) {
    const m = doc.line(i).text.match(BOARD_START);
    if (!m) continue;
    let data;
    try { data = JSON.parse(m[1]); } catch (e) { continue; }
    // 结束那一行：往下最多找 3 行
    for (let j = i + 1; j <= Math.min(doc.lines, i + 3); j++) {
      if (BOARD_END.test(doc.line(j).text)) {
        out.push({ from: doc.line(i).from, to: doc.line(j).to, data, raw: m[1] });
        i = j;
        break;
      }
    }
  }
  return out;
}

class BoardWidget extends WidgetType {
  constructor(plugin, data, raw) { super(); this.plugin = plugin; this.data = data; this.raw = raw; }
  // 画板的 JSON 没变 → 不用重画
  eq(other) { return other.raw === this.raw; }
  toDOM(view) {
    const ed = new BoardEditor(this.plugin, view, this.data);
    return ed.root;
  }
  // JSON 变了（比如你刚拖完一张图，插件把新位置写回了文字）→ 不拆掉重画，在原来那块画板上更新位置，免得闪一下
  updateDOM(dom) {
    if (!dom.__board) return false;
    dom.__board.setData(this.data);
    return true;
  }
  get estimatedHeight() { return this.data.h || 300; }
  // 画板里的鼠标和键盘都由画板自己处理，编辑器不要管
  ignoreEvent() { return true; }
}

// 编辑器扩展：在文字里找画板，把那三行换成 BoardWidget
function boardField(plugin) {
  const build = (state) => {
    const decos = findBoards(state.doc).map((b) =>
      Decoration.replace({ widget: new BoardWidget(plugin, b.data, b.raw), block: true }).range(b.from, b.to));
    return Decoration.set(decos);
  };
  return StateField.define({
    create: (state) => build(state),
    update: (value, tr) => (tr.docChanged ? build(tr.state) : value),
    provide: (f) => EditorView.decorations.from(f),
  });
}

// 一块画板的编辑界面
// 结构：.onl-board（占满正文宽度）里面是 .onl-board-stage（按画板的 w、h 画出来，正文比画板窄时整体等比例缩小）
//   stage 里每张图是一个 .onl-board-item；选中的图四个角有小方块，拖角缩放；stage 右下角的斜线拖动改画板大小
//   右上角一排按钮：添加图片、放到最上层、放到最下层、删除选中的图、删除整块画板
class BoardEditor {
  constructor(plugin, cm, data) {
    this.plugin = plugin;
    this.cm = cm;
    this.app = plugin.app;
    this.selected = new Set(); // 选中的图在 items 里的序号
    this.root = createDiv({ cls: 'onl-board', attr: { tabindex: '0' } });
    this.root.__board = this;
    this.stage = this.root.createDiv('onl-board-stage');
    this.toolbar = this.root.createDiv('onl-board-tools');
    const tool = (icon, label, fn) => {
      const b = this.toolbar.createDiv({ cls: 'onl-board-tool', attr: { 'aria-label': label } });
      setIcon(b, icon);
      b.onmousedown = (e) => e.preventDefault();
      b.onclick = (e) => { e.stopPropagation(); fn(); };
      return b;
    };
    tool('image-plus', '添加图片', () => this.pickImage());
    this.toFront = tool('bring-to-front', '放到最上层', () => this.reorder(true));
    this.toBack = tool('send-to-back', '放到最下层', () => this.reorder(false));
    this.delBtn = tool('trash-2', '删除选中的图（图片文件不删）', () => this.removeSelected());
    tool('square-x', '删除整块画板', () => this.removeBoard());
    this.sizer = this.stage.createDiv('onl-board-sizer');
    this.bindEvents();
    this.setData(data);
    this.observer = new ResizeObserver(() => this.layout());
    this.observer.observe(this.root);
  }

  // 换成新的画板数据：图片元素按 items 重新排一遍（已有的图片元素尽量复用，避免闪烁）
  setData(data) {
    this.data = JSON.parse(JSON.stringify(data));
    this.data.items = this.data.items || [];
    const old = [...this.stage.querySelectorAll('.onl-board-item')];
    old.forEach((el) => el.remove());
    this.itemEls = this.data.items.map((it, i) => {
      const reuse = old.find((el) => el.dataset.src === it.src && !el.__used);
      const el = reuse || this.makeItemEl(it);
      el.__used = true;
      this.stage.insertBefore(el, this.sizer);
      return el;
    });
    this.itemEls.forEach((el) => { el.__used = false; });
    for (const i of [...this.selected]) if (i >= this.data.items.length) this.selected.delete(i);
    this.layout();
  }

  makeItemEl(it) {
    const el = createDiv('onl-board-item');
    el.dataset.src = it.src;
    const file = this.app.vault.getAbstractFileByPath(it.src);
    const img = el.createEl('img', { attr: { draggable: 'false' } });
    if (file instanceof TFile) img.src = this.app.vault.getResourcePath(file);
    else el.addClass('is-missing');
    for (const c of ['nw', 'ne', 'sw', 'se']) el.createDiv({ cls: `onl-board-handle is-${c}`, attr: { 'data-corner': c } });
    return el;
  }

  // 按画板大小和正文宽度摆好：scale = 正文宽度 / 画板宽度（最大 1）；每张图按 x、y、w、h 乘上 scale 放
  layout() {
    const d = this.data;
    const avail = this.root.clientWidth || d.w;
    this.scale = Math.min(1, avail / d.w);
    this.stage.style.width = `${d.w}px`;
    this.stage.style.height = `${d.h}px`;
    this.stage.style.transform = `scale(${this.scale})`;
    this.root.style.height = `${d.h * this.scale}px`;
    d.items.forEach((it, i) => {
      const el = this.itemEls[i];
      el.style.left = `${it.x}px`;
      el.style.top = `${it.y}px`;
      el.style.width = `${it.w}px`;
      el.style.height = `${it.h}px`;
      el.toggleClass('is-selected', this.selected.has(i));
    });
    const any = this.selected.size > 0;
    for (const b of [this.toFront, this.toBack, this.delBtn]) b.toggleClass('is-disabled', !any);
  }

  // 鼠标位置换成画板里的坐标（画板被缩小时要除回去）
  point(e) {
    const r = this.stage.getBoundingClientRect();
    return { x: (e.clientX - r.left) / this.scale, y: (e.clientY - r.top) / this.scale };
  }

  bindEvents() {
    const stage = this.stage;
    stage.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.root.focus({ preventScroll: true });
      const handle = e.target.closest('.onl-board-handle');
      const itemEl = e.target.closest('.onl-board-item');
      const start = this.point(e);
      if (e.target === this.sizer) return this.dragSizer(e, start);
      if (itemEl) {
        const i = this.itemEls.indexOf(itemEl);
        // 按着 Shift 或 Ctrl 点图：加选或去掉；直接点：没选中的图就只选它
        if (e.shiftKey || e.ctrlKey || e.metaKey) { this.selected.has(i) ? this.selected.delete(i) : this.selected.add(i); this.layout(); if (!this.selected.has(i)) return; }
        else if (!this.selected.has(i)) { this.selected = new Set([i]); this.layout(); }
        if (handle) return this.dragResize(e, i, handle.dataset.corner);
        return this.dragMove(e, start);
      }
      // 点在空白处：清空选择，然后拖出一个框，框到的图都选上
      this.selected.clear();
      this.layout();
      this.dragMarquee(e, start);
    });

    this.root.addEventListener('keydown', (e) => {
      const items = this.data.items;
      if ((e.key === 'Delete' || e.key === 'Backspace') && this.selected.size) { e.preventDefault(); this.removeSelected(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') { e.preventDefault(); e.stopPropagation(); this.copy(this.selected.size ? 'selected' : 'board'); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); this.selected = new Set(items.map((_, i) => i)); this.layout(); }
      else if (e.key === 'Escape') { this.selected.clear(); this.layout(); }
      else if (e.key.startsWith('Arrow') && this.selected.size) {
        // 方向键挪 1 像素，按着 Shift 挪 10 像素
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        for (const i of this.selected) { items[i].x += dx; items[i].y += dy; }
        this.layout();
        clearTimeout(this.nudgeTimer);
        this.nudgeTimer = setTimeout(() => this.commit(), 400);
      }
    });

    // 右键：点在图上 → 先选中它（它已经在多选里就不动），菜单里是复制、上下层、删除；点在空白处 → 复制整块画板、添加图片
    stage.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const itemEl = e.target.closest('.onl-board-item');
      const m = new Menu();
      if (itemEl) {
        const i = this.itemEls.indexOf(itemEl);
        if (!this.selected.has(i)) { this.selected = new Set([i]); this.layout(); }
        const n = this.selected.size;
        m.addItem((it) => it.setTitle(n > 1 ? `复制这 ${n} 张图（拼成一张）` : '复制图片').setIcon('copy').onClick(() => this.copy('selected')));
        m.addItem((it) => it.setTitle('复制整块画板').setIcon('copy').onClick(() => this.copy('board')));
        m.addSeparator();
        m.addItem((it) => it.setTitle('放到最上层').setIcon('bring-to-front').onClick(() => this.reorder(true)));
        m.addItem((it) => it.setTitle('放到最下层').setIcon('send-to-back').onClick(() => this.reorder(false)));
        m.addSeparator();
        m.addItem((it) => { it.setTitle(n > 1 ? `从画板上拿掉这 ${n} 张图` : '从画板上拿掉').setIcon('trash-2').onClick(() => this.removeSelected()); if (it.setWarning) it.setWarning(true); });
      } else {
        m.addItem((it) => it.setTitle('复制整块画板').setIcon('copy').onClick(() => this.copy('board')));
        m.addItem((it) => it.setTitle('添加图片').setIcon('image-plus').onClick(() => this.pickImage()));
      }
      m.showAtMouseEvent(e);
    });

    // 粘贴图片：截图后点一下画板，按 Ctrl+V
    this.root.addEventListener('paste', async (e) => {
      const files = [...(e.clipboardData ? e.clipboardData.files : [])].filter((f) => f.type.startsWith('image/'));
      if (!files.length) return;
      e.preventDefault();
      e.stopPropagation();
      let at = { x: 40, y: 40 };
      for (const f of files) { await this.addFromBlob(f, at); at = { x: at.x + 30, y: at.y + 30 }; }
    });

    // 拖进来：从 Obsidian 左边的文件列表拖图片文件，或者从电脑的文件夹里拖图片
    this.root.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); this.root.addClass('is-dropping'); });
    this.root.addEventListener('dragleave', (e) => { if (!this.root.contains(e.relatedTarget)) this.root.removeClass('is-dropping'); });
    this.root.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.root.removeClass('is-dropping');
      let at = this.point(e);
      const dm = this.app.dragManager && this.app.dragManager.draggable;
      const vaultFiles = dm ? (dm.files || (dm.file ? [dm.file] : [])) : [];
      for (const f of vaultFiles) {
        if (f instanceof TFile && IMAGE_EXTS.includes(f.extension)) { await this.addFile(f, at); at = { x: at.x + 30, y: at.y + 30 }; }
      }
      for (const f of [...(e.dataTransfer ? e.dataTransfer.files : [])]) {
        if (f.type.startsWith('image/')) { await this.addFromBlob(f, at); at = { x: at.x + 30, y: at.y + 30 }; }
      }
    });
  }

  // 按着鼠标拖动：一直调用 onMove(新鼠标位置)，松手时调用 onUp()
  track(e, onMove, onUp) {
    const move = (ev) => onMove(this.point(ev), ev);
    const up = (ev) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      onUp(ev);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    e.preventDefault();
  }

  // 拖动选中的图：所有选中的图一起跟着鼠标走；松手后写回笔记
  dragMove(e, start) {
    const items = this.data.items;
    const orig = [...this.selected].map((i) => ({ i, x: items[i].x, y: items[i].y }));
    let moved = false;
    this.root.addClass('is-moving');
    this.track(e, (p) => {
      moved = true;
      for (const o of orig) { items[o.i].x = Math.round(o.x + p.x - start.x); items[o.i].y = Math.round(o.y + p.y - start.y); }
      this.layout();
    }, () => { this.root.removeClass('is-moving'); if (moved) this.commit(); });
  }

  // 拖一张图的角缩放：对角那个角不动，图的长宽比不变
  dragResize(e, i, corner) {
    const it = this.data.items[i];
    const o = { x: it.x, y: it.y, w: it.w, h: it.h };
    const ratio = o.h / o.w;
    const fixX = corner.includes('w') ? o.x + o.w : o.x;
    const fixY = corner.includes('n') ? o.y + o.h : o.y;
    this.track(e, (p) => {
      const w = Math.max(24, Math.abs(p.x - fixX));
      const h = Math.round(w * ratio);
      it.w = Math.round(w);
      it.h = h;
      it.x = corner.includes('w') ? Math.round(fixX - it.w) : fixX;
      it.y = corner.includes('n') ? Math.round(fixY - h) : fixY;
      this.layout();
    }, () => this.commit());
  }

  // 拖画板右下角改画板大小：最小 200×120
  dragSizer(e, start) {
    const o = { w: this.data.w, h: this.data.h };
    this.track(e, (p) => {
      this.data.w = Math.max(200, Math.round(o.w + p.x - start.x));
      this.data.h = Math.max(120, Math.round(o.h + p.y - start.y));
      this.layout();
    }, () => this.commit());
  }

  // 在空白处拖出一个框：框碰到的图都选上
  dragMarquee(e, start) {
    const box = this.stage.createDiv('onl-board-marquee');
    this.track(e, (p) => {
      const x = Math.min(p.x, start.x), y = Math.min(p.y, start.y), w = Math.abs(p.x - start.x), h = Math.abs(p.y - start.y);
      Object.assign(box.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
      this.selected = new Set();
      this.data.items.forEach((it, i) => { if (it.x < x + w && it.x + it.w > x && it.y < y + h && it.y + it.h > y) this.selected.add(i); });
      this.layout();
    }, () => box.remove());
  }

  reorder(front) {
    if (!this.selected.size) return;
    const items = this.data.items;
    const picked = items.filter((_, i) => this.selected.has(i));
    const rest = items.filter((_, i) => !this.selected.has(i));
    this.data.items = front ? rest.concat(picked) : picked.concat(rest);
    const start = front ? rest.length : 0;
    this.selected = new Set(picked.map((_, k) => start + k));
    this.setData(this.data);
    this.commit();
  }

  // 复制图片到系统剪贴板
  //   what 是 'selected' → 选中的图：只选了一张就是这张图本身的样子（按它在画板上的大小）；选了几张就按现在的位置拼成一张，刚好框住它们
  //   what 是 'board' → 整块画板拼好的整图
  async copy(what) {
    const items = what === 'selected' ? this.data.items.filter((_, i) => this.selected.has(i)) : this.data.items;
    if (!items.length) { new Notice('画板上还没有图'); return; }
    let box = { x: 0, y: 0, w: this.data.w, h: this.data.h };
    if (what === 'selected') {
      const x = Math.min(...items.map((it) => it.x)), y = Math.min(...items.map((it) => it.y));
      box = { x, y, w: Math.max(...items.map((it) => it.x + it.w)) - x, h: Math.max(...items.map((it) => it.y + it.h)) - y };
    }
    await this.plugin.copyImageBlob(await this.plugin.drawItems(items, box));
    new Notice(what === 'board' ? '已复制整块画板' : items.length > 1 ? `已复制 ${items.length} 张图（拼成一张）` : '已复制图片');
  }

  removeSelected() {
    if (!this.selected.size) return;
    this.data.items = this.data.items.filter((_, i) => !this.selected.has(i));
    this.selected.clear();
    this.setData(this.data);
    this.commit();
  }

  // 删除整块画板：不问，直接从笔记里删掉（画板里用到的图片文件不删；按 ⌘Z 能撤销）
  removeBoard() {
    const b = this.locate();
    if (!b) return;
    const doc = this.cm.state.doc;
    // 连带删掉画板后面那个换行
    const to = Math.min(doc.length, b.to + 1);
    this.cm.dispatch({ changes: { from: b.from, to, insert: '' } });
  }

  // 从笔记库里选一张图片加进来（弹出列表，打字筛选）
  pickImage() {
    const files = this.app.vault.getFiles().filter((f) => IMAGE_EXTS.includes(f.extension) && !/画板-/.test(f.basename));
    new PickModal(this.app, files.map((f) => ({ label: f.path, folder: f })), '选一张图片加到画板上', (t) => this.addFile(t.folder, { x: 40, y: 40 })).open();
  }

  // 把电脑里的图片（粘贴或拖进来的）先存进笔记库的附件文件夹，再加到画板上
  async addFromBlob(blob, at) {
    const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg');
    const name = blob.name && blob.name.includes('.') ? blob.name : `粘贴的图片 ${moment().format('YYYYMMDDHHmmss')}.${ext}`;
    const path = await this.plugin.attachmentPath(name, this.notePath());
    const file = await this.app.vault.createBinary(path, await blob.arrayBuffer());
    await this.addFile(file, at);
  }

  // 把笔记库里的一张图片加到画板上：宽度最大 320 像素（也不超过画板宽度），保持长宽比，放在 at 这个位置
  async addFile(file, at) {
    const size = await loadSize(this.app.vault.getResourcePath(file));
    const w = Math.min(320, size.w, this.data.w - 20);
    const h = Math.round(w * size.h / size.w);
    const x = Math.max(0, Math.min(Math.round(at.x), this.data.w - w));
    const y = Math.max(0, Math.round(at.y));
    this.data.items.push({ src: file.path, x, y, w: Math.round(w), h });
    // 画板不够高 → 往下长到能放下这张图
    if (y + h + 10 > this.data.h) this.data.h = y + h + 10;
    this.selected = new Set([this.data.items.length - 1]);
    this.setData(this.data);
    this.commit();
  }

  notePath() {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    return view && view.file ? view.file.path : '';
  }

  // 在编辑器的文字里找到这块画板（按 id 找）
  locate() {
    return findBoards(this.cm.state.doc).find((b) => b.data.id === this.data.id) || null;
  }

  // 把现在的画板数据写回笔记第一行的注释里，然后（0.4 秒内没有再改的话）重新拼整图
  commit() {
    const b = this.locate();
    if (!b) return;
    const doc = this.cm.state.doc;
    const line = doc.lineAt(b.from);
    const text = `<!-- onl-board ${JSON.stringify(this.data)} -->`;
    if (line.text !== text) this.cm.dispatch({ changes: { from: line.from, to: line.to, insert: text } });
    clearTimeout(this.renderTimer);
    const data = JSON.parse(JSON.stringify(this.data));
    this.renderTimer = setTimeout(() => this.plugin.renderBoardImage(data), 400);
  }
}

// 读一张图片的原始宽高
function loadSize(src) {
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => res({ w: img.naturalWidth || 300, h: img.naturalHeight || 200 });
    img.onerror = () => res({ w: 300, h: 200 });
    img.src = src;
  });
}

// 从 fromDir 这个文件夹到 toPath 这个文件的相对路径，比如 ("笔记本/a", "附件/x.png") → "../../附件/x.png"
function relativePath(fromDir, toPath) {
  const a = fromDir ? fromDir.split('/') : [];
  const b = toPath.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return '../'.repeat(a.length - i) + b.slice(i).join('/');
}

// ---------- 书：从 PDF 工作台导入的笔记本 ----------
// 导入以后的样子（以"抽象代数.pdf"为例）：
//   笔记本/抽象代数/                     ← 笔记本（PDF 文件本身也放在这个文件夹里，所以和笔记本同名的那个分区里能打开整本书）
//   笔记本/抽象代数/第一章 群/            ← 分区：PDF 目录里的第一级
//   笔记本/抽象代数/第一章 群/1.1 群的定义.md  ← 页：PDF 目录里的第二级，一节一篇笔记
// 每篇小节笔记开头记着它对应 PDF 的哪几页：
//   ---
//   原书: "[[抽象代数.pdf]]"
//   页码: 4-8
//   ---
//   下面列出目录里更深一级的条目（点了跳到 PDF 那一页），再往下是空白，给你写笔记

// 文件名里不能有、或者放进链接里会出问题的字符，换成空格
function safeName(s) {
  return s.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || '未命名';
}

// ---------- PDF 高亮、双击跳回笔记、摘录 ----------
// 原理：Obsidian 的"选区链接"长这样 [[书.pdf#page=3&selection=2,0,4,15|书, 第 3 页]]
//   page=3 是第 3 页；selection=2,0,4,15 是"从这一页第 2 行字的第 0 个字，到第 4 行字的第 15 个字"
//   这里的"第几行字"，是 PDF 阅读器给每一页文字层里每一小段字（class="textLayerNode"）编的号（data-idx）
// 高亮：找出笔记库里所有指向这本 PDF 选区的链接，在对应的那几段字上面盖一层半透明的黄色
// 双击高亮：打开写这条链接的那篇笔记，光标放到链接那一行
// 摘录：在 PDF 里选中文字 → 右键"摘录到右栏"，或者点选区上方的小按钮 → 把"> 原文"和选区链接插进右边笔记里光标所在的地方
// 高亮的颜色：名字（写在链接的 &color= 里、存在单独高亮的 color 里）→ 画在 PDF 上的半透明颜色；右键菜单、荧光笔按这个顺序列
const HL_COLOR_NAMES = { yellow: '黄色', orange: '橙色', red: '红色', pink: '粉色', purple: '紫色', blue: '蓝色', cyan: '青色', green: '绿色', gray: '灰色' };
const HL_COLORS = {
  yellow: 'rgba(255, 208, 0, 0.36)', orange: 'rgba(255, 150, 40, 0.34)', red: 'rgba(255, 92, 92, 0.32)', pink: 'rgba(255, 110, 190, 0.30)',
  purple: 'rgba(160, 90, 220, 0.30)', blue: 'rgba(80, 150, 255, 0.32)', cyan: 'rgba(30, 200, 210, 0.32)', green: 'rgba(64, 200, 120, 0.32)', gray: 'rgba(120, 120, 120, 0.28)',
};
// 同一个颜色不透明的样子（荧光笔按钮的图标颜色用）：例 'rgba(255, 208, 0, 0.36)' → 'rgb(255, 208, 0)'
const hlSolid = (c) => (HL_COLORS[c] || HL_COLORS.yellow).replace(/rgba\(([^,]+),([^,]+),([^,]+),[^)]+\)/, 'rgb($1,$2,$3)');

Object.assign(module.exports.prototype, {
  // 笔记库里所有指向 pdf 这个文件某个选区的链接：[{ page, sel: [行, 字, 行, 字], source: 写链接的笔记, line: 链接在第几行, color }]
  // pdfLinks 的结果按 PDF 路径存着：笔记库里的链接变了（metadataCache 的 changed、resolved）才清掉重新算
  //   画高亮时每一页都要用这份列表，不缓存的话一本书几十页就要把整个笔记库的链接表翻几十遍
  pdfLinks(pdf) {
    if (!this._pdfLinksCache) this._pdfLinksCache = new Map();
    let v = this._pdfLinksCache.get(pdf.path);
    if (!v) { v = this.computePdfLinks(pdf); this._pdfLinksCache.set(pdf.path, v); }
    return v;
  },

  computePdfLinks(pdf) {
    const out = [];
    const mc = this.app.metadataCache;
    for (const [sourcePath, targets] of Object.entries(mc.resolvedLinks)) {
      if (!targets[pdf.path]) continue;
      const source = this.app.vault.getAbstractFileByPath(sourcePath);
      const cache = source && mc.getFileCache(source);
      if (!cache) continue;
      for (const l of (cache.links || []).concat(cache.embeds || [])) {
        const hash = l.link.indexOf('#');
        if (hash < 0) continue;
        if (mc.getFirstLinkpathDest(l.link.slice(0, hash), sourcePath) !== pdf) continue;
        const params = new URLSearchParams(l.link.slice(hash + 1));
        const sel = (params.get('selection') || '').split(',').map(Number);
        const page = Number(params.get('page'));
        if (!page || sel.length !== 4 || sel.some((n) => Number.isNaN(n))) continue;
        out.push({ page, sel, source, line: l.position.start.line, color: params.get('color') || 'yellow' });
      }
    }
    return out;
  },

  // 给每个打开着的 PDF 窗口挂上"某一页的文字画好了就画高亮"；已经画好的页马上画一遍
  hookPdfViews() {
    for (const leaf of this.pdfLeaves()) {
      const view = leaf.view;
      const child = view && view.viewer && view.viewer.child;
      const bus = child && child.pdfViewer && child.pdfViewer.eventBus;
      if (!bus) continue;
      if (!bus.__onlHl) {
        bus.__onlHl = true;
        bus.on('textlayerrendered', (e) => this.drawPageHighlights(view, e.pageNumber));
      }
      this.drawAllHighlights(view);
    }
  },

  drawAllHighlights(view) {
    if (!view || !view.file || !view.containerEl) return;
    view.containerEl.querySelectorAll('.page[data-page-number]').forEach((pg) => {
      if (pg.querySelector('.textLayer .textLayerNode')) this.drawPageHighlights(view, Number(pg.dataset.pageNumber));
    });
  },

  redrawHighlightsSoon() {
    clearTimeout(this._hlTimer);
    this._hlTimer = setTimeout(() => this.hookPdfViews(), 150);
  },

  // 在 view 这个 PDF 窗口的第 pageNumber 页上画高亮
  // 一条链接选中的文字，每一行画一个色块（行怎么分见 highlightLines）
  // 同一处文字被摘录了好几次（页、选区、颜色都一样）→ 只画第一次的，不然几层半透明叠在一起颜色越来越深
  //   这一页要画的高亮和上次画的一样（同样的选区、颜色、来源，文字层也是同一个）→ 不重画
  //     例：在右边笔记里打字 → Obsidian 说"笔记变了" → 以前每一页的高亮都重量重画，现在只有高亮变了的那一页重画
  //   位置按页面的百分比画（left、top、宽、高都是 %）：新阅读器缩放时页面变大变小，高亮跟着一起变，不用重画
  drawPageHighlights(view, pageNumber) {
    const pageEl = view.containerEl.querySelector(`.page[data-page-number="${pageNumber}"]`);
    if (!pageEl || !view.file) return;
    const tl = pageEl.querySelector('.textLayer');
    const links = [...this.pdfLinks(view.file), ...this.pdfMarks(view.file)].filter((l) => l.page === pageNumber);
    const sig = links.map((l) => `${l.sel.join(',')}|${l.color}|${l.source ? l.source.path + ':' + l.line : 'm' + l.mark}`).join(';');
    if (pageEl.__onlHlSig === sig && pageEl.__onlHlLayer === tl) return;
    pageEl.__onlHlSig = sig;
    pageEl.__onlHlLayer = tl;
    let layer = pageEl.querySelector(':scope > .onl-hl-layer');
    if (!links.length) { if (layer) layer.remove(); pageEl.__onlHits = []; return; }
    if (!layer) layer = pageEl.createDiv('onl-hl-layer');
    layer.empty();
    pageEl.__onlHits = [];
    const nodes = new Map();
    pageEl.querySelectorAll('.textLayer .textLayerNode').forEach((n) => nodes.set(Number(n.dataset.idx), n));
    const box = pageEl.getBoundingClientRect();
    if (!box.width || !box.height) { pageEl.__onlHlSig = null; return; }
    const drawn = new Set(); // 已经画过的"选区 + 颜色"
    for (const link of links) {
      const key = link.sel.join(',') + '|' + link.color;
      if (drawn.has(key)) continue;
      drawn.add(key);
      const [a, ao, b, bo] = link.sel;
      const sa = nodes.get(a), sb = nodes.get(b);
      if (!sa || !sb) continue;
      const range = document.createRange();
      const p1 = textPoint(sa, ao), p2 = textPoint(sb, bo);
      if (!p1 || !p2) continue;
      range.setStart(p1.node, p1.offset);
      range.setEnd(p2.node, p2.offset);
      const rects = [...range.getClientRects()]
        .filter((r) => r.width >= 1 && r.height >= 1)
        .map((r) => ({ l: r.left - box.left, t: r.top - box.top, r: r.right - box.left, b: r.bottom - box.top }));
      for (const ln of highlightLines(rects)) {
        const d = layer.createDiv('onl-hl');
        const W = box.width, H = box.height;
        Object.assign(d.style, { left: `${ln.l / W * 100}%`, top: `${ln.t / H * 100}%`, width: `${(ln.r - ln.l) / W * 100}%`, height: `${(ln.b - ln.t) / H * 100}%`, background: HL_COLORS[link.color] || link.color });
        d.setAttr('title', link.source ? `${link.source.basename}（双击打开，右键更多）` : '高亮（右键改颜色、删除）');
        // 点在哪一块上：也按页面的比例记（0 到 1），点的时候按页面当时的大小换算
        pageEl.__onlHits.push({ x: ln.l / W, y: ln.t / H, w: (ln.r - ln.l) / W, h: (ln.b - ln.t) / H, link });
      }
    }
  },

  // 笔记里点了指向 PDF 的链接 linktext（写这个链接的笔记是 sourcePath）：在笔记旁边的 PDF 窗口里打开，笔记留在原来的窗口
  // 返回 true 表示插件处理了；返回 false 表示不归插件管，照常交给 Obsidian
  // 归不归插件管？
  //   链接指向的不是 PDF → 不管
  //   当前窗口不是 sourcePath 这篇笔记（比如是在悬停预览的小窗里点的）→ 不管
  //   别的情况 → 管
  // 在哪个窗口里打开 PDF？按顺序找：
  //   1. 正在读书、当前窗口就是右边的笔记窗口 → 左边的 PDF 窗口
  //   2. 笔记窗口左边紧挨着有一个 PDF 窗口（pdfLeafBeside）→ 那个窗口，并把这两个窗口记成读书的一对（this.pair）
  //   3. 已经有窗口开着这本 PDF → 那个窗口
  //   4. 都没有 → 在笔记窗口左边分出一个新窗口，并把这两个窗口记成读书的一对，之后点链接都在这个新窗口里翻
  // PDF 已经在那个窗口里开着 → 只翻到链接的位置；没开着 → 打开它，再翻到链接的位置
  // 例：没在读书，在一篇普通笔记里点 [[书.pdf#page=12&selection=3,0,5,8]] → 笔记左边分出一个窗口打开书.pdf，翻到第 12 页并选中那段字
  async openPdfLinkBeside(linktext, sourcePath) {
    const hash = linktext.indexOf('#');
    const subpath = hash < 0 ? '' : linktext.slice(hash);
    let pdf = this.app.metadataCache.getFirstLinkpathDest(hash < 0 ? linktext : linktext.slice(0, hash), sourcePath);
    if (!(pdf instanceof TFile) || pdf.extension !== 'pdf') return false;
    if (this.settings.pdfLang !== 'dual') { const zh = this.zhSiblingOf(pdf); if (zh) pdf = zh; }
    const ws = this.app.workspace;
    const noteLeaf = ws.getMostRecentLeaf();
    if (!noteLeaf || !(noteLeaf.view instanceof MarkdownView) || !noteLeaf.view.file || noteLeaf.view.file.path !== sourcePath) return false;
    // 笔记在便笺、桌面小窗口里 → PDF 不在小窗口里分屏：开到主窗口（已经开着这本 PDF 的窗口，没有就主窗口里最近用的窗口），便笺不动
    if (noteLeaf.getRoot() !== ws.rootSplit) {
      const target = this.pdfLeaves().find((l) => l.getRoot() === ws.rootSplit && l.view && l.view.file === pdf) || this.mainLeaf();
      if (!(target.view && target.view.file === pdf)) await target.openFile(pdf, { eState: { subpath } });
      else if (subpath && target.view.setEphemeralState) target.view.setEphemeralState({ subpath });
      ws.revealLeaf(target);
      return true;
    }
    let pdfLeaf;
    if (this.pairValid() && this.pair.noteLeaf === noteLeaf) pdfLeaf = this.pair.pdfLeaf;
    else if ((pdfLeaf = this.pdfLeafBeside(noteLeaf))) this.pair = { pdfLeaf, noteLeaf };
    else {
      // 同一本笔记本已经有一个 PDF 窗口（比如正开着中英对照，点了笔记里的（译文）链接）→ 就在那个窗口里换，别再开一个
      const pdfNb = this.notebookOf(pdf.parent);
      pdfLeaf = this.pdfLeaves().find((l) => l.view && l.view.file && (l.view.file === pdf || this.notebookOf(l.view.file.parent) === pdfNb));
    }
    if (!pdfLeaf) {
      if (this.pairValid()) this.pair.pdfLeaf.detach();
      pdfLeaf = ws.createLeafBySplit(noteLeaf, 'vertical', true);
      this.pair = { pdfLeaf, noteLeaf };
    }
    this.followLockUntil = Date.now() + 1500; // 下面是插件自己翻页，不要触发"右边笔记跟着换"
    this.syncing = true;
    try {
      if (pdfLeaf.view && pdfLeaf.view.file === pdf) {
        this.pdfGoto(pdfLeaf, subpath);
        if (!subpath) this.restorePdfPlace(pdfLeaf, 300);
      }
      else {
        await pdfLeaf.openFile(pdf, { active: false, eState: { subpath } });
        if (!subpath) this.restorePdfPlace(pdfLeaf, 500);
      }
    } finally { this.syncing = false; }
    if (this.pairValid() && this.pair.noteLeaf === noteLeaf) this.pair.notePath = noteLeaf.view.file ? noteLeaf.view.file.path : '';
    ws.setActiveLeaf(noteLeaf, { focus: false });
    this.watchPdfPages(pdfLeaf);
    this.hookPdfViews();
    this.refresh();
    return true;
  },

  // 双击 PDF 上的高亮：打开写这条链接的笔记，光标放到那一行
  async onPdfDblClick(e) {
    const pageEl = e.target instanceof Element && e.target.closest('.page[data-page-number]');
    if (!pageEl || !pageEl.__onlHits || !pageEl.__onlHits.length) return;
    const box = pageEl.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width, y = (e.clientY - box.top) / box.height; // 和 __onlHits 一样按页面比例（0 到 1）
    const hit = pageEl.__onlHits.find((h) => x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h);
    if (!hit || !hit.link.source) return; // 单独的高亮没有笔记可以打开
    e.preventDefault();
    window.getSelection().removeAllRanges();
    await this.openSourceAt(hit.link.source, hit.link.line);
  },

  // 打开 file 并把光标放到第 line 行、这一行滚到中间
  // 在哪个窗口里打开？
  //   正在读书 → 右边的笔记窗口，左边的 PDF 不动
  //   没在读书，主区域里有一个看得见的笔记窗口（最近用过的那个）→ 在它里面打开
  //   都没有（主区域里只有 PDF）→ 在右边新分出一个窗口打开
  // 例：没在读书，主区域是"PDF、笔记"两个窗口 → 双击 PDF 上的高亮 → 在右边那个笔记窗口里打开，不再多分一个窗口
  async openSourceAt(file, line) {
    const ws = this.app.workspace;
    const md = this.lastMdLeaf;
    const mdUsable = md && md.view instanceof MarkdownView && md.getRoot() === ws.rootSplit && md.containerEl.getBoundingClientRect().width > 0;
    const leaf = this.pairValid() ? this.pair.noteLeaf : mdUsable ? md : ws.getLeaf('split', 'vertical');
    this.syncing = true;
    try { await leaf.openFile(file, { active: true }); } finally { this.syncing = false; }
    const view = leaf.view;
    if (view instanceof MarkdownView && view.getMode() === 'source') {
      view.editor.setCursor({ line, ch: 0 });
      view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
      view.editor.focus();
    } else if (view && view.setEphemeralState) view.setEphemeralState({ line });
    this.refresh();
  },

  // 现在 PDF 里选中的文字：返回 { view, page, text, link }；没选中、或者选的不是 PDF 里的字 → null
  pdfSelection() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    const node = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
    const pageEl = node && node.closest('.page[data-page-number]');
    if (!pageEl) return null;
    const leaf = this.pdfLeaves().find((l) => l.view.containerEl.contains(pageEl));
    const child = leaf && leaf.view.viewer && leaf.view.viewer.child;
    if (!child || typeof child.getTextSelectionRangeStr !== 'function') return null;
    const range = child.getTextSelectionRangeStr(pageEl);
    if (!range) return null;
    const page = Number(pageEl.dataset.pageNumber);
    // 新阅读器：按字在页面上的位置拼（中文之间不加空格，折行的一句话接回去）；原来的阅读器：换行都换成空格
    const doc = pageEl.closest('.onl-pv-doc');
    const text = doc ? pvSelectedText(sel.getRangeAt(0), doc).replace(/\s*\n+\s*/g, ' ').trim() : sel.toString().replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    const link = child.getMarkdownLink(`#page=${page}&selection=${range}`, child.getPageLinkAlias(page));
    return { view: leaf.view, page, text, link, range };
  },

  // 摘录：把选中的原文和它的选区链接插进一篇笔记
  //   插到哪篇笔记，按顺序找：
  //     1. 正在读书 → 右边那篇笔记
  //     2. 这份 PDF 所在笔记本的书页（PDF 工作台导入的书）
  //     3. 最近用过、还开在主窗口里的笔记
  //     4. 上次摘录进去的那篇笔记（settings.lastExcerptPath）
  //     都没有 → 提示先打开一篇笔记
  //   那篇笔记开着 → 插在光标所在的那一行（那一行有字 → 插在它下面，中间空一行）
  //   没开着 → 不打开它，直接写在文件最后（中间空一行）
  // 例：只开着 DeepSeek-Coder 的 PDF、右边没开书页 → 选字点"链接到笔记" → 写进书页 DeepSeek-Coder.md 的最后
  async excerpt(info) {
    info = info || this.pdfSelection();
    if (!info) { new Notice('先在 PDF 里选中一段文字'); return; }
    const ws = this.app.workspace;
    const openLeafOf = (file) => { let r = null; ws.iterateRootLeaves((l) => { if (!r && l.view instanceof MarkdownView && l.view.file === file) r = l; }); return r; };
    const pdfFile = info.view && info.view.file;
    const nb = pdfFile ? this.notebookOf(pdfFile.parent) : null;
    const bookPage = nb && this.outlineOf(nb) ? this.bookPageOf(nb) : null;
    const lastAlive = this.lastMdLeaf && this.lastMdLeaf.view instanceof MarkdownView && this.lastMdLeaf.view.file && this.lastMdLeaf.getRoot() === ws.rootSplit && ws.getLeafById(this.lastMdLeaf.id) === this.lastMdLeaf ? this.lastMdLeaf : null;
    const lastFile = this.app.vault.getAbstractFileByPath(this.settings.lastExcerptPath || '');
    let leaf = null, file = null;
    if (this.pairValid()) leaf = this.pair.noteLeaf;
    else if (bookPage) { file = bookPage; leaf = openLeafOf(bookPage); }
    else if (lastAlive) leaf = lastAlive;
    else if (lastFile instanceof TFile && lastFile.extension === 'md') { file = lastFile; leaf = openLeafOf(lastFile); }
    const block = `> ${info.text}\n> ${info.link}\n`;
    if (!leaf && file) {
      await this.app.vault.process(file, (data) => `${data.replace(/\s*$/, '')}\n\n${block}`);
      this.settings.lastExcerptPath = file.path;
      this.saveSoon();
      window.getSelection().removeAllRanges();
      this.hideExcerptButton();
      new Notice(`已摘录到"${file.basename}"（写在最后）`);
      return;
    }
    const view = leaf && leaf.view;
    if (!(view instanceof MarkdownView)) { new Notice('先打开一篇笔记，摘录会写进去'); return; }
    this.settings.lastExcerptPath = view.file.path;
    this.saveSoon();
    if (view.getMode() !== 'source') await view.setState(Object.assign(view.getState(), { mode: 'source' }), {});
    const editor = view.editor;
    const cur = editor.getCursor();
    const lineText = editor.getLine(cur.line);
    let at, insert;
    if (lineText.trim()) { at = { line: cur.line, ch: lineText.length }; insert = `\n\n${block}`; }
    else { at = { line: cur.line, ch: 0 }; insert = block; }
    editor.replaceRange(insert, at);
    const endLine = at.line + insert.split('\n').length - 1;
    editor.setCursor({ line: endLine, ch: 0 });
    if (typeof view.save === 'function') await view.save();
    window.getSelection().removeAllRanges();
    this.hideExcerptButton();
    new Notice(`已摘录到"${view.file.basename}"`);
  },

  // PDF 里右键（两种阅读器都是）：按点在哪里分三种菜单；都不是 → 照常显示 Obsidian 原来的菜单
  //   选中了文字 → 高亮（用上次的颜色）、高亮颜色 ›、链接到笔记（摘进右边的笔记）、复制、复制为引用、复制选区链接
  //   点在单独的高亮上 → 改颜色 ›、链接到笔记（摘进笔记，这个单独高亮去掉）、复制这段文字、删除高亮
  //   点在笔记里摘录链接的高亮上 → 在笔记中打开、改颜色 ›（改笔记里链接的 color=）、复制这段文字、复制选区链接、删除链接到笔记（从笔记里删掉那两行引用）
  // 例：只想标一下重点 → 选字、右键"高亮"；以后想记进笔记 → 右键那块高亮"链接到笔记"
  onPdfContextMenu(e) {
    if (!(e.target instanceof Element) || !e.target.closest('.workspace-leaf-content[data-type="pdf"], .workspace-leaf-content[data-type="onenote-pdfium"]')) return;
    if (e.target.closest('.onl-pv-note')) return; // 在便笺上右键、选字：便笺自己管（见 PdfiumView.noteEl），不出高亮、摘录
    const info = this.pdfSelection();
    const hit = info ? null : this.hlHitAt(e);
    if (!info && !hit) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const m = new Menu();
    const colorMenu = (title, cur, pick) => this.addSubmenu(m, title, 'palette', e, (sub) => {
      for (const [c, name] of Object.entries(HL_COLOR_NAMES)) sub.addItem((i) => {
        i.setTitle(name).setChecked(c === cur).onClick(() => pick(c));
        const dot = i.dom.querySelector('.menu-item-icon');
        if (dot) dot.innerHTML = `<span class="onl-menu-dot" style="background:${HL_COLORS[c]}"></span>`;
      });
    });
    if (info) {
      m.addItem((i) => i.setTitle('高亮').setIcon('highlighter').onClick(() => this.addHighlight(info, this.settings.hlColor)));
      colorMenu('高亮颜色', this.settings.hlColor, (c) => { this.settings.hlColor = c; this.addHighlight(info, c); });
      m.addItem((i) => i.setTitle('链接到笔记').setIcon('quote').onClick(() => this.excerpt(info)));
      m.addSeparator();
      m.addItem((i) => i.setTitle('复制').setIcon('copy').onClick(() => navigator.clipboard.writeText(info.text)));
      m.addItem((i) => i.setTitle('复制为引用').setIcon('copy').onClick(() => navigator.clipboard.writeText(`> ${info.text}\n> ${info.link}`)));
      m.addItem((i) => i.setTitle('复制选区链接').setIcon('link').onClick(() => navigator.clipboard.writeText(info.link)));
    } else if (hit.link.mark) {
      const { view, link } = hit;
      colorMenu('改颜色', link.color, (c) => this.setHighlightColor(view.file, link.mark, c));
      m.addItem((i) => i.setTitle('链接到笔记').setIcon('quote').onClick(() => this.linkHighlightToNote(view, link)));
      m.addSeparator();
      m.addItem((i) => i.setTitle('复制这段文字').setIcon('copy').onClick(() => navigator.clipboard.writeText(link.text || '')));
      m.addSeparator();
      m.addItem((i) => { i.setTitle('删除高亮').setIcon('trash').onClick(() => this.removeHighlight(view.file, link.mark)); if (i.setWarning) i.setWarning(true); });
    } else {
      const { view, link } = hit;
      m.addItem((i) => i.setTitle(`在笔记中打开（${link.source.basename}）`).setIcon('file-text').onClick(() => this.openSourceAt(link.source, link.line)));
      colorMenu('改颜色', link.color, (c) => this.setNoteLinkColor(link, c));
      m.addSeparator();
      m.addItem((i) => i.setTitle('复制这段文字').setIcon('copy').onClick(() => navigator.clipboard.writeText(this.hlText(view, link))));
      m.addItem((i) => i.setTitle('复制选区链接').setIcon('link').onClick(() => navigator.clipboard.writeText(this.hlLink(view, link.page, link.sel, link.color))));
      m.addSeparator();
      m.addItem((i) => { i.setTitle('删除链接到笔记').setIcon('trash').onClick(() => this.removeNoteLink(link)); if (i.setWarning) i.setWarning(true); });
    }
    m.showAtMouseEvent(e);
  },

  // 右键点的地方落在哪一块高亮上：返回 { view: PDF 窗口, link: 那条高亮（见 drawPageHighlights 的 __onlHits）}；没落在高亮上 → null
  hlHitAt(e) {
    const pageEl = e.target.closest('.page[data-page-number]');
    if (!pageEl || !pageEl.__onlHits) return null;
    const box = pageEl.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width, y = (e.clientY - box.top) / box.height; // 和 __onlHits 一样按页面比例（0 到 1）
    const h = pageEl.__onlHits.find((t) => x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h);
    const leaf = h && this.pdfLeaves().find((l) => l.view.containerEl.contains(pageEl));
    return h && leaf ? { view: leaf.view, link: h.link } : null;
  },

  // pdf 这个文件上单独的高亮，排成和 pdfLinks 一样的样子（source 是 null，mark 是这条高亮的 id），drawPageHighlights 一起画
  pdfMarks(pdf) {
    return ((this.settings.pdfHighlights || {})[pdf.path] || []).map((h) => ({ page: h.page, sel: h.sel, color: h.color, text: h.text, mark: h.id, source: null }));
  },

  // PDF 上单独的高亮：加、删、改颜色以前先调用 keepHighlights(路径) 记下原来的样子，按 ⌘Z 时放回去
  //   只记这次打开 Obsidian 以后的；最多 50 步
  keepHighlights(path) {
    const log = this.hlLog || (this.hlLog = []);
    log.push({ path, was: JSON.stringify((this.settings.pdfHighlights || {})[path] || []) });
    if (log.length > 50) log.shift();
    this.hlRedo = [];
    this.hlFresh = true; // 最近一次是在 PDF 上标的，不是在目录上 → ⌘Z 先问这里
  },
  // ⌘Z（redo 为 true：⌘⇧Z）：把最近改过高亮的那个 PDF 放回改之前的样子。返回 true：处理了；false：不归这里管
  //   那个 PDF 现在没显示着、光标在能打字的地方、开着菜单或弹窗 → 不管
  // 例：选中一句话点高亮，标错了 → ⌘Z → 高亮没了；误删一条 → ⌘Z → 回来
  undoHighlight(redo) {
    const from = (redo ? this.hlRedo : this.hlLog) || [], step = from[from.length - 1], a = document.activeElement;
    if (!step || document.querySelector('.modal-container, .menu')) return false;
    if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return false;
    if (!this.pdfLeaves().some((l) => l.view.file && l.view.file.path === step.path && l.view.containerEl.isShown())) return false;
    from.pop();
    const all = this.settings.pdfHighlights || (this.settings.pdfHighlights = {});
    (redo ? this.hlLog : this.hlRedo).push({ path: step.path, was: JSON.stringify(all[step.path] || []) });
    const back = JSON.parse(step.was);
    if (back.length) all[step.path] = back; else delete all[step.path];
    this.save();
    this.hookPdfViews();
    return true;
  },

  // 把现在选中的字（info，见 pdfSelection）加成单独的高亮，颜色 color；存进设置，马上画出来，取消选中
  addHighlight(info, color) {
    const file = info.view.file;
    const sel = String(info.range).split(',').map(Number);
    if (!file || sel.length !== 4) return;
    this.keepHighlights(file.path);
    const all = this.settings.pdfHighlights || (this.settings.pdfHighlights = {});
    (all[file.path] || (all[file.path] = [])).push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), page: info.page, sel, color, text: info.text });
    this.save();
    window.getSelection().removeAllRanges();
    this.hideExcerptButton();
    this.hookPdfViews();
  },

  // keep 为 false（高亮变成笔记里的链接时）→ 不记进 ⌘Z：放回来的话同一段字会有两块高亮
  removeHighlight(file, id, keep = true) {
    const list = (this.settings.pdfHighlights || {})[file.path];
    if (!list) return;
    if (keep) this.keepHighlights(file.path); else { this.hlLog = []; this.hlRedo = []; }
    this.settings.pdfHighlights[file.path] = list.filter((h) => h.id !== id);
    if (!this.settings.pdfHighlights[file.path].length) delete this.settings.pdfHighlights[file.path];
    this.save();
    this.hookPdfViews();
  },

  setHighlightColor(file, id, color) {
    const h = ((this.settings.pdfHighlights || {})[file.path] || []).find((x) => x.id === id);
    if (!h || h.color === color) return;
    this.keepHighlights(file.path);
    h.color = color;
    this.save();
    this.hookPdfViews();
  },

  // 一条高亮的选区链接，例："[[书.pdf#page=3&selection=2,0,4,5&color=green|书, page 3]]"（黄色不写 color）
  hlLink(view, page, sel, color) {
    const child = view.viewer && view.viewer.child;
    const sub = `#page=${page}&selection=${sel.join(',')}${color && color !== 'yellow' ? `&color=${color}` : ''}`;
    return child && child.getMarkdownLink ? child.getMarkdownLink(sub, child.getPageLinkAlias(page)) : this.app.fileManager.generateMarkdownLink(view.file, '', sub, this.pdfPageAlias(view.file, page));
  },

  // 一条高亮盖住的那段字：从这一页的文字层里取；这一页的文字层还没铺好 → 空字符串
  hlText(view, link) {
    const pageEl = view.containerEl.querySelector(`.page[data-page-number="${link.page}"]`);
    const nodes = new Map();
    if (pageEl) pageEl.querySelectorAll('.textLayer .textLayerNode').forEach((n) => nodes.set(Number(n.dataset.idx), n));
    const [a, ao, b, bo] = link.sel;
    const sa = nodes.get(a), sb = nodes.get(b);
    if (!sa || !sb) return link.text || '';
    const p1 = textPoint(sa, ao), p2 = textPoint(sb, bo);
    if (!p1 || !p2) return link.text || '';
    const r = document.createRange();
    r.setStart(p1.node, p1.offset);
    r.setEnd(p2.node, p2.offset);
    return r.toString().replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  },

  // 单独的高亮 → 链接到笔记：和摘录一样插进右边的笔记（引用 + 带颜色的选区链接），然后去掉这个单独高亮（笔记里的链接会画同一块高亮）
  async linkHighlightToNote(view, link) {
    const text = this.hlText(view, link) || link.text || '';
    await this.excerpt({ view, page: link.page, text, link: this.hlLink(view, link.page, link.sel, link.color), range: link.sel.join(',') });
    this.removeHighlight(view.file, link.mark, false);
  },

  // 笔记 link.source 里第 link.line 行那条摘录链接在哪一行：先看 link.line 那一行，不是就在整篇里找同一个"page=…&selection=…"
  noteLinkLine(lines, link) {
    const key = `page=${link.page}&selection=${link.sel.join(',')}`;
    if (lines[link.line] && lines[link.line].includes(key)) return link.line;
    return lines.findIndex((ln) => ln.includes(key));
  },

  // 改笔记里摘录链接的颜色：那一行链接里的 "&color=…" 换成新的（黄色就去掉）；PDF 上的高亮跟着笔记的变化重画
  async setNoteLinkColor(link, color) {
    await this.app.vault.process(link.source, (data) => {
      const lines = data.split('\n');
      const i = this.noteLinkLine(lines, link);
      if (i < 0) return data;
      const key = `page=${link.page}&selection=${link.sel.join(',')}`;
      lines[i] = lines[i].replace(new RegExp(key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(&color=[a-z]+)?'), key + (color !== 'yellow' ? `&color=${color}` : ''));
      return lines.join('\n');
    });
  },

  // 删除链接到笔记：从笔记里删掉这条摘录（链接那一行；上一行是同一段引用的原文 "> …" → 也删；删完多出来的连续空行并成一行）
  // 例：笔记里是 "正文 / 空行 / > 原文 / > [[书.pdf#page=3&selection=…]] / 空行 / 下一段" → 删完是 "正文 / 空行 / 下一段"
  async removeNoteLink(link) {
    await this.app.vault.process(link.source, (data) => {
      const lines = data.split('\n');
      const i = this.noteLinkLine(lines, link);
      if (i < 0) return data;
      let from = i;
      if (lines[i].trimStart().startsWith('>') && i > 0 && lines[i - 1].trimStart().startsWith('>') && !lines[i - 1].includes('selection=')) from = i - 1;
      lines.splice(from, i - from + 1);
      if (from > 0 && from < lines.length && !lines[from - 1].trim() && !lines[from].trim()) lines.splice(from, 1);
      return lines.join('\n');
    });
    new Notice(`已从"${link.source.basename}"里删掉这条摘录`);
  },

  // 在 PDF 里松开鼠标、选中了文字 → 在选区上方出现一个小小的"摘录"按钮
  onPdfMouseUp(e) {
    if (!(e.target instanceof Element) || !e.target.closest('.workspace-leaf-content[data-type="pdf"], .workspace-leaf-content[data-type="onenote-pdfium"]')) return;
    if (e.target.closest('.onl-pv-note')) return; // 在便笺上右键、选字：便笺自己管（见 PdfiumView.noteEl），不出高亮、摘录
    if (e.target.closest('.onl-pv-scroll.is-marker')) { this.hideExcerptButton(); return; } // 新阅读器的荧光笔模式：松开就高亮了，不出"摘录"按钮
    setTimeout(() => {
      const info = this.pdfSelection();
      if (!info) { this.hideExcerptButton(); return; }
      const rects = window.getSelection().getRangeAt(0).getClientRects();
      const last = rects[rects.length - 1] || window.getSelection().getRangeAt(0).getBoundingClientRect();
      const first = rects[0] || last;
      if (!this.excerptBtn) {
        this.excerptBtn = document.body.createDiv({ cls: 'onl-excerpt-btn', attr: { 'aria-label': '摘录到右栏' } });
        setIcon(this.excerptBtn, 'quote');
        this.excerptBtn.onmousedown = (ev) => ev.preventDefault();
        this.excerptBtn.onclick = () => this.excerpt();
      }
      Object.assign(this.excerptBtn.style, { left: `${Math.min(last.right, window.innerWidth - 40)}px`, top: `${Math.max(4, first.top - 36)}px` });
      this.excerptBtn.addClass('is-shown');
    }, 0);
  },

  hideExcerptButton() { if (this.excerptBtn) this.excerptBtn.removeClass('is-shown'); },
});

// 选中的文字占的一堆小矩形 rects（[{ l, t, r, b }]，相对于这一页的左上角）→ 每行一个色块
// PDF 的文字层里，一行字被拆成好几个高矮不一的小段，每段一个矩形；直接一个矩形画一块的话，同一行好几块叠在一起，上下行也互相盖住
// 按这个顺序处理：
//   1. 分行：一个矩形和某一行在竖直方向上重叠的部分，超过两者里矮的那个一半高 → 算这一行的；都不够 → 自己新开一行
//   2. 每行的左右：这一行所有矩形最左到最右；上下：这一行所有矩形上边的中位数到下边的中位数（个别特别高的小段不会把整行撑高）
//   3. 有两行以上时，算行距（相邻两行中线的距离，取中位数）；每行的高度最多是行距的 80%，以这一行的中线为中心
//      例：行距 30 像素，某一行算出来 34 像素高 → 改成 24 像素高，上下各留 3 像素空隙，和上下行不再重叠
function highlightLines(rects) {
  const median = (arr) => { const a = arr.slice().sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
  const lines = [];
  for (const r of rects.slice().sort((a, b) => (a.t + a.b) - (b.t + b.b))) {
    const ln = lines.find((g) => Math.min(g.b, r.b) - Math.max(g.t, r.t) > Math.min(g.b - g.t, r.b - r.t) / 2);
    if (ln) { ln.items.push(r); ln.t = median(ln.items.map((x) => x.t)); ln.b = median(ln.items.map((x) => x.b)); }
    else lines.push({ items: [r], t: r.t, b: r.b });
  }
  const out = lines.map((g) => ({ l: Math.min(...g.items.map((x) => x.l)), r: Math.max(...g.items.map((x) => x.r)), t: g.t, b: g.b }))
    .sort((a, b) => a.t - b.t);
  if (out.length > 1) {
    const pitch = median(out.slice(1).map((ln, i) => (ln.t + ln.b) / 2 - (out[i].t + out[i].b) / 2));
    for (const ln of out) {
      const mid = (ln.t + ln.b) / 2, h = Math.min(ln.b - ln.t, pitch * 0.8);
      ln.t = mid - h / 2;
      ln.b = mid + h / 2;
    }
  }
  return out;
}

// 在 span 这一小段字里找"第 offset 个字"所在的文字节点和位置（span 里面可能被拆成好几个文字节点）
function textPoint(span, offset) {
  const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
  let n, left = offset, last = null;
  while ((n = walker.nextNode())) {
    last = n;
    if (left <= n.length) return { node: n, offset: left };
    left -= n.length;
  }
  return last ? { node: last, offset: last.length } : null;
}

// ---------- 导出 ----------
Object.assign(module.exports.prototype, {
  // 弹出系统的"选择文件夹"窗口，返回选中的文件夹的完整路径；取消了返回 null
  pickFolder(title) {
    let remote = null;
    try { remote = require('electron').remote; } catch (e) { /* 换下面的 */ }
    if (!remote) { try { remote = require('@electron/remote'); } catch (e) { /* 拿不到 */ } }
    if (!remote) { new Notice('这个版本的 Obsidian 不能弹出选择文件夹的窗口'); return null; }
    const res = remote.dialog.showOpenDialogSync({ title, properties: ['openDirectory', 'createDirectory'] });
    return res && res[0] ? res[0] : null;
  },

  // 让你选一个文件夹，再把 files 都导出进去
  async exportMarkdownTo(files) {
    if (!Platform.isDesktopApp) { new Notice('导出只能在电脑上用'); return; }
    const dir = this.pickFolder(files.length > 1 ? `把 ${files.length} 页导出到哪个文件夹？` : `把"${files[0].basename}"导出到哪个文件夹？`);
    if (!dir) return;
    const n = await this.exportMarkdown(files, dir);
    new Notice(`已导出 ${n} 页到 ${dir}`);
  },

  // 把 files 导出到电脑上的 destDir 文件夹（完整路径），返回导出了几个文件
  //   笔记（.md）：文字里用到的图片、PDF 等文件复制到 destDir/附件/，链接改成标准 markdown 写法 ![](<附件/图.png>)，Typora、GitHub 都认
  //     指向别的笔记的链接（[[笔记]]）在 Typora、GitHub 里点不了，换成它显示的文字
  //   PDF：原样复制过去
  // 例：笔记里写着 ![[红色方块.png]] → 导出后变成 ![](<附件/红色方块.png>)，红色方块.png 复制到 destDir/附件/ 里
  async exportMarkdown(files, destDir) {
    const fs = require('fs');
    const path = require('path');
    const adapter = this.app.vault.adapter;
    const attDir = path.join(destDir, '附件');
    const copied = new Map(); // 笔记库里的文件路径 → 它在附件文件夹里的名字（同一个文件只复制一次）
    const copyAsset = (f) => {
      if (copied.has(f.path)) return copied.get(f.path);
      fs.mkdirSync(attDir, { recursive: true });
      // 名字被这次导出的另一个文件占了 → 后面加 2、3……；附件文件夹里有上次导出留下的同名文件 → 直接盖掉
      const used = new Set(copied.values());
      let name = f.name, k = 2;
      while (used.has(name)) name = `${f.basename} ${k++}.${f.extension}`;
      fs.copyFileSync(adapter.getFullPath(f.path), path.join(attDir, name));
      copied.set(f.path, name);
      return name;
    };
    const mc = this.app.metadataCache;
    let n = 0;
    for (const file of files) {
      if (file.extension !== 'md') {
        fs.copyFileSync(adapter.getFullPath(file.path), path.join(destDir, file.name));
        n++;
        continue;
      }
      let text = cutFolds(await this.app.vault.read(file)); // 折叠的部分不导出
      // 改好的链接先换成占位符 \u0000编号\u0000，三种写法都处理完再填回去：免得改出来的 ![](<附件/a.png>) 被下一种写法再处理一遍
      const done = [];
      const keep = (s) => { done.push(s); return `\u0000${done.length - 1}\u0000`; };
      // 笔记里写的一个路径（可以带 %20 之类的编码、#后缀）→ 笔记库里的文件；先按 Obsidian 找链接的办法，再按相对这篇笔记的路径；找不到 → null
      const resolve = (raw) => {
        let t = raw;
        try { t = decodeURI(t); } catch (e) { /* 原样用 */ }
        const [p0] = t.split('#');
        let dest = mc.getFirstLinkpathDest(p0, file.path);
        if (!dest && file.parent) dest = this.app.vault.getAbstractFileByPath(normalizePath(joinRelative(file.parent.path, p0)));
        return dest instanceof TFile ? dest : null;
      };
      // 第一种链接：[[名字]]、[[名字|显示的字]]、![[图.png]]、![[图.png|300]]（宽 300）、[[书.pdf#page=3|第 3 页]]
      text = text.replace(/(!?)\[\[([^\]|#]+)(#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (all, bang, link, sub, alias) => {
        const dest = mc.getFirstLinkpathDest(link.trim(), file.path);
        const shown = alias || (sub ? `${link}${sub}` : link);
        if (!dest) return shown;
        if (dest.extension === 'md') return alias || dest.basename;
        const name = copyAsset(dest);
        if (bang && IMAGE_EXTS.includes(dest.extension.toLowerCase())) {
          // 带宽度（|300 或 |300x200）→ 写成 <img>，导出后图还是这么大
          const size = alias && /^(\d+)(?:x(\d+))?$/.exec(alias.trim());
          if (size) return keep(`<img src="附件/${encodeURI(name)}" width="${size[1]}"${size[2] ? ` height="${size[2]}"` : ''}>`);
          return keep(`![${alias || ''}](<附件/${name}>)`);
        }
        return keep(`[${alias || dest.basename}](<附件/${name}>)`);
      });
      // 第二种链接：![说明](路径)、[说明](路径)，路径可以带尖括号、%20；网址（http 开头）不动
      //   例：![](附件/c.png)（笔记库里的"附件"文件夹）→ c.png 拷进导出的 附件/ 里，链接写成 ![](<附件/c.png>)
      text = text.replace(/(!?)\[([^\]]*)\]\((<[^>]+>|[^)\s]+)(\s+"[^"]*")?\)/g, (all, bang, label, target, title) => {
        const t = target.startsWith('<') ? target.slice(1, -1) : target;
        if (/^[a-z]+:/i.test(t)) return all;
        const dest = resolve(t);
        if (!dest) return all;
        if (dest.extension === 'md') return label || dest.basename;
        return keep(`${bang}[${label}](<附件/${copyAsset(dest)}>${title || ''})`);
      });
      // 第三种：HTML 图片 <img src="路径" ...>：图拷出去，src 换成 附件/文件名，别的属性（宽、高）照旧；网址不动
      text = text.replace(/(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)\2/gi, (all, head, q, src) => {
        if (/^[a-z]+:/i.test(src)) return all;
        const dest = resolve(src);
        if (!dest) return all;
        return keep(`${head}${q}附件/${encodeURI(copyAsset(dest))}${q}`);
      });
      text = text.replace(/\u0000(\d+)\u0000/g, (all, k) => done[+k]);
      fs.writeFileSync(path.join(destDir, `${file.basename}.md`), text, 'utf8');
      n++;
    }
    return n;
  },

  // 导出为 PDF：打开这一页，用 Obsidian 自带的"导出为 PDF"（workspace:export-pdf）
  //   这个命令只导出"当前激活的笔记视图"那一页：当前激活的是页面列表（onenote-pages）时它什么都不做，
  //   所以先找到显示这一页的笔记视图（markdown），把它设成激活，再执行命令
  //   例：在页面列表里右键"测试页"→ 导出为 PDF… → 打开测试页 → 激活测试页的笔记视图 → 弹出 Obsidian 的导出设置窗口
  async exportPdf(file) {
    await this.openPage(file);
    const leaf = this.app.workspace.getLeavesOfType('markdown').find((l) => l.view.file?.path === file.path);
    if (leaf) this.app.workspace.setActiveLeaf(leaf, { focus: true });
    if (!this.app.commands.executeCommandById('workspace:export-pdf')) new Notice('没能导出为 PDF：没找到这一页的笔记视图');
  },
});

// 从 dir 这个文件夹出发，按相对路径 rel 走到的路径，比如 ("笔记本/a", "../../附件/x.png") → "附件/x.png"
function joinRelative(dir, rel) {
  const parts = dir && dir !== '/' ? dir.split('/') : [];
  for (const seg of rel.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

// ---------- Game Life 头图的设置 ----------
// Game Life 主页已经搬到独立程序 game-life/ 里；插件里头图主题（SkinTheme）、阅读样式（ReadStyle）还用它记着的头图设置 settings.game.banner
// 横幅图从哪里来 —— source：'unsplash' 每天从 Unsplash 取一张（要填 Access Key）、'folder' 每天从库里一个文件夹按顺序换一张、'image' 一直用同一张；
//   today：今天已经取好的那张（{ date, src, credit, link, page, query }），同一天不再重新取
const GAME_BANNER_DEFAULTS = {
  source: 'unsplash', key: '', query: 'landscape', folder: '', image: '', shift: 0,
  title: '在知识的宇宙里，没有一场偶遇是多余的', subtitle: 'Everything will eventually converge here.', today: null,
  showTitle: true, showSub: true, textPos: 'hero',
  greet: false,     // 标题按时间问候：true → 标题显示早上好 / 上午好 / 下午好 / 晚上好（标题框里另写的字接在后面）；false → 标题框里写什么显示什么
  tag: '',          // 横幅右上角一行字距很宽的小字（比如 STILLNESS · FOCUS · GROWTH）；空着就不显示
  // 摘句卡（白底，单独一块）：quotes 每条 { text 句子, from 出处, image 配图（库里路径或 https 链接，可以不填）}；qi 现在显示第几条；quoteLabel 卡片左上角的小字
  quotes: [], qi: 0, quoteLabel: '', showQuote: true,
  heroV: 1,         // 1 表示已经把以前的"标题放在图下面"换成了图上左边的大标题（只换一次，之后你改回来不会再换）
  saveFolder: '头图收藏',   // 右键横幅或笔记头图"另存这张图"存进这个文件夹（库里的路径，没有会新建）
};

// 单独存在 data.json.order 里的四块设置（最大的几块，只在变了时才写），见 save、loadSettingsSafe
const BIG_SETTING_KEYS = ['pageOrder', 'order', 'sectionSort', 'colors'];

const STICKY_LIST_VIEW = 'onenote-sticky-list'; // 便笺列表小窗口里的视图（StickyListView）
const OUTLINE_VIEW = 'onenote-outline'; // 把笔记的悬浮目录拖出应用窗口后，单独小窗口里放目录的那个视图（OutlineWindowView）

const OUTLINE_PDF_VIEW = 'onenote-outline-pdf'; // 把 PDF 的悬浮目录拖出应用窗口后，PDF 目录单独小窗口里的视图（和笔记的分开）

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

  // 雨雪落到的"信纸"：正在写的那篇笔记的编辑区；没有 → null（不留微光）
  paperRect() {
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

  // 导轨上九股细线，慢慢扭动（正在写的那篇笔记的导轨）
  drawWaves(time, reduced) {
    const v = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    const list = [];
    if (v && this.S.head) { const c = v.contentEl.querySelector('.onl-tyl-wave'); if (c) list.push(c); }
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
//   2. 左栏、右栏、顶部标签栏、正文都是毛玻璃：半透明，透出来的头图是模糊的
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
  ['overlayStrength', '背景遮罩强度', 'layers', 0.08, 0.72, 0.01, (v) => `${Math.round(v * 100)}%`],
  ['glassOpacity', '玻璃透明度', 'square-dashed', 0.30, 0.78, 0.01, (v) => `${Math.round(v * 100)}%`],
  ['glassBlur', '玻璃模糊', 'droplets', 0, 40, 1, (v) => `${Math.round(v)}px`],
  ['contrastBoost', '文字对比度', 'contrast', 0, 0.30, 0.01, (v) => `${Math.round(v * 100)}%`],
  ['accentStrength', '强调色强度', 'palette', 0.15, 1, 0.01, (v) => `${Math.round(v * 100)}%`],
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
    setIconRow(new Setting(box).setName('背景'), 'image')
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
    setIconRow(new Setting(box).setName('浅色 / 深色'), 'sun-moon')
      .addDropdown((d) => d.addOption('light', '浅色').addOption('dark', '深色').setValue(controls.mode || 'light')
        .onChange((v) => { k.previewControls({ mode: v }); this.draw(); }));
    SKIN_CONTROL_DEFS.forEach(([key, name, icon, min, max, step, fmt]) => {
      const st = setIconRow(new Setting(box).setName(name), icon);
      st.addSlider((sl) => {
        sl.setLimits(min, max, step).setValue(controls[key]).setDynamicTooltip();
        const val = st.controlEl.createSpan({ cls: 'onl-skin-value', text: fmt(controls[key]) });
        sl.onChange((v) => { k.previewControls({ [key]: v }); val.setText(fmt(v)); this.cancel.disabled = false; });
      });
    });
    setIconRow(new Setting(box).setName('锁定配色'), 'lock')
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

// ---------- 图片：拖右下角改大小、右键剪切和复制原图 ----------
// 拖右下角改大小（只在编辑模式，也就是实时预览里）：
//   鼠标移到正文里的一张图上 → 图的右下角出现一个小方块（onl-img-grip）
//   按住小方块往右下拖 → 图跟着变宽（高度按比例跟着变）；往左上拖 → 变窄，最窄 40 像素
//   松手 → 把宽度写进这张图的链接：![[图.png]] → ![[图.png|300]]；![说明](图.png) → ![说明|300](图.png)；原来写过宽度的换成新的
//   例：把 ![[Pasted image 20261207.png]] 拖到 320 像素宽 → 这一行变成 ![[Pasted image 20261207.png|320]]
// 右键复制原图（编辑模式、阅读模式、便笺、直接打开的图片都行）：
//   右键的是笔记库里的一张图 → 菜单：剪切（只在编辑模式）、复制原图、在访达中显示、用默认程序打开
//   剪切：把这张图的链接从笔记里拿走、放进剪贴板；点到新位置按 ⌘V，图就到了那里，宽度不变，不会多出一个图片文件（cutImage）
//   复制原图：把图片文件本身（原来的大小，不是笔记里缩小显示的样子）放进剪贴板，能贴进微信、Word、预览
//   右键的是网上的图（https 开头）→ 不管，照 Obsidian 原来的样子
class ImageTools {
  constructor(plugin) { this.plugin = plugin; this.app = plugin.app; this.docs = new WeakSet(); }

  // 主窗口和每个桌面小窗口（便笺）都要装一次：每个窗口是单独的 document
  enable() {
    if (!Platform.isDesktopApp) return;
    const p = this.plugin;
    this.attach(document);
    p.registerEvent(p.app.workspace.on('window-open', (_, win) => this.attach(win.document)));
    p.app.workspace.onLayoutReady(() => p.app.workspace.iterateAllLeaves((l) => {
      const c = l.getContainer && l.getContainer();
      if (c && c.doc) this.attach(c.doc);
    }));
  }

  attach(doc) {
    if (!doc || this.docs.has(doc)) return;
    this.docs.add(doc);
    const p = this.plugin;
    p.registerDomEvent(doc, 'contextmenu', (e) => this.onMenu(e), true);
    // 用 mousemove 不用 mouseover：滚动时小方块收起来，鼠标还停在图上时 mouseover 不会再来；一动鼠标就重新放好
    p.registerDomEvent(doc, 'mousemove', (e) => this.onHover(e, doc));
    p.registerDomEvent(doc, 'scroll', () => this.hideGrip(doc), true);
  }

  // 这张 img 在哪个笔记视图里（主窗口或便笺里的 MarkdownView）；不在笔记里 → null
  viewOf(img) {
    let found = null;
    this.app.workspace.iterateAllLeaves((l) => { if (!found && l.view instanceof MarkdownView && l.view.containerEl.contains(img)) found = l.view; });
    return found;
  }

  // img 显示的是笔记库里的哪个文件；网上的图、找不到 → null
  //   先看它外面的 .internal-embed 上写的链接（![[图.png]] 里的"图.png"），按这篇笔记的位置找文件
  //   没有 → 看 img 的网址：Obsidian 给笔记库里的图的网址是 app://…/完整路径?时间
  fileOf(img) {
    const embed = img.closest('.internal-embed');
    const view = this.viewOf(img);
    const link = embed && embed.getAttribute('src');
    if (link) {
      const f = this.app.metadataCache.getFirstLinkpathDest(link.split('|')[0].split('#')[0], view && view.file ? view.file.path : '');
      if (f) return f;
    }
    try {
      const u = new URL(img.currentSrc || img.src);
      if (u.protocol !== 'app:') return null;
      const full = decodeURIComponent(u.pathname);
      const base = this.app.vault.adapter.getBasePath().replace(/\\/g, '/');
      const rel = full.replace(/^\/([A-Za-z]:)/, '$1').replace(/\\/g, '/');
      if (!rel.startsWith(base + '/')) return null;
      const f = this.app.vault.getAbstractFileByPath(rel.slice(base.length + 1));
      return f instanceof TFile ? f : null;
    } catch (e) { return null; }
  }

  // 右键：是笔记库里的图 → 换成我们的菜单（Obsidian 自己的菜单不出来）；别的东西照常
  onMenu(e) {
    const img = e.target;
    if (!(img instanceof (img.win || window).HTMLImageElement)) return;
    if (!img.closest('.workspace-leaf-content')) return;
    const file = this.fileOf(img);
    if (!file) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const m = new Menu();
    const link = this.linkOf(img, file);
    if (link) m.addItem((i) => i.setTitle('剪切').setIcon('scissors').onClick(() => this.cutImage(link)));
    m.addItem((i) => i.setTitle('复制原图').setIcon('copy').onClick(() => this.copyImage(file)));
    m.addItem((i) => i.setTitle(Platform.isMacOS === false ? '在资源管理器中显示' : '在访达中显示').setIcon('folder-open').onClick(() => this.plugin.showInSystem(file)));
    m.addItem((i) => i.setTitle('用默认程序打开').setIcon('external-link').onClick(() => this.app.openWithDefaultApp(file.path)));
    m.showAtMouseEvent(e);
  }

  // img 这张图（文件是 file）在笔记原文里的链接：{ cm 编辑器, from, to, text }；找不到 → null
  //   阅读模式改不了笔记、图是嵌进来的另一篇笔记里的 → null（菜单里就没有"剪切"）
  //   图在引用框、表格里 → 编辑器只知道整块从哪开始：把整块里指向 file 的链接按顺序数，img 是块里第几张这个文件的图，就是第几个链接
  //   别的地方 → 图所在的那一行里，指向 file、离图最近的那个链接
  linkOf(img, file) {
    const view = this.viewOf(img), cm = view && view.editor && view.editor.cm;
    if (!cm || view.getMode() !== 'source' || !view.file || !cm.contentDOM.contains(img)) return null;
    const box = img.closest('.cm-callout, .cm-table-widget'), embed = img.closest('.internal-embed, .image-embed') || img;
    if (img.closest('.markdown-embed')) return null;
    const doc = cm.state.doc;
    let pos;
    try { pos = cm.posAtDOM(box || embed); } catch (e) { return null; }
    const first = doc.lineAt(pos);
    let last = first;
    if (box) { const row = box.matches('.cm-callout') ? /^\s*>/ : /\|/; while (last.number < doc.lines && row.test(doc.line(last.number + 1).text)) last = doc.line(last.number + 1); }
    const v = cm.state.field(foldField, false), hidden = v ? v.folds.filter((f) => !v.open.has(f.from)) : [];
    const links = [];
    for (const m of doc.sliceString(first.from, last.to).matchAll(/!\[\[([^\]\n]+)\]\]|!\[[^\]\n]*\]\(([^)\n]+)\)/g)) {
      const from = first.from + m.index, to = from + m[0].length;
      let path = m[1] !== undefined ? m[1].split(/\\?\|/)[0].split('#')[0] : m[2].replace(/^<|>$/g, '').replace(/\s+"[^"]*"$/, '');
      if (m[2] !== undefined) try { path = decodeURIComponent(path); } catch (e) { /* 不是编码过的路径 → 照原样找 */ }
      if (this.app.metadataCache.getFirstLinkpathDest(path, view.file.path) !== file) continue;
      if (box && hidden.some((f) => f.from < to && f.to > from)) continue; // 收着的折叠里的图没画出来，不数
      links.push({ cm, from, to, text: m[0] });
    }
    if (box) return links[[...box.querySelectorAll('img')].filter((x) => this.fileOf(x) === file).indexOf(img)] || null;
    const far = (l) => Math.max(0, l.from - pos, pos - l.to);
    return links.sort((a, b) => far(a) - far(b))[0] || null;
  }

  // 剪切 link（linkOf 找到的）这张图：链接放进剪贴板，从笔记里拿走；光标停在原来的地方，按 ⌘Z 图就回来
  //   表格里的链接写成 ![[图.png\|300]]，放进剪贴板时去掉那个 \，粘到表格外面才认得宽度
  //   图独占一行 → 这一行一起拿走，不留空行
  cutImage({ cm, from, to, text }) {
    const doc = cm.state.doc;
    if (doc.sliceString(from, to) !== text) return; // 菜单开着的时候笔记变了 → 不动
    require('electron').clipboard.writeText(text.replace(/\\\|/g, '|'));
    const line = doc.lineAt(from);
    if (from === line.from && to === line.to) { if (to < doc.length) to++; else if (from > 0) from--; }
    cm.dispatch({ changes: { from, to }, selection: { anchor: from }, annotations: Transaction.userEvent.of('delete.cut') });
    cm.focus();
  }

  // 把 file 这张图（原来的大小）放进剪贴板，右上角提示一句
  // 例：复制"Pasted image 20261207.png"（2400×1600）→ 提示"已复制原图 Pasted image 20261207.png（2400×1600）"
  copyImage(file) {
    try {
      const { clipboard, nativeImage } = require('electron');
      const img = nativeImage.createFromPath(this.app.vault.adapter.getFullPath(file.path));
      if (img.isEmpty()) throw new Error('这种图片格式放不进剪贴板');
      clipboard.writeImage(img);
      const { width, height } = img.getSize();
      new Notice(`已复制原图 ${file.name}（${width}×${height}）`);
    } catch (e) { new Notice('复制不了：' + e.message); }
  }

  // 鼠标在实时预览里的一张图上动 → 右下角放小方块（跟着图的位置）；移开（不是移到小方块上）→ 收起
  onHover(e, doc) {
    const t = e.target;
    const grip = doc.querySelector('.onl-img-grip');
    if (grip && (t === grip || this.dragging)) return;
    const img = t instanceof (doc.defaultView || window).HTMLImageElement && t.closest('.markdown-source-view.is-live-preview .cm-content') ? t : null;
    if (!img) { if (grip && grip.hasClass('is-shown')) this.hideGrip(doc); return; }
    this.showGrip(doc, img);
  }

  showGrip(doc, img) {
    let grip = doc.querySelector('.onl-img-grip');
    if (!grip) {
      grip = doc.body.createDiv({ cls: 'onl-img-grip', attr: { 'aria-label': '拖动改大小' } });
      grip.addEventListener('pointerdown', (e) => this.startDrag(e, grip));
      grip.addEventListener('mouseleave', () => { if (!this.dragging && grip.img && !grip.img.matches(':hover')) this.hideGrip(doc); });
    }
    grip.img = img;
    const r = img.getBoundingClientRect();
    grip.style.left = `${r.right - 16}px`;
    grip.style.top = `${r.bottom - 16}px`;
    grip.addClass('is-shown');
  }

  hideGrip(doc) {
    const grip = doc.querySelector('.onl-img-grip');
    if (grip && !this.dragging) grip.removeClass('is-shown');
  }

  // 按住小方块拖：图的宽度 = 按下时的宽度 + 鼠标往右挪了多少（最窄 40）；松手写进链接
  startDrag(e, grip) {
    const img = grip.img;
    if (!img) return;
    e.preventDefault();
    e.stopPropagation();
    const doc = grip.ownerDocument;
    const x0 = e.clientX, w0 = img.getBoundingClientRect().width;
    let w = Math.round(w0);
    this.dragging = true;
    grip.setPointerCapture(e.pointerId);
    doc.body.addClass('onl-img-resizing');
    const move = (ev) => {
      w = Math.max(40, Math.round(w0 + ev.clientX - x0));
      img.style.width = `${w}px`;
      img.style.maxWidth = 'none';
      const r = img.getBoundingClientRect();
      grip.style.left = `${r.right - 16}px`;
      grip.style.top = `${r.bottom - 16}px`;
    };
    const up = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      this.dragging = false;
      doc.body.removeClass('onl-img-resizing');
      grip.removeClass('is-shown');
      if (Math.abs(w - w0) >= 2) this.writeWidth(img, w);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  }

  // 把宽度 w 写进 img 对应的那个图片链接（在它所在的那一行里，离它最近的 ![[…]] 或 ![…](…)）
  //   链接最后一段已经是宽度（|300 或 |300x200）→ 换成 w；不是 → 后面加 |w
  //   例：![[图.png|说明|200]] → ![[图.png|说明|320]]；![](图.png) → ![|320](图.png)
  writeWidth(img, w) {
    const view = this.viewOf(img);
    const cm = view && view.editor && view.editor.cm;
    if (!cm) return;
    let pos;
    try { pos = cm.posAtDOM(img.closest('.internal-embed, .image-embed') || img); } catch (e) { return; }
    const line = cm.state.doc.lineAt(pos);
    const re = /!\[\[([^\]\n]+)\]\]|!\[([^\]\n]*)\]\(([^)\n]+)\)/g;
    let best = null, m;
    while ((m = re.exec(line.text))) {
      const a = line.from + m.index, b = a + m[0].length;
      const d = pos < a ? a - pos : pos > b ? pos - b : 0;
      if (!best || d < best.d) best = { a, b, m, d };
    }
    if (!best) return;
    const withW = (inner) => {
      const parts = inner.split('|');
      if (parts.length > 1 && /^\d+(x\d+)?$/.test(parts[parts.length - 1].trim())) parts[parts.length - 1] = String(w);
      else parts.push(String(w));
      return parts.join('|');
    };
    const bm = best.m;
    const text = bm[1] !== undefined ? `![[${withW(bm[1])}]]` : `![${withW(bm[2])}](${bm[3]})`;
    cm.dispatch({ changes: { from: best.a, to: best.b, insert: text } });
  }
}

const READ_DEFAULTS = { on: false };

class ReadStyle {
  constructor(plugin) { this.plugin = plugin; this.jobs = new Map(); }
  get S() { return this.plugin.settings.read; }

  enable() {
    if (this.ready) return;
    this.ready = true;
    document.body.addClass('onl-read');
    this.plugin.decorateAll();
  }

  disable() {
    if (!this.ready) return;
    this.ready = false;
    document.body.removeClass('onl-read');
    document.querySelectorAll('.onl-cover').forEach((el) => el.remove());
    this.plugin.decorateAll();
  }

  // 给一个笔记窗口里的每个页标题（编辑模式和阅读模式各一个）上面加头图；
  // 阅读样式没开、不是笔记 → 不加（加过的拿掉）
  decorate(view) {
    const el = view && view.containerEl;
    if (!el) return;
    const off = !this.ready || !(view instanceof MarkdownView) || !view.file;
    if (off) { el.querySelectorAll('.onl-cover').forEach((c) => c.remove()); return; }
    const file = view.file;
    const fm = (this.plugin.app.metadataCache.getFileCache(file) || {}).frontmatter || {};
    const raw = fm.cover;
    if (raw === undefined || raw === null || raw === '') { this.assign(file); el.querySelectorAll('.onl-cover').forEach((c) => c.remove()); return; }
    const src = this.srcOf(raw, file);
    el.querySelectorAll('.inline-title').forEach((title) => {
      let c = title.parentElement.querySelector(':scope > .onl-cover');
      if (!src) { if (c) c.remove(); return; }
      if (!c) {
        c = createDiv('onl-cover');
        c.oncontextmenu = (e) => this.menu(e, view.file);
      }
      // 头图放在这个页标题所在那一列的最前面（标题和日期都在它下面）
      if (title.parentElement.firstElementChild !== c) title.parentElement.insertBefore(c, title.parentElement.firstElementChild);
      // 图上不写摄影师名字（看着分心）；名字在右键菜单里（见 menu）
      if (c.dataset.src !== src) {
        c.dataset.src = src;
        c.style.backgroundImage = `url("${src}")`;
      }
    });
  }

  // cover 属性的值 → 图的地址；none → null
  // 例：'https://images.unsplash.com/…' → 原样；'[[壁纸/01.jpg]]' 或 '壁纸/01.jpg' → 库里这张图的地址；找不到这张图 → null
  srcOf(raw, file) {
    const v = String(raw).trim();
    if (!v || v.toLowerCase() === 'none') return null;
    if (/^https?:\/\//.test(v)) return v;
    const path = v.replace(/^!?\[\[|\]\]$/g, '').split('|')[0];
    const f = this.plugin.app.metadataCache.getFirstLinkpathDest(path, file.path) || this.plugin.app.vault.getAbstractFileByPath(normalizePath(path));
    return f instanceof TFile ? this.plugin.app.vault.getResourcePath(f) : null;
  }

  // 给 file 取一张头图，写进它的 cover（和 coverCredit）属性；同一篇正在取 → 不再重复取
  // force 为 true（右键"换一张"）→ 不管原来有没有，都重新取
  // 返回：这次真的写进了 cover → true；没取到图、出错、原来已经有了 → false（openAt 看它决定要不要等 Obsidian 读到 cover）
  assign(file, force) {
    if (this.jobs.has(file.path)) return this.jobs.get(file.path);
    const job = (async () => {
      try {
        const fm0 = (this.plugin.app.metadataCache.getFileCache(file) || {}).frontmatter || {};
        const pic = await this.pick(file, force ? String(fm0.cover || '') : '');
        if (!pic) return false;
        let wrote = false;
        await this.plugin.writeFrontmatterQuietly(file, (fm) => {
          if (!force && fm.cover !== undefined && fm.cover !== null && fm.cover !== '') return;
          fm.cover = pic.cover;
          if (pic.credit) fm.coverCredit = pic.credit; else delete fm.coverCredit;
          wrote = true;
        });
        return wrote;
      } catch (e) {
        if (force) new Notice(`取头图失败：${e.message || e}`);
        return false;
      } finally { this.jobs.delete(file.path); }
    })();
    this.jobs.set(file.path, job);
    return job;
  }

  // 按 Game Life 头图的设置给 file 挑一张；返回 { cover: 写进 cover 的值, credit: 写进 coverCredit 的值 }，取不到返回 null
  // avoid：右键"换一张"时是现在这张的 cover 值；从文件夹挑到的正好是它 → 换成文件夹里的下一张（文件夹里只有一张时没得换）
  async pick(file, avoid) {
    const p = this.plugin, bn = p.gameConfig().banner;
    const imgExt = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif'];
    if (bn.source === 'image') return bn.image ? { cover: bn.image } : null;
    if (bn.source === 'folder') {
      const dir = p.app.vault.getAbstractFileByPath(normalizePath(bn.folder || '/'));
      if (!bn.folder || !(dir instanceof TFolder)) return null;
      const pics = dir.children.filter((f) => f instanceof TFile && imgExt.includes(f.extension.toLowerCase())).sort(byName);
      if (!pics.length) return null;
      // 按路径算一个数：同一篇每次都挑到同一张；右键"换一张"时在这个数上加上现在的时间，挑到别的
      let h = 0;
      for (const ch of file.path + (this.shift ? this.shift : '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      let at = h % pics.length;
      if (avoid && avoid === `[[${pics[at].path}]]`) at = (at + 1) % pics.length;
      return { cover: `[[${pics[at].path}]]` };
    }
    if (!bn.key) return null;
    const q = bn.query ? `&query=${encodeURIComponent(bn.query)}` : '';
    const res = await requestUrl({
      url: `https://api.unsplash.com/photos/random?orientation=landscape&content_filter=high${q}`,
      headers: { Authorization: `Client-ID ${bn.key}`, 'Accept-Version': 'v1' },
    });
    const j = res.json, raw = j.urls.raw;
    return {
      cover: `${raw}${raw.includes('?') ? '&' : '?'}w=2400&q=80&fm=jpg&fit=crop`,
      credit: `${(j.user && j.user.name) || ''}|${(j.user && j.user.links && j.user.links.html) || 'https://unsplash.com'}`,
    };
  }

  // 右键头图：换一张、不要头图；图是从 Unsplash 取的 → 最上面一项"摄影师：名字"，点了打开摄影师在 Unsplash 上的主页
  menu(e, file) {
    e.preventDefault();
    const m = new Menu();
    const credit = String(((this.plugin.app.metadataCache.getFileCache(file) || {}).frontmatter || {}).coverCredit || '');
    if (credit) {
      const [name, link] = credit.split('|');
      const url = `${link || 'https://unsplash.com'}${(link || '').includes('?') ? '&' : '?'}utm_source=onenote_layout&utm_medium=referral`;
      m.addItem((i) => i.setTitle(`摄影师：${name} / Unsplash`).setIcon('camera').onClick(() => window.open(url)));
      m.addSeparator();
    }
    m.addItem((i) => i.setTitle('换一张头图').setIcon('refresh-cw').onClick(async () => {
      this.shift = String(Date.now());
      await this.assign(file, true);
      this.shift = '';
    }));
    // 头图是网上的图（https 开头）→ 可以另存；库里的图不用另存
    const cover = String(((this.plugin.app.metadataCache.getFileCache(file) || {}).frontmatter || {}).cover || '');
    if (/^https?:\/\//.test(cover)) m.addItem((i) => i.setTitle('另存这张图').setIcon('download').onClick(() => this.plugin.saveCoverImage(cover, credit ? credit.split('|')[0] : '')));
    m.addItem((i) => i.setTitle('不要头图').setIcon('image-off').onClick(() => this.plugin.writeFrontmatterQuietly(file, (fm) => { fm.cover = 'none'; delete fm.coverCredit; })));
    m.showAtMouseEvent(e);
  }
}


// ---------- Tufte 样式 ----------
// 笔记里加上 Tufte 的功能：右边一条页边放旁注、边注和小图，图带图注，行内简写（小型大写、斜体引导、首字下沉），反向链接显示成排好版的文字
// （来自 Tufte 主题和 Tufte Suite 插件，作者 Daocheng Lin，MIT）
// 只用功能：字体、颜色、标题、表格、代码、链接、高亮这些样子都还是 OneNote 布局自己的；左右侧栏、笔记本 / 分区 / 页、右栏论文的一节也都不变
// 打开方式：左边图标栏的羽毛图标，或命令"Tufte 样式：开 / 关"，或设置页的开关；和阅读样式、听雨来信、头图主题四个只能开一个
// 用到插件文件夹里的这几个文件（只在打开 Tufte 样式时读）：
//   tufte/tufte.css — Tufte Suite 的样式 + Tufte 主题里这些功能要用到的样式 + 编辑模式页边（前面都加了 body.onl-tufte，只在打开 Tufte 样式时生效）
//   tufte/suite.js  — Tufte Suite 插件本身（旁注、图、行内简写、反向链接四个模块）
//   tufte/data.json — Tufte Suite 的设置（四个模块开不开、字体、图的设置），Tufte Suite 自己写
//   tufte/quilts/   — 图像拼图的存档，Tufte Suite 自己写
// Tufte Suite 的设置在 Obsidian 设置左栏的"Tufte Suite"一页（打开 Tufte 样式后才有）；因为不用 Tufte 的字体，那一页"字体"那一节改了不起作用
// 阅读视图里旁注放在正文里对应那一行的正右边（alignPreview）；原版排在这一段的下面
//
// 打开时：
//   Obsidian 里另外装的 Tufte Suite（或它的四个独立插件）开着吗？
//     开着 → 不打开，提示先关掉它（两个都开，旁注、图会画两遍）
//     没开 → 照常打开
//   这个库第一次打开 Tufte 样式、另外装的 Tufte Suite 有设置（.obsidian/plugins/tufte-suite/data.json）→ 拷一份过来，图像拼图的存档也拷过来
//   例：开 → body 加上 onl-tufte、页面加上 tufte.css 的样式 → Tufte Suite 运行起来 → 每个笔记窗口重新画一遍，旁注出现在右边
// 关掉时：Tufte Suite 停下（它加的命令、设置页、旁注都拿掉）→ 去掉样式和 onl-tufte → 每个笔记窗口重新画一遍
const TUFTE_DEFAULTS = { on: false };
const TUFTE_OTHER_PLUGINS = ['tufte-suite', 'tufte-sidenotes', 'tufte-figures', 'tufte-inline', 'tufte-backlinks'];

class TufteStyle {
  constructor(plugin) { this.plugin = plugin; }
  get dir() { return `${this.plugin.manifest.dir}/tufte`; }

  async enable() {
    if (this.ready) return true;
    const p = this.plugin, app = p.app, adapter = app.vault.adapter;
    const others = TUFTE_OTHER_PLUGINS.filter((id) => app.plugins.plugins[id] || app.plugins.enabledPlugins.has(id));
    if (others.length) {
      new Notice(`Tufte 样式没有打开：Obsidian 里还开着 ${others.join('、')}。先在"第三方插件"里关掉它，不然旁注和图会画两遍。`, 10000);
      return false;
    }
    this.ready = true;
    try {
      await this.importOld();
      this.css = await adapter.read(`${this.dir}/tufte.css`);
      this.code = this.code || await adapter.read(`${this.dir}/suite.js`);
    } catch (e) {
      this.ready = false;
      new Notice(`Tufte 样式打不开：插件文件夹里缺 tufte/tufte.css 或 tufte/suite.js（${e.message || e}）`);
      return false;
    }
    this.eachDoc((doc) => this.addCss(doc));
    document.body.addClass('onl-tufte');
    // 运行 Tufte Suite：module.exports 是它的插件类；manifest.dir 指到 tufte 文件夹，它的设置就存在 tufte/data.json
    const mod = { exports: {} };
    new Function('require', 'module', 'exports', 'ONL_TUFTE_DIR', this.code)(require, mod, mod.exports, this.dir);
    const Suite = mod.exports.default || mod.exports;
    this.suite = new Suite(app, { id: 'tufte-suite', name: 'Tufte Suite', version: '1.3.1', minAppVersion: '1.4.0', author: 'Daocheng Lin', authorUrl: 'https://github.com/PleiadesM', dir: this.dir, isDesktopOnly: false });
    // Component.load() 不等 onload 跑完；Tufte Suite 的 onload 要读设置、一个个加载模块，等它跑完再重画
    let started;
    const onload = this.suite.onload;
    this.suite.onload = function () { started = onload.apply(this, arguments); return started; };
    try { this.suite.load(); await started; } catch (e) { console.error('[onl] Tufte Suite 运行出错', e); }
    finally { if (this.suite) this.suite.onload = onload; }
    this.redraw();
    this.watchPreviews();
    return true;
  }

  disable() {
    if (!this.ready) return;
    this.ready = false;
    if (this.suite) { try { this.suite.unload(); } catch (e) { console.error('[onl] Tufte Suite 停下时出错', e); } this.suite = null; }
    for (const [sizer, ro] of this.watched || []) {
      ro.disconnect();
      for (const n of sizer.querySelectorAll('[data-onl-dy]')) { n.style.transform = ''; delete n.dataset.onlDy; }
    }
    this.watched = null;
    this.eachDoc((doc) => { const s = doc.getElementById('onl-tufte-css'); if (s) s.remove(); doc.body.removeClass('onl-tufte'); });
    this.redraw();
  }

  // 主窗口和每个弹出的小窗口都要加样式；新弹出的小窗口 → setupTufte 里的 window-open 事件再调 addCss
  eachDoc(fn) {
    fn(document);
    this.plugin.app.workspace.iterateAllLeaves((l) => { const d = l.containerEl.ownerDocument; if (d !== document) fn(d); });
  }

  addCss(doc) {
    if (!this.ready || doc.getElementById('onl-tufte-css')) return;
    const s = doc.createElement('style');
    s.id = 'onl-tufte-css';
    s.textContent = this.css;
    doc.head.appendChild(s);
    if (doc !== document) doc.body.addClass('onl-tufte');
  }

  // 每个笔记窗口重新画：阅读模式整篇重画（旁注、图是画的时候加上去的），编辑模式刷新一下
  redraw() {
    const app = this.plugin.app;
    app.workspace.trigger('css-change');
    app.workspace.getLeavesOfType('markdown').forEach((l) => { if (l.view.previewMode) l.view.previewMode.rerender(true); });
    app.workspace.updateOptions();
  }

  // 阅读视图里旁注放到正右边：旁注第一行和正文里它的编号那一行对齐（原版是排在这一段的下面）
  // 每个笔记窗口的阅读视图（.markdown-preview-sizer）盯着它的大小：段落画出来、图片加载完、窗口变宽变窄，大小都会变 → 重新对齐一次
  // 谁调用：enable() 打开时；setupTufte 里 layout-change（新开了笔记窗口、切到阅读视图）时
  watchPreviews() {
    if (!this.ready) return;
    this.watched = this.watched || new Map();
    for (const leaf of this.plugin.app.workspace.getLeavesOfType('markdown')) {
      const sizer = leaf.view.previewMode && leaf.view.previewMode.containerEl.querySelector('.markdown-preview-sizer');
      if (!sizer || this.watched.has(sizer)) continue;
      let busy = 0;
      const ro = new ResizeObserver(() => { cancelAnimationFrame(busy); busy = requestAnimationFrame(() => this.alignPreview(sizer)); });
      ro.observe(sizer);
      this.watched.set(sizer, ro);
    }
    for (const [sizer, ro] of this.watched) if (!sizer.isConnected) { ro.disconnect(); this.watched.delete(sizer); }
  }

  // 把 sizer（一个阅读视图）里页边上的每条旁注挪到正右边：用 transform 往上 / 往下挪，挪了多少记在 data-onl-dy
  // 页边上的旁注是 Tufte Suite 排成"靠右浮动"的那些；窗口窄了它们排回正文里 → 不挪，把以前挪过的还原
  // 从上往下排：每一条想放在 previewTarget 找到的那一行，但不能高过上一条的底部 + 16 像素
  //   例：第一条想放在 100、高 60；第二条想放在 120 → 第二条放到 100 + 60 + 16 = 176
  alignPreview(sizer) {
    if (!sizer.isConnected) return;
    const on = this.ready && document.body.classList.contains('onl-tufte');
    let bottom = -Infinity;
    for (const n of sizer.querySelectorAll('.callout[data-callout="sidenote"], .callout[data-callout="marginnote"]')) {
      const now = Number(n.dataset.onlDy || 0);
      const side = on && getComputedStyle(n).float === 'right';
      let dy = 0;
      if (side) {
        const r = n.getBoundingClientRect(), top = r.top - now;
        const y = this.previewTarget(sizer, n);
        const want = y == null ? top : y - (parseFloat(getComputedStyle(n).lineHeight) || 0) / 2;
        const final = Math.max(want, bottom + 16);
        bottom = final + r.height;
        dy = Math.round(final - top);
      }
      if (dy === now) continue;
      n.style.transform = dy ? `translateY(${dy}px)` : '';
      if (dy) n.dataset.onlDy = String(dy); else delete n.dataset.onlDy;
    }
  }

  // 阅读视图里一条旁注 n 对应正文哪一行：返回那一行中线的屏幕纵坐标（像素），找不到返回 null
  // 旁注 → 它前面最近的、编号一样的红色小编号（sup.tufte-sidenote-ref），取编号前面那个字所在的一行
  //   例："……测试文字。¹" → 取"。"那一行
  // 边注，或旁注找不到编号 → 它上面那一段正文（跳过别的旁注）的第一行
  previewTarget(sizer, n) {
    const mid = (r) => (r ? (r.top + r.bottom) / 2 : null);
    const firstRect = (el) => {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
      const t = w.nextNode();
      if (!t) return el.getBoundingClientRect();
      const rg = document.createRange();
      rg.setStart(t, 0); rg.setEnd(t, 1);
      return rg.getClientRects()[0] || el.getBoundingClientRect();
    };
    if (n.dataset.callout === 'sidenote') {
      const id = n.dataset.tufteFootnoteId || (n.querySelector('.callout-title-inner') || {}).textContent;
      const sups = [...sizer.querySelectorAll('sup.tufte-sidenote-ref')].filter((x) => x.textContent.trim() === String(id || '').trim() && (x.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING));
      const sup = sups[sups.length - 1];
      if (sup) {
        const t = sup.previousSibling;
        if (t && t.nodeType === 3 && t.textContent.length) {
          const rg = document.createRange();
          rg.setStart(t, t.textContent.length - 1); rg.setEnd(t, t.textContent.length);
          const rs = rg.getClientRects();
          if (rs.length) return mid(rs[rs.length - 1]);
        }
        return mid(sup.getBoundingClientRect());
      }
    }
    let sec = n.closest('.markdown-preview-sizer > div');
    for (sec = sec && sec.previousElementSibling; sec; sec = sec.previousElementSibling) {
      if (!sec.textContent.trim() || sec.querySelector(':scope > .callout') || sec.matches('.mod-header, .markdown-preview-pusher')) continue;
      return mid(firstRect(sec));
    }
    return null;
  }

  // 第一次打开、tufte/data.json 还没有、另外装过 Tufte Suite → 拷它的设置和图像拼图存档过来（只读那边，不改那边）
  async importOld() {
    const adapter = this.plugin.app.vault.adapter, old = `${this.plugin.app.vault.configDir}/plugins/tufte-suite`;
    if (!(await adapter.exists(this.dir))) await adapter.mkdir(this.dir);
    if (await adapter.exists(`${this.dir}/data.json`)) return;
    if (await adapter.exists(`${old}/data.json`)) await adapter.write(`${this.dir}/data.json`, await adapter.read(`${old}/data.json`));
    const copy = async (src, dst) => {
      if (!(await adapter.exists(dst))) await adapter.mkdir(dst);
      const ls = await adapter.list(src);
      for (const f of ls.files) await adapter.writeBinary(`${dst}/${f.slice(f.lastIndexOf('/') + 1)}`, await adapter.readBinary(f));
      for (const d of ls.folders) await copy(d, `${dst}/${d.slice(d.lastIndexOf('/') + 1)}`);
    };
    if (await adapter.exists(`${old}/quilts`) && !(await adapter.exists(`${this.dir}/quilts`))) await copy(`${old}/quilts`, `${this.dir}/quilts`);
  }
}


// ---------- 编辑模式里的旁注页边 ----------
// 本质上是：编辑模式里正文那一栏收窄，右边空出一条页边，旁注和边注从正文下面挪到这条页边里，带编号的旁注和正文里同编号的 [^N] 那一行对齐
// 样式在 tufte/tufte.css 末尾"编辑模式页边"和"编辑视图里的插图、题图、首字下沉、正文上标"两节；这里只做样式做不到的几件事：
//   1. 给旁注的原文行加记号
//      光标在旁注里时，Obsidian 把旁注方框换回原文，也就是这几行：
//        > [!sidenote] 1
//        > 这是第一条旁注。
//      这几行的每一行加上 class onl-tufte-margin-line（第一行再加 onl-tufte-margin-first），样式按这个 class 把它们排到右边页边、原文所在的高度
//      页边打开时光标一进旁注就换成第 3 件事的输入框（见下面"光标走进旁注"），所以只在一瞬间看得到这几行；页边没打开时一直是这样
//   2. 算每条旁注在页边里排多高，写在旁注方框的 --onl-margin-shift 上（比原文所在的高度往下挪多少像素，往上挪是负数）
//      页边里还有页边插图（[!figure-margin]）和默认插图（[!figure]）的图注，也一起排：它们没有编号，排在原文所在的高度，挨得太近往下让
//      这条旁注第一行写着编号（"> [!sidenote] 3" 的 3）、正文里它前面有同编号的 [^3] 吗？
//        有 → 和 [^3] 那一行对齐（离旁注最近的那个 [^3]）
//        没有（边注没有编号；或正文里没写 [^3]）→ 排在它原文所在的高度
//      排完还要看：上一条旁注还没结束，这一条就开始了吗？
//        是 → 往下挪到上一条下面，再空 1.3rem（阅读视图里两条旁注之间也空这么多）
//        不是 → 照常
//      上面第 1 件事里的原文行不挪：它们是正文里的行，挪了画的位置，编辑器还是按原来的位置找点到了哪一行，点击和上下方向键会跑到正文里
//      所以改字一律用第 3 件事的输入框，它就放在旁注方框那里
//      例：列表第 1 条里写着 [^3]，这一行在 300 像素高处；"> [!sidenote] 3" 写在整个列表后面，原文在 640 像素高处
//        → 这条旁注排到 300 像素高处，--onl-margin-shift 是 -340px
//        → 下一条旁注原文在 320 像素高处，但第 3 条到 360 才结束 → 下一条挪到 360 + 20.8 = 380.8
//   3. 在页边里直接改旁注
//      在旁注方框原地放一个输入框：里面是旁注的正文，每行去掉开头的 "> "；编号那一行（"> [!sidenote] 3"）不在输入框里，编号照常显示在左上角
//      页边插图也一样：输入框里是图片那一行和图注（例 "![[rhino.png|犀牛]]"、"F.J. Cole, ……"），"> [!figure-margin] Fig. 3." 那一行不在输入框里
//      改完点别处或按 Esc → 输入框里的字每行加回 "> "，写回笔记里旁注正文那几行，输入框拿掉，旁注重新画出来
//      什么时候放输入框：
//        单击页边里的旁注方框 → 不让 Obsidian 把它换回原文（换回原文的话，原文排在原文所在的高度，就离开 [^N] 那一行了），光标放在点的那个字旁边
//        光标走进旁注（"在光标处插入旁注"命令插完、方向键走进去、在旁注下一行开头按退格）→ 先把编辑器的光标挪出旁注，让旁注方框画出来，
//          再在方框原地放输入框，光标放在原文里同一个字旁边
//          例：命令在 vali 后面插入 [^1]、在段落下面插入 "> [!sidenote] 1"、"> " 两行、光标放在第二行 → 页边 [^1] 那一行出现空的输入框，直接打字
//      按 Esc、或在空的输入框里按退格关掉输入框以后，编辑器的光标回到哪：
//        是命令插入的、或单击打开的 → 正文里和这条旁注对齐的 [^N] 后面，接着写正文（找不到 [^N] → 旁注下面一行）
//        方向键从上面走进来的 → 旁注下面一行，再按向下键接着往下走
//        方向键从下面走进来的 → 旁注上面一行的末尾
//        点别处关掉的 → 点到哪就在哪，不挪
//      例：单击"你好哦"的"好"右边 → 输入框里是"你好哦"、光标在"好"后面 → 打"新"、点别处 → 笔记里那一行变成 "> 你好新哦"
//      点旁注里的链接 → 照常打开链接，不放输入框
//      删掉一条旁注：输入框里的字全删光，再点别处或按 Esc；或者输入框已经空了，再按一次退格
//        → 笔记里这条旁注的所有行（编号那一行和正文）删掉；是带编号的旁注 → 正文里和它对齐的那个 [^N] 也删掉
//        例：输入框里"你好哦"删光、点别处 → "> [!sidenote] 3"、"> 你好哦"两行没了，列表第 1 条末尾的 [^3] 也没了
//        只剩编号、没有正文的旁注（页边里只有一个数字）→ 单击它，输入框是空的，点别处就删掉
//   6. 编号按正文里 [^N] 的先后重排（sidenoteRenumber）：打开笔记、插入新旁注、删掉一条旁注时做
//      例：先在段尾插了 6、又在段首插了 7 → 段首的变成 6、段尾的变成 7，页边也是 6 在上
//   5. 正文上标和图号锚点行（tufteInlineMarks）：光标不在 [^1] 上时只显示红色小上标 "1"；光标不在 "^fig-1" 这一行时把这一行藏起来
//   4. 粘在一起的旁注分开
//      两条旁注中间没有空行（"> [!sidenote] 2" 紧挨在上一条旁注的最后一行下面）时，Obsidian 把它们画成同一个方框，"[!sidenote] 2" 变成上一条里的一行字
//      → 在 "> [!sidenote] 2" 前面补一个空行，分成两条
//      例：> [!sidenote] 1 / > tools.py / > [!sidenote] 2 / > hooks.py → > [!sidenote] 1 / > tools.py / 空行 / > [!sidenote] 2 / > hooks.py
//      tufte/suite.js 的 insertCalloutBlock（"在光标处插入旁注"命令）也改成了：前面紧挨着别的旁注就先空一行，不会再插出粘在一起的
// 什么时候起作用（三条都满足）：
//   Tufte 样式开着（body 有 class onl-tufte）
//   Tufte Suite 设置里的旁注模块开着（body 有 class tufte-sidenotes-enabled）
//   笔记窗口宽于 760 像素（比这窄时，阅读视图把旁注收起来，编辑模式也照旧把旁注排在正文下面）
//   三条都满足时，样式在 .cm-content 上写 --onl-margin-on: 1，第 2 件事看这个值
// 不满足时：记号照样加，但没有样式用它；第 2 件事把 --onl-margin-shift 都去掉；第 3 件事不做，单击旁注照 Obsidian 原来的样子
const { RangeSetBuilder: OnlRangeSetBuilder } = require('@codemirror/state');
const { ViewPlugin: OnlViewPlugin } = require('@codemirror/view');

// ---------- 彩色标记 ----------
// 黄色还是 Obsidian 自己的 ==字==；另外三种颜色写成 =={浅红}字==、=={深红}字==、=={暗红}字==
//   为什么不用 HTML 的 <mark style="…">：Anki 同步程序把卡片问题里的 HTML 标签当成普通文字，Anki 里会显示一串标签
//   =={浅红}字== 在 Anki 里显示成这几个字本身，和 ==字== 一样
// 颜色只在 Obsidian 里画（编辑模式、阅读模式、悬浮目录），{浅红} 这几个字藏起来；光标在这一行时露出来，方便改
const MARK_COLORS = ['浅红', '深红', '暗红'];
// 荧光笔的五条命令：[命令 id, 名字, 颜色（null = 去掉标记）]；快捷键在插件设置"荧光笔快捷键"里设，记进 Obsidian 自己的快捷键设置
const MARK_CMDS = [['mark-yellow', '标黄', '黄'], ['mark-light-red', '标浅红', '浅红'], ['mark-red', '标深红', '深红'], ['mark-dark-red', '标暗红', '暗红'], ['mark-clear', '去掉标记', null]];
const MARK_PREFIX = /^\{(浅红|深红|暗红)\}/;
// 落单的 {浅红}：前面没有紧挨着 ==（旧版本留下的），光标不在那一行时也藏起来
const MARK_STRAY = /\{(浅红|深红|暗红)\}/g;

// 编辑模式：屏幕上看得见的行里找 =={颜色}字==
//   整段（连 == 一起）套一层 class onl-mark-颜色 → 底色换成这种颜色
//   {颜色} 这几个字：光标不在这一行 → 藏起来；在这一行 → 照常显示
// 编辑模式里的荧光笔：
//   每一段 ==字==（黄）和 =={浅红}字==（红），每一行一段，套上 class onl-hlw（红的再加 onl-mark-浅红）
//   Obsidian 自己的高亮小块总画在最外层，插件套不到它们外面，所以笔头只画在这一段的第一个字和最后一个字上
//   光标不在那一行时：{浅红} 藏起来，整块只包住字（不包 == 记号）；光标在那一行时：整块包住记号和字
//   落单的 {浅红}（旧版本留下的）：光标不在那一行时也藏起来
// 一段划线的写法。结尾的 == 前面紧挨着字才算结尾："=={浅红}如果 a == b 就停==" 整句是一段，不会在 a 后面就断
//   ① =={颜色}字==，结尾紧挨着字；中间不能再有别的 =={
//   ② =={颜色}字 ==，结尾前面是空格（旧版本标的）：①认不出来才用它
//   ③ ==字==，两头都紧挨着字
//   第 1 组是颜色（③没有）；字：①在第 2 组、②在第 3 组、③在第 4 组
const MARK_RE = /==(?:\{(浅红|深红|暗红)\}(?:((?:(?!\n[ \t]*\n|==\{)[\s\S])*?[^\s=])|((?:(?!\n[ \t]*\n)[\s\S])*?))|(?![\s={])((?:(?!\n[ \t]*\n)[\s\S])*?[^\s=]))==/g;
// 找一段文字 text 里的所有划线，返回 [{ from, to, color（没有 {颜色} 的是 null）, bodyFrom, body }]
//   ==字==：== 里侧紧挨着字才算（和 Obsidian 一样）："a == b" 两边有空格，不算；=={浅红}字==：有 {颜色} 就算
//   写在代码块、行内代码、$$公式$$ 里的 == 不算；可以跨行（同一段里），碰到空行就断
function findMarks(text) {
  // 代码和公式换成一样长的占位字，位置不变
  let t = text;
  for (const [a, z] of codeBlocks(text)) t = t.slice(0, a) + '\u0001'.repeat(z - a) + t.slice(z);
  t = t.replace(/(`+)[^`\n]+?\1|\$\$[\s\S]*?\$\$/g, (x) => '\u0001'.repeat(x.length));
  const re = new RegExp(MARK_RE.source, 'g');
  const out = [];
  let m;
  while ((m = re.exec(t))) {
    const bodyFrom = m.index + 2 + (m[1] ? m[1].length + 2 : 0), to = m.index + m[0].length;
    const body = text.slice(bodyFrom, to - 2);
    if (body.trim()) out.push({ from: m.index, to, color: m[1] || null, bodyFrom, body });
  }
  return out;
}
// text 里每个用 ``` 或 ~~~ 围起来的代码块的起止位置 [[开头, 结尾], …]；没写结尾的一直算到最后
function codeBlocks(text) {
  const out = [], re = /^[ \t>]*(```+|~~~+)[^\n]*$/gm;
  let m, open = null;
  while ((m = re.exec(text))) {
    if (!open) open = { at: m.index, f: m[1] };
    else if (m[1][0] === open.f[0] && m[1].length >= open.f.length) { out.push([open.at, m.index + m[0].length]); open = null; }
  }
  if (open) out.push([open.at, text.length]);
  return out;
}
const MARK_ANY = new RegExp(MARK_RE.source, 'g');
function markColorExtension() {
  const isHl = (state, pos) => {
    // 黄色的 ==字==：要 Obsidian 也把它当成高亮（不是写在代码、公式里的 ==）
    if (!OnlSyntaxTree) return true;
    try { const n = OnlSyntaxTree(state).resolveInner(pos, 1); return /highlight/.test(n.name) || /highlight/.test(n.type.name); } catch (e) { return true; }
  };
  const build = (view) => {
    const all = [];
    const sel = view.state.selection.main;
    const doc = view.state.doc;
    const cur0 = doc.lineAt(sel.from).number, cur1 = doc.lineAt(sel.to).number;
    const onCur = (pos) => { const n = doc.lineAt(pos).number; return n >= cur0 && n <= cur1; };
    for (const { from, to } of view.visibleRanges) {
      const text = doc.sliceString(from, to);
      const tags = new Set();
      let m;
      MARK_ANY.lastIndex = 0;
      while ((m = MARK_ANY.exec(text))) {
        const start = from + m.index, end = start + m[0].length;
        const color = m[1];
        if (!(m[2] || m[3] || m[4] || '').trim()) continue;
        if (!color && !isHl(view.state, start + 2)) { MARK_ANY.lastIndex = m.index + 2; continue; } // 只跳过这个 ==，不把后面真的划线一起跳过去
        const tagFrom = start + 2, tagTo = color ? tagFrom + color.length + 2 : tagFrom;
        if (color) tags.add(tagFrom);
        const cls = 'onl-hlw' + (color ? ' onl-mark-' + color : '');
        // 每一行一段
        for (let pos = start; pos < end;) {
          const line = doc.lineAt(pos);
          const segEnd = Math.min(end, line.to);
          let a = pos, z = segEnd;
          if (!onCur(pos)) { if (a === start) a = tagTo; if (z === end) z = end - 2; }
          if (z > a) {
            // 一行一段拆成三段画：第一个字画左端笔头（onl-hlw-s），最后一个字画右端笔头（onl-hlw-e），中间只画纯色条
            // 例："夹着**加粗**和`代码`的划线" → "夹" 左笔头；"着…的划" 纯色条（被加粗、代码切成几块也只是纯色条接在一起）；"线" 右笔头
            const k1 = /[\ud800-\udbff]/.test(doc.sliceString(a, a + 1)) ? 2 : 1;
            const k2 = /[\udc00-\udfff]/.test(doc.sliceString(z - 1, z)) ? 2 : 1;
            if (z - a <= k1) all.push(Decoration.mark({ class: cls + ' onl-hlw-s onl-hlw-e' }).range(a, z));
            else {
              const e0 = Math.max(a + k1, z - k2);
              all.push(Decoration.mark({ class: cls + ' onl-hlw-s' }).range(a, a + k1));
              if (e0 > a + k1) all.push(Decoration.mark({ class: cls }).range(a + k1, e0));
              all.push(Decoration.mark({ class: cls + ' onl-hlw-e' }).range(e0, z));
            }
          }
          pos = line.to + 1;
        }
        if (color && !onCur(start)) all.push(Decoration.replace({}).range(tagFrom, tagTo));
      }
      MARK_STRAY.lastIndex = 0;
      while ((m = MARK_STRAY.exec(text))) {
        const a = from + m.index;
        if (tags.has(a) || onCur(a)) continue;
        all.push(Decoration.replace({}).range(a, a + m[0].length));
      }
    }
    return Decoration.set(all, true);
  };
  const plugin = OnlViewPlugin.fromClass(class {
    constructor(view) { this.decorations = build(view); }
    update(u) { if (u.docChanged || u.viewportChanged || u.selectionSet) this.decorations = build(u.view); }
  }, { decorations: (v) => v.decorations });
  return plugin;
}

// 阅读模式：Obsidian 把 =={浅红}字== 画成 <mark>{浅红}字</mark> → 去掉开头的 {浅红}，加上 class onl-mark-浅红
function markColorPost(el) {
  for (const mk of el.querySelectorAll('mark')) {
    const first = mk.firstChild;
    if (!first || first.nodeType !== 3) continue;
    const m = first.textContent.match(MARK_PREFIX);
    if (!m) continue;
    first.textContent = first.textContent.slice(m[0].length);
    mk.addClass('onl-mark-' + m[1]);
  }
  // 旧版本留下的落单 {浅红}：阅读模式里也不显示
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const hit = [];
  while (w.nextNode()) if (/\{(浅红|深红|暗红)\}/.test(w.currentNode.textContent)) hit.push(w.currentNode);
  for (const t of hit) t.textContent = t.textContent.replace(/\{(浅红|深红|暗红)\}/g, '');
}
// 语法树：用来判断 [^1] 是不是写在代码或公式里；拿不到也不要紧，只是代码里的 [^1] 也会变成上标
let OnlSyntaxTree = null;
try { OnlSyntaxTree = require('@codemirror/language').syntaxTree; } catch (e) { OnlSyntaxTree = null; }

// 一行是不是页边里那几种方框的第一行：旁注、边注、页边插图；例 "> [!sidenote] 1"、"> [!marginnote]"、"> [!sidenote]- 2"、"> [!figure-margin] Fig. 3."
// 下面说的"旁注"，都包括这三种
const MARGIN_NOTE_START = /^\s*>\s*\[!(sidenote|marginnote|figure-margin)\][+-]?(\s|$)/i;
// 一行是不是引用行（以 > 开头）：旁注的第二行起都是这样的行，碰到第一行不以 > 开头的就是旁注结束了
const QUOTE_LINE = /^\s*>/;
// 一行是不是代码块的开头或结尾（``` 或 ~~~）：代码块里写的 "> [!sidenote]" 不算旁注
const CODE_FENCE = /^\s*(```|~~~)/;
// 页边里排着的那些元素（第 2 件事给它们排高度）：
//   编辑器里画出来的旁注、边注方框（光标不在旁注里时）
//   页边插图（[!figure-margin]）的方框
//   默认插图（[!figure]）的图注：图在正文栏，图注由样式放到页边
const MARGIN_CALLOUTS = [
  ':scope > .cm-embed-block.cm-callout > .markdown-rendered > .callout[data-callout="sidenote"]',
  ':scope > .cm-embed-block.cm-callout > .markdown-rendered > .callout[data-callout="marginnote"]',
  ':scope > .cm-embed-block.cm-callout > .markdown-rendered > .callout[data-callout="figure-margin"]',
  ':scope > .cm-embed-block.cm-callout > .markdown-rendered > .callout[data-callout="figure"] > .callout-content > .tufte-fig-caption-holder',
].join(', ');

// 输入：doc 是编辑器里整篇笔记的文字（CodeMirror 的 Text）
// 做什么：从头到尾一行行看，旁注和边注的每一行加记号（见上面第 1 件事）
// 输出：这些记号（DecorationSet），编辑器把它们变成行上的 class
function marginNoteLineMarks(doc) {
  const builder = new OnlRangeSetBuilder();
  const first = Decoration.line({ class: 'onl-tufte-margin-line onl-tufte-margin-first' });
  const rest = Decoration.line({ class: 'onl-tufte-margin-line' });
  let inCode = false, inNote = false;
  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    // 这一行是代码块的开头或结尾吗？
    //   是 → 进出代码块，这一行不加记号
    //   不是 → 往下看
    if (CODE_FENCE.test(line.text)) { inCode = !inCode; inNote = false; continue; }
    if (inCode) continue;
    // 这一行是哪一种？
    //   旁注或边注的第一行 → 加 first 记号，接下来的引用行都属于这条旁注
    //   在旁注里、以 > 开头 → 加 rest 记号
    //   别的行 → 旁注结束了，不加记号
    if (MARGIN_NOTE_START.test(line.text)) { builder.add(line.from, line.from, first); inNote = true; }
    else if (inNote && QUOTE_LINE.test(line.text)) builder.add(line.from, line.from, rest);
    else inNote = false;
  }
  return builder.finish();
}

// 输入：doc 是整篇笔记的文字
// 做什么：按正文里 [^N] 从上到下的先后，把旁注的编号重排成 1、2、3……（正文里的 [^N] 和旁注第一行 "> [!sidenote] N" 一起改）
//   只排编号是数字、正文里前面有同编号 [^N] 的旁注；编号是字（例 "> [!sidenote] 示例"）的不动
//   别处已经用掉的数字（没有旁注的脚注 [^3]、正文里找不到 [^N] 的旁注）跳过，不拿来用
//   同一个编号有两条旁注（分不清哪个 [^N] 是谁的）→ 什么也不改
//   例：笔记里只有四条旁注，正文里从上到下是 [^5]、[^6]、[^8]、[^7] → 改成 [^1]、[^2]、[^3]、[^4]；
//       旁注 "> [!sidenote] 8" 跟着它的 [^8] 改成 "> [!sidenote] 3"，"> [!sidenote] 7" 改成 "> [!sidenote] 4"
// 输出：要做的改动（[{ from, to, insert }]）；不用改 → 空的
function sidenoteRenumber(doc) {
  const text = doc.toString();
  const notes = [];
  let inCode = false;
  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    if (CODE_FENCE.test(line.text)) { inCode = !inCode; continue; }
    if (inCode) continue;
    const m = /^(\s*>\s*\[!sidenote\][+-]?\s+)(\d+)\s*$/i.exec(line.text);
    if (m) notes.push({ label: m[2], from: line.from, labelFrom: line.from + m[1].length });
  }
  const refs = [];
  for (let m, re = /\[\^(\d+)\](?!:)/g; (m = re.exec(text));) refs.push({ label: m[1], pos: m.index });
  if (new Set(notes.map((n) => n.label)).size !== notes.length) return [];
  const pairs = [];
  for (const n of notes) {
    const ref = refs.filter((r) => r.label === n.label && r.pos < n.from).pop();
    if (ref) pairs.push({ note: n, ref });
  }
  const paired = new Set(pairs.map((p) => p.ref));
  const taken = new Set(refs.filter((r) => !paired.has(r)).map((r) => r.label).concat(notes.filter((n) => !pairs.some((p) => p.note === n)).map((n) => n.label)));
  for (let m, re = /\[\^(\d+)\]:/g; (m = re.exec(text));) taken.add(m[1]);
  pairs.sort((a, b) => a.ref.pos - b.ref.pos);
  const changes = [];
  let next = 1;
  for (const p of pairs) {
    while (taken.has(String(next))) next++;
    const label = String(next++);
    if (label === p.note.label) continue;
    changes.push({ from: p.ref.pos + 2, to: p.ref.pos + 2 + p.note.label.length, insert: label });
    changes.push({ from: p.note.labelFrom, to: p.note.labelFrom + p.note.label.length, insert: label });
  }
  return changes;
}

// 输入：doc 是整篇笔记的文字，pos 是笔记里第几个字
// 输出：pos 在一条旁注或边注里 → { head: 编号那一行的行号, last: 最后一行的行号 }；不在 → null
// 例：旁注是第 7、8 行（"> [!sidenote] 1"、"> 你好"），pos 在第 8 行 → { head: 7, last: 8 }
function marginNoteAt(doc, pos) {
  const line = doc.lineAt(pos);
  if (!QUOTE_LINE.test(line.text)) return null;
  let head = line.number;
  while (!MARGIN_NOTE_START.test(doc.line(head).text)) {
    head--;
    if (head < 1 || !QUOTE_LINE.test(doc.line(head).text)) return null;
  }
  let last = head;
  while (last < doc.lines && QUOTE_LINE.test(doc.line(last + 1).text) && !MARGIN_NOTE_START.test(doc.line(last + 1).text)) last++;
  if (last < line.number) return null;
  return { head, last };
}

// 正文里的旁注引用 [^1]（后面紧跟冒号的 [^1]: 是脚注的定义，不算）
const FOOT_REF = /\[\^([^\]\s]+)\](?!:)/g;
// 只有一个图号锚点的行，例 "^fig-1"
const BLOCK_ID_LINE = /^\s*\^[A-Za-z0-9-]+\s*$/;

// 输入：view 是一个编辑器；Tufte 样式关着 → 什么记号也不加
// 做什么：屏幕上看得到的每一行：
//   只有图号锚点（"^fig-1"）、光标不在这一行 → 这一行加 class onl-tufte-blockid，样式把它藏起来
//   每个 [^1]、光标不在它上面、不在代码或公式里 → 藏掉 "[^" 和 "]"，中间的 "1" 加 class onl-tufte-ref，样式排成红色小上标
//     例："……对应的上标呼出[^1]；" → 屏幕上是"……对应的上标呼出¹；"；光标移到 [^1] 上 → 又显示 "[^1]"，可以改
// 输出：这些记号（DecorationSet）
function tufteInlineMarks(view) {
  const builder = new OnlRangeSetBuilder();
  if (!document.body.classList.contains('onl-tufte')) return builder.finish();
  const state = view.state, ranges = state.selection.ranges;
  const touched = (from, to) => ranges.some((r) => r.from <= to && r.to >= from);
  // 这个位置在代码或公式里吗：看 Obsidian 的语法树里这个位置的节点名有没有 code、math
  const inCode = (pos) => {
    if (!OnlSyntaxTree) return false;
    for (let n = OnlSyntaxTree(state).resolveInner(pos, 1); n; n = n.parent) if (/code|math/i.test(n.name)) return true;
    return false;
  };
  const hide = Decoration.replace({}), refMark = Decoration.mark({ class: 'onl-tufte-ref' }), blockLine = Decoration.line({ class: 'onl-tufte-blockid' });
  let lastLine = 0;
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = state.doc.lineAt(pos);
      pos = line.to + 1;
      if (line.number <= lastLine) continue;
      lastLine = line.number;
      if (BLOCK_ID_LINE.test(line.text)) { if (!touched(line.from, line.to)) builder.add(line.from, line.from, blockLine); continue; }
      FOOT_REF.lastIndex = 0;
      for (let m; (m = FOOT_REF.exec(line.text));) {
        const start = line.from + m.index, end = start + m[0].length;
        if (touched(start, end) || inCode(start)) continue;
        builder.add(start, start + 2, hide);
        builder.add(start + 2, end - 1, refMark);
        builder.add(end - 1, end, hide);
      }
    }
  }
  return builder.finish();
}

// 编辑器扩展：插件加载时用 registerEditorExtension 交给 Obsidian，每个编辑器里各有一份；一共两份：
//   tufteInlineMarks 那一份：正文上标和图号锚点行（笔记改了、光标动了、滚动了就重新加记号）
//   下面 OnlViewPlugin.fromClass(class {...}) 那一份：文件头说的第 1 到第 4 件事
function tufteMarginExtension() {
  const inline = OnlViewPlugin.fromClass(class {
    constructor(view) { this.marks = tufteInlineMarks(view); }
    update(u) { if (u.docChanged || u.selectionSet || u.viewportChanged || u.focusChanged) this.marks = tufteInlineMarks(u.view); }
  }, { decorations: (p) => p.marks });
  return [inline, OnlViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view;
      this.marks = marginNoteLineMarks(view.state.doc);
      // 旁注方框里的内容是 Obsidian 过一会儿才画出来的（图片也要过一会儿才有高度）→ 方框高度一变就重新排一次
      this.resizeObserver = new ResizeObserver(() => this.schedule());
      this.watched = new WeakSet();
      // 第 3 件事：在编辑器外框上听鼠标按下；第三个参数 true 表示比编辑器自己先听到，才能不让 Obsidian 把旁注换回原文
      this.onMouseDown = (e) => this.mouseDown(e);
      view.scrollDOM.addEventListener('mousedown', this.onMouseDown, true);
      // 松开鼠标后还有一次"单击"事件：页边插图里有图片，Obsidian 收到单击会把焦点拿回编辑器，输入框就关了 → 这次单击也不交给 Obsidian
      this.onClick = (e) => { if (this.marginTarget(e)) { e.preventDefault(); e.stopPropagation(); } };
      view.scrollDOM.addEventListener('click', this.onClick, true);
      this.editing = null;   // 正在改的旁注：没在改 → null；在改 → { box, callout, head, headNumber, original, back }，见 openEditor
      this.queueSplit();     // 第 4 件事：打开笔记时，已经粘在一起的旁注也分开
      this.queueRenumber();  // 第 6 件事：打开笔记时，编号按正文里 [^N] 的先后重排
      this.schedule();
    }

    // 编辑器有变化时 CodeMirror 调这里：u 里记着这次变了什么
    update(u) {
      if (u.docChanged) { this.marks = marginNoteLineMarks(u.state.doc); this.queueSplit(); this.changedAt = Date.now(); }
      // 这次改动插进了新的旁注（"在光标处插入旁注"命令、粘贴）吗？
      //   是 → 编号按正文里 [^N] 的先后重排（第 6 件事）
      //   不是（平常打字、重排编号自己的改动只换数字）→ 照常
      if (u.docChanged && u.transactions.some((tr) => { let hit = false; tr.changes.iterChanges((a, b, c, d, ins) => { if (/\[!sidenote\]/i.test(ins.toString())) hit = true; }); return hit; })) this.queueRenumber();
      if (u.docChanged || u.viewportChanged || u.geometryChanged || u.heightChanged || u.selectionSet) this.schedule();
      // 光标走进旁注了吗（只看光标，不看选了一段字的情况，免得 Ctrl+A 全选时也弹输入框）？
      //   走进了、没在用输入框、编辑器有焦点 → 等这次变化做完，换成输入框（enterNote）
      //   没有 → 照常
      const sel = u.state.selection.main;
      if ((u.selectionSet || u.docChanged) && sel.empty && !this.editing && this.view.hasFocus) {
        const note = marginNoteAt(u.state.doc, sel.head);
        if (note) {
          // 光标放在原文里哪个字旁边：编号那一行 → 0；正文 → 这一行前面的正文字数（每行去掉 "> "，行和行之间算一个换行）加上这一行里光标前面的字数
          const doc = u.state.doc, cur = doc.lineAt(sel.head);
          let caret = 0;
          if (cur.number > note.head) {
            for (let n = note.head + 1; n < cur.number; n++) caret += doc.line(n).text.replace(/^\s*>\s?/, '').length + 1;
            const prefix = (/^\s*>\s?/.exec(cur.text) || [''])[0].length;
            caret += Math.max(0, sel.head - cur.from - prefix);
          }
          // 关掉输入框后光标回到哪（见文件头第 3 件事）：
          //   这次或 0.5 秒内改过笔记（命令插入：先插字、再单独挪一次光标；在旁注下一行开头按退格）→ [^N] 后面
          //   光标原来在旁注上面 → 旁注下面一行；在下面 → 旁注上面一行
          const before = u.startState.selection.main.head;
          const back = u.docChanged || Date.now() - (this.changedAt || 0) < 500 ? 'ref' : (before < doc.line(note.head).from ? 'after' : 'before');
          const head = note.head;
          setTimeout(() => this.enterNote(head, caret, back), 0);
        }
      }
    }

    // 第 6 件事：等这次变化做完（CodeMirror 不许在 update 里再改笔记），按 sidenoteRenumber 重排编号
    queueRenumber() {
      if (this.renumberQueued) return;
      this.renumberQueued = true;
      setTimeout(() => {
        this.renumberQueued = false;
        if (this.editing) return;
        const changes = sidenoteRenumber(this.view.state.doc);
        if (changes.length) this.view.dispatch({ changes });
      }, 0);
    }

    // 第 4 件事：等这次变化做完（CodeMirror 不许在 update 里再改笔记），在粘在一起的旁注中间补空行
    queueSplit() {
      if (this.splitQueued) return;
      this.splitQueued = true;
      setTimeout(() => {
        this.splitQueued = false;
        const doc = this.view.state.doc, changes = [];
        let inCode = false, inNote = false;
        for (let i = 1; i <= doc.lines; i++) {
          const text = doc.line(i).text;
          if (CODE_FENCE.test(text)) { inCode = !inCode; inNote = false; continue; }
          if (inCode) continue;
          // 这一行是旁注的编号那一行吗？
          //   是、上一行还在别的旁注里 → 粘在一起了，这一行前面补一个空行
          //   是、上一行不在旁注里 → 照常，从这里开始一条新旁注
          //   不是 → 在旁注里、以 > 开头 → 还在这条旁注里；别的 → 旁注结束
          if (MARGIN_NOTE_START.test(text)) { if (inNote) changes.push({ from: doc.line(i).from, insert: '\n' }); inNote = true; }
          else if (!(inNote && QUOTE_LINE.test(text))) inNote = false;
        }
        if (changes.length) this.view.dispatch({ changes });
      }, 0);
    }

    // 光标走进旁注以后：head 是旁注编号那一行的行号，caret 是输入框里光标放在第几个字，back 是关掉输入框后光标回到哪（见 update）
    // 做什么：页边打开着 → 编辑器的光标挪到旁注上面一行的末尾（不在旁注里，旁注方框才画得出来）→ 等方框画好 → 在方框原地放输入框
    //   页边没打开（笔记窗口窄于 760 像素等）→ 什么也不做，照 Obsidian 原来的样子显示原文
    enterNote(head, caret, back) {
      const view = this.view;
      if (this.editing || !this.marginOn() || head > view.state.doc.lines) return;
      const line = view.state.doc.line(head);
      if (!MARGIN_NOTE_START.test(line.text)) return;
      const note = marginNoteAt(view.state.doc, line.from);
      const outside = head > 1 ? line.from - 1 : Math.min(view.state.doc.line(note.last).to + 1, view.state.doc.length);
      view.dispatch({ selection: { anchor: outside } });
      // 找编号那一行是第 head 行的旁注方框；没画出来 → null
      const find = () => {
        const block = Array.from(view.contentDOM.querySelectorAll(':scope > .cm-embed-block.cm-callout')).find((b) => {
          try { return view.state.doc.lineAt(view.posAtDOM(b)).number === head; } catch (e) { return false; }
        });
        return block ? block.querySelector(':scope > .markdown-rendered > .callout') : null;
      };
      const tryOpen = (left) => {
        if (this.editing) return;
        // 方框还没画出来（Obsidian 画方框要等一两帧）→ 下一帧再找，最多找 10 帧
        if (!find()) { if (left > 0) requestAnimationFrame(() => tryOpen(left - 1)); return; }
        // 方框在页边里的高度要先排好（第 2 件事），再放输入框
        // key 用新的空对象：和 schedule 的 key（this）不一样，才不会被紧接着的 schedule 顶掉
        view.requestMeasure({ key: {}, read: () => this.measure(), write: (shifts) => {
          this.apply(shifts);
          requestAnimationFrame(() => { const callout = find(); if (callout) this.openEditor(callout, { caret, back }); });
        } });
      };
      requestAnimationFrame(() => tryOpen(10));
    }

    destroy() {
      this.resizeObserver.disconnect();
      this.view.scrollDOM.removeEventListener('mousedown', this.onMouseDown, true);
      this.view.scrollDOM.removeEventListener('click', this.onClick, true);
      if (this.editing) this.editing.box.remove();
      this.editing = null;
    }

    // 第 2 件事：先量（read），再写 --onl-margin-shift（write）；CodeMirror 把同一个 key 的量和写攒在一起做，不会一帧做好几遍
    schedule() {
      this.view.requestMeasure({ key: this, read: () => this.measure(), write: (shifts) => this.apply(shifts) });
    }

    // 输出：[[要挪的元素列表（只有一个旁注方框）, 挪多少像素], ...]；页边没打开（--onl-margin-on 不是 1）→ 挪多少是 null（去掉 --onl-margin-shift）
    // 光标所在那条旁注的原文行也量，但不挪，只用来让后面的旁注排到它下面
    measure() {
      const view = this.view, content = view.contentDOM;
      const callouts = Array.from(content.querySelectorAll(MARGIN_CALLOUTS));
      callouts.forEach((c) => { if (!this.watched.has(c)) { this.watched.add(c); this.resizeObserver.observe(c); } });
      // 页边里要排的每一样：els 是要挪的元素，from 是它原文在笔记里从第几个字开始，label 是编号（边注是空的）
      const items = callouts.map((c) => {
        const title = c.dataset.callout === 'sidenote' ? c.querySelector('.callout-title-inner') : null;
        return { els: [c], from: view.posAtDOM(c.closest('.cm-embed-block')), label: title ? title.textContent.trim() : '' };
      });
      content.querySelectorAll(':scope > .onl-tufte-margin-first').forEach((line) => {
        const els = [line];
        while (els[els.length - 1].nextElementSibling && els[els.length - 1].nextElementSibling.classList.contains('onl-tufte-margin-line') && !els[els.length - 1].nextElementSibling.classList.contains('onl-tufte-margin-first')) els.push(els[els.length - 1].nextElementSibling);
        const from = view.posAtDOM(line);
        const m = /\[!sidenote\][+-]?\s+(\S+)/i.exec(view.state.doc.lineAt(from).text);
        items.push({ els, from, label: m ? m[1] : '', fixed: true });
      });
      if (!this.marginOn()) return items.filter((it) => !it.fixed).map((it) => [it.els, null]);
      // 正文里所有的 [^N]（后面紧跟冒号的 [^N]: 是脚注的定义，不算）：[{ label: 'N', pos: 第几个字 }]
      const refs = [];
      const text = view.state.doc.toString(), re = /\[\^([^\]\s]+)\](?!:)/g;
      for (let m; (m = re.exec(text));) refs.push({ label: m[1], pos: m.index });
      // 上下两条之间空多少：和阅读视图一样，上一条下面空 1rem、下一条自己再往下 0.3rem
      const gap = 1.3 * (parseFloat(getComputedStyle(content.ownerDocument.documentElement).fontSize) || 16);
      // 从上往下排的先后：带编号、正文里前面有同编号 [^N] 的旁注 → 按这个 [^N] 在正文里的位置；别的（边注、页边插图、图注）→ 按它原文的位置
      //   例：正文里 [^6] 在第 3 行、[^7] 在第 5 行，旁注 7 的原文却写在旁注 6 前面 → 页边还是 6 在上、7 在下
      for (const it of items) {
        it.ref = it.label ? refs.filter((r) => r.label === it.label && r.pos < it.from).pop() : null;
        it.order = it.ref ? it.ref.pos : it.from;
      }
      items.sort((a, b) => a.order - b.order || a.from - b.from);
      const shifts = [];
      let floor = -Infinity;
      for (const it of items) {
        // 没挪时的位置：现在的位置减去已经挪过的
        const moved = parseFloat(it.els[0].style.getPropertyValue('--onl-margin-shift')) || 0;
        const top = it.els[0].getBoundingClientRect().top - moved;
        const height = it.els[it.els.length - 1].getBoundingClientRect().bottom - it.els[0].getBoundingClientRect().top;
        // 原文行（fixed）挪不动，排在原来的位置，后面的旁注排到它下面
        if (it.fixed) { floor = Math.max(floor, top + height + gap); continue; }
        // 想排在哪：有同编号的 [^N] 写在这条旁注前面、而且画在屏幕上 → [^N] 那一行的顶；不然 → 原来的位置
        let want = top;
        const at = it.ref ? view.coordsAtPos(it.ref.pos, 1) : null;
        if (at) want = at.top;
        // 不能高过上一条的底再空 gap
        const target = Math.max(want, floor);
        shifts.push([it.els, target - top]);
        floor = target + height + gap;
      }
      return shifts;
    }

    // 页边打开了吗：样式在 .cm-content 上写了 --onl-margin-on: 1（Tufte 样式、旁注模块都开着，笔记窗口宽于 760 像素）
    marginOn() {
      return getComputedStyle(this.view.contentDOM).getPropertyValue('--onl-margin-on').trim() === '1';
    }

    // 第 3 件事：鼠标按下
    //   正在改一条旁注 → 先写回去、拿掉输入框（点的是别的旁注的话，再单击一次才改那一条）
    //   按的是页边里的旁注方框、页边打开着、不是链接 → 不让编辑器处理这次按下，在方框原地放输入框
    //   别的 → 照常
    mouseDown(e) {
      if (this.editing) { if (e.target === this.editing.box) return; this.closeEditor(false); return; }
      const callout = this.marginTarget(e);
      if (!callout) return;
      e.preventDefault();
      e.stopPropagation();
      this.openEditor(callout, { x: e.clientX, y: e.clientY, back: 'ref' });
    }

    // 输入：e 是鼠标事件
    // 输出：按的是页边里的旁注方框（左键、页边打开着、不是链接）→ 这个方框；别的 → null
    marginTarget(e) {
      if (e.button !== 0 || !(e.target instanceof Element)) return null;
      const callout = e.target.closest('.cm-embed-block > .markdown-rendered > .callout:is([data-callout="sidenote"], [data-callout="marginnote"], [data-callout="figure-margin"])');
      if (!callout || !this.view.contentDOM.contains(callout) || !this.marginOn() || e.target.closest('a')) return null;
      return callout;
    }

    // 输入：callout 是旁注方框；where 里是光标放哪、关掉后光标回到哪：
    //   单击打开 → { x, y: 鼠标在屏幕上的位置, back: 'ref' }
    //   光标走进旁注 → { caret: 输入框里第几个字, back: 'ref' / 'after' / 'before' }（见 update）
    // 做什么：在方框原地放一个输入框（textarea），里面是旁注正文，光标放好；方框里的正文先藏起来，编号照常显示
    openEditor(callout, where) {
      if (this.editing || !callout.isConnected) return;
      const view = this.view, doc = view.state.doc;
      // 旁注在笔记里的哪几行：head 是编号那一行（"> [!sidenote] 3"），下面以 > 开头的行都是正文
      const head = doc.lineAt(view.posAtDOM(callout.closest('.cm-embed-block')));
      if (!MARGIN_NOTE_START.test(head.text)) return;
      const body = [];
      for (let n = head.number + 1; n <= doc.lines && QUOTE_LINE.test(doc.line(n).text); n++) body.push(doc.line(n).text.replace(/^\s*>\s?/, ''));
      const original = body.join('\n');
      // 光标放哪：
      //   给了 caret → 就放在第 caret 个字
      //   单击打开 → 先算点的位置前面画出来的正文有几个字，再在原文里往后数同样的字（原文里多出来的 **、[[ 这类记号跳过去）
      let caret = where.caret != null ? Math.min(where.caret, original.length) : original.length;
      const content = callout.querySelector('.callout-content');
      const cp = where.caret == null && content && document.caretPositionFromPoint ? document.caretPositionFromPoint(where.x, where.y) : null;
      if (cp && content.contains(cp.offsetNode)) {
        const r = document.createRange();
        r.setStart(content, 0);
        r.setEnd(cp.offsetNode, cp.offset);
        const shown = r.toString().replace(/\s+/g, '');
        let i = 0;
        for (let j = 0; j < shown.length && i < original.length; i++) if (original[i] === shown[j]) j++;
        caret = i;
      }
      // 输入框放在方框原地：位置按编辑器外框（cm-scroller）算，跟着正文一起滚动；字体、字号、颜色和方框一样
      // 第一行往右缩进到编号后面（text-indent），编号还在左上角
      const scroller = view.scrollDOM, sr = scroller.getBoundingClientRect(), cr = callout.getBoundingClientRect(), cs = getComputedStyle(callout);
      const title = callout.dataset.callout === 'sidenote' ? callout.querySelector('.callout-title') : null;
      const indent = title && title.offsetWidth ? title.getBoundingClientRect().right - cr.left + parseFloat(getComputedStyle(title).marginRight || '0') : 0;
      const box = document.createElement('textarea');
      box.className = 'onl-tufte-margin-editor';
      box.value = original;
      Object.assign(box.style, {
        left: `${cr.left - sr.left + scroller.scrollLeft}px`, top: `${cr.top - sr.top + scroller.scrollTop}px`, width: `${cr.width}px`,
        fontFamily: cs.fontFamily, fontSize: cs.fontSize, lineHeight: cs.lineHeight, color: cs.color, textIndent: `${indent}px`,
      });
      scroller.appendChild(box);
      if (content) content.style.visibility = 'hidden';
      // 输入框的高度跟着字数变：每次打字都按内容重新算
      const fit = () => { box.style.height = 'auto'; box.style.height = `${box.scrollHeight}px`; };
      fit();
      box.addEventListener('input', fit);
      box.addEventListener('blur', () => this.closeEditor(false));
      // 按键：Esc → 写回、拿掉输入框；输入框已经空了还按退格 → 拿掉输入框，整条旁注删掉（closeEditor 看到是空的就删）；别的键 → 照常打字
      //   这两种关掉以后，编辑器的光标挪到 back 说的地方（closeEditor 的 moveCursor 是 true）
      box.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' || (e.key === 'Backspace' && box.value === '')) { e.preventDefault(); this.closeEditor(true); }
      });
      box.focus();
      box.setSelectionRange(caret, caret);
      this.editing = { box, callout, head: head.text, headNumber: head.number, original, back: where.back };
    }

    // 输入：moveCursor —— 按 Esc 或退格关掉的是 true（关掉后编辑器的光标挪到 back 说的地方、编辑器拿回焦点）；点别处关掉的是 false（不挪）
    // 做什么：拿掉输入框，再看输入框里的字（编辑器的撤销能撤回下面的改动）：
    //   编号那一行在改的时候被别处改掉了（对不上了）→ 什么也不写，免得写错地方
    //   全是空白 → 整条旁注删掉：编号那一行和正文那几行；带编号的旁注，正文里和它对齐的那个 [^N] 也删掉
    //   和打开时一样 → 什么也不写
    //   改过了 → 每行加回 "> "，换掉笔记里旁注正文那几行
    closeEditor(moveCursor) {
      const ed = this.editing;
      if (!ed) return;
      this.editing = null;
      ed.box.remove();
      const content = ed.callout.querySelector('.callout-content');
      if (content) content.style.visibility = '';
      const view = this.view, text = ed.box.value, doc = view.state.doc;
      if (ed.headNumber > doc.lines) return;
      const head = doc.line(ed.headNumber);
      if (head.text !== ed.head) return;
      let last = head.number;
      while (last < doc.lines && QUOTE_LINE.test(doc.line(last + 1).text) && !MARGIN_NOTE_START.test(doc.line(last + 1).text)) last++;
      // 和这条旁注对齐的 [^N]：写在这条旁注前面、离它最近的那个（和第 2 件事找的是同一个）；后面紧跟冒号的 [^N]: 不算；边注、找不到 → -1
      let refAt = -1, mark = '';
      const m = /\[!sidenote\][+-]?\s+(\S+)/i.exec(head.text);
      if (m) {
        mark = `[^${m[1]}]`;
        const before = doc.sliceString(0, head.from);
        refAt = before.lastIndexOf(mark);
        while (refAt >= 0 && before[refAt + mark.length] === ':') refAt = before.lastIndexOf(mark, refAt - 1);
      }
      let changes = [];
      if (!text.trim()) {
        // 删哪几段字：旁注的所有行，再加上换行和空行，删完旁注原来的地方不会多出空行
        //   旁注前一行是正文（插入旁注的命令就是这样写的：紧挨在段落下面）→ 连同它前面那个换行
        //   旁注前一行是空行、或者旁注就是笔记第一行 → 连同它后面那个换行；它后面一行也是空行 → 这一行空行也删掉
        //   例：列表最后一条、空行、旁注两行、空行、"后面一段正文" → 删完是 列表最后一条、空行、"后面一段正文"
        //   例：段落、旁注两行、空行、下一段 → 删完是 段落、空行、下一段
        const prevBlank = head.number === 1 || !doc.line(head.number - 1).text.trim();
        if (!prevBlank) changes.push({ from: head.from - 1, to: doc.line(last).to });
        else {
          const next = last < doc.lines && !doc.line(last + 1).text.trim() ? last + 1 : last;
          changes.push({ from: head.from, to: Math.min(doc.line(next).to + 1, doc.length) });
        }
        if (refAt >= 0) changes.unshift({ from: refAt, to: refAt + mark.length });
        this.queueRenumber();   // 删掉一条以后，后面的编号往前补（第 6 件事）
      } else if (text !== ed.original) {
        changes.push({ from: head.to, to: doc.line(last).to, insert: '\n' + text.split('\n').map((l) => `> ${l}`).join('\n') });
      }
      if (!moveCursor) { if (changes.length) view.dispatch({ changes }); return; }
      // 光标回到哪（先在改之前的笔记里找好位置，再跟着这次改动换算到改之后的笔记里）：
      //   back 是 'ref'、找得到 [^N] → [^N] 后面；[^N] 这次也删了 → 删掉的地方
      //   back 是 'before' → 旁注上面一行的末尾
      //   别的（'after'、找不到 [^N]）→ 旁注下面一行的开头；旁注是笔记最后几行 → 笔记末尾
      let target;
      if (ed.back === 'ref' && refAt >= 0) target = refAt + mark.length;
      else if (ed.back === 'before' && head.number > 1) target = head.from - 1;
      else target = last < doc.lines ? doc.line(last + 1).from : doc.length;
      const set = view.state.changes(changes);
      view.dispatch({ changes: set, selection: { anchor: set.mapPos(target, 1) } });
      view.focus();
    }

    apply(shifts) {
      for (const [els, shift] of shifts) for (const el of els) {
        const now = el.style.getPropertyValue('--onl-margin-shift');
        if (shift === null) { if (now) el.style.removeProperty('--onl-margin-shift'); }
        else if (now !== `${shift}px`) el.style.setProperty('--onl-margin-shift', `${shift}px`);
      }
    }
  }, { decorations: (p) => p.marks })];
}

// ---------- 新 PDF 阅读器（PDFium 引擎）----------
// 和 Obsidian 自带的 PDF 阅读器（pdf.js）并存：PDF 工具栏上点"新阅读器"按钮，这个窗口换成它；它的工具栏上点最右边的按钮换回去
// 画页面的是 PDFium（Chrome 里画 PDF 的那个引擎），在单独的线程里画（插件目录下的 pdfium-worker.js、pdfium.wasm，见那个文件开头）
// 为什么顺：
//   滚动、拖动的时候，Obsidian 页面这边只挪位置，不画图；画图在另一个线程里，不会把拖动卡住
//   每页先铺一张小图（宽 300 像素，整页模糊但马上有），再按屏幕上看得见的地方切成 512×512 的小块画清楚，不画整页大图
// 页面怎么摆：
//   k = 每个 PDF 点在屏幕上占几个 CSS 像素（缩放比例 = k × 72 ÷ 96，例 k = 1.333 就是 100%）
//   每页宽 = 页宽（点）× k，页和页之间空 PV_GAP，四周留 PV_PAD；所有页水平居中
// 例：打开一份 A4（595×842 点）PDF，窗口内容宽 900 → 适合宽度 k = (900 − 32 − 12) ÷ 595 ≈ 1.44（108%）
const PDFIUM_VIEW = 'onenote-pdfium';
// 拖动、放大、滚动停下多少毫秒以后，才做别的事（记住页码、右边笔记跟着换、目录跟页、存设置、手形工具时铺文字层），见 PdfiumView.busyEnd
const PV_QUIET_MS = 5000;
const PV_TILE = 512; // 一块多大（CSS 像素）
const PV_GAP = 12;   // 页和页之间空多少（CSS 像素）
const PV_PAD = 16;   // 四周留多少（CSS 像素）
const PV_THUMB = 300; // 每页先铺的小图宽多少（设备像素）

class PdfiumView extends FileView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.worker = null;
    this.pages = [];        // 每页 { w, h }（点）
    this.tops = [];         // 每页顶边在整个文档里的位置（CSS 像素）
    this.pageEls = [];      // 每页的 div（class 是 page，data-page-number 从 1 数，和原来的 PDF 阅读器一样，划重点、摘录的代码认这个）
    this.k = 0;             // 见上面的 k；0 表示还没摆过
    this.fit = true;        // true = 跟着窗口宽度（适合宽度）；你缩放过以后是 false
    this.tiles = new Map(); // 已经贴上的块：key → canvas；key 是 "页:设备比例:列:行"
    this.stale = new Set(); // 缩放前画的块：按新比例拉大或缩小后先留着（比小图清楚），新比例的块都画好（引擎回 idle）后拿掉
    this.thumbs = new Map(); // 已经铺上的小图：页 → canvas
    this.gen = 0;           // 最近一批发给引擎的编号
    this.raf = 0;
    this.curPage = 0;       // 屏幕中间是第几页（从 0 数）
    this.pdfDoc = null;     // 同一份 PDF 用 pdf.js 打开的文档：只用来取文字（文字层）和书签，不画图
    this.texts = new Map(); // 已经铺好文字层的页：页 → pdf.js 的 TextLayer
    this.textBusy = false;  // 正在铺某一页的文字层
    this.pending = null;    // PDF 还没打开好时收到的跳转（setEphemeralState 的 subpath），打开好以后再跳
    this.scrollAt = 0;      // 最后一次滚动的时间：滚动停下 0.25 秒才铺文字层
    this.bus = this.makeBus();
    this.facade = this.makeFacade();
    // 和原来的 PDF 阅读器一样的入口（leaf.view.viewer.child.pdfViewer…）：插件里跟页、记住位置、摘录这些代码按这个找阅读器
    const view = this;
    this.viewer = {
      child: {
        get file() { return view.file; },
        pdfViewer: { get pdfViewer() { return view.facade; }, eventBus: this.bus, get pdfDocument() { return view.facade.pdfDocument; } },
        getTextSelectionRangeStr: (pageEl) => this.selectionRangeStr(pageEl),
        getPageLinkAlias: (page) => this.plugin.pdfPageAlias(this.file, page),
        getMarkdownLink: (subpath, alias, embed) => {
          const r = this.app.fileManager.generateMarkdownLink(this.file, '', subpath, alias);
          return embed ? '!' + r : r;
        },
      },
    };
  }
  getViewType() { return PDFIUM_VIEW; }
  getDisplayText() { return this.file ? this.file.basename : 'PDF'; }
  getIcon() { return 'file-text'; }
  canAcceptExtension(ext) { return ext === 'pdf'; }

  // 一个很小的事件中心，用法和 pdf.js 的 eventBus 一样：on(名字, 函数)、off(名字, 函数)；这里用 emit(名字, 内容) 发
  // 发哪些：pagechanging（屏幕中间换了一页，内容 { pageNumber }）、scalechanging / scalechange（缩放了，内容 { scale }）、
  //   textlayerrendered（某一页的文字层铺好了，内容 { pageNumber }；插件收到后在这一页画划重点）
  makeBus() {
    const map = new Map();
    return {
      on: (name, fn) => { if (!map.has(name)) map.set(name, new Set()); map.get(name).add(fn); },
      off: (name, fn) => { if (map.has(name)) map.get(name).delete(fn); },
      emit: (name, data) => { for (const fn of [...(map.get(name) || [])]) { try { fn(data); } catch (e) { console.warn('[onenote-layout] 新阅读器事件', name, e); } } },
    };
  }

  // 和 pdf.js 的 pdfViewer 一样用法的一个对象（plugin.pdfViewerOf 返回它）：
  //   currentPageNumber 第几页（从 1 数，可读可写，写 = 翻到那一页）；pagesCount 一共几页
  //   currentScaleValue 缩放：'page-width'（适合宽度）或比例的数字字符串（'1.5' = 150%），可读可写；currentScale 比例数字
  //   pdfDocument：PDF 打开好以后是 pdf.js 的文档（取书签用），没打开好是 null
  //   scrollPageIntoView({ pageNumber }) 翻到那一页；container 阅读区（能滚的那个 div）
  // 例：插件"记住上次读到哪"存的是 { page: 12, scale: '1.5' }，重新打开时写 currentScaleValue = '1.5'、currentPageNumber = 12
  makeFacade() {
    const v = this;
    const stub = { getOutline: async () => [], getDestination: async () => null, getPageIndex: async () => 0 };
    return {
      get pdfDocument() { return v.pages.length ? (v.pdfDoc || (v.pdfDocFailed ? stub : null)) : null; },
      get pagesCount() { return v.pages.length; },
      get currentPageNumber() { return v.curPage + 1; },
      set currentPageNumber(n) { v.goToPage(Number(n) - 1); },
      scrollPageIntoView(o) { if (o && o.pageNumber) v.goToPage(o.pageNumber - 1); },
      updateCurrentPageNumber() {},
      get currentScale() { return v.k * 72 / 96; },
      get currentScaleValue() { return v.fit ? 'page-width' : String(+(v.k * 72 / 96).toFixed(4)); },
      set currentScaleValue(val) {
        if (val === 'page-width' || val === 'auto' || val === 'page-fit') { v.fit = true; v.setK(v.fitK()); return; }
        const s = parseFloat(val);
        if (s > 0) { v.fit = false; v.setK(s * 96 / 72); }
      },
      updateScale(o) {
        if (!o) return;
        if (o.scale) v.zoomTo(o.scale * 96 / 72, o.origin);
        else if (o.steps) v.zoomTo(v.targetK() * Math.pow(1.1, o.steps), o.origin);
      },
      get container() { return v.scroller; },
    };
  }

  // 打开 file：搭工具栏和阅读区 → 启动引擎线程 → 把 PDF 内容交给它 → 收到每页大小后摆页面
  //   同时用 pdf.js 再打开一次同一份 PDF（不画图，只取文字和书签）
  async onLoadFile(file) {
    this.stopWorker();
    this.contentEl.empty();
    this.contentEl.addClass('onl-pv');
    this.buildBar();
    this.scroller = this.contentEl.createDiv({ cls: 'onl-pv-scroll', attr: { tabindex: '0' } });
    this.docEl = this.scroller.createDiv('onl-pv-doc');
    this.bindInput();
    this.applyTool();
    // 引擎线程从插件那里拿（有备用的直接给，不用等启动），同时读 PDF 文件
    const [worker, data] = await Promise.all([this.plugin.takePdfWorker(), this.app.vault.readBinary(file)]);
    if (!worker) { new Notice('新阅读器少了文件：插件目录里要有 pdfium-worker.js 和 pdfium.wasm（在插件的 zip 里）', 10000); return; }
    if (this.file !== file) { this.plugin.returnPdfWorker(worker); return; } // 等的时候已经换了别的文件
    this.worker = worker;
    // 这份 PDF 的编号：线程回来的消息带着它，对不上的（线程上一份 PDF 的旧消息）不要
    this.docId = this.plugin._pdfDocSeq = (this.plugin._pdfDocSeq || 0) + 1;
    worker.onmessage = (e) => this.onWorker(e.data);
    this.loadText(data.slice(0), file);
    worker.postMessage({ cmd: 'open', id: this.docId, data }, [data]);
  }

  async onUnloadFile() { this.stopWorker(); }
  async onClose() { this.stopWorker(); if (this.ro) this.ro.disconnect(); }

  stopWorker() {
    if (this.worker) this.plugin.returnPdfWorker(this.worker); // 线程还给插件留着备用（关掉这份 PDF，引擎和字体不用重装）
    this.worker = null;
    this.docId = 0;
    if (this.pdfDoc) { try { this.pdfDoc.destroy(); } catch (e) { /* 已经关了 */ } }
    this.pdfDoc = null;
    this.pdfDocFailed = false;
    this.tiles.clear();
    this.thumbs.clear();
    this.texts.clear();
    this.pages = [];
    this.pageEls = [];
    this.k = 0;
    this.fit = true;
    this.lastSig = '';
  }

  // 用 Obsidian 自带的 pdf.js 打开同一份 PDF，只取文字（文字层）和书签
  //   pdf.js 读文字在它自己的线程里，不占页面
  //   打不开（比如 Obsidian 太老、没有 loadPdfJs）→ 不能选字、划重点，翻页、缩放照常
  async loadText(data, file) {
    try {
      const lib = await loadPdfJs();
      // cMapUrl、standardFontDataUrl：和 Obsidian 自带阅读器用的同一套（Obsidian 安装目录里的 /lib/pdfjs/…）；
      //   不给的话，用中文字体的 PDF 读不出字（例：宋体写的论文，文字层是空的，选不了字）
      const doc = await lib.getDocument({
        data: new Uint8Array(data),
        cMapUrl: '/lib/pdfjs/cmaps/', cMapPacked: true,
        standardFontDataUrl: '/lib/pdfjs/standard_fonts/',
      }).promise;
      if (this.file !== file) { doc.destroy(); return; }
      this.pdfLib = lib;
      this.pdfDoc = doc;
      this.textSoon();
    } catch (e) {
      console.warn('[onenote-layout] 新阅读器：pdf.js 打不开这份 PDF，不能选字', e);
      this.pdfDocFailed = true;
    }
  }

  onWorker(m) {
    if (!m || m.doc !== this.docId) { if (m && m.bitmap) m.bitmap.close(); return; } // 线程上一份 PDF 的旧消息：不要
    if (m.cmd === 'opened') this.onOpened(m.pages);
    else if (m.cmd === 'tile') this.placeTile(m);
    else if (m.cmd === 'idle') { if (m.gen === this.gen) this.dropStale(); }
    else if (m.cmd === 'error') new Notice(`新阅读器：${m.message}`);
  }

  // 引擎读出了每页大小：建好每页的 div（只建一次，缩放时只改大小），按适合宽度摆好，再处理等着的跳转
  onOpened(pages) {
    this.pages = pages;
    this.docEl.empty();
    this.pageEls = pages.map((p, i) => {
      const el = this.docEl.createDiv('page onl-pv-page');
      el.dataset.pageNumber = String(i + 1);
      el.createDiv('onl-pv-tiles');
      return el;
    });
    this.layout(this.fitK());
    this.drawNotes();
    if (this.pending) { const p = this.pending; this.pending = null; this.applySubpath(p); }
    else this.restorePos();
    this.plugin.watchPdfPages(this.leaf);
    this.plugin.hookPdfViews();
  }

  // 工具栏：页码框 / 总页数、选字、手形、荧光笔、缩小、比例、放大、适合宽度、（这本书有配套笔记本时）显示笔记本、（有中文/对照两份时）切换
  buildBar() {
    const bar = this.contentEl.createDiv('onl-pv-bar');
    this.pageInput = bar.createEl('input', { cls: 'onl-pv-pagein', attr: { type: 'text', value: '1' } });
    this.pageTotal = bar.createSpan({ cls: 'onl-pv-total', text: '/ 0' });
    this.pageInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const n = parseInt(this.pageInput.value, 10);
      if (n >= 1 && n <= this.pages.length) this.goToPage(n - 1);
      this.scroller.focus();
    });
    const btn = (icon, label, fn) => {
      const b = bar.createDiv({ cls: 'clickable-icon', attr: { 'aria-label': label } });
      setIcon(b, icon);
      b.onclick = fn;
      return b;
    };
    bar.createDiv('onl-pv-sep');
    this.selBtn = btn('mouse-pointer-2', '选字（按住空格可以拖动页面）', () => this.setTool('select'));
    this.handBtn = btn('hand', '拖动页面，滚轮放大缩小', () => this.setTool('hand'));
    // 荧光笔：选中的字松开鼠标就高亮（颜色是 settings.hlColor）；荧光笔已经选中时再点一下 → 弹出颜色菜单
    this.markBtn = btn('highlighter', '荧光笔：选中即高亮（再点一下换颜色）', (e) => {
      if (this.plugin.settings.pvTool !== 'marker') { this.setTool('marker'); return; }
      const m = new Menu();
      for (const [c, name] of Object.entries(HL_COLOR_NAMES)) m.addItem((i) => {
        i.setTitle(name).setChecked(c === this.plugin.settings.hlColor).onClick(() => { this.plugin.settings.hlColor = c; this.plugin.saveSoon(); this.setTool('marker'); });
        const dot = i.dom.querySelector('.menu-item-icon');
        if (dot) dot.innerHTML = `<span class="onl-menu-dot" style="background:${hlSolid(c)}"></span>`;
      });
      m.showAtMouseEvent(e);
    });
    bar.createDiv('onl-pv-sep');
    btn('minus', '缩小', () => this.zoomTo(this.targetK() / 1.15));
    this.zoomLabel = bar.createSpan({ cls: 'onl-pv-zoom', text: '' });
    btn('plus', '放大', () => this.zoomTo(this.targetK() * 1.15));
    btn('move-horizontal', '适合宽度', () => { this.fit = true; this.setK(this.fitK()); });
    // 读书用的两个按钮（和原来的阅读器工具栏上的一样）：只在这本书有配套笔记本 / 有中文和对照两份时有
    const nb = this.file ? this.plugin.notebookOf(this.file.parent) : null;
    const ol = nb ? this.plugin.outlineOf(nb) : null;
    if (ol) {
      bar.createDiv('onl-pv-sep');
      const nbBtn = btn('notebook-pen', '显示/隐藏这本书的笔记本', () => { this.plugin.toggleBookNote(this.leaf); nbBtn.toggleClass('is-active', !!this.plugin.settings.showBookNote); });
      nbBtn.toggleClass('is-active', !!this.plugin.settings.showBookNote);
      if (ol.dualPdf && ol.zhPdf) btn('refresh-cw', '切换：中文 / 中英对照（保持页码和比例）', () => this.plugin.togglePdfLang(this.leaf));
    }
  }

  // 鼠标左键按下去做什么：settings.pvTool（'select' 选字 / 'hand' 拖动 / 'marker' 荧光笔，默认 'hand'），所有窗口共用
  setTool(t) {
    this.plugin.settings.pvTool = t;
    this.plugin.saveSoon();
    for (const l of this.app.workspace.getLeavesOfType(PDFIUM_VIEW)) if (l.view.applyTool) l.view.applyTool();
  }

  applyTool() {
    if (this.plugin.settings.pvTool === 'note') this.plugin.settings.pvTool = 'hand'; // 以前的版本有过"注释"工具，现在改成右键添加便笺
    const tool = this.plugin.settings.pvTool || 'hand';
    const color = this.plugin.settings.hlColor || 'yellow';
    if (this.selBtn) {
      this.selBtn.toggleClass('is-active', tool === 'select');
      this.handBtn.toggleClass('is-active', tool === 'hand');
      this.markBtn.toggleClass('is-active', tool === 'marker');
      this.markBtn.style.color = hlSolid(color); // 荧光笔按钮的图标是现在的颜色
    }
    if (this.scroller) {
      this.scroller.toggleClass('is-hand', tool === 'hand');
      this.scroller.toggleClass('is-marker', tool === 'marker');
      this.scroller.style.setProperty('--onl-marker', HL_COLORS[color] || HL_COLORS.yellow); // 荧光笔拖选时，选区就是这个颜色
    }
  }

  // 鼠标、键盘：
  //   拖动页面：手形工具时按住左键拖；选字工具时按住空格再按左键拖，或者按住滚轮（中键）拖
  //     拖动 = 直接改阅读区的滚动位置，页面跟着手走
  //   选字工具时按住左键拖 → 选中文字（浏览器自己的选字）
  //   滚轮 → 浏览器自己滚（不经过这里的代码，最顺）；Ctrl + 滚轮 → 以鼠标为中心放大缩小
  //   ← → → 上一页、下一页；窗口大小变了、还在"适合宽度" → 重新按宽度摆
  bindInput() {
    const sc = this.scroller;
    // 滚动（拖动、滚轮、拖滚动条都算）→ 记下时间、画清楚的图块；别的事等停下 5 秒（busyStart / busyEnd）
    //   只有你自己滚的才算"操作"、重新数 5 秒：滚动前 1 秒内在这里转过滚轮、按过键、按过鼠标（拖滚动条）
    //   程序自己改的滚动位置（窗口变宽重新排版、跳到某一页、恢复上次看的位置）不算，不然会一直算成"忙"，设置存不下来、页面不重画
    const userInput = () => { this.userInputAt = performance.now(); };
    sc.addEventListener('wheel', userInput, { passive: true, capture: true });
    sc.addEventListener('keydown', userInput, true);
    sc.addEventListener('pointerdown', userInput, true);
    sc.addEventListener('scroll', () => {
      this.scrollAt = performance.now();
      this.savePosSoon();
      this.updateSoon();
      if (!this.grabbing && !this.zg && performance.now() - (this.userInputAt || 0) < 1000) this.plugin.pvTouch();
      this.textSoon();
    }, { passive: true });
    let grab = null, space = false;
    // 拖动页面时不让浏览器开始选字：选字是从 mousedown 开始的（pointerdown 上拦不住），所以 mousedown 也拦一下
    sc.addEventListener('mousedown', (e) => {
      if (e.target.closest && e.target.closest('.onl-pv-note')) return; // 便笺上按下去：让文字框能点进去打字，不当成拖页面
      const hand = (this.plugin.settings.pvTool || 'hand') === 'hand';
      if (e.button === 1 || (e.button === 0 && (hand || space))) e.preventDefault();
    }, true);
    // 拖动页面：按住以后，鼠标每动一下马上改滚动位置
    //   听 pointerrawupdate（鼠标一动就送到；pointermove 要等到下一帧开始才送，会慢一帧）；没有 pointerrawupdate 的老版本听 pointermove
    //   拖动期间 plugin.pvGrabbing 为 true：插件因为"这个窗口变成当前窗口"要做的重画（标签栏、目录）推迟到松手以后，不和拖动抢时间
    const moveEv = 'onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove';
    //   鼠标每报一次位置只记下来；每一帧（屏幕刷新前）按最新的位置改一次滚动位置
    //   例：鼠标一秒报 1000 次位置、屏幕一秒刷新 60 次 → 一秒只改 60 次滚动位置，每次都是刷新前最新的位置
    let mx = 0, my = 0, moveRaf = 0;
    const applyMove = () => {
      moveRaf = 0;
      if (!grab) return;
      sc.scrollLeft = grab.left - (mx - grab.x);
      sc.scrollTop = grab.top - (my - grab.y);
    };
    const onMove = (e) => {
      if (!grab || e.pointerId !== grab.id) return;
      mx = e.clientX; my = e.clientY;
      if (!moveRaf) moveRaf = requestAnimationFrame(applyMove);
    };
    sc.addEventListener('pointerdown', (e) => {
      const hand = (this.plugin.settings.pvTool || 'hand') === 'hand';
      const pan = e.button === 1 || (e.button === 0 && (hand || space));
      if (!pan) return;
      window.getSelection().removeAllRanges();
      grab = { id: e.pointerId, x: e.clientX, y: e.clientY, left: sc.scrollLeft, top: sc.scrollTop };
      this.grabbing = true;
      this.busyStart();
      sc.setPointerCapture(e.pointerId);
      sc.addClass('is-grabbing');
      sc.focus({ preventScroll: true });
      window.addEventListener(moveEv, onMove, true);
      e.preventDefault();
    });
    const end = (e) => {
      if (!grab || e.pointerId !== grab.id) return;
      if (moveRaf) { cancelAnimationFrame(moveRaf); applyMove(); }
      grab = null;
      this.grabbing = false;
      window.removeEventListener(moveEv, onMove, true);
      sc.removeClass('is-grabbing');
      this.busyEnd();
    };
    sc.addEventListener('pointerup', end);
    // 选字工具或荧光笔、停下 0.6 秒以后，鼠标在页面上移动（没按着）→ 要划字了，推迟的事和文字层马上做（见 busyRelease）
    sc.addEventListener('pointermove', (e) => {
      if (e.buttons || !this.plugin.pvGrabbing || this.grabbing || this.zg) return;
      if ((this.plugin.settings.pvTool || 'hand') === 'hand' || space) return;
      if (performance.now() - this.scrollAt < 600) return;
      this.busyRelease();
    });
    // 荧光笔：选字松开鼠标 → 选中了字就按现在的颜色加成单独的高亮（见 plugin.addHighlight），选区清掉
    sc.addEventListener('mouseup', (e) => {
      if (e.button !== 0 || this.plugin.settings.pvTool !== 'marker' || space) return;
      if (performance.now() - (this.pickDoneAt || 0) < 500) return; // 刚用自己算的选区选完（bindPick 松手时已经加了高亮）
      setTimeout(() => {
        const info = this.plugin.pdfSelection();
        if (info && info.view === this) this.plugin.addHighlight(info, this.plugin.settings.hlColor || 'yellow');
      }, 0);
    });
    sc.addEventListener('pointercancel', end);
    this.bindPick(() => space);
    // ⌘C：选中的是 PDF 里的字 → 按字在页面上的位置拼回原来的句子（一句话折到下一行不再断开），见 pvSelectedText
    sc.addEventListener('copy', (e) => {
      if (e.target.closest && e.target.closest('.onl-pv-note')) return;
      const sel = document.getSelection();
      if (!sel || !sel.rangeCount || sel.isCollapsed || !sel.getRangeAt(0).intersectsNode(this.docEl)) return;
      const text = pvSelectedText(sel.getRangeAt(0), this.docEl);
      if (!text) return;
      e.clipboardData.setData('text/plain', text);
      e.preventDefault();
    });
    // 按住时鼠标被别的东西抢走（例：拖动中弹出了窗口）→ 也算松手，免得一直当成在拖、该做的事一直不做
    sc.addEventListener('lostpointercapture', end);
    // 滚轮：手形工具时 → 以鼠标为中心放大缩小（往上滚放大），滚轮转一格（滚动量约 100）约 10%；选字工具时 → 照常上下滚
    //   Ctrl + 滚轮：两种工具都是放大缩小
    sc.addEventListener('wheel', (e) => {
      const hand = (this.plugin.settings.pvTool || 'hand') === 'hand';
      if (!e.ctrlKey && !hand) return;
      e.preventDefault();
      const r = sc.getBoundingClientRect();
      this.zoomTo(this.targetK() * Math.exp(-e.deltaY * (e.ctrlKey ? 0.002 : 0.001)), [e.clientX - r.left, e.clientY - r.top]);
    }, { passive: false });
    sc.addEventListener('keydown', (e) => {
      if (e.target.closest && e.target.closest('.onl-pv-note')) return; // 在便笺里打字：空格、方向键都是打字用的，不翻页、不拖动
      if (e.key === ' ' && !space) { space = true; sc.addClass('is-space'); e.preventDefault(); }
      else if (e.key === 'ArrowLeft') { this.goToPage(this.curPage - 1); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { this.goToPage(this.curPage + 1); e.preventDefault(); }
    });
    sc.addEventListener('keyup', (e) => { if (e.key === ' ') { space = false; sc.removeClass('is-space'); e.preventDefault(); } });
    sc.addEventListener('blur', () => { space = false; sc.removeClass('is-space'); });
    this.bindNotes();
    // 选区自己画（浏览器自己的选区在文字层上是一段一段高矮不一的块，还会叠在一起；这里改成每行一块，和高亮一样整齐）
    //   选区变了 → 画；荧光笔模式时颜色是荧光笔的颜色，别的时候是蓝色
    this.registerDomEvent(document, 'selectionchange', () => this.drawSelSoon());
    if (this.ro) this.ro.disconnect(); // 换了文件会重搭阅读区：旧阅读区的监听先停掉
    this.ro = new ResizeObserver(() => { if (this.fit && this.pages.length) this.setK(this.fitK()); else this.updateSoon(); });
    this.ro.observe(sc);
  }

  // 选字、荧光笔时按住左键拖：不用浏览器自己的拖选，自己算选区
  //   浏览器自己的：只有按在字上才开始选；按在两行中间、页边空白处 → 选不上，或者一下子选到页尾
  //   这里：按下去的地方 → 离它最近的那个字（先找同一行，再找上下最近的一行）；拖的时候每一帧把选区的另一头放到鼠标最近的那个字
  //   鼠标拖到阅读区上下边 40 像素以内 → 自动往那边滚，越靠边滚得越快
  //   双击选词、三击选一行：照常交给浏览器
  //   这一页的文字层还没铺好 → 马上开始铺，这一次照常交给浏览器
  // 松开：荧光笔 → 选中的字加成高亮；选字 → 出"摘录"按钮（和浏览器自己选完一样）
  bindPick(spaceDown) {
    const sc = this.scroller;
    let pick = null, raf = 0;
    // 上一次按下的时间和位置：0.5 秒内在 5 像素以内又按一下 = 双击（三击）→ 交给浏览器选词、选一行（PointerEvent 的 detail 一直是 0，不能用它判断）
    let lastDown = { t: 0, x: 0, y: 0 };
    const step = () => {
      raf = 0;
      if (!pick) return;
      // 靠近上下边：自动滚
      const r = sc.getBoundingClientRect();
      let dy = 0;
      if (pick.y < r.top + 40) dy = -Math.ceil((r.top + 40 - pick.y) / 3);
      else if (pick.y > r.bottom - 40) dy = Math.ceil((pick.y - (r.bottom - 40)) / 3);
      if (dy) sc.scrollTop += dy;
      const c = this.caretAt(pick.x, Math.max(r.top + 1, Math.min(r.bottom - 1, pick.y)));
      if (c) document.getSelection().setBaseAndExtent(pick.a.node, pick.a.off, c.node, c.off);
      if (dy) raf = requestAnimationFrame(step);
    };
    sc.addEventListener('pointerdown', (e) => {
      const tool = this.plugin.settings.pvTool || 'hand';
      if (e.button !== 0 || tool === 'hand' || spaceDown()) return;
      const now = performance.now(), again = now - lastDown.t < 500 && Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) < 5;
      lastDown = { t: now, x: e.clientX, y: e.clientY };
      if (again) return;
      if (e.target.closest && (e.target.closest('.onl-pv-note') || !e.target.closest('.onl-pv-page'))) return;
      const a = this.caretAt(e.clientX, e.clientY);
      if (!a) { this.busyRelease(); this.textSoon(0); return; }
      e.preventDefault();
      sc.focus({ preventScroll: true });
      this.plugin.hideExcerptButton();
      pick = { id: e.pointerId, a, x: e.clientX, y: e.clientY };
      sc.setPointerCapture(e.pointerId);
      document.getSelection().setBaseAndExtent(a.node, a.off, a.node, a.off);
    });
    sc.addEventListener('pointermove', (e) => {
      if (!pick || e.pointerId !== pick.id) return;
      pick.x = e.clientX; pick.y = e.clientY;
      if (!raf) raf = requestAnimationFrame(step);
    });
    const done = (e) => {
      if (!pick || e.pointerId !== pick.id) return;
      pick = null;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      this.pickDoneAt = performance.now();
      if (this.plugin.settings.pvTool === 'marker') {
        const info = this.plugin.pdfSelection();
        if (info && info.view === this) this.plugin.addHighlight(info, this.plugin.settings.hlColor || 'yellow');
      } else this.plugin.onPdfMouseUp(e);
    };
    sc.addEventListener('pointerup', done);
    sc.addEventListener('pointercancel', done);
  }

  // 屏幕上 (cx, cy) 离得最近的那个字：返回 { node: 字所在的文字节点, off: 第几个字前面 }；那一页文字层还没铺好、这一页没有字 → null
  // 每页文字层里每段字的位置量一次记下（相对这一页左上角），比例变了再量；之后每次只算距离，不再问浏览器
  // 怎么算"最近"：先定是哪一行——竖直方向离得最近的那些段（鼠标在这段字的上下之间就是 0；差不到 2 像素算一样近）；
  //   再在这一行里找水平方向最近的那段。例：在第 3 行右边的空白处松手 → 还是第 3 行的最后一个字，不会因为第 2 行更长、水平方向更近就跳到第 2 行
  // 落在哪个字前面：把鼠标的横坐标夹到这段字左右之间、纵坐标放到这段字中间，问浏览器那里是第几个字（caretRangeFromPoint）
  caretAt(cx, cy) {
    let i = -1;
    for (let j = 0; j < this.pageEls.length; j++) {
      const r = this.pageEls[j].getBoundingClientRect();
      if (cy >= r.top - PV_GAP / 2 && cy <= r.bottom + PV_GAP / 2) { i = j; break; }
    }
    if (i < 0) return null;
    const pageEl = this.pageEls[i];
    const pr = pageEl.getBoundingClientRect();
    const boxes = this.spanBoxesOf(pageEl, pr);
    if (!boxes || !boxes.list.length) return null;
    const px = cx - pr.left, py = cy - pr.top;
    let minDy = Infinity;
    for (const b of boxes.list) minDy = Math.min(minDy, Math.max(0, b.top - py, py - b.bot));
    let best = null, bestDx = Infinity;
    for (const b of boxes.list) {
      if (Math.max(0, b.top - py, py - b.bot) > minDy + 2) continue;
      const dx = Math.max(0, b.l - px, px - b.r);
      if (dx < bestDx) { bestDx = dx; best = b; }
    }
    const qx = Math.max(best.l + 0.5, Math.min(best.r - 0.5, px)), qy = (best.top + best.bot) / 2;
    // 落在这段字最左边以左 → 第 0 个字前面；最右边以右 → 最后一个字后面
    if (px <= best.l) return { node: best.t, off: 0 };
    if (px >= best.r) return { node: best.t, off: best.t.length };
    const cr = document.caretRangeFromPoint ? document.caretRangeFromPoint(pr.left + qx, pr.top + qy) : null;
    if (cr && cr.startContainer === best.t) return { node: best.t, off: cr.startOffset };
    // 浏览器那里不是这段字（被别的东西盖住）→ 按横坐标在这段字里占的比例算第几个字
    return { node: best.t, off: Math.round(best.t.length * (qx - best.l) / (best.r - best.l)) };
  }

  // pageEl 这一页文字层里每段字的位置（相对这一页左上角，CSS 像素），量一次记下；比例变了（页宽变了）再量
  // 返回 { w: 量的时候的页宽, list: [{ el: 这段字的 span, t: 它的文字节点, l, r, top, bot }]（按文字层里的顺序）, at: span → 在 list 里第几个 }；没有文字层 → null
  // 例：翻译过的中文 PDF 常常一个字一段，一页一千多段；量一遍要好几毫秒，所以只量一次，拖选的每一帧都用记下的
  spanBoxesOf(pageEl, pr) {
    const layer = pageEl.querySelector(':scope > .textLayer');
    if (!layer) return null;
    pr = pr || pageEl.getBoundingClientRect();
    this.spanBoxes = this.spanBoxes || new WeakMap();
    let boxes = this.spanBoxes.get(layer);
    if (!boxes || Math.abs(boxes.w - pr.width) > 0.5) {
      const list = [], at = new Map();
      for (const el of layer.querySelectorAll('.textLayerNode')) {
        const t = el.firstChild;
        if (!t || t.nodeType !== 3 || !t.length) continue;
        const b = el.getBoundingClientRect();
        if (b.width < 0.5 || b.height < 0.5) continue;
        at.set(el, list.length);
        list.push({ el, t, l: b.left - pr.left, r: b.right - pr.left, top: b.top - pr.top, bot: b.bottom - pr.top });
      }
      boxes = { w: pr.width, list, at };
      this.spanBoxes.set(layer, boxes);
    }
    return boxes;
  }

  drawSelSoon() {
    if (this.selRaf) return;
    this.selRaf = requestAnimationFrame(() => { this.selRaf = 0; this.drawSel(); });
  }

  // 按现在的选区，在选中的每一页上画一层色块（onl-pv-sel）：
  //   只量选区里的字（每段字 span 和选区重叠的那一截），不量文字层末尾那个铺满整页的辅助块（endOfContent）
  //   这些小矩形交给 highlightLines 合成每行一块（和画高亮一样）
  drawSel() {
    if (!this.docEl) return;
    const sel = document.getSelection();
    const range = sel && sel.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
    const here = !!range && range.intersectsNode(this.docEl);
    // 上次没画、这次选区也不在这个 PDF 里（比如在笔记里打字）→ 什么都不做
    if (!here && !this.selDrawn) return;
    this.docEl.querySelectorAll('.onl-pv-sel').forEach((d) => d.remove());
    this.selDrawn = false;
    if (!here) return;
    this.selDrawn = true;
    const color = this.plugin.settings.pvTool === 'marker' ? (HL_COLORS[this.plugin.settings.hlColor] || HL_COLORS.yellow) : 'rgba(40, 110, 255, 0.28)';
    // 选区开头、结尾所在的那段字（span）
    const spanOf = (n) => { const e = n && (n.nodeType === 1 ? n : n.parentElement); return e && e.closest ? e.closest('.textLayerNode') : null; };
    const s0 = spanOf(range.startContainer), s1 = spanOf(range.endContainer);
    for (const pageEl of this.pageEls) {
      if (!range.intersectsNode(pageEl)) continue;
      const box = pageEl.getBoundingClientRect();
      const rects = [];
      // 快的办法：用记下的每段字的位置（spanBoxesOf），选区开头到结尾之间整段选中的直接用；只有开头、结尾那两段（可能只选了一部分）现量
      //   开头不在这一页 → 从这一页第一段算起；结尾不在这一页 → 算到最后一段
      //   开头或结尾在这一页、但不在任何一段字上（例：按在文字层空白处）→ 用下面慢的办法
      const boxes = this.spanBoxesOf(pageEl, box);
      const in0 = s0 && pageEl.contains(s0), in1 = s1 && pageEl.contains(s1);
      const fast = boxes && (!pageEl.contains(range.startContainer) || (in0 && boxes.at.has(s0))) && (!pageEl.contains(range.endContainer) || (in1 && boxes.at.has(s1)));
      if (fast) {
        const a = in0 ? boxes.at.get(s0) : 0, z = in1 ? boxes.at.get(s1) : boxes.list.length - 1;
        for (let j = a; j <= z; j++) {
          const b = boxes.list[j];
          if (b.el !== s0 && b.el !== s1) { rects.push({ l: b.l, t: b.top, r: b.r, b: b.bot }); continue; }
          const r = document.createRange();
          r.selectNodeContents(b.el);
          if (b.el === s0) r.setStart(range.startContainer, range.startOffset);
          if (b.el === s1) r.setEnd(range.endContainer, range.endOffset);
          for (const c of r.getClientRects()) if (c.width >= 1 && c.height >= 1) rects.push({ l: c.left - box.left, t: c.top - box.top, r: c.right - box.left, b: c.bottom - box.top });
        }
      }
      if (!fast) for (const span of pageEl.querySelectorAll('.textLayer .textLayerNode')) {
        if (!range.intersectsNode(span)) continue;
        const r = document.createRange();
        r.selectNodeContents(span);
        if (span.contains(range.startContainer)) r.setStart(range.startContainer, range.startOffset);
        if (span.contains(range.endContainer)) r.setEnd(range.endContainer, range.endOffset);
        for (const c of r.getClientRects()) if (c.width >= 1 && c.height >= 1) rects.push({ l: c.left - box.left, t: c.top - box.top, r: c.right - box.left, b: c.bottom - box.top });
      }
      if (!rects.length) continue;
      const layer = pageEl.createDiv('onl-pv-sel');
      for (const ln of highlightLines(rects)) {
        layer.createDiv('onl-pv-selline').setAttr('style', `left:${ln.l}px;top:${ln.t}px;width:${ln.r - ln.l}px;height:${ln.b - ln.t}px;background:${color}`);
      }
    }
  }

  // 适合宽度的 k：最宽那一页正好占满窗口宽度（减去两边留白和滚动条）
  fitK() {
    const maxW = Math.max(1, ...this.pages.map((p) => p.w));
    return Math.max(0.1, (this.scroller.clientWidth - 2 * PV_PAD - 12) / maxW);
  }

  // 按 k 摆好所有页：只改每页 div 的大小和位置，不重建；清掉旧比例画的块（小图和文字层留着，跟着页的大小一起缩放）
  //   文字层按 CSS 变量 --total-scale-factor（= k）缩放，不用重新铺
  layout(k) {
    // 旧比例画的块：不马上拿掉，位置和大小按新旧比例一起放大缩小，标成旧块（stale），等新比例的块画好再拿掉
    //   上一次缩放留下、还没拿掉的旧块也一起按比例改
    //   比例没变（例：窗口变宽了，页的位置变了但大小没变）→ 块都还能用，不动
    // 例：从 100% 放大到 150% → 旧块的 left、top、宽、高都乘 1.5，先顶着（有点糊，但比整页小图清楚），清楚的新块画好盖上去
    const r = this.k ? k / this.k : 1;
    if (r !== 1) {
      for (const cv of new Set([...this.tiles.values(), ...this.stale])) {
        for (const prop of ['left', 'top', 'width', 'height']) cv.style[prop] = `${parseFloat(cv.style[prop]) * r}px`;
      }
      for (const cv of this.tiles.values()) { cv.addClass('is-stale'); this.stale.add(cv); }
      this.tiles.clear();
      if (this.stale.size > 300) this.dropStale();
    }
    this.k = k;
    this.tops = [];
    let y = PV_PAD, maxW = 0;
    this.pages.forEach((p, i) => {
      const w = p.w * k, h = p.h * k;
      const el = this.pageEls[i];
      el.style.top = `${y}px`;
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      this.tops.push(y);
      y += h + PV_GAP;
      maxW = Math.max(maxW, w);
    });
    this.docW = maxW + 2 * PV_PAD;
    this.docEl.style.width = `${this.docW}px`;
    this.docEl.style.height = `${y - PV_GAP + PV_PAD}px`;
    this.docEl.style.setProperty('--total-scale-factor', String(k));
    this.docEl.style.setProperty('--scale-factor', String(k));
    this.pageEls.forEach((el, i) => { el.style.left = `${(this.docW - this.pages[i].w * k) / 2}px`; });
    this.pageTotal.setText(`/ ${this.pages.length}`);
    this.zoomLabel.setText(`${Math.round(k * 72 / 96 * 100)}%`);
    this.lastSig = '';
    this.update();
  }

  // 拿掉缩放前留着的旧块（新比例的块都画好了，或者旧块太多了）
  dropStale() {
    for (const cv of this.stale) cv.remove();
    this.stale.clear();
  }

  // 换成新的 k，并让 (ax, ay)（阅读区里的一点，CSS 像素；不给 → 阅读区正中）底下那一处内容缩放后还在原来的位置
  // 例：鼠标停在第 3 页正中、Ctrl+滚轮放大 → 放大后鼠标底下还是第 3 页正中
  setK(k, ax, ay) {
    if (!this.pages.length) return;
    if (this.zg) { clearTimeout(this.zgTimer); this.zg = null; this.docEl.style.transform = ''; this.docEl.style.transformOrigin = ''; this.docEl.removeClass('is-zooming'); }
    k = Math.min(8, Math.max(0.15, k));
    const sc = this.scroller;
    if (ax == null) { ax = sc.clientWidth / 2; ay = sc.clientHeight / 2; }
    const docX = sc.scrollLeft + ax - this.docEl.offsetLeft, docY = sc.scrollTop + ay;
    const i = this.pageAt(docY);
    const fy = (docY - this.tops[i]) / (this.pages[i].h * this.k);
    const fx = (docX - (this.docW - this.pages[i].w * this.k) / 2) / (this.pages[i].w * this.k);
    if (!this.plugin.pvGrabbing) this.bus.emit('scalechanging', { scale: k * 72 / 96 });
    this.layout(k);
    sc.scrollTop = this.tops[i] + fy * this.pages[i].h * k - ay;
    sc.scrollLeft = (this.docW - this.pages[i].w * k) / 2 + fx * this.pages[i].w * k + this.docEl.offsetLeft - ax;
    this.update();
    // 正在拖动或放大（plugin.pvGrabbing）→ 缩放事件（插件收到后记住比例、存设置）放到停手以后发
    if (this.plugin.pvGrabbing) this.plugin.deferGrab(`scale:${this.leaf.id}`, () => this.bus.emit('scalechange', { scale: this.k * 72 / 96 }));
    else this.bus.emit('scalechange', { scale: k * 72 / 96 });
  }

  // 缩放到 k（你按的放大缩小、Ctrl+滚轮、手形滚轮）：不再跟着窗口宽度；at 是 [x, y]（阅读区里的一点），不给 → 阅读区正中
  // 按时间顺序：
  //   1. 第一下：记下缩放开始时的 k（k0）和鼠标底下那一点在文档里的位置（以它为中心缩放）
  //   2. 每一下：只给整个文档加一个 CSS 放大缩小（transform: scale(目标 k ÷ k0)），浏览器直接把画好的画面放大，马上有反应，不重画
  //   3. 停手 0.15 秒：去掉 CSS 放大，按目标 k 真的重新摆页（setK），旧块先拉伸着顶着，新块画好后换上
  // 例：滚轮往上滚三格 → 三下都只是画面变大（每格约 10%）；停下 0.15 秒 → 按 133% 重新画清楚
  zoomTo(k, at) {
    this.fit = false;
    if (!this.pages.length) return;
    k = Math.min(8, Math.max(0.15, k));
    const sc = this.scroller;
    const ax = at ? at[0] : sc.clientWidth / 2, ay = at ? at[1] : sc.clientHeight / 2;
    if (!this.zg) {
      this.zg = { k0: this.k, ax, ay, ox: sc.scrollLeft + ax - this.docEl.offsetLeft, oy: sc.scrollTop + ay };
      this.docEl.style.transformOrigin = `${this.zg.ox}px ${this.zg.oy}px`;
      this.docEl.addClass('is-zooming');
      this.busyStart();
    }
    this.zg.k = k;
    this.docEl.style.transform = `scale(${k / this.zg.k0})`;
    this.zoomLabel.setText(`${Math.round(k * 72 / 96 * 100)}%`);
    clearTimeout(this.zgTimer);
    this.zgTimer = setTimeout(() => this.endZoom(), 150);
  }

  // 现在要缩放到的 k：正在缩放手势中 → 这次手势的目标 k（连着滚几格，每格接着上一格算）；没在缩放 → 现在的 k
  targetK() { return this.zg ? this.zg.k : this.k; }

  endZoom() {
    const g = this.zg;
    if (!g) return;
    this.zg = null;
    this.docEl.style.transform = '';
    this.docEl.style.transformOrigin = '';
    this.docEl.removeClass('is-zooming');
    this.setK(g.k, g.ax, g.ay);
    this.busyEnd();
  }

  // 拖动页面、滚轮放大缩小、滚动的时候只做这一件事（挪页面、放大页面、画清楚的图块），别的事都放到停下 5 秒以后：
  //   busyStart（按下鼠标开始拖、滚轮放大第一下）→ 记进 plugin.pvHolders，plugin.pvGrabbing 现算出来是"忙"
  //     这期间插件要做的事（换页事件：记住页码、右边笔记跟着换、目录跟页；缩放事件；存设置；目录高亮；重画标签栏）都记进 afterGrab，先不做
  //   busyEnd（松手、放大停手 0.15 秒重新摆好页、每次滚动）→ 从现在起数 5 秒
  //   5 秒里又拖、又放大、又滚了 → 重新数 5 秒
  //   满 5 秒、手也没按着、也没在放大 → pvGrabbing 现算出来是"不忙"，插件把 afterGrab 里记下的事按顺序做一遍，再铺文字层（plugin.pvFlush）
  // 文字层（选字、荧光笔要用）也等这 5 秒，只有一种情况提前：
  //   选字工具或荧光笔、停下 0.6 秒以后、鼠标在页面上移动（不按键）→ 你多半要划字了 → busyRelease，马上铺
  //   例：手形工具快速翻到第 30 页 → 5 秒内什么都不铺；切到荧光笔、鼠标移到要划的那行 → 马上铺这一页的文字层
  // 例：从第 3 页连续拖到第 9 页，中间松手又按了两次 → 拖的时候什么都不做；最后一次松手 5 秒后：记住第 9 页、右边换笔记、目录跟到第 9 页、存设置、铺文字层
  busyStart() {
    this.plugin.pvHold(this);
    this.plugin.pvTouch();
  }

  busyEnd() {
    this.plugin.pvTouch();
  }

  busyRelease() {
    this.plugin.pvRelease();
  }

  // docY（文档里的上下位置）落在第几页：最后一个顶边不超过 docY 的页
  pageAt(docY) {
    let lo = 0, hi = this.tops.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.tops[mid] <= docY) lo = mid; else hi = mid - 1; }
    return Math.max(0, lo);
  }

  // 记住这份 PDF 看到哪里（按文件记，存进 settings.readPos，见 plugin.rememberPos）：
  //   滚动停下 0.5 秒 → 记下屏幕最上面是第几页（p，从 0 数）、在这一页的几分之几处（f）、缩放（k；跟着窗口宽度时记 null）
  //   正在套回上次的位置（restoringPos）→ 不记
  // 例：看到第 12 页一半、放大到 150% → 记成 { p: 11, f: 0.5, k: 1.5 × 96 ÷ 72 }
  savePosSoon() {
    if (this.restoringPos || !this.pages.length || !this.file) return;
    clearTimeout(this.posTimer);
    this.posTimer = setTimeout(() => {
      if (this.restoringPos || !this.pages.length || !this.file) return;
      const top = this.scroller.scrollTop;
      const i = this.pageAt(top + PV_PAD / 2);
      const f = Math.max(0, (top - this.tops[i]) / (this.pages[i].h * this.k));
      this.plugin.rememberPos(this.file.path, { p: i, f: Math.round(f * 1000) / 1000, k: this.fit ? null : this.k });
    }, 500);
  }

  // 打开这份 PDF 时（onOpened）翻回上次看到的地方：
  //   打开它的是一个带页码的链接（pending）、插件自己正让它翻到某一页（pdfPlaceSkipUntil 没过）、没记过 → 不翻
  //   记过 → 先套缩放（记的是 null 就保持跟着窗口宽度），再滚到那一页的那个位置
  // 例：上次看到第 12 页一半 → 重新打开这份 PDF，停在第 12 页一半
  restorePos() {
    if (!this.file || Date.now() < (this.plugin.pdfPlaceSkipUntil || 0)) return;
    const rec = (this.plugin.settings.readPos || {})[this.file.path];
    if (!rec || rec.p == null || !this.pages.length) return;
    this.restoringPos = true;
    if (rec.k) { this.fit = false; this.layout(Math.min(8, Math.max(0.15, rec.k))); }
    const i = Math.max(0, Math.min(this.pages.length - 1, rec.p));
    this.scroller.scrollTop = this.tops[i] + (rec.f || 0) * this.pages[i].h * this.k;
    this.update();
    setTimeout(() => { this.restoringPos = false; }, 300);
  }

  goToPage(i) {
    if (!this.pages.length) return;
    i = Math.max(0, Math.min(this.pages.length - 1, i));
    this.scroller.scrollTop = this.tops[i] - PV_PAD / 2;
    this.update();
  }

  // 链接跳转（Obsidian 打开 [[书.pdf#page=12&selection=3,0,5,8]] 这种链接时调用）：
  //   state.subpath 是 "#page=12&selection=3,0,5,8"：翻到第 12 页；有 selection → 等那一页的文字层铺好，把这段字闪一下、滚到看得见
  //   PDF 还没打开好 → 先记着（pending），打开好再跳
  setEphemeralState(state) {
    super.setEphemeralState && super.setEphemeralState(state);
    if (state && state.subpath) {
      if (this.pages.length) this.applySubpath(state.subpath);
      else this.pending = state.subpath;
    }
  }

  applySubpath(subpath) {
    const params = new URLSearchParams(subpath.replace(/^#/, ''));
    const page = Number(params.get('page'));
    if (!page) return;
    this.goToPage(page - 1);
    const sel = (params.get('selection') || '').split(',').map(Number);
    if (sel.length === 4 && !sel.some((n) => Number.isNaN(n))) this.flashSel = { page, sel };
    this.textSoon(0);
  }

  updateSoon() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.update(); });
  }

  // 按现在看得见的地方决定要画什么：
  //   看得见的页、以及上下各多半屏以内的页，每页要一张小图（没有才要）
  //   这些页上和屏幕（含上下多半屏）重叠的块，按离屏幕中心从近到远排，没贴过的才要
  //   离屏幕两屏以外的块拿掉（省内存）
  //   要画的列表整批发给引擎（gen 加一）：引擎丢掉上一批没画完的，按这一批的顺序画
  update() {
    if (!this.k || !this.worker || this.zg) return;
    const sc = this.scroller;
    const dpr = window.devicePixelRatio || 1;
    const s = Math.round(this.k * dpr * 1000) / 1000; // 每个点画成几个设备像素
    const T = Math.round(PV_TILE * dpr);
    // 上下各多画 1.2 屏：拖过去时那里已经画好了，不会先看到模糊的小图
    const vTop = sc.scrollTop, vBot = vTop + sc.clientHeight, margin = sc.clientHeight * 1.2;
    const cy = (vTop + vBot) / 2;
    const left0 = sc.scrollLeft - this.docEl.offsetLeft, right0 = left0 + sc.clientWidth;
    const cur = this.pageAt(vTop + sc.clientHeight * 0.3);
    // 屏幕中间换了一页 → 发 pagechanging（插件收到后记住看到哪一页、右边笔记跟着换、目录跟着高亮）
    //   正在拖动页面 → 先不发，松手后发一次（发的是松手时的那一页）：拖动时只挪页面，别的事都不做
    // 例：从第 3 页一路拖到第 9 页 → 拖的时候一次都不发，松手时发一次"第 9 页"
    if (cur !== this.curPage) {
      this.curPage = cur;
      if (this.plugin.pvGrabbing) this.plugin.deferGrab(`page:${this.leaf.id}`, () => this.bus.emit('pagechanging', { pageNumber: this.curPage + 1 }));
      else this.bus.emit('pagechanging', { pageNumber: cur + 1 });
    }
    if (document.activeElement !== this.pageInput) this.pageInput.value = String(this.curPage + 1);
    const want = [], thumbs = [];
    const first = this.pageAt(vTop - margin), last = this.pageAt(vBot + margin);
    for (let i = first; i <= last; i++) {
      const pg = this.pages[i], top = this.tops[i];
      const pw = pg.w * this.k, pl = (this.docW - pw) / 2;
      if (!this.thumbs.has(i)) thumbs.push({ key: `t:${i}`, page: i, s: PV_THUMB / pg.w, x: 0, y: 0, w: PV_THUMB, h: Math.round(PV_THUMB * pg.h / pg.w) });
      const devW = Math.ceil(pg.w * s), devH = Math.ceil(pg.h * s);
      for (let ty = 0; ty * T < devH; ty++) {
        const y0 = top + ty * PV_TILE, y1 = y0 + PV_TILE;
        if (y1 < vTop - margin || y0 > vBot + margin) continue;
        for (let tx = 0; tx * T < devW; tx++) {
          const x0 = pl + tx * PV_TILE, x1 = x0 + PV_TILE;
          if (x1 < left0 - 200 || x0 > right0 + 200) continue;
          const key = `${i}:${s}:${tx}:${ty}`;
          if (this.tiles.has(key)) continue;
          const d = Math.abs((y0 + y1) / 2 - cy) + ((y1 < vTop || y0 > vBot) ? 10000 : 0);
          want.push({ d, key, page: i, s, x: tx * T, y: ty * T, w: Math.min(T, devW - tx * T), h: Math.min(T, devH - ty * T) });
        }
      }
    }
    // 三屏以外的块拿掉
    for (const [key, cv] of this.tiles) {
      const [pi, ks] = key.split(':');
      const top = this.tops[+pi], bot = top + this.pages[+pi].h * this.k;
      if (+ks !== s || bot < vTop - 3 * sc.clientHeight || top > vBot + 3 * sc.clientHeight) { cv.remove(); this.tiles.delete(key); }
    }
    want.sort((a, b) => a.d - b.d);
    const list = [...want.filter((t) => t.d < 10000), ...thumbs, ...want.filter((t) => t.d >= 10000)];
    const sig = list.map((t) => t.key).join(',');
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    this.gen++;
    this.worker.postMessage({ cmd: 'tiles', gen: this.gen, list });
  }

  // 引擎画好一块：小图铺满整页（在块的下面）；块按位置贴上去；比例已经变了（key 里的设备比例对不上）→ 不要
  placeTile(m) {
    const bmp = m.bitmap;
    if (m.key.startsWith('t:')) {
      const i = +m.key.slice(2);
      const el = this.pageEls[i];
      if (!el || this.thumbs.has(i)) { bmp.close(); return; }
      const cv = createEl('canvas', { cls: 'onl-pv-thumb' });
      cv.width = bmp.width; cv.height = bmp.height;
      cv.getContext('bitmaprenderer').transferFromImageBitmap(bmp);
      el.prepend(cv);
      this.thumbs.set(i, cv);
      return;
    }
    const [pi, ks, tx, ty] = m.key.split(':');
    const dpr = window.devicePixelRatio || 1;
    const s = Math.round(this.k * dpr * 1000) / 1000;
    const el = this.pageEls[+pi];
    if (!el || +ks !== s || this.tiles.has(m.key)) { bmp.close(); return; }
    const cv = createEl('canvas', { cls: 'onl-pv-tile' });
    cv.width = bmp.width; cv.height = bmp.height;
    Object.assign(cv.style, { left: `${+tx * PV_TILE}px`, top: `${+ty * PV_TILE}px`, width: `${bmp.width / dpr}px`, height: `${bmp.height / dpr}px` });
    cv.getContext('bitmaprenderer').transferFromImageBitmap(bmp);
    cv.dataset.key = m.key;
    el.querySelector('.onl-pv-tiles').appendChild(cv);
    this.tiles.set(m.key, cv);
  }

  // 文字层：一层看不见的字，盖在页面图上，位置和图上的字对齐；选字、划重点、摘录都靠它
  //   用 pdf.js 的 TextLayer 铺，每段字一个 span（class textLayerNode，data-idx 是第几段）——和原来的阅读器一模一样，
  //   所以原来摘录的链接（selection=段号,字号,段号,字号）在这里也指向同一段字
  //   什么时候铺：滚动停下 0.25 秒以后（铺一页要量每段字的宽度，滚动时铺会卡），一次铺一页，先铺屏幕上的页、再铺上下各一页
  //   铺好一页 → 发 textlayerrendered，插件在这一页画划重点；这一页有等着闪的选区（链接跳转）→ 闪一下
  // ---------- 便笺：PDF 页面上的文字框和贴进来的图片 ----------
  // 存在 settings.pdfNotes[这份 PDF 的路径] 里（格式见 DEFAULT_SETTINGS），位置、大小、字号都用 PDF 的点记：
  //   画到屏幕上 = 点 × k（CSS 里写成 calc(var(--total-scale-factor) * 点数px)，放大缩小时浏览器自己跟着变，不用重画）
  // 怎么加：
  //   页面上（不在高亮、选中的字上）右键 → "添加便笺"：在右键的地方放一个空文字框，光标在里面，直接打字
  //   右键 → "粘贴图片"，或者点一下页面再 ⌘V：剪贴板里的图片存进附件文件夹（照 Obsidian 的"新附件的默认位置"），贴在那里
  //   ⌘V 时剪贴板里是字 → 放一个写着这些字的文字框
  // 怎么改：
  //   文字框里点一下就能打字；打完点别处；字全删光再点别处 → 这个文字框没了
  //   鼠标移到便笺上，右上角出现 ⠿：按住拖动（图片按住哪里都行）；右下角的小角：按住拖，改宽和高（图片按原来的比例）
  //   右键便笺 → 颜色（和桌面便笺一样的 7 种）、字号（小、中、大、特大）、删除；图片点一下选中，按 Delete 或 Backspace 也删
  // 例：在第 3 页右边空白处右键 → 添加便笺，打"这里的推导见附录 B" → 第 3 页那里多一个黄色小框；放大到 200%，框和字一起变大，还在原处
  notesOf() {
    if (!this.file) return [];
    const all = this.plugin.settings.pdfNotes || (this.plugin.settings.pdfNotes = {});
    return all[this.file.path] || (all[this.file.path] = []);
  }

  saveNotes() {
    const all = this.plugin.settings.pdfNotes;
    if (all && this.file && all[this.file.path] && !all[this.file.path].length) delete all[this.file.path];
    this.plugin.saveSoon();
  }

  // 每页上的便笺都重新放一遍（打开 PDF、页面重新搭好以后）
  drawNotes() {
    if (!this.docEl) return;
    this.docEl.querySelectorAll('.onl-pv-note').forEach((el) => el.remove());
    for (const n of this.notesOf()) this.noteEl(n);
  }

  // 屏幕上的一点（clientX, clientY）在哪一页的什么位置（点）；不在任何一页上 → null
  pointAt(cx, cy) {
    for (let i = 0; i < this.pageEls.length; i++) {
      const r = this.pageEls[i].getBoundingClientRect();
      if (cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) {
        const k = r.width / this.pages[i].w;
        return { page: i + 1, x: (cx - r.left) / k, y: (cy - r.top) / k };
      }
    }
    return null;
  }

  // 在页面上放好 n 这条便笺的 div，返回它
  noteEl(n) {
    const pageEl = this.pageEls[n.page - 1];
    if (!pageEl) return null;
    const el = pageEl.createDiv({ cls: `onl-pv-note is-${n.kind}`, attr: { 'data-id': n.id } });
    const px = (v) => `calc(var(--total-scale-factor) * ${v}px)`;
    const place = () => {
      el.style.left = px(n.x); el.style.top = px(n.y); el.style.width = px(n.w);
      // 图片：高就是记下的高；文字框：至少这么高，字多了往下长，不会被切掉
      if (n.kind === 'image') el.style.height = px(n.h);
      else el.style.minHeight = n.h ? px(n.h) : '';
    };
    // 文字框的颜色、字号：颜色照桌面便笺（STICKY_COLORS），纸色做底、色块的颜色做边
    const paint = () => {
      if (n.kind !== 'text') return;
      const c = STICKY_COLORS[n.color || 0] || STICKY_COLORS[0];
      el.style.background = c.paper; el.style.borderColor = c.swatch; el.style.color = c.ink;
      el.style.fontSize = px(n.fs || 10.5);
    };
    place();
    paint();
    const remove = () => {
      const list = this.notesOf();
      const i = list.indexOf(n);
      if (i >= 0) list.splice(i, 1);
      el.remove();
      this.saveNotes();
    };
    if (n.kind === 'text') {
      const body = el.createDiv({ cls: 'onl-pv-note-text', attr: { contenteditable: 'true', spellcheck: 'false' } });
      body.innerText = n.text || '';
      body.addEventListener('input', () => { n.text = body.innerText.replace(/\n$/, ''); this.saveNotes(); });
      // 点别处：一个字都没有 → 这个文字框不要了
      body.addEventListener('blur', () => { if (!(n.text || '').trim()) remove(); });
      body.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') body.blur(); });
      // 在文字框里 ⌘V：是图片 → 图片贴在文字框下面；是字 → 只贴纯文字（不带网页上的格式）
      body.addEventListener('paste', (e) => {
        e.stopPropagation();
        const img = [...(e.clipboardData ? e.clipboardData.items : [])].find((it) => it.type.startsWith('image/'));
        e.preventDefault();
        if (img) { this.addImageNote(img.getAsFile(), { page: n.page, x: n.x, y: n.y + el.offsetHeight / this.k + 6 }); return; }
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
      });
    }
    let img = null;
    if (n.kind === 'image') {
      const f = this.app.vault.getAbstractFileByPath(n.src);
      img = el.createEl('img', { attr: { draggable: 'false' } });
      if (f) img.src = this.app.vault.getResourcePath(f);
      el.setAttr('tabindex', '0');
      el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(); } });
    }
    // 拖动：文字框按住右上角的 ⠿，图片按住哪里都行；改大小：按住右下角的小角
    const grip = el.createDiv({ cls: 'onl-pv-note-grip', attr: { 'aria-label': '拖动' } });
    setIcon(grip, 'grip-vertical');
    const size = el.createDiv({ cls: 'onl-pv-note-size', attr: { 'aria-label': '拖动改大小' } });
    const drag = (e, what) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      if (n.kind === 'image') el.focus({ preventScroll: true });
      const k = this.k, pg = this.pages[n.page - 1];
      const st = { cx: e.clientX, cy: e.clientY, x: n.x, y: n.y, w: n.w, h: n.kind === 'image' ? n.h : el.offsetHeight / k };
      el.addClass('is-dragging');
      const move = (ev) => {
        const dx = (ev.clientX - st.cx) / k, dy = (ev.clientY - st.cy) / k;
        if (what === 'move') {
          n.x = Math.max(0, Math.min(pg.w - 10, st.x + dx));
          n.y = Math.max(0, Math.min(pg.h - 10, st.y + dy));
        } else {
          n.w = Math.max(24, Math.min(pg.w - n.x, st.w + dx));
          // 图片：高按原来的比例跟着宽变；文字框：高跟着往下拖的距离变（从现在看到的高开始算）
          if (n.kind === 'image') n.h = st.h * n.w / st.w;
          else n.h = Math.max(14, Math.min(pg.h - n.y, st.h + dy));
        }
        place();
      };
      const up = () => {
        window.removeEventListener('pointermove', move, true);
        window.removeEventListener('pointerup', up, true);
        el.removeClass('is-dragging');
        this.saveNotes();
      };
      window.addEventListener('pointermove', move, true);
      window.addEventListener('pointerup', up, true);
    };
    grip.addEventListener('pointerdown', (e) => drag(e, 'move'));
    size.addEventListener('pointerdown', (e) => drag(e, 'size'));
    if (n.kind === 'image') el.addEventListener('pointerdown', (e) => { if (e.target === img || e.target === el) drag(e, 'move'); });
    // 便笺上按下去：不当成拖页面、不开始选字
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    el.addEventListener('dblclick', (e) => e.stopPropagation());
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      const m = new Menu();
      if (n.kind === 'text') {
        // 颜色：7 种，现在的那种打勾
        STICKY_COLORS.forEach((c, ci) => m.addItem((i) => {
          i.setTitle(['黄色', '绿色', '粉色', '紫色', '蓝色', '灰色', '深灰'][ci]).setChecked((n.color || 0) === ci)
            .onClick(() => { n.color = ci; paint(); this.saveNotes(); });
          const dot = i.dom.querySelector('.menu-item-icon');
          if (dot) dot.innerHTML = `<span class="onl-menu-dot" style="background:${c.swatch}"></span>`;
        }));
        m.addSeparator();
        this.plugin.addSubmenu(m, '字号', 'type', e, (sub) => {
          for (const [name, fs] of [['小', 9], ['中', 10.5], ['大', 13], ['特大', 16]]) {
            sub.addItem((i) => i.setTitle(name).setChecked((n.fs || 10.5) === fs).onClick(() => { n.fs = fs; paint(); this.saveNotes(); }));
          }
        });
        m.addSeparator();
      }
      m.addItem((i) => { i.setTitle('删除这张便笺').setIcon('trash-2').onClick(remove); if (i.setWarning) i.setWarning(true); });
      m.showAtMouseEvent(e);
    });
    return el;
  }

  // 在 at（{ page, x, y }，点）放一个文字框，里面是 text；光标放进去
  addTextNote(at, text) {
    const pg = this.pages[at.page - 1];
    const n = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), page: at.page, kind: 'text', color: 0, fs: 10.5,
      x: Math.max(0, Math.min(at.x, pg.w - 40)), y: Math.max(0, Math.min(at.y, pg.h - 16)), w: Math.min(180, pg.w - Math.min(at.x, pg.w - 40)), text: text || '' };
    this.notesOf().push(n);
    const el = this.noteEl(n);
    this.saveNotes();
    const body = el && el.querySelector('.onl-pv-note-text');
    if (body) {
      body.focus({ preventScroll: true });
      const r = document.createRange(); r.selectNodeContents(body); r.collapse(false);
      const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    }
    return n;
  }

  // 把 blob（贴进来的图片）存进附件文件夹，在 at 那里放一张图（宽最多是这一页宽度的三分之一，按原图比例；放在页边空白处不挡正文，要大再拖右下角）
  // 例：截图 1200×800 像素贴在 A4 的第 2 页 → 附件里多一个"Pasted image 20261208093000.png"，第 2 页上一张宽约 198 点的图
  async addImageNote(blob, at) {
    if (!blob || !this.file) return;
    try {
      const ext = ((blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/[^a-z0-9]/gi, '')) || 'png';
      const path = await this.plugin.attachmentPath(`Pasted image ${moment().format('YYYYMMDDHHmmss')}.${ext}`, this.file.path);
      const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      if (dir && !this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
      await this.app.vault.createBinary(path, await blob.arrayBuffer());
      let iw = 400, ih = 300;
      try { const bmp = await createImageBitmap(blob); iw = bmp.width; ih = bmp.height; bmp.close(); } catch (e) { /* 量不出大小就用 4:3 */ }
      const pg = this.pages[at.page - 1];
      // 图片原来的像素按 100% 缩放时的大小算（1 点 = 96/72 像素），太宽就缩到这一页宽度的三分之一
      let w = iw * 72 / 96 / (window.devicePixelRatio > 1 ? window.devicePixelRatio : 1);
      w = Math.min(w, pg.w / 3);
      const h = w * ih / iw;
      const n = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), page: at.page, kind: 'image',
        x: Math.max(0, Math.min(at.x, pg.w - w)), y: Math.max(0, Math.min(at.y, pg.h - h)), w, h, src: path };
      this.notesOf().push(n);
      const el = this.noteEl(n);
      this.saveNotes();
      if (el) el.focus({ preventScroll: true });
    } catch (e) {
      new Notice('图片没贴上：' + ((e && e.message) || e));
    }
  }

  // 便笺用到的鼠标、键盘：
  //   在页面上按下鼠标 → 记下位置（lastNoteAt），⌘V 贴图片就贴在那里；没点过 → 贴在屏幕中间那一页的左上角附近
  //   页面上右键（没落在便笺、高亮、选中的字上：那些有自己的菜单）→ 菜单："添加便笺"、"粘贴图片"
  //   ⌘V（不是在文字框里）：图片 → 贴图；字 → 放一个写着这些字的文字框
  bindNotes() {
    const sc = this.scroller;
    sc.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target.closest && e.target.closest('.onl-pv-note'))) return;
      const at = this.pointAt(e.clientX, e.clientY);
      if (at) this.lastNoteAt = at;
    }, true);
    sc.addEventListener('contextmenu', (e) => {
      if (e.defaultPrevented || (e.target.closest && e.target.closest('.onl-pv-note'))) return;
      const at = this.pointAt(e.clientX, e.clientY);
      if (!at) return;
      e.preventDefault();
      this.lastNoteAt = at;
      const m = new Menu();
      m.addItem((i) => i.setTitle('添加便笺').setIcon('sticky-note').onClick(() => this.addTextNote(at)));
      m.addItem((i) => i.setTitle('粘贴图片').setIcon('image-plus').onClick(async () => {
        try {
          for (const item of await navigator.clipboard.read()) {
            const type = item.types.find((t) => t.startsWith('image/'));
            if (type) { await this.addImageNote(await item.getType(type), at); return; }
          }
        } catch (err) { /* 读不了剪贴板 → 当作没有图片 */ }
        new Notice('剪贴板里没有图片');
      }));
      // 在访达中显示（Windows 上叫"在资源管理器中显示"）：打开这个 PDF 所在的文件夹、选中它
      if (this.file && Platform.isDesktopApp) {
        m.addSeparator();
        m.addItem((i) => i.setTitle(Platform.isMacOS ? '在访达中显示' : '在资源管理器中显示').setIcon('folder-open').onClick(() => this.plugin.showInSystem(this.file)));
      }
      m.showAtMouseEvent(e);
    });
    sc.addEventListener('paste', (e) => {
      if (e.target.closest && e.target.closest('.onl-pv-note')) return;
      if (!this.pages.length || !e.clipboardData) return;
      const at = this.lastNoteAt || { page: this.curPage + 1, x: 40, y: 40 };
      const img = [...e.clipboardData.items].find((it) => it.type.startsWith('image/'));
      if (img) { e.preventDefault(); this.addImageNote(img.getAsFile(), at); return; }
      const text = e.clipboardData.getData('text/plain');
      if (text && text.trim()) { e.preventDefault(); this.addTextNote(at, text); }
    });
  }

  textSoon(delay = 250) {
    clearTimeout(this.textTimer);
    this.textTimer = setTimeout(() => this.buildText(), delay);
  }

  async buildText() {
    if (!this.pdfDoc || !this.pages.length || this.textBusy) return;
    // 手形工具：拖动、放大、滚动停下还没满 5 秒（pvGrabbing 还是 true）→ 等；满了，或者被提前放行（busyRelease）→ 铺
    // 选字、荧光笔：滚动停下 0.24 秒就铺（要马上能选字，不等 5 秒）
    const selTool = (this.plugin.settings.pvTool || 'hand') !== 'hand';
    if (performance.now() - this.scrollAt < 240 || (this.plugin.pvGrabbing && !selTool)) { this.textSoon(); return; }
    const sc = this.scroller;
    const vTop = sc.scrollTop, vBot = vTop + sc.clientHeight;
    const first = this.pageAt(vTop), last = this.pageAt(vBot);
    const order = [];
    for (let i = first; i <= last; i++) order.push(i);
    if (first > 0) order.push(first - 1);
    if (last < this.pages.length - 1) order.push(last + 1);
    const i = order.find((x) => !this.texts.has(x));
    if (i == null) return;
    this.textBusy = true;
    const doc = this.pdfDoc;
    try {
      const page = await doc.getPage(i + 1);
      const content = await page.getTextContent();
      if (doc !== this.pdfDoc || this.texts.has(i)) return;
      const el = this.pageEls[i];
      const box = el.createDiv('textLayer');
      const tl = new this.pdfLib.TextLayer({ textContentSource: content, container: box, viewport: page.getViewport({ scale: 1 }) });
      await tl.render();
      tl.textDivs.forEach((d, idx) => { d.addClass('textLayerNode'); d.dataset.idx = String(idx); });
      pvTrackTextLayer(box);
      this.texts.set(i, tl);
      this.bus.emit('textlayerrendered', { pageNumber: i + 1 });
      if (this.flashSel && this.flashSel.page === i + 1) { const f = this.flashSel; this.flashSel = null; this.flash(el, f.sel); }
    } catch (e) {
      console.warn('[onenote-layout] 新阅读器：铺文字层', e);
      this.texts.set(i, null);
    } finally {
      this.textBusy = false;
    }
    this.textSoon(0);
  }

  // 把第 pageEl 页里 sel（[起始段号, 段内第几个字, 结束段号, 段内第几个字]）这段字闪一下（黄色，2.5 秒后淡掉），并滚到看得见
  flash(pageEl, sel) {
    const nodes = new Map();
    pageEl.querySelectorAll('.textLayer .textLayerNode').forEach((n) => nodes.set(Number(n.dataset.idx), n));
    const sa = nodes.get(sel[0]), sb = nodes.get(sel[2]);
    if (!sa || !sb) return;
    const p1 = textPoint(sa, sel[1]), p2 = textPoint(sb, sel[3]);
    if (!p1 || !p2) return;
    const range = document.createRange();
    range.setStart(p1.node, p1.offset);
    range.setEnd(p2.node, p2.offset);
    const box = pageEl.getBoundingClientRect();
    const rects = [...range.getClientRects()].filter((r) => r.width >= 1 && r.height >= 1)
      .map((r) => ({ l: r.left - box.left, t: r.top - box.top, r: r.right - box.left, b: r.bottom - box.top }));
    if (!rects.length) return;
    const layer = pageEl.createDiv('onl-pv-flash');
    for (const ln of highlightLines(rects)) {
      layer.createDiv({ cls: 'onl-pv-flashline' }).setAttr('style', `left:${ln.l}px;top:${ln.t}px;width:${ln.r - ln.l}px;height:${ln.b - ln.t}px`);
    }
    const topY = this.tops[Number(pageEl.dataset.pageNumber) - 1] + Math.min(...rects.map((r) => r.t));
    const sc = this.scroller;
    if (topY < sc.scrollTop + 40 || topY > sc.scrollTop + sc.clientHeight - 80) sc.scrollTop = topY - sc.clientHeight / 3;
    setTimeout(() => layer.addClass('is-fading'), 1800);
    setTimeout(() => layer.remove(), 3000);
  }

  // 现在选中的文字在 pageEl 这一页上的位置：返回 "起始段号,段内第几个字,结束段号,段内第几个字"（和原来的阅读器一样的写法）；没选中、不在这一页的字上 → null
  //   段号是 span 的 data-idx；"段内第几个字"从 0 数，数的是这个 span 里的字
  // 例：从第 3 段第 5 个字选到第 5 段第 8 个字 → "3,5,5,8"
  selectionRangeStr(pageEl) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    const r = sel.getRangeAt(0);
    const at = (container, offset, isEnd) => {
      let node = container.nodeType === 1 ? container : container.parentElement;
      let span = node && node.closest('.textLayerNode');
      // 选区的一头落在文字层本身（不在哪一段字里，比如拖到了行尾空白）→ 取它紧挨着的那一段：开头取后一段的开头，结尾取前一段的结尾
      if (!span && container.nodeType === 1 && container.classList.contains('textLayer')) {
        const kids = [...container.querySelectorAll('.textLayerNode')];
        const child = container.childNodes[isEnd ? offset - 1 : offset];
        span = child && child.closest ? (child.closest('.textLayerNode') || (isEnd ? kids.filter((k) => k.compareDocumentPosition(child) & 2).pop() : kids.find((k) => k.compareDocumentPosition(child) & 4))) : null;
        if (span) return `${span.dataset.idx},${isEnd ? span.textContent.length : 0}`;
      }
      if (!span || !pageEl.contains(span)) return null;
      const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
      let n, count = 0;
      while ((n = walker.nextNode())) {
        if (n === container) return `${span.dataset.idx},${count + offset}`;
        count += n.length;
      }
      return `${span.dataset.idx},${isEnd ? span.textContent.length : 0}`;
    };
    const a = at(r.startContainer, r.startOffset, false), b = at(r.endContainer, r.endOffset, true);
    return a && b ? `${a},${b}` : null;
  }
}


// 新阅读器的选字辅助：照 pdf.js 自己的 TextLayerBuilder 做（它的文字层都这么处理，Obsidian 自带的阅读器也是）
// 为什么要：文字层里每段字是一个绝对定位的 span，段和段之间是空白；鼠标拖过空白时，浏览器不知道该选到哪，选区会忽然跳成整行、整块
// 怎么做：每个文字层最后放一个看不见的块（endOfContent），选字时把它挪到选区的末端后面，并让它铺满整页；鼠标在空白处时，选区落在它上面，不会乱跳
//   开始选（在文字层上按下鼠标）→ 文字层加 class "selecting"（Obsidian 的 CSS 里，这时 endOfContent 铺满整页）
//   选区变了（selectionchange）→ 把 endOfContent 挪到选区末端（往前拖时是开头）的那一段后面
//   松开鼠标、选区没了、窗口失去焦点 → 把 endOfContent 放回文字层最后，去掉 "selecting"
// 谁调用：PdfiumView.buildText 铺好一页文字层后调 pvTrackTextLayer(box)
const pvTextLayers = new Map(); // 文字层 div → 它的 endOfContent 块
function pvResetLayer(layer, end) {
  layer.append(end);
  end.style.width = '';
  end.style.height = '';
  end.style.userSelect = '';
  layer.classList.remove('selecting');
}
// 选区 range 在新阅读器（doc 是 .onl-pv-doc）里选中的字，按字在页面上的位置拼成文字：
//   1. 一页一页、一段一段（文字层里的 span）取选中的那部分字，同时记下它在屏幕上的位置
//   2. 分行：和上一段在竖直方向上重叠超过一半 → 同一行；否则新的一行
//   3. 同一行里两段之间：中间空出来超过字高的 15%，并且两边都不是中文 → 加一个空格；否则直接接上
//   4. 行和行之间，是同一段话（折行）还是新的一段：
//      这几种算新的一段，中间放一个换行：上一行比这一栏的右边短了 2 个字高以上、并且末尾是句号问号这类（话说完了，行没写满）；两行之间空出来超过 0.8 个字高；
//        下一行比这一栏的左边往右缩进超过 1 个字高
//      别的都是折行：上一行末尾是"字母-"、下一行开头是小写字母 → 去掉连字符直接接上（ex-\nample → example）；开头是大写字母、数字 → 留着连字符直接接上；
//        汉字挨着英文字母、数字 → 中间一个空格；两边有一边是中文（汉字、中文标点）→ 直接接上；都是英文 → 中间加一个空格
//      "这一栏的左边、右边"：选区里和这一行左边差不多（相差不到页宽的 30%）的那些行里最左、最右（第一行从选区开头算起，不算它的左边）
// 例：选中"The model is trained on a large\ncorpus of text.\n\nWe then fine-"（PDF 里本来折成三行）→ "The model is trained on a large corpus of text.\nWe then fine-"
function pvSelectedText(range, doc) {
  const CJK = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/;
  const HAN = /[\u3400-\u9FFF\uF900-\uFAFF]/;   // 汉字本身（不含中文标点）
  const out = [];
  for (const pageEl of doc.querySelectorAll('.onl-pv-page')) {
    if (!range.intersectsNode(pageEl)) continue;
    const lines = [];
    for (const span of pageEl.querySelectorAll(':scope > .textLayer .textLayerNode')) {
      if (!range.intersectsNode(span)) continue;
      const r = document.createRange();
      r.selectNodeContents(span);
      if (span.contains(range.startContainer)) r.setStart(range.startContainer, range.startOffset);
      if (span.contains(range.endContainer)) r.setEnd(range.endContainer, range.endOffset);
      const text = r.toString();
      if (!text) continue;
      const b = span.getBoundingClientRect();
      const h = b.height || 1;
      const ln = lines[lines.length - 1];
      const overlap = ln ? Math.min(ln.bot, b.bottom) - Math.max(ln.top, b.top) : -1;
      if (ln && overlap > 0.5 * Math.min(h, ln.bot - ln.top)) {
        const gap = b.left - ln.r;
        const a = ln.text.slice(-1), c = text[0];
        if (gap > 0.15 * h && !/\s/.test(a) && !/\s/.test(c) && !CJK.test(a) && !CJK.test(c)) ln.text += ' ';
        ln.text += text;
        ln.r = Math.max(ln.r, b.right); ln.l = Math.min(ln.l, b.left);
        ln.top = Math.min(ln.top, b.top); ln.bot = Math.max(ln.bot, b.bottom); ln.h = Math.max(ln.h, h);
      } else lines.push({ text, l: b.left, r: b.right, top: b.top, bot: b.bottom, h, first: !lines.length && !out.length });
    }
    if (lines.length) out.push({ lines, pageW: pageEl.getBoundingClientRect().width });
  }
  let res = '';
  let prev = null;
  for (const { lines, pageW } of out) {
    lines.forEach((ln) => {
      ln.text = ln.text.replace(/\s+$/, '');
      if (!prev) { res = ln.text; prev = { ln, lines, pageW }; return; }
      const p = prev.ln;
      const col = prev.lines.filter((x) => Math.abs(x.l - p.l) < prev.pageW * 0.3 || x === p);
      const colR = Math.max(...col.map((x) => x.r));
      const colL = Math.min(...col.filter((x) => !x.first).map((x) => x.l).concat(col.length > 1 ? [] : [p.l]));
      const sameCol = prev.lines === lines;
      const h = Math.max(p.h, ln.h);
      // 上一行比这一栏短：话说完了（末尾是句号、问号这类）才算一段结束；中英混排时英文单词放不下会提前折行，行也会短，那不算
      const ended = /[。！？.!?:：…"”」』]$/.test(p.text);
      const para = (p.r < colR - 2 * h && ended) || (sameCol && ln.top - p.bot > 0.8 * h) || (sameCol && Number.isFinite(colL) && ln.l - colL > 1 * h);
      const a = res.slice(-1), c = (ln.text.replace(/^\s+/, '')[0]) || '';
      const body = ln.text.replace(/^\s+/, '');
      if (para) res += '\n' + body;
      // 行末"字母-"：下一行小写字母开头 → 断开的单词，去掉连字符接上（exam-ple → example）；大写字母开头 → 本来就带连字符的词，留着、不加空格（DeepSeek-Math）
      else if (a === '-' && /[A-Za-z]/.test(res.slice(-2, -1)) && /[a-z]/.test(c)) res = res.slice(0, -1) + body;
      else if (a === '-' && /[A-Za-z]/.test(res.slice(-2, -1)) && /[A-Z0-9]/.test(c)) res += body;
      // 中文字和英文字母、数字挨着 → 中间一个空格（"创建了 DeepSeekMath"，和中文排版里的习惯一样）；中文和中文、中文标点 → 直接接上
      else if ((HAN.test(a) && /[A-Za-z0-9]/.test(c)) || (/[A-Za-z0-9]/.test(a) && HAN.test(c))) res += ' ' + body;
      else if (CJK.test(a) || CJK.test(c)) res += body;
      else res += ' ' + body;
      prev = { ln, lines, pageW };
    });
  }
  return res;
}

function pvTrackTextLayer(layer) {
  const end = layer.createDiv('endOfContent');
  layer.addEventListener('mousedown', () => layer.classList.add('selecting'));
  pvTextLayers.set(layer, end);
  if (pvTrackTextLayer.on) return;
  pvTrackTextLayer.on = true;
  let down = false, prev = null;
  document.addEventListener('pointerdown', () => { down = true; });
  document.addEventListener('pointerup', () => { down = false; resetSelecting(); });
  window.addEventListener('blur', () => { down = false; resetSelecting(); });
  document.addEventListener('keyup', () => { if (!down) resetSelecting(); });
  // 只收拾正在"选字中"的文字层（大多数时候一个都没有）；以前每次选区变化都把每个文字层的辅助块挪一遍，笔记里打字、移光标也会触发，PDF 开得越久越卡
  const resetSelecting = () => { for (const [l, e] of pvTextLayers) { if (!l.isConnected) pvTextLayers.delete(l); else if (l.classList.contains('selecting') || e.parentNode !== l || e !== l.lastChild) pvResetLayer(l, e); } };
  document.addEventListener('selectionchange', () => {
    const sel = document.getSelection();
    if (!sel.rangeCount) { resetSelecting(); return; }
    const range = sel.getRangeAt(0);
    // 选区不在新阅读器里（比如在笔记里打字、移光标）→ 只收拾正在选字中的文字层，别的不动
    const common = range.commonAncestorContainer;
    const ce = common.nodeType === 1 ? common : common.parentElement;
    if (!ce || !(ce.closest('.onl-pv-doc') || (ce.querySelector && ce.querySelector('.onl-pv-doc')))) { resetSelecting(); prev = null; return; }
    for (const [l, e] of pvTextLayers) {
      if (!l.isConnected) { pvTextLayers.delete(l); continue; }
      if (range.intersectsNode(l)) l.classList.add('selecting'); else if (l.classList.contains('selecting')) pvResetLayer(l, e);
    }
    // 这次动的是选区的开头还是末端：和上一次比，末端没变 → 动的是开头（往前拖）
    const modifyStart = prev && (range.compareBoundaryPoints(Range.END_TO_END, prev) === 0 || range.compareBoundaryPoints(Range.START_TO_END, prev) === 0);
    let anchor = modifyStart ? range.startContainer : range.endContainer;
    if (anchor.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode;
    if (!modifyStart && range.endOffset === 0) {
      do {
        while (anchor && !anchor.previousSibling) anchor = anchor.parentNode;
        anchor = anchor && anchor.previousSibling;
      } while (anchor && !anchor.childNodes.length);
    }
    const layer = anchor && anchor.parentElement && anchor.parentElement.closest('.textLayer');
    const end = layer && pvTextLayers.get(layer);
    if (end) {
      end.style.width = layer.style.width;
      end.style.height = layer.style.height;
      end.style.userSelect = 'text';
      anchor.parentElement.insertBefore(end, modifyStart ? anchor : anchor.nextSibling);
    }
    prev = range.cloneRange();
  });
}

// ---------- 插 python 代码块 ----------
// 把选中的那几行整行包进一个 python 代码块；没选东西 → 把光标这一行整行包进去
//   上面加一行 ```python，下面加一行 ```；选区（或光标）跟着原来的字往下挪一行，还停在原来那几个字上
// 例：光标在空行上 → 三行 ```python、空行、```，光标在中间那行
// 例：选中两行 a = 1、b = 2 → 这两行上面多一行 ```python，下面多一行 ```，还是选着 a = 1、b = 2
function insertPythonCodeblock(editor) {
  const from = editor.getCursor('from');
  const to = editor.getCursor('to');
  const start = { line: from.line, ch: 0 };
  const end = { line: to.line, ch: editor.getLine(to.line).length };
  editor.replaceRange('```python\n' + editor.getRange(start, end) + '\n```', start, end);
  editor.setSelection({ line: from.line + 1, ch: from.ch }, { line: to.line + 1, ch: to.ch });
}

// ---------- 代码块里补全前面写过的名字 ----------
// 光标在代码块里打字时，把这个代码块里、光标前面写过的名字（变量、参数、函数名……）列出来，回车或 Tab 补全
//   什么时候弹列表：光标前正在打的词（打 1 个字母就算）是前面写过的某个名字的开头，而且这个词自己前面没有完整写过
//   列表里的顺序：离光标近的（最后一次出现在后面的）在上面
//   不列：关键字（return、def 这些）
// 例：代码块前面写过 relative_advantage，后面打 re → 列表里有 relative_advantage，按 Tab 或回车 → 变成 relative_advantage
// 例：前面写过 relative_advantage，打 r → 列表里就有 relative_advantage
// 例：前面写过 df 和 df_train，打完 df → 不弹列表，按回车就是换行（df 已经是写过的名字，不当成要补全）；x 和 xs 也一样，打 x 不弹
// 用 Obsidian 自带的补全列表（EditorSuggest，和打 [[ 链接时弹的是同一种）

// 不列进补全的关键字（Python、JavaScript、C、Go、Rust 的）
const CODE_KEYWORDS = new Set(('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield '
  + 'abstract boolean break byte case catch char class const continue debugger default delete do double else enum export extends false final finally float for function goto if implements import in instanceof int interface let long native new null package private protected public return short static super switch synchronized this throw throws transient true try typeof var void volatile while with '
  + 'auto bool break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while '
  + 'fn func go defer map make new range chan type nil pub let mut use mod crate impl trait match where loop ref as dyn move unsafe').split(/\s+/));

// 一行是不是代码块的围栏行（``` 或 ~~~，可以写在引用或 callout 里，前面带 > ）
//   是 → { mark: 围栏用的字（` 或 ~）, len: 连着几个, info: 围栏后面写的语言名之类 }；不是 → null
// 例："```python" → { mark: '`', len: 3, info: 'python' }；"> ~~~~" → { mark: '~', len: 4, info: '' }；"a = 1" → null
function codeFence(text) {
  const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(text.replace(/^(\s*>)+/, ''));
  return m ? { mark: m[1][0], len: m[1].length, info: m[2].trim() } : null;
}

// 光标所在的这一行在不在代码块里：在 → 返回代码块开头那一行（```python 那行）的行号（从 0 数）；不在、或者光标就在围栏行上 → -1
//   从第一行往下数到光标这一行：碰到围栏行，没开着代码块 → 开一个；开着、这一行的围栏字和开头一样、个数不少于开头、后面什么都没写 → 关上
// 例：第 2 行 ```python、第 5 行 ```，光标在第 3 行 → 2；光标在第 6 行 → -1
// 例：代码块里写了一行 ```js → 后面写了语言名，不是结尾，代码块还开着
function codeBlockLineAt(editor, cursor) {
  let open = null;
  for (let i = 0; i <= cursor.line; i++) {
    const f = codeFence(editor.getLine(i));
    if (!f) continue;
    if (!open) { open = { line: i, mark: f.mark, len: f.len }; if (i === cursor.line) return -1; }
    else if (f.mark === open.mark && f.len >= open.len && !f.info) { open = null; if (i === cursor.line) return -1; }
  }
  return open ? open.line : -1;
}

// 光标前正在打的那个词；光标在一个词中间（后面紧跟着字母、数字、_、$）→ null；光标前不是词 → ''
// 例：一行是 "y = rel"，光标在最后 → 'rel'；光标在 "re|l" → null
function codeWordAt(editor, cursor) {
  const line = editor.getLine(cursor.line);
  if (/^[A-Za-z0-9_$]/.test(line.slice(cursor.ch))) return null;
  const m = /[A-Za-z_$][A-Za-z0-9_$]*$/.exec(line.slice(0, cursor.ch));
  return m ? m[0] : '';
}

// 代码块（开头那行是第 openLine 行）里、正在打的词前面写过的名字，离光标近的在前；不算正在打的这个词（它有 wordLen 个字）、关键字
//   一个字母的名字（x、i）也算：打 x 时用它判断"x 前面写过"，列表里不会出现它（列表里只放比正在打的词长的名字）
// 例：代码块里写了 "loss = 1\nloss_fn = f\nlo"，光标在 lo 后面 → ['loss_fn', 'loss']
function codeNamesBefore(editor, openLine, cursor, wordLen) {
  let text = '';
  for (let i = openLine + 1; i < cursor.line; i++) text += editor.getLine(i) + '\n';
  text += editor.getLine(cursor.line).slice(0, cursor.ch - wordLen);
  const last = new Map(), re = /[A-Za-z_$][A-Za-z0-9_$]*/g;
  let m;
  while ((m = re.exec(text))) {
    if (CODE_KEYWORDS.has(m[0])) continue;
    last.set(m[0], m.index);
  }
  return Array.from(last.entries()).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
}

class CodeVarSuggest extends EditorSuggest {
  constructor(app) {
    super(app);
    // 列表开着时按 Tab 也选中当前那一项（Obsidian 的补全列表自己只认回车）
    this.scope.register([], 'Tab', (evt) => { this.suggestions.useSelectedItem(evt); return false; });
  }

  // 每打一个字 Obsidian 都来问：要不要弹列表？要 → 返回正在打的那个词的位置；不要 → null（开着的列表关掉）
  onTrigger(cursor, editor) {
    const openLine = codeBlockLineAt(editor, cursor);
    const query = openLine < 0 ? null : codeWordAt(editor, cursor);
    if (!query) return null;
    const names = codeNamesBefore(editor, openLine, cursor, query.length);
    // 打的这个词前面已经完整写过 → 不弹：这时按回车是要换行（也是补全完以后列表不再弹出来的原因：补上的名字前面写过）
    if (names.includes(query)) return null;
    this._hits = names.filter((v) => v.startsWith(query));
    if (!this._hits.length) return null;
    return { start: { line: cursor.line, ch: cursor.ch - query.length }, end: cursor, query };
  }

  getSuggestions(context) {
    return (this._hits || []).filter((v) => v.startsWith(context.query));
  }

  renderSuggestion(value, el) {
    el.setText(value);
    el.addClass('onl-codevar-item');
  }

  // 选中了一项：把正在打的那个词换成这个名字，光标放到名字后面
  selectSuggestion(value) {
    const ctx = this.context;
    if (!ctx) return;
    ctx.editor.replaceRange(value, ctx.start, ctx.end);
    ctx.editor.setCursor({ line: ctx.start.line, ch: ctx.start.ch + value.length });
    this.close();
  }
}

// ---------- 代码块的颜色（照 claude.ai 渲染的代码页：白底，紫、蓝、橙、青四种颜色） ----------
// python 代码块：pyTokens 把代码一个词一个词分好类，编辑模式（pyColorExtension）、阅读模式（pyColorPost）都按它上色
//   紫（k）：关键字（import、def、return……）、函数里用到的 self、cls
//   蓝（f）：def 后面的函数名、内置函数（float、range、len……，前面没有点的）、__init__ 这种前后两道下划线的名字、装饰器（@torch.no_grad 整个）
//   橙（o）：class 后面的类名、class 那一行括号里的父类（nn.Module 整个）、def 括号里的参数名（包括 self）、lambda 的参数名、super、调用时写的参数名（dim=-1 里的 dim）
//   青（n）：数字、字符串、None、True、False
//   灰（c）：# 后面的注释
//   别的（变量、运算符、torch.exp 这种方法调用）：不上色，是正文的黑色
// 例：def forward(self, x, mask=None): → def 紫、forward 蓝、self x mask 橙、None 青
// 别的语言的代码块：还是 Obsidian 自己分类，只把颜色换成上面这几种（styles.css 里的 --code-keyword 等）

const PY_KEYWORDS = new Set('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '));
const PY_BUILTINS = new Set('abs all any ascii bin bool bytearray bytes callable chr classmethod compile complex delattr dict dir divmod enumerate eval exec filter float format frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len list locals map max memoryview min next object oct open ord pow print property range repr reversed round set setattr slice sorted staticmethod str sum tuple type vars zip __import__'.split(' '));

// 输入：一段 python 代码（代码块里的全部行，用 \n 连起来）
// 输出：要上色的那些词：[[开始位置, 结束位置, 颜色]]，颜色是 'k' 'f' 'o' 'n' 'c'，按位置从前到后
// 例：pyTokens('x = len(a, dim=1)') → [[4, 7, 'f'], [11, 14, 'o'], [15, 16, 'n']]
function pyTokens(text) {
  const out = [];
  const add = (a, b, c) => { if (b > a) out.push([a, b, c]); };
  // 括号一层一层记着：{ kind: 'def'（def 的参数括号）| 'class'（class 的父类括号）| 'call'（调用函数的括号）| 'other'（别的括号）, want: def 括号里下一个词是不是参数名 }
  const stack = [];
  let next = '';           // 'def' → 下一个词是函数名；'class' → 下一个词是类名
  let opener = '';         // 刚写完的函数名、类名后面紧跟的 ( 是 def 的还是 class 的
  let lambda = -1;         // 在 lambda 的参数里时，是第几层括号；不在 → -1
  let prev = '';           // 上一个不是空格的东西：'name'、')'、']'、'.'、别的符号
  let lineStart = true;    // 这一行到现在只有空格
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === '\n') { lineStart = true; i++; continue; }
    if (ch === ' ' || ch === '\t' || ch === '\r') { i++; continue; }
    const top = stack[stack.length - 1];
    // 注释：到这一行结束
    if (ch === '#') { let j = text.indexOf('\n', i); if (j < 0) j = n; add(i, j, 'c'); i = j; continue; }
    // 装饰器：@ 和后面用点连着的名字，一起是蓝色
    if (ch === '@' && lineStart) {
      const m = /^@[ \t]*[A-Za-z_][\w.]*/.exec(text.slice(i, i + 200));
      if (m) { add(i, i + m[0].length, 'f'); i += m[0].length; prev = 'name'; lineStart = false; continue; }
    }
    lineStart = false;
    // 字符串：可以带 r b u f 前缀，可以是三个引号
    const sm = /^([rRbBuUfF]{0,2})('''|"""|'|")/.exec(text.slice(i, i + 5));
    if (sm && (sm[1] === '' || !/[\w]/.test(text[i - 1] || ''))) {
      const q = sm[2];
      let j = i + sm[0].length;
      while (j < n) {
        if (text[j] === '\\') { j += 2; continue; }
        if (q.length === 1 && text[j] === '\n') break; // 单引号的字符串没写完就换行了 → 到这一行为止
        if (text.startsWith(q, j)) { j += q.length; break; }
        j++;
      }
      j = Math.min(j, n);
      add(i, j, 'n'); i = j; prev = 'value'; continue;
    }
    // 数字：前面不能紧跟着字母（x1 里的 1 不算）
    const nm = /^(0[xXoObB][0-9a-fA-F_]+|(\d[\d_]*\.?\d*|\.\d[\d_]*)([eE][+-]?\d+)?[jJ]?)/.exec(text.slice(i, i + 60));
    if (nm && /[\d.]/.test(ch) && (ch !== '.' || /\d/.test(text[i + 1] || ''))) {
      add(i, i + nm[0].length, 'n'); i += nm[0].length; prev = 'value'; continue;
    }
    // 名字
    const wm = /^[A-Za-z_]\w*/.exec(text.slice(i, i + 200));
    if (wm) {
      const w = wm[0], a = i, b = i + w.length;
      const afterDot = prev === '.';
      // 名字后面（跳过空格）是什么：判断 dim= 这种调用时写的参数名
      let k = b; while (text[k] === ' ' || text[k] === '\t') k++;
      const eq = text[k] === '=' && text[k + 1] !== '=';
      if (next === 'def') { add(a, b, 'f'); opener = 'def'; next = ''; }
      else if (next === 'class') { add(a, b, 'o'); opener = 'class'; next = ''; }
      else if (top && top.kind === 'def' && top.want) { add(a, b, 'o'); top.want = false; }
      else if (lambda >= 0 && stack.length === lambda) { add(a, b, PY_KEYWORDS.has(w) ? 'k' : 'o'); if (w !== 'lambda' && PY_KEYWORDS.has(w)) lambda = -1; }
      else if (top && top.kind === 'class') add(a, b, 'o');
      else if (top && top.kind === 'call' && eq && !afterDot) add(a, b, 'o');
      else if (w === 'None' || w === 'True' || w === 'False') add(a, b, 'n');
      else if (w === 'self' || w === 'cls') add(a, b, afterDot ? '' : 'k');
      else if (PY_KEYWORDS.has(w) && !afterDot) {
        add(a, b, 'k');
        if (w === 'def' || w === 'class') next = w;
        if (w === 'lambda') lambda = stack.length;
      }
      else if (w === 'super' && !afterDot) add(a, b, 'o');
      else if (/^__\w+__$/.test(w)) add(a, b, 'f');
      else if (PY_BUILTINS.has(w) && !afterDot) add(a, b, 'f');
      if (w !== 'def' && w !== 'class' && next === '' && opener && !(text[k] === '(')) opener = '';
      i = b; prev = 'name'; continue;
    }
    // 符号
    if (ch === '(' || ch === '[' || ch === '{') {
      let kind = 'other';
      if (ch === '(' && opener) { kind = opener; opener = ''; }
      else if (ch === '(' && (prev === 'name' || prev === ')' || prev === ']')) kind = 'call';
      stack.push({ kind, want: kind === 'def' });
    } else if (ch === ')' || ch === ']' || ch === '}') {
      stack.pop();
      if (lambda > stack.length) lambda = -1;
    } else if (ch === ',') {
      if (top && top.kind === 'def') top.want = true;
    } else if (ch === ':' && lambda >= 0 && stack.length === lambda) {
      lambda = -1;
    } else if (ch === '*' && top && top.kind === 'def' && top.want) {
      // *args、**kwargs：星号后面那个词还是参数名
      i++; prev = '*'; continue;
    } else if (ch === '=' && top && top.kind === 'def') {
      top.want = false;
    }
    if (ch === '.' && top && top.kind === 'class') add(i, i + 1, 'o'); // nn.Module 中间的点也是橙色
    prev = ch === '.' ? '.' : (ch === ')' || ch === ']') ? ch : 'op';
    i++;
  }
  return out;
}

// 围栏行写的语言是不是 python：```python、```py、```python3（大小写都行）
const PY_LANG = /^(python3?|py)(\s|$)/i;

// 编辑模式：笔记里每个 python 代码块，按 pyTokens 给每个词套上颜色（class 是 onl-py-k、onl-py-f……，颜色在 styles.css）；代码块里每一行加 class onl-py-line
//   什么时候重新涂：笔记改了，或者滚动了（只涂屏幕上看得见的代码块）
//   还没写结尾 ``` 的代码块（正在写）：从开头一直到笔记最后都算这个代码块，照样涂
//   写在引用、callout 里的代码块（每行前面有 > ）：去掉每行前面的 > 再分类
function pyColorExtension() {
  return OnlViewPlugin.fromClass(class {
    constructor(view) { this.decorations = pyColorDecos(view); }
    update(u) { if (u.docChanged || u.viewportChanged) this.decorations = pyColorDecos(u.view); }
  }, { decorations: (v) => v.decorations });
}

// 一篇笔记里的 python 代码块：[[第一行代码的行号, 最后一行代码的行号]]（行号从 1 数，不含围栏行）；同一篇没改过就用上次算的
const pyBlockCache = new WeakMap();
function pyBlocks(doc) {
  if (pyBlockCache.has(doc)) return pyBlockCache.get(doc);
  const blocks = [];
  let open = null;
  for (let ln = 1; ln <= doc.lines; ln++) {
    const f = codeFence(doc.line(ln).text);
    if (!f) continue;
    if (!open) open = { start: ln, mark: f.mark, len: f.len, py: PY_LANG.test(f.info) };
    else if (f.mark === open.mark && f.len >= open.len && !f.info) { if (open.py) blocks.push([open.start + 1, ln - 1]); open = null; }
  }
  if (open && open.py) blocks.push([open.start + 1, doc.lines]);
  pyBlockCache.set(doc, blocks);
  return blocks;
}

function pyColorDecos(view) {
  const doc = view.state.doc, decos = [];
  const lineMark = Decoration.line({ class: 'onl-py-line' });
  const marks = {};
  for (const [a, b] of pyBlocks(doc)) {
    if (a > b) continue;
    const from = doc.line(a).from, to = doc.line(b).to;
    if (!view.visibleRanges.some((r) => r.from <= to && r.to >= from)) continue;
    // 每一行去掉前面的 > 以后连起来；记下每一行在连起来的文字里从哪开始、在笔记里从哪开始
    const lines = [];
    let text = '';
    for (let ln = a; ln <= b; ln++) {
      const line = doc.line(ln), pre = /^(?:\s*>\s?)*/.exec(line.text)[0].length;
      lines.push({ at: text.length, len: line.length - pre, pos: line.from + pre });
      text += line.text.slice(pre) + '\n';
      decos.push(lineMark.range(line.from));
    }
    // 一个词可能跨好几行（三个引号的字符串）：一行一段地套
    let li = 0;
    for (const [s0, e0, c] of pyTokens(text)) {
      const mark = marks[c] || (marks[c] = Decoration.mark({ class: 'onl-py-' + c }));
      while (li < lines.length - 1 && lines[li + 1].at <= s0) li++;
      for (let j = li; j < lines.length && lines[j].at < e0; j++) {
        const L = lines[j], s = Math.max(s0, L.at), e = Math.min(e0, L.at + L.len);
        if (e > s) decos.push(mark.range(L.pos + s - L.at, L.pos + e - L.at));
      }
    }
  }
  return Decoration.set(decos, true);
}

// 阅读模式：每个 python 代码块（<pre><code class="language-python">）里的字，按 pyTokens 重新分好颜色（pyColorCode）
//   Obsidian 在这之后还会用它自带的高亮把代码块重写一遍（里面变成 class 是 token 的 span）→ 盯着这个代码块（MutationObserver），
//   看到里面又有 token 的 span 就再分一次
// 例：def f(x): → <span class="onl-py-k">def</span> <span class="onl-py-f">f</span>(<span class="onl-py-o">x</span>):
function pyColorPost(el) {
  el.querySelectorAll('pre > code').forEach((code) => {
    const m = /\blanguage-(\S+)/.exec(code.className);
    if (!m || !PY_LANG.test(m[1]) || code._onlPyWatch) return;
    pyColorCode(code);
    const watch = new MutationObserver(() => {
      if (!code.querySelector('.token')) return;
      watch.disconnect();
      pyColorCode(code);
      watch.observe(code, { childList: true, subtree: true });
    });
    watch.observe(code, { childList: true, subtree: true });
    code._onlPyWatch = watch;
  });
}

// 把代码块 code 里的字清空，按 pyTokens 一段一段放回去：要上色的词放进 <span class="onl-py-k"> 这种 span，别的照原样放文字
function pyColorCode(code) {
  const text = code.textContent;
  code.empty();
  let last = 0;
  for (const [a, b, c] of pyTokens(text)) {
    if (a > last) code.appendText(text.slice(last, a));
    code.createSpan({ cls: 'onl-py-' + c, text: text.slice(a, b) });
    last = b;
  }
  if (last < text.length) code.appendText(text.slice(last));
  code.addClass('onl-py-code');
}

// 把一个窗口的 ipcRenderer.send 换掉：发 print-to-pdf、而且 open 是真的时候
//   → 把 open 改成假再发（后台存完 PDF 就不用预览打开了），记下 filepath；
//   → 等后台回一条 print-to-pdf：这个路径指向的文件在 → 让访达打开它所在的文件夹、选中它
//   发别的消息、或者 open 本来就是假 → 照原样发
// 返回：换回原来那个 send 的函数；这个 ipcRenderer 已经换过了 → null
function pdfSendPatch(ipc) {
  if (!ipc || ipc._onlPdfSend) return null;
  const send = ipc.send;
  ipc.send = function (channel, ...args) {
    const opt = args[0];
    if (channel === 'print-to-pdf' && opt && opt.filepath && opt.open) {
      const file = opt.filepath;
      args[0] = Object.assign({}, opt, { open: false });
      ipc.once('print-to-pdf', () => {
        try { if (require('fs').existsSync(file)) require('electron').shell.showItemInFolder(file); }
        catch (e) { new Notice('打不开访达：' + e.message); }
      });
    }
    return send.call(this, channel, ...args);
  };
  ipc._onlPdfSend = true;
  return () => { ipc.send = send; delete ipc._onlPdfSend; };
}

// ---------- 编辑模式里，普通的方括号照原样显示 ----------
// Markdown 里 [文字][名字] 是一种链接：网址另外写在一行 [名字]: https://… 里
//   Obsidian 的编辑模式不看有没有那一行，见到两个方括号连着（中间隔一个空格也算）、或者方括号后面跟着冒号，就当成链接：
//   dp[i][j] 显示成 dpi，dp [ i - 1 ] [ j ] 显示成 dp  i - 1  [ j ]，i 变成紫色带下划线
// 哪些方括号不动（真的是链接，或者有别的意思）？
//   后面紧跟着 ( → [文字](网址)；[[双链]]；前面有 ! → 图片；[^1] → 脚注；前面有 \；这篇笔记里给里面的字写过 [名字]: 网址
//   其余 → 普通的方括号，照原样显示
// 例："dp[i][j] = dp [ i - 1 ] [ j ]"、"a[b[i]][j]"、"a[][i]"、"a[i]: 3"、"nums[i] [[双链]]"里的 [i] → 方括号都看得见，颜色和旁边的字一样
//
// 返回 doc 这篇笔记里要照原样显示的地方：[{ from, to }]，例："dp[i][j]" → "[i][j]" 从哪到哪
//   只列会显示错的那些（挨着另一对方括号，或者后面有冒号，自己或者套在里面的都算），单独一对 [i] 本来就对
const plainRefCache = new WeakMap(); // 笔记内容没变 → 用上次找到的
function plainRefs(doc) {
  if (plainRefCache.has(doc)) return plainRefCache.get(doc);
  const out = [], text = doc.toString();
  if (/\] ?\[|\]:/.test(text)) {
    // [名字]: 后面要像网址或文件（里面有 . / # 或 <）才算写过；"[i]: 3" 不算
    const names = new Set([...text.matchAll(/^ {0,3}\[(?!\^)([^\]\n]+)\]:\s*(?:<|\S*[./#])/gm)].map((m) => m[1].trim().toLowerCase()));
    let start = 0;
    for (const line of text.split('\n')) {
      if (/\] ?\[|\]:/.test(line)) for (const g of plainBrackets(line, names)) out.push({ from: start + g.from, to: start + g.to });
      start += line.length + 1;
    }
  }
  plainRefCache.set(doc, out);
  return out;
}
// 一行里要照原样显示的方括号：先找出最外层的每一对 [ ]（套在里面的跟着外面那对），再一对一对判断；挨着的几对连成一段
function plainBrackets(line, names) {
  const pairs = [];
  let deep = 0, from = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\') i++;
    else if (c === '[') { if (!deep++) from = i; }
    else if (c === ']' && deep && !--deep) pairs.push({ from, to: i + 1 });
  }
  const named = (p) => p && names.has(line.slice(p.from + 1, p.to - 1).trim().toLowerCase());
  const out = [];
  let run = -1;   // 这一对是挨着的几对普通方括号里的第几对（从 0 数）；前面那对是双链、图片、脚注 → 从头数
  let refTo = -1; // [文字][名字] 是真的链接 → 后面那对 [名字] 也不动
  pairs.forEach((p, i) => {
    const next = pairs[i + 1], prev = pairs[i - 1];
    const joins = (a, b) => a && b && /^ ?$/.test(line.slice(a.to, b.from));
    const inner = line.slice(p.from + 1, p.to - 1);
    const at = joins(prev, p) ? run + 1 : 0;
    run = -1;
    if (p.from === refTo) return;
    if (line[p.from - 1] === '!' || inner[0] === '^' || (inner[0] === '[' && inner.endsWith(']')) || inner.includes('](') || inner.includes('[[')) { if (line[p.from - 1] === '!' && joins(p, next)) refTo = next.from; return; }
    if (line[p.to] === '(' && at % 2 === 0) return; // a[i][j](k)：Obsidian 先把 [i][j] 当成一个链接，(k) 是普通字 → 这里不算 [文字](网址)
    if (joins(p, next) && named(next)) { refTo = next.from; return; }
    if (named(p)) return;
    run = at;
    const colon = line[p.to] === ':';
    if (!(colon || joins(p, next) || joins(prev, p) || /\] ?\[|\]:/.test(inner))) return;
    const last = out[out.length - 1], to = p.to + (colon ? 1 : 0);
    if (last && /^ ?$/.test(line.slice(last.to, p.from))) last.to = to; else out.push({ from: p.from, to });
  });
  return out;
}
// Obsidian 有一个编辑器组件专门把链接的方括号藏起来、给文字加下划线，它要画的东西放在自己的 decorations 里（它还有 tree，没有 tokenCache）
//   → 编辑器来取 decorations 时，把落在 plainRefs 里的"藏起来""加下划线"去掉，别的照给
// 返回 true：这次刚接上（编辑器要重画一次）
function plainRefPatch(view) {
  let fresh = false;
  for (const p of view.plugins || []) {
    const v = p.value, own = v && Object.getOwnPropertyDescriptor(v, 'decorations');
    if (!own || own.get || !('tree' in v) || 'tokenCache' in v) continue;
    let raw = v.decorations, from = null, doc = null, out = null;
    Object.defineProperty(v, 'decorations', {
      configurable: true, enumerable: true,
      set(x) { raw = x; },
      get() {
        if (from === raw && doc === view.state.doc) return out;
        from = raw; doc = view.state.doc; out = raw;
        const refs = plainRefs(doc);
        if (refs.length && raw && raw.update) for (const r of refs) {
          out = out.update({ filterFrom: r.from, filterTo: r.to, filter: (a, b, d) => !(a >= r.from && b <= r.to && ((d.spec.delimiters || []).some((x) => x.formatting === 'link') || d.spec.class === 'cm-underline')) });
        }
        return out;
      },
    });
    fresh = true;
  }
  return fresh;
}
function plainRefExtension() {
  const mark = Decoration.mark({ class: 'onl-plain-ref' });
  const draw = (doc) => Decoration.set(plainRefs(doc).map((r) => mark.range(r.from, r.to)));
  return Prec.highest(OnlViewPlugin.fromClass(class {
    constructor(view) { this.view = view; this.decorations = draw(view.state.doc); this.hook(); }
    update(u) { if (u.docChanged) this.decorations = draw(u.state.doc); this.hook(); }
    hook() { queueMicrotask(() => { if (!this.gone && plainRefPatch(this.view) && plainRefs(this.view.state.doc).length) this.view.dispatch({}); }); }
    destroy() { this.gone = true; }
  }, { decorations: (v) => v.decorations }));
}

// ---------- 折叠选中的一段字 ----------
// 选中一段字 → 右键"折叠"（或命令"折叠选中的部分 / 取消折叠"）→ 这段字两头各加一个记号，存在笔记里：<!--折叠-->这段字<!--/折叠-->
//   编辑模式：这段字收成一个浅浅的"···"；点一下展开，照常能改，开头留一个浅浅的向上箭头，再点收起（foldField）
//     展开还是收起不存进笔记，重新打开笔记时都是收起的
//   阅读模式：不显示这段字，也没有"···"（foldReadPost）
//   导出为 PDF：Obsidian 渲染之前先把这段字从原文里拿掉（foldPdfPatch）
//   插件的"导出为 Markdown"：导出的文件里没有这段字和记号（exportMarkdown 里调 cutFolds）
// 例："问题\n<!--折叠-->\n答案第一行\n答案第二行\n<!--/折叠-->\n下一题" → 编辑模式显示"问题"、"···"、"下一题"
const FOLD_OPEN = '<!--折叠-->', FOLD_CLOSE = '<!--/折叠-->';

// 一篇笔记的原文 text 里所有折叠：[{ from, openTo, closeFrom, to }]，都是从 0 数的字的位置
//   from 是开头记号的第一个字，openTo 是开头记号后面；closeFrom 是结尾记号的第一个字，to 是结尾记号后面；many：折了不止一行
//   只有开头记号、没有结尾记号 → 不算折叠
function findFolds(text) {
  const out = [];
  for (let i = text.indexOf(FOLD_OPEN); i >= 0;) {
    const j = text.indexOf(FOLD_CLOSE, i + FOLD_OPEN.length);
    if (j < 0) break;
    i = text.lastIndexOf(FOLD_OPEN, j); // 开头记号后面又是一个开头记号 → 前一个没有结尾，不算；不能一直连到下一个折叠的结尾
    out.push({ from: i, openTo: i + FOLD_OPEN.length, closeFrom: j, to: j + FOLD_CLOSE.length, many: text.slice(i, j).includes('\n') });
    i = text.indexOf(FOLD_OPEN, j + FOLD_CLOSE.length);
  }
  return out;
}

// text 去掉所有折叠的部分（连同记号）
//   折叠独占几行 → 这几行整个去掉；上下两行都有字、又不都是列表 → 中间留一个空行，两段字不会连成一段
// 例："甲\n<!--折叠-->\n乙\n<!--/折叠-->\n丙" → "甲\n\n丙"；"甲<!--折叠-->乙<!--/折叠-->丙" → "甲丙"
function cutFolds(text, folds = findFolds(text)) {
  if (!folds.length) return text;
  const li = /^\s*(?:[-*+]|\d+[.)])\s/;
  let out = '', at = 0;
  for (const f of folds) {
    out += text.slice(at, f.from);
    at = f.to;
    const own = (!out || out.endsWith('\n')) && (at >= text.length || text[at] === '\n');
    if (!own) continue;
    if (text[at] === '\n') at++;
    const above = out.slice(0, -1).split('\n').pop(), end = text.indexOf('\n', at), below = text.slice(at, end < 0 ? text.length : end);
    if (above.trim() && below.trim() && !(li.test(above) && li.test(below))) out += '\n';
  }
  return out + text.slice(at);
}

// 编辑模式里的小符号：open 是 false → "···"（点了展开）；true → 向上的箭头（点了收起）
//   at()：这个符号对应的折叠从哪开始；右键点它 → 记进 foldRight，右键菜单据此知道点的是哪个折叠（foldClicked）
//   block：这个符号画在引用框、表格格子里（foldBlocks 画的）→ 右键菜单是 Obsidian 给引用框、表格弹的那个，在里面加一项"取消折叠"
function foldMarkEl(view, open, at, block = false) {
  const el = view.dom.ownerDocument.createElement('span');
  el.className = 'onl-fold' + (open ? ' is-open' : '');
  setIcon(el, open ? 'chevron-up' : 'ellipsis');
  if (block) el.addEventListener('pointerdown', (e) => e.stopPropagation()); // 不让表格把这一下当成"点进格子"
  el.addEventListener('mousedown', (e) => {
    if (e.button || e.ctrlKey) { foldRight = { view, at: at(), time: Date.now() }; return; }
    e.preventDefault(); e.stopPropagation(); // 光标不跟着动
  });
  // 松开鼠标时才展开、收起，不是一按下就做：鼠标按着时 Obsidian 不把新露出来的行画成格式，看到的会是 ###、** 这些原始符号
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.button || e.ctrlKey) return;
    const p = at(), f = view.state.field(foldField).folds.find((x) => x.from === p);
    if (!f) return;
    if (open) foldClose(view, [f]); else foldOpen(view, f, true);
  });
  el.addEventListener('contextmenu', (e) => {
    const p = at();
    foldRight = { view, at: p, time: Date.now() };
    if (block) Menu.forEvent(e).addItem((i) => i.setTitle('取消折叠').setIcon('unfold-vertical').setSection('edit').onClick(() => foldCancel(view, view.state.field(foldField).folds.filter((x) => x.from === p))));
  });
  return el;
}
// 收起 folds 这几个展开着的折叠；光标在里面 → 移到折叠后面（不然接着打的字会打进看不见的地方）
function foldClose(view, folds) {
  const head = view.state.selection.main, f = folds.find((x) => head.to > x.from && head.from < x.to);
  foldMotion(view, folds[0], true, () => { view.dispatch({ effects: [...folds.map((x) => foldToggle.of({ at: x.from, open: false })), EditorView.scrollIntoView(folds[0].from)], selection: f ? { anchor: f.to } : undefined }); return folds[0]; });
}
// 展开 f 这个收着的折叠
//   clicked：true → 你用鼠标点的"···"；按退格展开的 → 不传，光标不动
//   点"···"时光标正紧挨在它后面（刚折好就是这样）→ 光标放到它前面，留在你点的地方；不挪的话，一展开光标就在答案的最下面
function foldOpen(view, f, clicked) {
  const s = view.state.selection.main, back = clicked && s.empty && s.head === f.to;
  foldMotion(view, f, false, () => { view.dispatch({ effects: foldToggle.of({ at: f.from, open: true }), selection: back ? { anchor: f.from } : undefined }); return f; });
}

// ── 折叠的动画：时长和曲线与左栏、目录的收起展开一致（先快后慢） ──
//   展开 → 后面的字从原来的位置平滑移到新位置；露出来的答案从上往下一行接一行由虚变实；左边的竖线从上往下长出来；"···"换成箭头时转一下
//   收起 → 反过来：答案的影子从下往上合拢、变淡，后面的字平滑移上来
//   只折了一行里的几个字 → 后面的字左右平滑挪开、合拢
//   系统开着"减弱动态效果" → 没有动画，直接变
//   连着点（上一次还没放完）→ 上一次的立刻停掉，从现在的样子重新开始
const FOLD_MS = 240, FOLD_EASE = 'cubic-bezier(.2, .8, .2, 1)';
const foldStill = (win) => win.matchMedia('(prefers-reduced-motion: reduce)').matches;
function foldPlay(view, el, frames, opt = {}) {
  const a = el.animate(frames, { duration: FOLD_MS, easing: FOLD_EASE, fill: 'backwards', ...opt });
  (view._onlFoldPlay = view._onlFoldPlay || []).push(a);
  return a;
}
function foldPlayStop(view) {
  for (const a of view._onlFoldPlay || []) a.cancel();
  view._onlFoldPlay = [];
  if (view._onlFoldGhost) { view._onlFoldGhost.remove(); view._onlFoldGhost = null; }
}
// 小符号刚换上：箭头 → 从朝下转到朝上；"···" → 从中间散开
function foldPlayMark(view, el, open) {
  const svg = el.querySelector('svg');
  if (svg) foldPlay(view, svg, open ? [{ transform: 'rotate(180deg)', opacity: 0.2 }, { transform: 'none', opacity: 1 }] : [{ transform: 'scaleX(.3)', opacity: 0 }, { transform: 'none', opacity: 1 }]);
}
// 一行里的几个字：展开 → 后面的字往右让开，露出来的字 text 跟着这条边从左往右现出来；收起 → 反过来，影子 ghost 从右往左合拢
//   width：那几个字有多宽；0（折了行，左右挪会乱）→ 只由虚变实
function foldPlayInline(view, mark, text, width, open, ghost) {
  if (!open) {
    if (!width || !mark) return;
    foldPlay(view, mark, [{ marginRight: width + 'px' }, { marginRight: '0px' }]);
    if (ghost) {
      const x = ghost._onlLeft, all = view.scrollDOM.clientWidth;
      foldGhostPlay(view, ghost, [{ clipPath: `inset(0 ${all - x - width}px 0 ${x}px)`, opacity: 0.8 }, { clipPath: `inset(0 ${all - x}px 0 ${x}px)`, opacity: 0 }]);
    }
    return;
  }
  const left = text.length ? text[0].getBoundingClientRect().left : 0, at = (x) => Math.max(0, Math.min(1, (x - left) / width));
  const spot = text.map((el) => { const r = el.getBoundingClientRect(); return [at(r.left), at(r.right)]; });
  text.forEach((el, i) => {
    foldPlay(view, el, [{ opacity: 0.1, filter: 'blur(2px)' }, { opacity: 1, filter: 'blur(0)' }]);
    if (!width) return;
    const [a, b] = spot[i], hide = 'inset(0 100% 0 0)', show = 'inset(0 0 0 0)';
    foldPlay(view, el, [{ clipPath: hide, offset: 0 }, { clipPath: hide, offset: a }, { clipPath: show, offset: Math.max(a, b) }, { clipPath: show, offset: 1 }]);
    if (i === text.length - 1) foldPlay(view, el, [{ marginRight: -width + 'px' }, { marginRight: '0px' }]);
  });
}
// 收起时的影子：把 els 照原样复制一份（字体、颜色也照抄），放进 view 的滚动区里，盖在原来的位置；放完动画就去掉
function foldGhost(view, els, top, height) {
  const ghost = view.dom.ownerDocument.createElement('div'), box = view.scrollDOM.getBoundingClientRect();
  ghost.className = view.contentDOM.className + ' onl-fold-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  for (const el of els) {
    const c = el.cloneNode(true), r = el.getBoundingClientRect(), css = view.dom.ownerDocument.defaultView.getComputedStyle(el);
    Object.assign(c.style, { position: 'absolute', margin: '0', boxSizing: 'border-box', top: r.top - top + 'px', left: r.left - box.left + 'px', width: r.width + 'px', height: r.height + 'px', font: css.font, color: css.color });
    if (css.display === 'inline') Object.assign(c.style, { lineHeight: r.height + 'px', whiteSpace: 'pre' });
    ghost.appendChild(c);
  }
  ghost._onlAt = { top, height };
  return ghost;
}
// 把影子放上去、放动画；min：影子最高只到屏幕上的哪里（上面已经是别的正文了，不能盖住）
function foldGhostPlay(view, ghost, frames, min = -Infinity) {
  if (!ghost.children.length) return;
  const box = view.scrollDOM.getBoundingClientRect(), { top, height } = ghost._onlAt, over = Math.max(0, min - top);
  if (height - over <= 0) return;
  for (const c of ghost.children) c.style.top = parseFloat(c.style.top) - over + 'px';
  Object.assign(ghost.style, { top: top + over - box.top + view.scrollDOM.scrollTop + 'px', left: view.scrollDOM.scrollLeft + 'px', width: view.scrollDOM.clientWidth + 'px', height: height - over + 'px' });
  view.scrollDOM.appendChild(ghost);
  view._onlFoldGhost = ghost;
  foldPlay(view, ghost, frames, { fill: 'both' }).onfinish = () => { ghost.remove(); if (view._onlFoldGhost === ghost) view._onlFoldGhost = null; };
}
// 一行里那几个字的影子：影子的左右边就是这几个字的左右边，这样才能从右往左合拢
function foldGhostInline(view, els) {
  const r = els.map((el) => el.getBoundingClientRect()), left = Math.min(...r.map((x) => x.left)), box = view.scrollDOM.getBoundingClientRect();
  const ghost = foldGhost(view, els, Math.min(...r.map((x) => x.top)), Math.max(...r.map((x) => x.height)));
  ghost._onlLeft = left - box.left;
  return ghost;
}
// 这几个字占了多宽；不在同一行里 → 0
function foldWidth(els) {
  const r = els.flatMap((el) => [...el.getClientRects()]).filter((x) => x.width);
  if (!r.length || r.some((x) => Math.abs(x.bottom - r[0].bottom) > 4)) return 0;
  return Math.max(...r.map((x) => x.right)) - Math.min(...r.map((x) => x.left));
}
// 展开以后，答案的开头在屏幕底下看不到 → 页面往上滚：能看到整个答案就停；答案太长 → 滚到小符号在最上面为止
//   r：展开的折叠从哪到哪；smooth：true → 平滑地滚，false（系统开着"减弱动态效果"）→ 直接到位
//   答案开头本来就看得见 → 不滚
function foldReveal(view, r, smooth) {
  if (view.measure) view.measure();
  const room = view.scrollDOM.getBoundingClientRect(), doc = view.state.doc, line = view.defaultLineHeight, start = doc.lineAt(r.from);
  if (view.scrollDOM.scrollHeight <= view.scrollDOM.clientHeight) return;
  let top = null, low = null, end = null;
  for (const el of view.contentDOM.children) {
    const p = view.posAtDOM(el), b = el.getBoundingClientRect();
    if (p <= r.from) { top = b.top; if (r.to <= start.to) low = (view.coordsAtPos(r.from) || b).bottom; } // 只折了一行里的字 → 答案从小箭头那里开始（字很长时这一行会折成很多行，不能看这一行的最下面）
    else if (low == null) low = b.bottom;                                    // 好几行 → 答案的第一行
    if (p > r.to) { end = b.top; break; }
  }
  if (top == null || low == null || low <= room.bottom) return;
  if (end == null) end = view.documentTop + view.lineBlockAt(r.to).bottom;
  view._onlMovedAt = Date.now() + 1; // 告诉 watchMdPos：这次是有意滚的，不要滚回去
  view.scrollDOM.scrollBy({ top: Math.max(0, Math.min(end - room.bottom + line, top - room.top - line)), behavior: smooth ? 'smooth' : 'auto' });
}
// 在 view 里做 run（真正展开、收起、折叠、取消折叠的那一下），并把变化前后的样子用动画连起来
//   f：变之前那段字从哪到哪 { from, to }；closing：true → 那段字要藏起来，false → 要露出来
//   run() 返回变之后的位置 { from, to }
function foldMotion(view, f, closing, run) {
  const win = view.dom.ownerDocument.defaultView;
  if (foldStill(win) || !view.dom.isConnected) { const r = run(); if (!closing && view.dom.isConnected) foldReveal(view, r, false); return; }
  foldPlayStop(view);
  const box = view.scrollDOM.getBoundingClientRect(), many = view.state.doc.sliceString(f.from, f.to).includes('\n');
  // r 这段字所在的几行，在屏幕上从哪到哪：量真的画出来的行（编辑器自己估的行高，刚展开时还没更新）
  //   它后面的第一行太靠下、没画出来 → 用编辑器估的
  const edge = (r) => {
    let top = null, bottom = null;
    for (const el of view.contentDOM.children) {
      const p = view.posAtDOM(el);
      if (p <= r.from) top = el.getBoundingClientRect().top;
      else if (p > r.to) { bottom = el.getBoundingClientRect().top; break; }
    }
    return { top: top == null ? view.documentTop + view.lineBlockAt(r.from).top : top, bottom: bottom == null ? view.documentTop + view.lineBlockAt(r.to).bottom : bottom };
  };
  const kids = () => [...view.contentDOM.children].map((el) => ({ el, r: el.getBoundingClientRect() })).filter((x) => x.r.height && x.r.bottom > box.top - 200 && x.r.top < box.bottom + 200);
  const inText = (r) => [...view.contentDOM.querySelectorAll('.onl-fold-in')].filter((el) => { const p = view.posAtDOM(el); return p >= r.from && p <= r.to; });
  const old = edge(f);
  let ghost = null, width = 0;
  if (closing && many) {
    // 要藏起来的那几行（只要屏幕上看得见的）照原样复制一份，盖在原来的位置上
    const els = kids().filter(({ el, r }) => r.top >= old.top - 1 && r.bottom <= old.bottom + 1 && r.bottom > box.top && r.top < box.bottom && !el.querySelector('.onl-fold.is-open')).map((x) => x.el);
    for (const el of view.scrollDOM.querySelectorAll('.onl-fold-bar')) { const r = el.getBoundingClientRect(); if (r.top >= old.top - 1 && r.bottom <= old.bottom + 1) els.push(el); }
    const top = Math.max(old.top, box.top);
    ghost = foldGhost(view, els, top, Math.min(old.bottom, box.bottom) - top);
  } else if (closing) {
    const els = inText(f);
    width = foldWidth(els);
    if (width) ghost = foldGhostInline(view, els);
  }
  const now = run();
  if (view.measure) view.measure(); // 马上按新的内容排好，不等下一帧
  const lines = kids(), bars = [...view.scrollDOM.querySelectorAll('.onl-fold-bar')].map((el) => ({ el, r: el.getBoundingClientRect() })); // 先全部量好，再放动画（动画会让量到的位置变）
  const fresh = edge(now), max = box.height * 0.7;
  const shift = Math.max(-max, Math.min(max, old.bottom - fresh.bottom));
  const mark = [...view.contentDOM.querySelectorAll('.onl-fold')].find((el) => view.posAtDOM(el) === now.from);
  if (mark) foldPlayMark(view, mark, !closing);
  if (Math.abs(shift) > 1) {
    const move = [{ transform: `translateY(${shift}px)` }, { transform: 'none' }];
    for (const { el, r } of [...lines, ...bars]) if (r.top >= fresh.bottom - 2) foldPlay(view, el, move);
  }
  if (!closing) foldReveal(view, now, true);
  if (!many) { const text = inText(now); foldPlayInline(view, mark, text, closing ? width : foldWidth(text), !closing, ghost); return; }
  if (closing) {
    const h = ghost._onlAt.height - Math.max(0, fresh.top - ghost._onlAt.top);
    foldGhostPlay(view, ghost, [{ height: h + 'px', opacity: 0.9 }, { opacity: 0, offset: 0.8 }, { height: Math.max(0, h - Math.abs(shift)) + 'px', opacity: 0 }], fresh.top);
    return;
  }
  // 露出来的那几行：越靠下的越晚一点开始，最晚的晚 90 毫秒
  const seen = lines.filter((x) => x.r.top >= old.bottom - 2 && x.r.bottom <= fresh.bottom + 2), h = Math.min(fresh.bottom, box.bottom) - old.bottom;
  for (const { el, r } of seen) foldPlay(view, el, [{ opacity: 0, transform: 'translateY(-6px)', filter: 'blur(3px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }], { delay: Math.max(0, Math.min(1, (r.top - old.bottom) / Math.max(1, h))) * 90 });
  for (const { el, r } of bars) {
    if (r.top >= fresh.top - 2 && r.bottom <= fresh.bottom + 2) foldPlay(view, el, [{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: FOLD_MS + 60 });
  }
}
let foldRight = null; // 最近一次右键点到的小符号：{ view 哪个编辑器, at 折叠从哪开始, time 什么时候 }
// 正在弹出的右键菜单是在 cm 里的小符号上点出来的 → 那个折叠；不是 → null
function foldClicked(cm) {
  const r = foldRight, v = cm.state.field(foldField, false);
  return (r && v && r.view === cm && Date.now() - r.time < 800 && v.folds.find((f) => f.from === r.at)) || null;
}
class FoldMark extends WidgetType {
  constructor(open) { super(); this.open = open; }
  eq(other) { return other.open === this.open; }
  toDOM(view) { const el = foldMarkEl(view, this.open, () => view.posAtDOM(el)); return el; }
  ignoreEvent(e) { return (e.type === 'mousedown' || e.type === 'click') && !e.button && !e.ctrlKey; }
}

// 展开或收起从 at 开始的那个折叠；open 是 true 展开、false 收起
const foldToggle = OnlStateEffect.define({ map: (v, m) => ({ at: m.mapPos(v.at, 1), open: v.open }) });

// 编辑模式里的折叠：记着这篇笔记有哪些折叠（folds）、哪几个展开着（open：开头记号的位置）、画什么（deco）
//   笔记改了 → 重新找一遍；展开着的跟着字一起挪位置
//   光标被别的东西放进收起的折叠里（点目录、搜索跳过去、查找）→ 展开，看得见光标在哪
const foldField = StateField.define({
  create: (state) => foldValue(state.doc.toString(), new Set()),
  update(value, tr) {
    let { folds, open } = value, changed = false;
    if (tr.docChanged) {
      folds = findFolds(tr.newDoc.toString());
      // 折叠的个数没变 → 第几个展开着，改完还是第几个（点进表格时 Obsidian 会把整个表格的原文重写一遍，按位置找会找不到）
      if (folds.length === value.folds.length) open = new Set(folds.filter((f, i) => value.open.has(value.folds[i].from)).map((f) => f.from));
      else open = new Set([...open].map((p) => tr.changes.mapPos(p, 1)));
      open = new Set([...open].filter((p) => folds.some((f) => f.from === p))); // 已经没有的折叠不再记着
      changed = folds.length > 0 || value.folds.length > 0;
    }
    if (!folds.length && !value.folds.length) return value;
    for (const e of tr.effects) if (e.is(foldToggle)) {
      open = new Set(open);
      if (e.value.open) open.add(e.value.at); else open.delete(e.value.at);
      changed = true;
    }
    if (tr.selection && !tr.effects.some((e) => e.is(foldToggle))) {
      const head = tr.newSelection.main.head;
      const f = folds.find((x) => head > x.from && head < x.to && !open.has(x.from));
      if (f) { open = new Set(open).add(f.from); changed = true; }
    }
    return changed ? foldValue(null, open, folds) : value;
  },
  provide: (f) => [
    Prec.highest(EditorView.decorations.from(f, (v) => v.deco)),
    // 光标不停在记号中间、收起的字中间，一步跨过去
    EditorView.atomicRanges.of((view) => view.state.field(f).skip),
  ],
});
function foldValue(text, open, folds = findFolds(text)) {
  const decos = [], under = [];
  for (const f of folds) {
    if (open.has(f.from)) {
      decos.push(Decoration.replace({ widget: new FoldMark(true) }).range(f.from, f.openTo));
      // 在一行里的 → 字下面一条浅浅的点线，看得出从哪到哪；好几行的 → 左边一条竖线（foldBars）
      if (!f.many && f.closeFrom > f.openTo) under.push(Decoration.mark({ class: 'onl-fold-in' }).range(f.openTo, f.closeFrom));
      decos.push(Decoration.replace({}).range(f.closeFrom, f.to));
    } else decos.push(Decoration.replace({ widget: new FoldMark(false) }).range(f.from, f.to));
  }
  // skip：光标一步跨过去的地方，只有记号和收起的字；不含点线，不然展开着的答案会被当成一整个，按一下退格全删掉
  return { folds, open, deco: Decoration.set([...decos, ...under], true), skip: Decoration.set(decos, true) };
}

// 光标紧挨着折叠时按退格、Delete（back 是 true → 退格）：
//   折叠收着 → 先展开，不会把看不见的字一下删掉
//   展开着、紧挨着其中一个记号 → 取消这个折叠（两个记号都去掉，字留着）
//   没挨着折叠、选中着字 → 照常删
function foldDelete(back) {
  return (view) => {
    const v = view.state.field(foldField, false), sel = view.state.selection.main;
    if (!v || !sel.empty || view.state.selection.ranges.length > 1) return false;
    const p = sel.head, f = v.folds.find((x) => (back ? p === x.to || p === x.openTo : p === x.from || p === x.closeFrom));
    if (!f) return false;
    if (v.open.has(f.from)) view.dispatch({ changes: foldRemove(view.state.doc, [f]) });
    else foldOpen(view, f);
    return true;
  };
}

// 一行原文 text 里成对的格式，按在整篇里的位置给出（base：这一行从哪开始）
//   返回 [{ from, to, a, b, open, close, kind }]：from～to 连两边的符号，a～b 是里面的字；kind 是 math（公式 $…$）、code（行内代码）、mark（粗体、斜体、删除线、高亮、下划线）
//   例："前 **重点** 后" → [{ from: 2, to: 8, a: 4, b: 6, open: '**', close: '**', kind: 'mark' }]
//   代码、公式里面的 *、= 不是格式 → 先把它们盖住再找后面的
function foldSpans(text, base) {
  const out = [];
  let t = text;
  const find = (re, kind, hide) => {
    for (const m of [...t.matchAll(re)]) {
      const i = base + m.index, open = m[1], close = m[3];
      out.push({ from: i, to: i + m[0].length, a: i + open.length, b: i + m[0].length - close.length, open, close, kind });
      if (hide) t = t.slice(0, m.index) + '\u0000'.repeat(m[0].length) + t.slice(m.index + m[0].length);
    }
  };
  find(/(?<!`)(`+)(?!`)(.*?[^`])(\1)(?!`)/g, 'code', true);
  find(/(?<![\\$])(\$)(?![$\s])((?:\\.|[^$\\])*?(?<!\s))(\$)(?![\d$])/g, 'math', true);
  find(/(\*\*)(?=[^\s*])(.+?)(?<=[^\s*])(\*\*)/g, 'mark');
  find(/(?<!\*)(\*)(?=[^\s*])([^*]+?)(?<=[^\s*])(\*)(?!\*)/g, 'mark');
  find(/(~~)(?=\S)(.+?)(?<=\S)(~~)/g, 'mark');
  find(/(==(?:\{(?:浅红|深红|暗红)\})?)(?=[^\s=])(.+?)(?<=[^\s=])(==)/g, 'mark');
  find(/(<u>)(.+?)(<\/u>)/g, 'mark');
  return out;
}

// 折叠的两头 from、to 落在格式的什么地方，要怎么挪、怎么补符号，去掉折叠的字以后剩下的才不会有落单的 **、`、$
//   碰到公式的一部分 → 把整个公式都折进来（公式里放不了记号）
//   格式里的字全选中了 → 两边的符号也一起折进来：选中 **重点** 里的"重点" → 折 "**重点**"
//   只选了里面的一部分，另一头在外面 → 在折叠的地方把格式断成两截，没折的那截照样是粗体：
//     "**重点两字** 后面" 选中"两字 后面" → "**重点**<!--折叠-->**两字** 后面<!--/折叠-->"（取消折叠时 foldRemove 会接回去）
//   选的全在里面、又没选满 → 不动，剩下的字还在两边的符号中间
//   断开的地方有空格 → 符号补在空格外面（"**粗 **" 这样挨着空格不算粗体）
// 返回 { from, to, a, b }：a 是开头记号那里要补的 [前面补什么, 往前跳过几个空格, 后面补什么, 往后跳过几个空格]，b 是结尾记号那里的
function foldFit(doc, from, to) {
  const list = () => { const x = doc.lineAt(from), y = doc.lineAt(to); return [...foldSpans(x.text, x.from), ...(y.from === x.from ? [] : foldSpans(y.text, y.from))]; };
  for (let again = true; again;) {
    again = false;
    const move = (x, y) => { if (x !== from || y !== to) { from = x; to = y; again = true; } };
    for (const p of list()) {
      if (to <= p.from || from >= p.to || (from <= p.from && to >= p.to)) continue; // 没碰到，或者连符号都已经选进来了
      if (p.kind === 'math') move(Math.min(from, p.from), Math.max(to, p.to));
      else if (from <= p.a && to >= p.b) move(Math.min(from, p.from), Math.max(to, p.to));
      else if (to <= p.a) move(from, p.from);   // 只碰到开头的符号 → 不算选中
      else if (from >= p.b) move(p.to, to);     // 只碰到结尾的符号
      if (from >= to) return null;
    }
  }
  const cutAt = (x, other) => list().filter((p) => x > p.a && x < p.b && !(other >= p.a && other <= p.b)).sort((p, q) => p.from - q.from);
  const join = (ps, x) => {
    const l = doc.lineAt(x), left = l.text.slice(0, x - l.from), right = l.text.slice(x - l.from);
    return ps.length ? [ps.map((p) => p.close).reverse().join(''), left.length - left.trimEnd().length, ps.map((p) => p.open).join(''), right.length - right.trimStart().length] : ['', 0, '', 0];
  };
  return { from, to, a: join(cutAt(from, to), from), b: join(cutAt(to, from), to) };
}

// 在 x 处放记号 mark，连同 foldFit 算出来要补的符号，写成要做的改动
function foldPut(x, mark, [close, left, open, right]) {
  return [...(left && close ? [{ from: x - left, insert: close }] : []), { from: x, insert: (left ? '' : close) + mark + (right ? '' : open) }, ...(right && open ? [{ from: x + right, insert: open }] : [])];
}

// 去掉 folds 这几个折叠的记号要做的改动：记号独占一行 → 连那一行的换行一起去掉
//   记号两边是同一种格式断成的两截（foldFit 断开的）→ 中间的符号也去掉，接回一段："**重点**<!--折叠-->**两字**" → "**重点两字**"
function foldRemove(doc, folds) {
  const seam = (a, b) => {
    const line = doc.lineAt(a), list = foldSpans(line.text, line.from), i = a - line.from, k = b - line.from;
    const x = line.from + line.text.slice(0, i).trimEnd().length, y = b + line.text.slice(k).length - line.text.slice(k).trimStart().length;
    const p = list.find((z) => z.to === x), q = list.find((z) => z.from === y);
    if (!p || !q || p.open !== q.open || p.kind === 'math') return [{ from: a, to: b }];
    return x === a && y === b ? [{ from: p.b, to: q.a }] : [{ from: p.b, to: x }, { from: a, to: b }, { from: y, to: q.a }].filter((z) => z.to > z.from);
  };
  const out = [], str = (a, b) => doc.sliceString(Math.max(0, a), Math.min(doc.length, b));
  for (const f of folds) {
    const lone = (a, b) => (a === 0 || str(a - 1, a) === '\n') && str(b, b + 1) === '\n';
    out.push(...(lone(f.from, f.openTo) ? [{ from: f.from, to: f.openTo + 1 }] : seam(f.from, f.openTo)));
    const last = (f.closeFrom === 0 || str(f.closeFrom - 1, f.closeFrom) === '\n') && (f.to === doc.length || str(f.to, f.to + 1) === '\n');
    out.push(...(last ? [{ from: f.closeFrom - 1 >= f.openTo + 1 ? f.closeFrom - 1 : f.closeFrom, to: f.to }] : seam(f.closeFrom, f.to)));
  }
  return out;
}

// 展开着的、不止一行的折叠：左边一条浅浅的竖线，从小箭头下面一直到最后一行
const foldBars = OnlLayer({
  above: false,
  class: 'onl-fold-bars',
  update: (u) => u.docChanged || u.geometryChanged || u.startState.field(foldField, false) !== u.state.field(foldField, false),
  markers(view) {
    const v = view.state.field(foldField, false);
    if (!v || !v.open.size) return [];
    const box = view.scrollDOM.getBoundingClientRect(), text = view.contentDOM.getBoundingClientRect(), out = [];
    const left = text.left + parseFloat(getComputedStyle(view.contentDOM).paddingLeft || 0) - box.left + view.scrollDOM.scrollLeft - 9;
    const y0 = view.documentTop - box.top + view.scrollDOM.scrollTop, doc = view.state.doc;
    for (const f of v.folds) {
      if (!f.many || !v.open.has(f.from)) continue;
      const own1 = doc.sliceString(f.openTo, f.openTo + 1) === '\n', own2 = doc.sliceString(f.closeFrom - 1, f.closeFrom) === '\n';
      const a = view.lineBlockAt(own1 ? f.openTo + 1 : f.from), b = view.lineBlockAt(own2 ? f.closeFrom - 1 : f.closeFrom);
      if (b.bottom > a.top) out.push(new RectangleMarker('onl-fold-bar', left, y0 + a.top, 2, b.bottom - a.top));
    }
    return out;
  },
});

// 编辑模式里，Obsidian 把 > [!note] 引用框（.cm-callout）、表格里光标不在的格子（.cm-table-widget 的 td、th）自己画成一块
//   注释记号在里面看不见，折叠的字却照样显示
//   → 里面有折叠：把引用框、那个格子重新画一遍，收着的折叠换成"···"，展开着的前面放小箭头
//   没有折叠、或者和上次画的一样 → 不动
function foldBlocks(view, plugin) {
  const v = view.state.field(foldField, false);
  if (!v) return;
  for (const block of view.contentDOM.querySelectorAll('.cm-callout')) {
    const inner = block.querySelector(':scope > .markdown-rendered');
    if (!inner) continue;
    const doc = view.state.doc, first = doc.lineAt(view.posAtDOM(block));
    let last = first;
    while (last.number < doc.lines && /^\s*>/.test(doc.line(last.number + 1).text)) last = doc.line(last.number + 1);
    const inside = () => { const a = view.posAtDOM(block); return view.state.field(foldField).folds.filter((f) => f.from >= a && f.to <= a + last.to - first.from); };
    foldRepaint(view, plugin, inner, first.from, last.to, inside, false);
  }
  for (const block of view.contentDOM.querySelectorAll('.cm-table-widget')) {
    block.querySelectorAll('tr').forEach((tr, row) => [...tr.children].forEach((td, col) => {
      const inner = [...td.children].find((x) => x.classList.contains('table-cell-wrapper') && !x.querySelector('.cm-editor'));
      const c = inner && foldCell(view, block, row, col);
      if (c) foldRepaint(view, plugin, inner, c.from, c.to, () => { const n = foldCell(view, block, row, col); return n ? n.folds : []; }, true);
    }));
  }
}
// 表格 block 的第 row 行（0 是表头）、第 col 格，在 view 的原文里从哪到哪、里面有哪些折叠；对不上 → null
function foldCell(view, block, row, col) {
  const doc = view.state.doc, n = doc.lineAt(view.posAtDOM(block)).number + row + (row ? 1 : 0); // 表头下面那行 |---| 不算一行
  if (n > doc.lines) return null;
  const line = doc.line(n), cuts = [];
  for (let i = 0; i < line.text.length; i++) { if (line.text[i] === '\\') i++; else if (line.text[i] === '|') cuts.push(i); }
  if (!/^\s*\|/.test(line.text)) cuts.unshift(-1);
  if (cuts[col] === undefined) return null;
  const from = line.from + cuts[col] + 1, to = line.from + (cuts[col + 1] === undefined ? line.text.length : cuts[col + 1]);
  return { from, to, folds: view.state.field(foldField).folds.filter((f) => f.from >= from && f.to <= to) };
}
// 把原文 from 到 to 这一段重新画进 inner；inside()：这一段里现在有哪些折叠（点小符号时原文可能已经变了，要重新数）
async function foldRepaint(view, plugin, inner, from, to, inside, cell) {
  const doc = view.state.doc, open = view.state.field(foldField).open, hit = inside();
  if (!hit.length && !inner._onlFold) return;
  let md = '', at = from;
  hit.forEach((f, i) => {
    const o = open.has(f.from);
    md += doc.sliceString(at, f.from) + `<span class="onl-fold-slot" data-i="${i}" data-open="${o ? 1 : ''}"></span>` + (o ? doc.sliceString(f.openTo, f.closeFrom) + '<span class="onl-fold-end"></span>' : '');
    at = f.to;
  });
  md += doc.sliceString(at, to);
  if (inner._onlFold === md) return;
  inner._onlFold = md;
  // 重新画好之前不露出答案；上次就是我们画的（答案该藏的已经藏好了）→ 不用藏，免得闪一下
  if (!inner._onlOpen) inner.style.visibility = 'hidden';
  if (inner._onlChild) inner._onlChild.unload();
  const child = inner._onlChild = new MarkdownRenderChild(inner), box = createDiv();
  child.load();
  const file = [...plugin.outlines.keys()].find((x) => x.editor && x.editor.cm === view);
  // 格子里的字放进一个一格的表格里画：和 Obsidian 画格子的办法一样，"- "开头的字不会变成列表
  await MarkdownRenderer.render(plugin.app, cell ? `| ${md.trim()} |\n| - |` : md, box, file && file.file ? file.file.path : '', child);
  if (inner._onlFold !== md) return; // 画的时候又变了 → 用后来那次的
  // Obsidian 画引用框时还做了两件事，重新画以后要补上：
  //   打勾框记着自己是原文的第几行（data-line），点了才能把 [ ] 改成 [x] 写进笔记
  //   指向没有的页的链接变淡（is-unresolved）
  if (!cell) {
    const rows = [];
    let code = false;
    for (let n = doc.lineAt(from).number, k = n; n <= doc.lineAt(to).number; n++) {
      const l = doc.line(n), t = l.text.replace(/^(?:\s*>)+/, '');
      if (/^\s*(?:```|~~~)/.test(t)) code = !code;
      if (!code && /^\s*(?:[-*+]|\d+[.)])\s+\[.\](?:\s|$|<)/.test(t) && !hit.some((f) => !open.has(f.from) && f.from < l.from && f.to > l.from)) rows.push(n - k);
    }
    const tasks = box.querySelectorAll('.task-list-item-checkbox');
    if (tasks.length === rows.length) tasks.forEach((x, i) => x.setAttribute('data-line', rows[i]));
  }
  const path = file && file.file ? file.file.path : '';
  box.querySelectorAll('a.internal-link').forEach((a) => {
    const link = (a.getAttribute('data-href') || a.getAttribute('href') || '').split('#')[0];
    if (link && !plugin.app.metadataCache.getFirstLinkpathDest(link, path)) a.classList.add('is-unresolved');
  });
  const marks = [];
  box.querySelectorAll('.onl-fold-slot').forEach((slot) => {
    const i = +slot.dataset.i, mark = marks[i] = foldMarkEl(view, !!slot.dataset.open, () => { const f = inside()[i]; return f ? f.from : -1; }, true);
    slot.replaceWith(mark);
    // 展开着、只折了一行里的几个字 → 这几个字包起来，字下面有浅浅的点线，和正文里一样
    const end = slot.dataset.open && [...mark.parentElement.children].find((x) => x.className === 'onl-fold-end' && mark.compareDocumentPosition(x) & 4);
    if (!end) return;
    const text = createSpan({ cls: 'onl-fold-in' });
    while (mark.nextSibling !== end) text.appendChild(mark.nextSibling);
    end.replaceWith(text);
  });
  box.querySelectorAll('.onl-fold-end').forEach((x) => x.remove());
  // 只有"哪些展开着"变了（你点了小符号）→ 放动画；第一次画、改了字 → 直接换上
  const was = inner._onlOpen, is = hit.map((f) => open.has(f.from)), n = was && was.length === is.length ? is.findIndex((x, i) => x !== was[i]) : -1;
  inner._onlOpen = is;
  const host = [...view.contentDOM.children].find((x) => x.contains(inner)), play = n >= 0 && host && inner.offsetHeight && !foldStill(view.dom.ownerDocument.defaultView);
  const near = (m) => (m && m.nextElementSibling && m.nextElementSibling.classList.contains('onl-fold-in') ? [m.nextElementSibling] : []);
  if (play) foldPlayStop(view);
  const bottom = play && host.getBoundingClientRect().bottom, prev = play && was[n] ? near(inner.querySelectorAll('.onl-fold')[n]) : [];
  // 格子里的字本来就折成了几行 → 不左右挪
  const flat = !cell || inner.offsetHeight < 1.8 * parseFloat(getComputedStyle(inner).lineHeight);
  const width = flat ? foldWidth(prev) : 0, ghost = width ? foldGhostInline(view, prev) : null;
  const made = cell ? box.querySelector('th') : box;
  if (made) inner.replaceChildren(...made.childNodes);
  inner.style.visibility = '';
  if (!play) return;
  const text = near(marks[n]), shift = bottom - host.getBoundingClientRect().bottom;
  foldPlayMark(view, marks[n], is[n]);
  const one = !cell || inner.offsetHeight < 1.8 * parseFloat(getComputedStyle(inner).lineHeight), wide = is[n] ? (one ? foldWidth(text) : 0) : width;
  if (cell && wide) foldPlay(view, inner, [{ whiteSpace: 'nowrap' }, { whiteSpace: 'nowrap' }]); // 格子慢慢变宽时，字不要先掉到第二行
  foldPlayInline(view, marks[n], text, wide, is[n], ghost);
  if (Math.abs(shift) > 1) for (let el = host.nextElementSibling; el; el = el.nextElementSibling) foldPlay(view, el, [{ transform: `translateY(${shift}px)` }, { transform: 'none' }]);
}
// 光标在表格的一个格子里时，这个格子是一个小编辑器 view，有它自己的一份"哪些展开着"
//   push 是 false（刚点进格子）→ 照整篇笔记那一份；是 true（在格子里展开、收起了）→ 整篇笔记那一份照格子的
function foldCellSync(view, push) {
  const td = view.dom.closest('td, th'), block = td && td.closest('.cm-table-widget'), host = block && block.closest('.cm-editor');
  const outer = host && EditorView.findFromDOM(host);
  if (!outer || outer === view) return;
  const row = [...block.querySelectorAll('tr')].indexOf(td.parentElement), c = foldCell(outer, block, row, [...td.parentElement.children].indexOf(td));
  const mine = view.state.field(foldField, false);
  if (!c || !mine || mine.folds.length !== c.folds.length) return;
  const theirs = outer.state.field(foldField).open, effects = [];
  mine.folds.forEach((f, i) => {
    const a = mine.open.has(f.from), b = theirs.has(c.folds[i].from);
    if (a !== b) effects.push(foldToggle.of(push ? { at: c.folds[i].from, open: a } : { at: f.from, open: b }));
  });
  if (effects.length) (push ? outer : view).dispatch({ effects });
}

// 折叠变了（折了、取消了、展开、收起、换了一篇笔记）→ 引用框、表格格子重新画；0.1 秒后目录跟着重画：收着的折叠里的标题，目录里不列（FloatingOutline 的 headingsFor）
//   为什么等 0.1 秒：打字时每个字都会让折叠的位置变，连着变只重画一次
function foldWatch(plugin) {
  return OnlViewPlugin.fromClass(class {
    constructor(view) { this.view = view; queueMicrotask(() => foldCellSync(view, false)); if ((view.state.field(foldField, false) || { folds: [] }).folds.length) this.outline(); }
    update(u) {
      const b = u.state.field(foldField, false);
      if (!b || u.startState.field(foldField, false) === b) return;
      queueMicrotask(() => { foldBlocks(this.view, plugin); foldCellSync(this.view, true); });
      this.outline();
    }
    outline() {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => { for (const o of plugin.outlines.values()) if (!o.isPdf && o.view.editor && o.view.editor.cm === this.view) o.rebuild(); }, 100);
    }
    destroy() { clearTimeout(this.timer); }
  });
}

// 你在编辑器里删字、打字换掉选中的字、粘贴、拖动时，管好折叠两头的记号（记号你看不见，不知道自己删到了它）：
//   只删到了一头的记号（从答案中间选到折叠外面，删掉）→ 这个记号留着，其余照删；不然折叠会一直连到后面去
//   两头都删到了（整个折叠都选中了）→ 照删
//   删完里面一个字都不剩 → 两头的记号也去掉，不留空的小箭头
//   粘贴进来的字里只有一头的记号（复制了半个折叠）→ 这个记号不粘
//   撤销、重做、插件自己改原文 → 不管
const foldGuard = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !['delete', 'input', 'move'].some((e) => tr.isUserEvent(e)) || tr.startState.selection.ranges.length > 1) return tr;
  const v = tr.startState.field(foldField, false), doc = tr.startState.doc, list = [], paste = tr.isUserEvent('input.paste') || tr.isUserEvent('input.drop') || tr.isUserEvent('move');
  let changed = false;
  tr.changes.iterChanges((from, to, a, b, text) => {
    let insert = text;
    if (paste && text.length) {
      const str = text.toString(), whole = findFolds(str);
      const clean = str.replace(/<!--\/?折叠-->/g, (m, i) => (whole.some((f) => i === f.from || i === f.closeFrom) ? m : ''));
      if (clean !== str) { insert = clean; changed = true; }
    }
    list.push({ from, to, insert, size: insert.length });
  });
  const cut = (a, b) => list.some((c) => c.from < b && c.to > a), keep = [];
  for (const f of (v ? v.folds : [])) {
    const head = cut(f.from, f.openTo), tail = cut(f.closeFrom, f.to);
    if (head === tail) continue;
    let [a, b] = head ? [f.from, f.openTo] : [f.closeFrom, f.to];
    const line = doc.lineAt(a);
    if (line.from === a && line.to === b) { a = Math.max(0, a - 1); b = Math.min(doc.length, b + 1); } // 记号自己占一行 → 前后的换行也留着
    keep.push([a, b]); changed = true;
  }
  if (!changed && !(v && v.folds.length && list.some((c) => c.to > c.from))) return tr;
  let set = tr.changes, first = tr;
  if (changed) {
    const out = [];
    for (const c of list) {
      let p = c.from, insert = c.insert;
      for (const [a, b] of keep) {
        if (b <= p || a >= c.to) continue;
        out.push({ from: p, to: Math.max(p, a), insert }); insert = '';
        p = b;
      }
      if (p < c.to || insert) out.push({ from: Math.min(p, c.to), to: c.to, insert });
    }
    set = tr.startState.changes(out);
    first = { changes: set, selection: { anchor: set.mapPos(list[0].from, -1) + list[0].size }, annotations: Transaction.userEvent.of(tr.annotation(Transaction.userEvent)), scrollIntoView: true };
  }
  const now = set.apply(doc), str = now.toString(), old = v ? v.folds.filter((f) => doc.sliceString(f.openTo, f.closeFrom).trim()).map((f) => set.mapPos(f.from, 1)) : [];
  const empty = findFolds(str).filter((f) => old.includes(f.from) && !str.slice(f.openTo, f.closeFrom).trim());
  return empty.length ? [first, { changes: foldRemove(now, empty), sequential: true }] : first;
});

// 选中一大段按 ⌘B 加粗（或者高亮、删除线、斜体）→ Obsidian 给每一行分别包上符号，折叠的记号那一行也被包了："**<!--折叠-->**"
//   → 这一行两边的符号去掉，只留记号；不然阅读模式里折叠的字去掉以后，会剩下光秃秃的 **
const foldBare = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.isUserEvent('undo') || tr.isUserEvent('redo')) return tr;
  let wrapped = false;
  tr.changes.iterChanges((a, b, c, d, text) => { if (text.length && /[*=~`<]/.test(text.toString())) wrapped = true; });
  if (!wrapped) return tr;
  const changes = [];
  for (const m of tr.newDoc.toString().matchAll(/^(\*\*\*|\*\*|\*|~~|==(?:\{[^}\n]*\})?|`|<u>)(<!--\/?折叠-->)(\*\*\*|\*\*|\*|~~|==|`|<\/u>)$/gm)) changes.push({ from: m.index, to: m.index + m[1].length }, { from: m.index + m[1].length + m[2].length, to: m.index + m[0].length });
  if (!changes.length) return tr;
  // 去掉以后和按之前一模一样 → 说明别的行本来就都加粗了，只有记号那几行没有，Obsidian 才去包它们
  //   你再按一次 ⌘B 是想取消加粗 → 把选中的这些行的粗体去掉
  const doc = tr.startState.doc, now = tr.newDoc, clean = tr.startState.changes([]).constructor.of(changes, now.length).apply(now);
  if (!clean.eq(doc)) return [tr, { changes, sequential: true }];
  const sel = tr.startState.selection.main, open = now.sliceString(changes[0].from, changes[0].to), off = [];
  for (let n = doc.lineAt(sel.from).number; n <= doc.lineAt(sel.to).number; n++) {
    const l = doc.line(n);
    for (const p of foldSpans(l.text, l.from)) if (p.open === open && p.from < sel.to && p.to > sel.from) off.push({ from: p.from, to: p.a }, { from: p.b, to: p.to });
  }
  return off.length ? { changes: off, scrollIntoView: true } : [tr, { changes, sequential: true }];
});

function foldExtension(plugin) {
  return [foldField, foldGuard, foldBare, foldBars, foldWatch(plugin), Prec.highest(keymap.of([{ key: 'Backspace', run: foldDelete(true) }, { key: 'Delete', run: foldDelete(false) }]))];
}

// 光标、选中的字碰到了哪些折叠（挨着也算）→ 有就是"取消折叠"；没有 → 空
function foldsAtSelection(cm) {
  const v = cm.state.field(foldField, false), s = cm.state.selection.main;
  return v ? v.folds.filter((f) => s.from <= f.to && s.to >= f.from) : [];
}

// 选中的字要不要给"折叠"：选了字，而且有一部分不在 at 这几个折叠里面 → 要
function foldWanted(cm, at) {
  const doc = cm.state.doc, s = cm.state.selection.main;
  if (s.empty) return false;
  let rest = '', p = s.from;
  for (const f of at) { rest += doc.sliceString(p, Math.max(p, f.from)); p = Math.max(p, f.to); }
  return (rest + doc.sliceString(Math.min(p, s.to), s.to)).trim() !== '';
}

// 取消 folds 这几个折叠：记号去掉，字留着
function foldCancel(cm, folds) {
  const v = cm.state.field(foldField), set = cm.state.changes(foldRemove(cm.state.doc, folds)), run = () => { cm.dispatch({ changes: set }); return { from: set.mapPos(folds[0].from), to: set.mapPos(folds[0].to) }; };
  if (folds.length === 1 && !v.open.has(folds[0].from)) foldMotion(cm, folds[0], false, run); else run();
}

// 折叠 cm 里选中的字
//   选中一行里的几个字 → 只折这几个字
//   选中整行、好几行 → 从行首、到行末的那一头，记号另起一行（标题、列表、代码块才不会被记号弄坏）
//   在表格的一个格子里、在 > 引用框里选的 → 记号不另起一行（另起一行会把格子、引用框断开）；整个引用框都选中了 → 照整行折
//   选中的一头在代码块或 $$ 公式块里 → 把整个代码块、公式块一起折：记号写在它们里面不起作用
//   一头在表格里、又选了好几行 → 把整个表格一起折，同样的原因
//   选中的一头在公式、粗体、行内代码里面 → 见 foldFit
//   选中的范围里已经有折叠 → 里面的记号去掉，合成一个大的；只盖住了一半 → 从那个折叠的开头（结尾）算起
function foldSelection(cm) {
  const doc = cm.state.doc, s = cm.state.selection.main;
  const inner = s.empty ? [] : foldsAtSelection(cm).filter((f) => f.to > s.from && f.from < s.to);
  let { from, to } = s;
  if (to > from && doc.lineAt(to).from === to) to--; // 选到了下一行的行首 → 不算选中下一行
  if (from >= to || !doc.sliceString(from, to).trim()) { new Notice('先选中要折叠的字'); return; }
  for (const f of inner) { from = Math.min(from, f.from); to = Math.max(to, f.to); }
  const a = doc.lineAt(from).number, b = doc.lineAt(to).number;
  let fence = null, table = null;
  const grow = (x, y) => { if ((from > doc.line(x).from && from <= doc.line(y).to) || (to >= doc.line(x).from && to < doc.line(y).to)) { from = Math.min(from, doc.line(x).from); to = Math.max(to, doc.line(y).to); } };
  for (let n = 1; n <= doc.lines; n++) {
    const t = doc.line(n).text;
    const isRow = !fence && /^\s*\|/.test(t);
    if (isRow && !table) table = n;
    if (table && (!isRow || n === doc.lines)) { if (b > a) grow(table, isRow ? n : n - 1); table = null; }
    const c = codeFence(t), m = /^\s*\$\$\s*$/.test(t);
    if (!fence) { if (c) fence = { n, mark: c.mark, len: c.len }; else if (m) fence = { n, mark: '$$' }; }
    else if (fence.mark === '$$' ? m : c && c.mark === fence.mark && c.len >= fence.len && !c.info) { grow(fence.n, n); fence = null; }
  }
  if (doc.line(1).text === '---' && doc.lineAt(from).number === 1) { new Notice('最上面的笔记属性不能折叠'); return; }
  const cell = !!cm.dom.closest('.table-cell-wrapper, td, th'), quote = /^\s*>/;
  const la = doc.lineAt(from), lb = doc.lineAt(to);
  const inQuote = quote.test(la.text) && quote.test(lb.text) && !(from === la.from && to === lb.to
    && (la.number === 1 || !quote.test(doc.line(la.number - 1).text)) && (lb.number === doc.lines || !quote.test(doc.line(lb.number + 1).text)));
  // 引用框里从行首选起 → 跳过 > 和 - 、1. 、## 这些开头的记号，从字开始折
  if (inQuote) from = Math.max(from, la.from + /^(?:\s*>\s?)+(?:\[![^\]]*\][-+]?\s*|(?:[-*+]|\d+[.)])\s+|#+\s+)?/.exec(la.text)[0].length);
  const fit = from < to && foldFit(doc, from, to);
  if (!fit) { new Notice('先选中要折叠的字'); return; }
  ({ from, to } = fit);
  const old = (cm.state.field(foldField, false) || { folds: [] }).folds.filter((f) => f.to > from && f.from < to); // 整块代码、表格折进来时带进来的折叠也算
  const many = lb.number > la.number, whole = from === la.from && to === lb.to, own = !cell && !inQuote && (many || whole);
  const own1 = own && from === la.from, own2 = own && to === lb.to;
  const set = cm.state.changes([...foldRemove(doc, old), ...foldPut(from, FOLD_OPEN + (own1 ? '\n' : ''), fit.a), ...foldPut(to, (own2 ? '\n' : '') + FOLD_CLOSE, fit.b)]);
  const start = findFolds(set.apply(doc).toString()).find((f) => f.from >= set.mapPos(from, -1)).from;
  foldMotion(cm, { from, to }, true, () => {
    cm.dispatch({ changes: set, selection: { anchor: set.mapPos(to, 1) }, effects: foldToggle.of({ at: start, open: false }) });
    return { from: start, to: set.mapPos(to, 1) };
  });
}

// 阅读模式：Obsidian 每画好笔记里的一块（一段、一个列表、一个代码块……）就调一次；el 是这一块，ctx.getSectionInfo(el) 说它是原文的哪几行
//   这一块整个在折叠里 → 藏起来
//   只有一部分在折叠里 → 去掉折叠的部分，把剩下的重新画一遍
//   和折叠不挨着 → 不动
function foldReadPost(plugin) {
  return (el, ctx) => {
    // 编辑模式里刚画好的引用框、表格格子：等它放进编辑器（微任务），再看里面有没有折叠
    const block = ctx.containerEl && ctx.containerEl.classList && (ctx.containerEl.classList.contains('cm-callout') || ctx.containerEl.classList.contains('cm-table-widget')) ? ctx.containerEl : null;
    if (block) {
      el._onlFold = el._onlOpen = undefined; // 里面是 Obsidian 重新画的，不是上次 foldRepaint 画的了
      const go = () => { const host = block.isConnected && block.closest('.cm-editor'), view = host && EditorView.findFromDOM(host); if (view) foldBlocks(view, plugin); return !!view; };
      queueMicrotask(() => { if (!go()) setTimeout(go, 0); });
      return undefined;
    }
    const info = ctx.getSectionInfo(el);
    if (!info || !info.text.includes(FOLD_OPEN)) return undefined;
    const lines = info.text.split('\n');
    let from = 0;
    for (let i = 0; i < info.lineStart; i++) from += lines[i].length + 1;
    let to = from - 1;
    for (let i = info.lineStart; i <= info.lineEnd && i < lines.length; i++) to += lines[i].length + 1;
    const hit = findFolds(info.text).filter((f) => f.from < to && f.to > from);
    if (!hit.length) return undefined;
    // 这一块的原文去掉折叠的部分；折叠从上一块开始、到下一块才结束时，只算在这一块里的那截
    const rest = cutFolds(info.text.slice(from, to), hit.map((f) => ({ from: Math.max(0, f.from - from), to: Math.min(to, f.to) - from })));
    el.empty();
    if (!rest.trim()) { el.addClass('onl-fold-hidden'); return undefined; }
    const child = new MarkdownRenderChild(el);
    ctx.addChild(child);
    return MarkdownRenderer.render(plugin.app, rest, el, ctx.sourcePath, child);
  };
}

// 导出为 PDF：Obsidian 的导出框（MarkdownView 的 printToPdf 打开的）点了导出以后，在 print 里用 vault.cachedRead 读一次这篇笔记，再渲染
//   → 换掉这个导出框的 print：它读这篇笔记的那一下，给它去掉了折叠部分的原文；读完马上换回来，别处读笔记不受影响
// 返回：换回原来的 printToPdf 的函数；这个版本的 Obsidian 没有 printToPdf → null
function foldPdfPatch() {
  const proto = MarkdownView.prototype, old = proto.printToPdf;
  if (typeof old !== 'function') return null;
  const mine = function (...args) {
    const open = Modal.prototype.open;
    Modal.prototype.open = function () {
      Modal.prototype.open = open;
      const modal = this, print = modal.print;
      if (typeof print === 'function') modal.print = function (...a) {
        const vault = modal.app.vault, own = Object.prototype.hasOwnProperty.call(vault, 'cachedRead'), read = vault.cachedRead;
        vault.cachedRead = async (f) => { const t = await read.call(vault, f); return f === modal.file ? cutFolds(t) : t; };
        try { return print.apply(modal, a); } finally { if (own) vault.cachedRead = read; else delete vault.cachedRead; }
      };
      return open.call(modal);
    };
    try { return old.apply(this, args); } finally { Modal.prototype.open = open; }
  };
  proto.printToPdf = mine;
  return () => { if (proto.printToPdf === mine) proto.printToPdf = old; };
}
