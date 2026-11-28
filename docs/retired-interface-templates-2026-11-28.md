# 内置模板精简（2026-11-28）

上一轮只撤下纯界面扩展，仍保留中性和行旅故事模板，未完整覆盖用户要精简这些预设的意图。本轮同步撤下「中性入门 · 一封未寄出的信」「行旅入门 · 山口的两封信」，新建项目保留空白项目、松风玩法模板及作者自己的模板。

项目窗口的新建页、模板库和编辑器内「新建工程」共用 `TemplateLibrary`，已从数据来源统一处理。打包过滤、发行检查和内容生成脚本同步排除这两个模板，`content:neutral` 旧维护命令已撤下；历史脚本直接指定中性生成也会给出说明，不会重新生成文件。

两个原目录的四个文件逐字节移到 `tests/fixtures/retired-templates`，只供兼容测试，不进入发行资源。空白项目继续提供基础系统页面，松风玩法及本机饿殍素材包不修改。已有项目不自动变更；以前保存的本机模板副本归入「我的模板」，保留原身份、作者修改和恢复内容，并显示「原示例已不再随附」。

全部实现后使用独立证据根 `artifacts/retire-interface-templates-2026-11-28` 统一检查。本轮不更改游戏执行逻辑，不制作或发布安装包。

验收结果：

- 类型检查 `typecheck-03.log` 及开发构建 `build-01.log` 通过。前两次类型检查发现旧综合验收脚本的局部变量类型推断循环；已显式标注类型后通过，失败日志保留。
- 13 个相关测试文件共 127 项，125 通过、0 失败、2 项因 Windows 文件符号链接权限跳过。覆盖模板发现、个人副本与自动恢复、历史组件兼容、内容生成、扩展库及真实打包过滤器；没有运行安装包制作，也没有重跑全量单测。
- [真实 Electron 报告](../artifacts/retire-interface-templates-2026-11-28/editor/run-3CwaDN/report.json)四组通过：全新库三个入口精简、实际创建空白作品、玩法作品创建后保存重开、旧本机副本显示为“我的模板”且可打开。五张实际截图已目视核对，页面错误为零，三个独立 Electron 进程均正常退出 0。
- 两个退役资源目录已不存在，移入兼容测试目录的四个原文件字节未变；松风模板、三个玩法扩展和本机饿殍 1.1.1 工程文件哈希保持原样。用户作品未修改。
- 构建与验收对应 2511 份源码／测试／配置和 12 份构建产物指纹。渲染入口仍为 `index-BWQUBdg2.js`／`index-Dq6sZT0X.css`，本轮改动位于模板服务、随附资源及维护脚本，桌面主进程已重新构建。游戏运行时未修改，本轮未重跑 Ren’Py。

[新建项目截图](../artifacts/retire-interface-templates-2026-11-28/editor/run-3CwaDN/01-new-project.png)；[模板库截图](../artifacts/retire-interface-templates-2026-11-28/editor/run-3CwaDN/02-template-library.png)；[最终审计](../artifacts/retire-interface-templates-2026-11-28/final-audit.json)。需重开开发版看到变化，当前安装版未更新。

桌面验收的 `scratch`（含隔离工程和 profile）已清并核对不存在，本轮验收进程为零。`E:\Project\Visual Novel Studio\editor\artifacts\retire-interface-templates-2026-11-28\unit-temp` 的精确 `Remove-Item` 被自动审批 `blocked by policy` 拒绝，整条未执行，拒绝后未再探测。不得进入、枚举、检查存在、重试、换工具或删除父级绕过；不能称本轮所有临时产物已清。见[清理记录](../artifacts/retire-interface-templates-2026-11-28/validation/cleanup-unit.json)。
