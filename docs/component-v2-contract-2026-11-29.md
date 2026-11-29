# 组件第二版公共契约（实施协议）

本文记录第二版组件的公共协议；统一检查、实机证据与边界见 [本轮实施与验收](component-engine-2026-11-29.md)。已有 v1 读回与执行保持原状；实际使用下列新增内容才要求工程格式 23。

- 自定义定义仍保存于 `BlueprintGraph.componentDefinition`。`version: 2` 新增 `fields`（以公开输入 id 为键的字段描述）、`events`（多事件）、`state`（实例私有状态声明）、`messages`（具名消息声明）和 `capabilities`；保留 `targets` 与 `routes`。
- `fields[id].type`：`string | number | boolean | enum | color | asset | variable | object | component | list | uiTransform`。元数据支持 `description / group / defaultValue / min / max / step / width / visibleWhen / options / assetKind / variableType / access / targetKind / itemType / maxItems`。原蓝图引脚是运行值类型；enum、color、variable 用 string，object 用 component，list 使用独立 `list` 引脚，其他同名。列表常量仅组件专用 schema 接受，不扩大全局 `BlueprintValue`。
- 事件为 `{ id, event, entryNodeId?, scriptFunction?, intervalSeconds?, message? }`，`event` 为 `show | hide | click | valueChanged | textCommitted | timer | message`。蓝图事件必须指向同图 `event` 节点；脚本事件可用 `scriptFunction` 选择函数。timer 必须提供正的 `intervalSeconds`；message 必须提供具名 `message`。消息限同页，不增加每帧执行。
- `state` 为 `{ id, name, type: string | number | boolean | list | uiTransform, initial }[]`；运行时以页面实例＋挂载 id 保存独立值，读档和回退复用页面状态机制。定义不得保存运行中的状态。
- `messages` 为 `{ name, payloadType?: string | number | boolean | asset | component | uiTransform | list, description? }[]`。具名消息属于组件契约，不是工程资源 id。
- `capabilities` 为 `{ variables?: { fieldId, access: read | readWrite }[], objects?: { fieldId, access: read | write }[], emits?: string[], receives?: string[], functions?: string[] }`。变量和对象用字段引用声明，避免包写死来源作品 id；函数为共享蓝图 id，必须纳入引用闭包。
- 挂载仍使用 `UiComponent.scriptBehaviors`。v1 的 `id / graphId / event / inputs` 保留；v2 可加 `version: 2`、`eventSources`（事件 id → 同页对象/组件 id）；v2 的事件由定义展开，旧 `event` 只为兼容旧表单。
- `inputs` 新增显式 `asset / variable / object / pageInput` 来源；`constant.value` 支持标量、`uiTransform` 及有限标量列表。变量引用和读参数严格区分，变量字段用 `{ source: variable, variableId, access? }`，值读取继续用 `{ source: parameter, parameterId }`。asset 用 `{ source: asset, assetId }`；object 用 `{ source: object, objectId }`；页面输入用 `{ source: pageInput, pageId, parameterId }`。
- 引用列表用 `{ source: 'list', itemType, values, access? }` 显式保存类型；`asset / variable / object / component` 项值会进入引用闭包与重映射。消息载荷取 `{ source: 'message' }`。`constant` 保留纯值语义，不用于隐含资源引用。
- 事件字段可用 `{ source: 'source' }` 读取同页触发对象：显示／关闭／定时／消息事件为挂载对象，点击／输入事件为实际触发组件；仍须符合字段的对象根／组件与 `targetKind` 限制。`{ source: 'messageName' }` 只从消息事件取得具名消息文字，`count / elapsed` 只从定时事件取得数值；其他事件或载荷类型不符时，可选字段采用默认值／留空，必填字段继续报错。舞台的 `self / source` 是舞台对象，不能绑定到界面对象／组件字段；使用舞台专用节点。上述新增来源按需要求格式 23，v1 不自动获得新事件能力。
- 新内置组件也沿用挂载容器，通过 `builtin: { type, version, fields }` 标识描述。该挂载不引用用户蓝图，`graphId: '' / event: show / inputs: {}` 为与已有容器兼容的空值，引用索引跳过空 graphId。不得继续向 `UiComponent` 顶层添加行为字段。
- `uiBehaviorEventBindings` 展开定义事件；返回 `eventId / entryNodeId / scriptFunction / intervalSeconds / message`，原 `host / behavior / graph / source` 保留。新增 `uiComponentArguments` 返回丰富字段值；`uiScriptArguments` 保留 v1 标量行为，现有调用不被悄悄扩大。
- 舞台试点只在独立小游戏作用域落盘，`MinigameDefinition.stageObjects` 已接 `stageObjectMountsSchema`，实际非空时要求格式 23。结构以舞台代理的 `docs/stage-object-pilot-2026-11-29.md` 为准：`[{target,hotspot?,components}]`；复合角色／画面标识由 `stageObjectAddress` 按资源身份解析重映射，不把普通文字当引用。

## 蓝图节点执行协议

| 节点 | properties | 输入 | 输出 |
| --- | --- | --- | --- |
| `getComponentState` | `stateId` | — | `value`（状态类型） |
| `setComponentState` | `stateId` | `exec_in`, `value`（状态类型） | `exec_out` |
| `getComponentEventValue` | `key`（`self`、`source`、`value`、`previous`、`messageName`、`message`、`count`、`elapsed`） | — | `value`（`self`/`source` 为 `component`；`messageName` 为 `string`，`count`/`elapsed` 为 `number`；`message` 按事件契约检查） |
| `sendComponentMessage` | `message` | `exec_in`, `value`（若声明了消息荷载） | `exec_out` |
| `eventComponentMessage` | `message`, `pageId` | — | `exec`, `value`（若声明了消息荷载） |
| `getComponentVariable` | `fieldId` | — | `value`（字段的 `variableType`） |
| `setComponentVariable` | `fieldId` | `exec_in`, `value`（字段的 `variableType`） | `exec_out` |

组件定义的多个入口仍使用 `event` 根节点，由声明的 `entryNodeId` 定位。`self` 与 `source` 输出为组件引用；值变化事件提供 `value / previous`，文字提交提供 string `value`，定时事件提供累计 `count / elapsed`，消息事件提供 `messageName` 与按消息契约类型化的可选 `message`。`eventComponentMessage` 是页级订阅入口（组件定义内的消息订阅使用声明事件）。暂不增加通用列表运算节点；声明的列表可经 `list` 引脚传递或在受限脚本中处理。

所有新增编号字段登记 `project-references.ts`，覆盖保存副本、预制体、扩展闭包与克隆 remap。验收由主代理统一执行，实施期单个代理的状态不代表最终结果。

当前可直接接入的核心 API 位于 `component-v2-contract.ts`：`componentDefinitionV2`、`componentFieldPinType`、`componentFieldForPin`、`componentFieldValueProblem`、`componentFieldVisible`、`uiComponentEvents`、`componentInitialState`、`uiComponentArguments`、`componentReferenceValueProblem`、`componentV2DefinitionProblem`。事件绑定输出位于 `ui-script-behaviors.ts`，沿用已有调用名称。`ComponentValue / ComponentField / ComponentEvent / ComponentState / ComponentMessage / ComponentCapabilities / BuiltinComponent` 均从 `model.ts` 重导出。

引用链已覆盖显式来源、引用列表、事件来源、字段资源默认值、能力函数；v2 脚本的 `callBlueprint*` 静态字符串与 `capabilities.functions` 一同登记并重映射，普通同名文字不改。复制共享回调会追踪脚本调用函数，删除／接口修改用途列表也会显示该引用；预制体共用定义、控件删除与继承隐藏保护沿用统一引用规则。`uiScriptArguments` 保留 v1 原有标量处理，新丰富值只使用新 API。

组件节点最终枚举已合入：`getComponentState / setComponentState / getComponentEventValue / sendComponentMessage / eventComponentMessage / getComponentVariable / setComponentVariable`，以及六个已批准舞台节点。舞台挂载复用导出的 `uiScriptBehaviorShape`，引用闭包、变量替换、定义取消保护、目标删除保护已接入。`ui-builtin-components.ts` 的描述供字段引用、复制／删除保护、组件诊断、渲染和属性面板共用；统一验收结果见本文开头的实施记录。

字段条件中的资源比较值按被比较字段的类型登记引用，普通文字保持纯值；继承恢复同时保护第二版字段类型与多事件来源。专项测试位于 `tests/component-v2-contract.test.ts`。`project-draft-schema.ts` 直接复用模型与格式检查，不另建迁移路径。
