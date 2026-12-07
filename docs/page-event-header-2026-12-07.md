# 页面事件标题入口

将“页面设置 → 页面事件”的“事件图”入口移到各事件名称右侧，同排显示。删除原先独占一行的入口工具栏和“触发时机”文字。显示、请求关闭、关闭完成、创建、获得焦点、失去焦点使用同一布局。

折叠时仍可直接打开对应事件图；点击或键盘激活入口不触发折叠。宽栏保留入口数量，窄栏隐藏次要数量文字，优先保证事件名称和事件图入口完整可读。原事件创建、定位、撤销和运行逻辑不变。

已完成，开发版已构建，安装版未更新。[最终审计](../artifacts/page-event-header-2026-12-07/final-audit.json)。

## 验证

- 10项页面事件相关测试、3项分发文档检查通过，0失败、0跳过：[focused-01.log](../artifacts/page-event-header-2026-12-07/validation/focused-01.log)。
- 开发构建（含类型检查）及最终专项脚本类型检查通过：[build-01.log](../artifacts/page-event-header-2026-12-07/validation/build-01.log)、[typecheck-01.log](../artifacts/page-event-header-2026-12-07/validation/typecheck-01.log)。
- 真实Electron四项验收通过：六类事件的标题同排、鼠标与键盘跳转且不误折叠、首次创建可一次撤销重做、深浅199px窄栏、保存重开及同一事件定位。渲染和控制台错误为空：[headers/report.json](../artifacts/page-event-header-2026-12-07/editor/run-HtHden/headers/report.json)。
- 最终四张截图已逐张目检：[visual-review.json](../artifacts/page-event-header-2026-12-07/validation/visual-review.json)。[深色效果](../artifacts/page-event-header-2026-12-07/editor/run-HtHden/headers/01-dark-wide.png)、[浅色窄栏](../artifacts/page-event-header-2026-12-07/editor/run-HtHden/headers/03-codexLight-narrow.png)。

3445项输入和180件产物已留指纹。构建后仅专项脚本修正事件状态取样时机；产品和180件产物与验收构建一致。101个运行时文件、6份受保护作品／模板主文件未变。本轮是呈现与导航入口调整，未重跑全仓单测或Ren’Py；保留既有Zod注释和构建体积提示。

首次Electron在document捕获阶段的microtask过早读取`defaultPrevented`，当时折叠仍关闭且定位正确节点。仅将脚本观察移到完整事件派发后，原断言和产品代码不变，重跑四项通过。首次失败证据保留。

## 清理

两次验收的隔离工程／profile目录已清理并核对不存在，三条Electron主进程记录正常退出，自有验证进程为0。日志、截图和报告保留。

`artifacts/page-event-header-2026-12-07/check-temp`的精确删除被自动审批以`blocked by policy`拒绝，命令未执行。该目录保留为例外，禁止访问、探测、枚举、复用、重试或绕过，不得再运行本轮`validation/check.mjs`。[清理记录](../artifacts/page-event-header-2026-12-07/validation/cleanup-final.json)。
