# 可读的资源文件名

问题：界面蓝图等逻辑资源的目录包含名称，但实际文件直接使用64位内容校验码。Windows文件管理器选中文件时难以辨认它对应哪个资源。

本轮方案：文件使用「资源名称--16位版本号.vnsui.json／vnsres.json」，保留名称清洗、同名资源独立目录和完整SHA-256校验。目录组织及资源身份不变。新保存使用资源存储协议3，读入兼容协议1、2；仅打开或定位旧工程不改写原文件，下一次明确保存后生成可读文件，旧正文继续供`.previous`恢复使用。未保存内容的独立定位副本沿用相同命名。

不修改作品内容格式、运行时、真实作品或模板；不批量重命名既有磁盘文件，不删除仍可能被备份引用的旧版本。校验码缩短仅用于文件名，文件内容仍用完整摘要核对；路径或内容冲突拒绝保存，不能覆盖其他文件。

已完成统一验收，使用独立证据根`artifacts/resource-file-names-2026-12-03`：

- 最终`build-01`包含类型检查通过；147项相关回归全部通过，覆盖各类型中文资源、特殊字符、同名隔离、旧协议定位及保存升级、previous恢复、路径和内容篡改拒绝、分享包及模板副本。
- 同构建Electron三项通过：八类资源实际定位、未保存内容不写主工程、明确保存及重开后的新名称。三张截图逐张目检，两个Electron进程正常退出0，未出现渲染错误。系统打开操作用接收器记录，实际目标文件逐个读回，不宣称拍摄了Windows文件管理器。
- 最终3232份输入、164份构建产物与验收一致；四份受保护作品／模板主文件与本轮基线相同。产品改动只有桌面资源存储模块，runtime未改；本轮未重复全量单测或Ren’Py验收。开发版已构建，安装版未更新。
- 首轮检查发现保存定位分支缺局部变量，以及旧协议夹具未先经过普通保存规范化；已修正并完整重跑147项与构建，失败日志保留。

[最终审计](../artifacts/resource-file-names-2026-12-03/final-audit.json) · [实际文件名及桌面报告](../artifacts/resource-file-names-2026-12-03/editor/run-6aCi8i/resource-storage/report.json) · [截图目检](../artifacts/resource-file-names-2026-12-03/validation/visual-review.json)。

桌面隔离scratch已删除并核对不存在，自有活动验收进程0。**本轮`E:\Project\Visual Novel Studio\editor\artifacts\resource-file-names-2026-12-03\check-temp`的精确递归删除被自动审批`blocked by policy`拒绝，命令未执行。禁止进入、枚举、存在性探测、复用、重试、换工具或删除父级绕过，不得再运行本轮`validation/check.mjs`。** [清理例外](../artifacts/resource-file-names-2026-12-03/validation/cleanup-final.json)。未声称临时产物全部清除，历史禁令仍有效。
