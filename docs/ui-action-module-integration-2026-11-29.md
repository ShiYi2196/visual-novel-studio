# 按钮动作模块接入

动作模块使用既有第二版组件契约；`graph.actionModule` 只选择动作入口与作为放行条件的布尔输出。选定的布尔输出必须由本次执行明确返回，未返回或类型错误为失败，不能取默认值误放行；`false` 是正常中止后续步骤，不是执行错误。没有指定放行输出时，成功完成即继续。

## 接入接口

- `src/core/ui-action-module.ts`：`createUiActionModule(draft, 'blueprint' | 'script')` 返回新图 ID；`uiActionModuleOptions(project)` 返回含 `id/name/description/group/detail/keywords/problem` 的选项，`group` 为 `local` 或 `extension`。新增行使用 `{ kind: 'module', graphId }`；不把它投影成普通蓝图函数调用。`problem` 非空时保留可见诊断但不允许新增该资源步骤。
- `uiActionModuleInputPorts(graph)` 由 `componentFieldForPin` 推导 `{ id, name, type, itemType?, required, defaultValue?, field }`，默认值使用 `componentInputDefault`，空字符串占位不算必填引用的默认值。`uiActionModuleOutputPorts(graph)` 由公开结果引脚推导同类接口，选作放行条件的结果视为必填；结果类型选择范围为 `uiActionModuleOutputTypes`。步骤表单按端口 ID 绑定来源栈，列出 `type/itemType`、默认、字段说明等；运行先求值，再用 `resolveUiActionModuleInputs(project, graph, values, peers, host)` 核对有效值、默认、能力引用和同页目标。修改契约时应保留失效的已有步骤实参供显式修复，不静默改接。
- `uiActionModuleEntry(graph)` 返回配置的事件；未指定时选择点击事件或第一个事件。`uiActionModuleResult(graph, rawOutputs)` 严格验证公开输出并返回 `{ allow, outputs }`；应在提交脚本事务、发布后序步骤结果之前调用。脚本沿用受限语言的单一公开返回，公开 `result` 可以作放行或传值；蓝图可声明多个输出，因而可同时返回放行条件及其他值。
- 步骤选单的“新建动作模块”在同一提交中调用 `createUiActionModule` 并添加步骤行。`src/renderer/UiActionModuleFields.tsx` 的 `UiActionModuleFields({ project, graph, commit })` 复用现成组件 v2 字段与能力编辑器；脚本编辑器与蓝图 `UiBehaviorDefinitionFields` 均使用该面板，蓝图继续从输出结果列表编辑端口及加入写入节点。
- 为使同步预演与原生都能可靠区分“明确返回”和“没写入输出”，选作放行条件的布尔输出会移除默认值；其余类型化输出沿用既有默认值约定。删除、改型或设置默认值前须先解除放行绑定。普通组件添加清单不列出按钮专用动作模块；扩展制作仍可按组件导出。

## 执行身份与事务

- 仅保留单次调用的临时组件身份与初始状态，不增加可持久化模块挂载。模块步骤绑定 `host/pageToken/callId`，切换页面与失效调用必须中止；脚本收集同一份变更日志，输出、租约与授权范围全部校验后再同步原子提交。可发具名消息；一次正常返回 `false` 仅阻断后续按钮步骤，不回撤本次通过校验的事务。
- 双端不要以普通脚本函数调用绕过组件授权。预演调用 `prepareUiActionModuleScript(project, graph, args, peers, button, currentSnapshot, { identity, isAlive, get, getVariable, callBlueprint, step? })`（`src/core/ui-action-module-execution.ts`）；它复用现有解释器并返回 `{ allow, outputs, snapshot, groups, variables, writableVariables }`，不改作品、变量或当前快照。预演先再查一次租约，再把 `snapshot` 放进现有 `setPropertyGroups` 提交回调。原生接入须复用 `vn_script_v2_evaluate` 与 `vn_component_apply_journal`，输出验证置于应用前。模块里的状态初始化不会开始定时器，动作入口只由该显式步骤触发。既有挂载、脚本与普通调用的兼容路径不变。
- 蓝图模块仍由既有组件蓝图入口执行、按组件 v2 能力检查；返回时确认根页面租约仍有效。模块的普通蓝图调用仍不合法。

## 源码分工

本分工只修改 `src/core/ui-action-module*.ts`、`src/renderer/UiActionModuleFields.tsx`、`src/renderer/ui-action-module.css`、`src/renderer/BehaviorScriptEditor.tsx`、`tests/ui-action-module.test.ts`，以及 `src/core/component-v2-authoring.ts` 的 `renameComponentEventId`、`removeComponentEvent` 两处入口保护。不改公共 schema、蓝图工作区、运行时分派器、步骤编辑器、扩展或引用表。

## 验证入口

`tests/ui-action-module.test.ts` 覆盖蓝图／脚本创建、扩展重装后的来源分组、端口默认值、同页引用、选定入口、失败无写入、重复执行不残留挂载和前后步骤传值。桌面 `interaction-composition` 演练挂载两个调用按钮、编辑脚本、转换和重开；Ren’Py `interactions` 核对脚本模块按真实入口执行、无效输出不写入，以及准备写入后原页面先关闭时不结算。见[整合验收记录](page-settings-and-ui-presets-2026-11-29.md#阶段二追加后整合)，不要用单测代替实机证据。
