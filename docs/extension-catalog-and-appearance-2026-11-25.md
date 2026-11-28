# 扩展列表与独立外观

本轮延续可分享外观，同时按用户要求把扩展页改为「整页浏览 → 点击详情」。本机扩展库仍离线使用，列表不会假装已经连接了线上市场。

## 作者的操作

首页展示扩展卡片，集中显示名称、简介、作者、版本、包含内容和使用状态。搜索和内容筛选用于缩小范围；打开详情之后再添加、采用、恢复或更新。返回列表时保留搜索、筛选与滚动位置。取消影响预览会回到原详情，参数绑定和版本选择继续保留。

「制作扩展」增加两种纯数值的基础主题：对白框高度、对白框不透明度。可以分别分享、采用与恢复，无须配一份空页面或素材。不透明度 0% 为全透明，100% 为完全不透明；它们控制系统对白框，派生方案的对应设置仍优先，自制控件仍按自己的属性显示，玩家的不透明度偏好继续参与最终显示。

节点外观预设可在制作向导中单独选择，携带底图、文字外观及所需素材。接收后进入作品的预设库；同名预设不互相覆盖，添加也不改变剧情节点的预设分配。作者在原有剧情图编辑器中决定哪些节点使用它。更新默认保留本地修改，移除时检查节点、页面和剧本文本等引用。

## 数据边界

- 仍是一份普通工程加扩展清单。增加 `kind: 'flowStyle'`，主题增加 `dialogueHeight` 与 `dialogueOpacity` 槽位，不另建一套节点外观格式。
- 保存新增外观的扩展记录才需要工程格式 8；普通工程已有的高度、不透明度和节点预设不因此升级。上一轮音乐和图标的扩展仍只要求格式 7。
- 预设中未设置的字段继续继承所在剧情图。预设不带走原作章节、剧情节点和节点分配；引用作者剧情的页面仍按原有引用规则检查。
- 扩展来源和许可沿用现有机制。带来源记录的二次打包、线上分发和《哀鸿》模板迁出属于后续工作。

## 验收

全部实现后统一执行，使用当前源码构建与隔离工程，未改安装版或真实作品。[汇总报告](../artifacts/extension-catalog-and-appearance-2026-11-25/report.json)。

| 检查 | 结果 | 报告 |
| --- | --- | --- |
| 最终构建、类型检查 | 通过；JS `index-raxi4JYp.js`，CSS `index-BlBu4S62.css` | [构建](../artifacts/extension-catalog-and-appearance-2026-11-25/build-02.log)、[最终类型检查](../artifacts/extension-catalog-and-appearance-2026-11-25/typecheck-final.log) |
| 全量单测 | 3134 项：3133 通过、0 失败、1 跳过；相关补验 63/63 | [全量](../artifacts/extension-catalog-and-appearance-2026-11-25/unit-full-02.log)、[相关补验](../artifacts/extension-catalog-and-appearance-2026-11-25/targeted-02.log) |
| 整页扩展浏览 | 9 组通过：22 个卡片、搜索、筛选、版本、真实添加／采用／恢复、Esc、560px 窄窗 | [报告](../artifacts/extension-catalog-editor/run-vtkwBW/report.json) |
| 外观制作与使用 | 7 组通过：真实导出、取消不落盘、同名隔离、旧预设编辑器可见、逐项采用／恢复、方案优先 | [报告](../artifacts/extension-appearance-editor/run-EISxBi/report.json) |
| 扩展管理回归 | 10 组通过：参数绑定、采用恢复、素材补齐、本地修改、更新、另存与解除关联 | [报告](../artifacts/package-foundation-2026-11-23/desktop/run-bNYrlj/report.json) |
| 页面接口回归 | 5 组通过：打开输入、返回结果、实际读取与操作、导出与恢复 | [报告](../artifacts/extension-page-interface/desktop/run-HO0LJF/report.json) |
| 音乐／图标回归 | 5 组通过：原两种主题独立制作、采用恢复及源文件哈希 | [报告](../artifacts/extension-theme-editor/run-SxcFDA/report.json) |
| 真实 Ren’Py 游戏 | 6 个状态、63 个原生断言通过；另核对白框顶边／透明度像素、节点底图和另一节点不变 | [最终报告](../artifacts/extension-appearance-runtime/run-8chVrr/report.json) |

桌面共 36 组，均使用最终构建。游戏覆盖原始、只采用高度、两项采用、只保留不透明度、全部恢复和派生方案覆盖；读回采用前的同一个存档，剧情变量和跨周目记录正确，存档文件哈希不变。移除引用检查在两项主题均恢复后执行，确认阻止原因确实是仍有节点使用预设。仅验证本轮合成工程与存档，不外推任意旧档。

目视核对了整页列表、详情、窄窗、现有预设编辑器和游戏截图。浏览示例中的二十个样例包仅供验收，未加入用户扩展库。[列表实图](../artifacts/extension-catalog-editor/run-vtkwBW/01-默认整页网格.png)、[窄窗实图](../artifacts/extension-catalog-editor/run-vtkwBW/08-窄窗列表.png)。

首轮发现并修复连续 Esc 跳过列表的问题：键盘 Escape 由当前视图显式处理，阻止浏览器再次关闭对话框，长按不重复退层；制作向导取消不向父扩展页冒泡。两处单测失败分别为新夹具误用同一对象引用、旧断言仍匹配「页面或蓝图」；修正夹具和文案断言后，相关与全量均通过。外观桌面首轮准备失败是保存工程会整理素材路径，脚本已改为读取保存后的路径。失败报告保留，未降低断言。

## 清理与下一步

九次桌面／游戏专项的隔离目录已由脚本清理并核对不存在，自有验收进程残留为 0，报告、截图、trace 与日志保留。**本轮 `artifacts/extension-catalog-and-appearance-2026-11-25/unit-temp` 的精确 PowerShell 删除被自动审批以 `blocked by policy` 拒绝，整条命令未执行；该路径保留，不得进入、枚举、检查存在性、重试或换工具绕过。** [清理例外](../artifacts/extension-catalog-and-appearance-2026-11-25/cleanup-exceptions.json)。没有检查历史拒绝目录。

这轮补齐交接 B 中剩余的对白框数值与节点预设分享。下一步是 C：拆出《哀鸿》的模板耦合并提供中性默认包，保持老作品打开效果；该迁出尚未实施。再打包来源记录、远程市场与带代码扩展仍是后续工作。
