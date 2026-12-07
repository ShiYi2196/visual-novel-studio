# 实时预览与演出编辑分隔（2026-12-01）

实时预览和下方演出编辑之间新增水平分隔条。拖动中即时调整上下高度，画面保持原始宽高比并在可用区域内完整显示。下方参数内容独立滚动，不会随着拖动修改工程。

- 文本编辑、流程编辑和独立本句演出工作区分别记住本机比例，重开后恢复。
- 双击或按 Home 恢复默认；分隔条聚焦后，上下方向键每次调整 2 个百分点。
- 拖动中按 Esc、窗口失焦或指针取消时恢复原比例；只在松手后保存偏好。
- 正常高度下，预览至少 200 CSS 像素、演出编辑至少 150 CSS 像素；窗口不足时按比例缩小最小高度，不把任一栏挤为零。
- 普通实时预览下方仍不展开本句时间轴，本句演出保留独立工作区。独立时间轴播放器沿用其现有布局。

实现复用 `usePanelSplit` 的拖动取消和键盘交互。新 `usePreviewPerformanceSplit` 负责高度边界、可用尺寸观察及本机偏好；`StoryPreview` 与 `StoryFlowEditor` 接入。未改作品数据、播放时钟、核心采样、Ren’Py 运行时或工程格式。

## 验证

[最终证据](../artifacts/preview-performance-split-2026-12-01/final-audit.json)。`typecheck-01`、`build-01` 通过；开发入口 `index-D2KbWSvX.js`。已有共用分栏回归用例 1 项通过，真实 Electron 专项 6 项通过，四张截图全部目检：

1. 文本模式真实鼠标拖动，上方减少 90 像素、下方增加 90 像素，画面不裁切，工程仍已保存且无新增撤销。
2. Esc、失焦和 pointercancel 撤销未完成拖动；上下方向键、Home 和双击正常。
3. 正常关闭后重开记住比例；浅色 1060 × 640 窗口实测上区下限 200、下区下限 150 像素，无容器溢出。
4. 调整后仍可播放、暂停、定位进度、修改等待参数及撤销。
5. 独立本句工作区可以调整比例，局部 1 秒对应预览 5 秒，关闭重开保留比例；普通预览不出现本句时间轴。
6. 流程模式预览与属性独立调高，切回文本模式不覆盖其比例。

专项：[桌面报告](../artifacts/preview-performance-split-2026-12-01/editor/run-ClBYhK/split/report.json)。深色文本、浅色矮窗口、本句工作区及流程模式截图分别留存在同目录。两次 Electron 启动均正常退出 0，无 renderer error，隔离 `scratch` 已清除。

本轮仅编辑器布局变化，592 份 core/runtime 文件指纹未变，因此未重跑全量单测或 Ren’Py。构建包含类型检查，之后仅修正验收脚本的工作区选择器；受测产品与最终产物指纹一致。两份真实作品及哀鸿、永久饿殍模板主文件指纹均未变。开发版已构建，安装版未更新。

## 清理例外

`E:\Project\Visual Novel Studio\editor\artifacts\preview-performance-split-2026-12-01\check-temp` 的精确递归删除在启动前被自动审批 `blocked by policy` 拒绝，整条命令未执行。拒绝后不再进入、枚举、存在性探测、重试、换工具、删除父级绕过或复用该目录；不要再运行本轮 `validation/run-check.mjs`，因为它会复用该目录。测试工程／profile 已由专项清理，自有测试进程 0；不能声称全部临时产物已清。[清理记录](../artifacts/preview-performance-split-2026-12-01/validation/cleanup-final.json)。
