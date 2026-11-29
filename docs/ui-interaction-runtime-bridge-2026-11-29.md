# 交互运行时接线

持久工程数据见[格式 25 公共契约](ui-interaction-stacks-contract-2026-11-29.md)。下列为 Ren’Py 编译器、步骤与原生宿主共享的 Python 接口；句柄是纯字符串，弹窗不接收用户按钮回调。

| 接口 | 语义 |
| --- | --- |
| `vn_ui_dialog_begin(page_id, inputs, task=None)` | 严格验证目标与纯数据输入，为本次顶层模态交互建立独立句柄。没有 `message` 的自定义弹窗不注入该字段。 |
| `vn_ui_dialog_result(handle, consume=False)` | 等待中返回 `None`；完成返回 `{actionId,reason,outputs}`。强制关闭不能放行，不读取同模板另一次结果。 |
| `vn_ui_dialog_finish(page_id, action_id, outputs=None, task=None)` | 仅对调用者拥有的页面实例发出数据关闭请求。声明的角色决定完成/取消；`closeRequested` 可等待或否决。 |
| `vn_ui_click_plan_begin(plan_id, inputs=None, task=None, component_id=None, row=None)` | 返回本次步骤执行的句柄。由已解析的页面/按钮租约和纯数据运行记录推进，同一页面按钮等待期间拒绝重入。 |
| `vn_ui_click_plan_result(handle, consume=False)` | 活动中返回 `None`，结束返回 `{status:'completed'或'aborted',reason,outputs}`。 |
| `vn_ui_interaction_wait(kind, handle)` | 仅脚本标签可调用；`kind` 为 `dialog` 或 `plan`，等待并取得完成字典，不重发请求。后台任务应轮询相应 `*_result` 而非嵌套 `ui.interact()`。 |

`screens.ts` 只在使用新能力时拼入交互运行时。原生三参 `Confirm`、`confirmMessage` 及旧按钮保持独立适配；业务步骤不沿用旧 SDK `yes_action/no_action` 传值。可复用模块与蓝图调用须由既有编译器及持久任务执行，不能把工程字段当成 Python 表达式执行。

蓝图编译分工需将 `clickPlans[].steps`（含分支）引用的 `blueprint` 和 `module` 图及普通函数依赖纳入 `createBlueprintAsyncProgram` 的 `selected`。步骤宿主借用已编译的 `vn_bp_async_graphs/steps`，对普通函数自入口、动作模块自声明 `eventId` 对应的入口起帧，输出复用 `vn_bp_async_result`。脚本实现的动作模块需让该图的 `__script` 执行函数显式调用 `vn_component_script_execute`（`vn_bp_task` 注入挂载和租约、原子事务照旧），将脚本返回的类型化结果映射到原输出 ID；不能绕开组件限制或改作普通全局脚本。系统路由与步骤求值均调用[动态值运行时接口](ui-value-runtime-bridge-2026-11-29.md)。

运行时源码在 `src/runtime/ui-data-dialog-runtime.ts`、`ui-click-steps-runtime.ts`、`screens.ts` 与既有三个页面／确认宿主，`component-v2-runtime.ts` 的轮询仅对活动的 `clickInvocation` 保留实例，调用期不注册无关定时器。源页、按钮及祖先代次、后台句柄、工程流程、页面实例与运行上下文重新核对；计划指纹变化直接中止。系统存档上下文固定只读，系统触发条件失败不等于 false 放行。

系统提示与数据参数分开：只有声明为 `string` 的 `message` 才能自动接收系统文案，显式提供的空串也优先。非文字同名端口取自己的类型化实参或默认值；缺少必填值就不打开，不执行系统动作。受限脚本动作模块在提交前检查所有输出，并在事务最后重新核对原页、原按钮和当前后台任务。合法的布尔 `false` 提交本模块写入并停止后续步骤；无效结果、失效租约都不提交。动作模块不能通过常驻组件、旧版脚本或舞台挂载直接派发。

步骤宿主必须读编译器在 `vn_bp_async_graphs[graphId].entry` 登记的入口。Ren’Py 会按 `.rpy` 文件改写 `__script` 这样的私有名字，不能在 `screens.rpy` 中用同名字符串查询 `story.rpy` 的步骤表。事件的 `self` 是数据键，使用字典字面量传递，不能给 Ren’Py 回退字典的构造器传 `self=` 关键字。

`tests/ui-click-steps-host-runtime.test.ts` 的七项回归含同一份工程契约的 TS／生成 Python 对照、回退字典与跨文件入口下的蓝图→脚本→弹窗，以及提交前租约失效。[宿主结果](../artifacts/page-settings-and-ui-presets-2026-11-29/validation/interaction-host-revertable-01.log)。`scripts/verify-ui-interaction-stacks-runtime.ts` 使用隔离的 8.5.3 游戏；其中回单用例还会在完成事务准备、尚未提交时关闭原页，单独记录计划、子任务及写入次数。实机是否通过以相应运行的 `report.json` 为准。
