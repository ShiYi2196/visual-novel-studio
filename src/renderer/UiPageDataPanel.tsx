import { useLayoutEffect, useMemo, useRef } from 'react';
import { ArrowUpRight, Search, X } from 'lucide-react';
import type { BlueprintGraph, BlueprintValue, Project } from '../core/model';
import type { BlueprintNodeType } from '../core/blueprint';
import { uiPageInterface, uiPageInterfaceKnown } from '../core/ui-page-interface';
import { BlueprintVariables } from './BlueprintVariables';
import { UiPageInterfaceEditor } from './UiPageInterfaceEditor';
import { useUiLibrarySections } from './UiLibraryHeading';
import { UiEventDetail, UiEventDetailHost, UiEventSidebarProvider, useUiEventSidebar, type UiPageSectionFocus } from './UiEventSidebar';
import { createUiAuthoringSession } from './ui-authoring-session';
import type { Commit } from './editor';
import './ui-page-data-panel.css';

interface Props {
  project: Project; pageId: string; graph?: BlueprintGraph; commit: Commit; disabled?: boolean;
  add?: (type: BlueprintNodeType, properties?: Record<string, BlueprintValue>) => void;
  onNotice?: (message: string) => void;
  onOpenGraph?: (section: 'interface' | 'state', memberId?: string) => void;
}

export function UiPageDataPanel(props: Props) {
  const sidebar = useUiEventSidebar();
  const session = useMemo(createUiAuthoringSession, [props.project.id, props.pageId]);
  if (sidebar) return <UiPageDataDirectory {...props} />;
  return <UiEventSidebarProvider key={props.project.id + '/' + props.pageId} session={session} fallback="graph:none">
    <UiPageDataSettings {...props} />
  </UiEventSidebarProvider>;
}

function UiPageDataSettings(props: Props) {
  const sidebar = useUiEventSidebar()!;
  return <div className="ui-page-data-settings" aria-label="页面数据">
    <div className="ui-page-data-search"><Search size={13} aria-hidden="true" /><input type="search" aria-label="搜索页面数据" placeholder="搜索名称…" value={sidebar.search} onChange={event => sidebar.setSearch(event.target.value)} />{sidebar.search && <button type="button" aria-label="清除页面数据搜索" onClick={() => sidebar.setSearch('')}><X size={13} /></button>}</div>
    <div className="ui-page-data-layout">
      <UiPageDataDirectory {...props} />
      <div className="ui-page-data-details"><UiEventDetailHost /></div>
    </div>
    <UiEventDetail id="graph:none" title="数据详情"><p className="ui-page-data-empty">选择一项编辑，或点击分组右侧的 ＋ 新建。</p></UiEventDetail>
    {props.onOpenGraph && <button type="button" className="ui-page-index-row" aria-label="在事件图中使用页面数据" onClick={() => props.onOpenGraph?.(sidebar.active.startsWith('variable:page:') ? 'state' : 'interface', sidebar.active)}><span>在事件图中使用</span><ArrowUpRight size={13} aria-hidden="true" /></button>}
  </div>;
}

function UiPageDataDirectory({ project, pageId, graph, commit, disabled, add, onNotice }: Props) {
  const sidebar = useUiEventSidebar()!;
  const sections = useUiLibrarySections('vns-ui-page-data-collapsed-v1');
  const root = useRef<HTMLDivElement>(null), handled = useRef<UiPageSectionFocus | undefined>(undefined);
  const group = (id: string) => sidebar.search.trim() ? { ...sections(id), collapsed: false } : sections(id);
  const definition = uiPageInterface(project, pageId);
  const focus = sidebar.sectionFocus;
  useLayoutEffect(() => {
    if (!focus || focus.pageId !== pageId || handled.current === focus) return;
    const firstInput = definition?.inputs[0], firstOutput = definition?.outputs[0], firstVariable = project.ui.pageVariables?.[pageId]?.[0];
    const member = focus.memberId;
    const validMember = member && [...(definition?.inputs.map(input => `page-input:${pageId}:${input.id}`) ?? []), ...(definition?.outputs.map(output => `page-output:${pageId}:${output.id}`) ?? []), ...(project.ui.pageVariables?.[pageId]?.map(variable => `variable:page:${pageId}:${variable.id}`) ?? [])].includes(member);
    const selected = validMember ? member : focus.section === 'state' ? `variable:page:${pageId}:${firstVariable?.id ?? ''}` : !uiPageInterfaceKnown(definition) ? `page-interface:${pageId}:recover` : firstInput ? `page-input:${pageId}:${firstInput.id}` : firstOutput ? `page-output:${pageId}:${firstOutput.id}` : `page-interface:${pageId}:empty`;
    const key = selected.startsWith('variable:') ? 'variables' : selected.startsWith('page-output:') ? 'outputs' : 'inputs';
    sections('page-data-' + key).reveal();
    sidebar.select(selected, true); handled.current = focus;
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => {
      const target = root.current?.querySelector<HTMLElement>(`[data-page-data-group="${key}"]`);
      target?.scrollIntoView({ block: 'nearest' }); target?.querySelector<HTMLElement>('.ui-library-toggle')?.focus({ preventScroll: true });
      sidebar.setSectionFocus(undefined);
    }); });
    return () => cancelAnimationFrame(frame);
  }, [focus, pageId]);
  return <div ref={root} className="ui-page-data-catalog" aria-label="页面数据目录">
    <div className="ui-page-data-groups">
      <UiPageInterfaceEditor project={project} pageId={pageId} graph={graph} commit={commit} add={add} embedded disabled={disabled}
        groups={{ inputs: group('page-data-inputs'), outputs: group('page-data-outputs') }}
        between={<BlueprintVariables project={project} pageId={pageId} graph={graph} commit={commit} canAddNode={!!add && !!graph && graph.nodes.length < 512 && !disabled} add={add ?? (() => undefined)} onNotice={onNotice ?? (() => undefined)} source="page" disabled={disabled} collapse={group('page-data-variables')} />} />
    </div>
  </div>;
}
