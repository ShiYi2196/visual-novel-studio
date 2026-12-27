# 工程组织

Electron 和 React 提供 Windows 桌面编辑器。Godot 4.8 标准版是唯一游戏引擎，编辑器内试玩、独立窗口试玩、Windows x64、Web 和 Android APK 共用同一套播放器脚本。`.rpy` 已停用。见 [Godot 支持范围](runtime-decision.md)。

## 源码目录

| 目录 | 内容 |
| --- | --- |
| `src/core/` | 工程模型、剧本解析、组件契约、蓝图与时间轴核心逻辑 |
| `src/renderer/` | React 编辑器界面、画布、对象/组件检视器与工作区交互 |
| `src/desktop/` | Electron 主进程、窗口权限、文件存储、扩展、AI 与试玩管理 |
| `src/runtime/godot-*.ts` | 编译可达剧情、蓝图和页面，收集媒体并生成诊断 |
| `src/core/preview-engines.ts`、`src/desktop/godot-preview-controller.ts`、`src/desktop/godot-session.ts` | 试玩方式、会话、临时播放器工程与素材准备 |
| `src/core/export-settings.ts`、`src/desktop/game-export-service.ts`、`src/desktop/godot-release.ts` | 解析各平台发布设置，检查游戏内容，分别准备 Windows 双文件或单文件、Web 站点、Android APK |
| `resources/godot/` | GDScript 剧情播放器、蓝图执行器、画面和声音实现，`tools/pack.gd` 负责写入 PCK |
| `resources/godot-bin/` | Godot 标准版程序及目标平台模板的查找位置，见[发布条件](game-export.md) |
| `native/godot-viewport/` | 编辑器内试玩的 Windows 窗口辅助程序源码 |
| `resources/` | 官方基础扩展、模板、许可声明与打包随附资源 |
| `scripts/`、`tests/` | 构建打包脚本、实机验收脚本与自动化测试 |
| `docs/` | 创作者指南、工程经验与阶段验收记录（历史长篇归档于 `docs/archive/`） |
| `docs/design/` | 产品规划和界面设计提案 |

本机生成目录包括 `node_modules/`、`dist/`、`dist-desktop/`、`release/`、`artifacts/`（验收输出）、`work/`（本机工作备份）和 `data/`（便携版数据）。

## 开发与构建

使用 Windows x64、Node.js 22.12 或更新版本及 pnpm 11.25.0。桌面构建用系统 .NET Framework 4 的 `csc.exe` 编译 `dist-desktop/godot-viewport.exe`。

```powershell
corepack pnpm install --frozen-lockfile
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
corepack pnpm dev
```

开发版优先读取 `VNS_GODOT_EXE` 指定的标准版程序绝对路径。未配置时，依次在 `resources/godot-bin/` 和相邻的 `../godot-lab/sdk/` 查找 `Godot_v4.8-stable_win64.exe`。试玩只需标准版程序。发布还需要对应平台的模板，放在程序旁或其 `editor_data/export_templates/4.8.stable/` 下。

准备全部平台时，不要覆盖旧 SDK。解压[官方 4.8-stable](https://github.com/godotengine/godot-builds/releases/tag/4.8-stable) 的 `Godot_v4.8-stable_win64.exe.zip`，并从 `Godot_v4.8-stable_export_templates.tpz` 的 `templates/` 提取下列三个模板，和程序放进同一新目录。运行 `corepack pnpm godot:prepare "E:/Tools/Godot-4.8"`（替换为实际目录）。脚本按 `src/desktop/godot-distribution.json` 校验 SHA-256 并复制到本地开发资源目录。许可从同目录的官方 `LICENSE.txt` 或对应版本源码获取。再次无参数运行 `corepack pnpm godot:prepare` 可离线复核已准备的资源。若以前配置过环境变量，先取消旧路径或改为指向新版原文件。

### 编辑器发行资源

`corepack pnpm package` 的输出目录为 `release/`。`package.json` 的 `extraResources` 决定随包资源和离线文档。发行包中程序目录下的 `resources/resources/` 对应源码目录 `resources/`。

- `godot-bin/` 只随包分发 `Godot_v4.8-stable_win64.exe`、`windows_release_x86_64.exe`、`web_dlink_nothreads_release.zip` 和 `android_release.apk`。
- `licenses/godot-4.8/` 包含该版引擎的 `LICENSE.txt`。
- `godot/` 包含 `project.godot`、`main.tscn`、播放器 `.gd` 脚本和 `godot/tools/pack.gd`。
- 资源根目录排除 `runtime/`、`spine/`、`single-exe/`、`tools/` 和 `export-tools.json`。
- `scripts/verify-packaged-release.mjs` 核对解包目录、安装包和便携 ZIP 的文件清单、哈希、ASAR、Godot 资源及文档链接。游戏发布检查见[游戏导出](game-export.md)。

## 数据与作品隔离

- 小说作品（`project.vns.json`、素材目录与 `.studio`）保存在独立作品目录，不放入源码仓库或程序安装目录。
- 便携版更新时先关闭程序，将旧版 `data/` 复制到新版解压目录；安装版直接覆盖安装即可保留用户数据。
