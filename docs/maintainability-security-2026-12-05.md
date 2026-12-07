# 可维护性与桌面安全整理

本轮已完成桌面权限边界、异步编辑写回和重复媒体响应实现的整理，并通过最终类型检查、构建、全量单测与真实Electron验收。开发版已构建，安装版未更新，未提交或推送。最终审计为[passed-with-cleanup-exception](../artifacts/maintainability-security-2026-12-05/final-audit.json)：功能检查通过，单测临时目录的删除被自动审批拒绝。

## 已确认的问题

- 主编辑器与副窗口共用 preload，部分主工程 IPC 未核对调用窗口、主 frame 和受信入口；仅禁止弹出新窗口不足以阻止当前窗口导航。
- 文本菜单剪切／粘贴等待剪贴板时，旧回调可能在输入、撤销、切换或卸载后提交旧全文。
- 普通素材与已校验素材各有一份范围请求和响应头实现，普通路径漏掉 `nosniff`；流读取没有始终遵守调用者提供的取消信号。
- 菜单外框不越界不能证明末项可达；截图前额外等待也可能改变之前断言的画面。

## 修复与边界

窗口权限收口到`desktop-window-security.ts`、`desktop-ipc-policy.ts`和`desktop-ipc.ts`：每次调用核对已登记窗口角色、主frame和当前精确入口URL，拒绝未知通道、导航后的不受信页面、子frame及伪造回复。主编辑器、资源、扩展、AI和界面预览的合法能力分别保留；不是简单缩减preload暴露的函数。窗口同时阻止非入口导航、弹窗及webview。拒绝导航也不会提前关闭仍在使用的副窗。

媒体只合并响应头与范围解析，保留普通本机文件、扩展指纹验证、网络授权逐块读取的不同生命周期。四类响应统一`nosniff`和禁止脚本执行的CSP；SVG仍能作为图片正常显示，作为文档打开时其脚本被阻止，不对图片正文做替换。取消信号覆盖响应返回后的文件／网络流读取。

文本菜单剪切／粘贴增加会话、修订和请求次序保护。期间继续输入、编辑后撤销回原文、切换模式或卸载都会使旧结果失效，最后一次请求才可提交；正常操作保持一次撤销。只共用小型失效机制，不把全文、折叠投影和蓝图引用重映射合并成同一粘贴算法。

菜单验收新增真实滚动、末项命中和上层遮挡检查，包含会失败的裁切／遮挡反例。截图前的关键状态检查在最后等待之后执行；预期安全拒绝日志按具体来源和正则单独登记，其余renderer错误仍使验收失败。

关键词检索、源码调用链及反例测试不能证明整个仓库和所有第三方依赖绝无恶意代码。本轮未发现可以确认为故意植入的恶意实现，修复的是已证实的越权面、异步写回风险和实现漂移。可信Node/Python插件具有明确指纹授权，普通受限组件不因此获得完整系统权限；独立进程或Node `vm`不等于操作系统安全沙箱。

经验已写入[工程维护与合并经验](engineering-lessons.md)，并在`AGENTS.md`顶部设为修改前必读。文档区分可共用的纯逻辑与不能合并的权限、状态和失败语义，记录13条实际教训及兼容代码退出条件。保留必要的旧工程、存档与运行解释器；没有为了减行数强行重写全部编辑器或合并三套执行器。

## 最终验证

证据根为`artifacts/maintainability-security-2026-12-05`，以下均为本轮记录，不沿用此前任务的通过结论。

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 最终类型检查 | 通过 | [typecheck-03](../artifacts/maintainability-security-2026-12-05/validation/typecheck-03.log) |
| 最终完整开发构建 | 通过，含类型检查 | [build-04](../artifacts/maintainability-security-2026-12-05/validation/build-04.log) |
| 相关回归 | 50／50；后续安全专项7／7 | [focused-01](../artifacts/maintainability-security-2026-12-05/validation/focused-01.log)、[focused-02](../artifacts/maintainability-security-2026-12-05/validation/focused-02.log) |
| 最终全量单测 | 5643项，5634通过、0失败、9跳过，约432秒 | [unit-all-02](../artifacts/maintainability-security-2026-12-05/validation/unit-all-02.log) |
| Electron安全 | 6项通过：12次越权拒绝、导航／frame限制、导航后权限复核、SVG、合法保存与关闭 | [security](../artifacts/maintainability-security-2026-12-05/editor/run-6ZM47Q/security/report.json) |
| Electron文本与菜单 | 剪贴板6项、菜单反例1项通过 | [clipboard](../artifacts/maintainability-security-2026-12-05/editor/run-uNsuUJ/clipboard/report.json)、[menus](../artifacts/maintainability-security-2026-12-05/editor/run-uNsuUJ/menus/report.json) |
| 最终截图目检 | 8／8，含浅色缩窗文本菜单 | [逐图记录](../artifacts/maintainability-security-2026-12-05/validation/visual-review.json) |

9项跳过为两项Windows符号链接权限限制和七项未配置原作素材的旧饿殍本机夹具；未算作通过。构建保留既有Zod注释与大分块警告。桌面安全报告中只有一条明确预期的SVG sandbox拒绝日志，三个最终模块的非预期renderer错误均为空。AI检查为离线界面，没有发送请求；剪贴板延迟注入只发生于隔离页面，未改真实系统剪贴板。

权限反例核对主工程文件字节和会话未变，没有单独保存autosave文件字节前后快照，不能扩大宣称这一项已被实测。SVG既检查实际图片显示，也通过CDP只读DOM核对原标题未变、脚本仍在，并要求出现真实拦截日志。

3342份输入和175件构建产物已记录。最终构建与桌面验收使用的175件产物逐字节一致；构建后的唯一源码输入差异是安全验收夹具的预览页面与布局修正，已由typecheck-03和editor-08补验，产品未再变化。两份真实作品及原／当前哀鸿、饿殍共六份主文件指纹与本轮基线相同。基线在初步实现后记录，不冒称全部改动前源码快照。95份运行时源未变，本轮不重复Ren’Py真机测试，也不借此前原生结果充当新证据。

## 保留的失败与补验

- editor-01暴露真实启动缺陷：空开发URL错误地通过`??`进入URL解析。修复为保持原有空值回退，增加空环境变量单测。
- editor-02／03暴露真实导航副作用：提前触发的旧清理监听关闭副窗。修复只在合法入口导航时清理，补拒绝后所有窗口仍可用的断言。剪贴板夹具同时清除上一例的旧通知，避免误报。
- editor-04的SVG探针也被sandbox禁止执行。改用CDP只读DOM检查，没有放宽CSP。
- editor-05等待已自行关闭AI窗口的IPC回复，改为核对真实close事件；不改变权限策略。
- editor-06的13项交互通过，但目检发现预览传错页面编号；editor-07补正确ID后又发现测试文字叠在native标题上。夹具显式选择custom布局，检查起点、可见内容和错误提示；editor-08六项安全检查及五图通过。最终文本／菜单取editor-06已通过的七项，重复运行不重复计数。
- build-03只因QA的Electron事件联合类型重载报错；显式分别注册监听后build-04通过。所有失败日志、截图和trace均保留。

## 清理与剩余范围

八次桌面尝试的20个明确隔离目录已自清并核对不存在，20条Electron进程记录均正常关闭、退出0，无强制兜底；自有活动验收进程为0。见[清理目录核对](../artifacts/maintainability-security-2026-12-05/validation/cleanup-census.json)及[清理结果](../artifacts/maintainability-security-2026-12-05/validation/cleanup-final.json)。保留报告、截图、trace与日志。

**`E:\Project\Visual Novel Studio\editor\artifacts\maintainability-security-2026-12-05\check-temp`的精确递归删除被自动审批以`blocked by policy`拒绝，命令未执行。** 此后禁止进入、枚举、存在性探测、复用、重试、换工具或删除父级绕过，不得再运行本轮`validation/check.mjs`；不能称全部临时产物已清。

这次整理没有审计全部第三方依赖，也没有证明所有大型模块都已拆解完毕。后续按实际变更逐步抽离职责，优先保留可证明的兼容边界；新增IPC必须通过统一角色注册器，新增异步写入必须有失效反例，视觉交付必须同时具备真实交互、截图前断言与最终目检。
