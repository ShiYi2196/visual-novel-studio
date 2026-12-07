# 对象根「位置与大小」整卡来源

- 旧直连仍为 `component.transformInput = { pageId, parameterId }`（格式 22）；新形态为 `{ stack: UiValueStack }`，二者互斥。`stack.version` 为 `1`，`stack.type` 必须为 `uiTransform`，修改器只接受 `kind: 'transform'`，沿用 `offset / scale / override` 的格式 25 通用算法及禁用、顺序规则。不会另设字段级堆栈或更改变量类型。
- `src/core/ui-transform-binding.ts` 的 `setUiTransformInput(project, pageId, componentId, binding?)` 是草稿写入口；`uiTransformInputStack(binding?)` 返回可供整卡编辑的堆栈。作者提交无修改器的本页输入时沿用旧直连，选择设计值或空变换且无修改器等同解除。已保存但临时禁用的修改器保留，以便作者重新启用。查看或取消编辑不会写工程。
- `uiTransformDesignValue(project, component)` 取对象根完整设计变换；`readUiTransformInput(project, pageId, component, context?)` 返回稀疏 `UiTransform`，缺项不覆盖，错误抛出。`context` 省略时使用设计样例；传入实际 `UiValueSourceContext` 时只读其中指定的页面实例和行。`design` 叶始终指该根的设计值，不得从已投影的结果或运行时覆盖反推。单属性来源与实例/动画覆盖仍先于整卡。任一启用修改器结果无效则整卡不应用，不取部分字段。
- 游戏运行时使用同一纯数据形态与格式 25 求值器；整卡得到的 `rotation` 对应属性 `layoutRotation`。基础来源是稀疏变换时，修改器按现行通用规则计算：缺项作偏移时以 `0` 为基数、作乘法时以 `1` 为基数；若要以对象全套设计值为基数，请选「设计值」。未被来源或修改器触及的字段退回目标原有值。
- 格式 26 检测条件仅是持久化组件的 `transformInput.stack`，不命中旧直连或未关联对象。覆盖当前页、方案、预制体、实例更新基准与扩展安装/恢复基准；`project-format.ts` 的版本入口由整合分工维护。
- 修改只接受独立对象根，且目标与祖先均未锁定。提交前分别校验条件的两个分支；仅运行时才提供的必填页面输入可以保留，已知类型、作用域或取值范围无效则拒绝整个编辑，不创建派生方案覆盖。页面端口、页面状态与作品参数按声明归属登记引用；复制或放置预制体不能把其他页面的同名端口当成本页端口。
- 核心回归入口为 `tests/ui-transform-stack.test.ts`，覆盖仅按需升版、编辑失败不写入、两个页面实例、子树绘制和命中、逐行数据、引用保护及复制、预制体与扩展重映射。本分工未单独编译或运行；随统一验收检查。
