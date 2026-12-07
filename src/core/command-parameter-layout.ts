import type { CommandSignature } from './command-parameters';

export interface CommandParameterGroup { name: string; indices: number[] }
export interface CommandParameterAlternative { id: string; name: string; fields: string[]; set?: Record<string, string> }
export interface CommandParameterChoice { id: string; group: string; selected: string; selector?: string; alternatives: CommandParameterAlternative[] }

export function commandParameterChoices(signature: CommandSignature, values: string[], manualPlacement: boolean): CommandParameterChoice[] {
  const get = (name: string) => values[signature.parameters.findIndex(field => field.name === name)];
  if (signature.name === '显示角色') return [{ id: 'placement', group: '摆放', selected: manualPlacement ? 'manual' : 'preset', alternatives: [
    { id: 'preset', name: '站位与构图', fields: ['站位预设', '立绘构图'] },
    { id: 'manual', name: '手动变换', fields: ['变换', '横向位置', '纵向位置', '缩放'] },
  ] }];
  if (signature.name === '文字演出' || signature.name === '显示文字') {
    const duration = signature.name === '文字演出' ? '时长' : '逐字时长';
    const speed = get('速度');
    const selected = speed ? /^(按时长|时长|duration)$/.test(speed) ? 'duration' : /^(按速度|速度|cps)$/.test(speed) ? 'cps' : /^(瞬间显示|瞬间|instant)$/.test(speed) ? 'instant' : 'player' : get(duration) !== undefined ? 'duration' : get('每秒字数') !== undefined ? 'cps' : 'player';
    return [{ id: 'speed', group: '逐字显示', selector: '速度', selected, alternatives: [
      { id: 'player', name: '跟随玩家', fields: [], set: { 速度: '跟随玩家设置' } },
      { id: 'duration', name: '按时长', fields: [duration], set: { 速度: '按时长' } },
      { id: 'cps', name: '按速度', fields: ['每秒字数'], set: { 速度: '按速度' } },
      { id: 'instant', name: '瞬间显示', fields: [], set: { 速度: '瞬间显示' } },
    ] }];
  }
  if (signature.name === '播放角色动画') return [{ id: 'motion', group: '角色动画', selected: get('手动帧') !== undefined ? 'inline' : 'preset', alternatives: [
    { id: 'preset', name: '角色动画预设', fields: ['动画'] }, { id: 'inline', name: '本次手动帧', fields: ['手动帧'] },
  ] }];
  if (signature.name === '连线过渡') return [{ id: 'transition', group: '画面过渡', selector: '方式', selected: /^(纯色|颜色|color)$/.test(get('方式') ?? '') ? 'color' : /^(叠化|溶解|dissolve)$/.test(get('方式') ?? '') ? 'dissolve' : 'none', alternatives: [
    { id: 'none', name: '直接切换', fields: [], set: { 方式: '直接切换' } },
    { id: 'dissolve', name: '叠化', fields: ['时长'], set: { 方式: '叠化' } },
    { id: 'color', name: '纯色过渡', fields: ['淡出', '停留', '淡入', '颜色'], set: { 方式: '纯色' } },
  ] }];
  return [];
}

export function commandParameterGroup(command: string, name: string): string {
  if (command === '显示角色') {
    if (['角色', '表情'].includes(name)) return '常用';
    if (['站位预设', '立绘构图', '变换', '横向位置', '纵向位置', '缩放'].includes(name)) return '摆放';
    if (name.startsWith('入场')) return '入场';
    if (name.startsWith('离场')) return '离场';
    if (name.startsWith('更新') || name.startsWith('表情')) return '更新';
    if (name.includes('动画')) return '角色动画';
    if (/过渡|秒数/.test(name)) return '角色过渡';
    return '显示与等待';
  }
  if (command === '隐藏角色' || command === '播放角色动画') {
    if (name === '角色') return '常用';
    if (name.includes('动画') || ['时长', '幅度', '手动帧'].includes(name) && command === '播放角色动画') return '角色动画';
    return '过渡与等待';
  }
  if (['显示图片', '显示视频', '显示文字', '文字演出'].includes(command)) {
    if (['图片', '视频', '文字', '预设'].includes(name)) return '常用';
    if (['变换', '位置', '横向位置', '纵向位置', '缩放', '宽度', '高度', '适应方式'].includes(name)) return '变换';
    if (['速度', '逐字时长', '每秒字数'].includes(name) || command === '文字演出' && name === '时长') return '逐字显示';
    if (/^描边/.test(name)) return '描边';
    if (/^阴影/.test(name)) return '阴影';
    if (/^打字音/.test(name)) return '打字音';
    if (/过渡|秒数/.test(name)) return '对象过渡';
    if (/^入场/.test(name)) return '文字入场';
    if (/^退场/.test(name)) return '文字退场';
    if (['持续效果', '幅度', '频率'].includes(name)) return '持续效果';
    if (['字体', '大小', '字号', '颜色', '粗体', '斜体', '对齐'].includes(name)) return '文字样式';
    if (['循环', '音量'].includes(name)) return '播放';
    return '显示与等待';
  }
  if (['连线过渡', '剧本跳转', '跳转', '独立演出'].includes(command)) return ['模块', '出口', '目标', '模块名称', '允许点击跳过'].includes(name) ? '常用' : '画面过渡';
  if (command === '镜头') return ['横向偏移', '纵向偏移', '缩放', '旋转'].includes(name) ? '变换' : '播放';
  return '常用';
}

export function commandParameterGroups(signature: CommandSignature, available: number[]): CommandParameterGroup[] {
  const groups = new Map<string, number[]>();
  for (const index of available) {
    const name = signature.parameters[index].name;
    const group = commandParameterGroup(signature.name, name);
    groups.set(group, [...(groups.get(group) ?? []), index]);
  }
  const order = ['常用', '摆放', '变换', '文字样式', '逐字显示', '描边', '阴影', '入场', '更新', '离场', '角色动画', '角色过渡', '对象过渡', '文字入场', '持续效果', '文字退场', '打字音', '画面过渡', '播放', '显示与等待', '过渡与等待'];
  return [...groups].map(([name, indices]) => ({ name, indices })).sort((left, right) => order.indexOf(left.name) - order.indexOf(right.name));
}
