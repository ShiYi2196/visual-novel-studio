# 组件脚本第二版接入约定

此文件记录第二版受限脚本的实现约定。统一检查、双端测试和实机证据以 [本轮实施与验收](component-engine-2026-11-29.md) 为准；下文关于代理未运行检查的表述仅记录最初分工交接状态。

脚本编译、解释和写入分别位于 `src/core/behavior-script.ts`、`behavior-script-authoring.ts`、`ui-script-component-writes.ts` 与 `src/runtime/behavior-script-interpreter.ts`；宿主、预演和组件契约通过统一接口接入。双端对照测试位于 `tests/behavior-script-v2.test.ts`。

`compileBehaviorScript(source, { version: 2, functionName?: string })` 启用第二版语法；旧调用和旧版本语义保持不变。第二版支持 `let`、局部赋值、标准 `for (let index = 0; index < limit; index++)`，每次循环最多 256 次、全调用累计 4096 步。一份 v2 脚本最多 32 个具名事件函数，返回 `program.functions` 字典，默认入口仍是第一个函数；`functionName` 用于事件的 `scriptFunction`。

新增安全调用为 `getVariableNumber/String/Boolean(id)`、`setVariable(id, value)`、`getStateNumber/String/Boolean(id)`、`setState(id, value)`、`emitMessage(name[, value])`、`callBlueprint/Number/String/Boolean(id, ...args)`。名字必须是静态字符串。现有 `getText/getNumber/setText/setNumber` 保留。宿主提供声明表与只读读取函数；脚本只能访问明确声明的变量、实例状态、消息、蓝图函数和组件目标。

字段类型支持 `asset / list / uiTransform`；列表为最多 1024 个标量或轻量变换。列表引脚为独立 `list`，不扩大全局 BlueprintValue。可用 `listLength/listNumber/listString/listBoolean/listComponent/listAsset/listTransform/listWith/listAppend` 纯函数及 `transformNumber(transform, field, fallback)`、`transformWith(transform, field, value)`。状态也有 `getStateList/getStateTransform`；蓝图返回包装支持 `callBlueprintComponent/Asset/List/Transform`。

解释器只返回 `journal`，不修改宿主。日志包含组件 `writes`、`variableWrites`、`stateWrites`、`messages`。读取先看日志中的最近写入。蓝图调用仅收到同一事务的受限接口（读取、记录写入、发消息、预算），不得调用现有会直接提交的执行器；等待、异步返回、跨页目标与未声明能力全部失败。宿主完成全日志验证后再原子提交。消息仅提交后派发。失败时不返回可提交日志。

TypeScript 入口：`evaluateBehaviorScriptTransaction(program, inputs, host)` 返回 `{ value?, journal, writes, steps }`。`ScriptHost`、`ScriptCapabilities`、`ScriptTransaction`、`ScriptJournal` 已导出于 core/behavior-script.ts。`host.get/getVariable/getState` 只读；`host.callBlueprint(id, namedArguments, transaction)` 必须只用传入 transaction 修改状态；解释器拒绝 Promise、超额递归、声明外访问及失败后继续运行。宿主不应捕获后吞掉事务错误；即便误吞，事务也会标为失败。`host.validateJournal` 可检查页面实例、组件存在、属性有效及参数约束，不能提交。

capabilities 映射：variables 以定义中的字段 id 为键，值为 `{ id: 实际作品变量id, type, access }`；state 为 `{ 状态id: {type,itemType?} }`；components 以实际同页组件 id 为键，值为 `{read?: ['text','numberValue'],write?: [...]}`；messages 为 `{ 名称: {type?} }`；functions 为 `{ 蓝图id: {inputs:[{id,type}],output} }`。多输出同步蓝图需由调用方选择唯一返回输出，不能在 interpreter 中任意执行现有蓝图。

Python 生成器 `createBehaviorScriptInterpreter()` 返回无 `init python` 包装、零缩进的 Python 源码；运行时接入既有 init 时统一缩进。其入口 `vn_script_v2_evaluate(program, inputs, host)` 接收同一个序列化 AST 和同构 host 字典；callback 与 TypeScript 同名，transaction 为方法字典。返回值与 TypeScript 同构，void 时省略 value。组件运行时构造宿主、校验并一次提交，不复用旧执行器的逐目标提交路径。

`host.step` 两端都须返回布尔值（允许继续为 true）；Python 包装 `vn_bp_execution_step()` 时必须显式返回 True，不能将默认 None 当成功。全局调用预算不能每个脚本/蓝图函数重新初始化。`validateJournal` 在解释执行已封闭后运行，不能再调用 transaction 写入。

`ui-script-component-writes.ts` 提供 `validateUiScriptJournal` 与 `commitUiScriptJournal(journal, capabilities, {prepare,commit})`：prepare 验证所有目标并生成全状态替换，commit 只执行一次不可失败的状态切换；绝不能在 prepare 中修改宿主或把逐项变更放进 commit。消息在同次状态替换完成后才进入后续事件调度。

引用登记使用 `behaviorScriptBlueprintCalls(program)` 与 `remapBehaviorScriptBlueprintCalls(source, remap)`；后者只改静态调用中的函数编号，保留注释和同名普通文字，覆盖多事件、循环与中文/emoji 行列。能力函数列表与源码调用一起重映射。`behaviorScriptProblem` 校验组件脚本事件入口、公开参数子集和函数调用能力。

所有 `compileBehaviorScript(graph.script.source)` 接入点在处理 v2 时传 `{version: graph.script.version}`；旧 evaluator 显式拒绝 v2，防止新语法被静默执行一半。运行时、预演、蓝图分析和编辑器均按版本选择对应路径。

数据复制另有累计 1,048,576 单位预算（文字按 UTF-16 长度、结构按字段数计），避免大列表反复拷贝耗尽内存；单次日志最多 1024 项。双端使用相同计数。测试表覆盖作用域、256 次循环边界、共享预算、各类声明能力、蓝图失败/等待/吞错、列表与变换、UTF-16 和完全未提交。

测试覆盖双端成功／失败表、语法兼容、多事件入口、静态引用重映射、原子提交、生命周期与跨调用预算；精确执行结果统一记录在本轮验收文档中。

## 独立静态复核补修

- 第二版按词法作用域预登记块内声明，在 `let` 初始化前拒绝读取或修改同名外层值；`for (let index = index; ...)` 也被拒绝。循环体同名变量只遮蔽该轮块，更新计数仍写循环自己的格子；外层累计值正常更新，所有嵌套循环及同步蓝图调用共用 4096 步。
- 静态蓝图引用重映射覆盖 `callBlueprintNumber(/*说明*/ (("目标")), ...)`；注释、普通字符串、CRLF 与 emoji 保留。源码内真正的调用字面量与 capabilities.functions 必须同时更新。
- 宿主 step 必须同步返回 true；校验回调必须同步返回 void/None，异步校验拒绝。prepare 返回 Promise 不会进入 commit。任何宿主读取或预算回调抛错都会将事务置为失败，即使同步蓝图实现误吞该异常，也不能取得可提交结果。
- 列表拒绝稀疏空洞，变换拒绝显式 undefined/None 字段，避免 TypeScript 接受而 Python 拒绝的 JSON 不稳定数据；未填变换维度直接省略，零值照常覆盖。状态列表及变换均复制，不能修改宿主持有的数据。
- 脚本 API 中 `getVariable*`／`setVariable` 的名称始终为声明 fieldId；只有宿主 getVariable 和 journal.variableWrites 使用实际作品变量 id。同一实际变量的两个字段别名会读到同一事务的最近写入；真实变量 id 不能冒充字段名。
- 无载荷消息以 TypeScript undefined／Python None 表示，journal 两端均省略 value；有类型消息缺载荷或传 null 会失败。事件 scriptFunction 可使用公开字段的子集，名称和类型必须匹配；不存在入口、同名类型冲突或额外未公开参数均在静态检查报错。

以上补修已纳入统一验收；各轮结果、失败证据和清理边界以 [实施与验收记录](component-engine-2026-11-29.md) 为准。
