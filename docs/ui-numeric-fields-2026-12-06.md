# 界面数值参数框

本轮已完成。参考用户提供的参数框截图，将轴名、数值与单位合在同一边框内，保留锚点面板及已有组件分组。范围包括对象位置尺寸、旋转缩放、组件自定义区域、图像比例、不透明度、字号及共用外观数值字段。最终审计为 [passed-with-cleanup-exception](../artifacts/ui-numeric-fields-2026-12-06/final-audit.json)。开发版已构建，安装版未更新。

保留原有百分比／像素换算与存储、标签拖动、键盘输入、撤销、Esc 取消、右键动态来源和来源标记。不增加空对象或纯点击组件的显示与透明度设置，不修改工程格式及运行时。

普通宽度下位置尺寸使用两列 X/Y/W/H，旋转及缩放分行；199px 属性栏按可用宽度换行，不挤压单位和数字。绑定参数时仍显示来源徽标；打开来源与叠加编辑器占满可用宽度。数值框复用 `Field` 与 `NumberInput`，没有复制事务、输入或关联逻辑。

![最终开发版实际截图的属性栏裁剪](../artifacts/ui-numeric-fields-2026-12-06/preview-fields.png)

## 验证

先完成实现与验收脚本，再统一运行检查。最终结果如下：

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 类型检查 | 通过 | [typecheck-02](../artifacts/ui-numeric-fields-2026-12-06/validation/typecheck-02-exit.json) |
| 相关回归 | 62项通过，0失败、0跳过 | [focused-01](../artifacts/ui-numeric-fields-2026-12-06/validation/focused-01.log) |
| 开发构建 | build-01通过，含tsc | [build-01](../artifacts/ui-numeric-fields-2026-12-06/validation/build-01-exit.json) |
| 真实Electron | 7项检查，15张截图，渲染错误0 | [最终报告](../artifacts/ui-numeric-fields-2026-12-06/editor/run-dTWvZI/numeric/report.json) |
| 逐图目检 | 最终15张均通过 | [视觉记录](../artifacts/ui-numeric-fields-2026-12-06/validation/visual-review.json) |

实际操作覆盖像素／百分比切换不改工程、标签拖动及Esc取消、单步撤销重做、负数和小数输入、改锚点保留画面位置、鼠标右键及Shift+F10关联菜单、不透明度0与上限约束、图像倍率1和独立区域、兄弟组件保持不变、动态来源整行展开、保存重开与深浅双主题。

基线在产品修改前记录。最终3442件输入中，构建后仅验收脚本补充定位与截图检查，产品源码一致；182件构建输出与实机使用文件指纹一致。98件运行时源码和6份真实作品／原及当前模板主文件未变。本轮是呈现层修改，未重跑全量单测与Ren’Py；相关回归中的布局TS/Python对照仍通过。构建保留原有Zod注解与包体积提示。

## 失败记录与边界

- editor-01：Windows 125%缩放使1px CSS边框的实际计算值为0.8px，脚本错误要求严格等于1；修正为检查可见细边框，仍要求输入自身无重复边框。
- editor-02：脚本在展开惰性分组前查找不透明度；改为通过真实分组标题打开，再检查字段。
- editor-03：7项操作通过，逐图检查发现两张长组件截图没有拍到窄栏底部不透明度。最终editor-04改拍实际滚动视口，并补齐不透明度和自定义区域的深浅截图。保留 [补拍记录](../artifacts/ui-numeric-fields-2026-12-06/validation/visual-editor-03.json)。

没有为这三个验收问题改动产品行为或放宽数值／保存断言。未将截图中的布局示意当成新的透明度职责，不更改默认单位及图像倍率含义。

## 清理

四轮桌面验收的4个隔离scratch目录均已清理并核实不存在，6次Electron主进程均正常退出，无强制退出或残留自有验收进程。报告、截图和失败证据保留。

唯一例外：`E:/Project/Visual Novel Studio/editor/artifacts/ui-numeric-fields-2026-12-06/check-temp` 的精确删除被自动审批以 `blocked by policy` 拒绝，命令未执行。拒绝后不得访问、探测、枚举、复用、重试或经其他工具/父目录绕过，详见 [清理记录](../artifacts/ui-numeric-fields-2026-12-06/validation/cleanup-final.json)。
