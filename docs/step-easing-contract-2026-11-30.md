# 瞬切缓动：格式 26 接线契约

- 存储标识 `step`，中文为「瞬切」。关键帧上的曲线声明**到达该帧**的方式。若上一帧值为 2、此帧值为 8，则在 `[上一帧时间, 此帧时间)` 保持 2，在此帧时刻变为 8。同一时刻的零时长演出帧按既有数组次序立即应用；没有为瞬切额外插入或生成关键帧。倒放与往返仍在同一条正向曲线上取样。
- 无显式起始帧时沿用各宿主本身的起始值：控件属性和页面多对象轨道从当前属性开始，界面预设从相对中性值开始，角色姿态从当前姿态开始；视觉属性曲线首帧前仍沿用其首帧。不会因切换曲线改写设计值、预设基准或保存的数据。
- `src/core/animation-easing.ts` 导出 `animationEasingIds`、`visualEasingIds`、`animationEasingLabels`、`animationProgress`、`stepProgress`。界面预览和编排仍使用既有 `uiAnimationEasings` / `uiAnimationValue`。视觉曲线额外保留 `outquad`；小游戏舞台、逐字动画原有的曲线及编号不改，`step` 在文字着色器编号为 7。
- Ren'Py 8.5.3 的 `renpy.atl.pause`（`_warper.pause`）在 `t < 1` 返回 0，到终点返回 1。静态 ATL 使用 `warp _warper.pause <秒数> <各目标属性>`；蓝图镜头也返回这个函数。不能写成字面 `pause 0`，因为 `config.atl_one_frame` 可使它强制停一帧。Python 主动采样遵循同一规则。
- `src/core/step-easing-format.ts` 的 `usesStepEasing(project, before?)` 只检查结构化内容，不读取 `scriptText`。无 `before` 作完整校验，带 `before` 只检查改变的不可变数据分区。包含文字演出预设、嵌套视觉、粒子、入场/入场后偏移、打包的演出、页面轨道、作者预设、预制体基准和扩展恢复副本。原文独有的瞬切沿用格式 19 的保存顺序：先允许读取旧格式，再由 `withStoredTextFormat` 调用 `storedTextUsesStepEasing(source)` 升版。普通台词、素材名和普通蓝图值不会因字面内容 `step` 升版。
- 舞台对象缓动引脚和封装演出可识别直接连入的蓝图常量及公开输入默认值；视觉组合参数按实际转发目标判定。`step` 作为对象正文或未接线常量时不升版，不为判定格式执行蓝图。
