import { useMemo } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import type { Project } from '../core/model';
import { gameData, gameListData, gameLists } from '../core/game-data';
import { uiPageCapabilities, type UiPageCapabilities, type UiPageCapability } from '../core/ui-page-capabilities';
import { uiPageParameterTypes } from '../core/ui-page-interface';
import { UiPropertyGroup } from './UiPropertyGroup';
import { useUiInspectorGroupActive } from './UiInspectorContext';
import './ui-page-capabilities.css';

function Configured({ entries, empty }: { entries: UiPageCapability[]; empty: string }) {
  return entries.length ? <dl>{entries.map(item => <div key={item.id} data-page-capability-id={item.id}>
    <dt>{item.name}</dt><dd>{item.detail}</dd>
    {item.sources.length <= 2 ? <dd>{item.sources.join('、')}</dd> : <dd><details><summary>{item.sources.length} 处使用</summary>{item.sources.join('、')}</details></dd>}
  </div>)}</dl> : <p>{empty}</p>;
}

function Parameters({ entries, inputs }: { entries: UiPageCapabilities['inputs']; inputs?: boolean }) {
  return entries.length ? <dl>{entries.map(parameter => <div key={parameter.id} data-page-capability-id={parameter.id}>
    <dt>{parameter.name}</dt><dd>{uiPageParameterTypes[parameter.dataType]}{inputs && (parameter.required ? ' · 必填' : ' · 可选')} · {parameter.defaultText === '无默认值' ? parameter.defaultText : '默认：' + parameter.defaultText}</dd>
  </div>)}</dl> : <p>{inputs ? '没有声明打开参数。' : '没有声明关闭结果。'}</p>;
}

export function UiPageCapabilityDetails({ value, pageId }: { value: UiPageCapabilities; pageId: string }) {
  return <div className="ui-page-capabilities" aria-label="页面数据与操作" data-page-capabilities={pageId}>
    <section data-page-capability-section="host"><h4>游戏提供</h4>
      {value.hostData.length ? <dl>{value.hostData.map(item => <div key={item.id} data-page-capability-id={item.id}><dt>{item.name}</dt><dd>{item.detail}</dd></div>)}</dl> : <p>此页没有专属的游戏数据。</p>}
      {!!value.hostActions.length && <details><summary>系统操作</summary><ul>{value.hostActions.map(name => <li key={name}>{name}</li>)}</ul><p>取决于打开方式、显示的系统内容和玩家状态。</p></details>}
      <details><summary>各页可读取的游戏数据</summary><dl>{gameData.filter(entry => !entry.list).map(entry => <div key={entry.key}><dt>{entry.name}</dt><dd>{entry.description}</dd></div>)}
        {gameLists.map(list => <div key={list.key}><dt>{list.name} · 数据列表</dt><dd>仅在重复行内读取：{gameListData(list.key).map(entry => entry.name).join('、')}。</dd></div>)}</dl></details>
    </section>
    <section data-page-capability-section="data"><h4>本页已接入的数据</h4><Configured entries={value.data} empty="控件和蓝图没有直接关联数据。" /></section>
    <section data-page-capability-section="actions"><h4>本页已配置的操作</h4><Configured entries={value.actions} empty="控件和蓝图没有直接配置操作。" />
      {!!value.actions.length && <p>实际是否执行，取决于控件状态、解锁条件及蓝图分支。</p>}
      {value.notes.map(note => <p key={note}>{note}</p>)}
    </section>
    {value.interfaceKnown ? <><section data-page-capability-section="inputs"><h4>打开时传入</h4><Parameters entries={value.inputs} inputs /></section>
      <section data-page-capability-section="outputs"><h4>完成时返回</h4><Parameters entries={value.outputs} />
        {!!value.outputs.length && <p>只交给等待关闭的调用方；取消时使用默认值，不广播事件。</p>}
      </section></> : <p role="status">此页面接口版本不受支持，未解读其输入与结果。</p>}
  </div>;
}

function CurrentPageCapabilities({ project, pageId }: { project: Project; pageId: string }) {
  const active = useUiInspectorGroupActive();
  const value = useMemo(() => active ? uiPageCapabilities(project, pageId) : undefined, [project, pageId, active]);
  return value && <UiPageCapabilityDetails value={value} pageId={pageId} />;
}

export function UiPageCapabilitiesGroup({ project, pageId }: { project: Project; pageId: string }) {
  return <UiPropertyGroup id="page-capabilities" title="页面数据与操作" icon={<ArrowLeftRight size={15} />} summary="接收、操作与返回" searchKeywords="能接收 发出 操作 游戏数据 变量 接口 发言人 台词 结果 绑定" lazy>
    <CurrentPageCapabilities project={project} pageId={pageId} />
  </UiPropertyGroup>;
}
