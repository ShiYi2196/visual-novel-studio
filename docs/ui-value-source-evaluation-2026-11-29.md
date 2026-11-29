# 格式 25 动态来源：TS 求值接线

工程数据以[公共契约](ui-interaction-stacks-contract-2026-11-29.md)为准；Ren’Py 对应入口见[运行时接线](ui-value-runtime-bridge-2026-11-29.md)。此页说明实施接口，不是验收结论。

- `src/core/ui-value-source.ts` 的 `evaluateUiValueStack(project, stack, context?)` 返回独立纯数据 `ComponentValue`，失败抛出带位置的错误；`evaluateUiStackInputs(project, stacks, context?)` 原子解析整批输入，任何失败都不交回部分结果。表单可以调用 `previewUiValueStack(project, stack, context?)`，取得 `{value}` 或 `{problem}`。
- `UiValueSourceContext` 的 `page?: {id, instance, inputs, variables, confirmation?}` 必须是**指定的同一页实例**；不能按模板 ID 随意寻找栈顶。`variables` 和 `preferences` 是当前值或预提交候选，`characterVolumes` 以角色 ID 为键，`row` 用原生行字段名，`stepOutputs` 以步骤 ID 再按输出 ID 索引，`planInputs` 和 `system` 只来自该次调用。`design` 仅属性可供应。未提供所需页面、行、步骤输出或系统字段一律报错。不会从另一个页面或调用猜测值。
- 编辑器有明确初值时使用 `uiValueSourceDesignContext(project, {pageId?, component?, design?})` 产生只读样例；运行时不要用设计样例替代缺少的真实数据。`uiPropertyControlSnapshot` 的第五参数接受真实上下文，返回值中的 `problems` 记录动态来源失败；其他字段仍可单独显示。
- `uiValueStackProblem(project, stack, scope?)` 用于静态引用/类型/可读作用域检查。运行中选择条件只读取被选中的值，静态诊断仍能提示作者修复未选支上的失效引用。属性的 `setUiPropertyControl` 继续作为事务写入口，`{mode:'follow', stack}` 是唯一栈形态；不可用的修改不写工程或升版。
- `uiRepeatPreviewRows(..., saveMode?, context?)` 与 `uiRepeatRecordCanActivate(..., source?, context?)` 为每条记录独立传入实际 `row`；若行内组合了页面输入、状态或玩家设置，宿主通过最后一参传相同实例的上下文。动画、可写属性、旧游戏数据关联不自动迁移。

## 统一验收接点

- 核心回归由 `tests/ui-value-source.test.ts`（动态来源、类型、失败不写、设计/实例快照、实际行数据）和 `tests/ui-value-source-parity.test.ts`（整份弹窗实参的 TS/Python 原子成功或失败、引用隔离与 UTF-16 文本边界）覆盖。`tests/ui-value-stack-runtime.test.ts` 还覆盖生成运行时的逐项求值和同模板多实例的候选写入。[整合验收记录](page-settings-and-ui-presets-2026-11-29.md#阶段二追加后整合)分别列出单测、桌面与 SDK 的验证范围。
- 预演主循环读单项时使用 `readUiPropertyValueStack`；已通过来源校验的快照可使用 `sampleUiPropertyValueStack`。表单的来源静态检查、实时值预览、实际执行是不同环节；不要用设计样例填补一次真实调用的缺参。
- `UiLogicPreviewFrame → UiRepeatPreview → uiRepeatPreviewRows` 使用绘制层的 `repeatContext`；`ui-logic-preview → uiRepeatRecordCanActivate` 在接受点击时使用当前事件所属页面的 `valueContext(page)`。二者都按真实记录求值，不按模板 ID 另找栈顶。核心与行求值不依赖 React。
