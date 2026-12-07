# 页面设置直接查看输入与输出

已完成开发版实现与验收。设计模式的「页面设置 → 输入与输出」直接列出参数和默认值，点击后原地编辑，不再要求先跳到事件图。两处共用同一份定义、引用保护、撤销与保存。[最终审计](../artifacts/page-interface-settings-2026-12-05/final-audit.json)状态为`passed-with-cleanup-exception`，清理例外见文末。

## 设计

- 默认展开「输入与输出」，参数行显示名称、类型及默认值，零、否、空文字与未指定默认值分别展示。
- 点击参数行展开名称、类型、默认值、必填和说明；再次点击收起。增加输入或输出先填写草稿，确认后提交。
- 删除和类型变更继续使用既有引用影响提示；系统固定接口、扩展权限、未知接口恢复和方案共用语义保留。
- 事件图仍负责读取输入、写入输出和关闭逻辑。页面设置里的「在事件图中使用」保留导航，未创建事件图也可编辑接口。
- 页面状态入口保持现状。本轮不修改运行时或存储格式，不写真实作品及模板。

## 使用方式

1. 打开界面设计，右侧选择「页面设置」，直接查看「输入与输出」。参数行显示名称、类型和默认值。
2. 点击一行，在该行下方修改名称、类型、默认值、说明；输入还可设置是否必填。再次点击收起。
3. 分组右上角「＋ 新增」先创建草稿，确认后才进入工程历史。取消或切换页面不会把草稿带到另一页。
4. 删除或改变被使用参数的类型时，先查看引用影响并确认；可撤销。事件图里的对应参数及引脚同步更新。
5. 需要读取输入、设置输出及连接执行流程时，点击「在事件图中使用」。这里只导航，不另建一套参数。

系统确认页的固定提示文字与确认结果显示「系统固定」说明，不开放破坏系统契约的编辑。旧工程未知接口版本仍需明确恢复；仅查看或取消恢复不会修改旧定义。

## 实现边界

复用`UiPageInterfaceEditor`的增删改、接口引用查询及签名同步，只增加设置面板的行内展示方式；默认值摘要单独使用纯函数。设计模式不展示不能使用的读取／设置节点按钮，少量参数不常驻搜索框。页面状态入口保持现状。

本轮没有存储格式或运行时修改。基线指纹在实现后、统一检查前记录，不作为改码前的性能或代码差异基准。真实作品和原／当前哀鸿、饿殍共六份受保护主文件指纹未变。

## 验证

| 项目 | 结果与证据 |
| --- | --- |
| 类型检查 | [`typecheck-01`](../artifacts/page-interface-settings-2026-12-05/validation/typecheck-01.log)通过 |
| 相关回归 | [`focused-01`](../artifacts/page-interface-settings-2026-12-05/validation/focused-01.log)：54通过、0失败、0跳过，覆盖摘要、接口、控制器引用、扩展导出和弹窗结果 |
| 开发构建 | [`build-01`](../artifacts/page-interface-settings-2026-12-05/validation/build-01.log)通过，含最终类型检查；保留既有Zod注解和大分块提示 |
| 实际Electron | [八项操作](../artifacts/page-interface-settings-2026-12-05/editor/run-dLxdgq/interface/report.json)全部通过，渲染器错误为空，保存重开后接口与事件图逐项相同 |
| 截图目检 | [七图记录](../artifacts/page-interface-settings-2026-12-05/validation/visual-review.json)全部通过，覆盖列表、引用影响、输出编辑、系统固定接口、深浅199px和重开 |
| 版本一致性 | [构建](../artifacts/page-interface-settings-2026-12-05/validation/build-01.json)与[最终指纹](../artifacts/page-interface-settings-2026-12-05/validation/final-01.json)的3378份输入、174份产物完全一致；95份runtime和六份保护主文件未变 |

199px窄栏两主题均为`width=scrollWidth=199`，页面横向溢出为零；展开字段的名称、类型、默认值和说明实际可读。计数摘要允许省略，输入、输出各分组仍显示完整数量。截图底栏的三项错误均来自夹具故意设置的未来接口版本999，初始与保存后完全相同，见[诊断核对](../artifacts/page-interface-settings-2026-12-05/validation/fixture-diagnostics.json)。不能将该夹具描述为无诊断工程。

本轮未重跑全量单测或Ren’Py，作者界面的修改由相关回归和实际桌面操作验证。开发版已构建，安装版未更新，无提交或推送。

## 清理

桌面验收的一个隔离scratch目录已清并复核不存在，两条Electron主进程记录均正常退出0，无强制关闭；[进程核对](../artifacts/page-interface-settings-2026-12-05/validation/process-final.json)确认本轮自有活动验证进程为零。日志、截图、工程快照与审计证据主动保留。

**清理例外：`E:\Project\Visual Novel Studio\editor\artifacts\page-interface-settings-2026-12-05\check-temp`的精确Remove-Item递归删除被自动审批`blocked by policy`拒绝，命令未执行。** 已记录在[清理报告](../artifacts/page-interface-settings-2026-12-05/validation/cleanup-final.json)、AGENTS和交接文档。禁止进入、枚举、存在性探测、复用、重试、换工具或删除父级绕过，不得再运行本轮`validation/check.mjs`。不能称全部临时产物已清。
