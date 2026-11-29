# 交互蓝图接线协议

执行、存储及租约遵循[格式 25 公共契约](ui-interaction-stacks-contract-2026-11-29.md)和[运行时接口](ui-interaction-runtime-bridge-2026-11-29.md)。此页是实现分工，不是验收结论。

- `openDataDialog`：静态 `properties.pageId`，`exec_in`、页面 `arg_<id>` 输入；`exec_out`、`actionId`、`reason`、页面 `out_<id>` 输出。不给自定义页面注入确认文案或布尔结果。
- `finishDataDialog`：静态 `properties.pageId/actionId`，`exec_in`、可选 `out_<id>` 输入与 `exec_out`；提交关闭请求，不直接触发调用者。
- `runClickPlan`：静态 `properties.planId`，执行、计划类型化入参、完成 `exec_out`、中止 `aborted` 和类型化结果。仅可调用公开预设。列表常量保留在专用计划端口定义里，不拷入通用蓝图属性。
- 蓝图接线分工负责上述节点的卡片、检查器、编译、后台等待和分析；弹窗与步骤分工分别实现类型化宿主及计划执行。脚本标签必须先存调用句柄，再在另一条语句等待；后台帧只轮询原句柄，不能重新发起请求。预演和共享引用分工使用相同节点名和连接点。
- 转换产生标准操作、条件/多路分支与真实数据线。`runClickPlan` 用于子预设调用，以及只包含一个特殊操作或一处动态表达式的预设；不把整个堆栈藏进一个节点。选中调用节点后可「编辑预设内容…」，修改步骤参数或返回值的来源与修改器，可仅为此节点另存副本，也可确认更新共享调用。扩展预设只能另存；取消不落盘。预览上下文不写入作品，不改变实际调用者。无需扩大 `BlueprintValue`。

跨分工接线：蓝图工作区的定义入口是 `UiBehaviorDefinitionFields`；受限脚本编辑器已有 `UiActionModuleFields`，蓝图编辑器不另挂第二份。动作模块使用 `uiActionModuleEntry` 选择的事件（指定事件优先，否则 click / 首事件）。动作模块的临时挂载不在静态绑定表：组件轮询必须仅对由活跃步骤执行持有、仍有原页与按钮租约的临时挂载维持活性，不给它注册常驻定时器；普通未知挂载仍失效。执行前应检查所选事件的后台 `definition.problem`。`uiPageClosedOperations` 与 `componentClosingOperations` 的 TS/Python 共享列表应包括三个新操作，关闭最终通知不能启动新工作。统一原生验收应让模块跨过至少一次组件轮询再验证输出。
