# 本地扩展与《饿殍》示例验收

> 这是扩展**第一版格式**的验收记录，保留作历史依据。扩展随后改成了「包即工程」，按钮名称（如「制作界面扩展…」「补齐缺失图片」）和可分享的范围都已变化，当前状态以[包即工程验收记录](package-foundation-2026-11-23.md)为准。

2026-11-23，叙事工坊开发版。底部「资源管理器」右侧的「扩展」可给已有作品添加页面及数值蓝图。添加不自动换页，换页不改剧情；「制作界面扩展…」可以将受支持的对话页或选项页连同图片分享给另一个工程。见[操作指南](project-extensions.md)及[本机示例打开方式](hungry-lamb-local-sample.md)。没有打包、发布或改动「我的视觉小说1」。

## 统一验证

| 检查 | 结果 | 本机证据 |
| --- | --- | --- |
| 开发版构建、TypeScript | `corepack pnpm build` 通过；最终验收脚本的独立类型检查通过。桌面验收实际加载 `index-DTvnCeS3.js`。 | [构建日志](../artifacts/local-extensions-2026-11-23/validation/build-04.log)、[类型检查](../artifacts/local-extensions-2026-11-23/validation/typecheck-final.log) |
| 扩展与相邻模块专项 | 45 项：44 通过，1 跳过，无失败。覆盖扩展内容、生命周期、文件读写、页面制包、旧模板、中性运行时及页面库。 | [专项日志](../artifacts/local-extensions-2026-11-23/validation/focused-final.log) |
| 全量回归 | 2978 项：2976 通过，1 失败，1 跳过。失败为既有的蓝图演出参数不透明度字段测试（`tests/blueprint-parameter-reference-fields.test.ts:206`）；该断言没有在组件树中找到预期的数值输入，并非扩展检定失败。跳过项为本机无权创建文件符号链接的用例，不作通过处理。 | [全量日志](../artifacts/local-extensions-2026-11-23/validation/all-03.log) |
| 真实 Electron 桌面 | 9/9 组通过，两个独立编辑器配置，4 张截图。 | [桌面报告](../artifacts/local-extensions-2026-11-23/desktop/run-Onr2KV/report.json)、[更新时保留作者修改](../artifacts/local-extensions-2026-11-23/desktop/run-Onr2KV/02-update-with-local-edit.png) |
| 真实 Ren’Py 游戏 | 两套布局各 2 条分支：4/4 用例、60/60 断言通过；原生页 28 条，行旅页 32 条，保留 12 张原始截图。 | [游戏报告](../artifacts/local-extensions-2026-11-23/runtime/2026-11-23T05-45-10.546Z-86812a/report.json)、[原生日志](../artifacts/local-extensions-2026-11-23/runtime/2026-11-23T05-45-10.546Z-86812a/native-runtime.log)、[行旅日志](../artifacts/local-extensions-2026-11-23/runtime/2026-11-23T05-45-10.546Z-86812a/custom-runtime.log) |

## 实际验证了什么

- **不会误改作品。** 从底栏找到两份内置包、选择本地包、预览和取消；核对取消后工程字节不变。添加后核对原剧情、变量和页面；实际删除隔离副本的一张项目图片，用「补齐缺失图片」恢复原字节，不改工程 JSON。
- **能改、能分享，也能收回。** 单独换对话页、恢复原控件、重新采用；实际从编辑器导出一张携图页面并试装。未转换的原生页不能导出，不会冒充可分享的页面。通过界面工作区改名、留草稿、保存、升级；新版默认保留作者修改。另存为后用没有该本地包的全新编辑器配置打开，画布能解码工程自己的图片。正在使用的修改页不能直接移除；解除关联后画面、剧情和图片保留。
- **换皮不改分支。** 原生试玩从正式示例复制工程数据和四张图片；一份恢复原对话页及选项页，另一份重新采用行旅页。每次从主菜单开始，向游戏中实际选项按钮的焦点矩形发送鼠标点击，不直接跳到目标节点。日志记录「怎样准备过夜」分别到「火星重新亮起」和「递出水囊」，两者自然汇合到「天色将明」并回到主菜单。
- **换皮不改检定。** 仅在隔离副本加入普通函数蓝图和调用者。两套布局均得到属性值 9、难度 7 → 差值 2、通过；属性值 4、难度 7 → 差值 −3、未通过。另核对生成游戏的署名：保留原作素材说明和实际使用的检定；只在使用行旅页时列行旅，不夹带《哀鸿》或开发机绝对路径。

[满穗对白实机画面](../artifacts/local-extensions-2026-11-23/runtime/2026-11-23T05-45-10.546Z-86812a/dialogue-preview.jpg) · [两个可点击选项](../artifacts/local-extensions-2026-11-23/runtime/2026-11-23T05-45-10.546Z-86812a/custom/screenshots/branch-one-choices.png)。截图来自本地试玩，不是界面设计稿。示例及含原作美术的截图限本机使用，不能因为布局允许分享就推定美术也获准分发。

## 范围与清理

本版不是在线市场或任意代码插件。旧《哀鸿》完整模板仍是可选项；其 13 类页面和章节演出没有全部迁出，已有作品不会被自动改成扩展实例。后续优先级见[设计补充](game-kits-and-packages-design-2026-11-23.md#首版试玩后补充的优先级)。

桌面验收的隔离工程和编辑器配置、原生验收的编译副本和隔离存档，均由各自脚本清理，最终报告无清理错误。正式示例、开发版构建、报告和截图保留。以下三个本轮临时位置的删除被环境策略拒绝，未再尝试；不将其记为清理完成：

- `editor/artifacts/local-extensions-2026-11-23/validation/unit-temp`（本轮全量及专项单测）。
- `editor/artifacts/validation/unit-temp/extension-library-unit`（较早专项使用的目录；未复查残留内容）。
- `%LOCALAPPDATA%/Temp/vns-hungry-lamb-asset-review-20261123`（人物素材比对）。
