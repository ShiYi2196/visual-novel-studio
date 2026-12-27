import type { Dispatch, SetStateAction } from 'react';
import type { PageValue, Project } from '../core/model';
import { createPageReceivers, type UiPageCallOptions } from '../core/page-call-blueprint';
import { needsUiPageInput, uiPageInterface } from '../core/ui-page-interface';
import { resolveUiPageOpening, type UiPageOpening } from '../core/ui-page-opening';
import { PageCallReceivers, pageReceiverCount, type PageCallBindings } from './PageCallParameterFields';
import { UiPageArgumentsEditor } from './UiPageArgumentsEditor';
import { UiPageOpeningFields } from './UiPageOpeningFields';
import './game-flow.css';

export type PageCallDraft = {
  inputs: Record<string, PageValue>;
  bindings: PageCallBindings;
  opening?: UiPageOpening;
};

export function emptyPageCall(): PageCallDraft {
  return { inputs: {}, bindings: { reads: {}, writes: {} } };
}

export function pageCallOptions(project: Project, pageId: string, draft: PageCallDraft): UiPageCallOptions {
  const { inputs, opening, bindings } = draft;
  return { inputs, opening, inputVariables: bindings.reads, ...createPageReceivers(project, pageId, bindings.writes, bindings.result) };
}

export function pageCallNeedsWait(project: Project, pageId: string, draft: PageCallDraft) {
  return pageReceiverCount(draft.bindings) > 0 && !resolveUiPageOpening(project, pageId, draft.opening).wait;
}

export function PageCallFields({ project, pageId, value, onChange, allowBindings }: {
  project: Project; pageId: string; value: PageCallDraft; onChange: Dispatch<SetStateAction<PageCallDraft>>; allowBindings: boolean;
}) {
  const { inputs, bindings, opening } = value;
  const settings = resolveUiPageOpening(project, pageId, opening);
  const changeBindings = (next: PageCallBindings) => onChange(previous => ({ ...previous, bindings: next }));
  const argumentsEditor = (group: 'required' | 'optional') => <UiPageArgumentsEditor group={group} project={project} pageId={pageId} values={inputs} onChange={next => onChange(previous => ({ ...previous, inputs: next }))}
    label="页面输入" bindings={allowBindings ? bindings : undefined} onBindings={changeBindings} />;
  const configured = uiPageInterface(project, pageId)?.inputs.filter(port => !needsUiPageInput(port) && (Object.hasOwn(inputs, port.id) || Object.hasOwn(bindings.reads, port.id))).length ?? 0;
  const count = configured + pageReceiverCount(bindings);
  return <>
    {argumentsEditor('required')}
    <details className="page-call-extra">
      <summary>更多设置<small>{!settings.wait && pageReceiverCount(bindings) ? '接收结果需等待关闭' : <>{count > 0 && count + ' 项参数 · '}{settings.wait ? '关闭后继续' : '显示后继续'}</>}</small></summary>
      {argumentsEditor('optional')}
      {allowBindings && <PageCallReceivers project={project} pageId={pageId} bindings={bindings} wait={settings.wait} onChange={changeBindings} />}
      <UiPageOpeningFields project={project} pageId={pageId} value={opening} onChange={next => onChange(previous => ({ ...previous, opening: next }))} label="页面接入" />
    </details>
  </>;
}
