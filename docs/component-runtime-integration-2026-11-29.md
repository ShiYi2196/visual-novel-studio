# 组件运行时接线协议

本文记录生命周期、状态、消息、计时、事务宿主、权限及 TypeScript 预演的实现约定。并行实现结束后已由主代理接管统一检查，精确结果与失败返修记录以 [本轮实施与验收](component-engine-2026-11-29.md) 为准；这里的接口描述不代替实机证据。

## 当前集成状态

- 自定义页面：`ui-page-runtime.ts` 在移除 open page 与释放属性前调用 `vn_component_end_page(record, completion)`；等待者收到同步关闭事件修改后的 outputs。旧等待者的 cleanup 仍先检查 token，不能销毁同名新实例。
- 原生菜单：`ui-native-page-runtime.ts` 的明确关闭、菜单切换、退出 context、全清理均先结束组件再失效页面。排队导航保留组件和显示属性到实际导航执行；只解除当前动作的 navigation 标记。父任务已终止时，组件关闭阶段仍可在尚存在的原生页面中同步收尾，普通任务不会复活。
- 确认框：`ui-confirmation-runtime.ts` 实际退场完成时才发送 hide，随后销毁宿主；保留 confirmed 与额外输出，关闭事件不能篡改已经确定的确认／取消结论。
- 页面接口：`ui-page-interface-runtime.ts` 在移除记录前兜底结束组件；递归销毁不重放 hide 或 closed。隔离的未知接口版本不执行组件回调；读档时孤立的临时 context 页面只清状态，不重放关闭回调。`vn_ui_lifecycle_require_operation` 已接组件关闭操作限制。
- 小游戏：真实入口在 **`ui-runtime.ts`**，不是 `blueprint-runtime.ts`。`vn_finish_minigame` 与 `vn_minigame_close` 在 finished/token 失效前结束组件，并将关闭 outputs 交给接口通知；舞台对象与镜头恢复由 `minigame-runtime.ts` 接入。
- 属性：`ui-property-control-runtime.ts` 的完整 prepare 对显式单项／多项赋值检查对象写能力与同步变量写能力；`ui-property-batch-runtime.ts` 同样检查全部显式目标，失败时不提交任何值。
- 输入：`ui-control-runtime.ts` 的 source 分支在写作品变量前检查写能力。真正玩家输入重新取得该页面任务后修改控件和分发事件，结束后恢复原任务，不会借用停在等待中的组件能力。
- 动画：启动／停止整段动画提前检查全部轨道目标以及同步变量；时钟采样依据每条动画已保存的 owner 活性，不借当前无关回调能力，`animation=True` 仅供内部已预检路径使用。

`blueprint-task-runtime.ts` 采用 stage_instance 分支：舞台实例调用 `vn_component_stage_instance_alive`，其余实例保留 UI lineage 与挂载图校验；两路继续检查 componentLease、componentParent、async、flow、minigame token 和页面 token。

集成入口：

1. `minigame-runtime.ts` 接通 stage 事件、动画租约、舞台预演模型与六节点。通过 `vn_component_stage_event` 分发，不单独执行另一套脚本或遗漏 global task。
2. compiler 复制普通及后台调用上下文，`vn_run_blueprint` 区分 stage/UI event_task，事务蓝图由共享 helper 执行。
3. 公共契约统一 count/elapsed、多事件可选字段的回退值，以及页面显示／页面关闭语义；面板、预演与编译共同消费。

## 状态、事件和计时语义

沿用现有 `vn_ui_interface_key(task)`，实例键为 `page key + (host, mount)`，不新增页面 token。状态、消息与累计时间使用不可变保存记录；时钟采样保存在函数临时属性，读档／回退后重采样，不补离线时间、不重发 show。

show/hide 表示页面显示／页面关闭。`visible=false` 不停止纯逻辑；`active=false` 废弃旧租约、暂停计时与异步，重新启用保留私有状态和累计时间，不补停用期间事件。同 context 的叠加弹窗只拦输入、底层仍计时；原生暂停／存读档菜单覆盖时暂停底层页面计时，返回不补算菜单停留。

计时载荷 `count` / `elapsed` 是累计次数／秒数。倒计时应使用 `max(0, seconds-count)`，不能每收到一次回调只减一。相同实例的相同 timer 不重入；不同挂载独立。恢复等待中的 timer/message 时，通过保存的 `vn_running_blueprint_events` 恢复占用，消息保留 active 接收者与 cursor，原接收者结束后继续 FIFO。

同页 UI 组件、舞台组件和页面逻辑共用消息顺序。单轮消息链预算 256，计时分发预算 4096。关闭事件仅执行同步工作，写 outputs 供剧情接收；等待、导航、新后台任务与再次结束小游戏均拒绝。页面释放时清除消息、timer 与所有实例租约，旧异步不能复活它们。

## 调用 API

- `vn_component_state_get(name)` / `vn_component_state_set(name,value)`：当前实例私有状态。
- `vn_component_event_value(name,fallback=None)`：self/source/value/previous/message/messageName/count/elapsed 等载荷。
- `vn_component_send_message(name,value=None)`：检查具名消息声明后排入同页 FIFO；无载荷时不伪造 value/message。
- `vn_component_guard_object(id,access="read")` / `vn_component_guard_variable(id,access="read")`：对象与作品变量能力。写入使用 `access="write"`；嵌套函数保留原挂载的声明和输入。
- `vn_component_require_property_write(id,property)`：对象写入及 propertyControls 同步变量写入的完整预检。
- `vn_component_variable_get(fieldId)` / `vn_component_variable_set(fieldId,value)`：通过声明字段读写作品变量；列表引用使用 `fieldId:index`。asset 值采用字符串，与脚本一致。
- `vn_component_guard_function(graphId)`：仅允许白名单普通函数；即便白名单也拒绝高级原生函数及其他组件定义。无实例的普通旧版调用保持原行为。
- `vn_component_require_entry(graphId)`：第二版组件定义仅通过自己的挂载事件进入；不能普通调用并借用其他实例状态。独立受限脚本函数可继续普通调用。
- `vn_component_end_page(record,completion=None)`：同步 hide、清理租约、合并真正变化的 outputs 并返回 completion。必须在页面失效前调用；取消等原因仍由既有页面接口规则回默认输出。
- `vn_component_require_operation(nodeType)`：关闭期间同步操作边界，由生命周期统一入口调用。
- `vn_component_stage_event(task,host,event,payload=None)` / `vn_component_stage_instance_alive(task)`：通用舞台挂载与事件分发／真实挂载活性。
- `vn_component_poll()`：接在已有 task poll 一次，不新增 Update。

蓝图组件分发调用 `vn_run_blueprint(graph_id,event_id=entryNodeId,page_id=page_id,component_instance=(host,mount),component_inputs=arguments)`。组件载荷走 task.componentEvent，不向通用事件根附加旧 event_values；页面消息则传 `event_values={entryNodeId: payload}`。子调用及后台任务复制 componentGraph、componentInputs、componentLease、componentEvent、stageObject 并保留 componentParent。

列表使用局部 `ComponentValue` 通道，不扩大持久化作品变量或全局 BlueprintValue。输入入口校验数值范围、enum/color、list itemType/maxItems、素材种类、变量类型/只读状态、同页/非重复行/对象根/targetKind；optional 事件载荷类型不匹配时采用字段默认／留空，required 继续报错。

## 脚本事务与能力边界

所有脚本编译入口传 `version: graph.script.version`，不把第一版 API 暗中放进第二版路径。脚本 AST 由独立解释器模块维护，组件运行时负责宿主与事件派发。

脚本 journal 为 writes / variableWrites / stateWrites / messages，全部 prepare 后一次提交；Python setter 异常恢复内存状态、消息、变量、属性和动画。通知与持久化失败独立记录，不重放已提交事务；persistent pending 保留供重试。

事务内蓝图调用使用 `evaluateComponentBlueprintTransaction(project,id,args,transaction)` 与 `vn_component_call_transaction(id,args,transaction)`，不调用会立即提交的普通执行器。第一版脚本被第二版组件调用时仍检查原对象能力；共享页面变量在有效或失效第二版上下文均拒绝，调用局部状态保持可用。

## 回归用例与对白回退

- `tests/component-v2-state.test.ts`：实例隔离、时钟暂停、FIFO 消息与状态原子提交。
- `tests/component-v2-preview.test.ts`：真实关闭路线、outputs、取消默认及关闭期间等待拒绝。
- `tests/component-v2-runtime.test.ts`：生产模块组合，覆盖自定义关闭／cleanup token、接口重入与隔离、原生排队导航／父关闭／context／clear、确认退场、小游戏完成、能力拒绝、同步变量、动画时钟归属、玩家输入上下文及逐句回退快照。

Python 对照通过 `-I -B -` 内存 stdin 执行，不生成临时 Python 文件。测试直接载入生产 task、state、page/interface/native/confirmation/property/control 模块；舞台用例也使用生产 task 活性函数。执行结果统一记录在本轮验收文档中。

普通对白回退恢复的是 say 语句之前的 store；`retain_after_load` 只处理读档，不能保留交互中创建的实例。因此每次真实台词访问在 soft checkpoint 前建立独立 `NoRollback` 容器，在正常交互完成前保存本句组件快照。快照只包含本页实例、接口、页面状态、覆盖值、消息、时钟以及所属续执行任务；从本页状态和任务参数有界追踪已完成任务句柄，保留其结果。变量仅收集本实例实际解析、获准写入且非跨周目的变量，不复制整个 store。

回退开始时按台词与 context 身份恢复原 token、状态、剩余计时及相关任务；正常循环再次进入同一句建立新容器，读档已有活实例不会被覆盖。异常退出和回退展开不会生成新快照，也不会重复关闭事件。界面重绘保留的上一句只承担视觉显示，其原生 session 标记 `retained`，不创建或按需派发第二版组件；第一版脚本仍沿用原路径。
