# 事件图成员目录对齐

已完成事件图左侧目录整理。[最终审计](../artifacts/event-directory-alignment-2026-12-07/final-audit.json)记录本轮实际验证、构建来源和清理例外。

## 调整结果

- 删除事件图最外层“数据”折叠组，输入、页面变量、输出直接与对象、事件、动画、蓝图变量平级排列，各组仍可独立折叠。
- 删除事件图中“引用其他数据→数据来源：蓝图变量”的重复选择器。蓝图变量组只显示本次蓝图变量；共享参数独立显示为“引用参数”，同时包含随存档与保存在本机的参数。
- 各组标题、折叠箭头、类型图标、计数和操作使用统一栏位；动画新增操作也改为加号。空组只显示零计数和操作，不再反复提示“暂无变量，点击＋添加”。搜索无匹配仍有短提示。
- 参数读取、设置、拖入和定位原定义保留；保存方式仍在右侧详情中显示。参数定义由参数集管理，不在引用目录重复编辑。
- 页面设置中的“数据”入口保留。独立通用蓝图继续使用原来的数据来源选择方式；本轮仅为界面事件图固定各组职责。

同名输入、页面变量、输出、蓝图变量和共享参数仍按原稳定ID及作用域区分。搜索、折叠不丢失编辑草稿，未改变页面实例或蓝图调用的生命周期；模型、运行时与工程格式没有改动。

## 本轮验证

| 项目 | 结果 | 证据 |
| --- | --- | --- |
| 相关单测 | 77项通过，0失败、0跳过 | [focused-01](../artifacts/event-directory-alignment-2026-12-07/validation/focused-01.log) |
| 文档边界 | 3项通过 | [docs-01](../artifacts/event-directory-alignment-2026-12-07/validation/docs-01.log) |
| 开发构建 | build-01通过，包含tsc | [构建日志](../artifacts/event-directory-alignment-2026-12-07/validation/build-01.log) |
| 最终类型检查 | 通过，覆盖验收夹具修正 | [typecheck-01](../artifacts/event-directory-alignment-2026-12-07/validation/typecheck-01.log) |
| 目录专项实机 | 6项操作、5张截图 | [目录报告](../artifacts/event-directory-alignment-2026-12-07/editor/run-whS5Uj/directory/report.json) |
| 页面数据回归实机 | 8项操作、8张截图 | [数据面板报告](../artifacts/event-directory-alignment-2026-12-07/editor/run-T71mWo/data/report.json) |
| 逐图目检 | 13张全部通过 | [目检记录](../artifacts/event-directory-alignment-2026-12-07/validation/visual-review.json) |

实机覆盖空组／有数据、五类同名成员、搜索展开和恢复折叠、创建草稿、撤销重做、共享及本机参数的读取和真实拖入、定位原定义、深浅主题窄目录、199px页面设置、宽栏并排、保存重开。目录各组的左右边界、行高、名称、计数与操作位置均以实际几何核对，误差不超过1px；没有渲染器或控制台错误。

首次目录实机在夹具合法性检查失败：新增页面接口后漏同步关闭页面节点的连接点。只在验收夹具补上既有的`synchronizeBlueprintSignatures`，没有放宽校验或修改产品逻辑；[失败记录](../artifacts/event-directory-alignment-2026-12-07/editor/run-N8veVg/directory/report.json)保留。页面数据回归专门含未知接口版本反例，其截图底部三条诊断是预期夹具结果；正常目录专项的工程诊断为空。

最终3439项输入、180件构建产物已核对。产品源码及全部产物与build-01一致，构建后仅新专项验收脚本有上述夹具修正，最终类型检查和实机已覆盖。101个运行时文件、6份真实作品与模板主文件相对本轮基线未变。本轮不涉及游戏执行语义，未重跑全仓单测或Ren’Py。开发版已构建，安装版未更新。

## 清理

三个已知实机隔离目录已清理并验证不存在，五条Electron进程记录均正常退出，无强制终止，自有验证进程为零。保留报告、截图、失败日志和指纹。

`artifacts/event-directory-alignment-2026-12-07/check-temp`的精确删除被自动审批以`blocked by policy`拒绝，命令未执行。该目录不得再访问、探测、枚举、复用、重试或经其他工具／父目录绕过，不得再运行本轮`validation/check.mjs`。详见[清理记录](../artifacts/event-directory-alignment-2026-12-07/validation/cleanup-final.json)和[隔离目录核对](../artifacts/event-directory-alignment-2026-12-07/validation/cleanup-census.json)。
