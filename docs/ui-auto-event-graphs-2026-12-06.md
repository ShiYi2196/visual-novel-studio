# 页面事件图自动提供

用户要求取消界面事件图的手动创建，并让对象行为更容易添加、定位和调整。

页面打开事件图时直接提供可编辑画布及「页面显示时」入口。空图仅存在于该页面的编辑会话；浏览、选择、移动视口不产生工程修改。首次改图与建立资源属于同一历史事务，撤销一起回退。编辑页面输入或状态不会顺带创建无用图。

复用「对象 → 组件 → 事件」目录，常用事件与已经使用的事件直接显示，其他触发时机收进「更多事件」。按钮的「＋ 添加」创建并聚焦事件，已有事件显示「定位 →」。单图页面顶部直接显示名称；旧多图仍保留选择器，继承／共用图和参数关联图不合并、不迁移。扩展编辑权限继续经过原有事务检查。

数据格式及游戏运行解释器保持原样。此轮仅调整作者端事件图的提供与编辑方式，不自动给每个对象创建事件，也不将旧按钮动作批量转换。

实现及验证已完成。开发版已构建，安装版未更新。入口为「界面 → 事件图 → 我的界面 → 对象」，选择对象后在右栏组件中添加或定位事件。

## 验证

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 类型检查 | 通过 | [typecheck-01.log](../artifacts/ui-auto-event-graphs-2026-12-06/validation/typecheck-01.log) |
| 相关回归 | 87/87通过，0失败、0跳过 | [focused-01.log](../artifacts/ui-auto-event-graphs-2026-12-06/validation/focused-01.log) |
| 开发构建 | build-01通过，含最终产品代码的tsc | [build-01.log](../artifacts/ui-auto-event-graphs-2026-12-06/validation/build-01.log) |
| Electron | 7检查通过，无renderer/console错误 | [桌面报告](../artifacts/ui-auto-event-graphs-2026-12-06/editor/run-X3TQc9/events/report.json) |
| 截图目检 | Codex逐张查看8图通过，含深浅主题199px栏 | [逐图记录](../artifacts/ui-auto-event-graphs-2026-12-06/validation/visual-review.json) |

真实桌面操作覆盖：空图往返无未保存状态、第一次添加事件与图一起撤销／重做、重复定位不复制节点、自动接线后点击隐藏文字、真实鼠标拖入对象、旧多图选择、更多事件与窄栏、保存重开。单位回归额外覆盖页面数据编辑不产生空图、真正引用保留目标、继承方案隔离、参数关联图保留、权限拒绝与数量上限。

首次桌面尝试在已成功接线后失败，原因是验收脚本使用了旧「属性值」字段名，当前真实字段名为「显示」。仅修正定位器，未修改产品或断言标准；保留[失败报告](../artifacts/ui-auto-event-graphs-2026-12-06/editor/run-2vl4DV/events/report.json)。第二轮完整通过。

本轮没有重跑全仓单测与Ren’Py实机：执行协议、数据格式和98个运行时源码文件未改变，相关测试覆盖原有编译与预演约定，真实Electron验证新生成逻辑的操作与预览。构建保留既有Zod注释和大chunk警告。

## 来源和清理

[最终审计](../artifacts/ui-auto-event-graphs-2026-12-06/final-audit.json)核对3445个输入、181个构建产物。最终产品代码与build-01一致，唯一构建后源码差异为上述验收脚本定位器修正。基线快照取得于实现完成后、统一验证前；6份真实作品及原／当前哀鸿、饿殍模板主文件在验证期间未变。

两轮桌面验收的2个scratch目录已清理并核对不存在；3条Electron主进程记录均正常退出0，无强制退出，自有验收进程0。日志、报告和截图保留。

精确删除 `E:/Project/Visual Novel Studio/editor/artifacts/ui-auto-event-graphs-2026-12-06/check-temp` 被自动审批以 `blocked by policy` 拒绝，命令未执行。该目录作为清理例外保留，禁止后续访问、探测、枚举、复用、重试或经其他工具／父目录绕过，详见[清理记录](../artifacts/ui-auto-event-graphs-2026-12-06/validation/cleanup-final.json)。
