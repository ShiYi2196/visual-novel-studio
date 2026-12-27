import { flowCaptionSlot, flowNodeAppearance } from '../core/flow-style';
import type { Project, UiButtonState, UiComponent, UiTheme } from '../core/model';
import { playerFlowViews, type PlayerFlowViews } from '../core/player-flow-content';
import { storyFlowBrowseLayout, storyFlowDefaults, storyFlowLayout, type FlowBox } from '../core/story-flow';
import { uiStateColor, uiTextColor } from '../core/ui';
import { uiComponentTheme } from '../core/ui-page-settings';
import { godotUiSkin } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';

function displayOptions<T extends object>(options: T): T {
  return JSON.parse(JSON.stringify(options, (_key, value) => value ?? undefined));
}

function stateColors(color: (state: UiButtonState) => string) {
  return { idle: color('idle'), disabled: color('disabled'), selected: color('selected'), hover: color('hover'), pressed: color('pressed') };
}

function nodeAppearance(theme: UiTheme, look: UiComponent, requireMedia: GodotMediaRequest) {
  const colors = stateColors(state => uiTextColor(look, theme, state));
  const fills = stateColors(state => uiStateColor(look, state, theme.accent));
  const fontAssetId = look.style?.fontAssetId ?? theme.fontAssetId;
  const style = {
    ...look.style, align: look.style?.align ?? 'center', textColor: colors.idle,
    fontSize: look.style?.fontSize ?? theme.fontSize, ...(fontAssetId ? { fontAssetId } : {}),
    ...(look.style?.borderWidth ? { borderColor: look.style.borderColor ?? theme.accent } : {}),
  };
  const states = godotUiSkin(look.skin, requireMedia, {});
  if (!look.skin?.disabled) delete states.disabled;
  if (fontAssetId && !look.skin?.hideText) requireMedia(fontAssetId, 'font');
  return displayOptions({ style, skin: { ...look.skin, ...states }, colors, fills });
}

export function godotFlowLayout(project: Project, component: UiComponent, requireMedia: GodotMediaRequest, projection?: PlayerFlowViews) {
  const list = component.list;
  if (list?.layout !== 'flow') return;
  const projected = projection ?? playerFlowViews(project, component);
  if (!projected.root.entries.length) return;

  const themed = { ...project, ui: uiComponentTheme(project, component) };
  const { view: frame, side, contentWidth, contentHeight, scrollbar } = storyFlowBrowseLayout(themed, component);
  const requested = new Set<string>();
  const request: GodotMediaRequest = (id, kind) => {
    const key = `${kind}:${id}`;
    if (requested.has(key)) return;
    requested.add(key);
    requireMedia(id, kind);
  };

  const appearances: ReturnType<typeof nodeAppearance>[] = [];
  const appearanceIds = new Map<string, number>();
  function appearanceFor(node: FlowBox) {
    const look = flowNodeAppearance(themed, component, node);
    const key = JSON.stringify([look.style, look.skin]);
    let index = appearanceIds.get(key);
    if (index === undefined) {
      index = appearances.length;
      appearanceIds.set(key, index);
      appearances.push(nodeAppearance(themed.ui, look, request));
    }
    if (!look.skin?.hideText && look.style?.captionParts?.length) {
      const count = node.parts?.length ?? 1;
      for (let part = 0; part < count; part++) {
        const font = flowCaptionSlot(look.style.captionParts, count, part)?.fontAssetId;
        if (font) request(font, 'font');
      }
    }
    return index;
  }

  const views = [];
  const visibleViews = new Set([projected.root]);
  for (const view of visibleViews) {
    const layout = storyFlowLayout(themed, component, view.id, view);
    const nodes = layout.nodes.map(node => {
      const { id, x, y, width, height, name, parts } = node;
      const viewId = node.viewId ?? node.groupId;
      const target = viewId && projected.views.get(viewId);
      if (target) visibleViews.add(target);
      const memberIds = node.callId ? [node.callId] : node.memberIds;
      return {
        id, x, y, width, height, name, appearance: appearanceFor(node),
        ...(parts ? { parts } : {}), ...(target ? { viewId } : {}), ...(memberIds ? { memberIds } : {}),
        ...(node.callId ? { callId: node.callId } : {}),
        ...(node.action === 'inspect' && !target ? { inspect: true } : {}),
        ...(node.sourceEntryId ? { captionId: node.sourceEntryId } : {}),
      };
    });
    const edges = layout.edges.map(({ from, to, points, endpoints }) => ({
      from, to, points, ...(endpoints ? { endpoints: endpoints.map(pair => ({ from: pair.from, to: pair.to })) } : {}),
    }));
    views.push({ id: view.id ?? '', width: layout.width, height: layout.height, nodes, edges });
  }

  const { flowScrollbar: scrollStyle, flowCurrentMarker: marker, flowLineAssetId: assetId, flowVerticalLineAssetId: verticalAssetId } = list;
  if (scrollStyle?.trackId) request(scrollStyle.trackId, 'image');
  if (scrollStyle?.thumb) godotUiSkin(scrollStyle.thumb, request, {});
  if (marker) request(marker.assetId, 'image');
  if (views.some(view => view.edges.some(edge => edge.points.length > 1))) {
    if (assetId) request(assetId, 'image');
    if (verticalAssetId) request(verticalAssetId, 'image');
  }

  return {
    viewport: { x: side.x, y: side.y, width: contentWidth, height: contentHeight }, scrollbar,
    ...(list.flowViewport ? { relativeViewport: { ...list.flowViewport } } : {}),
    ...((list.flowShowControls ?? true) ? { controlsRect: { x: frame.x + 24, y: frame.y + side.height, width: Math.max(1, frame.width - 24), height: 38 } } : {}),
    ...(scrollStyle ? { scrollStyle: displayOptions(scrollStyle) } : {}),
    vertical: list.flowDirection === 'vertical', verticalBar: list.flowShowVerticalScrollbar ?? true,
    controls: list.flowShowControls ?? true, showProgress: list.showProgress ?? false, lockUnread: list.lockUnread ?? false,
    lockedNode: list.flowLockedNode ?? 'show', lockedLine: list.flowLockedLine ?? 'show', lockedCaption: list.flowLockedCaption ?? '未到达',
    line: {
      width: list.flowLineWidth ?? storyFlowDefaults.flowLineWidth, color: list.flowLineColor ?? storyFlowDefaults.flowLineColor,
      ...(assetId ? { assetId } : {}), ...(verticalAssetId ? { verticalAssetId } : {}),
    },
    ...(marker ? { marker: displayOptions(marker) } : {}), views, appearances,
  };
}
