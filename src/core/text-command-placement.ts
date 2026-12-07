import { detachDisplayPreset, resolveShowTarget } from './character-presets';
import { commandSignature } from './command-parameters';
import type { Project } from './model';
import { bindArguments } from './text-arguments';
import { textCommandAction } from './text-script';

const placementFields = new Set(['横向位置', '纵向位置', '缩放', '变换', '站位预设', '立绘构图']);

export function changeTextCharacterPlacement(project: Project, line: string, mode: 'preset' | 'manual', speakerId?: string): string {
  const colon = line.search(/[:：]/), signature = commandSignature('显示角色')!;
  if (colon < 0) throw new Error('请先填写显示角色指令。');
  const binding = bindArguments(line.slice(colon + 1), signature.parameters);
  const action = textCommandAction(project, line, true);
  if (action?.kind !== 'show') throw new Error('请先补全当前指令，再切换摆放方式。');
  const retained = binding.bindings.filter(({ token, index }) => token.raw && !placementFields.has(signature.parameters[index]?.name))
    .map(({ token, index }) => `${token.name ?? signature.parameters[index].name}=${token.raw}`);
  if (mode === 'preset') {
    retained.push('站位预设=角色默认');
    if (action.rotation !== undefined) retained.push('变换=' + JSON.stringify({ 旋转: action.rotation }));
  }
  else {
    if ((action.presetId || action.framingId) && !resolveShowTarget(project, action, speakerId)) throw new Error('先指定角色或在下方填写角色台词，才能保留预设的实际位置。');
    const pose = detachDisplayPreset(project, action, speakerId);
    retained.push('变换=' + JSON.stringify({ 横向位置: pose.x, 纵向位置: pose.y, 缩放: pose.scale, 旋转: pose.rotation }));
  }
  return line.slice(0, colon + 1) + retained.join('，');
}
