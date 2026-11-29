# 舞台对象试点：实现与运行契约

舞台对象化仅作用于专用蓝图／脚本小游戏的 `MinigameDefinition.stageObjects`，不修改普通台词、角色站位或旧时间轴格式。常规台词调用这些节点时没有对象会话，不能改变画面。实现分布于 `src/core/stage-object*.ts`、`src/renderer/StageObject*.tsx`、`UiStageObjectPreview*.tsx`、`src/runtime/minigame-runtime.ts` 及共享蓝图、预演与编译入口。最终统一检查与真机结果见 [本轮实施与验收](component-engine-2026-11-29.md)。

## 持久契约

- `src/core/stage-object-schema.ts` 已提供 `stageObjectMountsSchema`。`MinigameDefinition.stageObjects` 持久字段是 `StageObjectMount[]`。结构为 `[{ target: { kind: 'actor', characterId, instanceId? } | { kind: 'visual', instanceId }, hotspot?: { x, y, width, height }, components: UiScriptBehavior[] }]`。热区参数为相对于对象锚点、作品设定宽高的归一化矩形；跟随对象平移、缩放和旋转，隐藏时不可点击。舞台组件实例必须 `version: 2, definition: true`（与界面 V2 定义组件保持同一种挂载形态），且只能引用 `graph.componentDefinition.version === 2` 的自定义组件定义，不能是 v1 脚本、builtin 或页面 eventSources。实例 ID 在该小游戏内唯一。仅对实际非空的 `stageObjects` 升到格式 23。
- 稳定标识 `stageObjectId(target)` 返回 `stage:actor:${actorKey(target)}` 或 `stage:visual:${instanceId}`；名称和层顺序不参与。角色 `characterId` 是项目引用，挂载中的定义及输入沿用组件 v2 的引用闭包。蓝图持久 selector 是 `getStageObject.properties.stageObjectId`；`stageObject` 是独立引脚类型，不扩大全局 `BlueprintValue`。

## 蓝图与运行时契约

除获取固定对象的 `stageObjectId` 与属性型节点的 `property`（静态选项）外，均以以下引脚 ID 取值。`x/y/scale/rotation/opacity` 为 `number`，`visible` 为 `boolean`；动画仅接受数值属性。缺对象或非小游戏时读取返回无值，变更不执行；隐藏只改会话显示状态。动态 `stageObject` 值为稳定标识字符串。

| 节点 | 数据输入 → 输出 | 执行 |
| --- | --- | --- |
| `getStageObject` | `stageObjectId`（选已配置对象）→ `object: stageObject` | 纯数据 |
| `getCurrentStageObject` | 无 → `object: stageObject` | 纯数据，来自执行中的舞台挂载 |
| `getStageObjectProperty` | `object: stageObject` → `value` | 纯数据 |
| `setStageObjectProperty` | `object: stageObject`, `value` | `exec_in → exec_out` |
| `animateStageObject` | `object: stageObject`, `value`, `duration: number`（秒）, `easing: string`（`linear / ease / easeIn / easeOut`） | `exec_in → exec_out`；不等待 |
| `hideStageObject` | `object: stageObject`, `hidden: boolean`（默认 `true`） | `exec_in → exec_out` |

Compiler/task Python API：`vn_stage_object_get(object_id, task=None)`、`vn_stage_object_current(task=None)`、`vn_stage_object_read(object_id, key, task=None)`、`vn_stage_object_write(object_id, key, value, task=None)`、`vn_stage_object_animate(object_id, key, value, duration, easing='linear', task=None)`、`vn_stage_object_hide(object_id, hidden=True, task=None)`。舞台挂载给执行任务传入 `stageObject`（稳定 ID）；普通同一小游戏的界面蓝图应使用固定对象选择器。`None` 仅用于同步剧情中的小游戏初始化；旧任务或无关页面应传执行任务，禁止用当前页回退。

## 镜头、演出区域与命中

热区先应用实际角色／视觉对象变换，再应用 master 层的震动与镜头，最后按当前演出显示组件的适配、父级变换和裁剪投影。没有演出显示组件时沿用作品舞台范围；有接收组件时只适配一次。可见范围、遮罩和按钮命中使用同一个多边形，隐藏对象或被其他页面遮挡时不留下全屏后备热区。

热区由原生 `Button` 子类绘制，每次先采样同一舞台源，再以同一投影生成按钮位置、尺寸、焦点与多边形遮罩。几何不再依赖 0.05 秒的页面重建，因此镜头移动期间也与画面同步；渲染只更新显示对象，不写入作品或存档状态。原生按钮的点击、悬停音效与敏感性继续保留，转场锁定副本维持自己的几何。此机制是绘制同步，不是新增每帧组件事件。

Ren'Py 的按钮蓝图在子上下文中执行，镜头表不会自动回传父上下文。舞台玩法因此独立保存首次变换前基准及受控当前快照，只包含 `layer_at_list`、`camera_list`、`layer_transform`、`camera_transform`；不会回灌整个 master 场景或清除角色。作用域按小游戏编号、运行编号与实例 token 检查，普通剧情和没有舞台挂载的旧玩法不走此路径。镜头与震动开始后、交互维护时保存 ATL 状态与执行时间，成功返回时在父上下文恢复；加载后先恢复受控快照再计算热区，结束与父级关闭均恢复原镜头。异常展开不发布旧回调快照，不使用不可回退容器或重新触发页面显示。

存档中的镜头表携带绝对时间，读档时按快照采样时间重定位，防止把存档后经过的时间算入动画。初始化蓝图尚未创建玩法画布时也恢复镜头；持续采样接既有任务维护，不依赖热区画布是否已显示。真机恢复精度按实际保存动作和 `after_load` 回调瞬间的状态比较，后续截图时动画已自然前进，不能再与保存瞬间的位置直接作差。移动结束后的命中检查等待实际终点与按钮绘制一致，保持 1.5px 的中心误差上限。
