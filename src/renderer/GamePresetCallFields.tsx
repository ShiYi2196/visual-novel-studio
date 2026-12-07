import { useContext, useState } from 'react';
import { NotebookPen } from 'lucide-react';
import { gamePresetCall, type GamePresetStoryNode } from '../core/game-presets';
import { variableValueType, type Project } from '../core/model';
import { uiPageInterface } from '../core/ui-page-interface';
import { errorMessage } from '../core/error-message';
import type { Commit } from './editor';
import { Field } from './components';
import { GamePresetFields } from './GamePresetFields';
import { GamePresetLibrary } from './GamePresetLibrary';
import { EditorPageNavigationContext } from './editor-page-navigation';

export function GamePresetCallFields({ project, node, commit }: { project: Project; node: GamePresetStoryNode; commit: Commit }) {
  const [open, setOpen] = useState(false);
  const openEditorPage = useContext(EditorPageNavigationContext);
  const preset = project.gamePresets?.find(item => item.id === node.presetId), ports = preset && uiPageInterface(project, preset.pageId);
  const scene = !!preset?.scene;
  let problem: string | undefined;
  try { gamePresetCall(project, node); } catch (reason) { problem = errorMessage(reason); }
  const edit = (label: string, change: (target: GamePresetStoryNode) => void) => commit(label, draft => { const target = draft.nodes.find(item => item.id === node.id); if (target?.kind === 'minigame' && target.template === 'preset') change(target); });
  const unbind = (id: string, value?: string) => edit('修改玩法返回参数', target => { const bindings = { ...target.presetOutputs }; if (value) bindings[id] = value; else delete bindings[id]; target.presetOutputs = bindings; });
  return <section className="game-preset-call compact-parameters" aria-label={scene ? '场景交互调用设置' : '玩法调用设置'}><Field label={scene ? '场景交互' : '玩法预设'}><select aria-label="调用玩法预设" value={node.presetId ?? ''} onChange={event => {
    const id = event.target.value; if ((Object.keys(node.presetInputs ?? {}).length || Object.keys(node.presetOutputs ?? {}).length) && !window.confirm('更换预设会清除本节点单独填写的输入和返回参数，继续？')) return;
    edit('选择玩法预设', target => { target.presetId = id || undefined; delete target.presetInputs; delete target.presetOutputs; });
  }}><option value="">选择预设</option>{node.presetId && !preset && <option value={node.presetId}>预设缺失 · {node.presetId}</option>}{project.gamePresets?.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></Field><button type="button" className="text-button" onClick={() => openEditorPage ? openEditorPage(node.presetId) : setOpen(true)}><NotebookPen size={14} />{openEditorPage ? '打开编辑页' : preset?.scene ? '打开场景交互' : '管理玩法预设'}</button>
    {preset && <><GamePresetFields key={`${node.id}:${preset.id}`} project={project} pageId={preset.pageId} layout={preset.editorLayout} values={node.presetInputs} defaults={preset.inputs} onChange={values => edit('填写玩法调用参数', target => { target.presetInputs = values; })} />
    <details className="game-preset-call-results" open={Object.keys(node.presetOutputs ?? {}).length > 0 || undefined}><summary>接收返回内容</summary>{ports?.outputs.map(port => { const current = node.presetOutputs?.[port.id] ?? '', eligible = project.variables.filter(variable => !variable.source && variable.type !== 'asset' && variableValueType(variable) === port.dataType);
      return <Field key={port.id} label={'接收：' + port.name}><select aria-label={'接收结果 ' + port.name} value={current} onChange={event => unbind(port.id, event.target.value)}><option value="">不写入作品参数</option>{current && !eligible.some(variable => variable.id === current) && <option value={current}>原接收参数不兼容 · {current}</option>}{eligible.map(variable => <option key={variable.id} value={variable.id}>{variable.name}</option>)}</select></Field>;
    })}{Object.keys(node.presetOutputs ?? {}).filter(id => !ports?.outputs.some(port => port.id === id)).map(id => <button type="button" key={id} onClick={() => unbind(id)}>解除已失效的结果：{id}</button>)}</details></>}
    {problem && <p role="alert">{problem}</p>}{open && <GamePresetLibrary key={project.id} project={project} commit={commit} initialId={node.presetId} onClose={() => setOpen(false)} />}
  </section>;
}
