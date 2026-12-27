import { useContext, useState } from 'react';
import { NotebookPen } from 'lucide-react';
import { gamePresetCall, type GamePresetStoryNode } from '../core/game-presets';
import { variableValueType, type Project } from '../core/model';
import { uiPageInterface } from '../core/ui-page-interface';
import { errorMessage } from '../core/error-message';
import type { Commit } from './editor';
import { Field } from './components';
import { GamePresetFields, GamePresetLibrary } from './lazy-preset-editors';
import { EditorPageNavigationContext } from './editor-page-navigation';
import { presetDescription } from './editor-page-options';
import { bindGameCall, gameCallTargets } from '../core/story-node-creation';
import { useExtensionCapabilities } from './useExtensionCapabilities';

export function GameCallTargetField({ project, node, commit }: { project: Project; node: GamePresetStoryNode; commit: Commit }) {
  const games = project.minigames.filter(game => game.mode === 'blueprint');
  const capabilities = useExtensionCapabilities(project);
  const targets = gameCallTargets({ ...project, minigames: games }, capabilities);
  const current = node.template === 'preset' ? project.gamePresets?.find(item => item.id === node.presetId) : undefined;
  const custom = node.template === 'custom' ? project.minigames.find(item => item.id === node.minigameId) : undefined;
  const value = current?.id ?? (custom ? `custom:${custom.id}` : '');
  const legacy = node.template === 'password' || node.template === 'timedClicks';
  const label = node.template === 'preset' ? current?.scene ? '场景交互' : '玩法预设' : legacy ? '当前玩法' : '小游戏定义';
  const missing = node.template === 'preset' ? node.presetId : node.minigameId;
  if (legacy && !targets.length) return <p className="muted">{node.template === 'password' ? '密码锁' : '限时点击'}</p>;
  return <Field label={label}><select aria-label={node.template === 'preset' ? '调用玩法预设' : label} value={value} disabled={!targets.length} onChange={event => {
    const selected = event.currentTarget.value;
    const next = targets.find(item => (item.template === 'preset' ? item.id : `custom:${item.id}`) === selected);
    if (!next || selected === value) return;
    const configured = Object.keys(node.presetInputs ?? {}).length || Object.keys(node.presetOutputs ?? {}).length;
    if ((legacy || configured) && !window.confirm(legacy ? '更换后将使用所选玩法，保留现有剧情连线。继续？' : '更换玩法会清除本节点单独填写的输入和返回参数，保留现有剧情连线。继续？')) return;
    commit('更换玩法', draft => {
      const target = draft.nodes.find(item => item.id === node.id);
      if (target?.kind === 'minigame') bindGameCall(draft, target, next);
    }, { separate: true });
  }}>
    {!value && <option disabled value="">{legacy ? node.template === 'password' ? '密码锁' : '限时点击' : missing ? `玩法缺失 · ${missing}` : '请先添加玩法'}</option>}
    {project.gamePresets?.filter(item => item.id === current?.id || capabilities.canAdd(item.id)).map(item =>
      <option value={item.id} key={item.id} disabled={!capabilities.canAdd(item.id)}>{item.name} · {presetDescription(project, item)}</option>)}
    {custom?.mode === 'script' && <option disabled value={value}>{custom.name}（旧脚本已停用）</option>}
    {!!games.length && <optgroup label="已有小游戏">{games.map(game => <option value={`custom:${game.id}`} key={game.id}>{game.name}</option>)}</optgroup>}
  </select></Field>;
}

export function GamePresetCallFields({ project, node, commit }: { project: Project; node: GamePresetStoryNode; commit: Commit }) {
  const [open, setOpen] = useState(false);
  const openEditorPage = useContext(EditorPageNavigationContext);
  const preset = project.gamePresets?.find(item => item.id === node.presetId), ports = preset && uiPageInterface(project, preset.pageId);
  const scene = !!preset?.scene;
  let problem: string | undefined;
  try { gamePresetCall(project, node); } catch (reason) { problem = errorMessage(reason); }
  const edit = (label: string, change: (target: GamePresetStoryNode) => void) => commit(label, draft => { const target = draft.nodes.find(item => item.id === node.id); if (target?.kind === 'minigame' && target.template === 'preset') change(target); });
  const unbind = (id: string, value?: string) => edit('修改玩法返回参数', target => { const bindings = { ...target.presetOutputs }; if (value) bindings[id] = value; else delete bindings[id]; target.presetOutputs = bindings; });
  return <section className="game-preset-call compact-parameters" aria-label={scene ? '场景交互调用设置' : '玩法调用设置'}>
    <GameCallTargetField project={project} node={node} commit={commit} />
    <button type="button" className="text-button" title={preset && presetDescription(project, preset)} onClick={() => openEditorPage ? openEditorPage(node.presetId) : setOpen(true)}><NotebookPen size={14} />{openEditorPage ? '打开编辑页' : preset?.scene ? '打开场景交互' : '管理玩法预设'}</button>
    {preset && <><GamePresetFields key={`${node.id}:${preset.id}`} project={project} pageId={preset.pageId} layout={preset.editorLayout} values={node.presetInputs} defaults={preset.inputs} onChange={values => edit('填写玩法调用参数', target => { target.presetInputs = values; })} />
    <details className="game-preset-call-results" open={Object.keys(node.presetOutputs ?? {}).length > 0 || undefined}><summary>接收返回内容</summary>{ports?.outputs.map(port => { const current = node.presetOutputs?.[port.id] ?? '', eligible = project.variables.filter(variable => !variable.source && variable.type !== 'asset' && variableValueType(variable) === port.dataType);
      return <Field key={port.id} label={'接收：' + port.name}><select aria-label={'接收结果 ' + port.name} value={current} onChange={event => unbind(port.id, event.target.value)}><option value="">不写入作品参数</option>{current && !eligible.some(variable => variable.id === current) && <option value={current}>原接收参数不兼容 · {current}</option>}{eligible.map(variable => <option key={variable.id} value={variable.id}>{variable.name}</option>)}</select></Field>;
    })}{Object.keys(node.presetOutputs ?? {}).filter(id => !ports?.outputs.some(port => port.id === id)).map(id => <button type="button" key={id} onClick={() => unbind(id)}>解除已失效的结果：{id}</button>)}</details></>}
    {problem && <p role="alert">{problem}</p>}{open && <GamePresetLibrary key={project.id} project={project} commit={commit} initialId={node.presetId} onClose={() => setOpen(false)} />}
  </section>;
}
