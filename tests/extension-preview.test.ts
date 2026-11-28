import assert from 'node:assert/strict';
import test from 'node:test';
import { extensionInstalledPreviewPages, extensionMediaUrl, extensionPreviewData, extensionPreviewProject, extensionSourcePreviewPages, type ExtensionPreviewPage } from '../src/core/extension-preview';
import { createProject, projectSchema } from '../src/core/model';
import { projectGraphs } from '../src/core/project-resources';
import { planExtension } from '../src/core/extensions';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { insertUiAuthoringObject } from '../src/core/ui-object-recipes';
import { addUiRepeatContent } from '../src/core/ui-repeat-authoring';
import { galleryEntries } from '../src/core/gallery';
import { adopt, control, expectCandidate, install, livelyPage, packageSource, pageProject, sayControls, sayPage } from './helpers/extension-packages';

test('添加前逐页预览包含方案变体与真正布局，读取不修改来源', () => {
  const project = pageProject([control('title', 'main', 'text', { text: '基础标题' }), control('line', 'say', 'text', { text: '基础台词' })]);
  project.ui.instances = [{ id: 'night', name: '夜', components: [control('line', 'say', 'text', { text: '夜间台词' })], parameters: { dialogueHeight: 0.42 } }];
  const source = packageSource('ui.gallery', '1.0.0', project, [{ kind: 'page', id: 'title_page', name: '标题画面', slot: 'main' }, sayPage(), sayPage('night_say', '夜间对白', 'night')]);
  const snapshot = structuredClone(source), pages = extensionSourcePreviewPages(source);
  assert.deepEqual(pages.map(page => [page.id, page.name, page.content.components[0].text]), [['title_page', '标题画面', '基础标题'], ['say_page', '测试对话页', '基础台词'], ['night_say', '夜间对白', '夜间台词']]);
  assert.equal(extensionPreviewProject(source.project, pages[2]).ui.dialogueHeight, 0.42);
  assert.deepEqual(source, snapshot);
});

test('已添加的预览优先当前采用布局，恢复后显示保留的本地改稿', () => {
  const source = packageSource('ui.gallery', '1.0.0', pageProject(sayControls('包内台词')), [sayPage()]);
  const added = expectCandidate(install(createProject(), source)), adopted = adopt(added, source.manifest.id, 'say_page');
  adopted.ui.components[0].text = '我的修改';
  const active = extensionInstalledPreviewPages(adopted, adopted.extensions!.installed[0]);
  assert.equal(active[0].adopted, true); assert.equal(active[0].content.components[0].text, '我的修改');
  const restored = expectCandidate(planExtension(adopted, { kind: 'restore', packageId: source.manifest.id, resourceId: 'say_page' }));
  const inactive = extensionInstalledPreviewPages(restored, restored.extensions!.installed[0]);
  assert.equal(inactive[0].adopted, false); assert.equal(inactive[0].content.components[0].text, '我的修改');
});

test('独立预览使用页面自带事件和变量，清除被替换的接口而不改工程', () => {
  const author = livelyPage('night'), source = packageSource('ui.gallery', '1.0.0', author.project, [sayPage('say_page', '夜间对白', 'night')]);
  const page = extensionSourcePreviewPages(source)[0], project = structuredClone(source.project);
  project.ui.pageInterfaces = { 'ui:say': { version: 1, inputs: [], outputs: [] } };
  project.ui.disabledPages = ['say'];
  const snapshot = structuredClone(project), previewProject = extensionPreviewProject(project, page);
  assert.equal(previewProject.ui.activeInstanceId, undefined); assert.equal(previewProject.ui.instances, undefined);
  assert.equal(previewProject.ui.pageInterfaces?.['ui:say'], undefined); assert.equal(previewProject.ui.disabledPages?.includes('say'), false);
  assert.deepEqual(projectGraphs(previewProject).filter(graph => graph.uiPageId === 'ui:say').map(graph => graph.uiInstanceId), ['base', 'base']);
  assert.equal(previewProject.ui.pageVariables?.['ui:say']?.[0].id, author.count.id);
  const rendered = previewUiLogic(previewProject, page.content.components, 'ui:say', {}, [], { host: 'story' });
  assert.ok(rendered.layers.some(layer => layer.pageId === 'ui:say'));
  assert.equal(projectSchema.safeParse(previewProject).success, true);
  assert.deepEqual(project, snapshot);
});

test('已采用方案的主题参数沿用到预览，其他页面及工程函数仍可被引用', () => {
  const project = pageProject([control('body', 'say', 'text', { text: '正文' }), control('title', 'main', 'text', { text: '标题' })]);
  project.ui.instances = [{ id: 'night', name: '夜', components: [], parameters: { dialogueHeight: 0.43 } }]; project.ui.activeInstanceId = 'night';
  const source = packageSource('ui.gallery', '1.0.0', project, [sayPage()]);
  const installed = expectCandidate(install(project, source)), preview = extensionInstalledPreviewPages(installed, installed.extensions!.installed[0])[0];
  const staged = extensionPreviewProject(installed, preview);
  assert.equal(staged.ui.dialogueHeight, 0.43); assert.ok(staged.ui.components.some(component => component.id === 'title'));
});

test('包内预览素材路径编码为单一地址段，保留中文及特殊文件名', () => {
  assert.equal(extensionMediaUrl({ id: 'ui.gallery', version: '1.2.3' }, 'assets\\标题 #1.png'), 'studio-asset://extension-media/ui.gallery/1.2.3/assets%2F%E6%A0%87%E9%A2%98%20%231.png');
});

function samplePage(project: ReturnType<typeof createProject>, slot: ExtensionPreviewPage['slot']): ExtensionPreviewPage {
  return { id: `preview_${slot}`, name: '界面预览', slot, adopted: false,
    content: { components: project.ui.components.filter(component => component.page === slot), settings: project.ui.pages?.[slot] ?? {} } };
}

test('空白剧本的原生选项与历史预览使用独立示例，不写入作品或添加素材', () => {
  const project = createProject(), snapshot = structuredClone(project);
  for (const slot of ['choice', 'history'] as const) {
    const page = samplePage(project, slot), sample = extensionPreviewData(extensionPreviewProject(project, page), page);
    const preview = previewUiLogic(sample.project, page.content.components, `ui:${slot}`, {}, sample.events, { host: slot === 'choice' ? 'story' : 'title' });
    if (slot === 'choice') {
      assert.deepEqual(preview.repeatPreview.choices.map(record => record.values.choiceText), ['一起继续前行', '先在这里休息', '询问前方的道路']);
      assert.ok(preview.layers[0].components.some(row => row.component.kind === 'choiceList'));
      assert.equal(preview.repeatPreview.choiceSelection, undefined);
    } else {
      assert.equal(preview.history.length, 12);
      assert.equal(preview.history[0].text, '风吹过山路，远处的灯火渐渐亮起。');
      assert.deepEqual(preview.history.slice(0, 3).map(line => line.speaker), ['', '旅人', '同伴']);
      assert.ok(preview.layers[0].components.some(row => row.component.kind === 'historyList'));
      assert.ok(preview.history.every(line => !line.voiceId && !line.available));
      assert.equal(preview.voice.playback, undefined);
    }
    assert.deepEqual(sample.project.assets, snapshot.assets);
    assert.equal(sample.project.entryId, snapshot.entryId);
    assert.equal(projectSchema.safeParse(sample.project).success, true);
    assert.deepEqual(project, snapshot);
    assert.deepEqual(samplePage(project, slot), page);
  }
});

test('对象上的专用列表和普通重复记录均使用同一示例契约，保留原组件尺寸', () => {
  for (const slot of ['choice', 'history'] as const) {
    const project = createProject();
    project.ui.pages = { [slot]: { layout: 'custom' } };
    const object = insertUiAuthoringObject(project, `ui:${slot}`, slot === 'choice' ? 'choiceList' : 'historyList', { x: 0.15, y: 0.2, width: 0.65, height: 0.6 });
    const page = samplePage(project, slot), before = structuredClone(project), sample = extensionPreviewData(extensionPreviewProject(project, page), page);
    const preview = previewUiLogic(sample.project, page.content.components, `ui:${slot}`, {}, sample.events);
    assert.ok(preview.layers[0].components.some(row => row.component.objectId === object.id && row.component.kind === (slot === 'choice' ? 'choiceList' : 'historyList')));
    assert.equal(slot === 'choice' ? preview.repeatPreview.choices.length : preview.history.length, slot === 'choice' ? 3 : 12);
    assert.deepEqual(project, before); assert.deepEqual(sample.project.ui.components, before.ui.components);
  }
  const project = pageProject([control('area', 'main', 'panel'), control('record', 'main', 'panel', { parentId: 'area', repeat: { source: 'history' } })]);
  addUiRepeatContent(project, 'record');
  const page = samplePage(project, 'main'), before = structuredClone(project), sample = extensionPreviewData(extensionPreviewProject(project, page), page);
  const preview = previewUiLogic(sample.project, page.content.components, 'ui:main', {}, sample.events);
  assert.equal(preview.repeatPreview.history.length, 12);
  assert.equal(preview.repeatPreview.history[1].values.historySpeaker, '旅人');
  assert.equal(preview.repeatPreview.history[0].values.historyHasSpeaker, false);
  assert.equal(preview.repeatPreview.history[2].values.historyDialogue, '再走一段吧，前面应该就有歇脚的地方。');
  assert.deepEqual(project, before);
});

test('示例选择不读取作品已有的条件选项或私有台词，编号避开现有内容', () => {
  const project = createProject(), sceneId = project.scenes[0].id;
  project.nodes.push({ kind: 'choice', id: 'extension_preview_choices', name: '自己的选项', sceneId, x: 0, y: 0, prompt: '', choices: [{ id: 'extension_preview_choice_1', text: '作品原有选项' }] });
  project.nodes.push({ kind: 'passage', id: 'extension_preview_history', name: '自己的正文', sceneId, x: 0, y: 0, lines: [{ id: 'extension_preview_history_1', text: '作品私有台词', speakerId: 'extension_preview_traveler', actions: [] }] });
  project.characters.push({ id: 'extension_preview_traveler', name: '作品人物', color: '#ffffff', expressions: [] });
  const snapshot = structuredClone(project);
  for (const slot of ['choice', 'history'] as const) {
    const page = samplePage(project, slot), sample = extensionPreviewData(extensionPreviewProject(project, page), page);
    const preview = previewUiLogic(sample.project, page.content.components, `ui:${slot}`, {}, sample.events);
    assert.equal(new Set(sample.project.nodes.map(node => node.id)).size, sample.project.nodes.length);
    assert.equal(new Set(sample.project.characters.map(character => character.id)).size, sample.project.characters.length);
    if (slot === 'choice') assert.equal(preview.repeatPreview.choices.some(record => record.values.choiceText === '作品原有选项'), false);
    else assert.equal(preview.history.some(line => line.text === '作品私有台词' || line.speaker === '作品人物'), false);
    assert.deepEqual(sample.project.nodes.slice(0, project.nodes.length), snapshot.nodes);
    assert.deepEqual(project, snapshot);
  }
});

test('预览不把界面图片填入画廊，非记录页面不附加虚构剧情或修改包内元数据', () => {
  const project = pageProject([control('gallery', 'gallery', 'galleryGrid', { list: { assetIds: [] } })]);
  project.assets = [{ id: 'menu_bg', name: '标题背景', kind: 'image', path: 'assets/menu.png' }, { id: 'icon', name: '按钮图标', kind: 'image', path: 'assets/icon.png' }];
  const source = packageSource('ui.preview', '1.0.0', project, [{ id: 'gallery_page', kind: 'page', name: '画廊', slot: 'gallery' }]);
  const page = extensionSourcePreviewPages(source)[0], before = structuredClone(source), staged = extensionPreviewProject(source.project, page), sample = extensionPreviewData(staged, page);
  assert.equal(sample.project, staged); assert.deepEqual(sample.events, []);
  assert.deepEqual(galleryEntries(sample.project, page.content.components[0]), []);
  assert.deepEqual(sample.project.nodes, source.project.nodes); assert.deepEqual(sample.project.characters, source.project.characters); assert.deepEqual(sample.project.assets, source.project.assets);
  assert.deepEqual(source, before);
});

test('没有章节和段落的包只在预览副本构造记录容器，重复预览不会累积示例', () => {
  const project = createProject(); project.chapters = []; project.scenes = []; project.nodes = [];
  const page = samplePage(project, 'history'), before = structuredClone(project);
  const first = extensionPreviewData(extensionPreviewProject(project, page), page), next = extensionPreviewData(extensionPreviewProject(project, page), page);
  assert.deepEqual(first, next); assert.deepEqual(project, before);
  assert.equal(first.project.nodes.length, 1); assert.equal(first.project.scenes.length, 1); assert.equal(first.project.chapters.length, 1);
  assert.equal(first.project.chapters[0].flowchart?.visible, false); assert.equal(first.project.nodes[0].flowchart?.visible, false);
  const preview = previewUiLogic(first.project, page.content.components, 'ui:history', {}, first.events);
  assert.equal(preview.history.length, 12);
});
