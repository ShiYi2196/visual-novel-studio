# 临时文件清理（2026-12-06）

2026-12-06 分三批清理已确认无用的开发缓存与历史测试临时目录，未改动产品源码、当前开发构建、真实作品或模板。

## 清理结果汇总

| 批次 | 清理范围 | 结果 |
| --- | --- | --- |
| 开发缓存 | `node_modules/.vite`、`.vite-temp`、`.cache/prettier`、`NVIDIA Corporation/umdlogs` | 删除 34 个文件（约 19.57 MiB）及空目录，复核不存在 |
| 历史测试临时目录 | 经用户明确授权重新核实的 100 个 `unit-temp` / `check-temp` / 候选临时目录（含旧 `work/icon-49d2`）及 5 个单测空目录 | 删除 105 个目标、94,009 个文件、6,820 个目录（约 6.81 GiB），复核不存在；另存 2,133 份必要证据快照 |
| 饿殍 `working` 专项 | `artifacts/hungry-lamb-kit-2026-11-27/working/temp`（旧 TSX 缓存与单测假工程） | 删除 1,534 个文件、94 个目录（约 129.66 MiB），复核不存在 |

## 保留内容与当前边界

- **历史复现现场保留**：`artifacts/hungry-lamb-kit-2026-11-27/working` 根目录保留 `collect.ps1`、`prepare-author-copy.mjs`、`validation-env.ps1`、`spine38.js` 共 4 个复现参考文件（约 306 KiB）；`artifacts/stage-viewport-2026-11-25/.../scratch` 保留历史失败现场；`work/` 保留有效工作备份。
- **退役受限目录**：`resources/extensions/studio.aihong-interface-layout` 不属于测试临时目录清理范围，继续禁止访问、探测或删除。
- **文档归档**：精简前的 889 行 `AGENTS.md` 原文归档于 [archive/agent-history-through-2026-12-06.txt](archive/agent-history-through-2026-12-06.txt)；历史逐轮流水账交接归档于 `docs/archive/`。

## 审计与证据索引

- 主清理审计与清单：[final-audit.json](../artifacts/cleanup-and-handoff-2026-12-06/final-audit.json)、[reviewed-plan.json](../artifacts/cleanup-and-handoff-2026-12-06/reviewed-plan.json)、[removal-result.jsonl](../artifacts/cleanup-and-handoff-2026-12-06/removal-result.jsonl)、[empty-result.json](../artifacts/cleanup-and-handoff-2026-12-06/empty-result.json)
- 保留证据映射与首次补充审批记录：[preserved.json](../artifacts/cleanup-and-handoff-2026-12-06/preserved.json)、[supplement-preserved.json](../artifacts/cleanup-and-handoff-2026-12-06/supplement-preserved.json)、[cleanup-exception.json](../artifacts/cleanup-and-handoff-2026-12-06/cleanup-exception.json)
- 饿殍 `working/temp` 清理记录：[before.json](../artifacts/hungry-lamb-working-cleanup-2026-12-06/before.json)、[result.json](../artifacts/hungry-lamb-working-cleanup-2026-12-06/result.json)、[clean-reviewed-temp.ps1](../artifacts/hungry-lamb-working-cleanup-2026-12-06/clean-reviewed-temp.ps1)
