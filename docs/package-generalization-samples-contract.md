# 原创套件与养成小样

2026-11-28 更新：两个行旅纯界面扩展、中性界面扩展及对应的中性、行旅入门模板均已撤下，只保留玩法与空白起点。下文首版界面包记录仅作历史说明，旧包和模板兼容样本分别位于 `tests/fixtures/retired-extensions`、`tests/fixtures/retired-templates`，不进入默认目录和发行内容；见[随附扩展精简](retired-interface-presets-2026-11-28.md)与[内置模板精简](retired-interface-templates-2026-11-28.md)。

首版样品源码、随附扩展和模板已完成集成。11 月 25 日的生成器 `generate-06`、类型检查 `typecheck-final-07`、样品回归及五次真实游戏验收通过，见[首版验收记录](package-generalization-2026-11-25.md)。11 月 26 日松风玩法包升至 1.1.0，改用直接显示绑定，已用最终共享运行时重新验收；新结果见[本地通用化记录](local-generalization-2026-11-26.md)。

- `scripts/lib/wayfarer-kit.ts` 提供完整17页的原创行旅手札套件、两分支入门模板。
- `scripts/lib/wayfarer-settings.ts` 使用 `compileBehaviorScript` 和 `behaviorScriptPins` 建受限函数：返回音量文字、直接事件写文字、show时读取滑条写文字，以及带单位的普通数值读数。音乐行通过 `eventValueChanged → callFunction → setUiProperty`，音效行直接挂载 `valueChanged`；两行均以 `show` 初始化读数。文字速度显示「字/秒」或「立即显示」，自动等待显示「秒」。页面重新获得焦点时刷新实际值，恢复默认后也同步。
- `scripts/lib/sample-prefab.ts` 只调用公开预制体 API，并通过引用索引将样品编号稳定化；不会创建伪造实例字段。
- `scripts/lib/martial-growth-sample.ts` 为日程、胆识、身法生成三个同源预制体实例，各自绑定变量。养成包提供say页、数值卡片预制体和日程／一次性检定函数；文本故事不进包。数字与结果说明都通过文字属性单向跟随来源，数字设置零位小数；骰点先存入作品变量，后续调用只读已保存结果。未知状态版本拒写。
- `scripts/create-generalization-samples.ts` 现在只生成 `resources/extensions/studio.martial-growth` 与 `resources/templates/studio-martial-growth`；也接受 `--output <隔离目录>`。纯数据构造函数仍供历史兼容测试使用，不会重新生成退役界面包和模板。
- `tests/generalization-samples.test.ts` 核对完整页面、混用与剧情不变、两条设置行、预制体更新保留标题与声道、一次性检定及跨项目变量显式绑定。
- `scripts/verify-generalization-samples-runtime.ts` 共五次真实进程：行旅故事／设置，武侠首次剧情／回退，武侠纸色重开读档，墨蓝换肤后重开同一存档，以及未知状态版本提示且拒写。真实控件读数、两条分支、历史、存读档、一次结算、回退修习、存档文件哈希不变均有断言与截图；finally仅清本次 `samples-runtime/run-*/scratch`。

统一实现后的验证命令：

```powershell
corepack pnpm exec tsx scripts/create-generalization-samples.ts
corepack pnpm exec tsx --test tests/generalization-samples.test.ts
corepack pnpm exec tsx scripts/verify-generalization-samples-runtime.ts
```

验收先完成类型检查／构建；项目窗口发现和打开两个新模板由桌面专项覆盖，样品脚本负责真实游戏。实际通过数和最终资源指纹见主记录。

## 稳定入口与手动验收

- 历史界面样本：`tests/fixtures/retired-extensions/studio.wayfarer-kit/extension.vns.json`；当前玩法清单：`resources/extensions/studio.martial-growth/extension.vns.json`。
- 当前模板入口：项目窗口 → 新建项目 → `松风手札 · 一日入门`（`builtin:studio-martial-growth`）。文件位于 `resources/templates/studio-martial-growth/project.vns.json`；行旅入门已移到历史测试样本中，不再是内置入口。
- 音量预制体 `wayfarer_volume_row`，实例 `wayfarer_music_row`／`wayfarer_sound_row`。内部控件和挂载行为共用编号映射，定位时使用实例的 `ids` 或控件名称，不依赖编号后缀。音乐事件图 `wayfarer_music_changed` 调用 `wayfarer_volume_format`；音效直接挂载 `wayfarer_volume_changed`，show初始化共用 `wayfarer_volume_show`。
- 卡片预制体 `martial_attribute_card` 修订 2，三个实例 `martial_card_day`／`martial_card_courage`／`martial_card_skill`，各自绑定 `martial_day`／`martial_courage`／`martial_skill`。内部控件用实例 `ids` 定位，勿依赖编号后缀。文字属性直接跟随各自绑定的变量，创建与放置预制体会保留显示格式和独立的来源映射。
- 换肤：界面 → 页面选项 → 展开“界面方案” → “选择界面实例”下拉选 `夜行墨蓝（同一玩法）`，值为 `martial_night_scheme`。保存后再运行并读取原存档；不会修改玩法函数或变量。测试脚本对同一作品身份和同一隔离存档执行纸色、墨蓝两次构建／重开。
- 武侠试玩：标题“开始旅程” → 初到松风驿 → 选“守夜巡山（胆识＋2）”或“溪边练步（身法＋2）” → 日程2、对应属性＋2 → 山门检定（保存骰点1..6与总值） → 再次查看（difficulty99仍保留第一次结果） → 来日。函数 `martial_advance_day` 与 `martial_resolve_trial`；一次性状态 `martial_settled`、计数 `martial_settlements`，全部随剧情存档。
- 未知版本：`martial_state_version`初值改为9进行隔离验收。say页 `martial_incompatible_panel`／`martial_incompatible_text`持续提示；advance与resolve在guard不通过时均弹原生确认框提示，确定或取消均只返回旧值。原变量不写入，未转换／迁移存档。

样品实现没有按游戏名称新增引擎分支。模板与扩展的持久数据保留，验收临时产物的清理以本轮主记录为准。

## 实际验收与显示边界

首版原生报告为 `artifacts/package-generalization-2026-11-25/samples-runtime/run-y14Esc/report.json`：5个真实进程、5个用例、76条断言全部通过，退出码均为0；隔离工程、profile和存档所在的scratch已清理，截图与trace保留。该证据只对应首版；1.1.0 的重新验收记录在本地通用化文档。

1.1.0 最终报告为 `artifacts/local-generalization-2026-11-26/samples-runtime/run-ljw75N/report.json`：5 个真实进程、5 用例、76 断言全部通过，退出码均为 0。纸色结算与墨蓝重开同档截图实际显示相同日程、胆识、身法和总值；实际读数、回退和不兼容状态拒写均通过，scratch 已清。十份随附资源与生成源逐字一致，最终源码指纹在验收结束前未变；总记录保存完整审计。

普通文字的 `parameterId` 不会自动显示数值。应在文字属性设置「单向跟随」并选择变量，数字、开关或文字均可直接显示；需要单位或百分比时设置显示格式。1.1.0 的松风数字卡片和检定总值已去掉显示定时蓝图，跟随当前数据更新。日程与检定仍由剧情显式调用，读档／回退不重放页面进入事件的规则保持有效。

夜行方案使用对应的显示绑定并引用相同玩法函数。行旅设置行保留蓝图调用与文本行为的教学示例，恢复设置后的读数刷新发生在确认提交之后，取消仍保持玩家当前值。
