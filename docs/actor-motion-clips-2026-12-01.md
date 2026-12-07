# 通用角色动画与实例片段

角色的「角色动画」页用「＋ 新建」创建具名动画。名字不决定用途，也不会因为叫作「入场」「离场」就自动触发。这个页面不再提供默认入场／默认离场选择器；在剧本指令中按需选择动画。已有旧自动播放配置的角色会单独显示「旧工程自动播放配置」，可一键清除并撤销；不会静默修改旧工程的播放行为。

编辑区上方是实际立绘预览和当前姿态，底部默认只显示角色对象及动画片段。点击角色名前的小箭头，才展开已经设置关键帧的属性子轨；未打帧属性不占行。属性数值统一在「当前姿态」参数列表编辑，收起子轨也能正常打帧。角色动画库编辑单个角色的可复用动画；多角色、图片和音效编排在本句演出里进行。

预览站位与构图可以临时切换，不会修改角色默认值。拖动时间标尺、输入播放头秒数或用前后关键帧按钮定位；可缩放时间轴、适配整个动画。在播放头修改位置、缩放、旋转或不透明度，或者直接拖立绘，只有改过的属性会打帧。同属性同刻更新已有帧。属性旁的菱形添加／移除当前帧；展开后的菱形可以拖动，右键可改到达这一帧的缓动（包括瞬切）、复制或删除。拖动立绘时先预览，松手提交，Esc 取消；一次拖动只需撤销一次。选择与展开相互独立，展开／收起不修改工程或播放头。

叠加值以本次播放的实例姿态为基准，横纵位置、缩放、不透明度在界面中以百分点表示，旋转以度表示。固定值是该属性的绝对目标，不乘偏移幅度。不包含固定帧的旧曲线沿用原采样器。两种模式混用时先换算到同一坐标再插值。

当前姿态中的「导入角色站位…」把所选站位计算为播放头处的位置关键帧；保留已有帧的叠加／固定模式，不修改缩放、旋转或不透明度。它保存当前位置数值，不持续绑定站位预设。上方的「预览站位」只改变试播起点，不写关键帧。本句演出及旧角色姿态关键帧也有相同导入入口。

显示／隐藏角色可选择同一个动画库。选了动画后，可以只播动画、先过渡后动画，或同时播放。等待时长分别为动画时长、两者之和、两者中的较大值。串行离场先完全淡出时，后面的动作仍计时但不可见。

剧情指令 `@播放角色动画`、蓝图「播放角色动画」以及独立演出时间轴的「接续角色动画」驱动已在场的具体实例。选命名预设时保留引用；「转为本片段手动帧」仅复制本次曲线。没有目标实例时不创建角色，不为不存在的动作等待。完成后保留该实例的末姿态，不改角色资源。

## 工程接口

- `StageAction.kind = 'playActorMotion'`；`characterId`、可选 `instanceId`、`wait`，以及 `motion: {source:'preset', id, duration?, amount?} | {source:'inline', duration, curves, amount?}`。
- 预设 `phase:'any'` 不限定使用阶段；`phase:'enter'/'exit'` 的旧记录不强迁。显示／隐藏调用可选 `blend:'skip'/'after'/'parallel'`。帧可选 `mode:'add'/'fixed'`。帧时间 `at` 为 `0..1`。
- `src/core/actor-motion.ts` 的 `resolveActorClip(project, action)` 供编排器获取实际片段；`recordActorMotionPose(curves, progress, basePose, changedPose, 'add'|'fixed', amount=1)` 返回稀疏新曲线；`sampleActorMotion` 和 `sampleBlendedActorMotion` 为固定播放头采样。
- `src/core/actor-motion-format.ts` 的 `characterUsesUniversalMotion`、`actionUsesUniversalMotion`、`nodeUsesUniversalMotion`、`commandUsesUniversalMotion` 供总工程格式判定复用；18/19 等历史格式不应仅因已有旧角色动画而升本轮版本。
- Ren’Py 的 `vn_play_actor_motion(character_id, instance_id, clip, wait=False)` 与 `vn_actor_clip_seconds(...)` 用于在同一实例上播放／规划。`vn_actor_show_named_image` 在保留动画时钟的同时绘制当前外观。

## 验收入口

单测：`tests/universal-actor-motions.test.ts`、`tests/character-motions.test.ts`。开发版 Electron：`scripts/verify-character-motions-editor.ts`；真实 SDK：`scripts/verify-character-motions-runtime.ts`。通过 `VNS_ARTIFACT_ROOT` 指向本批专属目录。本页是创作与接口说明，不是执行通过证明；结果以本批统一验收记录为准。
