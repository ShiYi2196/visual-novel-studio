import { uiComponentLimit, type Project, type UiComponent } from './model';
import { extraPreferenceSlot, preferenceInfo } from './preferences';
import { cloneData } from './project-mutation';
import { uiPageTheme } from './ui-page-settings';
import { uiSkinAsset, uiStateColor } from './ui';
import { uiButtonTooltipFollowsText } from './ui-button-behavior-state';
import { createUiComponent } from './ui-component-catalog';
import { nextUiVolumeChannel, templatePage, uiSharedTemplateFontSize, uiVolumeChannels, volumeSliderGeometry } from './ui-component-templates';
import { uiPageNames } from './ui-names';
import { addUiObjectComponent, insertUiObject } from './ui-objects';
import { uiLayoutObservationProperties, uiLayoutPropertyFields } from './ui-layout';
import { uiProperties, type UiProperty } from './ui-properties';

type Kind = UiComponent['kind'];
type Patch = Partial<UiComponent>;
type Style = NonNullable<UiComponent['style']>;
type Controls = NonNullable<UiComponent['propertyControls']>;
type RecipePart = { kind: Kind; patch: Patch };
interface RecipeObject { patch: Patch; members?: RecipePart[]; children?: RecipeObject[] }
interface RecipeContext { project: Project; pageId: string; page: UiComponent['page']; peers: UiComponent[]; localCount: number; patch: Patch }
interface ObjectRecipe {
  name: string;
  summary: string;
  allowedPages?: readonly UiComponent['page'][];
  create: (context: RecipeContext) => RecipeObject;
}

export const uiObjectRecipes = {
  button: { name: '按钮', summary: '图像、文字、点击交互', create: buttonRecipe },
  imageButton: { name: '图文按钮', summary: '图像、文字、点击交互；图标作为独立子对象', create: imageButtonRecipe },
  volumeRow: { name: '音量设置行', summary: '标题子对象拥有文字，滑条子对象控制音量和百分比', allowedPages: ['preferences', 'voiceSettings'], create: volumeRowRecipe },
} satisfies Record<string, ObjectRecipe>;

export type UiObjectRecipeKind = keyof typeof uiObjectRecipes;
export const uiObjectRecipeKinds = Object.keys(uiObjectRecipes) as UiObjectRecipeKind[];

const transparent = '#00000000';
const surfaceStyleKeys = ['background', 'hoverBackground', 'pressedBackground', 'selectedBackground', 'disabledBackground', 'borderColor', 'borderWidth', 'radius'] as const;
const objectStyleKeys = ['opacity', 'playerOpacity'] as const;
const placementKeys = ['x', 'y', 'width', 'height', 'layer', 'parentId', 'layout', 'childLayer', 'inheritState', 'editor', 'saveMode', 'visibleWhen'] as const;
const objectPropertyKeys = new Set(['x', 'y', 'width', 'height', 'visible', 'layer', ...Object.keys(uiLayoutPropertyFields), ...uiLayoutObservationProperties]);
const skinStates = ['idle', 'hover', 'pressed', 'selected', 'disabled'] as const;
const backgroundByState = { idle: 'background', hover: 'hoverBackground', pressed: 'pressedBackground', selected: 'selectedBackground', disabled: 'disabledBackground' } as const;

function selectedFields<Value extends object, Key extends keyof Value>(record: Value, keys: readonly Key[]): Partial<Pick<Value, Key>> {
  return Object.fromEntries(keys.filter(key => record[key] !== undefined).map(key => [key, record[key]])) as Partial<Pick<Value, Key>>;
}

function propertyPatch(controls: Controls) { return Object.keys(controls).length ? { propertyControls: controls } : {}; }

function ownerProperty(property: string) {
  const path = Object.hasOwn(uiProperties, property) ? uiProperties[property as UiProperty].path : undefined;
  return objectPropertyKeys.has(property) || (path?.[0] === 'style' && objectStyleKeys.some(field => field === path[1]));
}

function buttonRecipe(scope: RecipeContext): RecipeObject {
  const { project, page, peers, pageId, patch } = scope;
  const source = createUiComponent(project, page, 'button', '', peers, patch);
  const { style = {}, skin, propertyControls = {}, text, binding, assetId, assetParameterId, imageEffects } = source;
  const objectControls: Controls = {}, surfaceControls: Controls = {}, textControls: Controls = {}, inputControls: Controls = {}, imageControls: Controls = {};
  for (const [key, control] of Object.entries(propertyControls)) {
    const definition = Object.hasOwn(uiProperties, key) ? uiProperties[key as UiProperty] : undefined;
    const styleKey = definition?.path[0] === 'style' ? definition.path[1] : undefined;
    if (ownerProperty(key)) objectControls[key] = control;
    else if (surfaceStyleKeys.some(field => field === styleKey)) surfaceControls[key] = control;
    else if (key === 'image' || key === 'imageFit' || definition?.path[0] === 'imageEffects') imageControls[key] = control;
    else if (key === 'text' || styleKey) textControls[key] = control;
    else if (key === 'idleImage') imageControls.image = control;
    else if (definition?.path[0] === 'skin') throw new Error(`“${definition.name}”的变量关联不能无损转到独立图片组件，未创建对象。`);
    else inputControls[key] = control;
  }
  const objectStyle = selectedFields(style, objectStyleKeys);
  const placement: Patch = { ...selectedFields(source, placementKeys),
    name: source.name || text || uiObjectRecipes.button.name, ...propertyPatch(objectControls), ...(Object.keys(objectStyle).length ? { style: objectStyle } : {}) };
  const theme = uiPageTheme(project, pageId);
  const background: Style = { background: uiStateColor(source, 'idle', theme.accent), hoverBackground: uiStateColor(source, 'hover', theme.accent),
    pressedBackground: uiStateColor(source, 'pressed', theme.accent), selectedBackground: uiStateColor(source, 'selected', theme.accent),
    disabledBackground: uiStateColor(source, 'disabled', theme.accent), ...selectedFields(style, surfaceStyleKeys) };
  const caption: Style = { ...style, align: style.align ?? 'center', textBox: 'caption' };
  for (const key of [...objectStyleKeys, ...surfaceStyleKeys, 'imageFit'] as const) delete caption[key];
  const clickable: Patch = { ...selectedFields(source, ['blueprintId', 'nativeSlot', 'events', 'clickMode', 'flowEvent', 'recordAction',
    'buttonBehaviors', 'hoverSoundId', 'clickSoundId', 'shortcut', 'tooltip', 'disabled', 'selectedWhen', 'enabledWhen', 'parameterId', 'preference', 'preferenceValue', 'preferenceCharacterId']),
    ...propertyPatch(inputControls), name: '点击交互', action: source.action };
  if (source.tooltip === undefined && uiButtonTooltipFollowsText(source) && text) clickable.tooltip = text;
  const surface: RecipePart = { kind: 'image', patch: { name: '图像', text: '', style: background, ...propertyPatch({ ...surfaceControls, ...imageControls }) } };
  const members: RecipePart[] = [surface];
  if (assetId || assetParameterId || skinStates.some(state => skin?.[state]) || Object.keys(imageControls).length) {
    Object.assign(surface.patch, { assetId: assetId ?? skin?.idle, assetParameterId, imageEffects,
      skin: skin && selectedFields(skin, ['hover', 'pressed', 'selected', 'disabled', 'brightness', 'borders']) });
    background.imageFit = skin?.fit ?? style.imageFit ?? 'stretch';
    const pictures = { ...skin, idle: assetId ?? skin?.idle };
    for (const state of skinStates) if (uiSkinAsset(pictures, state)) background[backgroundByState[state]] = transparent;
  }
  if (skin?.hideText && (binding || Object.keys(textControls).length)) throw new Error('隐藏的按钮文字仍有关联，请先选择常规文字组件承接这份数据。');
  if (!skin?.hideText) members.push({ kind: 'text', patch: { name: '文字', text, style: caption, binding, ...propertyPatch(textControls) } });
  members.push({ kind: 'button', patch: clickable });
  return { patch: placement, members };
}

function stagger(peers: UiComponent[], x: number, y: number, width: number, height: number) {
  for (let slot = 0; slot < 15; slot++) {
    const rect = { x: x + Math.floor(slot / 5) * .035, y: y + slot % 5 * .12, width, height };
    if (!peers.some(component => !component.parentId && !component.objectId && Math.abs(component.x - rect.x) < .001 && Math.abs(component.y - rect.y) < .001)) return rect;
  }
  return { x, y, width, height };
}

function imageButtonRecipe(scope: RecipeContext): RecipeObject {
  const patch: Patch = { ...stagger(scope.peers, .30, .26, .28, .09), name: '图文按钮', text: '按钮', action: undefined, ...scope.patch,
    style: { fontSize: uiSharedTemplateFontSize(scope.project, 'imageButton'), background: '#283133', ...scope.patch.style } };
  const object = buttonRecipe({ ...scope, patch });
  object.children = [{ patch: { name: '图标', x: .055, y: .16, width: .16, height: .68, inheritState: true, childLayer: 'foreground' },
    members: [{ kind: 'image', patch: { name: '图标', assetId: undefined, text: '', style: { imageFit: 'contain' } } }] }];
  return object;
}

function volumeRowRecipe({ project, peers, patch }: RecipeContext): RecipeObject {
  const channel = patch.preference ?? nextUiVolumeChannel(peers);
  if (!uiVolumeChannels.some(value => value === channel) && channel !== 'characterVolume') throw new Error('音量设置行需要有效的音量声道。');
  if (patch.preferenceCharacterId && (channel !== 'characterVolume' || !project.characters.some(character => character.id === patch.preferenceCharacterId))) throw new Error('请为角色单独音量选择有效的角色，或留空以控制旁白及其他。');
  if (patch.parameterId) throw new Error('音量设置行使用玩家音量声道；要控制作品变量，请添加独立的输入组件。');
  const label = preferenceInfo(project, channel).name, objectControls: Controls = {}, titleControls: Controls = {}, sliderControls: Controls = {};
  for (const [property, control] of Object.entries(patch.propertyControls ?? {})) {
    const definition = Object.hasOwn(uiProperties, property) ? uiProperties[property as UiProperty] : undefined;
    (ownerProperty(property) ? objectControls : property === 'text' || definition?.path[0] === 'style' && definition.kinds?.includes('text') ? titleControls : sliderControls)[property] = control;
  }
  const objectStyle = selectedFields(patch.style ?? {}, objectStyleKeys);
  const titleStyle: Style = { fontSize: uiSharedTemplateFontSize(project, 'volumeRow'), align: 'left', ...patch.style };
  for (const key of objectStyleKeys) delete titleStyle[key];
  return { patch: { ...stagger(peers, .24, .25, .52, .095), ...selectedFields(patch, placementKeys), name: patch.name ?? label,
    ...propertyPatch(objectControls), ...(Object.keys(objectStyle).length ? { style: objectStyle } : {}) }, children: [
    { patch: { x: .02, y: 0, width: .27, height: 1, name: '标题' }, members: [{ kind: 'text', patch: { name: '文字', text: patch.text ?? label,
      style: titleStyle, ...propertyPatch(titleControls) } }] },
    { patch: { ...volumeSliderGeometry(true), name: '音量' }, members: [{ kind: 'preference', patch: { name: '音量滑条', text: '', preference: channel,
      ...selectedFields(patch, ['preferenceCharacterId', 'disabled', 'enabledWhen', 'controlRange']), ...propertyPatch(sliderControls),
      nativeSlot: patch.nativeSlot ?? extraPreferenceSlot, slider: { showLabel: false, showPercentage: true, ...patch.slider } } }] },
  ] };
}

function context(project: Project, pageId: string, patch: Patch): RecipeContext {
  const page = templatePage(project, pageId);
  if (!page) throw new Error('页面或界面方案已不存在，请重新选择。');
  return { project, pageId, page: page.page, peers: page.components, localCount: page.local.length, patch };
}

function countEntries(object: RecipeObject): number {
  return 1 + (object.members?.length ?? 0) + (object.children ?? []).reduce((total, child) => total + countEntries(child), 0);
}

function objectPlan(project: Project, pageId: string, key: UiObjectRecipeKind, patch: Patch) {
  const scope = context(project, pageId, patch), recipe: ObjectRecipe = uiObjectRecipes[key];
  if (recipe.allowedPages && !recipe.allowedPages.includes(scope.page)) throw new Error(`“${recipe.name}”只能添加到${recipe.allowedPages.map(page => `“${uiPageNames[page]}”`).join('或')}页。`);
  const plan = recipe.create(scope), needed = countEntries(plan), remaining = uiComponentLimit - scope.localCount;
  if (needed > remaining) throw new Error(`“${recipe.name}”需要 ${needed} 个对象和组件位置，当前方案仅剩 ${remaining} 个。`);
  return plan;
}

export function uiObjectRecipeProblem(project: Project, pageId: string, kind: UiObjectRecipeKind, patch: Patch = {}): string | undefined {
  try { objectPlan(project, pageId, kind, patch); }
  catch (error) { return error instanceof Error ? error.message : String(error); }
}

export function insertUiObjectRecipe(project: Project, pageId: string, kind: UiObjectRecipeKind, patch: Patch = {}): UiComponent {
  const plan = objectPlan(project, pageId, kind, cloneData(patch));
  const page = templatePage(project, pageId)!;
  const start = page.local.length, originalFormat = project.schemaVersion;
  try {
    const insert = (spec: RecipeObject, parentId?: string): UiComponent => {
      const owner = insertUiObject(project, pageId, undefined, { ...spec.patch, parentId: parentId ?? spec.patch.parentId, editor: undefined });
      if (spec.patch.style) owner.style = spec.patch.style;
      if (spec.patch.propertyControls) owner.propertyControls = spec.patch.propertyControls;
      for (const part of spec.members ?? []) addUiObjectComponent(project, pageId, owner.id, part.kind, part.patch);
      for (const child of spec.children ?? []) insert(child, owner.id);
      if (spec.patch.editor) owner.editor = spec.patch.editor;
      return owner;
    };
    return insert(plan);
  } catch (error) {
    page.local.splice(start);
    project.schemaVersion = originalFormat;
    throw error;
  }
}

export function insertUiAuthoringObject(project: Project, pageId: string, kind?: Kind, patch: Patch = {}): UiComponent {
  return kind === 'button' ? insertUiObjectRecipe(project, pageId, 'button', patch) : insertUiObject(project, pageId, kind, patch);
}
