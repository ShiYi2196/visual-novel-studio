# 文本行为使用与集成约定

文本行为用一个具名函数复用计算或同页控件操作。蓝图可以调用文本函数，控件事件也可直接挂载文本函数；文本函数不反向调用蓝图。等待、循环和异步演出仍用蓝图。

## 使用入口

1. 在蓝图库选择「新建文本行为」，填写源码后点「检查并应用接口」。语法或类型错误会定位行列；会影响现有调用的接口改动需要「确认更新接口」。可用「导入源码」「导出源码」交换本地 `.ts` 或 `.txt` 文本，导入和安装本身不运行源码。
2. 在普通蓝图中添加函数调用节点，选择该文本函数并连接输入；有返回值的函数提供「结果」输出。
3. 或在控件属性「文本行为」中选「添加文本行为」或「新建音量文字行为」。选择「点击」「数值变化」「文字提交」或「页面显示」，再配置本次值、上次值、固定值、作品变量、同页组件或自己等输入来源。

## 音量示例

把滑条的「数值变化」挂到下列函数，`value` 取「本次值」，`target` 选择同页音量文字。`0` 显示「静音」，`0.42` 显示「42%」。

```ts
function show_volume(value: number, target: component): void {
  const text = value === 0 ? "静音" : String(round(clamp(value, 0, 1) * 100)) + "%";
  setText(target, text);
}
```

控件挂载记录示例（`graphId` 和 `componentId` 替换为本项目中的实际标识）：

```json
{"id":"music_text_behavior","graphId":"volume_script","event":"valueChanged","inputs":{"value":{"source":"value"},"target":{"source":"component","componentId":"music_value_text"}}}
```

## 数据与接口

- `BlueprintGraph.script?: { language: 'vns-ts'; version: 1; source: string }` 保存在 `kind: 'function'` 的普通蓝图中。文本实现不与节点、连线、图局部变量或时间轴混存。参数名是公开输入 ID；非 `void` 函数有一个 `result` 输出，`void` 无数据输出。工程保存源码和公开接口，不保存编译产物。
- `UiComponent.scriptBehaviors?: UiScriptBehavior[]` 每个控件最多 16 条。记录由 `id`、`graphId`、`event`、按输入 ID 索引的 `inputs` 组成。事件值为 `click`、`valueChanged`、`textCommitted`、`show`；输入来源为 `value`、`previous`、`self`、`constant`（带 `value`）、`component`（带 `componentId`）或 `parameter`（带 `parameterId`）。
- [文本函数接口](../src/core/behavior-script.ts)：`compileBehaviorScript(source)` 解析并检查源码，`behaviorScriptPins(program)` 生成公开输入输出，`behaviorScriptProblem(graph)` 检查一致性，`evaluateBehaviorScript(program, inputs, host)` 解释已检查的程序。新增文本图可用 `createBlueprintGraph('function', name)`，清空 `nodes` 和 `links`，设置 `script` 后应用生成的接口。
- [事件实参](../src/core/ui-script-behaviors.ts)由 `uiScriptArguments(graph, behavior, componentId, payload, parameterGetter)` 解析。调用节点仍用 `callFunction`、`properties.graphId`、`arg_<输入ID>` 和 `out_result`。Ren’Py 侧用 `vn_script_execute`、`vn_script_emit` 执行相同语义。
- 函数随蓝图分享，不新增脚本资源种类；页面和预制体通过引用收集依赖。复制或安装时重新映射行为、函数、输入关联、同页控件及作品变量引用。使用文本函数或挂载记录需要工程格式 11，保护范围包含草稿和扩展保存的基准或快照。

## 执行边界

- 受限 TypeScript 语法只允许一个函数及有限的 `const`、`if`／`else`、`return` 和表达式。数值与文字辅助仅支持 `round`、`clamp`、`abs`、`floor`、`ceil`、`min`、`max`、`String`；没有任意 JavaScript、Python、宿主、文件或网络访问。
- `getText`、`getNumber`、`setText`、`setNumber` 只访问经具名 `component` 参数传入的同页实例控件，不接受硬编码的组件编号或固定字符串。可读多个控件；单次调用只允许写入一个目标，校验通过后原子提交该目标的修改，多目标或过期调用不写入。
- 每个函数最多 1024 个语法操作、4096 个执行步骤；同一事件的蓝图及文本行为累计最多 100000 步。按数据重复的记录行不能挂载文本行为，也不能作为其读写目标；仍使用原有的属性数据来源。
- 武侠小样的读数由可编辑的 `events.onShow` 初始化，同页定时蓝图每 0.05 秒检查，文字不变则不写。回退后由下一次检查恢复读数，不重放页面显示事件，也不重复执行修习或随机检定。

同一语义在编辑预演和真实游戏中的证据见[统一验证与清理记录](package-generalization-2026-11-25.md#验证与清理)。
