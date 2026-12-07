# 事件图对象引用：格式 26 接线契约

基准 `aa96aa4`。`getUiObject` 与 `getUiObjectComponent` 为仅有的新增节点；`uiObject` 为新增数据引脚类型。这两类节点或此类型的引脚均属于格式 26 能力。旧 `component` 行为不迁移，不向 `BlueprintValue` 加入任意 JSON。

| 节点 | 持久属性 | 引脚 | 求值（前台、后台、TS 预演一致） |
| --- | --- | --- | --- |
| `getUiObject` 获取界面对象 | `pageId`, `objectId` | 输出 `object: uiObject` | 只读当前事件图、当前页面实例中实际存在的非重复行对象根；不是静态文字常量。 |
| `getUiObjectComponent` 获取对象组件 | `pageId`, `memberId`, `memberKind`（真实 `UiComponent.kind`） | 必接输入 `object: uiObject`，输出 `component: component` | **先求输入连线**，验证目标仍是指定页面中的对象根、组件仍为该对象的直接成员且种类未变；失效或缺线明确报错，不回落静态对象/同名兄弟。 |

预演/运行时：已有 `componentId: component` 输入消费这两个节点的求值结果；`uiObject` 只允许连到 `uiObject` 或 `component`，不向 `any`、`string` 等隐式转换，`string`／`component`／`any` 不能当作 `uiObject`。计算成功的引用可使用底层稳定 ID 交给原有受页面租约与能力控制的读写操作，不以名称查找。内置页的方案归属取事件图 `graph.uiInstanceId`（`base` 是基础方案）及真实执行上下文，不采信当前桌面方案。组件页/对象删除、脱挂、改种类、页面不匹配或租约失效均不得误写别的目标。

目录分工：在已确认的对象拖放位置调用 `addNode('getUiObject', undefined, position, { pageId, objectId })`；旧控件或记录模板不冒充对象根。右栏按本页和所属方案定位对象，非重复行真实 `objectRoot` 才能选择。接线分工处理输出拖到空白时列出当前对象实挂的可寻址成员及对象根可用操作，或成员可用属性、动作与动画，选择后添加节点和数据线是同一次可撤销修改。脚本/控制器内联挂载没有独立 `UiComponent` 身份，不冒用其宿主作为成员 ID。

共用 TS 接口已落盘：`src/core/ui-blueprint-object-reference.ts` 导出 `resolveUiBlueprintObject(peers, id)`、`resolveUiBlueprintMember(peers, ownerId, memberId, memberKind)`。传入实际页面实例的 authored peers；找不到或不是可寻址对象时返回 `undefined`，成功返回实际 `UiComponent`。编辑器可用 `uiBlueprintObjectPage(project, graph)` 获取该事件图所属方案的页内组件。Python 对照这两个解析分支，调用处单独验证页面和实例租约。

格式 26 没有额外的“两个旧节点之间的连线”特征。属性、焦点、范围、选项、视频、骨骼、动画预设等菜单均复用原节点已经存在的 `componentId: component` 输入，原 `component → component` 保持旧语义。只有新对象引用节点或显式 `uiObject` 引脚需要升版。

目录和画布导入同一个 `ui-event-object-drag.ts`：新对象用 `UI_EVENT_OBJECT_MIME`，`resolveUiEventObjectDrop` 在释放时核对作品、页面、事件图、方案和可寻址性；原裸 ID 协议仅适用于旧独立控件。根引脚的菜单还会按每个实挂成员提供可展开、可搜索的直接操作：`data-node-picker-group="成员ID"`，`data-node-picker-item="via:成员ID:操作类型[:属性]"`。选操作时在同一次撤销记录中生成普通“获取对象组件”与操作节点并连接两条数据线。`member:成员ID` 保留单独获取方式，其输出菜单与直接方式使用同一属性和操作定义。

定向单测入口为 `tests/blueprint-ui-object-reference.test.ts`；桌面场景入口为 `scripts/lib/ux26-object-events-acceptance.ts`。桌面脚本记录真实鼠标事件的 `dropEffect`、画布坐标和保存坐标，并从保存后的工程核对成员、两条接线及一次撤销与重做。脚本入口不代替实际运行报告。
