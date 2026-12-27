import { blueprintTypeNames } from '../core/blueprint';
import type { PageValue, Project, UiPageParameter } from '../core/model';
import { newPageReceiver, pageCallValueType, pageCallVariableMatches } from '../core/page-call-blueprint';
import { needsUiPageInput, uiPageInterface, uiPageParameterDefault } from '../core/ui-page-interface';
import { uiPage } from '../core/ui-pages';
import { BlueprintValueInput } from './BlueprintValueInput';

export type PageCallBindings = {
  reads: Record<string, string>;
  writes: Record<string, string>;
  result?: string;
};

export function pageReceiverCount(value: PageCallBindings) {
  return Object.keys(value.writes).length + Number(!!value.result);
}

function changed(map: Record<string, string>, id: string, value?: string) {
  const next = { ...map };
  if (value === undefined) delete next[id]; else next[id] = value;
  return next;
}

type Port = Pick<UiPageParameter, 'name' | 'dataType'>;

function ParameterPicker({ project, port, label, selected, onChange, receive = false, taken }: {
  project: Project; port: Port; label: string; selected?: string; onChange: (id: string) => void; receive?: boolean; taken?: Set<string>;
}) {
  const choices = project.variables.filter(variable => pageCallVariableMatches(variable, port.dataType));
  const missing = selected && selected !== newPageReceiver && !choices.some(variable => variable.id === selected);
  return <select aria-label={label} value={selected ?? ''} onChange={event => onChange(event.target.value)}>
    <option value="">{receive ? '不接收' : choices.length ? '选择作品参数' : '请先在参数集添加' + blueprintTypeNames[port.dataType] + '参数'}</option>
    {receive && <option value={newPageReceiver}>＋ 新建参数「{port.name}」</option>}
    {missing && <option value={selected} disabled>原参数已失效，请重新选择</option>}
    {choices.map(variable => <option key={variable.id} value={variable.id} disabled={selected !== variable.id && taken?.has(variable.id)}>
      {variable.name}{variable.persistent ? '（本机保存）' : ''}{selected !== variable.id && taken?.has(variable.id) ? ' · 已接收其他结果' : ''}
    </option>)}
  </select>;
}

export function PageCallInput({ project, port, value, onValue, bindings, onChange, label }: {
  project: Project; port: UiPageParameter; value?: PageValue; onValue: (value?: PageValue) => void;
  bindings: PageCallBindings; onChange: (next: PageCallBindings) => void; label: string;
}) {
  const selected = Object.hasOwn(bindings.reads, port.id) ? bindings.reads[port.id] : undefined;
  const source = selected !== undefined ? 'variable' : value !== undefined ? 'fixed' : 'default';
  const setSource = (id?: string) => onChange({ ...bindings, reads: changed(bindings.reads, port.id, id) });
  const required = needsUiPageInput(port);
  const fallback = uiPageParameterDefault(port);
  return <div className="page-call-input">
    <span>{port.name}<small>{blueprintTypeNames[port.dataType]}{required ? ' · 必填' : ''}</small></span>
    <select aria-label={'输入来源 · ' + port.name} value={source} onChange={event => {
      const kind = event.target.value;
      setSource(kind === 'variable' ? '' : undefined);
      onValue(kind === 'fixed' ? uiPageParameterDefault(port) : undefined);
    }}>
      <option value="default">{required ? '选择来源' : '页面默认值'}</option>
      <option value="fixed">固定值</option>
      <option value="variable">作品参数</option>
    </select>
    {source === 'variable' ? <ParameterPicker project={project} port={port} label={'读取参数 · ' + port.name} selected={selected} onChange={setSource} />
      : source === 'fixed' ? <BlueprintValueInput project={project} type={port.dataType} label={label + ' ' + port.name} value={value} onChange={onValue} />
      : <span className="muted">{required ? '填入固定值或选择作品参数' : '默认值为 ' + (typeof fallback === 'boolean' ? fallback ? '开' : '关' : fallback === '' ? '空文字' : String(fallback))}</span>}
  </div>;
}

export function PageCallReceivers({ project, pageId, bindings, wait, onChange }: {
  project: Project; pageId: string; bindings: PageCallBindings; wait: boolean; onChange: (next: PageCallBindings) => void;
}) {
  const outputs = uiPageInterface(project, pageId)?.outputs ?? [];
  const count = pageReceiverCount(bindings);
  const taken = new Set(Object.values(bindings.writes));
  if (bindings.result) taken.add(bindings.result);
  if (!wait) return count ? <div className="page-call-receivers" role="alert">已选择 {count} 个接收参数。请改为等待界面关闭，或
    <button type="button" className="text-button" onClick={() => onChange({ reads: bindings.reads, writes: {} })}>清除接收设置</button>。
  </div> : null;
  return <fieldset className="page-call-receivers">
    <legend>接收返回内容{count ? ' · ' + count : '（可选）'}</legend>
    <p className="muted">页面正常完成后才写入参数。取消或跳过时保留原值。</p>
    {outputs.map(port => <div className="page-call-output" key={port.id}>
      <span>{port.name}<small>{blueprintTypeNames[port.dataType]}</small></span>
      {pageCallValueType(port.dataType) ? <ParameterPicker project={project} port={port} label={'接收结果 · ' + port.name} receive taken={taken}
        selected={Object.hasOwn(bindings.writes, port.id) ? bindings.writes[port.id] : undefined}
        onChange={id => onChange({ ...bindings, writes: changed(bindings.writes, port.id, id || undefined) })} />
        : <span className="muted">可在入口蓝图中接线</span>}
    </div>)}
    <div className="page-call-output">
      <span>关闭文字<small>文字</small></span>
      <ParameterPicker project={project} port={{ name: (uiPage(project, pageId)?.name ?? '') + '关闭文字', dataType: 'string' }} label="接收关闭文字" receive taken={taken}
        selected={bindings.result} onChange={id => onChange({ ...bindings, result: id || undefined })} />
    </div>
    {taken.has(newPageReceiver) && <p className="muted">确认后在「故事状态」中新建参数，重名时自动加序号。</p>}
  </fieldset>;
}
