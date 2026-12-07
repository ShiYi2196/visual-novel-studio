import { addGameRuntimeBuiltin, addGameRuntimeObject } from '../../src/core/game-runtime';
import { ensureGameRuntimeUiObject } from '../../src/core/game-runtime-ui';
import { createProject } from '../../src/core/model';

export const volumeCharacters = ['小明', '阿岚', '向导', '守卫', '店主'];
export function characterVolumeManagerFixture(name = '角色音量管理验收') {
  const project = createProject(name);
  project.characters = volumeCharacters.map((name, index) => ({ id: 'qa_actor_' + index, name, color: '#FFFFFF', expressions: [] }));
  project.variables.push({ id: 'qa_voice', name: '小明配音音量', type: 'number', initial: .37, persistent: false }, { id: 'qa_other_voice', name: '备用配音音量', type: 'number', initial: .58, persistent: false });
  const object = addGameRuntimeObject(project, '角色声音');
  const first = addGameRuntimeBuiltin(project, object.id, 'characterVolume');
  first.builtin!.fields.characterVolume = { source: 'parameter', parameterId: 'qa_voice', inheritPlayerValue: true };
  const second = addGameRuntimeBuiltin(project, object.id, 'characterVolume');
  second.builtin!.fields.characterVolume = { source: 'constant', value: .72 };
  second.enabled = false;
  const root = ensureGameRuntimeUiObject(project, object.id);
  return { project, object, root };
}
