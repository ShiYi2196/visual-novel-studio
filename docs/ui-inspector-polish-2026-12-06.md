# 界面属性栏整理（2026-12-06）

已完成实现、类型检查、相关回归、开发构建与真实 Electron 验收。总记录：[final-audit.json](../artifacts/ui-inspector-polish-2026-12-06/final-audit.json)，状态为 `passed-with-cleanup-exception`。开发版已构建，安装版未更新。

本轮只调整界面工作区的属性栏及其共用的停靠容器：保留对象与组件边界，多组件可以同时展开；基础布局默认展开，常用旋转与缩放直接可调；复杂设置仍按需展开。减少嵌套边框和重复摘要，保留字段动态来源、撤销、搜索和组件定义定位。

属性栏支持收起与展开，记住本机布局。收起不卸载已挂载表单，各字段仍沿用原有的失焦提交或取消规则；收起操作本身不改变工程、运行时或工程格式，交换面板位置时仍能恢复。页面设置与对象属性保持两个明确范围。

## 使用与实际效果

在「界面 → 设计」选中对象，右侧「位置与大小」默认展开，位置、尺寸、旋转与缩放直接编辑。「参照点与层级」保留复杂设置；文字、图像、点击交互仍属于各自组件，可同时展开。组件列表上方保留一个「添加组件」入口，锁定和停用提示继续显示。

属性栏标题右侧箭头收起整栏，画布随之增大；展开恢复宽度、搜索和已经挂载的字段。收起状态只进入本机编辑器偏好，不进入作品；拖动标题交换位置后，展开入口跟随属性面板。搜索仅临时展开匹配组，清空后恢复原有展开状态。

![最终深色窗口](../artifacts/ui-inspector-polish-2026-12-06/editor/run-I29ZK7/inspector/08-final-dark-layout.png)

[浅色窗口](../artifacts/ui-inspector-polish-2026-12-06/editor/run-I29ZK7/inspector/09-final-light-layout.png) · [收起效果](../artifacts/ui-inspector-polish-2026-12-06/editor/run-I29ZK7/inspector/04-collapsed-canvas.png) · [199px窄栏](../artifacts/ui-inspector-polish-2026-12-06/editor/run-I29ZK7/inspector/05-codexDark-199-layout.png)

## 验收

| 检查 | 实际结果 | 证据 |
| --- | --- | --- |
| 类型检查 | 通过 | [typecheck-01.log](../artifacts/ui-inspector-polish-2026-12-06/validation/typecheck-01.log) |
| 相关回归 | 90/90，0失败、0跳过 | [focused-01.log](../artifacts/ui-inspector-polish-2026-12-06/validation/focused-01.log) |
| 开发构建 | 通过，含最终 TypeScript 检查 | [build-01.log](../artifacts/ui-inspector-polish-2026-12-06/validation/build-01.log) |
| 真实 Electron | 8项检查通过，渲染错误为0 | [report.json](../artifacts/ui-inspector-polish-2026-12-06/editor/run-I29ZK7/inspector/report.json) |
| 截图目检 | 12张全部逐张查看通过 | [visual-review.json](../artifacts/ui-inspector-polish-2026-12-06/validation/visual-review.json) |

覆盖四方向停靠的纯布局回归、偏好损坏恢复、原宽度与换位保留、搜索及动态属性来源、组件独立展开、字段修改/撤销/重做、页面设置切换、实际拖动换位、保存重开。深浅主题属性内容宽度均为199px，滚动宽度同为199px，没有横向溢出；长添加菜单的首末项均验证可达。收起时校验字段DOM身份未变，工程数据未变。

最终3440份输入与182份构建产物指纹和实际验收构建一致；98份游戏运行时代码、6份真实作品及模板主文件的指纹与本轮修改前基线一致。本轮未重复全量单测或 Ren’Py 实机：变更范围为作者属性栏、停靠展示和本机布局偏好，不改变游戏执行、存档或工程格式。构建保留既有依赖注释与大块体积警告。

## 清理与边界

隔离工程、profile和窗口缓存所在的 `editor/run-I29ZK7/inspector/scratch` 已由验收脚本清理，并独立核对不存在。两次 Electron 主进程均正常退出，未使用强制退出；本轮活动验证进程为0。

自动审批拒绝了精确删除 `E:/Project/Visual Novel Studio/editor/artifacts/ui-inspector-polish-2026-12-06/check-temp`，原因为 `blocked by policy`，命令未执行。该目录保留并登记为禁止再访问、探测、复用、重试或经其他工具/父目录绕过的清理例外；未声称所有临时产物均已删除。详见 [cleanup-final.json](../artifacts/ui-inspector-polish-2026-12-06/validation/cleanup-final.json)。日志、报告、指纹与截图保留供复核。
