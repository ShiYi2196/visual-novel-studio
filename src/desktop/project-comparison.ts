import { sameProjectValue } from '../core/project-history';
import { readPageAssetProject } from './ui-page-asset-store';

const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const groups: { name: string; fields: string[] }[] = [
  { name: '作品信息与版本', fields: ['id', 'name', 'version', 'schemaVersion', 'width', 'height', 'entryId'] },
  { name: '剧本内容与流程', fields: ['chapters', 'scenes', 'nodes', 'scriptText', 'storyGroups', 'gameFlow'] },
  { name: '界面、组件与预制体', fields: ['ui'] },
  { name: '素材与资源管理', fields: ['assets', 'resourceSettings', 'contentBrowser'] },
  { name: '角色与演出', fields: ['characters', 'effects', 'timelinePresets', 'textPresets'] },
  { name: '蓝图与玩法', fields: ['blueprints', 'minigames', 'dataTables', 'gamePresets', 'editorPages'] },
  { name: '变量与玩家设置', fields: ['variables', 'parameterSets', 'playerDefaults', 'playerPreferenceSettings'] },
  { name: '扩展与导出设置', fields: ['extensions', 'runtimeExtensions', 'exportSettings'] },
];
const label = (value: unknown, fallback: string) => typeof value === 'string' && value.length ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200) : fallback;

function summary(value: Record<string, unknown>) {
  const lines = list(value.nodes).reduce<number>((total, node) => total + list(object(node)?.lines).length, 0);
  const ui = object(value.ui);
  const components = list(ui?.components).length + list(ui?.instances).reduce<number>((total, instance) => total + list(object(instance)?.components).length, 0)
    + list(ui?.customPages).reduce<number>((total, page) => total + list(object(page)?.components).length, 0);
  return `${label(value.name, '未命名作品')}（${label(value.id, '无作品标识')}）\n${list(value.chapters).length} 章 · ${lines} 行对白 · ${list(value.assets).length} 项素材 · ${components} 个界面对象／组件记录`;
}

export function projectComparison(current: unknown, disk: unknown): string {
  const currentValue = object(current), diskValue = object(disk);
  if (!currentValue) throw new Error('当前工程内容无效。');
  if (!diskValue) return `当前编辑内容\n${summary(currentValue)}\n\n磁盘文件无法作为工程比较。覆盖会替换该文件；另存可同时保留两边。`;
  const changed = groups.filter(group => group.fields.some(field => !sameProjectValue(currentValue[field], diskValue[field]))).map(group => group.name);
  const known = new Set(groups.flatMap(group => group.fields));
  if (Array.from(new Set([...Object.keys(currentValue), ...Object.keys(diskValue)])).some(field => !known.has(field) && !sameProjectValue(currentValue[field], diskValue[field]))) changed.push('其他工程字段');
  const identity = currentValue.id !== diskValue.id ? '\n\n注意：磁盘上的作品标识与当前工程不同。' : '';
  return `当前编辑内容\n${summary(currentValue)}\n\n磁盘内容\n${summary(diskValue)}${identity}\n\n${changed.length ? `内容不同：${changed.join('、')}。` : '结构化内容相同，但磁盘文件的字节或文件身份已变化。'}\n此处仅比较工程数据，不会读取素材或应用磁盘修改。`;
}

export async function publishedProjectComparison(current: unknown, file: string, disk: { value?: unknown; error?: string; revision?: { bytes: number } | null }): Promise<string> {
  let detail = disk.error;
  if (!detail) {
    try { return projectComparison(current, await readPageAssetProject(file, disk.value, disk.revision?.bytes)); }
    catch (error) { detail = error instanceof Error ? error.message : '无法完整读取工程。'; }
  }
  return `${projectComparison(current, undefined)}\n\n${detail}`;
}
