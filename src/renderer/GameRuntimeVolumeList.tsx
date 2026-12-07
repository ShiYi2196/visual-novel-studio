import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { Project } from '../core/model';
import type { GameRuntimeObject } from '../core/game-runtime-schema';
import { addGameRuntimeVolumeRows, availableGameRuntimeVolumeCharacters, editGameRuntimeVolumeRow, gameRuntimeVolumeRows, removeGameRuntimeVolumeRow } from '../core/game-runtime-volume-authoring';
import { gameRuntimeProblems } from '../core/game-runtime';
import { isGameRuntimeVolume } from '../core/game-runtime-bindings';
import { Field, IconButton } from './components';
import { RuntimeBindingField } from './RuntimeBindingField';

export function GameRuntimeVolumeList({ project, object, edit, onParameter }: {
  project: Project; object: GameRuntimeObject;
  edit: (label: string, change: (object: GameRuntimeObject, draft: Project) => void, separate?: boolean) => unknown;
  onParameter?: (id: string) => void;
}) {
  const [chosen, choose] = useState('');
  const rows = gameRuntimeVolumeRows(object), available = availableGameRuntimeVolumeCharacters(project);
  const ids = new Set(object.components.filter(isGameRuntimeVolume).map(component => component.id));
  const problems = gameRuntimeProblems(project).filter(problem => problem.objectId === object.id && problem.componentId && ids.has(problem.componentId));
  const inactive = object.components.filter(component => isGameRuntimeVolume(component) && component.enabled === false && component.builtin?.type === 'characterVolumeList');
  return <div className="game-runtime-volume-list" data-runtime-volume-list={object.id}>
    {inactive.map(component => <button key={component.id} type="button" className="text-button" onClick={() => edit('启用角色音量管理', object => { const target = object.components.find(item => item.id === component.id); if (target) delete target.enabled; })}>启用已停用的音量列表</button>)}
    {rows.map(row => {
      const name = project.characters.find(character => character.id === row.characterId)?.name ?? '角色已缺失';
      return <div key={row.id} className="game-runtime-volume-row" data-runtime-component={row.componentId} data-volume-row={row.id} tabIndex={-1}>
        <div className="game-runtime-volume-character">
          <input type="checkbox" aria-label={`启用${name}音量`} checked={row.enabled && !row.componentDisabled} disabled={row.componentDisabled}
            onChange={event => { const enabled = event.currentTarget.checked; edit('切换角色音量', object => editGameRuntimeVolumeRow(object, row, entry => { entry.enabled = enabled ? undefined : false; })); }} />
          <select aria-label={`音量角色：${name}`} value={row.characterId ?? ''} onChange={event => {
            const characterId = event.currentTarget.value;
            edit('更换音量角色', object => editGameRuntimeVolumeRow(object, row, entry => { entry.characterId = characterId; }));
          }}>
            {!project.characters.some(character => character.id === row.characterId) && <option value={row.characterId ?? ''} disabled>{name}</option>}
            {project.characters.filter(character => character.id === row.characterId || available.some(item => item.id === character.id)).map(character => <option key={character.id} value={character.id}>{character.name}</option>)}
          </select>
          <IconButton title={`移除${name}音量`} onClick={() => edit('移除角色音量', object => removeGameRuntimeVolumeRow(object, row))}><Trash2 size={13} /></IconButton>
        </div>
        <RuntimeBindingField project={project} field="characterVolume" label={`${name}音量`} compact binding={row.binding} onOpenParameter={onParameter}
          onChange={(binding, separate) => edit('设置角色音量来源', object => editGameRuntimeVolumeRow(object, row, entry => { entry.binding = binding; }), separate)} />
      </div>;
    })}
    {!rows.length && <p className="game-runtime-volume-empty">添加需要单独调节音量的角色。</p>}
    <div className="game-runtime-volume-add">
      <Field label="添加角色"><select aria-label="添加音量角色" value={available.some(character => character.id === chosen) ? chosen : ''} disabled={!available.length} onChange={event => choose(event.currentTarget.value)}>
        <option value="">{available.length ? '选择角色…' : '角色均已添加'}</option>{available.map(character => <option key={character.id} value={character.id}>{character.name}</option>)}
      </select></Field>
      <IconButton title="添加所选角色音量" disabled={!available.some(character => character.id === chosen)} onClick={() => { edit('添加角色音量', (object, draft) => addGameRuntimeVolumeRows(draft, object, [chosen])); choose(''); }}><Plus size={14} /></IconButton>
      <button type="button" className="text-button" disabled={!available.length} onClick={() => edit('添加全部未配置角色', (object, draft) => addGameRuntimeVolumeRows(draft, object, available.map(character => character.id)))}>添加全部</button>
      <IconButton title="移除角色音量管理" onClick={() => edit('移除角色音量管理', object => { object.components = object.components.filter(component => !isGameRuntimeVolume(component)); })}><Trash2 size={13} /></IconButton>
    </div>
    {problems.length > 0 && <ul className="game-runtime-problems" role="status">{[...new Set(problems.map(problem => problem.message))].map(message => <li key={message}>{message}</li>)}</ul>}
  </div>;
}
