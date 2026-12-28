# 编辑器扩展与维护

叙事工坊以 VNS 工程为创作数据源。创作者使用剧本、蓝图、时间轴和界面编辑器。播放器接收本次运行所需的数据。新增能力先明确数据由谁保存、在哪些宿主可用、由哪个运行时执行，再把对应入口提供给作者。

## 修改入口

播放器问题先查 [Godot 模块路由表](godot-module-map.md)，按现象定位编辑数据、编译字段、运行脚本和对应专项。验收范围见 [分级验证](runtime-verification.md)。

| 需求 | 首先查看 | 责任边界 |
| --- | --- | --- |
| 新增试玩方式、调整起点 | `src/core/preview-engines.ts`、`preview-origin.ts` | 运行时名称、显示方式、从本句开始和启动流程 |
| 修改快捷键、状态或调试交互 | `src/renderer/PlaySession.ts`、`usePlaySession.ts`、`usePreviewDebug.ts`、`usePreviewPreferences.ts` | 本次运行快照、本机偏好、未保存修改和编辑器状态 |
| 启动播放器、停止和切换 | `src/desktop/preview-service.ts`、`preview-ipc.ts` | 校验、互斥、取消过期请求和命令路由 |
| 导出目标与调度 | `src/core/export-settings.ts`、`src/desktop/game-export-service.ts`、`game-export-ipc.ts` | 作品只描述发布目标；`android-tool-settings.ts` 只接受本机目录选择框返回的工具目录并保存在编辑器配置中，导出复用本次检查时的选择 |
| Godot 发布 | `src/desktop/godot-release.ts`、`resources/godot/tools/pack.gd` | 共用剧情和媒体清单，按平台生成 Windows x64 游戏、Web 站点或 Android APK |
| 蓝图数据与计算 | `src/core/blueprints/pin-contracts.ts`、`value-registry.ts`、`numeric-registry.ts` | 引脚类型、连接方向、计算节点默认值与接线入口 |
| 演出节点 | `src/core/blueprints/stage-contracts.ts`、`stage-registry.ts` | 节点类型、引脚、默认值、参数约束、声音通道和等待规则 |
| 对象组件 | `src/core/component-mounts.ts`、`component-parameter.ts`、`ui-component-registry.ts` | 收集挂载、检查参数、向检视器提供宿主上下文 |
| Godot 运行数据 | `src/runtime/godot-story.ts`、`godot-blueprints.ts`、`godot-visuals.ts` | 编译可达剧情、蓝图指令、演出与资源引用，定位不支持的内容 |
| Godot 实际表现 | `resources/godot/` | `story.gd` 推进剧情，`reading.gd` 控制阅读，`stage.gd` 组织画面，`audio.gd` 管理声音，`blueprint_vm.gd` 执行蓝图 |

## 蓝图计算和数据线

`pin-contracts.ts` 独立于工程模型和播放器，提供保存格式与蓝图 IR 共用的引脚类型及连接规则。`blueprintResolvedPinType` 负责结合工程、接口与固定值解析类型。关联素材的类别、组件所属对象、变量作用域等限制仍由对应的领域检查处理。

`value-registry.ts` 收集固定引脚的计算节点，复用数值注册表。节点创建时复制默认值与引脚。编译器按同一声明检查引脚，比较节点的可变输入和通用值保留各自类型。封装检查仍会单独判断提前读取是否安全。新增计算要在 `lowering.ts` 实现表达式并验证目标运行时的实际求值，特别是短路、默认输入和无效值。

可在数据线上插入的计算在定义中声明 `wireInput` 并提供唯一同类型输出。`blueprint-wire-choices.ts` 提供操作预设，保存后只留下普通节点及其参数。数据线按目标输入判重，允许来源同时接往其他节点。执行线按来源出口判重，允许多个出口汇入同一步。`blueprint-wire-insert.ts` 先检查原连线、端口和容量，再在临时图连接两端，保留入线标识。同步接口后核对其他节点和连线，整个操作只占一步撤销。自动化验收覆盖普通蓝图、页面事件图和《哀鸿》谨慎值分支的独立副本。

`blueprint-promote-input.ts` 在可复用流程和用户节点中选择可公开的标量。计算和舞台动作复用注册表，状态、输出和嵌套调用按当前定义检查。提交时重新比对原值、类型和绑定，并通过 `blueprint-interface.ts` 同步调用者。`blueprint-input-reader.ts` 供参数提升、封装和演出参数共用。未接线输入保留原值作为断线后的回退值，固定值节点原地转换并保留标识和所有出线。存盘继续使用普通可选输入、`getInput` 和数据线。`scripts/verify-blueprint-promote-input.ts` 检查两种创建入口、撤销重做和保存。

`blueprint-output-route.ts` 从唯一事件入口分析执行顺序，按节点缓存子路线。每段分别汇总继续执行和显式返回两类结果。条件和多路分支对同类结果的必经调用取交集，顺序步骤只将继续执行的结果传给下一步。固定空循环跳过循环体，动态循环保留零次执行的可能。循环体和中间步骤里的 `return` 结束当前调用，未接线的普通出口继续执行。只有提前返回的子路线可以在中间步骤与末尾之间共享。特殊入口、未知多出口或环路仍停止自动接线。

`blueprint-trial-contract.ts` 检查普通函数和用户节点的输入及整个调用链。只把本次涉及的蓝图、引用的变量声明副本和临时输入传给独立工作线程。作品和本机参数默认使用声明的初始值，试算起始值按参数 ID、类型和素材类别校验后只替换副本中的值。`blueprint-trial.ts` 使用 `preview-flow` 编译和 TypeScript IR 虚拟机执行。遇到普通时间等待时沿用虚拟机的续执行数据，保留调用栈、步数预算和累计时间。其他外部操作、实时游戏数据、页面实例和递归调用不开放。执行路线按原图、节点和引脚定位，区分实际写入与沿用默认值。编辑或切换工程后丢弃旧试算，结果不参与保存和撤销。

`blueprint-trial.ts` 按当前执行步骤、图和调用编号收集 `input` 记录，匹配连线两端后保存连线 ID、值和截断标记。分支和写入记录合并到本次执行步骤，跨调试包保留未完成的步骤。`BlueprintTrialReplay.tsx` 按步骤序号查看记录，按当前图和连线 ID 高亮，不重新求值。画布只保留当前工程版本的一次试算，允许查看子图再返回，改动工程或输入时清除。实时试玩的断点与高亮单独管理。

试算通过 `onCallFrame` 观察子图入栈时生效的参数和成功返回时的输出副本。`enter` 的调用编号、父调用编号和调用节点 ID 将两份数据对应到同一步。每次调用独立标记写过的输出，未返回时不展示中间输出。该观察接口不改变调试包和续执行数据，其他宿主无需启用。

试算失败时，IR 虚拟机在 `stop` 记录中保留执行节点及最内层失败表达式的 `sourceGraphId`、`sourceNodeId` 和 `sourcePinId`。试算面板沿执行路线定位执行节点，沿「定位问题」跳到计算节点。错误提示只列出停止步骤中出错节点已读取的连线值。失败时不提供最终输出与变量差异。超出总预算时保留路线，不推测哪个节点有错。

`blueprint-execution-analysis.ts` 在只读的静态能力分析中为每次蓝图调用维护独立局部状态。小范围计数循环按各轮实际顺序传播计数器和局部值；循环体在不同轮次重新分析执行路径。范围过大或动态时保留分析上限警告，未知路径不会被当作已验证。

`blueprint-promote-output.ts` 按自然结束和各个显式返回点分组，每组共用一个 `setOutput`。返回前用 `blueprint-wire-insert.ts` 插入并保留原执行线 ID。先在候选图校验所有写入节点、容量、接线和依赖，再通过 `blueprint-interface.ts` 一次同步所有调用者。`BlueprintPromoteDialog.tsx` 预告出口合并和写入位置。原数据线、稳定 ID、`out_` 引脚规则和保存格式不变。

`blueprintOutputCoverage` 针对选中的输出 ID，分别记录带有写入和缺少写入的结束位置。多轮循环保留前一轮已写入、下一轮提前返回的可能。只要同一出口同时出现在两组里，就只提供定位。`blueprintOutputRepair` 还要求全部写入节点可达、数据来源相同且在所有路线可读，按缺失出口生成补线预览。`repairBlueprintOutput` 在提交前重新检查来源与路线，只在候选图通过结构和覆盖检查后添加写入节点，不更改接口、默认值和调用方。覆盖提示只检查执行路线，数据类型和必填值继续由蓝图校验负责。

`scripts/verify-blueprint-promote-input.ts` 在同一隔离工程里验证从公开输入到调用方接收输出，覆盖双主题、取消、撤销重做和磁盘重读。

## 剧情对象事件

`object-event.ts` 负责本句主指令的绑定事务。`afterBlueprintId` 属于具体指令，按稳定 ID 引用蓝图。`story-event-blueprint.ts` 为点击互动与自动事件共用可独立执行的蓝图检查。对象事件首次启用工程格式 51，普通指令保留原格式。`project-references.ts` 和 `blueprint-usages.ts` 分别处理身份重写与调用位置。

`story-event-starter.ts` 在提交前检查故事参数的标识、名称、类型和保存范围，准备普通函数图和可选的新参数。写入值或加法的增量来自一个公开输入，作者可以在其他调用位置单独覆盖。两个入口检查原指令或热点后，在同一次编辑中写入参数、图和调用位置。播放器只执行原有蓝图节点，示例名称不参与运行。

`afterBlueprintInputs` 按目标蓝图的公开输入 ID 记录本次覆盖值。首次写入需要格式 52。没有覆盖时省略该字段，默认值在调用时读取。换绑和解绑移除旧参数。参数类型决定是否重写素材、角色等资源引用，同名普通文字原样保留。接口影响预览列出受影响的指令，确认删除参数时同步清理相应键。能力检查按本次实参分析可达分支。填写尚未通过检查时，面板保留局部草稿，原绑定继续生效。

`object-event-actions.ts` 将绑定的指令展开为去掉绑定字段的原指令和一次普通蓝图调用。编辑器预演经 `expandStageAction` 展开，Godot 经 `expandStageActions` 展开。存档、等待、断点与回退沿用各自的执行位置。编辑器保留原始指令下标，实际播放时才扩展步数。简单文本使用紧随指令的 `@对象事件`，复杂演出保留演出实例。多轨触发点、组合子对象和自动离场没有新增事件宿主。

Godot 剧情编译在主指令展开时记录对象事件的原始段落、行与指令下标。场景入口、嵌套效果及普通蓝图调用不生成此来源。根调用帧的 `objectEvent` 随暂停点和轨迹通过调试协议传回，编辑器只接收坐标，名称与参数从本次试玩工程快照解析。定位前再次核对当前指令、说话人及公开输入，不使用展开后的步号反查。

点击互动的「点击后执行蓝图」使用独立演出的普通 `blueprint.inputs`，不增设第二份热点参数。`interaction-blueprint.ts` 在插入、修改和分离时复核热点和演出。共享判断涵盖故事入口、所有剧情出口及 `uiStoryPlaybackUses` 返回的页面和蓝图调用。分离只复制独立演出节点与行，保留后续连接和蓝图引用。两类事件共用 `resolveStoryEventBlueprint` 完成参数校验与快照复制。

## 新增演出蓝图节点

以「播放音乐」为例，搜索 `playMusic` 可以跟踪从作者输入到播放器的完整路径。

1. 在 `stage-contracts.ts` 定义稳定类型、中文名称和说明、输入类型和默认值、素材类别、通道和等待规则。`stage-registry.ts` 据此生成引脚、属性默认值和目录项。已有五种声明覆盖换背景、播放音乐、播放音效、停止音乐和调整音乐音量。
2. 检查 `stage-flow-contracts.ts` 的参数和轨道规则、`flow-stage-effects.ts` 的字面量及执行参数校验。编辑器、复制粘贴、时间轴展开与运行时需要接受相同的输入。素材 ID 与磁盘文件名在不同阶段处理。
3. 对可执行节点，在 `lowering.ts` 生成对应 IR 指令，保留原蓝图和节点的位置。分别接入目标播放器。每一端按实际支持能力声明，尚未实现的节点应提示作者具体限制。Godot 剧情蓝图的动作和可用引脚按 `godot-flow` 声明检查。
4. 补充节点注册、错误输入、时间轴展开和执行效果的测试。至少验证一次含默认值的连线和一次参数覆盖。涉及等待时，对比执行顺序和恢复位置。

## 新增组件或宿主

- 复用 `component-v2-contract.ts` 的字段描述和 `component-parameter.ts` 的参数匹配。图片与音频都使用素材 ID，仍需核对素材类别。组件引用、变量引用和普通值各有自己的解析方式。
- 修改字段、删除定义前检查 `component-mounts.ts`。页面、方案、预制体基线、小游戏舞台和常驻对象都可能挂载同一组件。停用实例保留定义引用。扩展恢复数据按只读快照处理。
- `blueprint-minigame-hosts.ts` 统一解析舞台组件的实际使用范围。选择器可展示多个宿主的候选对象，复制蓝图时仍需提示具体宿主缺失的对象。
- 系统呈现组件按类型和用途判重。`ui-builtin-components.ts` 的 `uiBuiltinUniqueness` 与预制体合并共用。调用 `uiComponentContract` 时可提供页面组件集合，以便校验滚动目标、重复行和模板引用。

## 新增或替换试玩运行时

1. 在 `preview-engines.ts` 登记能力，并实现 `PreviewAdapter`。在 `src/desktop/main.ts` 的 `PreviewService` 构造处注册。运行时 ID 类型由能力表推导，缺少适配器会触发类型错误。
2. 主进程接收编辑器当前草稿，先验证起点和断点，再清理前一次运行。异步回调绑定运行时及会话 ID。快速切换、启动中取消和清理失败都需要单独测试。
3. 使用独立的运行目录。Godot 会话由 `godot-session.ts` 创建，只复制随程序提供的播放器文件和已校验、实际被引用的媒体。作品目录保留原样。`godot-preview-controller.ts` 校验运行消息、跟踪控制命令的回执并在退出时回收目录。
4. 本机偏好保存常用起点、显示方式与断点。临时选中的台词和点击互动仅属于本次运行。编辑器与内嵌画面的 `F5` 重新生成快照，独立游戏窗口 `F5` 复用当前快照。手动快存跨会话保留，读取时按快存中的回退历史补入已读台词。

内嵌首次试玩先编译剧情，在屏外启动播放器，同时准备素材。仅内嵌开发播放器接受 `--wait-for-book`，在 `run-<UUID>` 下等待完整的 `story.json`。临时文件写完后在同目录改名，运行前核对会话编号。准备失败或取消就回收进程与宿主，素材准备时间不占用 30 秒首帧超时。

内嵌试玩连续按 F5 时，先隐藏视口，等播放器写回设置、停止旧游戏并释放舞台和音频，再开始新会话。仅同作品、同目录、同父窗口、同可执行程序且播放器文件集合和内容一致时复用进程、原生窗口和窗口助手。每次在宿主下创建独立的 `run-<UUID>`，重建舞台、剧情和音频，首帧绘制完成后恢复显示。超时或不匹配时冷启动；独立窗口仍退出后重开。

重启时从同一作品、同一目录的上一次成功会话移交普通素材副本。每次仍从作品读取并校验实际内容，只在两个临时目录之间整体移动媒体文件夹，按素材身份和内容验证后复用对应文件，剔除旧文件，从不链接原件。缺图或类型错误按本次读取结果提示；临时副本丢失、已变动或文件系统不支持移交则重新复制。扩展、外部资源不参与普通副本移交。播放器脚本分批复制，普通图片、声音和字体在一次准备中共用路径恢复记录，每个文件仍检查链接、真实路径、文件头和完整内容。直接按最多 1 MiB 分块读写，同名同长的替换也检查；本地普通素材最多四份一批，按原有序列写入清单和存档签名。

Godot 自己生成的着色器与 Vulkan 管线缓存留在复用的宿主中，换进程时可在同作品之间移交，不带入命令、日志和游戏进度。标题骨骼动画按图集、骨架内容及采样设置复用网格和帧表，图集图片始终重新读取；采样缓存限四项、合计估算 32 MiB。切换作品、停止、启动失败时释放重启数据。发布不读取试玩缓存。
5. `PlaySession` 只向 `preview-variable-watch.ts` 交付本次会话已接受的位置事件。按运行快照中的参数 ID 和类型比较上次有效值，首次以试玩起始值为准。缺报和类型不符不覆盖上次样本。关注和最多 60 条变化只留在会话内，定位沿用剧本位置校验，切换面板不停止采样。

### 剧情对象与在场组件

工程首次挂载时启用格式 53 的 `storyObjects`。`story-object-schema.ts` 保存目标、对象身份与挂载，`story-objects.ts` 将场景、角色实例和根道具映射到舞台身份。`story-object-authoring.ts` 负责创建、复用、参数授权、改绑和移除。目标独立于某一行显示指令，不能用指令顺序、表情或显示名称作为实例身份。

在场和常驻共用第二版组件的事件定义、授权检查和同步事务。每个挂载分别持有状态、计时器和消息订阅。两类宿主各自投递消息。进入新场景时先处理离开和进入，再计算首个节点的条件。同一角色编号换表情、同一道具更新内容均沿用现有实例。离开释放实例，再次出现创建新实例。恢复存档和回退直接还原实例与计时余量，避免重发进入事件。

`story-object-preview.ts` 负责编辑器预演，按分支复制模拟状态，按演出时间采样作品参数。`godot-components.ts` 生成运行程序和挂载表，`story_components.gd` 调度 Godot 实例。修改生命周期时应同时检查 Godot 与编辑器预演。

静态预演从一次新的游戏启动状态开始。常驻组件与在场组件共享事务执行器、参数表和演出时间，分开投递消息。常驻画布根对象通过普通布尔参数暂停或恢复计时。`preview-route.ts` 分叉时复制实例快照，复用已准备好的只读程序。`story-object-trace.ts` 只在展开「预演记录」后观察确定路线上的事件。候选路径不写入记录，记录不进入工程、历史或存档。

`story-object-link.ts` 将对象联动生成为两张可编辑的第二版组件蓝图。发送方声明消息和发送权限，接收方声明订阅和指定参数的读写权限。两次挂载均成功后才提交工程变更。收发关系从当前挂载、消息声明和蓝图节点推导，支持同一接收图在多个对象上复用。重新指定目标保留挂载标识。预演、各运行端和存档沿用在场组件的消息队列和实例机制，无额外格式字段。

### 常驻画布的参数显示

`parameter-hud.ts` 在游戏的常驻画布创建普通文字对象。文字以单向属性关联读取参数，格式与布局沿用页面编辑器。重复操作根据参数和文字组件标识定位已有对象。`story-hud.ts` 复用界面布局、绘制顺序、主题和父级显示条件，生成剧本预览与 Godot 共用的只读显示项。编译器按需收集图片和字体，无法表示的控件单独给出带定位的警告。

数值进度条沿用 `value` 单向来源，按顺序限幅、减下限、除以区间宽度。`hud-progress.ts` 解析直接绑定或普通数值参数及其启用的四则运算和限幅修改器，供剧本预览与 Godot 剧情编译共用。文字和进度条按类型分别定位，复用现有工程格式。范围只控制显示，不写回参数。

`parameter-hud.ts` 仅对标准三步换算开放范围编辑，严格核对步骤标识、运算、启用状态和数值。应用时重新检查当前常驻画布、组件、参数、锁定层级和原范围，原地更新换算及初始比例。自定义公式和直连参数只提供定位。草稿跟随作品、参数、画布、控件和已保存范围切换，撤销与重做不会套用旧草稿。

`parameter-hud-visibility.ts` 复用成员的 `visibleWhen` 布尔等值判断，独立控制参数文字和进度条，不改对象根与其他成员。只编辑无条件或普通剧情开关的单项判断，已有显隐属性来源、控制器路由、蓝图写入、组合条件和锁定层级均保留。提交前重新核对目标和条件快照，解除操作只删除成员的 `visibleWhen`。

剧本预览采样当前路线的参数。Godot 监听参数变化，更新相关文字、进度和可见性，读取存档时从恢复的参数重新计算。常驻显示层不接收输入，独立于场景镜头。

### 试玩组件状态

Godot 试玩将 `componentWatch` 附在现有位置事件中。上报范围仅限于已挂载的常驻、在场组件。只读采样不写入存档，不含页面组件、消息内容和脚本代码。计时器只报告累计触发次数。普通发布不需要编辑器监视通道。

`preview-component-watch.ts` 按本次启动时的工程建立挂载表，核对对象、挂载、蓝图、私有状态类型及计时入口。无效的组件数据会被忽略，同一事件的有效剧情位置和变量仍可更新。空的实例列表表示已没有实例。实例过多时保留总数，界面将未上报的实例与确认离场的实例分开显示。

### Godot 常驻设置与参数作用域

`godot-settings.ts` 从工程的常驻对象、挂载和角色音量行生成初始偏好及参数绑定，使用 `gameRuntimeSlots`、`gameRuntimeProblems` 和 `playerPreferences` 定义的范围。播放窗口仍由试玩工作区控制。对于静态启用的设置，已确定目标的参数绑定编译为变量读写，固定值只允许读取。保留作者节点标识、引脚和调试来源。无法预先确定的角色输入和不支持的启用来源在启动前报告。

未绑定的「读取玩家选项」和「设置玩家选项」使用 IR 的 `preference` 作用域，仅由 `godot-flow` 通过已登记的节点开放。`sessionPreferences` 按设置和角色登记本次可读写的目标。角色引脚连接蓝图输入时，编译器按每次调用的实际输入或默认值检查目标，运行时按调用帧求值。目标有关联参数时写入原参数。未绑定的值只在 `story_state.gd` 的 `preferences` 中保存，不进入参数表、位置上报或回退快照。角色音量使用独立的角色标识，空标识只对应旁白。调试记录的作用域与作者可以创建的普通变量作用域分开。

`story_state.gd` 管理本次试玩的变量和设置。剧情赋值、本句演出和蓝图 VM 的宿主写入走同一个入口。先校验所有受影响的绑定，再更新状态和使用该状态的播放模块。回退快照只保留作品参数。读档和重新开始时合入当前会话的本机参数，重新计算选项条件、对象启停和混音。读档之前不重复运行作者的蓝图。

常驻画布根对象跟随开关时，编译器保留 `activeId` 和 `gameRuntimeSlotId`，选项节点在执行时查询开关。对象启用时读写原参数，固定值只允许读取。停用时，`_inactive_values` 单独保存会话中的临时值，未写入时回落到作品默认设置。新会话清空临时值。切换时只更新受影响的设置，保持正在播放的音频实例和播放位置。

编辑器剧本使用 `storyPreviewContext` 记录临时选项和每个角色的音量。`preview-route.ts` 将这两项纳入路径去重，并为分支复制状态。时间轴采样使用独立副本。`gameRuntimePreviewSettings().story` 按当前参数叠加已启用的绑定，供对白预览和手动试听使用。运行 `node --import tsx scripts/verify-story-preferences-editor.ts` 检查双主题的实际音量、对白框透明度、选句切换和保存读盘。

`godot-story.ts` 先收集可达剧情的蓝图调用，再生成对白时间表。后文能改字速时，即使首句的初始字速为零，也会准备重新开始时所需的字音和逐字动画。`dialogue_timing.gd` 在台词开始显示时按当前字速计算逐字时刻。局部速度权重、停顿、随机顺序和字音索引由编辑器提供。音频快照保留语音对应的角色标识，恢复时重新应用当前混音。运行 `node --import tsx scripts/verify-godot-preview.ts --settings` 可验证设置、时间表、播放实例、断点、回退和读档。

### Godot 常驻蓝图组件

`game-runtime-blueprint-authoring.ts` 为常驻画布和逻辑列表提供同一套创建与挂载方法。空白蓝图沿用启动事件，计时器通过定时事件的 `elapsed` 输出和 `setComponentVariable` 写入独立的作品参数。生成的节点、接线和读写授权均可编辑。创建前检查宿主及资源上限，定义、参数与挂载合并为一个撤销步骤。运行 `node --import tsx scripts/verify-runtime-component-editor.ts` 验证深浅主题下的创建、撤销重做、保存和打开定义。

`godot-components.ts` 复用 `gameRuntimeBehaviorDispatch` 及组件字段和能力校验，按图编译同步程序，按挂载登记输入、变量授权、消息和事件入口。组件程序与剧情的 `programs` 分开保存。`godot-component-transaction` 只对已登记的组件节点生成 `component` 状态读写，辅助函数沿用同步函数检查。组件不借用剧情执行器的等待、断点、演出和玩家选项权限。

`story_components.gd` 在新试玩时挂载，分发启动事件后按队列顺序处理消息。`component_event.gd` 为一次事件准备私有状态副本和授权变量，成功后统一提交参数、私有状态和消息。单事件失败不回滚已完成的其他事件。每批消息最多 256 条，事件执行最多 4096 次。计时与剧情共用帧时间，按最近的事件边界拆分。回退和读档恢复私有状态和计时余量。重新开始沿用同一次试玩的实例，正常关闭播放器时执行退出并释放。运行 `node --import tsx scripts/verify-godot-preview.ts --components` 检查真实窗口中的双实例、消息、暂停、选项刷新、回退、存读和拒绝越权。

### Windows 内嵌试玩

Godot 的 `stage_history.gd` 只负责排版和阅读输入。`story.gd` 在完整显示的台词离开时为对应回退点加标记，更改前复制顶层记录，保持暂存的原路线不变。当前句按实际打字进度收录。打开回顾会单独暂停演出和音频，`reviewing` 与阅读按钮状态一起上报，手动暂停及断点仍由原来的会话处理。

`godot-session.ts` 按工程目录、作品 ID 和入口节点划分本机快存，文件位于编辑器数据目录的 `godot-preview-saves`，不写入作品和临时会话。编译内容和复制时计算的素材摘要决定兼容性，不纳入会话 ID、调试断点和临时素材路径。`quick_save.gd` 按从新到旧的顺序保存最多 150 个回退点、16 MiB 数据。载入前核对格式、内容签名和校验和，仅解码不含对象的值，台词和剧情调用帧重新绑定到当前编译结果。按下读取才恢复快照，不重新执行当前句，玩家设置仍归本次试玩。写入完成后才替换旧档，替换中断时可读前一份。

- `PlayWorkspace` 上报 CSS 视口和可见性。`preview-viewport.ts` 根据编辑器缩放、目标显示器 DPI 和客户区计算物理像素，保留最小化前的原始视口。
- Godot 的 `--wid` 指向主编辑器，Windows 下使用编辑器拥有的无边框窗口，保留独立的渲染表面。播放器返回首帧和原生窗口 ID 后，`godot-viewport.ts` 交给本次会话的窗口助手定位。助手每次核对父、子进程 ID 和所有者关系，只接收矩形与显隐值；移动窗口、折叠侧栏或显示弹窗不会重发剧情控制。停止时关闭命令管道并回收子进程。
- 内嵌和独立窗口都用 `stage.gd` 上报的阅读状态驱动编辑器内的按钮。`studio:preview-reading` 接受当前主编辑器的会话 ID 和限定动作，主进程与播放器分别核对当前可操作性。焦点切换、重跑、退出和蓝图调试沿用各自的控制入口。独立窗口自行处理阅读快捷键。素材读取失败的详情发到编辑器的试玩诊断，游戏中的临时消息由 `stage_notice.gd` 显示。

## 互动与剧情等待

- `creator-branch.ts` 共用段尾插入检查、分组和连线布局。选择和点击互动分别生成普通剧情节点。`interaction-stage-edit.ts` 负责区域增删、改名与连接。保留真实出口上暂时未启用的过渡，删除区域时一起清理。
- 互动区域的 `objectTarget` 复用 `StageObjectTarget`。首次绑定要求格式 50。手绘坐标和「需要角色在场」分别保留，解绑只移除对象引用。`interaction-objects.ts` 计算立绘非透明外框或视觉根框经过缩放、旋转、镜头变换和画面裁切后的矩形。`interaction-object-preview.ts` 将当前演出转换为可点选的实例，舞台与示例路径使用同一套判断。存档只引用实例身份，显示时重新计算坐标。
- `interaction-blueprint.ts` 在指定区域与原目标之间插入普通独立演出。按区域 ID 和原目标校验连接，沿用剧情组、调用范围与出口过渡。快捷入口按真实演出结构识别蓝图，在插入时检查依赖的运行能力。文本、撤销、调试与各播放器继续使用已有的蓝图调用。
- `preview-origin.ts` 计算互动的临时起点。复跑前核对前段连接，避免草稿改动后沿用错误的前文。`godot-story.ts` 只编译可达分支，停用的超时出口不引入媒体依赖。角色 ID 与立绘实例 ID 分开传递。
- `story.gd` 驱动剧情、入口蓝图和等待。`story_interaction.gd` 按进入时的状态筛选热点，分配本次等待的实例号并记录剩余时间。读取和回退重建实例，旧输入失效。`stage_interaction.gd` 只负责画面与输入，编辑器通过已校验的位置事件获得每个区域的状态。
- 互动按角色实例判断在场状态。前句结束和互动场景入口的临时角色都不会激活区域，退场动画期间也不接收点击。独立演出带入的单句角色保留至下一句真实对白结束。用重叠区域验收时，同时检查可点击区域和点击后实际到达的台词。
- `story_transition.gd` 沿真实出口传递连线设置，在下一个可见节点之前处理淡出和保持。入口动作和淡入可并行。快进、暂停、暂存及回退由剧情时钟统一驱动。测试包含经赋值节点再进入后文的分支。

## 剧情演出时钟

`text-presentation.ts` 解析角色、预设与本句样式，`screenTextPlacement` 为编辑器和 Godot 提供同一套画面文字中心和宽度。`godot-dialogue.ts` 编译逐字时刻、局部字形、字音和可选的 `place`。`stage_dialogue.gd` 只按当前句切换对话框或画面排版，`dialogue_rich_text.gd` 用完整文本排版后再逐字显示，换行不占用字音和显示时刻。字幕保留原台词身份，隐藏、回退和暂存仍走同一套阅读控制。

`godot-text-motion.ts` 将相邻的相同动画合并，用 `textRevealPlan` 和 `textExitStart` 生成入场和退场时刻。`dialogue_motion.gd` 把富文本的原文位置换算成跳过换行的字序，按字形中心处理变换，描边和阴影共用变换。平常台词无需自定义字形效果。开始退场时取消尚未执行的本句触发点，保留角色动作和声音。`story.gd` 在退场结束或点击跳过后才进入下一句，暂存保留退场和循环时钟。读档和回退显示已补全的正文，不补播字音。

`stage-playback.ts` 定义角色动作数据和严格校验，保留组合中的自身片段与舞台触发点。`godot-stage-motion.ts` 按实例解析角色预设和动作，保留原始过渡秒数、属性曲线总时长以及独立的后续偏移。执行时由 `story_motion.gd` 结合当前姿势选择入场或更新规则，为同一实例替换旧片段。离场的实例从在场集合移到单独的绘制集合，新入场会取消同一实例的离场；切换背景清除非常驻实例。

`actor-motion-starters.ts` 只生成普通角色动画和相对曲线，不引入运行时特例。`passage-actor-motion.ts` 在台词开始前读取舞台快照，按角色实例定位现有指令。添加、重用和修改由同一事务提交，改动保留单次时长、幅度和对象事件。多条同目标动作、手动关键帧和复杂时间轴仍在原处编辑。移除快捷指令不删除动画库资源。

`motion_samples.gd` 只采样数值，不访问引擎节点。每个片段创建时准备一次有序曲线，历史记录只复制会变化的姿势和时钟。`stage_world.gd` 每帧只更新正在变化的立绘、背景或镜头，不重建素材和层次。震屏偏移用画布像素叠加，不写回镜头基准。点击区域取实际显示的变换；从本句或互动起播时，前文动作直接取终点，不重新挂载循环或离场片段。

`story_visuals.gd` 按实例维护道具的内容时钟、替换和离场进度。连续替换时冻结当前各层的内容采样时刻、偏移和透明度，在镜头内继续合成；离场时冻结内容，只推进退出时钟。每个实例最多保留 8 个旧层，同屏限制 128 个实例、4096 个对象和 16384 个粒子。`visuals.gd` 复用序号对应的绘制层，只有尚未离场的当前层能提供点击范围。

### 蓝图舞台动作

`godot-flow` 独立声明可执行的显示角色、隐藏角色、镜头和震屏引脚，不改变编辑预览的能力。`godot-blueprints.ts` 将保存演出的原文或舞台节点 ID 替换为预编译表句柄。`godot-blueprint-actions.ts` 复用普通剧情的立绘构图、曲线和媒体检查，按调用参数与说话人收集变体。角色和素材引用必须能静态确定；只有白名单内的数值和等待开关允许动态求值。调用层数、参数组合和动作变体分别限制为 32、8192 和 16384。

`blueprint_vm.gd` 按原节点暂停、读取输入并传递调用帧过渡；`blueprint_stage.gd` 匹配已登记的固定参数和说话人，验证动态值，再按外层到内层覆盖角色各阶段过渡。动作交还 `story.gd`，等待、跳过和覆盖沿用普通剧情，不在虚拟机内启动第二套演出时钟。每次调用只修改本次动作副本。

### 声音与分轨

`passage-audio.ts` 从预览状态和本句指令收集音轨，按轨分别修改播放、停止和音量；重复指令及组合演出不强行折叠。`godot-audio.ts` 校验声音指令、分轨和片段参数。音频素材及混音分类在编译时确定，片段数值可以从蓝图动态输入，应用参数后才裁剪素材区间。更换素材时不继承旧素材长度。

Godot 的 `audio.gd` 统一管理普通通道、轨道设置与片段实例。`audio_track.gd` 即使空轨也推进相对音量渐变，最终音乐增益为音源、轨道和玩家混音的乘积。`audio_clip.gd` 只按实例替换，按素材实际长度限制截取范围，每个分类最多 32 个片段。剧情通过 `advance_stage` 推进轨道与片段，跳过阻塞等待时才校正未结束片段的播放位置。普通音源独立跟随解码器。暂存与回退保存轨道渐变和片段时钟，不保存播放器对象。

### 剧情衔接与转场

`flow-transition-preview.ts` 只为直接相邻、前文明确、能静态表达的对白段落取参考帧。按受限路径复用台词预览快照和已有舞台图层；不确定时保留 A/B 样例。模块编辑及流程图的连线属性共用 `FlowTransitionInspector`，预览播放和拖动不写回作品。

`sceneFlowTransition` 和 `performanceFlowTransition` 将跳转、独立演出或章节标题设置投影到连线模型。Godot 保留三种来源，`story_transition.gd` 到下一处真实画面时一次决定过渡：最后一个显式出口（包括直切）优先，其次演出结束，再次场景跳转。纯色在淡出、停留期间阻塞剧情，淡入与新场景一起播放；叠化不阻塞。快进清除进行中的过渡，本句起播不补放前文转场。Godot 支持部分标题操作和基础存档槽。仓库版《哀鸿》验收三个结局，本机当前模板另验两个结局。

Godot 的素材解锁与图片显示记录由 `story_state.gd` 按试玩会话保存，独立于剧情回退和存档。标题通过页面路由和控制器投影读取单个图片列表，沿用分组和单图解锁条件。单纯解锁只传素材 ID，只有收藏用到的额外图片缺失时不会阻塞剧情。`pnpm test:godot` 验证仓库版《哀鸿》。本机安装双结局版时，可在构建后用 `pnpm test:godot-current` 从 `aihong@current` 的隔离副本验证模板打开、新建作品、内嵌试玩、两个结局、读档及收藏，并检查试玩报错定位。

叠化只在运行时保留一张离屏舞台。快照存剧情时钟、姿势和道具层数据，历史与暂存不持有纹理。`stage_transition.gd` 按旧舞台数据重建单次绘制的 `SubViewport`，像素总量限制为 1920×1080，不截取主窗口，不实例化旧对白、工具栏或点击区域。正在播放的残影仅参与绘制，新画面的真实对象决定命中。下一次切换与读档会释放旧的离屏舞台。

### 对白排版与字音

`text-span-quick.ts` 只定义选区的样式补丁。模块编辑复用 `applySpanStyle`，保留已有颜色、字体和停顿；保存仍使用 `textSpans`、`textPauses`。快捷样式不另建资源，也不改角色的全局预设。

`godot-dialogue.ts` 合并角色、预设和单句样式，用规范化后的 Unicode 码点区间生成排版片段。片段位置包含换行，`textRevealPlan` 与 `typeSoundTimes` 的时刻表不含换行。`dialogue_rich_text.gd` 用字体栈和纯文本渲染，缩放重排保留已显示字数。`stage_dialogue.gd` 按控件实际计数处理换行，播放时每帧至多发出一次打字音请求。

`audio.gd` 单独复用一个打字音播放器，使用主音量、音效音量与文字打字音量的乘积。它不参与语音等待、普通声道的替换或存档。读档、回退直接显示完成的台词，暂停冻结播放，手动补全和快进停止打字音。`node --import tsx scripts/verify-godot-preview.ts --dialogue` 检查真实窗口的文字和声音，`node --import tsx scripts/verify-text-span-quick.ts` 检查选区编辑。

### 本句时间轴

`godot-line-performance.ts` 校验各表和触发点，展开角色能力和结构化效果，复用普通指令的媒体、曲线和说话人解析。单句所有表合计最多 1024 条展开动作，剧情跳转目标也参与可达性检查。`story_timeline.gd` 管理本句台词、配音和等待状态，`stage_cues.gd` 统一调度本句和角色动画。同刻按注册和原始顺序执行，快照引用不可变指令，单独保存队列、时钟、顺序和媒体作用域。

`godot-stage-motion.ts` 对组合中的角色、图片、音效递归编译，复用普通与蓝图演出的素材和可见范围检查。`story_motion.gd` 在实际开始动作时注册角色触发点，先过渡再播放的动作按最终过渡时长延后。换句仅撤销本句队列，重播、替换动作、离场和换景清场按角色实例撤销尚未触发的事件。已经触发的媒体遵循自身的播放规则，组合中的显示和隐藏共用本次播放的局部实例，不会冲掉另一次播放。队列合计最多同时等待 1024 条，一次连续派发最多 4096 条。角色队列不占用本句等待或自动阅读条件。

`story.gd` 在触发点和主指令等待结束处拆分帧时间。每个片段只收到触发后的时间，表内动作不会占用主指令的等待槽。离开台词取消尚未执行的本句触发点；已有动画、曲线、音频与按句对象仍由各自的播放和生命周期规则管理。自动阅读等待触发队列、文字和配音结束，手动点击允许提前离开非阻塞的已显示台词。

## 场景对象与移动

场景布置复用剧情场景标识。编辑器与编译器共用 `scene-world.ts` 解析预制体、实例覆盖与父子坐标。编辑时允许暂时重叠，启动时检查玩家出生点。场景预制体可以保存对象控制分组和进出蓝图，实例可单独覆盖、停用和恢复。场景级改键与设备设置不随预制体传播。只有可达且有移动对象的场景会下发非默认 `sceneInput`。

`scene_world_input.gd` 把键盘、手柄和屏幕摇杆合成长度不超过 1 的方向向量。`scene_world_motion.gd` 负责边界和碰撞，触发结果交回剧情参数。存档记录场景与玩家位置，不记录按住的按键。同场景换句保留位置，切换场景重新布置。试玩通过 `sceneWorld` 上报玩家坐标，触发区读同一份故事参数。

## 游戏发布

`export-settings.ts` 对新作品默认选择 Windows。Windows、Web 和 Android 使用同一套剧情编译、运行脚本与资源清单。三者的发行模板、资源上限和成品布局按平台独立检查。平台未设置时要求作者在「游戏导出」中确认选择。

`godot-release.ts` 用 `flowStart: 'launch'`、`blueprintDebug: false` 编译完整启动入口，检查作品目录和游戏内容。独立发布复用 `godot-session.ts` 准备播放器和所需素材，去掉会话 ID、调试标记与断点，把资源路径改为 `res://`。生成 PCK 使用标准版 Godot 和 `resources/godot/tools/pack.gd`，玩家端 EXE 则复制自官方 Windows x64 release 模板，不分发标准版程序。模板 `windows_release_x86_64.exe` 先在 Godot 程序旁查找，再找其下的 `editor_data/export_templates/4.8.stable/`。

导出到新目录，不覆盖重名目标。Windows 默认保留同名 EXE 与 PCK，可选择把 PCK 内嵌到 EXE。Web 使用单线程模板和独立主题字体；Android APK 支持临时或固定签名。具体限制见[游戏导出](game-export.md)。

成品快存用 `user://progress.vnsq`，不使用编辑器的 `godot-preview-saves`。Web 通过 Godot 的自定义用户目录把同一作品的存档和偏好放到浏览器持久化的 `/userfs/<作品目录>`。不要在文件名中再拼一次目录。验收时关闭页面、重新打开并读档，不能仅看本次运行内的保存提示。

## 构建与验收

在 `editor` 目录执行。开发版优先使用 `VNS_GODOT_EXE` 指向的标准版程序绝对路径，未配置时依次查找 `resources/godot-bin/` 和相邻的 `../godot-lab/sdk/` 下的 `Godot_v4.8-stable_win64.exe`。试玩无需发行模板。Windows 桌面构建用系统 .NET Framework 4 的 `csc.exe` 生成内嵌用的 `dist-desktop/godot-viewport.exe`。

```powershell
corepack pnpm build
corepack pnpm test:godot
corepack pnpm test:godot-release
node --import tsx scripts/verify-godot-preview.ts --motion
node --import tsx scripts/verify-godot-preview.ts --composition
node --import tsx scripts/verify-character-animation-composition-editor.ts starters
node --import tsx scripts/verify-godot-preview.ts --transitions
node --import tsx scripts/verify-godot-preview.ts --flow-transitions
node --import tsx scripts/verify-flow-transition-preview.ts
node --import tsx scripts/verify-godot-preview.ts --dialogue
node --import tsx scripts/verify-godot-preview.ts --screen-text
node --import tsx scripts/verify-godot-preview.ts --text-motion
node --import tsx scripts/verify-godot-preview.ts --text-exit
node --import tsx scripts/verify-screen-text-placement.ts
node --import tsx scripts/verify-text-span-quick.ts
node --import tsx scripts/verify-godot-preview.ts --stage-blueprints
node --import tsx scripts/verify-godot-preview.ts --audio
node --import tsx scripts/verify-godot-preview.ts --line-performance
node --import tsx scripts/verify-line-authoring-editor.ts
node --import tsx scripts/verify-godot-preview.ts --embedded
node --import tsx scripts/verify-interaction-stage.ts
node --import tsx scripts/verify-play-workspace.ts
node --import tsx scripts/verify-module-quick-actions.ts
node --import tsx scripts/verify-blueprint-wire-insert.ts
```

`test:godot` 包含蓝图执行对照、样例整作分支验证和真实窗口验收。窗口测试会启动独立进程，建议串行执行。目检新建作品的对白、选择、暂停和主编辑器断点状态，以及样例章节、正文和结局。自动验收可检查程序状态和空白画面，文字可读性、布局和演出效果仍需要目检。

`test:godot-release` 另需官方发行模板和可交互的 Windows 桌面。`scripts/verify-godot-release.ts` 在隔离目录导出样例，移动 EXE 和 PCK 后移除临时构建目录，启动独立程序检查标题、对白和 F2 快存。再次移动成品并用新进程从标题按 F3 恢复，核对后续台词及文件摘要。该专项不经过编辑器的导出面板，也不覆盖所有工程或 Android。

`verify-play-workspace.ts` 用 Godot 真实会话的位置事件核对变量关注、变化历史、回退、快存、编辑定位、修改后 F5 重启与从本句还原前文。另检查取消编译、内嵌首帧和独立窗口。`verify-module-quick-actions.ts` 复用 `scripts/lib/module-dialogue-workflow.ts` 的会话监听和原生窗口操作，用 Godot  检查两条记忆分支与三条直接分支。

`verify-godot-story-routes.ts` 在无窗口模式下将角色、镜头与震屏的采样结果逐项对照 `scripts/lib/godot-motion-reference.ts` 的核心参考采样，覆盖零时长、同一时刻多个关键帧、不同属性曲线、组合动作和过渡混合。`verify-godot-preview.ts --motion` 单独运行真实窗口演出验收，按指定步长检查渲染姿势、对象事件、暂停、暂存、回退和移动中的点击区域。`--composition` 另测组合动画的角色、图片、声音联动及队列归属。

`--embedded` 只验收 Windows 内嵌试玩，追加 `--light` 切换浅色主题。`embedded.json` 保存窗口所有者、缩放与显隐测量及截图来源。编辑器没有处于前台时，只捕获本次 Electron 页面和已核验的 Godot 原生窗口，按实测客户区坐标合成 `aihong-embedded.png`。这种截图能核对两层画面与位置，不用来证明前台窗口堆叠。缩放后按游戏客户区位置直接发送字条点击，另行检查分支结果。

点击互动使用同一份测试工程对照编辑器路线预演和 Godot 真实窗口。预期进入互动时好感度为 3，点击后蓝图赋值为 8，接回原剧情并增加 2，最终在「河边」读到 10。另在《哀鸿》副本开场加入角色、字条和离场区域，实机检查断点、恢复互动和原剧情选择，原模板保持不变。

正式发布的切换标准见[运行时决策](runtime-decision.md)。自定义页面、平台发布、跨会话存档、脚本扩展和性能分别验收。
