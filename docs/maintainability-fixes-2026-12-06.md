# 异常恢复与代码职责整理

本轮针对已确认的维护问题完成实现、统一检查、真实Electron验收和截图核对。开发版已构建，安装版未更新，未提交或推送。[最终审计](../artifacts/maintainability-fixes-2026-12-06/final-audit.json)为`passed-with-cleanup-exception`：功能验证通过，单测临时目录的删除被自动审批拒绝。

## 范围与不变量

- 音频试听会话独立管理加载、就绪、取消、失败和Blob释放。只有加载成功才允许复用；加载失败、播放失败和超时都能用同一编辑参数重试。剪辑算法和试听／导出共用PCM保持不变。
- 主按钮的颜色和尺寸各司其职。深浅主题的普通、悬停、焦点、禁用状态一起检查；图片和音频另存、其他紧凑主按钮共用规则。
- PNG和WAV保留各自校验与IPC权限，只共用绝对路径、同目录临时写入、拒绝覆盖与清理事务。
- 纯数据拷贝与工程变更传播分离，既有导出继续兼容。解除基础图标按钮、常驻音量字段对父编辑器的反向依赖，不重写模型或移除旧工程解释器。
- 工作区开关、打开的编辑页与工程切换后的偏好恢复移出App。关闭页面不删除资源，文本转换失败不关闭当前页面，工程保存和试玩生命周期不改变。

## 最终验证

| 检查 | 结果与证据 |
| --- | --- |
| 类型检查与开发构建 | [build-03](../artifacts/maintainability-fixes-2026-12-06/validation/build-03.log)通过，包含`tsc --noEmit`；保留既有Zod注释与分块大小警告 |
| 相关回归 | [focused-01](../artifacts/maintainability-fixes-2026-12-06/validation/focused-01.log)，53通过、0失败、0跳过 |
| 全量单测 | [unit-all-02](../artifacts/maintainability-fixes-2026-12-06/validation/unit-all-02.log)，5787项：5778通过、0失败、9既有跳过 |
| 用户文档链接 | [docs-01](../artifacts/maintainability-fixes-2026-12-06/validation/docs-01.log)，3项通过，不修改检查器或分发清单 |
| 真实Electron | [editor-05报告](../artifacts/maintainability-fixes-2026-12-06/editor/run-m5SZtY/report.json)，维护6项＋音频7项，13项通过；renderer及console错误为空 |
| 图片核对 | [visual-review](../artifacts/maintainability-fixes-2026-12-06/validation/visual-review.json)，15张通过：9张最终图重新目检，6张与本轮已目检通过的图逐字节相同，审计再次核验 |
| 指纹 | [build-03](../artifacts/maintainability-fixes-2026-12-06/validation/build-03.json)与[final-01](../artifacts/maintainability-fixes-2026-12-06/validation/final-01.json)的3436输入、181产物完全一致；98份runtime与6份真实作品／模板主文件相对基线未改 |

桌面覆盖同一音频参数在加载失败后重新试听、真实解码及播放进度、剪辑撤销、试听和WAV逐字节一致、重新导入保存重开、PNG尺寸与同名拒绝、保存忙碌状态、独立资源窗、页签关闭／恢复、关闭最后一页和同窗工程隔离。主按钮在深浅主题的普通／悬停／键盘焦点状态最低文字对比度为10.59:1；忙碌按钮禁用另行检查，不把降低透明度的禁用状态冒称达到该对比度。

原生文件选择器由隔离夹具返回路径，后续受限IPC、真实写盘、同名保护和重新导入照常执行。没有把音频数值检查称为人工音质评价。此次没有修改游戏运行时，未重复Ren’Py实机。全量后仅修改桌面QA就绪定位器及文档；最后build-03重新覆盖最终QA源码，181件输出与桌面验收所用build-02逐字节一致。

## 结构边界

`asset-audio-playback.ts`负责试听资源生命周期，`AssetAudioEditor`保留编辑事务和呈现。`media-copy-write.ts`只负责不可覆盖写入，不合并格式校验、原生选择器与窗口权限。`clone-data.ts`只依赖Immer，旧`project-mutation`导出继续可用；`IconButton`及`RuntimeBindingField`由父子编辑器共同依赖。

`useWorkspaceNavigation`及其纯状态转换负责打开的页签、当前编辑页、关闭偏好和工程身份。App继续负责在关闭前刷新编辑、校验文本转换及选择相邻工作区，不把这些业务失败语义隐藏进一个万能导航函数。

本轮不更改工程格式、音频DSP算法、导出PCM、组件权限或旧工程解释器。没有引入新的文件覆盖策略；保存副本仍拒绝既有同名文件。音频后台Worker的异常恢复、模型初始化环和扩展schema环需要各自可复现的失败证据再处理，本轮不以大规模合并代替核实，也不将局部整理宣称为全仓库安全审计。

静态扫描移除仅类型导入后，循环组由审查时的10组减至8组，本轮解除了基础控件经剧情表单返回自身、常驻逻辑编辑器与音量名单互相导入两条环。模型／扩展schema、剧情采样、预制体等既有循环仍保留；不宣称全仓库无环，后续应按初始化及业务边界分别处理。1287份TS／TSX的最终扫描与第一次扫描结果相同，精确模块集合见[依赖记录](../artifacts/maintainability-fixes-2026-12-06/validation/dependencies-final.json)。

## 早期验证记录

- `focused-01`：53项通过。
- `typecheck-01`：拆出IconButton后遗漏同文件内部使用所需的本地导入，另一个测试mock参数缺少类型标注；均已修正。失败日志保留，不计为通过。
- `unit-all-01`：5787项，5777通过、1失败、9跳过。唯一失败是此前用户指南引用未分发的内部弹窗验收文档；保留使用说明，移除失效内部链接，`docs-01`三项复验通过。工程经验文档不在用户文档分发清单，未为通过检查增加内部材料或修改链接检查器。
- `editor-01`：真实播放器失败后重试通过，两个模块随后都因验收颜色解析错误停止。浏览器返回归一化的`color(srgb …)`，旧测试把它当0～255；改用共享浏览器sRGB像素转换，文字对比度阈值仍为4.5:1。
- `editor-02`：13项操作通过，15张截图逐张检查，其中两张工作区仍处于懒加载提示，不能作为最终呈现证据。已补实际画布、资源行和编辑页内容可见断言；[本次目检记录](../artifacts/maintainability-fixes-2026-12-06/validation/visual-editor-02.json)保留原失败截图。
- `build-02`：包含最终TypeScript检查并通过。与`build-01`相比，仅三份QA脚本输入改变，181件构建产物逐字节相同；没有将截图问题归为产品变更或重跑游戏引擎验收。
- `editor-03`：补充的就绪断言错误要求未启用画布的夹具显示画布；实际已正确打开逻辑组件表单，失败截图保留。改为明确检查该工程已有的音频设置及总音量来源，继续要求真实内容可见，不改工程或放宽超时掩盖错误。
- `editor-04`：常驻表单检查已通过；资源页默认仅显示当前文件夹，夹具图片位于子文件夹，新增图片就绪断言因此失败。截图显示资源列表实际已加载；脚本明确选择“全部匹配”后再找图片，产品默认筛选保持不变。
- `unit-all-02`：5787项，5778通过、0失败、9既有跳过；9跳过包括2项Windows符号链接权限、7项未指定本机旧饿殍素材的可选夹具。此后仅修改桌面QA定位器及记录，不改产品或单测。

## 清理与后续接手

五次桌面运行的10个隔离`scratch`目录均已清理，并按各次报告中的显式路径复核不存在；18条Electron主进程记录均正常退出0，没有强制退出回退。本轮检查进程为0。日志、截图、处理后音频样本及指纹作为验收证据保留，失败次数不累加为通过用例。

**`E:\Project\Visual Novel Studio\editor\artifacts\maintainability-fixes-2026-12-06\check-temp`的精确`Remove-Item -Recurse -Force`删除被自动审批以`blocked by policy`拒绝，命令未执行。禁止后续进入、枚举、存在性探测、复用、重试、换工具或删除父级绕过；不得再运行本轮`validation/check.mjs`。** 详见[清理记录](../artifacts/maintainability-fixes-2026-12-06/validation/cleanup-final.json)及[进程记录](../artifacts/maintainability-fixes-2026-12-06/validation/process-final.json)。

新增经验31～34记录资源就绪与缓存键、公共样式职责、依赖方向、工作区加载证据和用户文档分发边界，见[工程经验](engineering-lessons.md)。剩余八组循环依赖按具体初始化与业务边界继续评估，不以本轮完成替代全仓库重构或供应链安全审计。
