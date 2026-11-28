# Windows 高级代码扩展使用与集成约定

高级代码包从本地分享，目标为 Windows x64 和 Ren’Py 8.5 游戏运行时。普通蓝图可调用包入口，代码只在真实试玩或导出的 Windows 游戏中运行，不在编辑器预演中执行。它不是受限文本行为、编辑器插件或在线市场，不支持 Android、后台任务调用和页面关闭完成通知。

## 使用入口

1. 在独立「扩展」窗口打开「高级代码」，选择本地 `runtime-extension.vns.json` 导入。详情显示作者、许可、精确版本、公开接口与文件校验信息。添加、更新、移除先预览影响，再通过主窗的作品历史提交，可撤销。导入和添加不执行代码。
2. 保存作品后，在详情核对并信任此精确内容。原生确认框显示包名、版本、作者、完整指纹和运行权限。普通蓝图使用「调用函数」选择已安装入口；入口自身只显示只读接口，不能修改节点或参数。
3. 作者从「新建代码包源…」创建示例，在外部编辑后用「制作代码包…」重新生成清单校验值并输出新目录，不覆盖源或旧版本。清单编写、运行限制和分享方法见[作者说明](runtime-code-extensions.md)。

## 数据与引用

- `Project.runtimeExtensions?: RuntimeExtensionManifest[]` 保存已安装的精确清单，不保存本机信任。`BlueprintGraph.native?: { packageId: string; entryId: string }` 标识只读函数入口，两个编号属于包的命名空间，不按作品编号重映射。使用高级代码记录要求工程格式 12，检查覆盖工程与草稿。
- 清单格式为 `vns-runtime-extension`，`formatVersion: 1`，平台为 `windows-renpy-8.5`。只接收列入清单且校验通过的普通文件，可含 `.rpy`、`.py`、Windows `.dll`／`.pyd` 和配套数据，不执行安装命令。
- 入口执行指定 Ren’Py Label。输入输出仅支持数值、文字和布尔，引脚有同类型默认值，`required: false`。返回值必须是与输出编号和类型逐项匹配的字典。包编号转换后若有相同的 Label 前缀，即使公开 Label 不同也不能同时安装。
- [`installRuntimeExtension`](../src/core/runtime-extensions.ts) 和 `removeRuntimeExtension` 在作品草稿上应用变更。兼容更新保留原入口蓝图编号及已有调用；显示名或默认值可更新。入口仍被引用时，移除入口或变更参数编号、类型、数量及顺序会被拦截。页面、预制体和扩展基线中的图引用同样受保护。
- 本作品的预制体可引用已安装的公共入口，不复制入口实现。普通页面包和预制体包不可隐式携带高级代码；对外分享时单独提供代码包。蓝图片段跨作品粘贴仍检查依赖是否存在及参数兼容性。

## 存储、信任与错误保护

- 共享包库在 `runtime/` 保存固定版本，迁移时一并复制和校验。同一版本不能覆盖为不同内容。另存作品可在 `vns-runtime-extensions/<内容指纹>` 携带精确副本；接收方不必先导入共享包库，即可检查该副本并在本机确认信任。
- 信任绑定完整内容指纹，保存在本机 `runtime-extension-trust.json`。本机使用相同内容的作品共用授权；换版本或内容后不能沿用原授权。代码使用运行游戏的账户权限，校验通过不证明代码安全，也不会限制其访问系统或网络。
- 构建前后、实际试玩启动前和导出分发前均复核精确清单、文件和授权。校验失败不启动 Ren’Py，也不沿用旧的可执行构建；构建清理范围包括旧原生 `.rpy`、`.rpyc` 和代码目录。撤销信任会先停止编辑器的试玩，不影响已经导出的独立游戏。
- `RuntimeExtensionInfo.problem` 指出包缺失或损坏。`trusted` 仅表示该精确指纹此前获得授权，不代表文件当前可用；损坏包不得添加或授予信任，但可撤销已有授权。可读的损坏清单显示独立问题，不可用的缓存条目不得阻塞健康包。整个目录读取失败会清掉旧信任提示，返回焦点、保存或安装状态变化时会重新检查；过期读取结果不能覆盖正在进行的操作。

## 桌面桥接

[`StudioBridge`](../src/core/bridge.ts) 提供下列可选方法；`RuntimeExtensionInfo` 的字段为 `{ manifest, fingerprint, trusted, directory, problem? }`。

| 方法 | 返回及行为 | Preload 通道 |
| --- | --- | --- |
| `runtimeExtensionCatalog()` | `Promise<RuntimeExtensionInfo[]>`；查询共享缓存和当前保存作品携带的版本。 | `studio:runtime-extensions-list` |
| `addRuntimeExtensionSource()` | `Promise<RuntimeExtensionInfo \| null>`；选择清单，校验后加入本机共享缓存。 | `studio:runtime-extensions-add-source` |
| `createRuntimeExtension()` | `Promise<string \| null>`；在选择的父目录下创建包源，返回目录。 | `studio:runtime-extensions-create` |
| `publishRuntimeExtension()` | `Promise<RuntimeExtensionInfo \| null>`；选包源和输出父目录，重新计算文件 SHA-256 后制作并加入本机。 | `studio:runtime-extensions-publish` |
| `setRuntimeExtensionTrust(manifest, trusted)` | `Promise<RuntimeExtensionInfo>`；主窗核对已安装清单，授予时由主进程另行确认。 | `studio:runtime-extensions-trust` |

[跨窗动作](../src/core/extension-window.ts)包括 `runtime-install`（`manifest`）、`runtime-remove`（`packageId`）、`runtime-trust`（`manifest` 和 `trusted`）、`runtime-import`、`runtime-create`、`runtime-publish`，结果可带 `runtimeInfo` 或 `directory`。动作沿用 `sessionKey`／`revision`、主窗编辑锁、关闭保护及上下文刷新；文件选择和原生信任确认归扩展窗口。

## 验收记录

桌面操作、接口与引用保护，以及真实游戏调用、另存运行、读档和新版信任的结果，以[本轮统一验收记录](local-generalization-2026-11-26.md)为准。
