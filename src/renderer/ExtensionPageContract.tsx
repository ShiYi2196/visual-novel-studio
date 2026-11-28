import { useMemo, useState } from 'react';
import type { Project } from '../core/model';
import type { ExtensionPageContent, ExtensionPageSlot } from '../core/extension-state';
import { describeUiPageCapabilities, type UiPageCapabilities } from '../core/ui-page-capabilities';
import { uiPageParameterTypes } from '../core/ui-page-interface';

interface PageProps { project: Project; slot: ExtensionPageSlot; content: ExtensionPageContent }

function ContractBody({ project, slot, content }: PageProps) {
  const info = useMemo(() => describeUiPageCapabilities(project, `ui:${slot}`, content), [project, slot, content]);
  const parameters = (items: UiPageCapabilities['inputs']) => items.length ? <dl>{items.map(parameter => <div key={parameter.id}>
    <dt>{parameter.name}</dt><dd>{uiPageParameterTypes[parameter.dataType]}{parameter.direction === 'input' && (parameter.required ? ' · 必填' : ' · 可选')} · {parameter.defaultText === '无默认值' ? parameter.defaultText : `默认：${parameter.defaultText}`}</dd>
  </div>)}</dl> : <p>未声明</p>;
  return <div className="extension-contract-body">
    {info.interfaceKnown ? <><section data-extension-page-inputs><h5>打开时传入</h5>{parameters(info.inputs)}</section>
      <section data-extension-page-outputs><h5>正常完成时返回</h5>{parameters(info.outputs)}</section></> : <p>接口版本不受支持，未解读输入和返回值。</p>}
    <section data-extension-page-actions><h5>已配置的操作</h5>{info.actions.length ? <dl>{info.actions.map(item => <div key={item.id}><dt>{item.name}</dt><dd>{item.sources.join('、')}</dd></div>)}</dl> : <p>没有单独配置的操作</p>}</section>
    {info.data.length > 0 && <section><h5>已配置读取</h5><dl>{info.data.map(item => <div key={item.id}><dt>{item.name}</dt><dd>{item.detail} · {item.sources.join('、')}</dd></div>)}</dl></section>}
    {info.hostActions.length > 0 && <p>系统操作：{info.hostActions.join('；')}。</p>}
    {info.notes.map(note => <p key={note}>{note}</p>)}
    {(info.inputs.length > 0 || info.outputs.length > 0) && <p>同一页的所有界面方案共用声明，每次打开单独取值。{info.outputs.length > 0 && '取消时返回默认值，不提交暂存结果。'}</p>}
  </div>;
}

export function ExtensionPageContract({ project, name, slot, content, id }: Omit<PageProps, 'content'> & { id: string; name: string; content: ExtensionPageContent | (() => ExtensionPageContent) }) {
  const [expanded, setExpanded] = useState(false);
  return <details className="extension-page-contract" data-extension-page-contract={id} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>{name} · 数据与操作</summary>
    {expanded && <ContractBody project={project} slot={slot} content={typeof content === 'function' ? content() : content} />}
  </details>;
}
