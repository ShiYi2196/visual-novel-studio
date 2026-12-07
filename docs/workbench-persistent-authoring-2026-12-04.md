# 常驻对象工作区接线

- `GameRuntimeEditor` 保留 `project / commit / target / onOpenDefinition / onOpenParameters`，画布使用 `assetUrl` 和现有 `NumericEditContext`。独立画布预演沿用普通 `UiEditor` 的 `onPreviewAction={action => uiPreviewAction.current(action)}`、`onPreviewClosed={() => { uiPreviewEpoch.current++; }}`；这是隔离交互预演，不是原生试玩的玩家值采样。
- 资源或普通「设计页面」中的常驻专用页应进入 `openGameRuntime({ pageView, uiComponentId })`，不作为普通可开关页面编辑。`UiEditor` 同样对普通页面选择和定位做重定向保护。常驻编辑器保留 `[data-game-runtime-editor]`，已启用画布时附 `[data-runtime-page]`。
- 精确定位沿用 `GameRuntimeTarget.blueprintFocus?: BlueprintFocus`（原图、节点及返回信息）、`animationFocus?: UiAnimationFocus`（轨道、关键帧、时间及完成回执）；按 `pageView: 'events' | 'animation'` 打开。`GameRuntimeEditor.onOpenDefinition?: OpenBlueprintGraph` 传普通工作区的 `openCanvasBlueprint`，同时用于打开定义和从图中跳转。可直接透传 `navigation / onActiveBlueprint / onActiveAnimation / onActivePage / onPreviewControls / onLocateUsage / authoringSessions / saving / textPending`。
- `gameRuntime.pageId` 指向一张真实的 HUD 自定义页，`gameRuntime.objects[].uiObjectId` 对应其顶层对象根。旧逻辑对象不自动转换；「启用常驻画布」使用一笔可撤销的工程历史记录。常驻参数观察来自 `RuntimeParameterObservation`，不会把采样写入初始值。
- 桌面验收由 `scripts/lib/workbench-unification-persistent.ts` 的 `workbenchPersistentAcceptance` 接入本轮统一入口。此文件是作者端接线说明，不是验收结果。
- 八组用例覆盖明确迁移与撤销、实际 PNG 与文字和点击组件、参数双向定位与双主题 199px、隐藏保留挂载、脚本参数拖入清除与撤销、跨页复制、创建点击事件及动画并保存重开、普通页面与常驻页互返。PNG 在隔离工程首次保存前创建；未使用用户工程作为验收夹具。
- 常驻工作区不调用普通界面的 `rememberUiPage`，普通 `UiEditor` 发生重定向时也不会上报常驻页为上次页面。若有已发出的普通 `UiAnimationFocus` 转交常驻工作区，App 的取消判定应排除 `library === 'gameRuntime' && gameRuntimeTarget?.animationFocus === uiAnimationFocus` 的这一次转交；离开工作区或另开目标仍可取消。
