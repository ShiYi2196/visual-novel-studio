import { useMemo, useState } from 'react';
import { ArrowRightLeft, Code2, GitBranch, Layers3 } from 'lucide-react';
import type { Project, UiComponent } from '../core/model';
import { convertUiLegacyControllerToComponent, convertUiLegacyScriptToComponent, uiLegacyComponentEntries } from '../core/ui-legacy-component-conversion';
import { uiComponentRouteSummary } from '../core/ui-behavior-graph';
import { uiControllerSlotSource } from '../core/ui-controller-schema';
import { assertUnlocked, templatePage } from '../core/ui-component-templates';
import type { Commit } from './editor';
import { UiPropertyGroup } from './UiPropertyGroup';
import './ui-legacy-component-card.css';

const eventStageNotes = {
  beforeClick: '先执行组件的点击事件，再执行此点击前事件图；转入组件会改变原有顺序。',
  onClick: '页面点击回调与组件点击事件处在不同执行阶段；保持原回调位置。',
  onShow: '页面显示回调与组件显示事件的触发主体不同；保持原页面回调。',
} as const;

export function UiLegacyComponentCard({ project, component, peers, pageId, commit, disabled, onOpenGraph, onOpenEventGraph }: {
  project: Project;
  component: UiComponent;
  peers: UiComponent[];
  pageId: string;
  commit: Commit;
  disabled?: boolean;
  onOpenGraph?: (graphId: string) => void;
  onOpenEventGraph?: (graphId: string) => void;
}) {
  const [message, setMessage] = useState('');
  const entries = useMemo(() => uiLegacyComponentEntries(project, peers, component, pageId), [project, peers, component, pageId]);
  if (!entries.length) return null;

  const convert = (entryId: string, kind: 'script' | 'controller') => {
    if (disabled) return;
    try {
      const result = commit(kind === 'script' ? '转换旧脚本挂载为自定义组件' : '转换旧页面控制器为自定义组件', draft => {
        const page = templatePage(draft, pageId);
        const found = page?.components.find(item => item.id === component.id);
        if (!page || !found) throw new Error('挂载对象或页面已变化。');
        assertUnlocked(page, found);
        if (kind === 'script') convertUiLegacyScriptToComponent(draft, page.components, found, entryId);
        else convertUiLegacyControllerToComponent(draft, page.components, pageId, found);
      }, { separate: true });
      if (result !== false) setMessage('已转换；可用一次撤销完整恢复。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const controller = component.controller;
  return <UiPropertyGroup id={`legacy-component-${pageId}-${component.id}`} title="旧逻辑（只读兼容）" icon={<Layers3 size={15} />} summary={`${entries.length} 个旧入口`} defaultOpen searchKeywords={['旧脚本挂载 页面控制器 点击前 点击时 页面显示 兼容 转换']}>
    <div className="ui-legacy-component-card">
      <p className="ui-legacy-component-note">旧入口保留原始数据与执行阶段；只有能证明语义一致的项目才开放单步转换。</p>
      {entries.map(entry => <article className="ui-legacy-component-entry" key={`${entry.kind}:${entry.id}`} data-legacy-kind={entry.kind}>
        <div className="ui-legacy-component-entry-heading">
          {entry.kind === 'script' ? <Code2 size={14} /> : <GitBranch size={14} />}
          <strong>{entry.name}</strong>
        </div>
        <small>{entry.detail}</small>
        {entry.kind === 'event' && <small>{eventStageNotes[entry.id as keyof typeof eventStageNotes]}</small>}
        {entry.kind === 'script' && entry.graphId && onOpenGraph && <button type="button" className="text-button" onClick={() => onOpenGraph(entry.graphId!)}>打开原脚本</button>}
        {entry.kind === 'event' && entry.graphId && onOpenEventGraph && <button type="button" className="text-button" onClick={() => onOpenEventGraph(entry.graphId!)}>打开原事件图</button>}
        {entry.kind === 'script' && entry.behaviorId && <>
          {entry.conversionProblem ? <small className="ui-legacy-component-reason">暂不可转换：{entry.conversionProblem}</small>
            : <button type="button" className="ui-legacy-component-convert" disabled={disabled} onClick={() => convert(entry.behaviorId!, 'script')}><ArrowRightLeft size={14} /> 转为自定义组件</button>}
        </>}
        {entry.kind === 'controller' && <>
          {controller?.routes.map((route, index) => <small className="ui-legacy-component-route" key={`${route.kind}:${route.targetId}:${index}`}>
            {index + 1}. {uiComponentRouteSummary(uiControllerSlotSource(route), project)} → {peers.find(peer => peer.id === route.targetId)?.name || peers.find(peer => peer.id === route.targetId)?.text || route.targetId}
          </small>)}
          {entry.conversionProblem ? <small className="ui-legacy-component-reason">暂不可转换：{entry.conversionProblem}</small>
            : <button type="button" className="ui-legacy-component-convert" disabled={disabled} onClick={() => convert(entry.id, 'controller')}><ArrowRightLeft size={14} /> 转为路由组件</button>}
        </>}
      </article>)}
      {message && <p role="status" className="field-hint">{message}</p>}
    </div>
  </UiPropertyGroup>;
}
