import { useState } from 'react';
import { CornerDownRight, Diamond, Trash2, Workflow } from 'lucide-react';
import { makeId, type Project, type Scene } from '../core/model';
import { addStoryParameter } from '../core/parameter-sets';
import {
  createScenePrefabFromObject, detachSceneObjectPrefab, removeSceneObject, removeScenePrefab,
  resetSceneObjectOverrides, sceneTriggerVariables, sceneWorldLimits, updateSceneObject, updateScenePrefab,
  type ScenePrefab, type SceneTraits,
} from '../core/scene-world';
import { UiAssetSelect } from './AssetPicker';
import { EditorPageTextInput } from './EditorPageTextInput';
import { GroupedParameterOptions } from './GroupedParameterOptions';
import { IconButton } from './IconButton';
import { NumberInput } from './NumberInput';
import { SceneComponentActions } from './SceneComponentActions';
import type { SceneWorldRow } from './SceneWorldCanvas';
import type { SceneWorldEdit } from './SceneWorldDialog';
import { SceneMovementFields } from './SceneMovementFields';
import { SceneTriggerBlueprintFields } from './SceneTriggerBlueprintFields';
import { SharedColorInput } from './SharedColorPicker';
import type { AssetUrl } from './StageEditor';

type Props = {
  project: Project;
  scene: Scene;
  rows: SceneWorldRow[];
  selected?: SceneWorldRow;
  source?: ScenePrefab;
  assetUrl: AssetUrl;
  apply: SceneWorldEdit;
  editSource: (id?: string) => void;
  addChild: (parentId: string) => void;
  reparent: (id: string, parentId?: string) => void;
  showComponents?: (entityId: string) => void;
  openBlueprint?: (id: string) => void;
  onBrowse: (open: boolean) => void;
};

const propertyNames: Record<keyof SceneTraits, string> = {
  width: '宽度', height: '高度', layer: '图层', assetId: '图片', color: '颜色',
  rotation: '旋转', scale: '缩放', shape: '碰撞形状', control: '控制分组',
  speed: '移动速度', collision: '碰撞方式', triggerVariableId: '触发开关',
  enterBlueprintId: '进入蓝图', leaveBlueprintId: '离开蓝图',
};

function NumericField({ label, unit, value, min, max, change, hint, disabled }: {
  label: string; unit?: string; value: number; min: number; max: number; change: (value: number) => void;
  hint?: string; disabled?: boolean;
}) {
  return <label className="scene-world-field">
    <span className="field-label" title={hint}>{label}{unit && '（' + unit + '）'}</span>
    <NumberInput aria-label={label} value={Number(value.toPrecision(12))} min={min} max={max} step={1} disabled={disabled} undoWithProject data-project-history="true"
      onChange={event => change(event.currentTarget.valueAsNumber)} />
  </label>;
}

export function SceneWorldInspector({
  project, scene, rows, selected, source, assetUrl, apply, editSource, addChild, reparent, showComponents, openBlueprint, onBrowse,
}: Props) {
  const [pendingTrigger, setPendingTrigger] = useState(false);
  const object = source ? undefined : selected?.object;
  const target = source ?? object;
  const traits = source?.traits ?? object;
  if (!target || !traits) return <section className="scene-world-inspector" aria-label="对象属性"><p>选中对象后，在这里调整属性。</p></section>;
  const prefab = object?.prefabId ? project.scenePrefabs?.find(item => item.id === object.prefabId) : undefined;
  const authored = object && scene.objects?.find(item => item.id === object.id);
  const overrides = Object.keys(authored?.overrides ?? {}) as (keyof SceneTraits)[];
  const instances = source ? project.scenes.reduce((count, item) => count + (item.objects?.filter(entry => entry.prefabId === source.id).length ?? 0), 0) : 0;
  const limits = sceneWorldLimits;
  const movers = new Set(rows.filter(row => row.object.speed > 0).map(row => row.object.id));
  const followsMover = (row: SceneWorldRow) => row.ancestors.some(id => movers.has(id));
  const blockingChildren = !!object && rows.some(row => row.ancestors.includes(object.id) && row.object.collision !== 'none');
  const followsPlayer = !!(object && selected && followsMover(selected));
  const canMove = !object || !object.parentId && !blockingChildren;
  const full = !!object && traits.speed === 0 && movers.size >= limits.movers;
  const choosingTrigger = pendingTrigger && !followsPlayer && !traits.speed && traits.collision !== 'trigger';
  const trigger = choosingTrigger || traits.collision === 'trigger';
  const showSpeed = canMove && traits.collision === 'none' && !choosingTrigger;
  const hasCollider = !choosingTrigger && (traits.speed > 0 || traits.collision !== 'none');
  const occupied = new Set(rows.filter(row => row.object.id !== object?.id).map(row => row.object.triggerVariableId));
  const switches = trigger ? sceneTriggerVariables(project).filter(variable => source || !occupied.has(variable.id)) : [];
  const update = (current: Project, patch: Partial<SceneTraits>) => source
    ? updateScenePrefab(current, source.id, { traits: patch })
    : updateSceneObject(current, scene.id, target.id, { overrides: patch });
  const change = (patch: Partial<SceneTraits>) => apply(source ? '修改场景预制体属性' : '修改场景对象属性', current => update(current, patch));
  const chooseTrigger = (id: string) => {
    const create = id === ':new';
    if (apply(create ? '新建并关联触发开关' : '关联触发开关', current => {
      const next = create ? { ...current, variables: [...current.variables] } : current;
      const triggerVariableId = create ? addStoryParameter(next, '进入' + target.name, 'boolean') : id;
      return update(next, traits.collision === 'trigger' ? { triggerVariableId } : { collision: 'trigger', triggerVariableId });
    })) setPendingTrigger(false);
  };
  const rename = (name: string) => apply(source ? '重命名场景预制体' : '重命名场景对象', current => source
    ? updateScenePrefab(current, source.id, { name }) : updateSceneObject(current, scene.id, target.id, { name }));
  const inheritedImage = prefab?.traits.assetId;
  return <section className="scene-world-inspector" aria-label={source ? '预制体源' : '对象属性'}>
    <header>
      <h3>{source ? '预制体源' : '对象属性'}</h3>
      {source && <>
        {selected && <button type="button" className="small-button" onClick={() => editSource()}>返回对象</button>}
        <IconButton title="删除预制体" disabled={instances > 0} onClick={() => apply('删除场景预制体', current => removeScenePrefab(current, source.id))}>
          <Trash2 size={15} />
        </IconButton>
      </>}
      {object && <>
        <button type="button" className="small-button" disabled={rows.length >= limits.objects || (selected?.ancestors.length ?? 0) + 1 >= limits.depth}
          onClick={() => addChild(object.id)}><CornerDownRight size={13} />添加子对象</button>
        <IconButton title="删除对象" aria-description="子对象会提升一级，保持画布上的位置。"
          onClick={() => apply('删除场景对象', current => removeSceneObject(current, scene.id, object.id))}><Trash2 size={15} /></IconButton>
      </>}
    </header>
    {source && <p role="status">{instances ? '修改会同步到作品中 ' + instances + ' 个实例的未覆盖属性。' : '将预制体拖到画布上创建实例。'}</p>}
    <label className="scene-world-field"><span>{source ? '预制体名称' : '对象名称'}</span>
      <EditorPageTextInput label={source ? '预制体名称' : '对象名称'} value={target.name} maxLength={limits.name} onChange={rename} />
    </label>
    {object && <>
      {showComponents && <button type="button" className="text-button scene-world-components" aria-haspopup="dialog" onClick={() => showComponents(object.id)}>
        <Workflow size={14} aria-hidden="true" />在「在场组件」中挂载蓝图
      </button>}
      {prefab ? <div className="scene-world-binding">
        <div><Diamond size={14} /><strong title={prefab.name}>{prefab.name}</strong>
          <button type="button" className="small-button" onClick={() => editSource(prefab.id)}>编辑源</button>
        </div>
        {overrides.length > 0 && <p>已覆盖 {overrides.map(key => propertyNames[key]).join('、')}</p>}
        <div>
          <button type="button" className="small-button" disabled={!overrides.length}
            onClick={() => apply('还原场景预制体覆盖', current => resetSceneObjectOverrides(current, scene.id, object.id))}>还原覆盖</button>
          <button type="button" className="small-button" title="保留当前外观和行为，停止跟随预制体"
            onClick={() => apply('解除场景预制体关联', current => detachSceneObjectPrefab(current, scene.id, object.id))}>解除关联</button>
        </div>
      </div> : <button type="button" className="small-button scene-world-extract" disabled={(project.scenePrefabs?.length ?? 0) >= limits.prefabs}
        title="保存此对象的外观与行为，可在其他场景复用" onClick={() => {
          const prefabId = makeId('sceneprefab');
          apply('创建场景预制体', current => createScenePrefabFromObject(current, scene.id, object.id, prefabId));
        }}><Diamond size={14} />创建预制体</button>}
    </>}
    <SceneComponentActions project={project} sceneId={scene.id} target={target} instance={authored} prefab={prefab}
      occupied={occupied} propertyNames={propertyNames} apply={apply} onChange={() => setPendingTrigger(false)} />
    {object && <>
      <label className="scene-world-field"><span>父对象</span>
        <select aria-label="父对象" disabled={object.speed > 0} value={object.parentId ?? ''} onChange={event => reparent(object.id, event.currentTarget.value || undefined)}>
          <option value="">无（根对象）</option>
          {rows.filter(row => row.object.id !== object.id && !row.ancestors.includes(object.id)).map(row => {
            const moving = movers.has(row.object.id) || followsMover(row);
            return <option key={row.object.id} value={row.object.id} disabled={moving && (traits.collision !== 'none' || blockingChildren)}>
              {'　'.repeat(Math.min(row.ancestors.length, 4)) + row.label}
            </option>;
          })}
        </select>
      </label>
      <div className="scene-world-pair">
        <NumericField label="横坐标 X" unit="像素" min={-limits.coordinate} max={limits.coordinate} value={object.x}
          change={value => apply('调整横坐标', current => updateSceneObject(current, scene.id, object.id, { x: value }))} />
        <NumericField label="纵坐标 Y" unit="像素" min={-limits.coordinate} max={limits.coordinate} value={object.y}
          change={value => apply('调整纵坐标', current => updateSceneObject(current, scene.id, object.id, { y: value }))} />
      </div>
      <p>{object.parentId ? '以父对象中心为原点，位置、旋转和缩放都相对父对象。' : '中心坐标从画布左上角算起。'}</p>
    </>}
    <div className="scene-world-pair">
      <NumericField label="宽度" unit="像素" min={1} max={limits.size} value={traits.width} change={width => change({ width })} />
      <NumericField label="高度" unit="像素" min={1} max={limits.size} value={traits.height} change={height => change({ height })} />
    </div>
    <div className="scene-world-pair">
      <NumericField label="旋转" unit="°" value={traits.rotation ?? 0} min={-limits.rotation} max={limits.rotation}
        hint="绕中心旋转，正数顺时针，负数逆时针。" change={rotation => change({ rotation })} />
      <NumericField label="缩放" unit="%" value={(traits.scale ?? 1) * 100} min={limits.minScale * 100} max={limits.maxScale * 100}
        change={percent => change({ scale: percent / 100 })} />
    </div>
    <div className="scene-world-pair">
      <NumericField label="图层" value={traits.layer} min={-limits.layer} max={limits.layer} hint="数值越大越靠前，同层后添加的对象在前。"
        change={value => change({ layer: Math.round(value) })} />
      {!traits.assetId && <div className="scene-world-field"><span>颜色</span>
        <SharedColorInput label="对象" value={traits.color} allowAlpha={false} onChange={color => { change({ color }); }} />
      </div>}
    </div>
    <div className="scene-world-field" onKeyDownCapture={event => {
      if (event.key === 'Escape' && event.target instanceof HTMLInputElement && event.target.getAttribute('aria-expanded') === 'true') event.preventDefault();
    }} onKeyDown={event => {
      if (event.key === 'Escape' && !event.currentTarget.contains(event.target as Node)) event.stopPropagation();
    }}>
      <span>图片</span>
      <UiAssetSelect project={project} assetUrl={assetUrl} kind="image" category="all" label="对象图片" value={traits.assetId}
        onBrowserOpenChange={onBrowse} allowEmpty={!inheritedImage || !!authored?.overrides.assetId}
        empty={inheritedImage ? '预制体图片' : '纯色块'} onChange={assetId => { change({ assetId }); }} />
      {inheritedImage && <p>要改为纯色块，请先解除关联，或在预制体源中清除图片。</p>}
    </div>
    <div className="scene-world-behavior">
      {followsPlayer ? <p>随可移动对象移动，碰撞由根对象处理。</p> : <div className="scene-world-pair">
        {showSpeed && <NumericField label="移动速度" unit="像素/秒" value={traits.speed} min={0} max={limits.speed} disabled={full}
          change={speed => change({ speed })} />}
        {traits.speed === 0 && <label className="scene-world-field"><span>碰撞方式</span>
          <select aria-label="碰撞方式" value={trigger ? 'trigger' : traits.collision} onChange={event => {
            const collision = event.currentTarget.value as SceneTraits['collision'];
            setPendingTrigger(collision === 'trigger');
            if (collision !== 'trigger' && collision !== traits.collision) change({ collision });
          }}>
            <option value="none">无</option><option value="solid">阻挡玩家</option><option value="trigger">触发器</option>
          </select>
        </label>}
        {hasCollider && <label className="scene-world-field"><span>碰撞形状</span>
          <select aria-label="碰撞形状" value={traits.shape ?? 'box'} onChange={event => change({ shape: event.currentTarget.value as SceneTraits['shape'] })}>
            <option value="box">矩形</option><option value="circle">圆形</option>
          </select>
        </label>}
      </div>}
      {showSpeed && traits.speed === 0 && <p>{full ? '已达到 ' + limits.movers + ' 个可移动对象的上限。可将其他对象的速度设为 0。'
        : '速度大于 0 时由玩家控制，每个场景最多 ' + limits.movers + ' 个。'}</p>}
      {hasCollider && traits.shape === 'circle' && <p>圆形碰撞范围以较短边为直径。</p>}
      {traits.speed > 0 && <SceneMovementFields scene={object ? scene : undefined} apply={apply} control={traits.control}
        changeControl={control => change({ control })} />}
      {trigger && <>
        <label className="scene-world-field"><span>触发开关</span>
          <select aria-label="触发开关" value={traits.triggerVariableId ?? ''} onChange={event => chooseTrigger(event.currentTarget.value)}>
            <option value="" disabled>{switches.length ? '选择故事开关…' : '没有可用的故事开关'}</option>
            <GroupedParameterOptions project={project} variables={switches} />
            <option value=":new">＋ 新建并关联开关</option>
          </select>
        </label>
        <p role="status">{choosingTrigger && '选定开关后生效。'}任一移动对象进入时开启，全部离开后关闭。</p>
        {traits.collision === 'trigger' && <SceneTriggerBlueprintFields project={project} traits={traits} sceneId={scene.id}
          objectId={object?.id} prefabId={source?.id} apply={apply} openBlueprint={openBlueprint} />}
      </>}
    </div>
  </section>;
}
