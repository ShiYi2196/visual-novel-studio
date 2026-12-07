# 模板无法编辑：诊断记录（2026-12-05）

状态：**这是一份早期诊断记录，后续已经确认界面误锁原因，见[界面编辑修复](template-ui-editing-2026-12-05.md)。** 当时未复现，不代表故障不存在：先编辑文本，再测试本来就能编辑的名称，没有覆盖刚打开、剧本仍未同步时被禁用的创建和层级入口。本记录对应的阶段没有修改产品代码或用户数据。

读取当前哀鸿模板及其声明的素材、资源目录所有权记录，在新建的隔离目录中复制414个文件。后端模板列表、打开、修改名称、保存和重开成功；复制来源文件的SHA-256在诊断结束时全部一致。实际模板主文件SHA-256复核为`796624d9108c29fbefca50c0c79814ca40b5dd322a49683f98eae734f8b0ca84`，没有恢复稿，源主文件未变。

再用现有开发构建启动独立Electron，运行四项操作：

- 从模板库打开实际哀鸿副本，进入模板编辑模式。
- 在剧本文本末尾输入注释并保存。
- 修改标题页“开始游戏”对象名称并保存。
- 返回模板库后重开，修改仍存在。

四项通过，三张截图逐张目检，渲染错误为空，独立Electron正常退出0。构建指纹记录在根报告中。本轮只有诊断脚本与记录，没有产品修改，因此没有重新编译、跑全量单测或Ren’Py；之前的绿色结果不作为本次故障已修好的证据。

证据：[后端诊断](../artifacts/template-editing-2026-12-05/diagnosis.json) · [Electron报告](../artifacts/template-editing-2026-12-05/editor/run-tmGi8s/report.json) · [截图目检](../artifacts/template-editing-2026-12-05/visual-review.json)。

现场观察工具两次均返回`codex app-server exited before returning response 1`，未能看到用户当前窗口。这是观察工具失败，不能当作编辑器报错。用户随后补充“界面没法编辑”，后续使用实际模板新副本保留未同步文本，确认了`UiEditor`错误合并禁用条件；没有重写模板或全局移除编辑保护。

清理：桌面验收scratch已自动移除并复核，自有活动验收进程0。以下两处已核对为本轮普通目录，但精确递归删除被自动审批`blocked by policy`拒绝，命令未执行：

- `E:\Project\Visual Novel Studio\editor\artifacts\template-editing-2026-12-05\replica`
- `E:\Project\Visual Novel Studio\editor\artifacts\template-editing-2026-12-05\check-temp`

禁止进入、枚举、存在性探测、复用、重试、换工具或删除父级绕过；不得再运行本轮诊断脚本。保留报告、图像和日志。[清理记录](../artifacts/template-editing-2026-12-05/cleanup-final.json)。
