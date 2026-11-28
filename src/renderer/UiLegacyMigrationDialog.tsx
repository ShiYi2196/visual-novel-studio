import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Project } from '../core/model';
import { inspectLegacyUiMigration, type LegacyUiMigrationOptions } from '../core/ui-project-migration';

export function UiLegacyMigrationDialog({ project, pageId, hasLocalLegacy, disabled, onApply, onClose }: {
  project: Project; pageId?: string; hasLocalLegacy: boolean; disabled: boolean;
  onApply: (options: LegacyUiMigrationOptions) => boolean; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [currentOnly, setCurrentOnly] = useState(!!pageId && hasLocalLegacy);
  const [includePageMedia, setIncludePageMedia] = useState(false);
  const [error, setError] = useState('');
  const options = useMemo<LegacyUiMigrationOptions>(() => ({ scope: currentOnly && pageId ? { pageId } : 'all', includePageMedia, skipUnsupported: true }), [currentOnly, pageId, includePageMedia]);
  const preview = useMemo(() => {
    try { return { plan: inspectLegacyUiMigration(project, options) }; }
    catch { return { problem: '无法生成无损迁移预览。原工程未更改，请检查页面引用或缩小迁移范围。' }; }
  }, [project, options]);
  const { plan } = preview;
  useEffect(() => {
    const element = dialog.current, previous = document.activeElement;
    element?.showModal();
    return () => { element?.close(); if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true }); };
  }, []);
  const apply = () => {
    if (!plan?.canApply || disabled) return;
    try {
      if (onApply(options)) onClose();
      else setError('此次修改未提交。可以重新查看预览，或取消并保留当前工程。');
    } catch { setError('未能无损迁移，未提交任何修改。请检查页面引用或缩小范围后重试。'); }
  };
  return createPortal(<dialog ref={dialog} className="page-connection-dialog" aria-labelledby="legacy-migration-title" onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={event => event.stopPropagation()}>
    <header><h2 id="legacy-migration-title">旧版控件迁移为对象＋组件</h2></header>
    <div className="page-connection-body">
      <fieldset><legend>迁移范围</legend>
        <label><input type="radio" name="legacy-migration-scope" checked={currentOnly} disabled={!pageId} onChange={() => { setCurrentOnly(true); setError(''); }} />当前页面</label>{'　'}
        <label><input type="radio" name="legacy-migration-scope" checked={!currentOnly} onChange={() => { setCurrentOnly(false); setError(''); }} />整个作品</label>
      </fieldset>
      {!!project.ui.instances?.length && <p className="muted">同一页面在基础及派生方案中的覆盖会一起迁移，保留各自的内容和隐藏关系；同一控件按编号计一次。</p>}
      <label><input type="checkbox" checked={includePageMedia} onChange={event => { setIncludePageMedia(event.target.checked); setError(''); }} /> 同时迁移旧版标题音乐、对白继续提示、标题背景与按钮默认音效到页面组件</label>
      {plan && <>
        <p role="status">发现旧版控件 {plan.legacyCount} 个：将拆分图文按钮 {plan.buttonSplitCount} 个，转换其他控件 {plan.controlCount} 个，保留 {plan.skipped.length} 个。</p>
        <p>自动更新动画轨道引用 {plan.remappedAnimations} 处、蓝图节点引用 {plan.remappedBlueprints} 处。点击事件保留原交互编号，不计作改写。</p>
        {plan.pages.length > 0 && <section><h3>涉及页面</h3><ul>{plan.pages.map(page => <li key={page.pageId}>{page.pageName}：旧控件 {page.legacyCount} 个，拆分按钮 {page.buttonSplitCount} 个，保留 {page.skippedCount} 个</li>)}</ul></section>}
        {includePageMedia && <section><h3>将迁移的旧版页面媒体</h3>{plan.legacyMediaItems.length ? <ul>{plan.legacyMediaItems.map(item => <li key={item.kind}>{item.label}</li>)}</ul> : <p>所选范围内没有可安全迁移的页面媒体。</p>}<p className="muted">已有组件不会被覆盖；缺少素材、没有合法的对白文字目标或与派生方案冲突时，保留旧配置。</p></section>}
        {plan.skipped.length > 0 && <details open><summary>跳过的控件及原因（{plan.skipped.length}）</summary><ul>{plan.skipped.map(item => <li key={item.pageId + ':' + item.componentId}><strong>{item.name}</strong>（{plan.pages.find(page => page.pageId === item.pageId)?.pageName}）：{item.reason}</li>)}</ul></details>}
        {!plan.canApply && <p className="muted">此范围没有可应用的修改。</p>}
      </>}
      {(error || preview.problem) && <p role="alert" className="game-flow-error">{error || preview.problem}</p>}
      <p>本次迁移记为一步撤销记录，可使用 Ctrl+Z 完整恢复，且不会自动覆盖原文件。</p>
    </div>
    <footer><div className="spacer" /><button type="button" className="small-button" onClick={onClose}>取消</button><button type="button" className="primary" disabled={disabled || !plan?.canApply} onClick={apply}>开始迁移</button></footer>
  </dialog>, document.body);
}
