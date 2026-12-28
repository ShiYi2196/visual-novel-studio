# Godot 分级验证

在 `editor` 目录执行。先查 [模块路由表](godot-module-map.md)，完成一批修改后统一验证。根据改动选择风险相关的检查，不需要从第一行机械跑到最后一行。

独立窗口有问题时，构建后用 `corepack pnpm test:godot-current --window-only` 单测本机《哀鸿》副本的遮挡、最小化、隐藏、移出屏幕和暂停恢复。需要可用的交互桌面。失败时看 `window-failure.json`：`before` 是点击前的状态，`sample` 是恢复期间的采样，`after` 是请求结束时的复查。只有游戏仍在前台、画面能接收鼠标且提示消失，才算恢复成功。

| 改动范围 | 最小检查 | 可以证明什么 |
| --- | --- | --- |
| L1 文档、纯 TS 规则、工具 | 文档核对路径；规则选相关测试，例如 `node --import tsx --test tests/godot-motion.test.ts`。需要单独检查类型时用 `corepack pnpm typecheck` | 对应逻辑和类型。构建已含类型检查，不重复跑 |
| L2 GDScript、运行协议 | `corepack pnpm check:godot`；运行协议再跑对应 TS 用例和 `corepack pnpm test:godot-preview headless` | 前者检查脚本解析，后者在无窗口模式下运行蓝图、声音、舞台、页面等实际用例 |
| L3 编辑器界面、游戏行为 | `corepack pnpm build` 后用隔离工程运行相关专项，例如 `corepack pnpm test:godot-preview motion`，检查关键截图和断言 | 受影响的真实窗口、输入与实际画面，不能用解析或无头测试代替 |
| L4 跨系统重构、发布 | 构建后 `corepack pnpm test:godot` 跑综合回归，按影响加 `test:godot-startup`、`test:godot-state`、`test:godot-current` 或 `test:godot-release` | 分别覆盖开场、跨进程存读、本机《哀鸿》副本、Windows 独立成品。综合回归不自动包含这四项 |

## 快速入口

- 构建后分别运行 `node --import tsx scripts/verify-actor-motion-canvas-editor.ts` 和 `node --import tsx scripts/verify-scene-world-editor.ts`。拖动时在松手前检查 Godot 画面，验证取消和撤销，保存重开后核对关键帧、父子变换及组件覆盖。运行 `node --import tsx scripts/verify-scene-interaction-editor.ts` 检查互动参考、热区和场景实体绑定。
- 运行 `node --import tsx scripts/verify-character-appearance-editor.ts` 检查表情搜索、继承与本地覆盖、默认表情、非发言状态和保存重开。运行 `node --import tsx scripts/verify-scene-world-editor.ts hierarchy` 检查对象树筛选、键盘导航和预制体实例定位。
- 运行 `node --import tsx scripts/verify-data-table-editor.ts` 检查结构与枚举复制、跨表引用、重复行绑定和保存重开。传入 `rows` 可单独检查大表筛选、跨页整理、批量粘贴与撤销。另运行 `node --import tsx scripts/verify-data-table-removal.ts` 检查列和枚举项的删除保护。
- 运行 `node --import tsx scripts/verify-story-component-copy.ts` 比较在场组件复制后的预演值及 Godot 首次计时写入。

- 剧情画布运行 `node --import tsx scripts/verify-godot-canvas-routes.ts`，核对并行会话、分支和调用返回、触发点、互动超时、章节、对白、分层显隐、转场与错误恢复。构建后运行 `node --import tsx scripts/verify-godot-story-canvas-editor.ts`。在剧情舞台、本句演出、独立演出和界面事件时间轴向前和向后拖动，同一时刻应得到相同的 RGBA。对照画布和 F5 截图，信号灯四边误差应在 3 个作品像素以内。
- 页面覆盖专项在桌面构建后运行 `node --import tsx scripts/verify-godot-canvas-surfaces.ts`。核对默认取帧、标题与结束页、设置滑条和选项、玩家剧情图节点编辑与退出、四类重复行、七种列表控件、托管名单、确认框、常驻半透明颜色、演出窗口留边和拖动、双击部件编辑、保存与重开。目检 `artifacts/godot-canvas-surfaces/editor/run-*/` 中的深浅主题截图。
- 页面动画和预设运行 `node --import tsx scripts/verify-ui-motion-designer.ts`，检查真实底图、子文字与命中框的对齐、正反拖帧与进程复用。用 `node --import tsx scripts/verify-ui-designer-controls.ts controls` 检查透明帧和提示文字，用 `node --import tsx scripts/verify-workbench-unification-editor.ts colors` 核对拖动、撤销和取消时的画布像素。
- 普通自定义页的 Godot 画布先运行 `node --import tsx --test tests/godot-canvas.test.ts`。在能使用 FFmpeg 的 Windows 桌面构建后，运行 `node --import tsx scripts/verify-godot-canvas-editor.ts`。隔离工程包含数据表重复行、视频和 Spine。检查改字、拖动、缩放、旋转、吸附、多选、撤销、切页及进程回收。对照 `06-design.png`、`07-f5.png` 与 `page/report.json` 中的 `evidence.comparison`，扣除黑边后，标题、说明、按钮和两行文字的边界误差应在 3 个作品像素以内。两端分别采集至少三帧发生变化的视频和骨骼画面，另查单次视频结束后的封面、关闭自动播放的骨骼与停止续帧。
- 编辑器播放节点：用 `node --import tsx --test tests/blueprint-ui-playback.test.ts tests/godot-ui-audio.test.ts tests/godot-ui-animations.test.ts` 核对目标推断、接线、复制、预演和编译。构建后运行 `node --import tsx scripts/verify-ui-component-context-editor.ts audio-animation-nodes playback-nodes`，核对音源卡片与参数栏同步、常驻选择、关联动画方向、撤销及保存重开。
- 界面音源与动画：`corepack pnpm test:godot-ui-playback --keep-screenshots` 使用隔离工程，核对默认对白、普通游戏页和常驻画布的真实播放头、音频素材变量切换、分组音量、实例释放，以及动画关键帧、等待、暂停、取消、相对预设的画面像素和发布素材。Windows 再用发行模板加载带验收入口的临时 PCK，重复相同的声画检查；不含安装版更新。`test:godot-preview headless` 另测换向、瞬切、重置和默认背景源。
- 构建后用 `node --import tsx scripts/verify-ui-component-context-editor.ts playback-nodes playback` 验收事件图快捷节点、目标和动作联动、撤销与保存重开、页面操作的自动选中，并对照深浅主题的创建菜单、添加组件和已放置组件的属性。自定义菜单、带有效列表的记录页和章节选择、使用分支图的剧情流程图可播放；缺少必要控件、使用系统进度列表或确认框等情况应说明限制。
- 导航页用 `corepack pnpm test:godot-navigation-media --keep-screenshots`。核对章节选择与分支图的本页变量、媒体、页面事件、取消重玩和关闭后重开。另用 `test:godot-preview headless settings` 核对按键优先级、视口状态、章节锁定、重玩和返回父菜单，用 `test:godot-current` 验收本机《哀鸿》副本的分支图与重玩。
- 记录页媒体用 `corepack pnpm test:godot-record-media --keep-screenshots`。在真实窗口检查回顾、保存、读取、画廊、音乐和语音收藏的显示事件、本页变量、按键、按钮、计时和播放完成事件。翻页只刷新条目，存档覆盖确认和画廊详情冻结原页，切换收藏分类或存读模式释放旧实例。另用 `test:godot-preview history record-pages` 验证滚动、重播、删除确认和读档等原有操作。
- 菜单媒体用 `corepack pnpm test:godot-panel-media`。核对剧情 → 暂停菜单 → 设置 → 子菜单的画面、点击骨骼暂停、前台按键与定时器、视频与骨骼事件、返回续播及关闭后重开。存读档时检查原对白的变量、属性和计时余量，读档后观察定时事件触发。加 `--keep-screenshots` 可保留关键截图。`test:godot-preview headless` 另测同一页面的多份实例、等待取消与禁止写入下层页面结果。
- 对话页和选项页用 `corepack pnpm test:godot-reading-media`。用真实窗口核对连续换句、暂停和恢复、条件选项刷新、切页时的事件归属、回退和快存快读。加 `--keep-screenshots` 可以保留验收截图。
- 界面媒体运行 `corepack pnpm test:godot-page-video` 和 `corepack pnpm test:godot-page-spine`。前者检查标题、结束页、常驻画布和普通游戏页的视频指令、隐藏恢复、结束与失败事件、页面隔离及发布清单。后者检查双实例、暂停、缩放、结束页返回标题时释放播放器、常驻画布与普通页控制隔离、完成与失败快照、关页返回和发布清单，不代替独立成品验收。
- 底部兼容性检查运行 `corepack pnpm test:godot-compatibility`，在构建后验证双主题、文本草稿与问题定位。

- 界面预制体用 `node --import tsx --test tests/ui-prefab.test.ts` 核对公开字段、参数和实例更新。构建后运行 `node --import tsx scripts/verify-ui-prefab-authoring.ts` 检查深浅主题、撤销和重开，运行 `node --import tsx scripts/verify-godot-ui-prefab.ts` 检查原件与两个实例的文字、点击和独立计分。

- 常驻画布用 `node --import tsx --test tests/story-hud-preview.test.ts tests/parameter-hud.test.ts tests/persistent-ui-runtime.test.ts` 核对剧本预览、界面预演和编译。构建后运行 `node --import tsx scripts/verify-parameter-hud-editor.ts` 检查双主题、切换台词、隐藏原因和组件定位；只验组合按钮可追加 `buttons`。运行 `corepack pnpm test:godot-exploration` 验证开关与显示条件共同生效、横排补位和点击位置。

- 用 `node --import tsx scripts/verify-godot-export-ui.ts --web --android` 从隔离编辑器实际导出三种平台。预先让命令行能找到所需工具。验收时将编辑器子进程的 JDK 和 SDK 环境变量指向缺失目录，再通过界面选择本机工具，核对未污染工程。
- 场景输入和对象布置分别运行 `corepack pnpm test:godot-scene-world` 与 `corepack pnpm test:scene-world-editor`。前者向真实 Godot 窗口注入键盘、手柄、鼠标、触控事件，核对分组移动、旋转矩形与圆形碰撞、触发区进出蓝图、读档和回退。后者检查父子变换、预制体覆盖、贴边手柄、拖动取消、一步撤销、从蓝图返回原对象、保存重开和试玩监视器。注入事件不能代替实体手柄与移动设备的兼容性测试。
- 自由探索用 `corepack pnpm test:exploration-editor` 验收编辑器新增、复制、剪切、分支删除保护与保存；`corepack pnpm test:godot-exploration` 验收零对白起点、跨图出口、读档、回退、常驻按钮、快捷键与菜单遮挡。`corepack pnpm test:godot-web --exploration --headless` 在 Web 成品内模拟触屏摇杆、菜单、关页重开、进门和对白输入切换。
- 导出问题按目标平台运行 `corepack pnpm test:godot-release`、`corepack pnpm test:godot-web --video --headless` 或 `corepack pnpm test:godot-android`。Windows 检查双文件与单文件分别启动、图标和读档，Web 需要可用的浏览器并核对关页后的存档，Android 检查 APK 签名、清单和素材，实际触屏与设备表现需要另测。
- 默认使用 Godot 4.8。按[开发与构建](repository-layout.md#开发与构建)准备资源后，清除测试进程中的旧 `VNS_GODOT_EXE` 等覆盖项，再运行 `corepack pnpm godot:prepare` 复核本地文件和许可。试玩及三端发布按同一清单校验官方文件。Windows 和 Web 的普通资源包须为 4.8 生成的 PCK v4，Windows 额外检查 PE 版本；Android 直接检查成品内稀疏资源索引及原始素材。版本对照请在独立工作区使用对应的清单与 SDK，不要修改原 SDK 或以对照结果替代默认版本验收。
- `corepack pnpm test:godot-web --panels --headless` 在网页成品中验证自定义章节选择、暂停、设置和存档页，检查显示事件、快捷键、返回后的本页状态与重开重置。截图断言分别检查章节行、Spine、滑条标签和百分比、空存档位。Android 验收从四个签名 APK 中读取相同的页面定义和骨骼素材，不代替设备交互。
- `corepack pnpm test:godot-web --video --touch --headless` 在不依赖工程源目录的网页成品中模拟触屏浏览器。先按方向键，再拖动屏幕摇杆，核对两侧阻挡位置、父子物体跟随、对白未误推进、换句和关页后读档。这个专项不能替代 Android 真机测试。若自动选择的 Edge 无法启动隔离会话，可在当前终端将 `VNS_BROWSER_PATH` 指向已安装的 Playwright Chromium 可执行文件。不使用个人浏览器配置目录。

- `corepack pnpm test:godot-preview history record-pages` 同时验收回顾、同一音频的逐句收藏、音乐试听、托管列表翻页和手动档删除。删档只操作本次临时目录，包含确认期间换档、取消、保护快存和自动档、只读入口和关闭删除的反例。两版《哀鸿》没有配音，另用有声样例验收收藏；音乐解锁按各版实际剧情曲目核对。

- 「对白」用 `corepack pnpm test:godot-preview dialogue`。Windows 除正文内容与可见码点外，还检查普通字面量、粗斜体、停顿、缩放、回退和读档时彩色符号的真实像素，防止只保留字符宽度却绘制为空白。
- 发布文件检查用 `node --import tsx --test tests/godot-release.test.ts`。构建后运行 `node --import tsx scripts/verify-godot-export-ui.ts`，在两套主题下移除隔离样例的第二个背景，验证阻止发布、定位资源、恢复重查，再导出 EXE 和 PCK。`corepack pnpm test:godot-release` 另验成品脱离工程后的实际运行。

- `corepack pnpm test:godot-preview embedded` 执行三次真实内嵌 F5，核对进程和窗口不变、会话标识切换、旧目录回收、进度重置、快存可读和显式停止清理。`embedded.json` 的 `eventTimings` 分首次互动、三次 F5、停止后进入标题统计；`actionToRunningMs` 从启动操作到收到带窗口的运行事件（包括测试的焦点与按键准备），`requestToRunningMs` 从收到 F5 请求到收到新会话运行事件。`restartTimesMs` 保持旧口径，另含轮询、窗口探针与控件检查。三者不可混用。`headless` 的 `pending_book_test` 检查播放器先启动时等待完整剧本且只报一次首帧。
- `corepack pnpm test:godot-current --restart-only` 每次都启动新进程，不代表内嵌 F5 速度。在本机《哀鸿》隔离副本上执行三轮无会话缓存启动、只改台词、替换背景和一次缺图定位检查。`restart.json` 记录编译、准备、Godot 进程启动到绘制首帧的耗时、中位数及复用量。合计不含旧进程退出、编辑器同步和测试断言，不等于按键到可操作的时间；无会话缓存并不清空系统磁盘缓存。真实内嵌 F5 另用 `corepack pnpm test:godot-preview embedded` 检查移交与停止清理。

专项名称、顺序与前置要求在 `scripts/lib/godot-preview-suites.ts`。实际用例在 `scripts/godot-preview-acceptance.ts`，只有选中有效任务才加载，新增专项时两边由类型检查对齐。

- `corepack pnpm test:godot-preview --list` 列出专项，`motion` 与 `--motion` 等价。用空格分隔多个名称，按整套的顺序各跑一次。任一名称无效时整组不启动。**不带参数**会运行整套试玩验收，包含编辑器；`test:godot` 还包含蓝图对照、剧情路线和标题等独立检查。
- 角色音量与制作人员用 `corepack pnpm test:godot-preview settings`，检查名单翻页、样音音量、暂停和菜单返回；`node --import tsx scripts/verify-optional-panels-editor.ts` 验收编辑器按需创建。`corepack pnpm test:godot-release` 另查两页在独立成品中打开与返回。
- 暂停菜单和章节选择也用 `corepack pnpm test:godot-preview settings`，覆盖对白按钮、Esc、右键、逐层返回、存档与读档、锁定、跳转确认和重启。`node --import tsx scripts/verify-optional-panels-editor.ts` 检查编辑入口和保存；`corepack pnpm test:godot-release --render-only` 在独立成品检查从标题进章节列表、从对白进暂停菜单并原路返回，不检查桌面前台焦点。
- 例如换句问题用 `corepack pnpm test:godot-preview player motion dialogue text-effects`。多个专项共享一次准备和证据目录。`dialogue`、`composition`、`flow-transitions`、`audio` 的无窗口基础用例只执行一次，已选 `player` 时由它覆盖。仅查脚本解析用 `check:godot`。
- `check:godot` 使用开发版的 Godot 查找顺序；找不到时设置 `VNS_GODOT_EXE` 为 Godot 4.8 标准版的绝对路径。它在临时播放器里用 `--headless --check-only --script` 预加载所有播放器脚本和 `tools/pack.gd`，包括入口未引用的脚本。没有启动游戏、加载作者资源或验证字典字段与信号，成功和失败均清理副本。
- 排查退出异常另用 `corepack pnpm check:godot --exit-probe 10`（1–100 次，默认预检不执行）。[退出探针](../tests/godot/player_exit_probe.gd)每次启动独立无头进程，只预载主场景并退出，不实例化游戏。逐次要求收到 `_finalize` 标记、无原生崩溃日志且退出码为 0；首错即停并清理副本。已收到标记仍异常退出，说明探针已执行到场景树终结阶段，不代表定位到了具体原生函数。不能用探针代替试玩或成品验收。
- 新脚本放 `resources/godot/` 根目录，使用小写字母、数字和下划线，不以数字开头。预检会指出未收录的脚本。新增或修改函数尽量标注参数和返回类型；跨 TS/GDScript 的字典字段还要在消费端核对，重要协议用一对输入和预期结果验证。布局和动画优先复用已有控件与 Godot 原生能力，不重复实现相同规则。
- 实例化游戏的验收脚本先写 `const PlayerScene = preload("res://main.tscn")`，再预载运行时类型，用 `PlayerScene.instantiate()` 启动。Godot 4.6.1 在先预载页面类型、再动态加载主场景时可能在退出阶段残留脚本资源。[加载顺序回归](../tests/godot-runtime-protocol.test.ts)守住这一约定。即使打印了 `ACCEPTED` 且没有泄漏提示，也要检查退出码；原生异常退出按失败记录，分段复测不能替代整套命令的结果。
- `test:godot-preview headless` 覆盖[等待剧本时中止](../tests/godot/pending_stop_test.gd)和[就绪后暂停再退出](../tests/godot/pending_book_test.gd)。中止不能提前发出会话事件，正常退出前必须释放舞台、音频和剧情对象；另用 `test:godot-preview embedded` 验证 F5 复用窗口时的会话切换。
- 异常排查先看首个具体报错和对应脚本。截图只看能证明行为的关键帧；涉及换句闪烁、过渡或回退时要检查前、中、后状态。保留验收报告和关键截图，清理测试工程、缓存与临时日志。记录本次实际跑过的范围，不沿用旧结果。

旧引擎验收资料保留在 [历史归档](archive/renpy-runtime-verification-2026-09-09.md)，不作为现行命令。
