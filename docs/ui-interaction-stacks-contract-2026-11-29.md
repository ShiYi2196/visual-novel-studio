# 格式 25：按钮步骤、弹窗结果与属性来源公共契约

基准 `6608a22`；与[页面设置及动画格式 24](page-settings-ui-presets-contract-2026-11-29.md)同时交付。以下是各分工共用的持久化字段、运行语义和命名，不是验收通过证明。

## 存储与所有权

- 新独立 `src/core/ui-value-stack-schema.ts` 导出 `uiValueAtomSchema/UiValueAtom`、`uiValueSourceSchema/UiValueSource`、`uiValueModifierSchema/UiValueModifier`、`uiValueStackSchema/UiValueStack`、`uiValueTypeSchema/UiValueType`、`uiStackInputsSchema/UiStackInputs`。`ui-interaction-stack-schema.ts` 导出 `uiClickPlanSchema/UiClickPlan`、`uiClickStepSchema/UiClickStep`、`uiClickLeafStepSchema/UiClickLeafStep`、`uiDialogActionSchema/UiDialogAction`、`uiActionModuleSchema/UiActionModule`、`uiClickPlanLibrarySchema`。类型亦从 `model.ts` 导出。
- `project.ui.clickPlans?: UiClickPlan[]`，每个 `{version:1,id,name,description?,reusable?,inputs?,outputs?,steps}`。输入/输出为数组 `{id,name,type,defaultValue?}`，输出额外有 `value:UiValueStack`，从正常完成的本次执行快照求值；`reusable:true` 才作为可选的步骤预设公开。无向其他页面传播的持久实例状态，不扩大 `BlueprintValue`、作品变量或存档变量的类型。
- 按钮或其点击成员原地配置；存储为 `component.scriptBehaviors[].{id,graphId:'',event:'click',inputs:{},builtin:{type:'clickSteps',version:1,fields:{plan:'<UiClickPlan.id>'}}}`。注意 **`fields.plan`**：v2 内置字段 ID 必须全小写，不用 `planId`，不拓宽通用内置组件字段。每按钮最多一个；同一资源可调用多次，调用时仍是不同执行实例。旧按钮不自动改写。显式采用堆栈时，步骤代管原主动作而不重复执行；已有独立事件、挂载和 `clickMode` 的顺序不变。原地编辑与另存预设不得无提示连带修改其他使用者。
- `component.propertyControls[property] = {mode:'follow',stack:UiValueStack}`，与旧的 `parameterId/preference/format` 互斥。`mode:'sync'` 仍只能直连现有可回写来源，不接受堆栈。解绑恢复原设计值。控件为空时不保存空覆盖；未绑定字段旁不常驻按钮。步骤实参、弹窗实参、系统路由实参均是 `UiStackInputs = Record<参数 id,UiValueStack>`。
- `project.ui.pageInterfaces[pageId].dialogActions?: [{id,label,role?:'accept'|'cancel'|'other'}]` 声明数据驱动弹窗结果。`id` 为稳定小写标识，`label` 仅用于编辑器。角色至多一个 accept 和一个 cancel，其余均可自定义。弹窗不要求 `message` 或 `confirmed`；`ui:messageBox` 的旧基础契约不删除。无自定义动作时兼容 ID 为 `confirm`/`cancel`。`project.ui.confirmation.routes[key]` 在旧字段外支持 `inputs?:UiStackInputs, acceptActionId?:string, when?:UiValueStack`；`when` 为布尔条件，false 正常直接执行系统操作（不反转原设置），无值或无效来源不可误放行。
- `graph.actionModule?: {version:1,passOutputId?:string,eventId?:string}` 只用于受限脚本或蓝图实现的 `componentDefinition.version===2`。`graph.exposedInputs/Outputs` 是唯一端口契约；可选 `passOutputId` 必须指向布尔输出，false 中止，未选正常成功即放行。`eventId` 选择组件事件入口；原有能力声明、字段元数据、原子事务、受限脚本权限不变；无任意求值器或脚本执行回调。

## 一个基础来源与平铺修改器

- `UiValueStack = {version:1,type,base:UiValueSource,modifiers?:UiValueModifier[]}`。`type` 是最终类型：`string|number|boolean|color|asset|scene|character|ui|component|object|variable|uiTransform|list`。引用选择器使用结构化 ID，不把有意义的 ID 塞进文字表达式；列表沿用 v2 有界纯值。`type:'list'` 可用 `itemType` 指定项类型；值校验不隐式转换数值、字符串或布尔。
- `UiValueAtom` 由 `kind` 鉴别：`design`（只在属性，读取未叠加设计值）、`literal(value)`、`resource(resource,id)`（`resource:asset|scene|character|ui|component|object|variable`）、`variable(variableId)`（读取值而非引用）、`pageInput(pageId,parameterId)`、`pageState(pageId,variableId)`、`preference(key,characterId?)`、`row(field)`、`stepOutput(stepId,outputId)`、`planInput(inputId)`、`system(field)`。圆括号内是同一对象的命名字段。`row.field` 仅允许引擎的只读行字段；`system.field` 限 `operation|message|slot|slotName|slotPage|slotIndex|slotOccupied|slotTime|slotTitle`，只在对应系统操作中可读。不能借此访问任意 Ren’Py/JS 对象属性、文件或环境。
- `UiValueSource` 为上述叶或 `template{parts:(string|UiValueAtom)[]}`、`select{condition:UiValueAtom,whenTrue:UiValueAtom,whenFalse:UiValueAtom}`。不允许在模板或条件里继续套模板或条件；只求所选分支。来源对象 `kind` 区分字面文本与真实 ID。引擎选项/颜色等字面字符串不是资源 ID；引用类型的非空静态值用 `resource`，资源列表的项类型提供重映射依据。
- 修改器每行 `{id,enabled?,kind,...}`，顺序就是数组顺序；`number{operation:'add'|'subtract'|'multiply'|'divide',value:number}`、`clamp{min,max}`、`transform{operation:'offset'|'scale'|'override',value:UiTransform}`、`affix{prefix?,suffix?}`、`format{format:UiTextFormat}`、`color{color:'#RRGGBB[AA]',amount:0..1}`、`opacity{factor:0..1}`。`transform` 只修改显式字段；乘法缺省 1、加法缺省 0，覆盖不清空其他字段；`opacity` 对数值夹至 0..1，对颜色只乘 alpha；混色逐 RGBA 通道线性混合、半入舍整输出 `#rrggbbaa`。除零、溢出、非有限值、缺失必需来源或类型错误显式诊断；属性预览/绘制回设计值，步骤未执行前停止，绝不因“未定义”而放行。

## 步骤、调用与关闭

- 每一步 `{id,kind,enabled?,...}`，除顶层 `branches?:[{value:string|boolean,steps:UiClickLeafStep[]}]` 外不允许嵌套；仅 `condition` 与 `dialog` 拥有分支。`condition{condition:UiValueStack}` 无分支时 false 中止、true 继续；有分支时布尔值匹配，执行子步骤后进入下一主步骤；未匹配中止。`dialog{pageId,inputs?,passActionId?}` 无分支时只在 `reason==='completed'` 且返回 `actionId` 等于放行 ID 时继续；缺省放行 ID 取 accept 角色或 `confirm`。有分支时用返回 actionId 选一支并接续；明确取消可匹配 cancel 支路，强制销毁/租约过期不能运行任何分支。
- 其他叶：`setVariable{variableId,value:UiValueStack}`、`animation{targetId?,presetId,duration?:UiValueStack,speed?:UiValueStack,wait?:boolean}`（不指定目标为点击对象根）、`sound{asset:UiValueStack}`、`builtin{action,preference?,characterId?,value?:UiValueStack}`（既有 `uiActions`，蓝图用独立步骤）、`blueprint{graphId,inputs?}`、`module{graphId,inputs?}`、`plan{planId,inputs?}`（只调用可复用预设，禁止环与展开后第二层分支）、`finishDialog{actionId,outputs?:UiStackInputs}`、`stop`。来源非回调，`inputs/outputs` 始终按目标端口 ID；来源是哪个端口由 `stepOutput{stepId,outputId}` 显式记录。
- 单次弹窗结果 `{actionId,reason,outputs}`，原 `UiPageCompletion.result` 自由文本不得挪作隐藏 ID。输入、输出只过类型化数据快照。`confirmYes/No` 与旧三参宿主通过预设角色适配；显式 `finishDialog` 只提出关闭请求，禁止直接运行父按钮事件；`closeRequested` 可否决或等待退场，真正关闭后仅恢复一次。取消/强制关闭不泄漏暂存输出。有效分支能读本弹窗的 `actionId`（保留的混合大小写内置输出标识）、`reason` 与已声明输出；普通 `setVariable` 产出 `value`、`condition` 产出 `value:boolean`，`blueprint/module/plan` 只产出契约输出。新弹窗的作者输出不得冒用 `reason`；旧非数据弹窗输出没有改名义务。
- 版本化执行快照持有原页实例 ID、原始任务/调用身份、按钮 ID、计划 ID、下一行/分支、已算出的纯数据输入与输出。跨等待、动作、读档和异步恢复后先比对原租约；重开同模板、换页、父关、任务被替换或过期必须中止。不得保存函数、屏幕对象或运行时对象指针。分支内产生的临时值只在同一条分支的后续步骤可读；主线恢复只能读一定经过的前序主步骤与本次弹窗的结果。未运行/禁用行无输出；禁止未声明、向前、跨兄弟分支或跨调用读取。
- `runClickPlan` 节点静态 `properties.planId`、类型化 `arg_<id>/out_<id>`、`exec_in/exec_out/aborted`。`openDataDialog` 节点静态 `properties.pageId`、`arg_<id>/out_<id>` 和 `actionId/reason` 输出；`finishDataDialog` 节点用 `properties.pageId/actionId`、`out_<id>` 输入及关闭协议。保留 `showUiPage/closeUiPage/confirmMessage` 旧类型。可重用模块可被显式步骤引用，一键转事件图应使实际顺序/分支可编辑或保留可打开的步骤源，绝不生成 JS 字符串。

## 引用和升版

`uiClickPlan` 为工程引用类，扩展资源种类 `clickPlan`；模块沿用 `graph`/扩展 `component`。步骤与分支引用按计划局部 ID、页面输入/状态/输出/动作按页面 ID 限定、图输入输出按图 ID 限定。检查遗留、重命名、删除、复制、外包和预制体时保留这些作用域；系统上下文字段、内置操作与官方动画 ID 不能当作者资源重写。仅实际存在步骤资源、专用挂载、来源栈、动作模块、弹窗动作声明、新节点或新增系统路由字段才需 25；打开界面、列内置项、旧 `confirmBeforeClick/confirmMessage`、原页接口及单独使用动画预设仍按历史格式。

## 接入细节

- `uiInteractionProjectFormat`、`usesUiInteractionFeatures(project,before?)` 来自 `src/core/project-format.ts`。工程、恢复草稿与预制体/扩展撤销基线使用同一版本判定。`uiClickStepsBuiltinType === 'clickSteps'`，`uiClickStepValues(step)` 返回 `[字段路径, UiValueStack][]`（不重复列出子分支的步骤）；`uiValueSourceAtoms(base)` 列出所有叶，用于静态诊断和引用追踪，实际 `select` 仍只计算命中的分支。
- 每个修改器使用同堆栈唯一 ID，每栈最多 32 个；每份计划最多 256 个主步骤、512 个含分支步骤；每支最多 64 个步骤。调用计划最多 32 层，禁止循环，即便经过可复用预设也不允许第二层分支。变换 `offset/scale` 的每项是有限增量/倍率（可为负）；`override` 以及最终呈现值遵守完整 `UiTransform` 的字段范围。
- 设计值仅存在于属性上下文；已完成的步骤端口和计划实参仅存在于该次步骤调用，非步骤属性不能读取。全局六项系统路由不依赖某个页面实例或列表行；`operation/message` 对六项通用，其他 `slot*` 字段只对存档覆盖、删除、读取有效。`slotIndex` 为数值、`slotOccupied` 为开关，其余均为文字。角色音量以结构化 `characterId` 指定角色。未知值不会求值作者的 JS、Python 或模板表达式。
- 空白直接挂载的计划不需要额外输入；要为可复用预设提供不同参数，由按钮自己的计划使用 `plan{planId,inputs}` 调用。系统确认继续遵守引擎允许取消、存档可用性及关闭生命周期。各场景的关闭结果必须由实际页面/任务代号返回，相同模板 ID 本身不足以证明归属。
