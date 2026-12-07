# 资源管理器与剧情目录职责精简

用户确认移除资源管理器中的「场景／小章节」条目，剧情仍由剧本目录管理。资源主工作区、Ctrl+空格抽屉、独立窗口及类型筛选、搜索、收藏共用同一资源目录，统一不再列出小章节。

背景图片仍是资源，素材用途分类中的 `scene` 仍表示背景素材，不能误删。工程 `scenes`、章节、段落、进入逻辑、稳定标识以及蓝图 `switchScene` 的目标选择与运行逻辑继续保留；不提升工程格式，不自动重写旧工程。

旧资源目录内保存的 `scene:…` 归档和收藏不再生成条目。过期键的移动／删除是无操作；删除原归档文件夹只清理归档目录，不能删掉其原先指向的剧情。已有独立窗口补丁与引用保护继续保留。

资源文件夹中原有的「场景」名称仍可能出现，它是背景素材的归档目录。本轮移除的是以剧情小章节生成的资源卡片与类型筛选，不批量改名用户目录，也不改背景素材分类。

## 验证结果

全部实现后统一验证，开发版已构建，安装版未更新。[最终审计](../artifacts/resource-story-separation-2026-12-02/final-audit.json)。

- [相关回归](../artifacts/resource-story-separation-2026-12-02/validation/focused-01.log) 51 项通过，0 失败、0 跳过，覆盖资源目录、搜索、扩展／预制体目录、独立窗口补丁、工程资源和剧情结构。
- [开发构建](../artifacts/resource-story-separation-2026-12-02/validation/build-01.log) 通过，含类型检查；最后只修正桌面脚本定位与样例出口，再次 [typecheck-02](../artifacts/resource-story-separation-2026-12-02/validation/typecheck-02.log) 通过。入口为 `index-B6SWVNI1.js`，保留原有 Zod 注释和分包体积警告。
- [实际 Electron](../artifacts/resource-story-separation-2026-12-02/editor/run-tehyCA/resources/report.json) 五项通过：完整资源页、Ctrl+空格抽屉、独立窗口、剧情目录与蓝图目标选择、保存重开。深浅主题五张截图均已 [逐张目检](../artifacts/resource-story-separation-2026-12-02/validation/visual-review.json)。
- [最终指纹比较](../artifacts/resource-story-separation-2026-12-02/validation/final-comparison.json)：3084 份输入中，构建后只有本轮桌面验收脚本改变；产品源码与 166 件构建产物不变，桌面实际记录的 160 件应用文件均与构建相符。91 份 runtime 源码与本轮基线相同。本轮没有重复全量单测或 Ren’Py 验收，不引用旧轮结果冒充本轮通过。

首轮桌面 [run-yf2Q9O](../artifacts/resource-story-separation-2026-12-02/editor/run-yf2Q9O/resources/report.json) 完成前三项后，因验收脚本将画布引脚标签误用作属性栏标签而失败；改为实际的「目标场景」，并补齐隔离样例的剧情出口后重跑。备用小章节未从故事入口连入，截图仍保留预期的不可达提示。未通过放宽产品检查消除提示，两轮证据均保留。

## 原件与清理边界

本轮基线至 build-01 时，两份真实作品和两份永久模板的四份主文件哈希一致。桌面验收于北京时间 12 月 2 日 03:16:20 结束；03:18:58 本机哀鸿模板的修改时间发生变化，后续最终核对又发现真实作品 `我的视觉小说1` 的哈希发生变化。详见 [保护文件检查点](../artifacts/resource-story-separation-2026-12-02/validation/protected-checkpoint.json) 与 [最终快照](../artifacts/resource-story-separation-2026-12-02/validation/final-01.json)。

因此不能声称四份原件在整个收尾期间均未变。本轮桌面仅使用独立 fixture、profile、APPDATA 和内容根，保存路径受隔离边界检查；本轮没有向真实工程或永久模板写入。变更来源没有进一步调查，没有回滚、覆盖原件或重设基线。最终快照保留差异并返回非零状态，源码／构建一致性另行核对。

两份桌面 scratch 已清除并核对不存在，三条 Electron 主进程记录均正常退出 0，活动验收进程为 0。[清理记录](../artifacts/resource-story-separation-2026-12-02/validation/cleanup-final.json)。

**本轮 `E:\Project\Visual Novel Studio\editor\artifacts\resource-story-separation-2026-12-02\check-temp` 的精确删除被自动审批以 `blocked by policy` 拒绝，整条未执行。禁止进入、枚举、存在性探测、复用、重试、换工具或删除父级绕过；不要再运行本轮 `validation/run-check.mjs`。** 不能称本轮临时产物全部清理。报告、截图和日志保留，所有历史清理禁令继续有效。
