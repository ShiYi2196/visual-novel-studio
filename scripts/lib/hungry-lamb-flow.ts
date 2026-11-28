import { effectiveScene, targets, type FlowStyle, type Project, type UiComponent, type UiSkin } from '../../src/core/model';
import { availableFlowStyleName } from '../../src/core/flow-style';
import { storyMenuEntries } from '../../src/core/story-menu';
import { lambBounds, replaceLambPage } from './hungry-lamb-layout';
import type { HungryLambAssetLoader } from './hungry-lamb-source';

const branchStyle = 'hl_flow_branch_style';
const endingStyle = 'hl_flow_ending_style';

function registerRouteStyles(project: Project, branch: UiSkin | undefined, ending: UiSkin | undefined) {
  const styles = project.ui.flowStyles ??= [];
  const add = (id: string, name: string, skin: UiSkin | undefined, fallback: NonNullable<FlowStyle['style']>) => {
    if (styles.some(style => style.id === id)) return;
    styles.push({ id, name: availableFlowStyleName(styles, name), ...(skin ? { skin } : {
      skin: { fit: 'stretch', hideText: false },
      style: { ...fallback, hoverTextColor: '#ffffff', selectedTextColor: '#ffffff', disabledTextColor: '#d0c9be', disabledBackground: '#45413d', borderWidth: 2, radius: 3, align: 'center' },
    }) });
  };
  add(branchStyle, '记忆梳理 · 分支', branch, { textColor: '#f0f5ed', background: '#34463f', hoverBackground: '#455d52', selectedBackground: '#455d52', pressedBackground: '#2a3833', borderColor: '#a0b39e' });
  add(endingStyle, '记忆梳理 · 结局', ending, { textColor: '#fff0df', background: '#593b34', hoverBackground: '#735044', selectedBackground: '#735044', pressedBackground: '#45302c', borderColor: '#c89c7c' });
}

function showStoryRoutes(project: Project) {
  const chapterEntries = new Set(storyMenuEntries(project, 'chapterList').map(entry => entry.nodeId));
  for (const scene of project.scenes) {
    const entry = project.nodes.find(node => node.sceneId === scene.id && node.kind === 'start') ?? project.nodes.find(node => node.sceneId === scene.id);
    if (entry && !chapterEntries.has(entry.id) && scene.flowchart?.visible === undefined) scene.flowchart = { ...scene.flowchart, visible: true };
  }
  const branches = new Set<string>(), parents = new Map<string, Set<string>>();
  const nodes = new Map(project.nodes.map(node => [node.id, node]));
  for (const node of project.nodes) {
    const exits = targets(node).flatMap(exit => exit.target && nodes.has(exit.target) ? [exit.target] : []);
    for (const target of exits) {
      if (node.kind === 'choice' && exits.length > 1) branches.add(target);
      const incoming = parents.get(target) ?? new Set<string>();
      incoming.add(node.id);
      parents.set(target, incoming);
    }
  }
  for (const node of project.nodes) {
    if (node.kind !== 'passage' || node.flowchart?.visible === false) continue;
    const merged = (parents.get(node.id)?.size ?? 0) > 1;
    if (!branches.has(node.id) && !merged) continue;
    const styleId = node.flowchart?.styleId ?? (merged && node.next && nodes.get(node.next)?.kind === 'end'
      ? endingStyle : branches.has(node.id) ? branchStyle : undefined);
    node.flowchart = { ...node.flowchart, visible: true, ...(styleId ? { styleId } : {}) };
  }
}

export async function applyHungryLambFlow(project: Project, load: HungryLambAssetLoader): Promise<void> {
  const sprite = (name: string) => load('sprites', `PlotAndDialogue/${name}.png`, 'ui');
  const backdrop = await sprite('flowchart_bg');
  const title = await sprite('flowchart_title_1');
  const mainCard = await sprite('flowchart_data_bg_L');
  const branchCard = await sprite('flowchart_data_bg_S');
  const endingCard = await sprite('flowchart_data_bg_NE');
  const lockedCard = await sprite('flowchart_data_lock_bg');
  const rail = await load('project', 'Assets/Texture2D/plotmap_progressbar_bg.png', 'ui');
  const handle = await load('project', 'Assets/Texture2D/plotmap_progressbar_button_normal.png', 'ui');
  const back = await load('sprites', 'Gallery/extra_button_back_normal_1.png', 'ui');
  const backHover = await load('sprites', 'Gallery/extra_button_back_click_1.png', 'ui');
  const font = await load('project', 'Assets/Font/SourceHanSerifCN-Bold.otf', 'font');
  const click = await load('project', 'Assets/AudioClip/Click_New.ogg', 'sound');
  const hover = await load('project', 'Assets/AudioClip/Highlight_New.ogg', 'sound');
  const camp = effectiveScene(project, 'scene_cliff_camp');
  const replayBackground = camp && !camp.entryActions?.some(action => action.kind === 'background')
    ? await load('project', 'Assets/Resources/starveling/texture/bg/山崖篝火夜.png', 'scene') : undefined;
  const nodeSkin = (assetId: string): UiSkin => ({ idle: assetId, disabled: lockedCard.id, fit: 'stretch', brightness: { hover: 118 / 255, pressed: 200 / 255 } });
  const controls: UiComponent[] = [{
    id: 'hl_flow_background', page: 'flowchart', kind: 'image', name: '记忆梳理 · 水墨背景', text: '',
    ...lambBounds(0, 0, 1920, 1080), assetId: backdrop.id, style: { imageFit: 'stretch' },
  }, {
    id: 'hl_flow_title', page: 'flowchart', kind: 'image', name: '记忆梳理 · 书法标题', text: '记忆梳理',
    ...lambBounds(0, 0, 270, 287), assetId: title.id, style: { imageFit: 'stretch' },
  }, {
    id: 'hl_flow_routes', page: 'flowchart', kind: 'flowchart', name: '章节路线 · 已读进度与重玩', text: '',
    ...lambBounds(0, 0, 1920, 1080), skin: nodeSkin(mainCard.id),
    style: { fontAssetId: font.id, fontSize: 42, align: 'center', textColor: '#ffffff', background: '#00000000', outlineWidth: 1, outlineColor: '#282326' },
    list: {
      layout: 'flow', flowDirection: 'horizontal', itemWidth: 548, itemHeight: 132, gapX: 50, gapY: 80,
      flowViewport: lambBounds(0, 287, 1920, 713), flowShowControls: true, flowShowVerticalScrollbar: false,
      flowScrollbar: { rect: lambBounds(593.5, 999, 733, 31), trackId: rail.id, trackHeight: 5, thumbHeight: 31,
        thumb: { idle: handle.id, fit: 'nineSlice', borders: { left: 24, right: 24, top: 0, bottom: 0 }, brightness: { hover: 245 / 255, pressed: 200 / 255 } } },
      flowLineStyle: 'elbow', flowLineWidth: 3, flowLineColor: '#c8c1bb', flowLockedLine: 'dim', flowLockedNode: 'show', flowLockedCaption: '未到达',
      lockUnread: true, showProgress: true, confirmJump: true,
    }, clickSoundId: click.id, hoverSoundId: hover.id,
  }, {
    id: 'hl_flow_back', page: 'flowchart', kind: 'button', name: '返回上一页', text: '返回', action: 'return',
    ...lambBounds(1669, 974, 201, 73), layer: 1,
    skin: { idle: back.id, hover: backHover.id, pressed: backHover.id, selected: backHover.id, hideText: true, fit: 'stretch' },
    clickSoundId: click.id, hoverSoundId: hover.id,
  }];
  if (camp && replayBackground) {
    const scene = project.scenes.find(item => item.id === camp.id)!;
    scene.entryActions = [{ kind: 'background', assetId: replayBackground.id, transition: 'none' }, ...(camp.entryActions ?? [])];
  }
  registerRouteStyles(project, branchCard.path ? nodeSkin(branchCard.id) : undefined, endingCard.path ? nodeSkin(endingCard.id) : undefined);
  showStoryRoutes(project);
  replaceLambPage(project, 'flowchart', { background: '#302e30', backgroundOpacity: 1 }, controls);
}
