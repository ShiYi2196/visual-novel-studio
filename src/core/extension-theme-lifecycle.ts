import type { InstalledExtension, ManagedExtensionResource, ProjectExtensions } from './extension-state';
import { extensionThemeAssetKinds, extensionThemeNames, readThemeSetting, writeThemeSetting, type ExtensionThemeValue } from './extension-theme';
import { effectiveUiTheme, type Project } from './model';
import { sameProjectValue } from './project-history';

type ManagedTheme = Extract<ManagedExtensionResource, { kind: 'theme' }>;

export function themeModified(project: Project, resource: ManagedTheme): boolean {
  const value = resource.previous !== undefined ? readThemeSetting(project.ui, resource.slot) : resource.local;
  return value !== undefined && !sameProjectValue(value, resource.baseline);
}

function checkSetting(project: Project, resource: ManagedTheme, setting: ExtensionThemeValue, source: string) {
  if (!setting.assetId) return;
  const kind = extensionThemeAssetKinds[resource.slot];
  if (!project.assets.some(asset => asset.id === setting.assetId && asset.kind === kind)) throw new Error(`${extensionThemeNames[resource.slot]}${source}引用的${kind === 'audio' ? '音频' : '图片'}已不存在或类型不同。请先补回原素材，再操作。`);
}

function restoreTheme(project: Project, resource: ManagedTheme, impacts: string[]) {
  if (resource.previous === undefined) throw new Error(`当前作品没有采用这项${extensionThemeNames[resource.slot]}。`);
  checkSetting(project, resource, resource.previous, '采用前');
  const live = readThemeSetting(project.ui, resource.slot);
  if (sameProjectValue(live, resource.baseline)) delete resource.local;
  else {
    checkSetting(project, resource, live, '的本地修改');
    resource.local = live;
    impacts.push(`“${resource.name}”的本地修改已保留，再次采用时继续使用。`);
  }
  writeThemeSetting(project.ui, resource.slot, resource.previous);
  delete resource.previous;
  impacts.push(`恢复采用前的${extensionThemeNames[resource.slot]}。`);
}

export function applyTheme(project: Project, state: ProjectExtensions, resource: ManagedTheme, command: 'adopt' | 'restore', impacts: string[]): boolean {
  const noteOverride = () => {
    if (resource.slot === 'dialogueHeight' || resource.slot === 'dialogueOpacity') {
      if (readThemeSetting(effectiveUiTheme(project.ui), resource.slot).value !== readThemeSetting(project.ui, resource.slot).value) impacts.push(`当前界面方案单独指定了${extensionThemeNames[resource.slot]}，仍优先使用方案中的值。`);
      return;
    }
    if (project.ui.activeInstanceId && readThemeSetting(effectiveUiTheme(project.ui), resource.slot).assetId !== readThemeSetting(project.ui, resource.slot).assetId) {
      impacts.push(`当前界面方案指定了自己的${extensionThemeNames[resource.slot]}素材，仍优先使用该素材；${resource.slot === 'menuMusic' ? '淡入秒数' : '显示宽度'}沿用基础主题。`);
    }
  };
  if (command === 'restore') { restoreTheme(project, resource, impacts); noteOverride(); return true; }
  if (resource.previous !== undefined) { impacts.push(`作品已经采用这项${extensionThemeNames[resource.slot]}。`); return false; }
  const value = resource.local ?? resource.baseline;
  checkSetting(project, resource, value, '将要使用的设置');
  for (const record of state.installed) {
    const other = record.resources.find(item => item.kind === 'theme' && item.slot === resource.slot && item.previous !== undefined);
    if (other?.kind !== 'theme') continue;
    impacts.push(`当前${extensionThemeNames[resource.slot]}来自“${record.name}”，将先恢复，再采用所选设置。`);
    restoreTheme(project, other, impacts);
  }
  resource.previous = readThemeSetting(project.ui, resource.slot);
  checkSetting(project, resource, resource.previous, '采用前');
  writeThemeSetting(project.ui, resource.slot, value);
  delete resource.local;
  impacts.push(`只更换基础主题的${extensionThemeNames[resource.slot]}${resource.slot === 'menuMusic' ? '和淡入秒数' : resource.slot === 'continueIndicator' ? '和显示宽度' : ''}；菜单入口、页面、剧情和玩家存档不变。`);
  noteOverride();
  return true;
}

export function themeAssetUse(project: Project, assetId: string): string | undefined {
  for (const entry of project.extensions?.installed ?? []) for (const resource of entry.resources) {
    if (resource.kind !== 'theme') continue;
    const where = resource.previous?.assetId === assetId ? '采用前的设置' : resource.local?.assetId === assetId ? '本地修改' : resource.baseline.assetId === assetId ? '扩展提供的设置' : undefined;
    if (where) return `“${entry.name}”的${extensionThemeNames[resource.slot]}仍在${where}中引用此素材。移除它会让主题无法再次采用或还原。请先处理扩展关联。`;
    if (resource.previous !== undefined && readThemeSetting(project.ui, resource.slot).assetId === assetId) return `正在采用的${extensionThemeNames[resource.slot]}使用此素材。请先改用其他素材或恢复原设置。`;
  }
}

export function detachTheme(project: Project, resource: ManagedTheme, impacts: string[]) {
  const active = resource.previous !== undefined, value = active ? readThemeSetting(project.ui, resource.slot) : resource.local ?? resource.baseline;
  if (!active && themeModified(project, resource)) throw new Error(`“${resource.name}”有未采用的本地修改。请先采用该项再解除关联，才能把修改保留在基础主题中。`);
  if (active) checkSetting(project, resource, value, '当前');
  impacts.push(active ? `保留当前${extensionThemeNames[resource.slot]}，不再跟随扩展更新；解除关联后不能从扩展恢复采用前的值。` : `“${resource.name}”未采用，不会应用到基础主题${extensionThemeAssetKinds[resource.slot] ? '；素材保留在作品中' : ''}。`);
  return value.assetId;
}

export function protectThemeFiles(project: Project, previous: InstalledExtension | undefined, incoming: Set<string>, resource: Extract<ManagedExtensionResource, { kind: 'asset' }>) {
  if (!previous) return;
  const original = project.assets.find(asset => asset.id === resource.projectId);
  if (!original || original.path === resource.baseline.path && original.kind === resource.baseline.kind && original.width === resource.baseline.width && original.height === resource.baseline.height) return;
  for (const record of project.extensions?.installed ?? []) for (const theme of record.resources) {
    if (theme.kind !== 'theme') continue;
    const other = record.id !== previous.id;
    const retained = theme.previous !== undefined ? readThemeSetting(project.ui, theme.slot) : theme.local;
    if (theme.previous?.assetId === resource.projectId || other && (theme.baseline.assetId === resource.projectId || retained?.assetId === resource.projectId)
      || !other && !incoming.has(theme.id) && retained?.assetId === resource.projectId && themeModified(project, theme)) {
      throw new Error(`素材“${original.name}”仍被${extensionThemeNames[theme.slot]}的还原记录或需保留的设置使用。请先恢复主题、选择替换对应的本地修改，或让作者用新素材编号发布，不会改写原素材。`);
    }
  }
}
