# 选项列表的分类折叠

已完成按钮功能、添加组件与分组长下拉的分类折叠，并通过统一检查、真实Electron操作及9张截图目检。[最终审计](../artifacts/collapsible-choice-menus-2026-12-07/final-audit.json)状态为 `passed-with-cleanup-exception`：功能验收通过，检查缓存删除被策略拒绝。

## 使用方式

- 按钮的「点击时」功能菜单、添加组件菜单和带分类的长下拉框使用可折叠分类标题，显示名称、箭头与选项数量。
- 搜索时自动展开匹配分类；搜索中仍可手动折叠。清空搜索恢复原浏览状态。同一菜单关闭重开保留浏览折叠状态，重建字段或重新启动不保证保留。
- 搜索栏旁两个图标分别展开／折叠全部分类。普通列表上下键导航、左右键切换分类，回车选择，Esc取消；搜索输入的左右键保留光标编辑。
- 按钮功能以名称和来源为主，说明随悬停或键盘焦点显示在菜单底部。功能分类仍由原功能／资源定义，折叠不改分类或执行逻辑。
- 分组长下拉仍按原选项身份提交，虚拟滚动、禁用项、输入法、取消与保存撤销沿用现有规则。

## 实现边界

分类展开状态和轻量标题／键盘操作共用，三个菜单各自保留业务权限、选择与提交规则。公共下拉按真实option身份提交，分组标题不能作为值写入；同名分类分别处理。重复名称和值保留序号，分类不在每条右侧重复显示，避免挤掉辨识信息。

原有已经可折叠的节点／页面选择器未重写。短原生select和游戏画布控件仍保持原输入行为。初次打开默认全部展开；搜索中的左右方向键保留文字光标移动，同一菜单重开保留折叠，不承诺跨重建／重启保存。

## 验收结果

证据根：`artifacts/collapsible-choice-menus-2026-12-07`。

| 检查 | 最终结果 | 记录 |
| --- | --- | --- |
| 类型检查 | 通过，最终构建再次执行tsc | [typecheck-01](../artifacts/collapsible-choice-menus-2026-12-07/validation/typecheck-01.log) |
| 相关回归 | 37项通过，0失败／0跳过 | [focused-01](../artifacts/collapsible-choice-menus-2026-12-07/validation/focused-01.log) |
| 分发文档链接 | 3项通过 | [docs-01](../artifacts/collapsible-choice-menus-2026-12-07/validation/docs-01.log) |
| 开发构建 | build-02通过 | [构建日志](../artifacts/collapsible-choice-menus-2026-12-07/validation/build-02.log) |
| 真实Electron | 7项通过，渲染错误0 | [最终报告](../artifacts/collapsible-choice-menus-2026-12-07/editor/run-cQKqZi/menus/report.json) |
| 截图目检 | 9张逐张通过 | [逐图记录](../artifacts/collapsible-choice-menus-2026-12-07/validation/visual-review.json) |

真实操作覆盖按钮分类单独／批量折叠、关闭重开、搜索恢复、键盘左右上下与Enter／Esc、取消无写入、选择动作一次撤销重做、添加组件取消无挂载、深浅199px栏、屏幕边缘与首末项实际可点、保存重开。公共长选择框使用明确标注的隔离DOM夹具：1505个选项初始仅渲染17项，验证同名分类、重复值原始索引、禁用分组、IME、源移除与普通／短下拉。

最终3467份源码／脚本／测试等输入和181件构建输出与build-02快照完全相同；98个运行时文件及6份真实作品／原和当前模板主文件与基线相同。基线在部分实现完成、统一验证前采集，不冒充整轮源码修改前的基线。本轮仅改作者界面，未重跑全量单元测试和Ren’Py实机；未改schema或工程格式。构建保留既有Zod注释与大块体积提示。**开发版已构建，安装版未更新。**

## 验收中修正的问题

1. editor-01重开测试先切换了设计页面，导致菜单重建，不能用于检验同一菜单状态保留。修正为从原按钮关闭再打开，保留失败记录，未扩大产品承诺。
2. editor-02交互全通过，但目检发现公共下拉在右侧重复显示分类，占位导致重复值序号被省略。产品移除重复分类文字，加入序号实际宽度断言，editor-03深浅截图均完整显示。见[失败目检记录](../artifacts/collapsible-choice-menus-2026-12-07/validation/visual-editor-02.json)。

## 清理

三次桌面尝试的3个隔离scratch目录已清理并核实不存在；5条Electron主进程记录均正常退出0，无强制回退，自有验证进程0。报告、日志和截图保留。

精确删除 `E:\Project\Visual Novel Studio\editor\artifacts\collapsible-choice-menus-2026-12-07\check-temp` 被自动审批拒绝：`blocked by policy`，命令未执行。该目录保留，不得再访问、探测、枚举、复用、重试或经其他工具／父目录绕过；见[清理记录](../artifacts/collapsible-choice-menus-2026-12-07/validation/cleanup-final.json)。
