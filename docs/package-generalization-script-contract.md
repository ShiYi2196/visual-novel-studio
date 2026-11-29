# 脚本实现：第一版函数与旧版挂载

**组件**是挂到对象上的实例，可以选**蓝图实现**或**脚本实现**。只需要给蓝图调用的计算，可以写成独立的**脚本函数**，不必声明为组件。旧工程也可能把第一版脚本函数直接挂在控件上；这类记录称为**旧版脚本挂载**，与新组件定义不同。

本文记录第一版脚本的用法和兼容边界。第二版的多事件、私有状态与声明式能力见[组件第二版契约](component-v2-contract-2026-11-29.md)，脚本语法和事务规则见[第二版脚本集成说明](component-script-v2-integration-2026-11-29.md)。

## 使用入口

1. **在对象上使用组件**：打开对象设置的「添加组件」。从「我的组件」或「扩展里的组件」选择已有定义，或在「我的组件」选「新建并挂载组件（脚本实现）」。先填实例字段；要查看定义、触发事件或事件来源，再展开「定义与触发设置」。
2. **只供蓝图调用**：在蓝图工作区的「新建组件或脚本」选「新建普通脚本函数」，通过函数调用节点传入数据。有返回值的函数提供「结果」输出。普通脚本函数不会列在对象的「添加组件」中，除非作者把它声明为组件。
3. **修改源码**：在脚本编辑区填写代码，点「检查并应用接口」。有语法或类型错误时可定位行列；影响已有调用的变更需要「确认更新接口」。可用「导入源码」「导出源码」交换 `.ts` 或 `.txt` 文件，导入和安装本身不运行源码。

## 音量示例

用下列函数实现组件，在滑条上挂载实例并响应「数值变化」。`value` 取「本次值」，`target` 选择同页音量文字。`0` 显示「静音」，`0.42` 显示「42%」。

```ts
function show_volume(value: number, target: component): void {
  const text = value === 0 ? "静音" : String(round(clamp(value, 0, 1) * 100)) + "%";
  setText(target, text);
}
```

旧工程中的等效脚本挂载记录（`graphId` 和 `componentId` 是工程内实际标识）：

```json
{"id":"music_text_behavior","graphId":"volume_script","event":"valueChanged","inputs":{"value":{"source":"value"},"target":{"source":"component","componentId":"music_value_text"}}}
```

## 数据与接口

- `BlueprintGraph.script?: { language: 'vns-ts'; version: 1; source: string }` 保存在 `kind: 'function'` 的普通蓝图中。脚本实现不与节点、连线、图局部变量或时间轴混存。参数名是公开输入 ID；非 `void` 函数有一个 `result` 输出，`void` 无数据输出。工程保存源码和公开接口，不保存编译产物。
- 第一版沿用 `UiComponent.scriptBehaviors?: UiScriptBehavior[]`，每个控件最多 16 条。旧版挂载记录由 `id`、`graphId`、`event`、按输入 ID 索引的 `inputs` 组成。事件值为 `click`、`valueChanged`、`textCommitted`、`show`；输入来源为 `value`、`previous`、`self`、`constant`（带 `value`）、`component`（带 `componentId`）或 `parameter`（带 `parameterId`）。
- [脚本函数接口](../src/core/behavior-script.ts)：`compileBehaviorScript(source)` 解析并检查第一版源码，`behaviorScriptPins(program)` 生成公开输入输出，`behaviorScriptProblem(graph)` 检查一致性，`evaluateBehaviorScript(program, inputs, host)` 解释已检查的程序。
- [事件实参](../src/core/ui-script-behaviors.ts)由 `uiScriptArguments(graph, behavior, componentId, payload, parameterGetter)` 解析。调用节点仍用 `callFunction`、`properties.graphId`、`arg_<输入ID>` 和 `out_result`。Ren’Py 侧用 `vn_script_execute`、`vn_script_emit` 执行相同语义。
- 第一版脚本函数随蓝图分享；页面和预制体通过引用收集依赖。复制或安装时重新映射挂载记录、函数、输入关联、同页控件及作品变量引用。第一版独立脚本函数与旧版挂载至少需要工程格式 11；使用可挂载的第一版组件定义至少需要格式 18。

## 第一版执行边界

- 受限 TypeScript 语法只允许一个函数及有限的 `const`、`if`／`else`、`return` 和表达式。数值与文字辅助仅支持 `round`、`clamp`、`abs`、`floor`、`ceil`、`min`、`max`、`String`；没有任意 JavaScript、Python、宿主、文件或网络访问。
- `getText`、`getNumber`、`setText`、`setNumber` 只访问经具名 `component` 参数传入的同页实例控件，不接受硬编码的组件编号或固定字符串。可读多个控件；单次调用只允许写入一个目标，校验通过后原子提交该目标的修改，多目标或过期调用不写入。
- 每个函数最多 1024 个语法操作、4096 个执行步骤；同一事件的蓝图与脚本累计最多 100000 步。按数据重复的记录行不能挂载自定义组件或旧版脚本，也不能作为脚本的读写目标；仍使用原有的属性数据来源。
- 武侠小样的读数由可编辑的 `events.onShow` 初始化，同页定时蓝图每 0.05 秒检查，文字不变则不写。回退后由下一次检查恢复读数，不重放页面显示事件，也不重复执行修习或随机检定。

第一版在编辑预演和真实游戏中的历史验证见[2026-11-25 验证与清理记录](package-generalization-2026-11-25.md#验证与清理)。
