# 本轮剧本调用运行时接口

此文件记录本轮调用范围的运行契约。范围调用相关12项单测已通过；Ren’Py 8.5.3 实机已通过10个用例、42条断言，并与TS预览的台词顺序和参数逐案一致。最终构建、完整单测和桌面结果统一见[本轮交付记录](story-control-flow-2026-12-04.md)。

- `model.ts` 已加入 `callScope?: { kind: 'passage' | 'scene' | 'chapter', id: string }`、所有故事节点的 `storyOwnerId?: string`，以及条件节点的 `textBlock`（按主代理最终字段要求）。
- 真实使用新字段才要求格式41；旧 `@调用` 和没有 `callScope` 的保存节点保持手动返回。主代理负责旧写法的规范化 `自动返回=否` 及引用表。
- 新调用的所有出口越过所属范围时返回；`剧本调用返回` 提前返回。内部跳转仍受本次调用范围约束，`@返回标题界面` 明确结束整个剧情。旧 `@跳转` 写普通 `next` 与独立 jump 节点保持同样规则。
- `story-call-scope.ts` 已提供 `storyCallMembers`、`storyCallScopeProblem` 和 TS 纯调用栈 `createStoryCallFlow`。段落范围优先使用 `storyOwnerId`，旧结构没有归属字段时只取本段及其后同小章节的隐藏节点，遇下一标题停止。
- `runtime/story-call-runtime.ts` 使用 Ren’Py 原生调用栈的返回标签及深度识别当前故事调用；纯数据元组可随存读档、回退恢复。旧作品未使用有范围调用时不生成此段运行时。
- TS `previewRoute`、`previewStoryPath`、玩家流程图已接通；同一入口按段落／小章节／章节调用具有独立的流程图范围，外层继续路线仅在实际可返回时出现。
- GUI 新建调用默认段落范围；`StoryCallFields` 可切换段落／小章节／章节／旧手动。`story-connection-edit.ts` 改接目标时取目标真实 `storyOwnerId`，不将隐藏节点误当整段所有者。
- 越界检查先于转场／场景状态写入，避免返回后残留一次本不应执行的转场。普通原生调用的额外调用栈深度不会误被当成故事调用；行内路由复用原有 `vn_line_cue_leave` 清理后由节点入口守卫判定。
- 玩家流程图 `vn_flow_replay` 在重建每层原生 `context.call` 前同步登记范围帧，清除旧帧；无 `callScope` 的作品仍生成逐字相同的旧流程图运行时。
- `textUsesStructuredStory` 区分规范化旧调用的 `自动返回=否`，不会只因新显示名称而升级旧存储文本。旧 `@调用` 加 `自动返回=是` 才要求41；新 `@call` 默认自动；全角括号及 `@switch` 与解析器一致；注释中的命令不触发。

## 验证范围

- 新增 `tests/story-call-scope.test.ts`：12项，覆盖范围成员、旧隐藏节点、嵌套／提前／越界／标题、旧手动屏蔽外层、范围流程图、GUI连线、格式、编译标签、实际生成Python辅助函数及流程图重放帧重建。
- 建议相关单测：`corepack pnpm exec tsx --test tests/story-call-scope.test.ts tests/text-control-flow.test.ts tests/player-flow-calls.test.ts tests/player-flow-calls-runtime.test.ts tests/player-flow-calls-layout.test.ts tests/player-flow-call-preview.test.ts tests/preview-route.test.ts tests/ui-story-playback.test.ts tests/compiler.test.ts`。
- 新增 `scripts/verify-story-control-flow-runtime.ts`，固定只允许 `artifacts/story-control-flow-2026-12-04` 及其子目录。默认SDK为 `E:/Tools/renpy-8.5.3-sdk`，支持 `VNS_RENPY_SDK`；证据根可设置 `VNS_ARTIFACT_ROOT=.../story-control-flow-2026-12-04/runtime`。
- 原生脚本实际调用 `applyTextScript` 创建中文条件／分支、英文 if／switch、混合嵌套、改变匹配参数后不贯穿、命中与默认、多层段落调用、小章节／章节调用、旧手动调用、范围内存档／读档／回退以及明确返回标题。还将序列化文本重新解析并对照TS路径，随后逐案对比Ren’Py记录的台词顺序和参数结果。
- 原生预期10案例、42显式断言、14截图；新增玩家流程图直接重放内层段落后逐级自动返回。最终数以真正执行报告为准。脚本会保留原文、重建文本、快照、TS预期、原生trace与截图，并清理本轮自己创建的四个隔离目录。

原生首轮夹具在标题页重复等待不可用的 `MainMenu` 操作而超时；修正为仅在剧情中先返回标题后，全部案例通过。原始失败报告保留。截图证明实际可见内容，完整路径与存读档／回退状态依据断言和trace；二者不互相替代。最终选定报告、指纹和清理状态由交付记录统一登记。

