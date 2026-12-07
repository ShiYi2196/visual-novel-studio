# 扩展目录整理与检定示例撤下（2026-12-07）

撤下随附「属性检定」和「松风手札 · 日程与检定」，并将内置基础资源与可选扩展分开显示。普通数值门槛使用剧本 if；按值分流使用 switch；随机检定先保存随机结果，再比较或分支，界面只读取结果。

## 实现

- 产品资源不再包含 `studio.attribute-check`、`studio.martial-growth`、`studio.martial-growth-1.1.2`。九个原文件逐字节移入 `tests/fixtures/retired-extensions`，用于当前格式的引用映射、安装、更新、移除、预演及存读档测试；不参与发行。
- 随附目录扫描按文件夹名提前跳过两个包及其版本目录，并按清单身份过滤改名目录。显式导入的普通包仍走现有包库管理；不编辑真实用户工程或扩展库。
- 删除属性检定产品生成器；通用样例生成器沿用退役清单，不再生成松风包。删除松风封面补丁入口，共用渲染器转入 `scripts/lib/extension-cover-renderer.py`，潮痕封面生成器继续复用。
- 发行过滤排除两个包及版本目录；发行准备不再要求检定包或已退役松风模板存在。
- 内置包保留统一的清单、来源与读取协议，用于依赖解析和只读预览。扩展窗口「本机可用」不再显示其安装卡片或计入数量；已有显式安装记录仍可管理。
- 资源管理器将「内置资源」和「扩展包」分组。扩展包卡片、左侧数量、右侧摘要和空态均只统计扩展。内置路径显示「内置 → 组件／预制体」，原件可预览和复制到项目。

## 验证记录

相关测试使用独立临时目录，共137项：135项通过，0失败；2项因本机Windows缺少创建文件符号链接权限跳过。覆盖扩展目录、退役过滤、生成器、发行清单、扩展生命周期、组件样本矩阵、内置复制和资源浏览。见[测试日志](../artifacts/extension-catalog-cleanup-2026-12-07/validation/tests.log)。

共用Python封面渲染器通过语法解析和内存PNG生成检查（1280×720），未改写产品资源，见[渲染记录](../artifacts/extension-catalog-cleanup-2026-12-07/validation/cover-renderer.json)。

第一次桌面验收在保存期间提前读盘；截图确认主窗口仍在保存。验收改为等待真实「已保存」状态，失败记录保留：[run-m9bqk3](../artifacts/extension-catalog-cleanup-2026-12-07/editor/run-m9bqk3/catalog/report.json)。第二次自动断言通过，但截图目检发现右侧摘要仍将内置计作已安装包；已修正并补充零个／一个包的摘要断言。第二次[目检记录](../artifacts/extension-catalog-cleanup-2026-12-07/editor/run-AZczM5/visual-review.json)明确标记待修复，不作为最终通过证据。

本轮改变目录、分发及编辑器呈现，不改变游戏运行语义，未重跑Ren’Py实机。未打包、更新安装版、提交或推送。

最终 `corepack pnpm build`（含完整类型检查、Vite及桌面构建）通过，见[最终构建日志](../artifacts/extension-catalog-cleanup-2026-12-07/validation/build-final.log)。Vite保留第三方注释及较大bundle提示，无构建错误。最终[桌面报告](../artifacts/extension-catalog-cleanup-2026-12-07/editor/run-zzuCR5/report.json)四项通过，五张截图逐张目检通过，覆盖双主题目录与搜索、零个／一个包的计数、内置源码和复制、撤销重做、场景交互实际添加及保存重开；无渲染错误。见[目检记录](../artifacts/extension-catalog-cleanup-2026-12-07/editor/run-zzuCR5/visual-review.json)及[汇总](../artifacts/extension-catalog-cleanup-2026-12-07/validation/summary.json)。

## 清理

三轮Electron进程均正常退出，对应隔离工程、profile、存档和临时目录由验收程序删除。报告、截图和失败记录保留。

本轮 `artifacts/extension-catalog-cleanup-2026-12-07/check-temp` 的精确递归删除被自动审批以 `blocked by policy` 拒绝，整条命令未执行，未提供更具体原因。该目录保留，禁止访问、探测、枚举、复用、重试或经其他工具／父目录绕过。详见[清理记录](../artifacts/extension-catalog-cleanup-2026-12-07/validation/cleanup-final.json)。
