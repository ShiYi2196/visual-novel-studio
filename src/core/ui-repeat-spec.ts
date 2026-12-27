import { declaredUiComponents, type Project, type UiComponent } from './model';
import { uiRepeatExtent, uiRepeatGrowingText, uiRepeatGrowthChain, uiRepeatPageSize, uiRepeatParts } from './ui-repeat';
import { gameListEntry, gameDataEntry } from './game-data';
import { projectUiObjectComponents } from './ui-object-projection';
import { galleryRuntimeEntries } from './gallery';
import { uiValueSourceAtoms, type UiValueStack } from './ui-value-stack-schema';
import { projectGraphs } from './project-resources';
import { usesAuthoredDialogInterface } from './ui-dialog-contract';

export function uiRepeatSpec(project: Project, components: readonly UiComponent[], row: UiComponent) {
  components = projectUiObjectComponents(components);
  const parts = uiRepeatParts(components, row), growing = uiRepeatGrowingText(project, components, row);
  const valueRows = parts.some(part => {
    const transform = part.objectRoot ? part.transformInput?.stack : undefined;
    return !!(transform && uiValueStackDependencies(project, transform).rowScoped)
      || Object.values(part.propertyControls ?? {}).some(control => control.stack && uiValueStackDependencies(project, control.stack).rowScoped);
  });
  const gallery = row.repeat?.source === 'galleryEntries' ? {
    entries: galleryRuntimeEntries(project, row), fit: row.list?.galleryFit ?? 'contain', endAction: row.list?.galleryEndAction ?? 'close',
    showControls: row.list?.galleryShowControls ?? true, thumbnailFit: row.list?.thumbnailFit ?? 'contain',
    lockedPath: project.assets.find(asset => asset.id === row.list?.lockedAssetId)?.path.replaceAll('\\', '/'),
  } : undefined;
  return {
    row: row.id, area: row.parentId, source: row.repeat!.source, limit: row.repeat!.limit ?? null, gap: row.repeat!.gap ?? 0,
    ...(uiRepeatPageSize(row) ? { pageSize: uiRepeatPageSize(row), ...(gallery ? { gallery } : {}) } : {}),
    scrollbar: row.repeat!.scrollbar ?? false, startsAtEnd: gameListEntry(row.repeat!.source).startsAtEnd ?? false,
    parts: parts.map(part => part.id),
    ...(valueRows ? { valueRows: true } : {}),
    children: parts.filter(part => part.parentId === row.id && part.childLayer !== 'background').map(part => part.id),
    grow: growing?.id ?? null,
    growButton: growing?.kind === 'button' && !growing.skin?.hideText,
    growChain: growing ? uiRepeatGrowthChain(components, row, growing).map(component => component.id) : [],
    extent: uiRepeatExtent(components, row, { width: project.width, height: project.height }),
  };
}

export function usesUiRepeat(project: Project): boolean {
  return declaredUiComponents(project).some(component => component.repeat);
}

export function usesUiValueStackRuntime(project: Project): boolean {
  return !!project.ui.clickPlans?.length || Object.values(project.ui.pageInterfaces ?? {}).some(definition => definition.dialogActions?.length || usesAuthoredDialogInterface(definition))
    || Object.values(project.ui.confirmation?.routes ?? {}).some(route => route?.inputs && Object.keys(route.inputs).length || route?.when)
    || uiPageUsesValueStacks(declaredUiComponents(project))
    || projectGraphs(project).some(graph => graph.nodes.some(node => node.type === 'openDataDialog'));
}

export function uiPageUsesValueStacks(components: readonly UiComponent[]): boolean {
  return components.some(component => uiComponentUsesTransformStack(component) || Object.values(component.propertyControls ?? {}).some(control => control.stack));
}

export const uiComponentUsesTransformStack = (component: UiComponent): boolean => !!(component.objectRoot && component.transformInput?.stack);

export function uiValueStackDependencies(project: Project, stack: UiValueStack) {
  const atoms = uiValueSourceAtoms(stack.base);
  const parameters = [...new Set(atoms.flatMap(atom => atom.kind === 'variable' ? [atom.variableId] : []))];
  const preferences = atoms.flatMap(atom => atom.kind === 'preference' ? [[atom.key, atom.key === 'characterVolume' ? atom.characterId ?? '' : null]] : []);
  const rowScoped = atoms.some(atom => atom.kind === 'row') || project.variables.some(variable => parameters.includes(variable.id) && variable.source && gameDataEntry(variable.source).list);
  const ownerScoped = atoms.some(atom => atom.kind === 'pageInput' || atom.kind === 'pageState' || atom.kind === 'content' && atom.binding === 'confirmation');
  return { parameters, preferences, rowScoped, ownerScoped };
}
