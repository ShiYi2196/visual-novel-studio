# 叙事工坊

**[v0.8.2-alpha.1 · Godot 源码预发布](docs/release-0.8.2-alpha.1.md)** 面向开发和测试。需要 Windows 安装包或便携版的用户可下载 [v0.8.1 正式版](https://github.com/ShiYi2196/visual-novel-studio/releases/tag/v0.8.1)。

叙事工坊是 Windows 中文视觉小说编辑器。在同一份工程中编排剧本、流程图、蓝图、时间轴、舞台与游戏界面。**Godot 4.8 标准版是唯一游戏引擎**，负责试玩和 Windows x64、Web、Android APK 发布。`.rpy` 导入和执行已停用。

- **工程组织与目录说明**：[docs/repository-layout.md](docs/repository-layout.md)
- [Godot 支持范围与迁移限制](docs/runtime-decision.md)
- [编辑器架构、蓝图节点与组件](docs/editor-architecture.md)
- **创作者离线指南入口**：[docs/README.md](docs/README.md)、[docs/user-guide.md](docs/user-guide.md)
- **工程协作与维护约束**：[docs/engineering-lessons.md](docs/engineering-lessons.md)

## 核心特性

- **一体化工作区与保存**：剧本（模块、文本、流程编辑，中文斜杠指令、DOCX/TXT/MD 导入）、流程图、时间轴、事件蓝图、界面与资源管理器共用同一工程历史，按 `Ctrl+S` 统一保存。
- **[模块编辑快捷操作](docs/module-quick-actions.md)**：按 `Ctrl+Enter` 续写或 `Ctrl+Shift+Enter` 批量粘贴，在预览里切表情、摆站位、配声音，直接创建 2～6 路选择并试玩本段。
- **[试玩时返回当前台词](docs/module-quick-actions.md#试玩中发现一句话需要修改)**。在「运行状态」点「定位到剧本」暂停并改词，或从「最近变化」定位游戏上报变量变化时的台词。在主编辑器按 `F5` 重新运行最新内容，`F6` 暂停或继续，`Shift+F5` 停止。
- **[从本句试玩](docs/module-quick-actions.md#从本句试玩)**。选中台词后点「从本句」。编辑器按当前草稿重建同段前文的演出和变量，支持蓝图断点、单步、回退、自动播放和本机快存。默认内嵌试玩，也可在「作品设置 → 试玩设置」改用独立游戏窗口。
- **[点击互动](docs/module-quick-actions.md#点击互动)**。在段尾添加两个可点击的区域和各自的回应。在舞台上拖框、改名、连接后文，点「试玩互动」检查哪些区域可用。
- **蓝图执行线插入**：右键单条白色执行线，或单击选中后按空格，搜索兼容节点并接好两端；可一步撤销。
- **界面对象与组件**。按组件能力配置布局、属性来源、输入与输出、点击步骤和页面事件。常驻与在场对象可以挂载蓝图或受限脚本组件，旧高级代码入口已停用。
- **[场景布置](docs/user-guide.md#给剧情场景布置对象)**。在剧本预览下方编辑父子对象、预制体、移动控制、碰撞和触发开关，试玩时用「运行状态」查看坐标与开关。
- **多轨演出与舞台互动**。编辑立绘、镜头、图片、文字、音乐、音效和互动热点。时间轴可定时调用独立剧情蓝图，支持并行等待、断点、快存和读档。标题骨骼动画与视频转换的适用范围见[发布说明](docs/game-export.md)。
- **模板与扩展**。可从空白项目开始，使用本机模板或导入素材和玩法扩展。原作研究模板与素材由本机单独保留。见[模板管理](docs/starter-template.md)、[界面对象与组件](docs/ui-components-authoring.md)和[扩展说明](docs/project-extensions.md)。
- **[游戏导出](docs/game-export.md)**。在「作品设置 → 游戏导出」选择目标平台并查看发布检查。Windows 支持图标和单文件 EXE，也可分发 EXE 与同名 PCK。Web 需要 HTTP 服务，Android APK 支持临时测试和固定签名。
- **[AI 创作助手](docs/ai-assistant.md)**。创作方案可审阅、应用和撤销。

## 开发与构建

开发环境使用 Windows x64、Node.js 22.12 或更新版本及 pnpm 11.25.0。试玩使用 `Godot_v4.8-stable_win64.exe`，Windows 发布还需要同版本的 `windows_release_x86_64.exe`。两者放在 `resources/godot-bin/`，开发时也可通过 `VNS_GODOT_EXE` 指定标准版程序的绝对路径。详见[工程组织](docs/repository-layout.md#开发与构建)。 网页与 Android 另需相应的导出模板和工具，见[各平台发布条件](docs/game-export.md)。

```powershell
corepack pnpm install --frozen-lockfile
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
corepack pnpm dev
corepack pnpm package
```

`corepack pnpm package` 生成编辑器安装包和便携版。创作者在编辑器内导出游戏。便携版更新见 [docs/portable.md](docs/portable.md)，历史版本见 [v0.8.1 发行说明](docs/release-0.8.1.md)。

## 资源声明

默认发行配置使用无第三方游戏素材的中性内容，许可说明见 `resources/CONTENT-NOTICES.md`。保留在开发仓库中的研究示例不进入默认发行内容。
