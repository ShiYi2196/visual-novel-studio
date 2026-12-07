# 哀鸿界面预设名称前缀

已完成命名验收并采用到本机当前哀鸿模板。12个界面页面与3个节点外观预设添加「哀鸿 · 」前缀，298份素材文件字节不变；仅采用命名，未隐式转换旧弹窗。[采用记录](../artifacts/editable-dialog-contracts-2026-12-06/aihong-names/adopted.json) · [来源列表](../artifacts/editable-dialog-contracts-2026-12-06/aihong-names/source-inventory.json) · [最终审计](../artifacts/editable-dialog-contracts-2026-12-06/final-audit.json)。

本机新建「哀鸿模板」实际取 `%APPDATA%/visual-novel-studio/templates/aihong@current/project.vns.json`，该文件使用资源文档协议6、正文格式42；页面和组件需按索引读回，主文件里的空数组不代表页面没有对象。来源目前有12个哀鸿页面和3个节点外观预设，实际预制体定义与界面动画预设均为0。常驻对象画布和6个已停用系统页不在本次改名范围。

已采用「哀鸿 · 原名称」：标题、对话、选项、存读档、设置、对话历史、确认对话框、画廊、音乐室、语音收藏、剧情流程图、章节标题；三个外观预设为主线框、回忆框、结局框。页面地址、对象身份、布局、按钮文案、素材、逻辑、预制体修订和运行行为不变。外观预设在剧本标题中的显示名同步更新，保留编号和正文。当前正文已经高于系统页面改名所需格式28，因此无需提升格式。

命名依据是已确认的页面成员身份、外观预设ID与原图片ID。作者已改过的名称或图片、名字冲突均保留并记入 `skipped`；同名自建资源不参与。前缀已存在时不重复添加。函数只生成独立副本，不挂入工程打开流程，旧作品不会自动改名。

通用内置 `studio.base@1.1.0` 中20份预制体和3份组件由 `scripts/lib/official-base-package-content.ts` 与 `src/core/ui-system-prefabs.ts` 生成，明确不含哀鸿素材。该包及其生成器本次未修改。已撤下的哀鸿结构包没有访问、枚举或探测，也不恢复发布。只读取了本机 `local.aihong-interface@1.0.0` 与 `@1.0.1` 的精确缓存清单位置，两者不存在；不据此推断整个包库没有其他版本。

未来通过本机哀鸿专用生成器创建的模板使用相同名称规则。新制作的 `local.aihong-interface` 包在自己的交付副本里给页面、主题、外观预设、明确声明的预制体及界面动画预设加前缀，并同步预制体实例基准名称。其他包、组件、章节演出及未声明自建资源不改变。界面包默认版本升为1.0.2，避免用1.0.1表达不同的交付内容；既有包文件和本机缓存不改写。

## 验收与采用记录

名称回归覆盖纯改名范围、引用、幂等、同名自建资源反例、实例基准和包身份，并检查真实导出副本。最终统一全量5765项、0失败；类型检查和build-02通过。真实Electron两项名称检查通过，实际页面目录显示11个在用前缀页面，资源管理器另含章节标题，共12页；三项外观预设、磁盘名称和稳定引用由保存读回检查。[桌面报告](../artifacts/editable-dialog-contracts-2026-12-06/editor/run-igqSTR/aihong/report.json)和两张截图已目检。

采用前检查来源、候选、全部素材与带指纹的[验收记录](../artifacts/editable-dialog-contracts-2026-12-06/aihong-names/accepted.json)，重新计算纯改名结果并完整比较。先生成完整回退，再使用带修订保护的现有保存事务更新当前模板。没有恢复稿冲突、来源漂移或跳过项。

| 记录 | SHA256 |
| --- | --- |
| 采用前当前模板／完整回退主文件 | `94ec39de9bae4a407bc229b8a260dcac73d33ef520012aa2cf19e35309c513d5` |
| 已验收候选／采用后当前模板主文件 | `61d2d0c3f2dd7b1f81bbe99bc732e130da0a21a725ea0d58708db7aeae16b5d9` |

完整回退保留于`artifacts/editable-dialog-contracts-2026-12-06/aihong-names/rollback-aihong-names`；新建哀鸿作品使用当前模板的新名称，已创建作品不会自动改名。原哀鸿、两份饿殍模板及真实作品0／1主文件指纹未改。

候选目录`E:\Project\Visual Novel Studio\editor\artifacts\editable-dialog-contracts-2026-12-06\aihong-names\candidate-aihong-names`及同轮`check-temp`精确删除均被自动审批`blocked by policy`拒绝，命令未执行。两处已登记禁碰，禁止访问、枚举、存在性探测、复用、重试、换工具或删除父级绕过；不得再运行本轮准备／采用脚本。报告、截图和完整回退主动保留，51个其他隔离目录已清并复核。[清理记录](../artifacts/editable-dialog-contracts-2026-12-06/validation/cleanup-final.json)。
