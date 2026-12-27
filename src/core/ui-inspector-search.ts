import type { Project, UiComponent, UiPropertyControl } from './model';
import { uiDesignProperties, uiDesignPropertyApplies } from './ui-design-properties';
import { uiControlDefinition } from './ui-control-properties';
import { bindingNames, uiInstalledComponentType } from './ui-names';
import { uiControlKindName } from './ui-control-authoring';
import { uiImageModeNames, uiLegacyImageFill } from './ui-image';
import { uiFitNames } from './ui';
import { uiInspectorMemberDescription, type UiInspectorMemberDescription, type UiInspectorSection } from './ui-inspector-sections';
import { uiInspectorPartLabels } from './ui-inspector-collection';
import { uiInspectorControlEvents } from './ui-inspector-interaction';
import { conditionDescription } from './condition-description';
import { uiRepeatSource } from './ui-repeat';
import { gameListEntry } from './game-data';
import { uiButtonClickPlan, uiClickPlanRows, uiClickStepLabel } from './ui-click-steps';
import { uiActionInfo } from './ui-action-authoring';
import { uiHasInteractionSounds } from './ui-sound';
import { uiInspectorContentTitle, uiInspectorImageMode, uiInspectorIsInput, uiInspectorTextEffectProperties, uiInspectorTextProperties, uiInspectorUsesTextSection, type UiInspectorContentFields } from './ui-inspector-content';
import { uiButtonBehaviorInstalled, uiButtonBehaviorNames, uiButtonPropertyBehavior, type UiButtonBehavior } from './ui-button-behavior-state';
import { editableTextStyleProperties, uiInspectorAppearanceStates, uiInspectorBackgrounds, uiInspectorSkinApplies, uiInspectorSlicingLabels, uiInspectorStateImages, uiInspectorStateNames, uiInspectorStyleCapabilities, uiInteractionIconSearch } from './ui-inspector-appearance';
import { uiInspectorArrangeProperties, uiInspectorContainerProperties, uiInspectorScrollProperties } from './ui-inspector-layout';
import { collectionSupports } from './ui-collection-layout';
import { uiProperties, type UiProperty } from './ui-properties';
import { uiPropertyControlFor, uiPropertyControlKey, uiPropertyControlModes, uiPropertyControlProblems, uiPropertyControlSourceName } from './ui-property-control';

export type UiInspectorSearchGroup = UiInspectorSection['group'] | 'layout' | 'children' | 'bindings';

const groupLabels: Record<UiInspectorSearchGroup, readonly string[]> = {
  region: ['区域', '跟随对象', '自定义区域', '区域横向', '区域纵向', '区域宽', '区域高'],
  content: ['内容', '内容来源', '查看来源参数'],
  layout: ['位置与大小', '位置尺寸单位', '百分比 %', '像素 px', '相对画面', '相对父内容区', '相对父对象外框', '相对父外框',
    '排列中的附加偏移与尺寸', '在队列中微调', '位置参照', '位置参照预设', '九宫格', '更多变换与层级',
    '父对象与层级', '父级与层级', '父对象', '编辑父对象', '页面根级', '放置位置', '子对象放置位置', '前后层级',
    '父级内容前方', '父级内容后方', '前景子对象', '背景子对象', '跟随父级按钮状态', '更多布局', '高级变换', '恢复锚点与变换默认值', '恢复默认变换'],
  visibility: ['可见性', '游戏中显示', '运行时显示', '显示状态'],
  children: ['子对象', '子对象列表', '子对象布局', '排列子对象', '设置子对象布局', '容器布局', '恢复子对象布局默认值', '裁剪与滚动',
    '添加或复制对象', '添加子图片', '添加背景子图', '添加子文字', '添加子按钮', '复制组件及子对象'],
  'collection-layout': [],
  bindings: ['已关联属性', '已关联', '属性控制', '值的来源', '控制来源', '默认设置', '单向跟随参数', '跟随参数', '与参数双向同步', '与参数互相更新', '关联其他属性', '新建参数并关联', '原关联需要修复', '跟随', '同步', '双向',
    '属性跟随参数', '参数绑定', '属性联动', '替换联动', '解除联动', '联动组件', '联动属性', '联动参数',
    '跟随参数的属性', '来源参数', '更换来源参数', '跟随此参数', '打开已有联动蓝图', '改用所选参数', '此属性的已有联动', '其他已联动属性',
    '新建参数并联动', '新建联动参数', '新参数名称', '新参数初始值', '新参数所属参数集', '创建参数并联动', '蓝图控制'],
  appearance: ['外观', '恢复本组外观'],
  interaction: ['交互'],
};

const containerProperties: ReadonlySet<UiProperty> = new Set(uiInspectorContainerProperties);
const textProperties: ReadonlySet<UiProperty> = new Set(uiInspectorTextProperties);

/** Registry names remain searchable even when the inspector uses a short label. */
const propertyLabels: Partial<Record<UiProperty, readonly string[]>> = {
  x: ['横向位置', '横向附加偏移', '左右偏移', 'X'], y: ['纵向位置', '纵向附加偏移', '上下偏移', 'Y'], width: ['宽度', '宽', 'W'], height: ['高度', '高', 'H'], layer: ['显示层级', '前后层级'],
  anchorX: ['横向锚点', '锚点', '位置参照点 X', '位置参照点', '更多布局', '更多变换与层级'], anchorY: ['纵向锚点', '位置参照点 Y'], pivotX: ['横向轴心', '轴心', '定位基点 X', '定位基点'], pivotY: ['纵向轴心', '定位基点 Y'],
  layoutRotation: ['整体旋转', '旋转'], scaleX: ['横向缩放', '镜像'], scaleY: ['纵向缩放'], layoutFlow: ['排列方式', '子对象排列', '排列子对象'],
  layoutOrder: ['排列顺序', '队列位置'], childGap: ['子对象间距'], paddingLeft: ['内边距', '左侧'], paddingRight: ['内边距', '右侧'], paddingTop: ['内边距', '上方'], paddingBottom: ['内边距', '下方'],
  clipChildren: ['裁剪与滚动', '裁剪超出部分'], scrollX: ['横向初始位置', '查看滚动范围', '横向滚动范围', '有效位置'], scrollY: ['纵向初始位置', '查看滚动范围', '纵向滚动范围', '内容宽度', '内容高度'], scrollMode: ['滚动方向'],
  font: ['字体', '沿用页面字体'], fontSize: ['字号'], textColor: ['文字颜色'], hoverTextColor: ['文字颜色', '鼠标经过文字颜色', '按住文字颜色'], selectedTextColor: ['文字颜色', '开启文字颜色'], disabledTextColor: ['文字颜色', '不可用文字颜色'], align: ['文字对齐'],
  outlineWidth: ['文字效果', '文字描边', '描边宽度'], outlineColor: ['描边颜色'], outlineOpacity: ['描边不透明度 %'],
  shadowX: ['文字效果', '文字阴影', '阴影横向偏移'], shadowY: ['阴影纵向偏移'], shadowBlur: ['阴影柔化'], shadowSpread: ['阴影扩展'], shadowColor: ['阴影颜色'], shadowOpacity: ['阴影不透明度 %'],
  opacity: ['控件不透明度 %'], radius: ['边框与圆角', '圆角半径'], borderWidth: ['边框宽度'], borderColor: ['边框颜色'],
  background: ['背景颜色', '底色'], hoverBackground: ['背景颜色', '鼠标经过背景'], pressedBackground: ['背景颜色', '按住背景'], selectedBackground: ['背景颜色', '开启背景'], disabledBackground: ['背景颜色', '不可用背景'],
  idleImage: ['普通图片'], hoverImage: ['鼠标经过图片'], pressedImage: ['按住图片'], selectedImage: ['开启图片'], disabledImage: ['不可用图片'],
  image: ['图片素材'], imageFit: ['图片缩放', '图片横向缩放', '图片纵向缩放', '缩放倍率', '原图尺寸'],
  imageCropX: ['图片裁切、翻转与乘色', '横向裁切起点'], imageCropY: ['纵向裁切起点'], imageCropWidth: ['裁切宽度'], imageCropHeight: ['裁切高度'], imageTint: ['图片乘色', '图片染色'],
  video: ['视频来源', '视频素材', '固定视频', '参数为空时显示'], videoPoster: ['加载时显示图片'], videoLoop: ['循环播放'],
  spineSkin: ['骨骼皮肤'], spineLoop: ['动画循环'], spineSpeed: ['动画速度'], spineFit: ['骨骼布局'], spineScale: ['骨骼缩放'], spineOriginX: ['横向原点 %'], spineOriginY: ['纵向原点 %'], spineRotation: ['骨骼旋转'],
  value: ['初始进度 %', '进度条初始值'], placeholder: ['输入占位文字'], maxLength: ['输入最大长度'],
  readOnly: ['只读', '禁止用户改值'], sliderReverse: ['反向滑条'], sliderShowLabel: ['显示滑条标题'],
  sliderTrackHeight: ['滑条尺寸', '滑轨高度'], sliderThumbWidth: ['滑条尺寸', '滑块宽度'], sliderThumbHeight: ['滑条尺寸', '滑块高度'],
  sliderTrackImage: ['轨道与滑块图片', '滑条底图'], sliderFillImage: ['滑条填充图'], sliderThumbImage: ['普通滑块', '滑块状态'], sliderHoverThumbImage: ['悬停滑块', '鼠标经过滑块'], sliderPressedThumbImage: ['按住滑块'], sliderDisabledThumbImage: ['不可用滑块'],
};

function designPropertyLabels(property: UiProperty) {
  const info = uiProperties[property];
  return [property, info.name, ...(info.unit ? [info.unit] : []), ...(propertyLabels[property] ?? []), ...Object.values(info.options ?? {})];
}

export const uiInspectorObjectGroups = {
  arrange: { id: 'arrange', title: '排列子对象', searchKeywords: ['子对象布局', '容器布局', '恢复子对象布局默认值', ...uiInspectorArrangeProperties.flatMap(designPropertyLabels)] },
  scroll: { id: 'scroll', title: '裁剪与滚动', searchKeywords: ['滚动范围', ...uiInspectorScrollProperties.flatMap(designPropertyLabels)] },
  repeat: { id: 'repeat', title: '每条记录显示一行', searchKeywords: ['按数据重复', '列表', '台词记录', '数据来源', '每一行', '行间距', '显示滚动条', '每页条数', '最多显示条数'] },
} as const;

function propertyGroup(component: UiComponent, property: UiProperty): UiInspectorSearchGroup {
  const path = uiProperties[property].path;
  if (path[0] === 'region') return 'region';
  if (property === 'opacity' || property === 'visible') return 'visibility';
  if (property === 'enabled' || property === 'selected') return 'interaction';
  if (containerProperties.has(property)) return 'children';
  if (path[0] === 'layout' || ['x', 'y', 'width', 'height', 'layer'].includes(property)) return 'layout';
  if (['readOnly', 'sliderReverse', 'tooltip', 'hoverSound', 'clickSound'].includes(property)) return 'interaction';
  if (textProperties.has(property) && uiInspectorUsesTextSection(component)) return 'content';
  if (['text', 'value', 'image', 'imageFit', 'video', 'videoPoster', 'videoLoop', 'placeholder', 'maxLength'].includes(property) || property.startsWith('spine')) return 'content';
  if (['style', 'skin', 'slider', 'imageEffects'].includes(path[0])) return 'appearance';
  return 'content';
}

function sourceLabels(project: Project, control: UiPropertyControl) {
  return ['控制来源', '关联参数', '恢复默认设置', control.mode === 'sync' ? '同步' : '跟随', uiPropertyControlModes[control.mode], uiPropertyControlSourceName(project, control)];
}

const soundProperties = ['clickSound', 'hoverSound'] as const;
const soundLabels = [
  '声音反馈', '点击音效', '悬停音效', '按钮点击音效', '按钮悬停音效',
  '点击时', '鼠标移入时', ...soundProperties,
];
const buttonSoundLabels = ['按钮音效', '交互音效', '启用按钮音效'];
const disabledButtonSoundLabels = [...soundLabels, ...buttonSoundLabels];
const activeSoundLabels = [...soundLabels, '使用页面默认音效', '跟随页面', '静音', '不播放', ...soundProperties.map(property => uiProperties[property].name)];
const activeButtonSoundLabels = [...activeSoundLabels, ...buttonSoundLabels];

/** A button's two sound triggers live in its interaction group. Disabled legacy
 * feedback keeps an enable entry, without indexing hidden source controls. */
export function uiInspectorSoundSearchLabels(project: Project, component: UiComponent): readonly string[] {
  const button = component.kind === 'button';
  if (!uiHasInteractionSounds(component)) return [];
  if (button && !uiButtonBehaviorInstalled(component, 'sound')) return disabledButtonSoundLabels;
  const baseLabels = button ? activeButtonSoundLabels : activeSoundLabels;
  if (!component.propertyControls?.clickSound && !component.propertyControls?.hoverSound) return baseLabels;
  const labels = new Set(baseLabels);
  for (const property of soundProperties) {
    const linked = uiPropertyControlFor(project, component, property);
    if (!linked) continue;
    for (const label of sourceLabels(project, linked.control)) labels.add(label);
  }
  return [...labels];
}

/** Installed behaviors own their fields and source parameters. Call only while
 * searching, with the actual button rather than its container or title object. */
export function uiInspectorButtonBehaviorSearchLabels(project: Project, component: UiComponent, behavior: UiButtonBehavior): readonly string[] {
  if (!uiButtonBehaviorInstalled(component, behavior) || behavior === 'shortcut') return [];
  if (behavior === 'sound') return uiInspectorSoundSearchLabels(project, component);
  const labels = ['tooltip', uiProperties.tooltip.name, uiButtonBehaviorNames.tooltip];
  const linked = uiPropertyControlFor(project, component, 'tooltip');
  if (linked) labels.push(...sourceLabels(project, linked.control));
  else if (component.tooltip !== undefined) labels.push('恢复默认悬停提示');
  return labels;
}

export function uiInspectorButtonGroupLabels(project: Project, component: UiComponent, behavior: Exclude<UiButtonBehavior, 'sound'>) {
  const name = uiButtonBehaviorNames[behavior];
  return [name, '启用' + name, '按钮' + name, ...uiInspectorButtonBehaviorSearchLabels(project, component, behavior)];
}

const textEffectLabels = ['恢复文字效果', ...uiInspectorTextEffectProperties.flatMap(designPropertyLabels)];
/** A match on a specific effect (or its parameter) must also open the nested effect fields. */
export function uiInspectorTextEffectSearchLabels(project: Project, component: UiComponent): readonly string[] {
  if (!component.propertyControls) return textEffectLabels;
  return [...textEffectLabels, ...uiInspectorTextEffectProperties.flatMap(key => {
    const link = component.propertyControls?.[key];
    return link ? sourceLabels(project, link) : [];
  })];
}

const backgrounds = new Set<UiProperty>(Object.values(uiInspectorBackgrounds));

export function uiInspectorStyleTextLabels(project: Project, component: UiComponent) {
  const properties = editableTextStyleProperties(project, component, uiInspectorAppearanceStates(project, component));
  return properties.flatMap(key => {
    const link = component.propertyControls?.[key];
    return [...designPropertyLabels(key), ...(link ? sourceLabels(project, link) : [])];
  });
}

function propertyIndex(project: Project, component: UiComponent, fields?: UiInspectorContentFields) {
  const index: Record<UiInspectorSearchGroup, Set<string>> = {
    layout: new Set(), children: new Set(), bindings: new Set(), 'collection-layout': new Set(), region: new Set(),
    content: new Set(), appearance: new Set(), interaction: new Set(), visibility: new Set(),
  };
  const { states, imageMode, hasFill, supportedStateColor } = uiInspectorStyleCapabilities(project, component);
  const text = new Set<UiProperty>(editableTextStyleProperties(project, component, states));
  const groupOf = (property: UiProperty) => {
    if (uiButtonPropertyBehavior(property)) return;
    if (fields && property === 'text' && component.kind === 'text' && !fields.text) return;
    if (fields && property === 'value' && component.kind === 'progress' && !fields.progress) return;
    if (component.kind === 'button' && component.skin?.hideText && (property === 'text' || textProperties.has(property))) return;
    if (textProperties.has(property) && !text.has(property)) return;
    const path = uiProperties[property].path;
    if (imageMode === 'color' && (property === 'image' || property === 'imageFit' || path[0] === 'imageEffects')) return;
    if (backgrounds.has(property) && !(component.kind === 'progress' && property === 'selectedBackground')) {
      if (!hasFill || property !== 'background' && !(supportedStateColor && states.some(state => uiInspectorBackgrounds[state] === property))) return;
    }
    return propertyGroup(component, property);
  };
  for (const property of uiDesignProperties) {
    const group = groupOf(property);
    if (!group || !text.has(property) && !uiDesignPropertyApplies(component, property, project)) continue;
    for (const name of designPropertyLabels(property)) index[group].add(name);
  }
  for (const [property, control] of Object.entries(component.propertyControls ?? {})) {
    const key = Object.hasOwn(uiProperties, property) ? uiPropertyControlKey(project, component, property as UiProperty) : undefined;
    const names = [property, key ? uiProperties[key].name : property, ...sourceLabels(project, control)];
    if (property === 'text') names.push('显示格式', '小数位', '前缀', '后缀', '百分比', '单位');
    const group = key && groupOf(key);
    for (const name of names) {
      index.bindings.add(name);
      if (group) index[group].add(name);
    }
  }
  return index;
}

export const uiInspectorMoreTitle = '更多交互设置';
export const uiInspectorButtonEventsTitle = '其他触发时机';
export const uiInspectorDiagnosticsTitle = '流程出口与事件诊断';
export const uiInspectorFlowExitLabels = ['在页面流程图中显示此出口', '按钮流程图出口', '自动判断', '公开为流程图出口', '只在页面内部使用', '按钮流程图出口名称', '出口名称'];
export const uiInspectorConditionNames = { visibleWhen: '显示', enabledWhen: '可操作', selectedWhen: '选中状态' } as const;
export const uiInspectorConditionProperties = { visibleWhen: 'visible', enabledWhen: 'enabled', selectedWhen: 'selected' } as const;

export function uiInspectorConditionLabels(project: Project, component: UiComponent, field: keyof typeof uiInspectorConditionNames) {
  const label = uiInspectorConditionNames[field] + '条件';
  const property = uiInspectorConditionProperties[field];
  const linked = component.propertyControls?.[property];
  const labels = [field, property, label, '添加' + label, '应用' + label, '清除' + label];
  const condition = component[field];
  if (condition) labels.push(conditionDescription(project, condition), '条件组合方式', '状态比较', '全部满足', '任一满足', '不满足');
  if (linked) labels.push(...sourceLabels(project, linked));
  if (field === 'visibleWhen') labels.push('始终显示', '显示状态', '默认隐藏');
  if (field === 'enabledWhen') labels.push('启用', '禁用');
  if (field === 'selectedWhen') labels.push('选中条件');
  return labels;
}

function interactionSettingsLabels(project: Project, component: UiComponent) {
  const labels = [uiInspectorMoreTitle, ...uiInspectorConditionLabels(project, component, 'enabledWhen'), '当前绑定不适用的事件'];
  if (component.kind === 'button') {
    labels.push('音效、提示、快捷键与更多', ...uiInspectorConditionLabels(project, component, 'selectedWhen'));
    if (!uiRepeatSource(project, component)) labels.push('点击事件图', '鼠标', '更多按钮事件', uiInspectorButtonEventsTitle,
      '已有蓝图', uiInspectorDiagnosticsTitle, ...uiInspectorFlowExitLabels);
  }
  return labels;
}

function buttonBehaviorLabels(project: Project, component: UiComponent) {
  return (['tooltip', 'shortcut'] as const).flatMap(behavior => uiInspectorButtonGroupLabels(project, component, behavior));
}

export function uiInspectorMoreSearchLabels(project: Project, component: UiComponent) {
  const labels = interactionSettingsLabels(project, component);
  if (component.kind === 'button') labels.push(...uiInspectorSoundSearchLabels(project, component), ...buttonBehaviorLabels(project, component));
  return labels;
}

export const uiInspectorSkinFitLabels = ['图片缩放', '图片缩放方式', ...Object.values(uiFitNames), '九宫格边距', '左边距', '上边距', '右边距', '下边距', '恢复图片缩放'];

export function uiInspectorSkinSearchLabels(project: Project, component: UiComponent) {
  const labels = ['贴图与状态图', ...uiInspectorSkinFitLabels, '图片亮度 %'];
  for (const state of uiInspectorAppearanceStates(project, component)) {
    labels.push(uiInspectorStateNames[state] + '图片');
    const key = uiInspectorStateImages[state];
    const source = component.propertyControls?.[key];
    if (source) labels.push(...sourceLabels(project, source));
    if (uiDesignPropertyApplies(component, key, project)) labels.push(...designPropertyLabels(key));
  }
  return labels;
}

function fieldLabels(project: Project, component: UiComponent, group: UiInspectorSearchGroup, properties: ReadonlySet<string>, fields?: UiInspectorContentFields): string[] {
  const contentTitle = group === 'content' ? uiInspectorContentTitle(component) : undefined;
  if (group === 'content' && !contentTitle) return [];
  const labels = new Set(group === 'content' && (component.kind === 'text' || component.kind === 'image' && component.objectId || collectionSupports(component)) ? ['内容'] : groupLabels[group]);
  if (contentTitle) labels.add(contentTitle);
  for (const property of properties) labels.add(property);
  if (group === 'layout' || group === 'children' || group === 'bindings' || group === 'region') return [...labels];
  const states = uiInspectorAppearanceStates(project, component);
  const control = uiControlDefinition(project, component), isControl = uiInspectorIsInput(component);
  const imageMode = uiInspectorImageMode(component);
  if (group === 'content') {
    if (imageMode) for (const label of ['图像类型', ...Object.values(uiImageModeNames), '图像', '纯色', '底图', '底板', '地板']) labels.add(label);
    if (uiInspectorUsesTextSection(component)) {
      for (const label of ['文字格式', '恢复文字外观', '恢复文字样式']) labels.add(label);
      if (states.length > 1) for (const label of ['预览状态', '文字预览状态', '文字颜色状态']) labels.add(label);
      if (uiDesignPropertyApplies(component, 'outlineWidth', project)) labels.add('恢复文字效果');
    }
    if (component.kind === 'staffRoll') for (const label of ['名单文字', '制作人员', '演职员']) labels.add(label);
    if (imageMode === 'image' && component.objectId) {
      for (const label of ['无默认图片', '空图片', '运行时赋图']) labels.add(label);
      labels.add(component.recordImage ? '备用图片' : fields?.mediaDriven ? '参数为空时显示' : '默认图片');
      if (fields?.thumbnail) labels.add('使用本行缩略图');
      if (uiLegacyImageFill(component)) { labels.add('旧版图片底色'); labels.add('仅显示图片'); }
      if (!fields?.mediaDriven && !component.recordImage && component.assetParameterId) for (const label of ['assetParameterId', '旧素材参数', '解除旧素材关联', '查看来源参数', project.variables.find(item => item.id === component.assetParameterId)?.name ?? '素材参数失效']) labels.add(label);
    } else if (imageMode === 'image' || component.kind === 'video') {
      for (const label of ['assetParameterId', '素材绑定', '素材参数', '素材来源参数']) labels.add(label);
      if (imageMode === 'image') for (const label of ['图片来源', '固定图片', '参数为空时显示']) labels.add(label);
    }
    if (imageMode === 'image' && component.style?.imageFit === 'nineSlice') for (const label of uiInspectorSlicingLabels) labels.add(label);
    if (imageMode === 'image' && (component.objectId || component.parentId)) for (const label of uiInteractionIconSearch) labels.add(label);
    if (fields?.textLayout) for (const label of ['文字排版', '正文（从顶部滚动）', '标题（垂直居中）']) labels.add(label);
    if (fields?.text) {
      labels.add('文字内容');
      if (component.binding) { labels.add(bindingNames[component.binding]); labels.add('解除旧绑定'); }
      else if (!component.propertyControls?.text) labels.add('固定文字');
    }
    // Choosing a Spine asset/initial clip uses the dedicated atomic editor;
    // these fields are intentionally excluded from the generic design adapter.
    if (component.kind === 'spine') for (const label of ['骨骼素材', '骨骼动画名称', '自动播放']) labels.add(label);
    if (isControl) {
      if (fields?.title) { labels.add('标题'); labels.add('控件标题'); }
      for (const label of ['parameterId', '当前值', '值来源', '绑定设置或参数', '默认设置或参数', '玩家设置', '初始值', '在参数集中查看', '绑定失效', '重新选择来源']) labels.add(label);
      if (control?.range || component.controlRange) {
        for (const property of ['minimum', 'maximum', 'step'] as const) { labels.add(property); labels.add(uiProperties[property].name); }
        for (const label of ['自定义控件范围', '控件数值范围', '应用整个控件范围', '恢复绑定源范围', '最小值', '最大值', '范围如何生效']) labels.add(label);
      }
      if (control?.choice) for (const label of component.parameterId ? ['横向选项组', '选项文字', '选项值'] : ['下拉选项', '添加选项', '删除选项', '选项文字', '选项值']) labels.add(label);
      if (!component.parameterId && component.preference === 'characterVolume') labels.add('配音角色');
    }
  }
  if (group === 'appearance') {
    if (states.length > 1) for (const label of ['预览状态', '外观预览状态']) labels.add(label);
    if (uiInspectorSkinApplies(project, component) && !imageMode) {
      for (const label of uiInspectorSkinSearchLabels(project, component)) labels.add(label);
    }
    if (imageMode === 'color') labels.add('色块颜色');
    if (imageMode === 'image') for (const label of ['乘色', '取图范围', '原图', '裁剪', '左 %', '上 %', '宽 %', '高 %', '左右翻转', '上下翻转']) labels.add(label);
    if (component.kind === 'progress') for (const label of ['轨道颜色', '填充颜色']) labels.add(label);
    if (control?.slider) labels.add('滑条外观');
    if (control?.choice && !component.parameterId) {
      for (const label of ['选项行高', '下拉箭头图片']) labels.add(label);
      if (component.preference !== 'windowSize') for (const label of ['下拉面板底图', '下拉选项状态图片', '选项状态', '普通选项图', '悬停选项图', '按住选项图', '不可用选项图']) labels.add(label);
    }
    if (isControl && component.slider && !control?.slider) labels.add('已保存滑条外观');
    if (isControl && component.selector && !(control?.choice && !component.parameterId)) labels.add('已保存下拉外观');
  }
  if (group === 'visibility') {
    for (const label of uiInspectorConditionLabels(project, component, 'visibleWhen')) labels.add(label);
    if (component.kind === 'flowchart') labels.add('整图不透明度 %');
    if (collectionSupports(component)) labels.add('整个列表不透明度 %');
    if (component.page === 'say' && properties.has('opacity')) { labels.add('playerOpacity'); labels.add('跟随玩家对话框透明度'); }
  }
  if (group === 'interaction') {
    const events = uiInspectorControlEvents(project, component);
    if (events.length) labels.add('控件事件');
    for (const event of events) {
      labels.add(event.label);
      labels.add('添加' + event.label + '事件');
      labels.add('编辑' + event.label + '事件');
    }
    if (component.kind === 'button' || control) {
      labels.add('允许玩家操作');
      for (const label of interactionSettingsLabels(project, component)) labels.add(label);
    }
    if (component.kind === 'button') {
      const source = uiRepeatSource(project, component);
      if (source) {
        const action = gameListEntry(source).action;
        labels.add('点击本行');
        labels.add('本行操作');
        if (action) labels.add(action.name);
      } else {
        for (const label of ['点击后', '点击行为', '点击动作', '点击操作', '点击执行顺序', '调用蓝图', '选择点击时动作', '添加操作', '确认框', '界面变换']) labels.add(label);
        const plan = uiButtonClickPlan(project.ui, component)?.plan;
        if (plan) {
          labels.add(plan.name);
          for (const step of uiClickPlanRows(plan)) labels.add(uiClickStepLabel(project, step));
        } else if (component.action) labels.add(uiActionInfo[component.action].name);
        if (component.confirmBeforeClick) for (const label of ['执行前二次确认', '提示文字', '转换为确认操作']) labels.add(label);
        if (component.action === 'setPlayerPreference') for (const label of ['绑定设置或参数', '玩家设置', '设置值', '配音角色']) labels.add(label);
      }
    }
    for (const label of uiInspectorSoundSearchLabels(project, component)) labels.add(label);
    if (isControl && component.readOnly !== undefined) labels.add('禁止用户改值');
  }
  return [...labels];
}

function sectionLabels(project: Project, component: UiComponent, description: UiInspectorMemberDescription, section: UiInspectorSection, index: ReturnType<typeof propertyIndex>) {
  const labels = [section.title, section.summary ?? '', ...(section.keywords ?? [])];
  if (section.editors.includes('collection-parts') && description.collection) {
    return [...labels, ...uiInspectorPartLabels(component, description.collection)];
  }
  if (section.group === 'visibility' && !section.editors.includes('visibility')) {
    return [...labels, ...designPropertyLabels('opacity')];
  }
  if (section.editors.includes('stage')) return [...labels, '演出', '舞台', '背景', '立绘', '显示方式', '完整显示', '填充裁切'];
  if (section.editors.includes('indicator')) return [...labels, '继续图标', '句末', '台词文字组件', '继续提示目标文字', '图片来源', '图片参数', '提示图片', '图片宽度'];
  if (section.editors.includes('audio')) labels.push('音乐', '音效', '语音', '混音分组', '自动播放', '默认背景音乐');
  if (section.editors.includes('flow')) labels.push('展示方式', '剧情节点', '节点外观', '排列与连线', '浏览部件', '玩家操作');
  return [...labels, ...fieldLabels(project, component, section.group, index[section.group], description.fields)];
}

export function uiInspectorSearchLabels(project: Project, component: UiComponent, group: UiInspectorSearchGroup): readonly string[] {
  if (group === 'layout' || group === 'children' || group === 'bindings' || group === 'content' && component.kind === 'button') {
    return fieldLabels(project, component, group, propertyIndex(project, component)[group]);
  }
  const description = uiInspectorMemberDescription(project, component);
  const index = propertyIndex(project, component, description.fields);
  const sections = description.sections.filter(section => section.group === group);
  return [...new Set(sections.flatMap(section => sectionLabels(project, component, description, section, index)))];
}

/** Template roots reuse the real title's index, including its source parameters
 * and inherited button states. An absent caption never indexes restoration data. */
export function uiInspectorTextSearchLabels(project: Project, component: UiComponent): readonly string[] {
  return uiInspectorUsesTextSection(component) ? uiInspectorSearchLabels(project, component, 'content') : [];
}

export function uiInspectorMemberSearch(project: Project, member: UiComponent, description: UiInspectorMemberDescription) {
  const index = propertyIndex(project, member, description.fields);
  const names = [member.name, uiInstalledComponentType(member), uiControlKindName(project, member)].filter((name): name is string => !!name);
  const labels = new Set([...names, description.summary, '启用组件', '停用组件']);
  const sections = new Map<string, string[]>();
  if (member.propertyControls) {
    for (const repair of uiPropertyControlProblems(project, member)) {
      labels.add('待修复关联');
      labels.add(repair.message);
      labels.add(uiPropertyControlSourceName(project, member.propertyControls[repair.property]));
    }
  }
  for (const section of description.sections) {
    const keywords = sectionLabels(project, member, description, section, index);
    if (description.click && section.group === 'appearance' && uiInspectorUsesTextSection(member)) {
      keywords.push(...fieldLabels(project, member, 'content', index.content));
      if (!member.binding && !member.propertyControls?.text) keywords.push(member.text);
    }
    if (description.click && section.group === 'interaction') keywords.push(...buttonBehaviorLabels(project, member));
    if (keywords.includes('控制来源')) keywords.push(...groupLabels.bindings);
    if (member.kind === 'image' && section.group === 'appearance') keywords.push('边框', '圆角');
    if (member.kind === 'image' && section.group === (description.fields.imageMode === 'color' ? 'appearance' : 'content')) keywords.push('背景颜色');
    if (section.editors.includes('text-style') && member.kind === 'staffRoll') keywords.push(member.text);
    sections.set(section.id, keywords);
    for (const keyword of keywords) labels.add(keyword);
  }
  return { labels: [...labels], names, sections };
}

export function uiObjectMemberSearchLabels(project: Project, member: UiComponent): readonly string[] {
  return uiInspectorMemberSearch(project, member, uiInspectorMemberDescription(project, member)).labels;
}
