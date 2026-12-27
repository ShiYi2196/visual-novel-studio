# 叙事工坊使用指南

叙事工坊是 Windows 中文视觉小说编辑器，可编辑剧本、流程图、蓝图、舞台与游戏界面。试玩和 Windows 64 位、Web、Android APK 发布统一使用随附的 Godot 4.8。安装版和便携版均可离线创作。

安装版从开始菜单启动，便携版全部解压后双击 **Visual Novel Studio.exe**。请保留程序目录中的 `resources`、`locales`、DLL 等文件。便携版的设置、模板、AI 配置和缓存保存在程序旁的 **data** 文件夹；移动或更新时一并保留。小说作品保存在创建时自己选择的目录，备份时保留工程、素材和 `.studio`。

## 开始使用

1. 新建空白作品，或选择玩法模板、自制模板，保存到自己的作品目录。
2. 导入资源、建立角色和参数，在剧本中输入台词，在流程图中连接分支。
3. 用蓝图或时间轴制作演出，按 `Ctrl+S` 保存。点击「试玩」或按 `F5`，默认在编辑器内运行。要单独检查一句对白，选中台词后点「从本句」。
4. 在「作品设置 → 游戏导出」填写导出位置，查看「Godot 发布检查」。确认启动流程和游戏内容后，点「导出」。按平台分发 Windows 程序、部署网页目录或安装 Android APK。

**旧作品迁移**　请核对导出平台和文件格式。Android APK 支持临时和固定签名，不提供 AAB。`.rpy` 脚本已停用，原高级代码入口仅供查阅。请在作品副本中用支持的蓝图或页面事件替换相关调用。

## 使用文档

- [使用说明](docs/user-guide.md)：创建、保存、试玩、界面和玩家剧情图。
- [界面对象与组件](docs/ui-components-authoring.md)：搭建界面，制作和复用组件。
- [玩法预设](docs/game-preset-authoring.md)介绍如何在剧本中调用游戏页面，按结果连接后续剧情。
- [便携版](docs/portable.md)：解压、data 保留和换机。
- [游戏导出](docs/game-export.md)介绍 各平台发布条件、输出位置和文件分发。
- [中文文本编剧](docs/text-authoring.md)与[文字演出](docs/text-presentation.md)。
- [蓝图](docs/blueprint-authoring.md)、[时间轴与参数](docs/authoring-tracks-and-parameters.md)、[模板管理](docs/starter-template.md)。
- [AI 创作助手](docs/ai-assistant.md)：连接设置、参考资料和方案审阅。

更新前关闭编辑器并备份作品。便携版请先解压到新目录，再复制旧版 `data`。随包素材的许可见[随附内容说明](resources/CONTENT-NOTICES.md)。

在发行包中，本文件位于程序的 `resources` 目录；其旁的 `docs` 是可离线阅读的创作者指南。
