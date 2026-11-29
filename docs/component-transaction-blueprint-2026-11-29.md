# 组件蓝图同事务调用

本说明描述组件受限 TypeScript 调用受限蓝图函数的同步路径。实现位于 `src/core/component-transaction-blueprint.ts` 和 `src/runtime/component-transaction-blueprint-runtime.ts`，独立验收用例位于 `tests/component-transaction-blueprint.test.ts`。统一检查结果见 [本轮实施与验收](component-engine-2026-11-29.md)。这条同步事务通路不等于将旧蓝图、后台任务与脚本执行器整体合并。

## 接线

- 组件 `capabilities.functions` 是脚本可直接调用的白名单。只把 `evaluateComponentBlueprintTransaction(project, graphId, argumentsById, transaction)` 安装到 `ScriptHost.callBlueprint`，不要从组件外或不受限入口直接暴露该 evaluator。`ScriptTransaction.callBlueprint` 先核对声明、参数和调用深度，再把同一 transaction 交给回调。
- Python 生成器 `createComponentTransactionBlueprintRuntime(project)` 返回含 `init python:` 的 Ren'Py 源。运行时宿主的 `callBlueprint` 回调须先服从 `vn_script_v2_evaluate` 建立的声明表，再调用 `vn_component_call_transaction(graph_id, arguments, transaction)`。传入的是现有 Python 事务方法字典；不要另建会直接写状态的宿主执行器。
- `componentBlueprintTransactionProblem(project, graphId)` 提供编辑器／打包／运行时可复用的静态诊断，返回 `undefined` 或 `{ graphId, graphName, nodeId?, message }`。能力选择器可用 `message` 解释为何无法选择某个辅助图；对已有但不再兼容的配置保留并提示，避免静默移除。调用错误会包含蓝图与节点提示，并抛出到外层事务，不能捕获后继续。
- 状态、变量与消息在调用方组件脚本里使用已声明 capability 并记录在该脚本的同一事务中；普通同步辅助图拒绝相应的组件专用蓝图节点，防止在无组件定义上下文中产生测试夹具才能执行的能力。普通作品变量节点在脚本路径同样禁止绕过 capability。对象操作先由明确连线／输入取得同页目标，再由 transaction 再次校验读写权限。

## 支持范围

仅执行不带 `componentDefinition`、脚本、原生扩展或时间轴的普通 `function` 图及其同步、无环嵌套 `callFunction` 闭包。图需要且只能有一个 `event` 入口，至多一个返回输出。支持 `sequence`、`branch`、`return`、`setOutput`、`getInput`、`literal`、`math`、`compare`、逻辑／选择／`formatText`、`clamp / abs / round / inRange / nearlyEqual / mapRange / lerp` 等纯数值节点、`makeUiTransform`，以及仅 `text`／`numberValue` 的 `getUiProperty / setUiProperty`。辅助图可按显式输入或同图固定值指定同页目标；`getUiProperty` 读取文字／当前数值，`setUiProperty` 可写单项或多项文字／当前数值临时覆盖。

同步辅助图不允许组件状态、变量或消息节点：这些能力由调用脚本通过声明字段在同一事务中处理，避免作者无法在普通函数图上下文使用的组件专属节点。普通作品变量节点同样拒绝。辅助图及其嵌套函数均会验证所有节点与连接；等待／延迟、异步任务、导航、媒体和演出 IO、原生扩展、文本脚本图、组件定义图、时间轴图、宏图、未知节点、循环、递归、多执行出口、多返回值、不兼容的参数／输出类型都会给出蓝图／节点诊断，禁止静默跳过。组件脚本只可在 `capabilities.functions` 声明范围内调用。

`setUiProperty` 复用 1～64 项属性行的格式，本路径只接受不重复的文字与当前数值行，写法必须是 `override` 临时覆盖。行结构、重复行、绑定源写入及其他属性在调用前诊断；执行时先读取并验证目标和值，再按行序向同一事务日志登记写入。外层事务负责整份脚本日志统一校验及一次提交；任一行失败都令事务失败，不返回可提交的部分结果。所有不兼容情况均显式失败并提供作者可读原因，不作空操作。

纯格式化值限标量；界面属性写入只处理文字和当前数值。TypeScript 与 Python 共用同一份序列化图、批量属性定义、节点白名单与变换字段，并使用一致的数据类型、UTF-16 文字长度、列表项目范围、纯数值输入及嵌套调用限制。嵌套函数的返回值只执行及缓存一次，即便同一输出连接到多个数据端也不重复调用。Python 通过 `pythonBlockLiteral` 分块序列化蓝图，不生成超长单行源码；属性定义使用 `json.loads` 解析，不使用 `exec`／`eval`。不支持的蓝图节点会报告节点名称与标识，作者须拆分为当前同步子集或改用其他明确支持的执行路径。

## 一致性

TypeScript 和 Ren'Py 路径都读取同一份序列化蓝图节点、引脚、连线与参数，不生成 Python 表达式，不调用 `exec`／`eval`。`tests/component-transaction-blueprint.test.ts` 覆盖真实 TS 脚本解释器与生成 Python 解释器的同图嵌套调用、单次返回缓存、同事务写入读回、组件函数 capability 拒绝、批量属性成功／失败无部分日志、数值与文字格式以及列表／Unicode 边界；精确执行结果见统一验收文档。
