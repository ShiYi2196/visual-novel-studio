# 管理列表接入契约

角色音量、画廊和音乐室共用名单和行预制体。角色音量、画廊解锁与独立试听已经过实际游戏验证。[操作与验收](list-components-and-templates-2026-12-02.md)

`src/core/ui-managed-list-build.ts` 导出纯生成器 `buildManagedUiList(project, host, kind, items, options)`，模板可直接接入；`ui-managed-list-authoring.ts` 保留同名导出供编辑事务使用。`host` 是已创建的 `kind: 'panel', objectRoot: true` 对象，不可再挂第二套列表。函数将挂载写入 `host.scriptBehaviors` 并返回新增的子对象数组，不替调用方插入页面。构建方将返回值追加到 host 所在页面；组装完成后调用 `requireProjectFormat(project, pageAndBindingFormat(project))`。

- `kind`: `'voice' | 'gallery' | 'music'`。可选 `options`: `makeId(prefix)`、`rows`、`columns`、`mode: 'pages' | 'scroll'`、`gapX`、`gapY`（宽高比例）、`lockedAssetId`。重复构建同一来源的基线和实例时使用可重现的 ID 工厂，并为每一项指定稳定 `id`。
- 角色条目：`{ id, characterId, label?, sampleAssetId? }`；旁白显式 `{ id, narrator: true, label?, sampleAssetId? }`。角色不按同名匹配。
- 画廊条目：`{ id, variants: [imageAssetId, ...], thumbnailAssetId?, label?, unlocked?: true }`，未设初始解锁时按图片素材标识读取鉴赏进度。音乐条目：`{ id, assetId: audioAssetId, label?, unlocked?: true }`。
- 各角色行、大图查看器、行预制体、实际显示格都是普通对象／组件。新挂载 `host.scriptBehaviors.at(-1).builtin.list` 给出 `templateRootId`、`viewportId`、`slots.{label,image,slider,activate}`、`chrome.{viewerRoot,viewerImage,close,zoom,stop,previousPage,nextPage,previousImage,nextImage,pageLabel}`；字段按种类提供。角色各自的 `items[].row.parts[模板组件ID]` 与分页复用格的 `cells[].parts` 对应真实组件 ID。需要原作皮肤时按这些 ID 配置；不依赖显示名或数组位置。
- 格式集中在 `src/core/project-format.ts`（显式图像模式或管理列表需要 32）。校验用到 `src/core/ui-managed-list-schema.ts` 和 `src/core/ui-managed-list.ts`。模板方无需改 `model.ts`、投影或运行时。

桌面使用 `scripts/lib/managed-lists-acceptance.ts`，游戏使用 `scripts/verify-managed-lists-runtime.ts`。实际游戏覆盖两个画廊实例、滑条与角色试听、音乐声道归属及页面关闭后的旧回调。[Ren’Py 结果](../artifacts/list-components-and-templates-2026-12-02/runtime/managed-lists-0d54219a-ca4f-4508-b64d-0d5c33de95b1/report.json)

## 作者操作与边界

- 选择空对象，在「添加组件 → 内置组件」选择角色音量列表、画廊列表或音乐室列表。在名单中增减、上下移动条目或定位本行。作品中新增的角色不会被擅自加入名单。切换库中行预制体后，在「行预制体与接线」重新指定文字、滑条、图像或操作按钮；指定目标缺失会给出诊断，不按名称猜测。
- 行预制体接受可重复的普通外观部件。要添加事件、控制器或动态引用，在宿主或独立条目对象上配置；库预制体用「同步行预制体」接收修订，本地手调的字段保留。名单删除不会破坏外部已占用的事件目标。卸载不删除对象：在设置页、角色音量页及具备这两种呈现用途的自定义页，滑条保留各自的角色绑定；角色缺失或所在页不支持直接绑定玩家设置时，滑条停用并变为只读，不会改写其他音量。模板、画廊内容和复用格保持隐藏。
- 画廊及音乐室建议大量条目用分页：最多 4096 项、每页最多 60 个可编辑显示格；单项可创建独立外观。滚动模式按实际项目对象预算建立真实行，超预算拒绝整次变更。大图、关闭、上一张、下一张和缩放均是可编辑对象。差分按素材身份使用玩家鉴赏进度，未解锁的差分不用于缩略图或大图。
- 列表页码、详情和试听随实际页面实例区分；角色音量存入玩家偏好。角色试听使用单独的配音声道，正在试听的角色音量随滑条改变；音乐室试听实际接管音乐声道，不与页面背景乐叠播，仅在仍拥有该声道时复原之前曲目和播放位置。其他脚本即使新播同一首曲目也不被撤销。
- 锁定／解锁／空名单切换仅投影到设计画布；长名单样例在组件卡内按当前排列分页或滚动 120 项。这些样例均不新建工程对象或写玩家偏好、鉴赏进度。对原作页面保留原复合呈现的适配使用显式关联而不是重复绘制同一套行。
- 卸下原作画廊／音乐室的名单组件时，当前分组、差分、封面及匹配的解锁条件，或有序曲目，会写回原外观控件；明确空名单仍为空。旧格式不能表达的配置或超限数据会阻止移除，不会静默截断。该回写和卸载共用同一条撤销记录。
- 停用原作画廊／音乐室的名单组件只隐藏它所关联的列表控件，不清空名单，也不隐藏同对象的其他外观。重新启用后按原顺序显示；宿主对象的激活状态仍可由事件图独立控制。
