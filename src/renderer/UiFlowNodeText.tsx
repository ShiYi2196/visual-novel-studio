import { useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { Project, UiButtonState, UiComponent } from '../core/model';
import { flowCaptionParts, type StoryMenuEntry } from '../core/story-menu';
import { editStoryFlowEntry, storyFlowContentEdit, storyFlowOwner, storyFlowSourceLabel } from '../core/story-flow-authoring';
import { Field, IconButton } from './components';
import { UiFlowAuthoringDialog } from './UiFlowAuthoringDialog';
import { UiFlowNodeSample, type FlowCaptionNode } from './UiFlowNodePreview';
import { flowStateNames } from './UiFlowStyleFields';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';

export function UiFlowNodeText({ project, component, previewComponent, entry, node, commit, assetUrl, disabled, localContent, close }: {
  project: Project; component: UiComponent; previewComponent?: UiComponent; entry: StoryMenuEntry; node: FlowCaptionNode;
  commit: Commit; assetUrl: AssetUrl; disabled?: boolean; close: () => void;
  localContent?: { name?: string; write: (draft: Project, expected: string | undefined, name: string | undefined) => boolean };
}) {
  const fallback = entry.title ?? entry.name;
  const current = localContent ? localContent.name : storyFlowOwner(project, entry.owner)?.flowchart?.name;
  const [initial] = useState(current);
  const [parts, setParts] = useState(() => (current ?? fallback).split('｜'));
  const [useTitle, setUseTitle] = useState(current === undefined), [focused, setFocused] = useState(0);
  const [state, setState] = useState<UiButtonState>('idle'), [notice, setNotice] = useState('');
  const fields = useRef<HTMLFieldSetElement>(null);
  const joined = parts.join('｜');
  const next = useTitle || !flowCaptionParts(joined).length ? undefined : joined;
  const captions = flowCaptionParts(next ?? fallback);
  const sample = { ...node, name: captions.join(' ') || fallback, parts: captions.length > 1 ? captions : undefined };
  const rowForPart = parts.flatMap((part, index) => part.trim() ? [index] : []);
  const stale = current !== initial;
  const apply = () => {
    let written = false;
    const result = commit(localContent ? '本图节点文字' : storyFlowContentEdit, draft => {
      if (localContent) written = localContent.write(draft, initial, next);
      else if (storyFlowOwner(draft, entry.owner)?.flowchart?.name === initial) { editStoryFlowEntry(draft, entry.id, { name: next }); written = true; }
    }, { separate: true });
    if (written && result !== false) close(); else setNotice('节点文字已变化。请重新打开后再编辑。');
  };
  const selectRow = (part: number) => {
    const index = rowForPart[part];
    if (index === undefined) return;
    setFocused(index);
    fields.current?.querySelector<HTMLInputElement>(`[data-flow-caption-editor="${index}"]`)?.focus();
  };
  return <UiFlowAuthoringDialog label="编辑节点文字" scope={localContent ? '只影响当前图中的本节点' : '同步到跟随剧本的剧情图'} close={close} actions={<>
    {(notice || stale) && <p role="alert">{notice || '节点文字已变化。请重新打开后再编辑。'}</p>}
    <button type="button" className="small-button" onClick={close}>取消</button>
    <button type="button" className="primary" disabled={disabled || stale || next === initial} onClick={apply}>应用文字</button>
  </>}>
    <div className="ui-flow-dialog-body ui-flow-dialog-split">
      <div className="ui-flow-dialog-scroll">
        <p className="flow-edit-scope">剧情来源 · {storyFlowSourceLabel(project, entry.owner) || fallback}</p>
        <fieldset ref={fields} className="flow-node-text-editor" disabled={disabled || stale} aria-label="当前节点文字">
          {parts.map((part, index) => <div className="flow-node-text-row" key={index} data-flow-text-selected={index === focused ? '' : undefined}>
            <Field label={`文字第 ${index + 1} 段`}><input aria-label={`节点文字第 ${index + 1} 段`} data-flow-caption-editor={index} data-dialog-initial={index === 0 ? '' : undefined} data-flow-node-field={index === 0 ? entry.id : undefined} value={part} placeholder={fallback} maxLength={Math.max(part.length, 120 - joined.length + part.length)} onFocus={() => setFocused(index)} onChange={event => {
              const value = event.target.value;
              setParts(parts.map((text, at) => at === index ? value : text)); setUseTitle(false);
            }} /></Field>
            {parts.length > 1 && <IconButton title={`删除文字第 ${index + 1} 段`} onClick={() => {
              setParts(parts.filter((_, at) => at !== index)); setFocused(Math.min(focused, parts.length - 2)); setUseTitle(false);
            }}><Trash2 size={14} /></IconButton>}
          </div>)}
          <div className="button-row">
            <button type="button" className="small-button" disabled={joined.length >= 120 || !parts.at(-1)?.trim()} onClick={() => setParts([...parts, ''])}><Plus size={14} />添加文字段</button>
            <button type="button" className="text-button" disabled={useTitle} onClick={() => { setUseTitle(true); setParts(fallback.split('｜')); setFocused(0); }}>使用剧情标题</button>
          </div>
        </fieldset>
      </div>
      <aside className="ui-flow-dialog-scroll ui-flow-dialog-preview">
        <h3>节点预览</h3>
        <label className="ui-flow-authoring-state"><span>预览状态</span><select value={state} onChange={event => setState(event.target.value as UiButtonState)}>{Object.entries(flowStateNames).map(([key, name]) => <option value={key} key={key}>{name}</option>)}</select></label>
        <UiFlowNodeSample project={project} component={component} previewComponent={previewComponent} node={sample} state={state} assetUrl={assetUrl} selectedPart={rowForPart.indexOf(focused)} onSelectPart={selectRow} />
      </aside>
    </div>
  </UiFlowAuthoringDialog>;
}
