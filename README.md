> 这是 [onenote-layout](https://github.com/Solomenn/onenote-layout) 的测试仓库：只放代码和 Mac 测试（`.github/workflows/mac-test.yml`、`ci-mac/`），不含笔记和设置。

# OneNote 布局 (onenote-layout)

- `plugin/` —— Obsidian 插件成品（main.js / manifest.json / styles.css / pdfium-worker.js / pdfium.wasm，和 sounds、third-party、tufte、tyl 四个文件夹），整个拷贝到 `.obsidian/plugins/onenote-layout/`（Windows 上是 `.obsidian\plugins\onenote-layout\`）即可安装。
- `plugin/onel-add.ps1` —— Windows 资源管理器右键「添加到 Obsidian」运行的脚本：把选中的 PDF 或 .md 交给插件，复制进「临时」。双击 `plugin/右键-安装.reg` 装上这个右键菜单，双击 `plugin/右键-卸载.reg` 去掉。
- `plugin/添加到 Obsidian.workflow` —— Mac 访达右键「快速操作 → 添加到 Obsidian」，作用和 `onel-add.ps1` 一样。安装：在访达里双击它，点「安装」（或者在终端运行 `cp -R "plugin/添加到 Obsidian.workflow" ~/Library/Services/`）。
- `onenote-layout-<版本>.zip` —— 同上的打包版（解压后直接是 `plugin/` 里的插件文件；1.30.46 以前的包只有 main.js / styles.css / manifest.json；1.30.47 起包里也有 Mac 的 `添加到 Obsidian.workflow`）。
- `settings/` —— 我自己的 Obsidian 配置：全局设置（热键、外观、书签、窗口布局、CSS snippets）+ 本插件的 `data.json`（资源库、书架、颜色、页序、PDF 记忆）。恢复方法见 `settings/README.md`。
- `notes/` —— 笔记库中的 Markdown 笔记（笔记本；项目、日程、随记、项目归档这几个文件夹是 Game Life 的，现在搬进 `game-life/` 程序用），不含资源库、图片附件与插件配置。
- `anki-sync/` —— Anki ↔ Obsidian 双向同步：双击 `anki-sync/Anki 同步.app` 开界面（看同步记录、手动同步、开关自动同步）。说明见 `anki-sync/README.md`。
- `game-life/` —— Game Life 主页拆出来的独立 Mac 程序：双击 `game-life/GameLife.app` 打开，不用开 Obsidian；第一次打开时把笔记库里 Game Life 的文件夹和设置搬过去。说明见 `game-life/README.md`。

插件版本见 `plugin/manifest.json`。1.30.47 起插件里没有 Game Life 了：主页、专注计时、随记、Anki、日程日历、项目看板都在 `game-life/` 程序里；Obsidian 只管笔记本和资源库。头图主题、阅读样式还按插件设置里记着的 Game Life 头图设置取图。
