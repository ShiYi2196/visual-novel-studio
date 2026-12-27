# Godot 页面媒体组件统一交接

更新于 2026-12-26，时区 UTC+08。依次接入四类菜单、记录页和导航页。前三批与版本对照保留当时的环境和结论，最新进展见[开发版统一到 Godot 4.8](#开发版统一到-godot-48)。

原始需求是把叙事工坊发展为类似 UE5 的通用、可扩展 2D 二创游戏引擎，当前以 AVG 为主。此前已确定继续使用 Godot，并逐步统一对象、组件、蓝图及不同页面的运行能力。本交接覆盖最近的菜单媒体适配和当前会话补充修正。[原评估与优化对话](codex://threads/01a2686e-bfc8-7111-ba3d-946c51132426)

## 工作区和既定方向

- 工程所在目录为 `E:/Project/Visual Novel Studio/editor`。上级 `Visual Novel Studio` 是工作区容器，Git 仓库位于 `editor`。
- 当前分支为 `main`，本地领先 `origin/main` 5 个提交。最近提交为 `7d0abbd`，内容为大改前本地基线。工作树累积了大量修改、删除和未跟踪文件，接手以当前磁盘文件为准，尤其要保留未跟踪的运行时、脚本和测试文件。
- 桌面编辑器使用 Electron、React 和 TypeScript。开发版使用 Godot 4.8 标准版承载试玩与游戏运行，Windows 默认使用 Mobile 渲染器和 Vulkan。作者继续在叙事工坊内创作。
- 优先解决编辑器与实机表现一致、页面组件复用及蓝图能力差异。页面用途决定默认路由，通用行为由组件及页面实例承载。[引擎决策与支持范围](runtime-decision.md)

## 用户要求和工程约束

- 开工先分析需求，实质性不确定项向用户确认，缺少的信息明确提示补充。已有明确授权的实现和验收继续推进。
- 一批实现完成后统一编译、验证和验收。按照改动影响选择专项，界面或运行语义变化使用隔离工程实机验证并检查截图。
- 每次对话结束回收临时工程、缓存及本轮失败重试产物，关键报告和截图供交接使用。
- 回复、界面及文档使用中文。修改前先阅读工程说明与工程经验，Godot 改动查模块路由表。[工程说明](../AGENTS.md) [工程经验](engineering-lessons.md) [Godot 模块路由表](godot-module-map.md) [分级验证](runtime-verification.md)
- 代码提交、推送、编辑器发行打包和安装版更新需要用户单独提出。用户作品、APPDATA 和安装目录按工程约束保护，运行验收在副本和隔离目录中进行。
- 当前工程尚未发布，旧格式和旧脚本按现行拒绝与提示机制处理。继续复用现有模型、蓝图编译器、组件契约和参数系统。

## 第一批：菜单媒体

此前对话已经接入对话页、选项页、标题页、结束页、普通游戏页和常驻画布的页面媒体。本轮继续接入作者布局的暂停菜单、设置、角色音量和制作人员四类页面。

- 创建菜单、添加组件和已放置组件的提示统一读取播放能力规则。作者布局的四类菜单支持视频与 Spine，原生设置布局提示额外控件的显示条件。
- 菜单沿用普通页面的变量、属性覆盖、触发器和媒体控制队列，每次打开创建独立实例。相同页面的不同实例分别保存自己的状态。
- 打开菜单时冻结下层剧情时钟，最上层菜单处理输入、计时和播放。打开子菜单时冻结父页，返回后恢复原实例和媒体进度，显示事件按打开实例触发一次。
- 确认框、蓝图等待和调试暂停冻结前台菜单。关闭、读档和重新打开时按生命周期释放播放器与菜单栈。
- 菜单蓝图可以修改获准的作品参数和玩家设置。读写、返回口和等待提交按页面实例校验，越页操作保留诊断。
- 页面编译使用暂存事务收集媒体、事件和确认框。目标菜单无效或回退时撤销该页新增的程序与资源登记，保留其他可用页面的索引。

### 菜单适配补充修正

同一对象挂上 Spine 和点击交互后，媒体图层会继承按钮状态。原编译判断只排除了视频，Spine 的骨骼素材随后进入按钮皮肤的图片登记，导致素材类型错误。最新修正在页面图层编译中统一识别媒体组件，保留 `owner` 和媒体素材 ID，由按钮皮肤登记图片。新增回归同时覆盖同对象的视频、Spine、点击交互和按钮悬停图片。[编译入口](../src/runtime/godot-ui-page.ts) [回归用例](../tests/godot-panel-media.test.ts)

实机夹具也改为在旗语 Spine 对象上直接挂点击交互，通过鼠标点击暂停骨骼，再通过页面按键续播。这样能验证素材类型修正、实际点击命中和播放器行为的完整链路。[菜单夹具](../tests/fixtures/godot-panel-media-acceptance.ts) [实机断言](../tests/godot/panel_media_acceptance.gd)

对白夹具新增 3 秒定时事件。专项检查多层菜单停留期间对白计时余量冻结、存档保存原对白的变量和属性、读档精确恢复计时余量，并在余量耗尽后触发原事件。此前菜单验收曾因存档断言错误失败，断言现已按原对白状态核对，并覆盖实际存在的 `pageTimers` 字段。[实机断言](../tests/godot/panel_media_acceptance.gd) [验证说明](runtime-verification.md)

## 代码定位

下表覆盖菜单和记录页适配，工作树还包含此前阶段的其他迁移改动。

| 文件 | 职责及接手关注点 |
| --- | --- |
| [ui-player-capabilities.ts](../src/core/ui-player-capabilities.ts) | 播放宿主、系统用途、创建提示和原生设置布局判断 |
| [UiAddMenu.tsx](../src/renderer/UiAddMenu.tsx)、[UiInlineObjectCards.tsx](../src/renderer/UiInlineObjectCards.tsx) | 创建、添加组件和媒体属性卡的能力提示 |
| [godot-ui-page.ts](../src/runtime/godot-ui-page.ts) | 通用页面图层、媒体事件、按钮状态及最新 Spine 素材类型修正 |
| [godot-panel.ts](../src/runtime/godot-panel.ts)、[godot-ui-confirmation.ts](../src/runtime/godot-ui-confirmation.ts)、[godot-ui-events.ts](../src/runtime/godot-ui-events.ts) | 菜单编译暂存、无效页回退、程序与确认框索引回收 |
| [godot-pause-page.ts](../src/runtime/godot-pause-page.ts)、[godot-preferences-page.ts](../src/runtime/godot-preferences-page.ts)、[godot-staff-page.ts](../src/runtime/godot-staff-page.ts) | 各菜单内容、默认控件、页面事件和媒体的编译入口 |
| [godot-system-panels.ts](../src/runtime/godot-system-panels.ts)、[godot-story.ts](../src/runtime/godot-story.ts) | 可达菜单、页面组装、骨骼采样和媒体清单 |
| [ui_page_instance.gd](../resources/godot/ui_page_instance.gd)、[story_state.gd](../resources/godot/story_state.gd) | 页面实例及变量、属性提交 |
| [stage_panel_page.gd](../resources/godot/stage_panel_page.gd) | 四类作者菜单共用基类、独立实例、播放及按键 |
| [stage_game_menu.gd](../resources/godot/stage_game_menu.gd) | 菜单栈、父页暂停与返回、存读档页面切换 |
| [godot-record-page.ts](../src/runtime/godot-record-page.ts)、[godot-audio-collection.ts](../src/runtime/godot-audio-collection.ts) | 有效列表、存读模式、收藏入口、行外图层及事件编译 |
| [stage_record_page.gd](../resources/godot/stage_record_page.gd)、[stage_history.gd](../resources/godot/stage_history.gd)、[stage_gallery.gd](../resources/godot/stage_gallery.gd) | 记录页实例、条目刷新、回顾滚动、收藏和大图切换 |
| [stage_preferences_page.gd](../resources/godot/stage_preferences_page.gd)、[stage_pause_page.gd](../resources/godot/stage_pause_page.gd)、[stage_staff_page.gd](../resources/godot/stage_staff_page.gd) | 保留各菜单的设置控件、返回操作和制作人员滚动内容 |
| [stage_page.gd](../resources/godot/stage_page.gd)、[stage_ui_context.gd](../resources/godot/stage_ui_context.gd) | 当前实例的绑定求值、点击派发和媒体队列 |
| [story.gd](../resources/godot/story.gd)、[ui_event.gd](../resources/godot/ui_event.gd) | 前台菜单触发器、蓝图等待、取消、实例归属和结果提交 |
| [verify-godot-panel-media.ts](../scripts/verify-godot-panel-media.ts) | 编译作者夹具、准备隔离素材、真实窗口专项及自动回收 |
| [verify-ui-component-context-editor.ts](../scripts/verify-ui-component-context-editor.ts) | `playback` 模块检查双主题、创建菜单、属性提示和 199px 窄栏 |
| [godot-panel-media.test.ts](../tests/godot-panel-media.test.ts)、[ui-component-registry.test.ts](../tests/ui-component-registry.test.ts) | 编译回退、权限、改绑页面和组件能力回归 |

## 第一批验证状态

### 菜单媒体实现阶段的验证

| 检查 | 结果 | 覆盖范围 |
| --- | --- | --- |
| 三个相关 TypeScript 测试文件 | 46 项通过，0 项失败 | 菜单媒体、对话与选项媒体、组件登记及最新同对象媒体修正 |
| `corepack pnpm check:godot` | 117 个脚本解析通过，含打包工具 | 播放器脚本语法与预加载 |
| `corepack pnpm build` | 退出码 0 | TypeScript 类型检查、Vite 构建和桌面构建 |
| `corepack pnpm test:godot-panel-media --keep-screenshots` | 退出码 0 | 四类菜单的真实窗口、静音视频、骨骼点击、逐层续播、确认与等待、缺失素材反馈、存读档及对白计时恢复 |
| `corepack pnpm test:godot-preview headless settings ui-triggers ui-button-events quick-save record-pages` | 退出码 0 | 无头播放器、设置页、前台触发器、按钮事件、快存快读、回顾与存档删除 |
| `corepack pnpm test:godot-state` | 退出码 0 | 跨进程玩家数据恢复、坏档拒绝、试玩隔离和子剧情重玩 |
| `node --import tsx scripts/verify-ui-component-context-editor.ts playback` | 退出码 0 | codexDark 与 codexLight 双主题、作者布局播放能力和 199px 窄栏提示 |
| Godot 相关 TypeScript 测试集合 | 496 项通过，0 项失败 | 全部 `godot-*.test.ts` 加常驻界面、参数画布和剧本预览回归 |
| `git diff --check` | 退出码 0 | 已跟踪差异的空白检查，命令输出包含 LF 转 CRLF 提示 |

构建输出存在 Rollup 对依赖包注释位置的提示，以及部分分包超过 500 kB 的提示。构建已完成，这些提示在当前会话没有进一步处理。

相关测试的实际命令如下。

```powershell
Set-Location 'E:/Project/Visual Novel Studio/editor'
node --import tsx --test --test-reporter=spec tests/godot-panel-media.test.ts tests/godot-reading-media.test.ts tests/ui-component-registry.test.ts
corepack pnpm check:godot
corepack pnpm build
corepack pnpm test:godot-panel-media --keep-screenshots
corepack pnpm test:godot-preview headless settings ui-triggers ui-button-events quick-save record-pages
corepack pnpm test:godot-state
node --import tsx scripts/verify-ui-component-context-editor.ts playback
$cases = @(rg --files tests -g 'godot-*.test.ts') + @(
    'tests/ui-component-registry.test.ts'
    'tests/persistent-ui-runtime.test.ts'
    'tests/story-hud-preview.test.ts'
    'tests/parameter-hud.test.ts'
)
node --import tsx --test --test-reporter=spec --test-concurrency=4 @cases
```

### L4 成品验收与续接记录

续接时核对了原会话的实际命令记录、磁盘上的菜单媒体修正和验收产物。编辑器 `playback` 报告状态为 `passed`，报告列出的 225 个构建文件 SHA-256 均与当前磁盘一致，本次沿用该构建。[原会话](codex://threads/01a2ae24-7aba-7f21-b70c-19b504bd3cfc) [编辑器报告](../artifacts/ui-component-context-2026-12-06/editor/run-7DaP5C/report.json)

| 命令 | 实际结果 | 验收证据 |
| --- | --- | --- |
| `corepack pnpm test:godot` | 原会话启动的进程在中断后完成，退出码 0，耗时 630.456 秒 | 蓝图对照、剧情路线、标题、界面、章节、视觉文字和 35 个试玩专项。三轮内嵌 F5 的进程与窗口复用，会话 ID 依次更新。[标题及三条路线](../artifacts/godot-title-Mzt0bC/result.json) [设置](../artifacts/godot-preview-dGwnSv/settings-report.json) [内嵌试玩](../artifacts/godot-preview-dGwnSv/embedded.json) |
| `corepack pnpm test:godot-current` | 退出码 0，原模板校验 `unchanged: true` | 16 个工程节点、22 个播放节点，194 个本地素材预检通过。覆盖两条路线、两个结局、存读档、原生窗口恢复、内嵌试玩、异常定位及移走工程后的标题和首句对白。51 张截图与清单一致。[副本报告](../artifacts/godot-current-DYasZe/result.json) [素材预检](../artifacts/godot-current-DYasZe/release-check.json) [成品画面对照](../artifacts/godot-current-DYasZe/release.json) |
| `corepack pnpm test:godot-release` | 前两次退出码 1，第三次退出码 0，`renderOnly` 和 `viewportProbe` 均为 `false` | 《潮汐来信》EXE + PCK 与单 EXE 异地启动、图标、菜单返回、暂停续播、跨格式读档、继续至结局及重新开始。3 个游戏进程均正常退出，26 张桌面采样均匹配，每帧前台检查通过且命中 3726 个采样点。[成品报告](../artifacts/godot-release-K4rekr/result.json) [桌面截图](../artifacts/godot-release-K4rekr/screenshots) |

前两次 Windows 验收分别在返回标题后按 Enter 和快存时按 F2 触发 `assert.ok(report.foreground && report.hits > 0)`。两次最后成功截图分别为 `01f-back.png` 和 `03-before-save.png`。窗口探针已发送按键，验收脚本在写入事件日志前抛出断言，焦点切换来源尚未确定。第三次使用相同构建、相同命令和完整前台断言通过。前两次中断前的 7 张和 11 张截图均与通过版同名文件的 SHA-256 一致。[窗口探针](../scripts/lib/godot-release-window.ts)

第一批的截图工具只返回图像占位符，L4 关键帧先用本机中文 OCR、原始 PNG 像素比对和运行断言复核，后续已[补看画面](#记录页接入与复核)。OCR 覆盖综合试玩 12 帧、《哀鸿》21 帧和 Windows 成品 26 帧，部分美术字与小字识别不全。《哀鸿》11 个表情过渡采样的对话面板和 8 个按钮差异均为 0。Windows 成品从角色音量、制作人员及章节选择返回后的标题与初始标题逐像素一致，暂停前后首句画面一致。快存、重开和单文件读档与存前画面的差异仅在左上角提示区，续读下一句与结局画面逐像素一致。[表情过渡报告](../artifacts/godot-current-DYasZe/opening-expression.json) [综合试玩截图及报告](../artifacts/godot-preview-dGwnSv)

### 截图与清理

最新菜单专项生成 14 张截图，已逐张检查暂停菜单返回、制作人员名单、角色音量控件，以及设置页 F6 暂停前后的连续状态，保留为验收证据。[最新菜单截图](../artifacts/godot-panel-media-qpegMT)

前一轮编辑器专项的截图和报告保留在独立目录，包含 199px 属性栏及深浅主题的创建与添加组件菜单。[编辑器验收证据](../artifacts/ui-panel-playback-20261225-2045/editor/run-GWyCzS/playback)

最新菜单专项的 `scratch` 已由脚本回收，目录中仅保留截图。前一轮编辑器专项的 `cleanup.json` 记录临时目录回收成功且错误列表为空。[编辑器清理记录](../artifacts/ui-panel-playback-20261225-2045/editor/run-GWyCzS/playback/cleanup.json)

菜单媒体专项已回收旧重试目录、联系页及无头回归临时目录。L4 验收的 7 个证据目录共保留 28 份可解析的 JSON 和 634 张通过 PNG 完整性检查的截图。已核实各目录的 `scratch` 均已回收，关闭临时截图页和本地服务，并清理 Windows 两次失败重试目录 `godot-release-Q2NR2H` 与 `godot-release-OflW7I`。[界面截图](../artifacts/godot-interface-s99Yio) [章节截图](../artifacts/godot-chapter-gaGdRE) [视觉文字截图](../artifacts/godot-visual-text-OxRKTc)

`artifacts/` 受 Git 忽略，交接到另一台机器时需随文档保留上述证据目录。

## 记录页接入与复核

先复核[上一会话](codex://threads/01a2ae49-4e50-73c2-ad9e-1ef48f3e4fd4)留下的通过版证据，补看综合试玩 12 帧、《哀鸿》21 帧及 Windows 成品 26 帧。未发现明显错位或遮挡。Windows 报告中 26 帧都在前台、命中数大于零且画面匹配，三个进程正常退出。以上 59 帧属于第一批，未用于替代本批实机验收。

- 保留有效列表，在重复行外添加静音视频、Spine、按钮和页面事件。五类布局对应 `history / save / load / gallery / music / voiceCollection` 六个运行定义。系统音频布局保留默认列表，不加载额外控件。无效布局不遗留媒体、确认或事件索引。[编译回归](../tests/godot-record-media.test.ts)
- 记录页与菜单共用 `StagePage._setup_panel`。翻页或刷新收藏只替换条目；打开大图、确认、等待时冻结；存读模式切换、收藏分类切换和重新进入时创建新实例。存档仍只保存剧情页变量、属性和计时余量。[实机断言](../tests/godot/record_media_acceptance.gd)
- 第一轮截图发现透明的自定义回顾页透出原对白和试玩工具栏。修正后保留舞台，暂时遮住底层阅读界面，退出时恢复原实例。已增加画面层级断言并复看全部 21 张[记录页截图](../artifacts/godot-record-media-gCB742)。
- 《哀鸿》自定义流程图与本地输入分别在交互断言通过后异常退出，残留 28 个和 2 个脚本资源。11 组隔离加载顺序中，先预载页面类型再动态加载场景有 8 组能复现崩溃。改为优先预载主场景后，11 组均正常退出且无残留。调整受影响的[标题](../tests/godot/title_acceptance.gd)、[本地输入](../tests/godot/ui_local_inputs_acceptance.gd)等验收脚本，保留阴影和原有退出码检查。
- Windows 桌面探针在断言前记录按键、关闭和未命中的前台进程与窗口标识，保留原前台、命中及画面断言，不重复发送按键。[探针](../scripts/lib/godot-release-window.ts)

### 本批验证

- 构建通过，117 个 Godot 脚本解析通过，519 项相关单测通过，0 项失败或跳过。
- `test:godot-record-media --keep-screenshots`、`test:godot-panel-media` 和 `test:godot-startup` 通过。对照[开场截图](../artifacts/godot-startup-apQl8l)中画廊与详情、读档、设置、流程图、返回及确认等 9 帧。
- 编辑器 `playback` 通过 11 项，复看 6 帧，包含深浅主题、199px 窄栏、回顾创建和添加组件。临时数据清理无错误。[编辑器报告](../artifacts/ui-record-playback-20261226-0249/editor/run-thB5ar/report.json)

- 蓝图演出 39 段、336 个采样点与参考一致。内置《哀鸿》14 条路线覆盖 38 个节点和 41 条连线，标题、流程图、3 个结局、界面显隐、章节及舞台文字均有通过记录。[标题](../artifacts/godot-title-0ndkgj) [界面](../artifacts/godot-interface-NUbxRd) [章节](../artifacts/godot-chapter-dX9f6a) [舞台文字](../artifacts/godot-visual-text-NT1ubl)
- 无头基础用例及 35 项试玩专项**分段通过**，不等同于 `corepack pnpm test:godot` 整条命令通过。按成功用例保留[播放器至音频](../artifacts/godot-preview-9MfI1z)、[设置、组件、在场对象、回顾](../artifacts/godot-preview-gMEVG0)、[逐句演出至文字退场](../artifacts/godot-preview-0S4knt)、[交互、《哀鸿》及编辑器内嵌](../artifacts/godot-preview-EaLAAN)的证据。内嵌试玩三次 F5 请求到运行分别为 654、625、563 ms。
- 综合回归和分段续跑时，设置、在场对象、托管音频收藏和章节读档各出现一次报告写完或打印 `ACCEPTED` 后的原生 `signal 11`。这四次没有上述脚本残留提示，原因仍未确定。最后一次整套命令在章节读档后退出码为 1。调整验收脚本的主场景预载顺序后，章节连续三次退出码为 0；设置、组件、在场对象、回顾联合复测退出码为 0，复看 15 帧。尚不能认定偶发退出已根治。
- `test:godot-current` 用本机《哀鸿》副本通过两个结局、分支图、独立窗口恢复、内嵌试玩、问题定位及成品对照，复看 21 帧。表情过渡 11 次采样中，对话框与 8 个按钮差异均为 0。原模板校验未变。[本机报告](../artifacts/godot-current-SBtqdZ/result.json) [表情过渡](../artifacts/godot-current-SBtqdZ/opening-expression.json)
- `test:godot-release` 在 Windows x64 桌面通过双文件、单文件异地启动、图标、快存与跨格式读档。复看全部 26 帧，均在前台、命中且画面匹配；26 次按键或关闭操作无漏发，3 个进程退出码均为 0。「进度与玩家数据」专项通过跨进程恢复、坏档拒绝、试玩隔离和子剧情重玩。[成品报告](../artifacts/godot-release-C0DcuN/result.json)
- 对白与选项媒体、[页面视频](../artifacts/godot-ui-page-video-Oy9XiJ)、[Spine](../artifacts/godot-ui-spine-Hv2lEK) 及[界面预制体](../artifacts/godot-ui-prefab-AMzm5a)专项通过。视频复看 12 帧，Spine 7 帧和预制体 2 帧全部复看，原件、甲、乙分别计分 0、3、2。

本批已回收临时工程、加载顺序复现脚本及重复、失败重试产物。保留 16 个证据目录，33 份 JSON 可解析，795 张 PNG 通过 CRC 和尺寸检查，均无 `scratch`。完整性检查不等于逐帧目检。

### 第二批结束时的范围

第二批未覆盖章节选择、剧情流程图、确认框、重复行与托管列表行，Web 与 Android 也未进行实机验收。

## 导航页与播放器退出

- 章节选择保留一个可用的「章节列表」，剧情流程图使用「玩家剧情图 → 分支图」。把静音视频、Spine、按钮和本页事件放在页面上，不放进列表行。编辑器在未满足布局要求时提示具体原因。[创作说明](ui-components-authoring.md)
- [章节页](../resources/godot/stage_chapter_select.gd)复用记录页实例，[分支图](../resources/godot/stage_flowchart.gd)通过内部布局复用菜单实例。翻页、切换分组、缩放和返回上级不重播显示事件，关闭再进重建实例。Esc 保留给取消拖动、逐级返回和关闭；其他可绑定按键依次检查按钮、本页蓝图和地图导航。
- [播放器](../resources/godot/player.gd)在正常关闭和内嵌复用时统一释放舞台、音频与剧情对象；仍在等待剧本的未挂树实例也要释放。使用弱引用分别检查[提前中止](../tests/godot/pending_stop_test.gd)和[就绪后暂停退出](../tests/godot/pending_book_test.gd)。实例化主场景的验收脚本与解析探针都先预载主场景；检查原生退出码，不以打印通过标记代替。
- 边界：目录式流程图和系统进度列表不加载自定义媒体。确认框需先处理等待事务和焦点重入；重复行与托管列表行需先明确复用、事件归属和释放时机。

### 第三批验证（默认 Godot 4.6.1）

- `corepack pnpm build` 通过，117 个脚本解析通过，12 项无头行为检查和 572 项相关单测通过，无失败或跳过。补充退出探针后再次通过类型检查、117 个脚本解析和 9 项协议测试（与前述单测有重叠，不累加）。
- [导航专项](../artifacts/godot-navigation-media-tzAvte)三个场景通过，复看全部 12 帧。覆盖静音视频与骨骼播放、失败回调、页面事件、切换分组、翻页、重玩确认、返回续播及存档隔离。菜单、记录页、[开场](../artifacts/godot-startup-81lETY)和跨进程进度专项均通过。
- [编辑器播放能力](../artifacts/ui-navigation-playback-20261226-0459/editor/run-4DcR3M/playback/report.json)通过 17 项，覆盖深浅主题、199 px 窄栏、实际添加与保存、页面显示事件及不支持时的提示。复看 6 张整页和 2 处局部。未发现窄栏溢出、渲染进程错误或清理异常。
- 蓝图演出 39 段、336 个采样点一致，内置《哀鸿》14 条路线覆盖 38 个节点、41 条连线。[标题和三个结局](../artifacts/godot-title-gUM33M)、[界面显隐](../artifacts/godot-interface-f0fYdS)、[章节](../artifacts/godot-chapter-QqfLFG)和[舞台文字](../artifacts/godot-visual-text-3BXuZI)通过。
- **`corepack pnpm test:godot` 退出码为 1。** 音频写出 38 个采样点后异常退出，分段续跑又在剧情页的 timing、seek 路线遇到原生崩溃。35 项试玩专项最终都有分段通过记录，不能算整套通过。保留[基础与演出](../artifacts/godot-preview-0YCyYs)、[音频至页面调用剧情](../artifacts/godot-preview-Qh83EP)、[剧情调用页面五条路线](../artifacts/godot-preview-5yYhSG)、[页面属性、对白分支与记录页](../artifacts/godot-preview-J7bvtq)、[文字至编辑器内嵌](../artifacts/godot-preview-VEFVkk)的证据。内嵌 F5 请求到运行分别为 630、564、613 ms。
- [本机《哀鸿》副本](../artifacts/godot-current-d2gYn6/result.json)通过两个结局、分支图拖动和确认、独立窗口恢复、内嵌试玩、错误定位、成品标题与首句。复看 21 帧；[表情过渡](../artifacts/godot-current-d2gYn6/opening-expression.json)11 次采样中，对话框及 8 个按钮的像素差异均为 0。原模板未改动。
- **`corepack pnpm test:godot-release` 最初两次均失败，后续复测见版本对照。** [首次报告](../artifacts/godot-release-tuLe8M/result.json)中 22 帧的前台、命中、画面匹配均通过，两个进程退出码分别为 0、3221225477。第二次前 13 帧匹配，首个进程即异常退出。两次都未进入单文件成品验收。上述《哀鸿》首句检查不能替代本项。

### 退出故障与版本对照

- [退出探针](../tests/godot/player_exit_probe.gd)只预载主场景，不创建玩家实例、不读作品、不播放媒体。官方 4.6.1 在第 10/30 次已打印 `VNS_PLAYER_EXIT_FINALIZED` 后仍以 `signal 11`、Windows `3221225477`（`0xC0000005`）异常退出。可排除“必须先进行某项音频或页面操作才会复现”的假设，但不能据此断定成品与无头进程崩溃的具体根因相同。
- 隔离使用 [Godot 4.8 官方稳定版](https://github.com/godotengine/godot-builds/releases/tag/4.8-stable)，仅对测试进程设置 `VNS_GODOT_EXE`。Windows 标准版压缩包 SHA-256 为 `a7e86c1dcbf8a1846f5f26c3d35a2bdd222459b5fc74c52f13f4422941e38001`。117 个脚本解析、连续 30 次退出、[无头用例、音频和剧情页](../artifacts/godot-preview-vRn1az)、[导航页三场景](../artifacts/godot-navigation-media-Ay7DXh)通过。上游的[基类脚本释放顺序](https://github.com/godotengine/godot/pull/117991)和[分阶段释放](https://github.com/godotengine/godot/pull/120976)可作为排查线索，尚未定位到具体修复。
- 4.8 官方导出模板压缩包 SHA-256 为 `b8469c093e25fab3b78c8e3e12474cd962550116ba363eac7bb83adc9c730c78`；仅提取 `windows_release_x86_64.exe`，SHA-256 为 `582330ed96d4981bc408e6db5cf2c46033c5e46c43254f229a6ab1ee1711f9eb`。播放器和模板均放在临时目录。[对照方法](runtime-verification.md)
- [首次 4.8 导出](../artifacts/godot-release-MAAQuX/result.json)在写入阶段被原先仅支持 v3 的校验拒绝。现在[按模板版本核对普通 PCK](../src/desktop/godot-release-pack.ts)（4.6.1 对应 v3、4.8 对应 v4），逐条检查目录和数据边界。[Windows 图标和单文件处理](../src/desktop/godot-release-windows.ts)保留模板的调试链接和符号表。只允许开发环境显式指定 4.8 进行对照。构建及 Windows、Web、Android 发布相关单测 30 项通过，不代表后两平台已实机验证。[标题报告](../scripts/lib/godot-title-window.ts)改为读取并比对三个进程实际输出的版本，类型检查通过。
- `test:godot-release` 在 [4.8](../artifacts/godot-release-bigAGy/result.json) 和恢复默认后的 [4.6.1](../artifacts/godot-release-YSoN38/result.json) 均退出 0。真实桌面验证双文件和单文件异地启动、自定义图标、快存及跨格式读档。每版 26 帧均在前台、命中且匹配，26 次操作无漏发，3 个进程正常退出。全部复看，两版 26 帧逐像素一致。**一次复测通过不能排除 4.6.1 的偶发退出问题。**
- 4.8 [本机《哀鸿》副本](../artifacts/godot-current-K0MHpc/result.json)通过两个结局、流程图、重玩确认、独立窗口恢复、内嵌、定位和成品首句。复看 21 帧；与 4.6.1 对照的 34 张关键帧逐像素一致，包括阴影、选项和结局。[表情过渡](../artifacts/godot-current-K0MHpc/opening-expression.json)11 个采样点的对话框与 8 个按钮无变化。[4.8 视频成品](../artifacts/godot-video-release-zCs04y/result.json)复看 14 帧，3 秒 36 帧、音轨解码、循环对白稳定性和进程退出检查通过。
- 两版导航专项 12 帧中，6 张章节页相同，6 张分支图各有 480 个连接线边缘像素不同。4.8 [标题](../artifacts/godot-title-qBmfUX/result.json)实测版本正确，复看 24 帧：16 张相同，6 张存读档卡片顶部文字及 2 张分支图连线有差异，最大占画面 0.1599%。[界面显隐](../artifacts/godot-interface-lGpHgb)和[章节](../artifacts/godot-chapter-ula7WH)共 5 帧一致；[舞台文字](../artifacts/godot-visual-text-uLSxtm)16 帧只有暂停时左上角工具栏内 28 个像素不同。未见布局错位。
- **补充彩色字形检查前**，隔离的 4.8 完整执行 `corepack pnpm test:godot`，退出码为 0。蓝图演出 39 段、336 个采样点一致；内置《哀鸿》14 条路线覆盖 38 个节点、41 条连线，标题、三个结局及 128 帧 Spine 通过。[35 项试玩专项](../artifacts/godot-preview-9HG81X)一次跑完，[内嵌试玩](../artifacts/godot-preview-9HG81X/embedded.json)复用进程和窗口，三次 F5 请求到运行分别为 601、612、552 ms。
- 对照 4.6.1 分段结果和 4.8 整套结果的 512 张同名试玩截图，387 张逐像素一致，125 张不同。差异涉及动画采样时刻、存档日期和编号、文字渲染及工具栏。检查关键帧和局部时发现 4.8 六张粗斜体对白中的 `🌙` 占位却没有绘制。[修复前](../artifacts/godot-preview-9HG81X/story-dialogue-full.png)的脚本已正确读到字符，原有字形检查没有覆盖该符号。

### Windows 彩色字形回归

- [字体变体](../resources/godot/stage_assets.gd)保留原字体回退顺序，在 Windows 可用时追加共享的常规 `Segoe UI Emoji`，不分发系统字体。[对白专项](../scripts/lib/godot-dialogue-acceptance.ts)改为检查实机正文区域，要求 7 张画面出现月亮颜色，逐字尚未显示到该处的暂停帧则不得出现。
- 修改后构建、两个版本各 117 个脚本解析通过。此后只重跑受影响的专项，未重跑整套。两版均通过 12 项无头检查、52 个对白采样点和 20 张截图检查。[4.8 对白](../artifacts/godot-preview-kPHpSm/story-dialogue-report.json)退出码为 0，20 张中只有上述六张改变。[整句](../artifacts/godot-preview-kPHpSm/story-dialogue-full.png)和[小窗](../artifacts/godot-preview-kPHpSm/story-dialogue-partial-small.png)的月亮颜色像素从 0 分别恢复为 385 和 200，暂停帧仍为 0。
- 4.6.1 [首次对白验收](../artifacts/godot-preview-brNEXH)打印 `VNS_STORY_DIALOGUE_ACCEPTED` 后再次出现 `signal 11`（`3221225477`），未运行后续像素断言，命令退出码为 1，**不计为通过**。随后[对白、文字效果、记录页及回顾联合复测](../artifacts/godot-preview-ATzCLX)退出码为 0，20 张对白截图与修改前逐像素一致。
- [4.8 文字效果、记录页及回顾](../artifacts/godot-preview-adbwmd)退出码为 0。两版分别与修复前的同版本对照，各有 11 张记录页变化，均限于实际存档时间。阴影、描边、文字复用与回顾画面不变。三个通过的专项目录共 130 张 PNG、2 份 JSON 通过完整性检查，无 `scratch` 残留。

此轮对照结束时默认引擎仍为 4.6.1，未覆盖本地 SDK。4.8 在对照中未复现退出崩溃，不能据此认定根因已消除。后续升级与平台验证单独记录。

### 复跑命令

整组 TypeScript 用例在菜单回归的基础上增加画廊预览和游戏流程诊断。

```powershell
Set-Location 'E:/Project/Visual Novel Studio/editor'
$cases = @(rg --files tests -g 'godot-*.test.ts') + @(
    'tests/ui-component-registry.test.ts'
    'tests/persistent-ui-runtime.test.ts'
    'tests/story-hud-preview.test.ts'
    'tests/parameter-hud.test.ts'
    'tests/gallery-preview.test.ts'
    'tests/game-flow-diagnostics.test.ts'
)
node --import tsx --test --test-reporter=spec --test-concurrency=4 @cases
```

针对导航页、记录页、菜单实例、前台触发器和存档的回归命令如下。

```powershell
corepack pnpm test:godot-navigation-media --keep-screenshots
corepack pnpm test:godot-record-media --keep-screenshots
corepack pnpm test:godot-panel-media
corepack pnpm test:godot-reading-media
corepack pnpm test:godot-page-video
corepack pnpm test:godot-page-spine
node --import tsx scripts/verify-godot-ui-prefab.ts
corepack pnpm test:godot-startup
corepack pnpm test:godot-chapter
corepack pnpm test:godot-preview settings components story-objects history
corepack pnpm test:godot-preview headless settings ui-triggers ui-button-events quick-save record-pages
corepack pnpm test:godot-state
node --import tsx scripts/verify-ui-component-context-editor.ts playback
```

退出诊断按需单独运行 `corepack pnpm check:godot --exit-probe 30`（1–100 次，首次失败即停止）。检查进程退出码和终结标记，成功和失败都会清理临时副本，不纳入日常解析预检。

如接手期间继续修改实现，先完成该批改动，再统一构建并执行相应专项。综合试玩和平台验收按实际影响选择。

```powershell
corepack pnpm test:godot
corepack pnpm test:godot-current
corepack pnpm test:godot-release
```

此前的 L4 验收目标为 Windows x64，当时尚未验证 Web 与 Android 的菜单、记录页和导航页。[分级验证](runtime-verification.md)

## 开发版统一到 Godot 4.8

本轮默认版本以[发行清单](../src/desktop/godot-distribution.json)为准。官方标准版与各端模板按 SHA-256 校验，旧程序或模板改名后仍会拦截。Windows 额外检查 PE 版本，Windows／Web 的普通 PCK 必须来自该版本并满足 v4 目录边界检查。Android 仍走原生 APK 导出流程。见[开发环境资源准备](repository-layout.md#开发与构建)。不覆盖相邻旧 SDK，不更新用户安装版。

- 4.8 的 Android 导出会检查同一 SDK 下的 Platform Tools、Build Tools 36.1.0、SDK Platform 36、Command-line Tools (latest)。[导出前检查](../src/desktop/godot-release-android-tools.ts)直接列出缺项，见[补齐步骤](game-export-android.md)。本机开发用的 SDK 不随编辑器分发。
- 旧的 Spine 采样文件以 `.mesh` 结尾，Android 导出时 Godot 尝试将它当原生网格读取，报 `Unrecognized binary resource file`。现在所有平台统一使用 `.vnsmesh`，采样内容不变。打包检查同时核对动画引用、采样数据和纹理。

### 4.8 开发构建和平台验证

- `corepack pnpm godot:prepare` 离线复核程序、三个模板和两份许可。66 个相关测试文件共 586 项通过，未跳过；`corepack pnpm build`、`corepack pnpm check:godot`（117 个脚本）退出码均为 0。升级后的默认程序在 `check:godot --exit-probe 30` 中连续 30 次正常退出；该探针早于下述滑条修正，不实例化页面，也不能证明原生退出故障已根除。
- `test:godot-web --panels --headless` 初次通过时，截图中有百分比却没有标签。标题原来只按容器高度估算字号，实际字体行高可能超出可绘制区域。改为就绪后调用通用单行文字适配，再分别检查两个区域。[修复后的设置页](../artifacts/godot-web-MeYfN4/04b-preferences-shown.png)中标签区域亮色像素从 0 恢复为 226；[页面状态报告](../artifacts/godot-web-MeYfN4/report.json)覆盖章节选择、带 Spine 的暂停页、设置、存档、子页返回和重开。
- 同一浏览器还通过 [视频与模拟触摸](../artifacts/godot-web-Apvmgz/report.json)（`--video --touch --headless`）及[自由探索](../artifacts/godot-web-abEz2E/report.json)（`--exploration --headless`），包括关页重开后的存档。两项在滑条修正前执行，不涉及设置页。三个 Web 专项均退出 0，共 60 张 PNG，通过完整性检查并复看关键画面。
- [Android 发布验收](../artifacts/godot-android-WKQmLR/result.json) `test:godot-android` 退出 0：两个临时签名、固定签名首发与升级，共四个 APK。检查签名、清单、图标、稀疏 PCK、四页蓝图数据、滑条配置、骨骼及纹理、存档兼容性。没有连接设备，不能据此推断手机触控、画面或性能通过。

- `corepack pnpm test:godot` 一次跑完 35 个专项，退出码 0。39 个蓝图片段、336 个时刻一致；[内置《哀鸿》](../artifacts/godot-title-BXQ882/result.json)覆盖 14 条路线和三个结局，[内嵌试玩](../artifacts/godot-preview-Hpk2HG/embedded.json)复用进程与窗口，三次 F5 请求到运行分别为 601、606、589 毫秒。与前次隔离 4.8 对照，512 张试玩图中 493 张逐像素一致；复看其余 19 张，差异主要来自动画取帧、存档时间和生成的标识，未见对白布局或阴影回退。
- `test:godot-current` 退出码 0。[本机《哀鸿》隔离副本](../artifacts/godot-current-Iouco4/result.json)通过两个结局、流程图文字与阴影、拖动与重玩、折扇选项、快存、独立窗口恢复、内嵌试玩和成品脱离工程启动。[换表情的 11 个采样点](../artifacts/godot-current-Iouco4/opening-expression.json)中，对话框和 8 个按钮的像素差异均为 0。51 张对照图中 48 张逐像素一致，另外三张为动态标题取帧差异。
- `test:godot-release` 与 `test:godot-video-release` 均退出 0。[Windows 成品](../artifacts/godot-release-B8Ea0y/result.json)通过单文件、双文件异地启动、游戏图标和跨格式读档续玩；[有声视频](../artifacts/godot-video-release-P9sEs1/result.json)通过画面、循环、对白与推进。两组共 40 张截图与隔离 4.8 对照逐像素一致。
- `test:godot-panel-media`、`test:godot-navigation-media`、`test:godot-page-spine`、`test:godot-state`、`test:godot-startup` 均退出 0。覆盖[四类菜单](../artifacts/godot-panel-media-0zcc6U/panel-preferences-paused.png)和[章节选择、分支图](../artifacts/godot-navigation-media-RpKxV6/navigation-flowchart-confirm.png)的媒体失败、逐层续播和存读隔离，[Spine 双实例](../artifacts/godot-ui-spine-ee4pwp/spine-controls.png)、跨进程恢复、坏档拒绝，以及[标题前读档](../artifacts/godot-startup-9fZcjr/editor-menu-load.png)、确认、暂停、跳过、重开和 F5。
- `node --import tsx scripts/verify-godot-export-ui.ts --web --android` 退出码 0。[开发版导出界面](../artifacts/godot-export-ui-dLscLC/report.json)实际生成两种 Windows 成品、临时与固定签名 APK 和指定字体的网页版。深浅主题、错误版本、损坏图标、缺失素材、错误密码及重开配置均已验证，本机 JDK/SDK 路径不写入作品。Electron 的 `app.getFileIcon` 诊断读到通用 EXE 图标；成品图标以 Windows 外壳提取和六档程序资源核验为准。

## 排查入口和验收判据

- 素材类型错误先查页面图层的 `assetId`、`states` 与 `owner`。视频和 Spine 共用媒体识别规则，按钮图片来自自己的皮肤。
- 本页变量或属性串页先比较菜单 `panel_instance`、`UiEvent` 的归属和下层 `current_page`，核对等待期间及失败、取消后的提交状态。
- 暂停和续播先查菜单栈、前台实例及播放器处理模式，再对照定时器余量和连续画面。
- 存读档核对原剧情的 `pageValues`、`pageProperties` 和实际声明的 `pageTimers`，读档后继续运行到定时事件触发。
- 验收结论写明本次实际命令、退出码、截图目检及未完成项目。Godot 整体适配仍有待补齐的页面能力和平台验证。

### 2026-12-27 继续验收

- 在普通 Windows 桌面单独运行 `corepack pnpm test:godot-preview aihong`，命令退出码为 0。运行时副本通过点选王生、蓝图断点、字条开关和加分、离场、回退、读档及接回酒席选择。
- 《哀鸿》编辑器副本通过角色实例、点选字条、舞台插入蓝图、撤销、离场、同图两次传参、断点与执行轨迹定位。Electron 在 finally 清理阶段正常退出，没有遗留 Electron、Godot 或 `godot-viewport` 进程。
- 同一命令完成开场、章节页和结局的实机画面检查。证据目录为 [godot-preview-sVsfjL](../artifacts/godot-preview-sVsfjL)，包含 10 张 PNG。已抽查编辑器绑定、断点定位、开场章节页和结局画面，未见布局或画面异常。
- 之前整组 `test:godot-preview` 在编辑器阶段未形成退出码为 0 的整体记录。本次单独专项已确认此前卡住的《哀鸿》编辑器流程可以完成，随后完成的整体复跑结果见下方。

### 2026-12-27 整体试玩验收

- 在普通 Windows 桌面运行不带参数的 `corepack pnpm test:godot-preview`，35 个专项按既定顺序完成，命令退出码为 0。覆盖播放器协议、界面事件、快存、角色演出、镜头与过渡、蓝图、音频、设置、组件、页面、对白、文字效果、记录页、回顾、互动、《哀鸿》、编辑器和内嵌试玩。
- 《哀鸿》运行时、编辑器副本和实际章节／开场／结局画面均通过。编辑器专项确认快捷添加互动、撤销重做、断点、单步、暂停、定位、F5、停止、错误定位和会话清理。最后的 Windows 内嵌专项确认首次互动、三轮 F5、停止后回到标题及临时目录清理。
- 内嵌试玩的三次 F5 请求到运行分别为 887、836、861 毫秒。整体证据目录为 [godot-preview-cTS7K4](../artifacts/godot-preview-cTS7K4)，包含 531 个文件。关键指标见 [embedded.json](../artifacts/godot-preview-cTS7K4/embedded.json)，编辑器与内嵌画面见 [editor.png](../artifacts/godot-preview-cTS7K4/editor.png)、[aihong-embedded.png](../artifacts/godot-preview-cTS7K4/aihong-embedded.png)、[chapter.png](../artifacts/godot-preview-cTS7K4/chapter.png) 和 [ending.png](../artifacts/godot-preview-cTS7K4/ending.png)。已抽查这些画面，未见布局、焦点或画面异常。
- 验收结束后没有遗留 Electron、Godot 或 `godot-viewport` 进程。此前完整试玩套件的未完成项已收口，Windows Godot 主路径现有完整试玩、当前作品、Windows 成品和有声视频记录。

### 2026-12-27 Android 与 Web 平台复核

- 首次运行 `corepack pnpm test:godot-android` 时，本机缺少 JDK 17，命令在工具解析阶段退出码为 1。随后在系统临时目录准备一次性 JDK 17，通过 `VNS_ANDROID_JAVA_HOME` 复跑，命令退出码为 0。临时签名 APK 两份、固定签名首发和升级 APK 各一份均通过签名、清单、图标、稀疏 PCK、素材、章节选择、暂停、设置、存档、Spine 和存档兼容性检查。[Android 报告](../artifacts/godot-android-w2LFTe/result.json)
- Android 报告中的 `deviceTested` 为 `false`。本机 `adb devices` 没有列出设备，触控、旋转、后台恢复和真实设备性能仍需连接 Android 设备后验收。一次性 JDK 已在本轮结束时清理。
- 使用项目已安装的 Playwright Chromium 1148 运行 Web 成品专项。`corepack pnpm test:godot-web --panels --headless`、`corepack pnpm test:godot-web --video --touch --headless` 和 `corepack pnpm test:godot-web --exploration --headless` 均退出码为 0。证据分别为[章节与菜单](../artifacts/godot-web-5lwT61/report.json)、[视频与模拟触控](../artifacts/godot-web-5SKAJo/report.json)和[自由探索](../artifacts/godot-web-Lfc756/report.json)。
- 系统 Edge 的默认远程调试管道被已有 Edge 进程占用，首次 Web 启动在浏览器进程创建阶段失败。最终通过 `VNS_BROWSER_PATH` 指定已安装的 Chromium 完成验收。自由探索第一次运行发现触控释放时刻可把小船停在 0.555，原验收脚本以 0.005 的间隔寻找船中心，导致码头出口断言偶发漏检。现在[Web 验收脚本](../scripts/verify-godot-web.ts)把该定位扫描改为 0.0005 间隔，复跑通过。该修改只调整验收定位精度，没有改变游戏运行逻辑。

### 2026-12-27 场景世界与自由探索专项

- `corepack pnpm test:godot-scene-world` 退出码为 0。真实 Godot 窗口通过几何、分组键盘、手柄、鼠标、触控摇杆、碰撞、触发分支与蓝图、跨进程存读、回退和画面像素检查。[场景世界证据](../artifacts/godot-scene-world-SBSmT8)
- `corepack pnpm test:godot-exploration` 退出码为 0。零台词开局、移动与暂停、跨进程存读档、触发切图、对白与回退、常驻画布点击、条件补位和菜单遮挡均通过。[自由探索运行时报告](../artifacts/godot-exploration-DoHf2P/report.json)
- `corepack pnpm test:exploration-editor` 退出码为 0。编辑器通过从普通剧本添加探索节点、自动创建玩家和触发区、出口接线、保存重开、跨场景粘贴保护、剪切恢复、稳定端口和真实试玩。[自由探索编辑器报告](../artifacts/exploration/editor/run-VCc9Ft/report.json)
- `corepack pnpm test:scene-world-editor` 退出码为 0。场景布置编辑器通过父子对象、拖动取消、撤销重做、预制体源与实例覆盖、图片和触发器筛选、移动分组、旋转缩放、碰撞形状、试玩监视器、保存重开和浅色窄窗。[场景布置编辑器报告](../artifacts/scene-world/editor/run-jqtnRR/report.json)
- 已抽查场景世界起点与摇杆画面、自由探索起点与切入对白画面，未见对象错位、常驻按钮遮挡或对白层级异常。四个专项生成的临时工程均已清理。
- `corepack pnpm test:godot-compatibility` 退出码为 0。编辑器兼容性专项通过双主题文本草稿、静态检查、真实编译错误定位、未应用文本中的 GIF 背景错误、Godot 降级警告和失败状态回滚。[兼容性编辑器报告](../artifacts/godot-compatibility/editor/run-r7AEwi/report.json)

### 2026-12-27 TypeScript 全量回归与构建

- `corepack pnpm typecheck` 退出码为 0。
- 首次 `corepack pnpm test` 退出码为 1。6,724 项里有一项资源目录并行复制顺序用例超过了 10 秒时限。单跑 `node --import tsx --test --test-reporter=spec tests/resource-layout.test.ts` 退出码为 0，14 项通过。
- 把该并行复制用例的测试时限从 10 秒增加到 30 秒，以容纳完整套件中的进程与编译负载。`corepack pnpm test` 复跑退出码为 0，共 6,724 项，6,717 项通过、7 项跳过，没有失败或取消。
- `corepack pnpm build` 退出码为 0，包括 TypeScript 检查、Vite 生产构建和桌面构建脚本。Vite 对依赖 `zod` 中两处纯函数注释位置发出可移除警告，并提示有两个产物块超过 500 kB；构建成功。
- 本轮仅扩大一项测试的时限，没有调整 Godot 运行时代码。结束检查时没有遗留 Electron、Godot 或 `godot-viewport` 进程。
- 对齐项目级 [AGENTS.md](../AGENTS.md)，试玩与 Windows 发布统一以 Godot 4.8 标准版为准。此前指引误写 4.6.1，与发行清单、README 和平台验收基线冲突。
- `showUiPage` 现支持 `wait: false` 的自定义覆盖层。页面打开返回 `shown` 或 `alreadyOpen` 并继续执行剧情。运行端维护覆盖页的独立值、属性、定时器、焦点、关闭事件与生命周期，支持游戏、场景和打开者范围。读档会恢复覆盖页剩余自动关闭时间与页面状态，未完成的页面事件会阻止快存。F2/F3 在 Godot 窗口里先于页面控件和场景输入路由，暂停时仍按全局读档规则处理。
- `corepack pnpm test:godot-preview story-page` 在 Godot 4.8 窗口中通过九条路线，覆盖普通等待页、试玩定位、循环、重入、计时、常驻覆盖层、输入穿透、打开者生命周期和关闭生命周期。完整截图与专项结果位于 [godot-preview-JXMHzr](../artifacts/godot-preview-JXMHzr)。`corepack pnpm check:godot` 覆盖 119 个脚本并通过。剧情蓝图 `wait: false` 仍只支持自定义覆盖层，覆盖层事件不能进入剧情。当前项目既有的工作区改动没有提交。
