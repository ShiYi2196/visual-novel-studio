import { useState } from 'react';
import { ClipboardPaste, Copy, RotateCcw, Upload } from 'lucide-react';
import type { Project, ResolvedSceneEntity, SceneEntity, ScenePrefab, SceneTraits } from '../core/model';
import {
  applySceneComponentToPrefab, copySceneComponent, pasteSceneComponent, resetSceneComponent, sceneComponentFields,
  type SceneComponentClipboard, type SceneComponentKind,
} from '../core/scene-components';
import { sceneTriggerVariables } from '../core/scene-world';
import { GroupedParameterOptions } from './GroupedParameterOptions';
import type { SceneWorldEdit } from './SceneWorldDialog';
import { useExtensionCapabilities } from './useExtensionCapabilities';

const names: Record<SceneComponentKind, string> = {
  appearance: '外观', transform: '尺寸与变换', movement: '移动', collision: '碰撞与触发',
};
const kinds = Object.keys(names) as SceneComponentKind[];

// 与参数剪贴板一样允许在当前窗口内切换场景。只保存所选组件的值，引用仍须在原工程中解析。
let sharedClipboard: SceneComponentClipboard | undefined;

type Props = {
  project: Project;
  sceneId: string;
  target: ScenePrefab | ResolvedSceneEntity;
  instance?: SceneEntity;
  prefab?: ScenePrefab;
  occupied: Set<string | undefined>;
  propertyNames: Record<keyof SceneTraits, string>;
  apply: SceneWorldEdit;
  onChange: () => void;
};

export function SceneComponentActions({ project, sceneId, target, instance, prefab, occupied, propertyNames, apply, onChange }: Props) {
  const [clipboard, setClipboard] = useState(() => sharedClipboard?.projectId === project.id ? sharedClipboard : undefined);
  const [kind, setKind] = useState<SceneComponentKind>(clipboard?.kind ?? 'appearance');
  const [chosenSwitch, setChosenSwitch] = useState<string>();
  const capabilities = useExtensionCapabilities(project);
  const source = 'traits' in target;
  const traits = source ? target.traits : target;
  const address = { sceneId, objectId: target.id };
  const selected = clipboard?.kind === kind ? clipboard : undefined;
  const keys = sceneComponentFields[kind];
  const hasOverrides = !!instance && keys.some(key => instance.overrides[key] !== undefined);
  const trigger = selected?.values.collision === 'trigger';
  const available = trigger ? sceneTriggerVariables(project).filter(item => source || !occupied.has(item.id)) : [];
  const switchId = [chosenSwitch, traits.triggerVariableId, selected?.values.triggerVariableId].find(id =>
    id === ':new' || available.some(item => item.id === id)) ?? ':new';
  const copy = () => {
    sharedClipboard = copySceneComponent(project, target, kind);
    setClipboard(sharedClipboard);
    setChosenSwitch(undefined);
  };
  const checkEvents = (values: Partial<SceneTraits>, previous: SceneTraits) => {
    for (const event of ['enterBlueprintId', 'leaveBlueprintId'] as const) {
      const id = values[event];
      if (id && id !== previous[event] && !capabilities.canAddNode(id)) throw new Error('此组件中的扩展蓝图当前不可添加。');
    }
  };
  const change = (label: string, edit: (project: Project) => Project) => {
    if (apply(label, edit)) {
      setChosenSwitch(undefined);
      onChange();
    }
  };
  const paste = () => {
    if (!selected) return;
    change('粘贴场景' + names[kind] + '组件', current => {
      checkEvents(selected.values, traits);
      return pasteSceneComponent(current, source ? { prefabId: target.id } : address, selected, trigger ? switchId : undefined);
    });
  };
  return <div className="scene-component-actions" role="group" aria-label="复用组件">
    <div className="scene-component-tools">
      <select aria-label="组件类型" title={keys.map(key => propertyNames[key]).join('、')} value={kind}
        onChange={event => setKind(event.currentTarget.value as SceneComponentKind)}>
        {kinds.map(item => <option key={item} value={item}>{names[item]}</option>)}
      </select>
      <button type="button" className="small-button" title={'复制' + names[kind] + '组件'} onClick={copy}><Copy size={13} />复制</button>
      <button type="button" className="small-button" title={selected ? '粘贴「' + selected.sourceName + '」的' + names[kind] : '请先复制' + names[kind] + '组件'}
        disabled={!selected} onClick={paste}><ClipboardPaste size={13} />粘贴</button>
    </div>
    <p role="status">{selected ? '已复制「' + selected.sourceName + '」的' + names[kind] : keys.map(key => propertyNames[key]).join('、')}</p>
    {trigger && <label className="scene-world-field"><span>粘贴时绑定</span>
      <select aria-label="粘贴时绑定" value={switchId} onChange={event => setChosenSwitch(event.currentTarget.value)}>
        <GroupedParameterOptions project={project} variables={available} />
        <option value=":new">＋ 新建并关联开关</option>
      </select>
    </label>}
    {prefab && instance && <div className="scene-component-sync">
      <button type="button" className="small-button" disabled={!hasOverrides} title={'仅还原' + names[kind] + '组件'}
        onClick={() => change('还原场景' + names[kind] + '组件', current => resetSceneComponent(current, address, kind))}>
        <RotateCcw size={13} />还原组件
      </button>
      <button type="button" className="small-button" disabled={!hasOverrides} title={'将' + names[kind] + '覆盖写入「' + prefab.name + '」，同步所有实例的未覆盖属性'}
        onClick={() => change('将' + names[kind] + '应用到场景预制体', current => {
          if (kind === 'collision') checkEvents(instance.overrides, prefab.traits);
          return applySceneComponentToPrefab(current, address, kind);
        })}><Upload size={13} />应用到源</button>
    </div>}
  </div>;
}
