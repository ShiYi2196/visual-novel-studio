# 格式 25 动态来源运行时接线

`ui-value-stack-runtime.ts` 由 `createUiPropertyControlRuntime` 按需拼入。Python `vn_ui_value_stack(stack, context=None)` 严格求值，失败抛出 `VnUiValueStackError`；`vn_ui_value_stack_inputs(stacks, context=None)` 一次解析整份实参映射。属性另有诊断和设计值回退，步骤／弹窗／系统路由不能捕获后冒充成功。

上下文为关键字字典：`owner` 是 `vn_ui_interface_key(task)` 的精确实例键（不得由步骤按页面 ID 重新找顶层），`row` 是已捕捉的当行数据，`step_outputs` 是 `{step_id: {output_id: value}}`，`plan_inputs`、`system` 分别是本次调用输入及系统上下文，`design` 只供属性，`parameter_values`、`preference_values` 只供尚未提交的批量候选。`vn_ui_value_stack_task_context(task, **values)` 按任务构造该字典。函数不在调用间保留上下文。

屏幕编译应在当前页面使用 `vn_ui_value_stack_screen_get(page_id, session)` 把真实 `_vn_session`／确认会话传给布局测量和各属性读取。启用通用动画预设时沿用 `vn_ui_preset_screen_get` 并使用同一个实例键：先求有效底值，再叠加预设。需要间接读属性的 `vn_ui_font`、`vn_ui_font_size`、`vn_ui_outlines`、`vn_ui_skin`、`vn_ui_appearance`、`vn_ui_bound_display`、`vn_ui_state_colors`、`vn_ui_layer_order`、`vn_ui_ancestor_enabled` 也接受 `get`。没有新能力时保持旧屏幕路径。

运行时第二层接线涉及 `ui-control-runtime.ts` 的范围及当前值、`ui-property-batch-runtime.ts` 的候选值和 `ui-repeat-runtime.ts` 的重复行作用域。重复行布局必须按当前记录测量，不能仅按可见组件组合复用含行来源的布局／文字样式。屏幕中的 `vn_ui_repeat_begin` 可传 `get=_vn_display_get`，重复行的 `vn_ui_repeat_begin` 不保存 getter 或原生行对象。

滑条、文字输入、选项和其事件在绘制时捕获纯数据键及组件租约，回调只有在原实例仍有效、可交互且未请求关闭时才更新控件或派发事件。玩家设置的单项写入和联合重置也使用候选值验证；关闭手势的布局建议以 `vn_ui_preset_screen_get` 优先，未启用预设时以 `vn_ui_value_stack_screen_get` 测量同一实例。
