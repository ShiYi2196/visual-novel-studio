# 资源定位：打开磁盘原件，区分未保存内容

已完成开发版修复与验收；[最终审计](../artifacts/resource-location-2026-12-05/final-audit.json)状态为`passed-with-cleanup-exception`。安装版未更新。

用户提供的 `draft-workspaces/.../resource-snapshots/.../assets/对话历史.vnsui.json` 是资源临时快照。原实现要求当前内容、名称和文件夹与磁盘索引完全相同才定位原件，因此已有资源只要修改一点内容，也会被导向临时副本。本轮没有读写用户工程来推断该条具体快照的生成原因。

## 调整

- 资源已存在于本工程的保存索引：按稳定身份定位磁盘原件；编辑器有差异时注明“有未保存修改”。
- 未保存改名或移动：仍打开实际原件，同时显示“保存后位置”。正常保存后定位新位置，撤销／重做继续按当前已保存索引定位。
- 尚未发布的新资源：生成独立临时副本；已有工程位置时显示未来位置，不强制保存。
- 旧版索引1～5仍打开真实旧文件，不因定位操作重写或升级。未来路径表示下次正常保存的目标。
- 外部素材和共享扩展定位不变；已保存原件仍须通过原索引长度、摘要、普通路径和工程身份检查。未保存内容不能掩盖磁盘冲突。

## 验证结果

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 类型检查 | 通过；最终构建再次执行tsc | [typecheck-01](../artifacts/resource-location-2026-12-05/validation/typecheck-01.log) |
| 相关回归 | 78通过，0失败，0跳过 | [focused-01](../artifacts/resource-location-2026-12-05/validation/focused-01.log) |
| 开发构建 | build-01通过 | [构建日志](../artifacts/resource-location-2026-12-05/validation/build-01.log) |
| Electron | 7项通过，无渲染器错误 | [最终报告](../artifacts/resource-location-2026-12-05/editor/run-Yw1JfE/location/report.json) |
| 截图目检 | 最终6张逐张通过，含1052 CSS像素深浅主题 | [逐图记录](../artifacts/resource-location-2026-12-05/validation/visual-review.json) |

相关回归覆盖内容修改、改名、祖先目录改名、文件夹成员变动、新资源、旧索引1～5、异工程身份、外部改写、资源分享／导入和原有保存同步。没有用临时副本绕过原件摘要或路径检查。只查看已有资源时不创建snapshotRoot，不写主文件或自动恢复稿。

Electron在独立工程中操作真实右键菜单、剪贴板、文件夹／文件详情、保存、撤销／重做和重开。新建界面副本先定位临时文件，保存后切回真实工程文件。仅系统文件管理器最终打开动作被记录替代，未对Windows文件管理器本身作视觉验收。

初次桌面验收在保存后的异步定位刷新处失败：单元素严格断言在旧的两条路径尚未刷新时立即报错。失败截图已显示正确的新路径；调整为精确数组断言等待一条目标路径，没有修改产品或放宽目标值。[原始失败报告](../artifacts/resource-location-2026-12-05/editor/run-hz2vTj/location/report.json)保留。最终用例数不累计重跑。

3343项源码／脚本／测试输入、175项构建产物有指纹记录。构建后只改一份QA脚本的异步断言，最终产品和全部构建字节与桌面验收一致。六份真实作品／原及当前模板主文件指纹未变，95份游戏运行时源文件未改；本轮未重跑全量单测或Ren’Py。原用户提供的临时副本未删除、未覆盖。

## 清理边界

两次桌面运行的两个scratch目录已清并再次确认不存在，三条Electron主进程记录均正常退出0，自有活动验收进程为0。报告、截图、日志和指纹保留。

精确递归删除`E:\Project\Visual Novel Studio\editor\artifacts\resource-location-2026-12-05\check-temp`被自动审批`blocked by policy`拒绝，命令未执行。该目录保留；禁止进入、枚举、存在性探测、复用、重试、换工具或删除父级绕过，也不得再次运行本轮`validation/check.mjs`。[清理记录](../artifacts/resource-location-2026-12-05/validation/cleanup-final.json)。不能称所有临时产物已清。
