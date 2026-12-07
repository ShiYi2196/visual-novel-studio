# 位置参照与字段重置

已完成，最终证据见 [审计记录](../artifacts/ui-anchor-alignment-2026-12-06/final-audit.json)。开发版已构建，安装版未更新。

按用户反馈，移除九宫格上方的「位置参照／左上」及说明按钮；普通宽度下九宫格与右侧 X、Y、W、H 两行参数上下对齐。九个位置点保留选中态、悬停名称与无障碍标签，选择时仍保持画面位置。

继续使用 [数值参数框](ui-numeric-fields-2026-12-06.md) 的输入、拖动、撤销与动态来源。199px 窄栏纵向排列；参数关联展开时保留完整可用宽度。此次仅改作者端呈现，不改工程数据、格式或游戏运行时。

根据后续反馈，将数值属性的恢复按钮移入数值框末尾，取消缩放字段下面单独的一行图标。参考 [UE Details 的属性恢复箭头](https://dev.epicgames.com/documentation/en-us/unreal-engine/level-editor-details-panel-in-unreal-engine) 及 [Unity 按属性管理覆盖值](https://docs.unity.cn/Manual/EditingPrefabViaInstance.html) 的职责边界，采用属性旁的低强调回退箭头。只有本地可清除覆盖值时出现，关联参数的字段保持原来的来源界面。恢复后焦点回到输入框，支持键盘操作和撤销；恢复含义保持原有设计默认值／页面继承，不套用其他引擎的数据规则。

## 验证

![深色实际参数栏](../artifacts/ui-anchor-alignment-2026-12-06/editor/run-IAIprP/numeric/08-codexDark-alignment.png)

实现与验收脚本齐备后统一检查。最终 build-02 包含类型检查，通过；[62项相关回归](../artifacts/ui-anchor-alignment-2026-12-06/validation/focused-02.log) 全部通过，0失败、0跳过。[真实 Electron](../artifacts/ui-anchor-alignment-2026-12-06/editor/run-IAIprP/numeric/report.json) 8项检查通过、渲染错误0，[19张截图逐图目检通过](../artifacts/ui-anchor-alignment-2026-12-06/validation/visual-review.json)。

覆盖九个参照点逐一切换且保持画面位置、九宫格与两行参数边缘一致、鼠标与键盘单字段恢复、恢复后焦点回输入框及Esc不撤回重置、撤销重做、无覆盖值时箭头消失、绑定字段无重置箭头、标签拖动、深浅双主题199px窄栏、来源编辑器完整展开、保存重开。实测普通宽度九宫格和两行参数均为67 CSS px高、上下坐标相同。

最初 build-01 / editor-01 已验证位置参照对齐；其后用户追加重置按钮优化，因此以 build-02 / editor-02 为最终结果，不将两次通过累加为独立覆盖。

3442件输入、181件输出在最终构建与验收后指纹完全一致；98件运行时文件和6份真实作品／原及当前模板主文件未变。此次呈现层修改未重跑全量单测或Ren’Py，已有相关回归中的TS/Python布局对照通过。保留原有构建包体积和Zod注解提示。

基线在位置参照实现完成后、验证开始前记录；重置按钮为后续追加范围。它用于核对验证期间及追加修改的范围和受保护文件一致性，不冒充全轮修改前基线。

## 清理

两轮桌面验收的2个scratch隔离目录均已清理并核实不存在，4次Electron主进程正常退出，自有验收进程0。报告与截图保留。

`E:/Project/Visual Novel Studio/editor/artifacts/ui-anchor-alignment-2026-12-06/check-temp` 的精确删除被自动审批以 `blocked by policy` 拒绝，命令未执行。拒绝后不访问、探测、枚举、复用、重试或经其他工具／父目录绕过；见 [清理记录](../artifacts/ui-anchor-alignment-2026-12-06/validation/cleanup-final.json)。
