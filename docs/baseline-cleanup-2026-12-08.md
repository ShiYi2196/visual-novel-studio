# 测试基线收敛与页面接口实机复验

日期：2026-12-08。范围：开发工作树；保留前序未提交改动，未提交、未推送、未打包编辑器安装程序、未更新安装版。

> [!IMPORTANT]
> **最终 `attempt-03`：定向 59/59 通过，类型检查通过，全量 5931 项（5924 通过、0 失败、7 跳过），开发构建通过。真实 Ren’Py 8.5.3.26051504 的页面接口验收 35/35 用例、212/212 断言通过。3513 个冻结输入验证期间无漂移。** 本轮额外修复了实机发现的未知版本存档页面无法安全退出问题；失败证据保留，不能用最终结果改写此前失败事实。

## 1. 本轮目标与范围

本文记录当时的测试基线和真实运行时复验。前序涉及的浏览器发布与独立试玩实现均已退役。前序仍有 13 项失败，本轮解决了这些问题，先前的失败和浏览器验收结论保持原样。现行发布方式见[游戏导出](game-export.md)。

本轮修改两个产品模块和七个测试文件：

| 文件 | 本轮变化 |
| --- | --- |
| [line-preview-cache.ts](file:///E:/Project/Visual%20Novel%20Studio/editor/src/core/line-preview-cache.ts) | 对白数据依赖失效、不可变上下文刷新及静默行边界 |
| [ui-page-interface-runtime.ts](file:///E:/Project/Visual%20Novel%20Studio/editor/src/runtime/ui-page-interface-runtime.ts) | 隔离接口记录的安全退出与资源释放；保留前序已修改的 `retain_after_load` 守卫 |
| [line-preview-cache.test.ts](file:///E:/Project/Visual%20Novel%20Studio/editor/tests/line-preview-cache.test.ts) | 游戏数据按值比较；新增静默行、对白驱动条件路径回归 |
| [preview-timeline-dependencies.test.ts](file:///E:/Project/Visual%20Novel%20Studio/editor/tests/preview-timeline-dependencies.test.ts) | 比较游戏数据值，保留轨道依赖与缓存引用断言 |
| [extension-page-logic.test.ts](file:///E:/Project/Visual%20Novel%20Studio/editor/tests/extension-page-logic.test.ts) | 扩展页面直接行绑定；安装与启用页面的边界 |
| [ui-repeat.test.ts](file:///E:/Project/Visual%20Novel%20Studio/editor/tests/ui-repeat.test.ts) | 列表直接行绑定及实例作用域读取器编译契约 |
| [ui-system-repeat.test.ts](file:///E:/Project/Visual%20Novel%20Studio/editor/tests/ui-system-repeat.test.ts) | 当前生成控件格式要求与严格拒绝低版本声明 |
| [ui-event-animation-navigation.test.ts](file:///E:/Project/Visual%20Novel%20Studio/editor/tests/ui-event-animation-navigation.test.ts) | 使用真实可访问名称定位“新建动画”按钮 |
| [ui-transform-binding-runtime.test.ts](file:///E:/Project/Visual%20Novel%20Studio/editor/tests/ui-transform-binding-runtime.test.ts) | 新增有／无动画预设两种情况下的隔离记录安全退出回归 |

## 2. 原 13 项失败与修复原则

前序全量测试总计 5928 项、17 失败，其中 4 项在前序阶段已修复，本轮收敛余下 13 项。

| 数量 | 根因 | 本轮处理 |
| ---: | --- | --- |
| 6 | 缓存快照与直接推演各自创建 `gameData` 闭包，函数引用不能深相等；缓存还存在真实的游戏数据刷新缺口 | 比较七个全局游戏数据键的求值结果，并修复缓存语义 |
| 2 | 时间轴依赖测试同样深比较了新建闭包 | 按值比较游戏数据，保留其余完整结构、Map 与引用复用断言 |
| 1 | 扩展列表测试仍期望自动创建两个隐藏参数 | 验证包内与启用后页面保留两个直接 `row` 来源，不生成隐藏参数 |
| 2 | 普通列表测试仍期望参数来源及旧生成代码 | 验证直接行值栈、`valueRows` 和页面实例作用域读取器 |
| 1 | 系统列表测试把当前生成控件错误标记成格式 17 | 完整控件要求格式 32；去除显式图像模式后仍要求 25，拒绝 24 和 17 |
| 1 | 动画按钮测试按旧显示文字“＋ 新建动画”定位 | 按真实 `aria-label`“新建动画”精确定位 |

### 2.1 预览缓存不是只让比较通过

- `comparableSnapshot` 只把 `context.gameData` 转换为 `speaker`、`hasSpeaker`、`dialogue`、`scene`、`chapter`、`skipping`、`autoForward` 七键的求值对象；没有丢弃函数字段的含义，没有把整个快照 JSON 化。
- 普通纯对白编辑继续复用舞台 Map 和动作数组，仅更新对白对象及复制后的上下文；旧快照与旧参数对象保持不变。
- 工程包含 `getGameData(dialogue)` 蓝图节点或 `source: dialogue` 参数时，对白正文是潜在的动作／路径依赖，修改正文必须重新推演，不能只修显示文字。
- 保守检查覆盖工程蓝图和时间轴图；存在读取能力但实际未执行时，也可能重推演。优先保证语义正确，没有在本轮加入复杂的可达依赖追踪。
- 文字样式、局部标记与停顿仍不使舞台缓存失效。
- 静默行可保留上一句舞台引用，但游戏数据中的对白必须继续为空，不能因为编辑前文而恢复为旧台词。
- 新回归夹具用不同背景明确区分条件分支，修改上一句后检查新变量值、实际背景路径及旧快照不变；夹具同时经过 schema 与诊断校验。

### 2.2 当前数据模型与身份边界

- 列表内容直接绑定 `historySpeaker` / `historyDialogue` 的 `row` 字段，不再生成隐藏参数。
- 打包、安装、启用、恢复和移除仍是不同步骤。安装扩展只登记；本轮测试明确断言安装后界面仍与原工程相同，再检查启用后的绑定。
- 保留列表布局、生长、父子层级、行身份、页码／模式、错误诊断、资产冲突与容量上限断言。
- 保留动画单击／拖动不切页、双击切设计器、返回时视口与选中态不变等行为断言。
- 未为历史格式增加迁移或旧执行分支。

## 3. 实机发现的隔离记录退出缺陷

### 根因

读档恢复会把未知接口版本移入 `vn_ui_interface_recovery`，阻止读取未知内容；但关闭入口仅从正常接口记录表取值。未知记录已被移走，因此关闭入口提前抛错，既有“隔离记录强制安全退出”分支无法到达。

这属于当前存档损坏／未知版本的安全恢复边界，不是恢复被用户取消的旧版兼容能力。

### 修复

- 只有精确实例键已在隔离表中时，关闭入口才返回仅包含页面、键和任务身份的临时退出描述；不把它登记为正常接口状态。
- 隔离记录直接返回 `navigated` 完成结果及当前声明的默认输出；不采用未知输出或调用方传入结果，不执行 `closeRequested`、退场预设或 `closed` 回调。
- 退出释放对应预设和组件实例，但完整保留隔离原件。
- 真正缺失且未被隔离的实例，继续抛出“页面实例缺少接口状态，不能执行关闭回调。”。
- 新 Python 回归执行实际生成代码，分别验证有／无动画预设两种输出分支；断言未知原件完整、正常记录表仍为空、不执行回调，并保留缺失实例反例。
- 前序两处 `retain_after_load` 守卫本轮随完整真实 SDK 生命周期一起复验；未将轻量 Python 测试冒充真实 Ren’Py 验收。

## 4. 验证轮次与失败保留

| 轮次 | 结果 | 保留证据 |
| --- | --- | --- |
| `attempt-01` | 定向 58 项：56 通过、2 失败。新增夹具背景素材 ID 与段落 ID 冲突；旧列表正则未包含实例读取器 | [定向日志](file:///E:/Project/Visual%20Novel%20Studio/editor/artifacts/baseline-cleanup-2026-12-08/validation/attempt-01-targeted.log)、[初始冻结清单](file:///E:/Project/Visual%20Novel%20Studio/editor/artifacts/baseline-cleanup-2026-12-08/validation/source-freeze.json) |
| `attempt-02` | 定向 58/58、类型检查通过、全量 5930 项（5923 通过、0 失败、7 跳过）、构建通过；真实 Ren’Py 在未知版本存档退出用例失败 | [定向日志](file:///E:/Project/Visual%20Novel%20Studio/editor/artifacts/baseline-cleanup-2026-12-08/validation/attempt-02-targeted.log)、[全量日志](file:///E:/Project/Visual%20Novel%20Studio/editor/artifacts/baseline-cleanup-2026-12-08/validation/attempt-02-test.log)、[实机失败报告](file:///E:/Project/Visual%20Novel%20Studio/editor/artifacts/ui-page-interface-runtime/2026-12-08T15-22-17.444Z/report.json) |
| `attempt-03` | 新增隔离退出回归后重新冻结，并重新执行全部检查、构建与实机验收，全部完成 | 见下一节 |

`attempt-01` 修正了夹具 ID，未放宽全工程 ID 唯一性校验；列表断言精确要求 `valueRows: True` 和 `get=_vn_display_get`，未改成宽泛匹配。`attempt-02` 实机失败是产品缺陷，修复产品并新增回归后才重跑，未删除该用例。

实机失败还引发 Ren’Py 测试异常清理阶段的 `NoneType` 次生异常；原始 [失败运行日志](file:///E:/Project/Visual%20Novel%20Studio/editor/artifacts/ui-page-interface-runtime/2026-12-08T15-22-17.444Z/page-interfaces.log) 完整保留。最终通过不回写该报告。

## 5. 最终验收：`attempt-03`

先准备实现与验收脚本，再冻结源码；下列阶段严格串行，构建完成后才运行实机验收。耗时为外层命令实测，不与测试引擎内部耗时混用。

| 检查 | 结果 | 外层耗时 | 证据 |
| --- | --- | ---: | --- |
| 8 文件定向测试 | 59 通过、0 失败、0 跳过 | 8.39 秒 | [定向日志](file:///E:/Project/Visual%20Novel%20Studio/editor/artifacts/baseline-cleanup-2026-12-08/validation/attempt-03-targeted.log) |
| `corepack pnpm typecheck` | exit 0 | 100.60 秒 | [类型检查日志](file:///E:/Project/Visual%20Novel%20Studio/editor/artifacts/baseline-cleanup-2026-12-08/validation/attempt-03-typecheck.log) |
| `corepack pnpm test` | 5931 总计；5924 通过、0 失败、7 跳过 | 491.62 秒 | [全量测试日志](file:///E:/Project/Visual%20Novel%20Studio/editor/artifacts/baseline-cleanup-2026-12-08/validation/attempt-03-test.log) |
| `corepack pnpm build` | exit 0，当时生成了桌面和现已退役的浏览器端开发产物 | 125.49 秒 | [构建日志](../artifacts/baseline-cleanup-2026-12-08/validation/attempt-03-build.log) |
| 真实 Ren’Py SDK | 开发游戏编译、lint、35 用例、212 断言全部通过 | 53.43 秒 | [外层结果](file:///E:/Project/Visual%20Novel%20Studio/editor/artifacts/baseline-cleanup-2026-12-08/validation/attempt-03-runtime-result.json)、[实机报告](file:///E:/Project/Visual%20Novel%20Studio/editor/artifacts/ui-page-interface-runtime/2026-12-08T15-39-35.127Z/report.json) |
| 冻结复核 | 3513 个文件，0 新增／删除／内容漂移 | — | [最终冻结复核](file:///E:/Project/Visual%20Novel%20Studio/editor/artifacts/baseline-cleanup-2026-12-08/validation/attempt-03-final-freeze.json) |

最终 [冻结清单](file:///E:/Project/Visual%20Novel%20Studio/editor/artifacts/baseline-cleanup-2026-12-08/validation/attempt-03-source-freeze.json) 范围为源码、测试、脚本以及依赖声明和锁文件；交付文档、验证产物与依赖安装目录不在该输入清单内。

### 5.1 7 项跳过，不计为通过

- 2 项：当前 Windows 不允许创建文件符号链接，对应“链接封面即使哈希正确也不显示”“拒绝链接包文件和链接工程媒体目录”。未为运行测试修改权限或绕过限制。
- 5 项：未指定本机扩展，因此不读取原作素材，涉及本机包内容、首次打开外观、素材分层、显式采用／恢复页面、修改作品设置后扩展保护。未为补齐计数访问用户原作素材。

### 5.2 真实运行时证据与边界

使用现有 [页面接口实机验收脚本](file:///E:/Project/Visual%20Novel%20Studio/editor/scripts/verify-ui-page-interface-runtime.ts)，独立编译测试游戏并隔离存档。运行引擎日志确认版本为 **Ren’Py 8.5.3.26051504**。

最终 [详细运行日志](file:///E:/Project/Visual%20Novel%20Studio/editor/artifacts/ui-page-interface-runtime/2026-12-08T15-39-35.127Z/page-interfaces.log) 记录：1/1 测试套件、35/35 用例、71/71 hooks、212/212 断言通过，0 跳过、0 未运行；引擎内部测试耗时 33.547 秒。覆盖有类型输入输出、覆盖／取消、重复打开、否决／重试、原生确认、父页强制关闭、存档恢复、待关闭回调读档清理、未知版本原件保留、菜单替换与各菜单完成／返回。

本轮运行脚本没有生成截图文件，因此没有新的截图目检结论。修改集中在缓存、原生运行时和测试，没有渲染器界面或 IPC 改动。动画导航由离线 Playwright 组件测试验证。前序浏览器和 Electron 验收仅属于前序交付，本轮未重新执行完整 Electron 编辑器 GUI 验收。

### 5.3 构建警告

- Vite/Rollup 对依赖中的纯函数注释位置产生警告。
- 部分压缩后代码块仍超过 500 kB，保留体积警告，未通过放宽阈值掩盖。
- `git diff --check` 通过；Git 提醒部分文件未来操作时可能从 LF 转为 CRLF，不影响本轮实际冻结哈希。

## 6. 环境隔离、清理与保护范围

### 环境隔离

类型检查、测试、构建与实机验收的 `TEMP`、`TMP`、`TMPDIR`、`VNS_TEST_TEMP_ROOT`、`APPDATA`、`LOCALAPPDATA` 指向本轮独立临时根或其子目录。包管理器从现有只读缓存复制到本轮目录，禁用 Corepack 网络访问；浏览器可执行程序复用既有安装，不修改用户浏览器配置。环境记录见 [isolation.json](file:///E:/Project/Visual%20Novel%20Studio/editor/artifacts/baseline-cleanup-2026-12-08/validation/isolation.json)。

### 清理结果

- 本轮手动精确清理 **9 个目录，9 删除、0 已不存在、0 错误**，完整绝对路径见 [cleanup-final.json](../artifacts/baseline-cleanup-2026-12-08/validation/cleanup-final.json)。范围为本轮隔离临时根，以及两轮全量测试日志明确列出的 6 个浏览器发布夹具和 2 个独立试玩夹具。未枚举整个产物根目录。
- 清理先检查目标范围、目标与祖先是否为重解析点、进程命令行占用，再在单一 shell 内精确删除。首次占用检查误匹配清理命令自身，9 个目标均未删除；排除当前清理 shell 后完成删除，未杀任何进程，也未发生策略拒绝。
- 两次真实 Ren’Py 运行分别由验收脚本清理各自的源工程、游戏、存档和共享存档隔离目录，合计 **8 个目录**；两轮报告的清理错误均为空：[失败轮清理记录](file:///E:/Project/Visual%20Novel%20Studio/editor/artifacts/ui-page-interface-runtime/2026-12-08T15-22-17.444Z/cleanup.json)、[最终轮清理记录](file:///E:/Project/Visual%20Novel%20Studio/editor/artifacts/ui-page-interface-runtime/2026-12-08T15-39-35.127Z/cleanup.json)。
- 日志、三轮冻结记录、测试夹具描述、生成的验收用例与报告保留；开发构建产物保留。
- 本轮没有新增清理例外。前序浏览器本地存储残留例外仍按前序记录处理，本轮未访问、重试清理或绕过其沙箱限制。

### 未动范围

未提交／推送，未生成编辑器安装包，未更新安装版；未修改用户工程、模板、用户扩展库或用户存档。未调用外部付费 AI，未访问退役受限扩展目录，未触碰工程规则列出的历史禁碰清理目标。

