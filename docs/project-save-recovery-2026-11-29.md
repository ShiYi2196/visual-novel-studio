# 保存与恢复边界（R03／R04／R06／P03）

本文记录 2026-11-29 版本。新版界面、事件图和剧本共用工程历史，新写出的恢复快照不再包含独立 `uiDraft`；下文涉及它的段落仅用于理解旧快照。当前入口见[统一保存与兼容恢复](creator-workflow-2026-11-30.md)。

**工作工程按资源保存：**`project.vns.json` 是主索引，界面、参数集、角色、蓝图和预制体等正文位于同级 `工程资源` 分类目录。`Ctrl+S` 先写并核对变动资源，再发布索引；旧备份仍能找到原来的版本。自动恢复稿本身是完整快照。旧单文件及此前的 `界面蓝图` 分页格式仍可读取，打开时不自动改盘；移动和备份必须复制整个工程目录。详见[资源文件与分享](resource-workspace.md#文件定位与分享)。

## 桌面接线

- `ProjectSession.diskRevision` 是加载或保存时取得的磁盘原始字节和文件身份标记；`null` 是已确认文件不存在，`undefined` 是未知。会话自动恢复或赋值时不能重置这个标记。`project-disk-revision.ts` 导出 `readProjectDiskRevision(file)`、`inspectProjectDisk(file)`、`sameProjectDiskRevision(a, b)` 和 `ProjectSaveConflictError`。比较使用 `inspectProjectDisk` 的 `{ revision, value?, name?, projectId?, error? }`，只读原始 JSON，不调用有迁移逻辑的 `loadProject`，不把磁盘内容导入当前会话。
- 普通保存以会话的 `diskRevision` 为预期；另存到异路径时预期不存在（`null`），发现目标已有工程应走同一核对流程。`saveProject(file, project, sourceDir?, beforeCommit?, expectedRevision?, expectedRecovery?)`、`saveNewProject(file, project, expectedRevision?)` 接受预期磁盘标记；不匹配抛 `ProjectSaveConflictError`，`actual` 是这次实际遇到的版本。只有用户确认过该版本才用该值重试；不得在准备写入期间悄悄更新预期。不应对未知版本直接放行普通保存。未知或不可读时应提示另存或核对，非不存在。
- 恢复自动保存：`prepareProjectRecovery(input, rawOptions)`（`project-store.ts`）在 IPC 边界完成解析和身份检查，返回 `{ project, uiDraft, projectDirty, clear }`；`writeProjectRecoveryAtLocation(file, prepared, userData)`（`project-location.ts`）只写已解析快照，并在位置消失时重用同一份序列化数据。`clear` 分支仍按现有队列处理，不调用写入。分别保留现有的工程 ID 与关闭次序检查。
- 重新定位：`ProjectRecoverySnapshot` 是 `{ project, uiDraft?, projectDirty }`；`recoverySnapshotFromSession(session)`、`sameRecoverySnapshot(left, right)`、`continueProjectAtLocation(next, snapshot)`（`project-location.ts`）。历史项目恢复较新版本时比较整个快照；选择继续旧稿后，在队列内迁移恢复副本成功，再更新最近记录和当前会话。目标原文件哈希不匹配时不发布接续，也不改最近记录。
- 当前作品入口调用 `studio.relocateProject(projectPath, { project: history.getProject(), projectDirty: history.dirty, uiDraft: uiDraftChanged(uiDraftRef.current) ? applyUiDraft(history.getProject(), uiDraftRef.current) : undefined })`，不再事后单独 `autosave`。主进程从 `current.project` 解析，验证当前路由和会话 ID；当前快照脏或有草稿时选择保持该快照，干净时如目标磁盘版本不一致应采用返回的 `next` 或明确询问，而不能把干净但过时的内存内容挂到新路径下。
- `chooseSave` 遇原位置消失时，保存入参可能已经合并界面，不能将它再搭配上一次自动保存的旧 `uiDraft`（恢复时旧 UI 可能覆盖更新的已合并 UI）。优先暂存当次渲染器的完整恢复快照；若没有该参数，在 `writes.run` 内校验会话后，有独立草稿时用 `recoverySnapshotFromSession(session)` 原样暂存，无独立草稿时才用本次 `project`。快照仍活跃的编辑由定时恢复补写。采用新位置内容时也应在队列内按 `next.diskRevision` 再查一次，确认最近记录不指向确认之后被替换的文件。
- 主文件原子发布成功之后，轮换旧备份或清理恢复稿失败不再伪装为保存失败。会话携带新 `diskRevision` 和 `compatibilityNotice`，原文件留在通知给出的 `.previous.<uuid>.bak`，已有恢复稿保留。主进程普通保存应展示该通知。`beforeCommit` 两次分别在备份前和备份后调用，现有会话检查与扩展媒体校验无写入副作用。
- 外部改动保护接线：主进程在队列内调用 `writeProjectRecoveryAtLocation(file, prepared, userData, session)`、`discardProjectRecovery(file, userData, session)`，即把当前会话作为最后一参（不要从渲染器接收）。自动恢复写成功后将返回的 `recoveryStamp` 保存到 `session`，清理后置为 `undefined`。原位置缺失分支也用该接口和完整快照。普通保存同一路径把 `session.recoveryStamp` 作为 `saveProject` 第六参；明确覆盖外部主文件也不会顺便删除未知或损坏的草稿。确实保存同一路径、未因备份失败保留恢复文件后，可将保存前的会话传给 `discardOwnedFallbackRecovery(file, userData, previousSession)`，只删除本会话记录且现在仍匹配的私有回退稿。最近项目恢复和重定位查旧稿时把最近项目条目的 `projectId` 或当前快照 ID 作为 `recoverProjectAtLocation` 的第四参；新回退目录按旧路径和作品 ID 隔离，并可读取旧目录。回退恢复时如果原主文件仍存在，由于未核对其身份，不默许下一次覆盖；若主文件确定不存在，则使用 `null`。
- 32 MiB 是正式工程文件（含 `.previous`）最终 UTF-8 读写上限。独立自动恢复封套仍允许两个快照，总计上限为 `2 × 32 MiB + 4096`；这是为了保留尚须拆分、无法正式保存的内容，恢复不能绕过下一次普通保存的 32 MiB 预检和超限提示。
- 首次发布主文件或恢复稿使用同目录临时文件的独占硬链接发布。最后检查后出现同名文件时报告冲突，不覆盖先写者；不支持硬链接的文件系统会明确失败，不能退回覆盖式写入。首次保存和新建未命名作品也按恢复稿归属核对，不再直接删除或覆盖共享的无名草稿。
- 私有恢复稿按路径和工程身份保留最近记录。打开被替换的路径时，可以选择旧作品恢复内容或当前磁盘作品；打开后者仍保留前者的入口。恢复、重新定位、移除记录携带所选工程 ID，主进程核对当前会话或最近记录，不会因当前窗口恰好打开另一部同路径作品而选错草稿。普通 `.previous` 备份不触发额外选择弹窗。

## 统一验收

- 单测优先覆盖 `tests/project-save-boundaries.test.ts`、`tests/project-first-save.test.ts`、`tests/project-location.test.ts`、`tests/project-recovery.test.ts`、`tests/resource-layout.test.ts`。
- P03：`corepack pnpm exec tsx scripts/profile-project-recovery.ts`。保留 `artifacts/code-review-fixes-2026-11-29/autosave-profile/run-*/report.json`，脚本清理其中独立的 `isolated` 目录。对照回放 `39f621d` IPC 与存储层的重复解析；区分解析、序列化和落盘，当前写入计入发布后记录归属，未计入 Electron IPC、位置探测、发布前的归属探测或渲染延迟。正常归属检查只比较文件元数据标记，不重新解析或计算整份工程与恢复稿的哈希。
- 普通 Windows 文件系统不提供按预期版本原子替换的接口。提交前和锁定重试时重验原始摘要可缩小竞态，但无法消除最后一次核对与 `rename` 之间由外部程序造成的极窄窗口。比较超限旧主文件时使用固定大小缓冲流式计算摘要，不解码为工程。
- 历史 `profile-resource-save.ts` 同步新版分离的素材规划与实际复制入口，仅在测量用隔离 bundle 内适配旧基线；本轮不要求重复运行该历史脚本。
