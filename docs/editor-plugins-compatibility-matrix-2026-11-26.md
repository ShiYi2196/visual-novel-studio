# Windows 本机编辑器兼容性验收矩阵

本轮扩大旧发行工程、原生存档及不同界面之间的兼容验证。产品统一检查后，串行运行桌面与真实 Ren’Py 游戏验收。在线功能、通用数据表、其他操作系统、发布和 Git 提交不在本轮范围。下文区分计划、实际通过、未验证及失败证据。

## 已确认的输入来源

准备阶段只读检查了下列精确路径。两份发行 ZIP 的 SHA256 与本机发行校验记录相符，运行时再校验并只解包到本轮隔离目录。

| 输入 | 本机来源与校验 | 能证明什么 |
| --- | --- | --- |
| 0.8.0 便携发行 | `release/Visual-Novel-Studio-0.8.0-portable-win-x64.zip`，505196457 字节，SHA256 `b610fce7e8aca83bb4444919460eecdd9bb8c70e27d72ff50f8b840c07e657f9`；固定清单 `tests/fixtures/releases/v0.8.0/manifest.json` | 校验原 EXE／ASAR，并让真实旧编辑器和随附引擎制作原生存档。 |
| 0.8.1 便携发行 | `release/Visual-Novel-Studio-0.8.1-portable-win-x64.zip`，504673480 字节，SHA256 `a69b7fdb9eee9816a18d63cc95b4d8e1e753b3526acb9e6a5802741df740635c`；`release/SHA256SUMS-0.8.1.txt` | 使用 ZIP 的原 EXE／ASAR／示例和哀鸿工程，不把当前程序版本号 0.8.1 当作该发行二进制。 |
| 0.8.1 原 EXE／ASAR | ZIP 内 EXE SHA256 `99ca749c2ccd00517c147b3f66c0b5cc2403b7697715e1fedfb15fc4a78c43ab`；ASAR SHA256 `93dfc645ca5665060421a55ff0c719d63e885a6cfcb1726563155a88bca110b5` | 运行前再校验，可区分旧发行生产者与本轮源码消费者。 |
| 原发行示例／哀鸿 | 两版 ZIP 各自包含 `resources/resources/example/project.vns.json` 和 `resources/resources/templates/aihong/project.vns.json` | 原文档迁移、保存、重开及 ID 保留单独记录；新编写的界面方案用例另标「旧发行实际编译的验收输入」。 |
| 中性／行旅 | `resources/extensions/studio.neutral` 1.0.1、`studio.wayfarer` 2.0.0、`studio.wayfarer-kit` 1.0.0 | 当前版本内的页面采用、换皮及同一故事存读档，不能冒称旧发行存档。 |
| 松风手札 | `resources/templates/studio-martial-growth/project.vns.json`，对应当前 `studio.martial-growth` 1.1.0 | 是带日程、属性、检定及直接显示绑定的玩法样品；与行旅完整 UI 共用基础布局，不将其冒称另一套独立美术皮肤。 |
| 本机哀鸿适配 | `resources/templates/aihong/project.vns.json`，300 项素材／302 个文件，精确路径检查无缺失 | 当前本机模板副本，不能代替 0.8.0／0.8.1 ZIP 内的历史模板。 |
| 本机饿殍适配 | `E:/Project/Visual Novel Studio/示例作品/饿殍·城外歇脚（原版界面对照）/project.vns.json`，59281 字节，56 项素材／56 个文件，精确路径检查无缺失 | 已存在的本机适配工程，仅只读复制到本轮 scratch；不是行旅示例，也不重新生成或分发原作素材。 |

`我的视觉小说1` 保持只读，本脚本不以它制作验收副本。历史证据、历史临时目录与旧清理禁令不属于本轮清理范围。

## 验收范围

| 类别 | 生产者 → 消费者 | 预期检查 |
| --- | --- | --- |
| 真实旧工程 | 0.8.0／0.8.1 原 ZIP 的示例、哀鸿 → 本轮源码 | 原文档哈希；迁移前原字节备份；故事、素材、变量、蓝图、方案和控件 ID 保留；保存重开幂等；原基线未改。 |
| 真实旧发行程序制作的存档 | 0.8.0／0.8.1 固定 EXE／ASAR 的窗口预览编译及随附引擎 → 当前源码发行模式编译及 Ren’Py 8.5.3 | 未改原示例／哀鸿各一份剧情档，核对旧版保存前、旧版读回、新版跨版本读回及再存再读的实际节点、台词和返回栈；另用实际旧编译器制作派生方案、等待页、叠加页、存读档菜单及回退用例。原旧存档哈希不变；不声称覆盖旧编辑器打包导出模式。 |
| 当前版跨 UI | 默认 → 中性／行旅局部／行旅完整／空对象＋组件 | 共用稳定故事／行／变量／调用 ID 和真实当前生产者档；各消费者读取同一生产者档，读入改写锚点与新增后续句；保留变量及返回栈；回退后能选择另一条路线；存读档页面可打开；音乐 37%／音效 63% 的真实玩家设置跨游戏退出与换皮保留；明确记为当前版本换皮。 |
| 当前松风玩法 | 当前松风基础方案 → 夜行墨蓝／对象组件方案 | 保存随机骰点、检定总值与结算次数；换皮后读档不重算；回退后另一分支可结算；按控件 ID 核对检定总值的直接显示读数与状态一致。 |
| 本机适配副本 | 当前哀鸿／饿殍源工程 → 隔离副本 | 原故事、素材、控件／方案 ID 与文件哈希保留；桌面打开、保存、退出重开；真实游戏在固定对白锚点保存，明确推进到下一句再读回原锚点与返回栈。哀鸿分开采集存档变量与玩家持久变量；饿殍无作品变量，不计为变量恢复用例。回退由跨 UI 和松风组覆盖。 |

标题页不能保存；原生菜单与确认对话框的存档恢复基础剧情上下文，不恢复一次性菜单回调。旧 0.8.0 缺少的键盘控件和结束页能力按历史边界记录，不补成假的旧版覆盖。

## 已验收的历史工程

0.8.0／0.8.1 两份固定 ZIP 各自的**原发行示例和哀鸿**共四份文档，通过迁移、保存、重开与标识保留检查。四条原样工程存档链共 **8 个原生用例／12 个引擎断言**通过：旧引擎真实制作并读回存档，当前引擎读取后另存并重新读取；原存档哈希不变。示例固定在 `opening/line_opening`，哀鸿固定在 `opening/opening_line_1`；四条链的节点、台词和返回栈在保存前和各次读回一致。

使用旧编辑器的窗口预览入口编译，但这四条链的桌面首帧握手都超时；报告标记 `compiled-first-frame-unconfirmed`。只有当首帧超时是唯一错误、隔离目录里 `story/screens/options.rpyc` 确实生成，才用该发行随附引擎启动原生验收。不计为旧编辑器窗口预览或旧版发行模式导出通过，也不等同于任意历史作品的存档兼容。

- [0.8.0 原发行两条存档链](../artifacts/editor-plugins-scale-2026-11-26/compatibility/run-GW3mIk/report.json)；报告的总体失败另来自同次运行未通过的历史场景。
- [0.8.1 原发行两条存档链](../artifacts/editor-plugins-scale-2026-11-26/compatibility/run-KRXEIy/report.json)；总体失败另来自派生夹具，不能计入上述通过数。两个报告的隔离 scratch 均已由脚本清理。

## 派生旧档

- **0.8.1 派生工程：跨版本通过。** 按该版页面接口生成夹具引脚，旧发行实际编译，旧引擎制作及读回、新引擎读回及再存再读共 **12 用例／25 个引擎断言**。覆盖对白、存读档菜单、等待页、叠加页、回退；原槽哈希未改变。旧桌面首帧仍未确认。
- **0.8.0 派生工程：build-05 跨版本通过。** 旧引擎 **8／8 用例、15／15 断言**，当前引擎 **6／6 用例、13／13 断言**，六个真实旧槽哈希不变。跨档快照比对通过：对白及回退两种场景都在首次读档与再存再读后保留 `release_say_value.text`（`touched:say`）；等待和叠加页保留各自控件修改，存读档菜单临时属性按预期释放。旧桌面首帧仍未确认。见[报告](../artifacts/editor-plugins-scale-2026-11-26/compatibility/run-CKTIig/report.json)／[日志](../artifacts/editor-plugins-scale-2026-11-26/validation/compat-historical-09.log)。
- 历史失败保留：[0.8.1 通过及 0.8.0 原编译阻断](../artifacts/editor-plugins-scale-2026-11-26/compatibility/run-2u4HQx/report.json)；[0.8.0 build-04 复验](../artifacts/editor-plugins-scale-2026-11-26/compatibility/run-RS8ZiH/report.json)／[日志](../artifacts/editor-plugins-scale-2026-11-26/validation/compat-historical-08.log)。build-04 修复了四个旧节点缺连接点导致的编译失败，但对白及回退快照缺少原有文字属性，引擎用例全通过也不能算跨档状态通过。各轮隔离 scratch 已清；不累计重复场景。四份原样文档的结论不变。

## 当前版换皮与适配

build-05 默认矩阵 **11／11 组桌面、16／16 个原生用例、131／131 个引擎断言**通过；不复用上述历史原生计数。见[报告](../artifacts/editor-plugins-scale-2026-11-26/compatibility/run-dPWsV5/report.json)／[日志](../artifacts/editor-plugins-scale-2026-11-26/validation/compat-current-02.log)。

- **当前版换皮：通过。** 默认生产者与默认、中性、行旅局部、行旅完整、对象组件消费者共 6 组桌面；11 个原生用例／103 个断言通过。五个消费者都能从相同生产者档恢复改字后的原台词锚点、活动调用栈和作品变量，再存再读仍保留状态，正常推进才到新增后句；待决选择恢复后可换分支。设置页面可用，音乐 37%／音效 63% 在退出与换皮后保留；原槽与 `.rpyc` 基线哈希不变。
- **松风手札：通过。** 基础生产者、夜行墨蓝及对象组件共 3 组桌面；3 个原生用例／22 个断言通过。旧槽哈希不变；两种界面的再存再读保留同一结算数值，直接显示对上实际总分，回退及换分支后按新状态恰好结算一次。
- **本机哀鸿／饿殍适配：通过。** 两组桌面保存退出重开、2 个原生用例／6 个断言通过。各自在真实对白存档，推进下一句后读回同一行和返回栈；哀鸿另核对作品变量和玩家持久值。两份工程源文件及引用素材的 SHA256 保持不变。
- **保留 build-04 证据，不重复计数。** [早期换皮报告](../artifacts/editor-plugins-scale-2026-11-26/compatibility/run-7ceg6c/report.json)／[日志](../artifacts/editor-plugins-scale-2026-11-26/validation/compat-current-01.log)中，改字且插入前句时读档落在新插入的前句，默认组未完整通过，其他四种界面未运行；待决选择恢复和两组桌面通过。早期[松风](../artifacts/editor-plugins-scale-2026-11-26/compatibility/run-uYydXc/report.json)与[适配](../artifacts/editor-plugins-scale-2026-11-26/compatibility/run-aHeLEN/report.json)各自通过。上述 build-04 四次复验的独立 scratch 已清。

build-05 两个验收脚本均退出码 0，分别清理 `.vns-compat-nTVofX`（历史）和 `.vns-compat-JaB9Eq`（默认）；复核两目录均不存在、验收进程为 0，无新增清理例外。历史生产者的旧编辑器进程记录退出码 `3221225477`，其窗口首帧未确认，不能将脚本通过表述为旧桌面正常运行通过；独立原生生产者与消费者用例正常完成。当前矩阵的 22 次编辑器进程均正常退出、退出码 0。[924 项最终指纹](../artifacts/editor-plugins-scale-2026-11-26/validation/build-05-final-check.json)由主会话统一核对；本次验收未改产品、重建或打包。

## 命令与依赖

统一检查完成且构建／GUI 锁释放后，在 `editor` 目录执行：

```powershell
corepack pnpm exec tsx scripts/verify-editor-compatibility.ts
```

默认运行当前换皮、松风玩法和本机适配三组，完整计划 16 条原生用例、11 组桌面保存／退出／重开；前一组失败时后续组要用 `--suite` 单独运行。原生期望值、实际执行与通过数分别记录。任何本机适配源缺失都标记 `unavailable`，不生成替代工程。

主会话优先复用已有完整 0.8.0 迁移验收，不重复开发旧版生产者：

```powershell
corepack pnpm exec tsx scripts/verify-released-project-migration.ts
corepack pnpm exec tsx scripts/verify-released-runtime-migration.ts
```

这两份现有脚本会在各自证据根创建新的时间戳运行，不读取或清理旧运行。新脚本的 `--suite historical` 使用上述两个真实 ZIP 的原二进制，也可用 `--historical-scenario 0.8.1/authored-derived` 精确复跑；不同运行的同一场景不累加。`--suite current`、`--suite martial`、`--suite adaptations` 可独立运行，`--suite all` 将新旧场景合在同一次运行中。

依赖现有 Node／tsx／Playwright／Electron、`resources/runtime` 的 Ren’Py 8.5.3；默认新增三组不需要解包旧发行。历史补充组另需两份 SHA 固定 ZIP。可用 `VNS_RENPY_SDK` 指定已存在的 SDK；不安装依赖或联网下载。`VNS_INSTALLED_EXE` 应保持未设置，防止误验日常安装版。

所有新证据写入 `artifacts/editor-plugins-scale-2026-11-26/compatibility/run-*`。生产者项目、原生旧档、固定二进制信息、编译源码摘要、游戏日志、实际引擎计数、截图和清理结果单独保留。为避免旧 Windows 发行遇到长路径，临时编译在仓库根下本次独有的 `.vns-compat-*` 短目录内执行；脚本核对该目录的名称、真实绝对路径和非链接属性后只删除该目录。ZIP 与原工程不复制回源、不删除，失败时先保存可用诊断。

本轮验收入口为 `scripts/verify-editor-compatibility.ts`、`scripts/lib/editor-compatibility-fixture.ts`。夹具及旧节点迁移专项 `tests/editor-compatibility.test.ts`、`tests/ui-page-pin-migration.test.ts` 共 17 项通过；静态的节点／台词 ID 保留检查不等同于原生跨版本读档语句定位通过。
