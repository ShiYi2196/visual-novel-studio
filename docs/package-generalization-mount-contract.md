# 开发包挂载使用与集成约定

本地开发包让接收作品试装另一个已保存工程的固定快照。它不是热更新：开发源保存后，接收作品继续使用上次确认的内容，直到作者完成预览并确认更新。

## 使用入口

1. 在开发工程的「扩展 → 制作扩展…」中填写元数据、选择内容，生成合法制作预览后点击「保存制作配置」。这一步不制作发行文件，也不写作品历史。试装可沿用原包编号和版本；要独立发行成另一个包，需主动换包编号。
2. 接收作品先加入该包的固定发行版本。在已安装扩展详情的「开发包挂载」中点「选择开发工程…」，选择独立于接收作品的开发工程。影响预览可调整参数绑定，也可逐项决定是否替换本地修改；默认保留本地改稿。点「确认采用开发快照」才提交。
3. 「检查修改」只读取状态；「预览开发更新」逐项查看影响。开发源失联或无效时保留上次快照，可用「重新选择开发工程…」恢复联系。若选中的源还是同一快照，「确认重新关联开发源」只改本机关联，不新增作品历史。
4. 「切回发行版本…」先预览，点「确认切回发行版本」才提交。若原发行包不在库中或其内容不再匹配，需要重新导入准确的原发行包；不会自动改用别的版本。

## 存储与接口

| 位置 | 保存内容 |
| --- | --- |
| 开发工程旁的 `extension-development.vns.json` | `format: 'vns-extension-development'`、`formatVersion: 1`、制作 `metadata` 和 `selection`。 |
| 本机 profile 的 `extension-development-mounts.json` | 以接收工程路径和包编号派生的键，关联开发工程绝对路径。坏配置明确报错，不自动重置。 |
| 本机 profile 的 `extension-development-snapshots/<fingerprint>/` | 固定的快照工程、扩展清单和所需媒体。普通保存共享快照素材，另存作品带上当前及基准所需素材。 |
| 接收工程的 `installed.development` | `{ fingerprint, release }`，只记录 SHA-256 快照指纹和原固定发行清单，不存开发源绝对路径；挂载状态要求工程格式 11。 |

- [桌面桥接](../src/core/bridge.ts)的 `extensionDevelopmentSettings(project)` 读取制作配置，无配置返回 `null`，损坏时明确报错。`saveExtensionDevelopmentSettings(project, selection, metadata)` 返回 `{ file, metadata, selection }`，只允许与磁盘一致的已保存工程。独立扩展窗口用 `development-settings` 动作让主窗复核草稿及会话。
- `extensionMountStatus(project, packageId)` 读取状态：`unmounted`、`current`、`changed`、`missing`、`invalid`。`previewExtensionMount(project, packageId, mode)` 接受 `choose`、`refresh`、`release`，返回带标记的影响预览，不改工程和本机挂载配置。
- [挂载类型](../src/core/extension-mount.ts)中的 `ExtensionMountRequest` 携带 `packageId`、预览 `token`、可选 `bindings`、可选 `useIncoming`，通过 `applyExtension` 走同一扩展提交入口。

## 确认与失败边界

- 预览与确认分离。提交前复核接收工程和会话、制作及本机配置、开发源工程和媒体；确认阶段冻结快照，并再次核对快照或固定发行清单与媒体，以及实际候选的当前和基准素材。任一变化使旧预览失效，要求重新预览，不部分更新接收作品。
- 重复检查同一快照不增加作品历史。更新或切回发行只影响接收作品，不改写开发源或共享发行包，也不改变正在运行的游戏。
- 作品已经提交、随后本机关联写入失败时，通过 `compatibilityNotice` 说明作品已经保存或已切回发行，并指出关联保存或清除没有完成；不把已提交的作品报告为保存失败。仅重新关联失败时明确说明作品快照未变。

只读预览、跨窗保护、过期拒绝、失联、重新关联、切回发行及真实游戏证据见[统一验证与清理记录](package-generalization-2026-11-25.md#验证与清理)。
