# 通用预制体使用与集成约定

预制体复用以一个根控件为起点的完整控件树，可携带挂载的组件、事件蓝图、脚本函数和动画。实例在页面中仍使用普通控件和原有逻辑。

## 使用入口

1. 在界面工作区选中一个根控件，打开「预制体库…」，填写名称并点击「从选中控件创建」。多个独立对象需先放进一个容器。资源管理器也可定位、改名和删除预制体；仍有实例使用时不能删除来源。
2. 在库中选中预制体，为每个变量入口选择可编辑的同类型作品变量，再点「放入当前页面」。数字、布尔、文字、图片、音频和视频按类型匹配；内置游戏数据不是实例可以写入的作品变量。
3. 在控件属性「预制体实例」展开「公开当前控件字段」，命名并点击「添加公开字段」。实例应用更新后可从「公开字段」快捷编辑，修改只影响当前实例。空素材值可显式清除；无效值不写入。
4. 从实例属性「检查预制体更新」查看影响，再选「应用预制体更新」。可在「本地覆盖」恢复个别字段，或用「恢复整个实例」清除实例覆盖。确需修改来源时，先更新实例至最新来源，再点「写回来源」。
5. 「解除预制体关联」保留当前控件、变量绑定、挂载的组件、事件和动画，之后作为普通对象编辑，不再接收来源更新。

## 数据与接口

- `project.ui.prefabs?: UiPrefab[]` 保存定义：`id`、`name`、`version: 1`、`revision`、`rootId`、`components`、`graphs`、`animations`、`bindings`、`exposed`。
- `project.ui.prefabInstances?: UiPrefabInstance[]` 保存实例：`id`、`prefabId`、`pageId`、`uiInstanceId?`、`rootId`、`ids`、`bindings`、`baseline`。`ids` 将定义中的标识映射到实例的独立标识；`bindings` 显式连接作品变量；`baseline` 保存上次采用的完整定义，用于三方比较。
- [预制体模型操作](../src/core/ui-prefab.ts)：`createUiPrefab(project, pageId, selectedIds, name)` 返回定义，`instantiateUiPrefab(project, prefabId, pageId, bindings)` 返回实例根控件 ID。`uiPrefabUses`、`uiPrefabInstanceFor` 查询实例；`removeUiPrefab` 保护仍被使用的定义，`detachUiPrefabInstance` 只解除实例关联。
- [实例更新操作](../src/core/ui-prefab-update.ts)：`planUiPrefabUpdate(project, instanceId, bindings?, reset?)` 返回 `{ problems, changes, overrides, candidate? }`，`updateUiPrefabInstance` 在校验通过后应用。`uiPrefabOverrides`、`restoreUiPrefabField` 查看和恢复覆盖；`setUiPrefabExposedField`、`setUiPrefabInstanceField` 管理公开字段；`updateUiPrefabFromInstance` 写回来源。
- [扩展制作](../src/core/extension-authoring.ts)通过 `ExtensionSelection.prefabs` 和 `shareablePrefabs` 选择可独立分享的定义。清单提供项是 `{ kind: 'prefab', id, name }`；包资源另带 `content: UiPrefab`，安装记录保留 `projectId`、`baseline`、`baselineVersion` 等字段。携带页面时也可保留该页的实例元数据。

## 更新、复制与兼容

- 更新比较上次采用的基准、当前实例和新定义。未改字段采用新版，本地覆盖（包括显式清空）优先；数组如组件挂载列表按整个字段比较。更新及恢复整个实例都保留根控件的页面位置。来源删除了已修改、仍被引用的对象，或移除了已采用的公开字段时，先解决冲突再更新。
- 「恢复此字段」恢复当前采用基准的值；「恢复整个实例」按当前来源重建受管内容。写回来源保留已有定义编号、增加修订号，并预检关联实例能否接收；不会自动改动其他实例。
- 完整控件树（包括其中完整的嵌套实例）、页面副本和界面方案副本保留实例关联，重新分配实例及内部标识。控件、组件实例和旧版脚本挂载、蓝图及动画引用一并映射，不能共用源实例的内部编号。只复制部分控件不视为复制整个实例。
- 参数用途可定位到定义和实例。变量被引用时，删除或变更类型前需解除依赖。扩展来源和许可记录随支持的分享操作保留；解除扩展关联不会抹去既有来源署名。
- 使用预制体定义、实例或携带它们的扩展需要工程格式 11。读取未知格式或无效新结构时保护原工程和备份，不把它当作旧格式恢复。

构建、单测、跨项目桌面操作和真实游戏的证据见[统一验证与清理记录](package-generalization-2026-11-25.md#验证与清理)。
