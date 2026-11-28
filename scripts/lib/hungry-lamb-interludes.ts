import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph } from '../../src/core/blueprint';
import type { BlueprintPin, Project, UiComponent, VariableValue, VisualObject } from '../../src/core/model';
import { addProjectGraphs, projectGraphs } from '../../src/core/project-resources';
import { createVisualObject, syncVisualPins, visualInputFields } from '../../src/core/visual-object';
import { lambBounds, replaceLambPage } from './hungry-lamb-layout';
import type { HungryLambAssetLoader } from './hungry-lamb-source';

export const hungryLambChapterId = 'hl_chapter_interlude';
export const hungryLambScreenTextId = 'hl_chapter_screen_text';
const chapterName = '饿殍章节题签';
const screenTextName = '饿殍屏幕文字';
const duration = 4;

function visualTimeline(id: string, name: string, prefix: string, root: VisualObject, clickSkip: boolean, description: string) {
  const graph = createBlueprintGraph('effect', name);
  graph.id = id; graph.callName = name; graph.performanceKind = 'standalone'; graph.timelineComponent = true;
  graph.playback = { clickSkip }; graph.description = description;
  const [event] = graph.nodes; event.id = `${prefix}_start`;
  const visual = blueprintNodeDefaults('savedAction'); visual.id = `${prefix}_visual`; visual.name = root.name; visual.x = 520; visual.y = 160;
  visual.properties.action = JSON.stringify(root); syncVisualPins(visual, root);
  const tail = blueprintNodeDefaults('delay'); tail.id = `${prefix}_tail`; tail.name = `等待${root.name}结束`; tail.properties.seconds = root.duration; tail.x = 980;
  graph.nodes.push(visual, tail);
  const link = (key: string, from: string, output: string, to: string, input: string) => {
    const problem = connectBlueprintPins(graph, from, output, to, input);
    if (problem) throw new Error(problem);
    graph.links[graph.links.length - 1].id = `${prefix}_link_${key}`;
  };
  link('start', event.id, 'exec', visual.id, 'exec_in'); link('end', visual.id, 'exec_out', tail.id, 'exec_in');
  const input = (key: string, label: string, type: BlueprintPin['dataType'], value: VariableValue, hint?: string) => {
    graph.exposedInputs.push({ ...blueprintPin(key, label, 'input', type, value), ...(hint && { description: hint }) });
    const read = blueprintNodeDefaults('getInput'); read.id = `${prefix}_read_${key}`; read.name = `输入 · ${label}`;
    read.properties.inputId = key; read.pins[0].dataType = type; read.x = 60; read.y = 210 + (graph.exposedInputs.length - 1) * 95;
    graph.nodes.push(read); return read.id;
  };
  const fields = visualInputFields(root);
  const expose = (key: string, label: string, target: VisualObject, property: string, hint?: string) => {
    const path = target === root ? property : `children/${root.children!.indexOf(target)}/${property}`;
    const field = fields.find(item => item.path.join('/') === path);
    if (!field) throw new Error(`${name}找不到输入目标：${label}`);
    link(key, input(key, label, field.type, field.value, hint), 'value', visual.id, `object_${field.key}`);
  };
  graph.timeline = { tracks: [{ id: `${prefix}_art_track`, name: root.name }], clips: [{ nodeId: visual.id, trackId: `${prefix}_art_track` }], tailNodeId: tail.id };
  return { graph, visual, tail, link, input, expose };
}

function chapterTimeline(backgroundId?: string, bandId?: string, maskId?: string, fontId?: string) {
  const layer = (content: VisualObject['content'], suffix: string, name: string, order: number, assetId?: string): VisualObject => ({
    ...createVisualObject(content, assetId), instanceId: `hl_chapter_${suffix}`, name, layer: order, duration,
  });
  const root = layer('group', 'card', '章节题签', 1000);
  root.chapterPresentation = true;
  root.retimeOnDuration = true;
  root.curves = { opacity: [{ at: 0, value: 0, easing: 'linear' }, { at: .45, value: 1, easing: 'outquad' },
    { at: 3.35, value: 1, easing: 'linear' }, { at: duration, value: 0, easing: 'linear' }] };
  const paper = layer('solid', 'paper', '题签底色', 0);
  paper.color = '#0D0E15';
  const background = layer('image', 'landscape', '章节背景', 1, backgroundId);
  background.imageFit = 'cover';
  const band = layer(bandId ? 'image' : 'solid', 'band', '题签底纹', 2, bandId);
  if (bandId) {
    band.imageFit = 'stretch';
    band.maskAssetId = maskId;
  } else {
    band.color = '#222222';
    band.width = .58;
    band.keyframes[0].x = band.width / 2;
  }
  const width = 336 * 1.99;
  const caption = (suffix: string, name: string, order: number, text: string, topCenter: number, height: number, fontSize: number) => {
    const part = layer('text', suffix, name, order);
    part.width = width / 1920; part.height = height / 1080;
    part.text = text; part.fontSize = fontSize; part.fontAssetId = fontId;
    part.textAlign = 'right'; part.textVerticalAlign = 'center';
    const start = (823 - width / 2) / 1920, end = (960 - width / 2) / 1920;
    part.keyframes[0].x = start; part.keyframes[0].y = topCenter / 1080;
    part.curves = { x: [{ at: 0, value: start, easing: 'linear' }, { at: 1.25, value: end, easing: 'outquad' }] };
    return part;
  };
  const title = caption('title', '章节名', 3, '章节标题', 540, 77 * 1.99, 82);
  const subtitle = caption('subtitle', '章节说明', 4, '', 655, 70, 31);
  root.children = [paper, background, band, title, subtitle];

  const { graph, expose } = visualTimeline(hungryLambChapterId, chapterName, 'hl_chapter', root, true,
    '在剧本中按需调用；填写本作品的章节名、可选说明和背景。版式取自章节题签预制体；移入与淡出为可编辑的近似演出，不含原题字、粒子着色器或剧情分支。');
  expose('title', '章节名', title, 'text'); expose('subtitle', '章节说明', subtitle, 'text');
  expose('background', '章节背景', background, 'assetId'); expose('duration', '时长', root, 'duration');
  return graph;
}

function screenTextTimeline(fontId?: string) {
  const text = createVisualObject('text');
  Object.assign(text, { instanceId: 'hl_screentext_label', name: '屏幕文字', text: '屏幕文字', fontAssetId: fontId, fontSize: 72,
    width: 1, height: 546.2963 / 1080, textAlign: 'center', textVerticalAlign: 'center', duration: 5, layer: 1000,
    visualTransitions: { enter: { mode: 'dissolve', duration: 2 }, exit: { mode: 'dissolve', duration: 2 } } } satisfies Partial<VisualObject>);
  const { graph, visual, tail, link, input, expose } = visualTimeline(hungryLambScreenTextId, screenTextName, 'hl_screentext', text, false,
    '按需叠在当前画面上，不更换背景。填写本作品的文字，可单独设置淡入、停留与淡出秒数；纯文本不解释原作的富文本标记。');
  expose('text', '正文', text, 'text'); expose('color', '文字颜色', text, 'color', '六位 RGB 十六进制，例如 #FFFFFF 或 #000000。');
  expose('font_size', '字号', text, 'fontSize', '正整数，以设计画布像素为单位。'); expose('font', '字体', text, 'fontAssetId');
  visual.x = 1660; tail.x = 2090;
  const phase = (key: string, label: string, initial: number, property?: string) => {
    const read = input(key, label, 'number', initial, property ? '淡变时长为 0 至 60 秒，0 表示立即切换。' : '单位为秒。');
    const bound = blueprintNodeDefaults(property ? 'clamp' : 'math'); bound.id = `hl_screentext_${key}`; bound.name = `有效${label}`;
    bound.properties = property ? { min: 0, max: 60 } : { operation: 'max', b: 0 }; bound.x = 435; bound.y = 100 + (graph.exposedInputs.length - 5) * 360;
    graph.nodes.push(bound); link(key, read, 'value', bound.id, property ? 'value' : 'a');
    if (property) link(`${key}_phase`, bound.id, 'result', visual.id, property);
    return bound.id;
  };
  const enter = phase('fade_in', '淡入', 2, 'object_transition_enter_duration');
  const hold = phase('hold', '停留', 1);
  const exit = phase('fade_out', '淡出', 2, 'object_transition_exit_duration');
  const sum = (key: string, label: string, left: string, right: string, x: number) => {
    const node = blueprintNodeDefaults('math'); node.id = `hl_screentext_${key}`; node.name = label; node.x = x; node.y = 435;
    graph.nodes.push(node); link(`${key}_a`, left, 'result', node.id, 'a'); link(`${key}_b`, right, 'result', node.id, 'b');
    return node.id;
  };
  const total = sum('total', '三段总时长', sum('until_exit', '淡入和停留', enter, hold, 835), exit, 1235);
  link('lifetime', total, 'result', visual.id, 'object_duration');
  return graph;
}

export async function applyHungryLambInterludes(project: Project, load: HungryLambAssetLoader): Promise<void> {
  for (const [id, name] of [[hungryLambChapterId, chapterName], [hungryLambScreenTextId, screenTextName]]) {
    if (projectGraphs(project).some(graph => graph.id === id || graph.name === name || graph.callName === name)) throw new Error(`工程已含同名演出“${name}”，不覆盖作者的时间轴。`);
  }
  const material = async (relative: string, category: 'ui' | 'font') => {
    const asset = await load('project', relative, category);
    return asset.path ? asset.id : undefined;
  };
  const background = await material('Assets/Resources/title/chapterbg/BG_Liang_0.png', 'ui');
  const band = await material('Assets/Resources/title/titlebg/TitleBG_Liang.png', 'ui');
  const mask = await material('Assets/Texture2D/chapter_img_mask2.png', 'ui');
  const font = await material('Assets/Font/SourceHanSerifSC-SemiBold_1.otf', 'font');
  const screenFont = await material('Assets/Font/ChillKai_Big5.ttf', 'font');
  const graph = chapterTimeline(background, band, mask, font);
  const screen = screenTextTimeline(screenFont);
  const existing = project.ui.components.find(control => control.page === 'staff' && control.kind === 'staffRoll');
  const controls: UiComponent[] = [
    { id: 'hl_staff_credits', page: 'staff', kind: 'staffRoll', name: '本作品职员名单', text: existing?.text ?? '制作人员',
      ...lambBounds(284, 108, 1352, 864), style: { fontAssetId: font, fontSize: 38, textColor: '#EFEDE8', background: '#00000000' } },
    { id: 'hl_staff_return', page: 'staff', kind: 'button', action: 'return', name: '结束名单', text: '返回',
      ...lambBounds(1920 - 262.07, 108, 262.07, 75.854), style: { fontAssetId: font, fontSize: 29, textColor: '#FFFFFF', align: 'center',
        background: '#00000000', hoverBackground: '#252525', pressedBackground: '#3B3B3B', borderWidth: 0 } },
  ];
  replaceLambPage(project, 'staff', { background: '#050505', backgroundOpacity: 1 }, controls);
  addProjectGraphs(project, graph, screen);
}
