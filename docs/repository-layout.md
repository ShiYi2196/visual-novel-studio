# 工程组织

编辑器源码（`E:/Project/Visual Novel Studio/editor`）与游戏运行时 SDK 独立存放。开发时使用 `resources/runtime/` 或通过 `VNS_RENPY_SDK` 指定本机 SDK；发行安装版与便携版自带离线运行时。

## 源码目录

| 目录 | 内容 |
| --- | --- |
| `src/core/` | 工程模型、剧本解析、组件契约、蓝图与时间轴核心逻辑 |
| `src/renderer/` | React 编辑器界面、画布、对象/组件检视器与工作区交互 |
| `src/desktop/` | Electron 主进程、窗口权限、文件存储、扩展、AI 与试玩管理 |
| `src/runtime/` | 游戏代码生成、运行与打包导出（当前目标为 Ren'Py） |
| `native/`、`vendor/` | Spine 原生桥接、单 EXE 启动器与第三方源码 |
| `resources/` | 官方基础扩展、模板、许可声明与打包随附资源 |
| `scripts/`、`tests/` | 构建打包脚本、实机验收脚本与自动化测试 |
| `docs/` | 创作者指南、工程经验与阶段验收记录（历史长篇归档于 `docs/archive/`） |
| `docs/design/` | 产品规划和界面设计提案 |

Git 忽略的本机目录：`node_modules/`、`dist/`、`dist-desktop/`、`release/`、`artifacts/`（验收输出）、`work/`（本机工作备份）、`data/`（便携版配置与模板）及 `resources/runtime/`。

## 开发与构建

环境：Windows x64、Node.js 24、pnpm 11.25.0，以及 Ren'Py SDK（当前为 8.5.3）。

```powershell
corepack pnpm install --frozen-lockfile
corepack pnpm runtime:prepare '<本机 RenPy SDK 目录>' # 已有 resources/runtime/ 可跳过
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
corepack pnpm dev
```

- 打包发行：`corepack pnpm package`（输出至 `release/`，随附文档白名单见 `package.json` 的 `extraResources`）。
- Spine DLL 重建：`corepack pnpm spine:build`（需 Visual Studio C++ 工具链）。

## 数据与作品隔离

- 小说作品（`project.vns.json`、素材目录与 `.studio`）保存在独立作品目录，不放入源码仓库或程序安装目录。
- 便携版更新时先关闭程序，将旧版 `data/` 复制到新版解压目录；安装版直接覆盖安装即可保留用户数据。
