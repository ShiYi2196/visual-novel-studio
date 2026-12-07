# 叙事工坊

Windows 中文视觉小说编辑器，在同一份工程数据中编排剧本、流程图、蓝图/脚本组件、时间轴演出、舞台与游戏界面，编译生成独立运行的桌面与移动游戏（当前运行时为 Ren'Py）。

- **工程组织与目录说明**：[docs/repository-layout.md](docs/repository-layout.md)
- **创作者离线指南入口**：[docs/README.md](docs/README.md)、[docs/user-guide.md](docs/user-guide.md)
- **工程协作与维护约束**：[AGENTS.md](AGENTS.md)、[docs/engineering-lessons.md](docs/engineering-lessons.md)

## 核心特性

- **一体化工作区与保存**：剧本（模块/文本双模式、中文斜杠指令、DOCX/TXT/MD 导入）、流程图、时间轴、事件蓝图、界面与资源管理器共用同一工程历史，按 `Ctrl+S` 统一保存。
- **对象与组件式 UI（Unity / UE5 风格）**：页面作为容器，界面由「对象 + 内置/蓝图/脚本组件」构成；右侧检视器内联编辑组件属性，支持页面输入/输出、纯数据多结果弹窗、按钮点击步骤、属性动态来源与有序叠加修改器，以及基于多轨时间轴的页面/预设动画。
- **多轨演出与舞台互动**：支持多轨音频与画面时间轴、关键帧过渡（含瞬切）、角色站位与入离场动画、Spine 4.2 实时骨骼动画、舞台交互热点，以及实时预览与真机试玩。
- **模板与扩展**：新建「空白项目」自带零外部美术依赖的模块化系统界面；默认示例保留本机「哀鸿」与「饿殍」模板，并支持导入本地素材/玩法扩展包（见 [模板管理](docs/starter-template.md)、[界面对象与组件](docs/ui-components-authoring.md)、[扩展说明](docs/project-extensions.md)）。
- **跨平台导出与 AI 辅助**：支持 Windows 离线单 EXE / ZIP 与 Android 导出（见 [游戏导出](docs/game-export.md)），内置可审阅与撤销的 AI 创作助手（见 [AI 创作助手](docs/ai-assistant.md)）。

## 开发与构建

环境要求：64 位 Windows、Node.js 24、pnpm 11.25.0，以及已解压的 Ren'Py SDK（创作者使用安装版或便携版无需开发工具）。

```powershell
corepack pnpm install --frozen-lockfile
corepack pnpm runtime:prepare '<本机 RenPy SDK 目录>'
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
corepack pnpm dev
corepack pnpm package
```

发行说明与便携版更新见 [docs/release-0.8.1.md](docs/release-0.8.1.md) 与 [docs/portable.md](docs/portable.md)。

## 资源声明

默认发行配置使用无第三方游戏素材的中性内容，许可说明见 `resources/CONTENT-NOTICES.md`。保留在开发仓库中的研究示例不进入默认发行内容，依赖许可原文见 `resources/THIRD-PARTY-NOTICES.txt`。
