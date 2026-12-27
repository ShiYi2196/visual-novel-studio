import assert from 'node:assert/strict';
import test from 'node:test';
import type { LoweredBlueprintGraph } from '../src/core/blueprints/ir';
import type { Diagnostic, Project } from '../src/core/model';
import { uiPlaybackPlacementHint, uiPlaybackSystemPages } from '../src/core/ui-player-capabilities';
import { validateProject } from '../src/core/validate';
import { parseProject, serializeProjectForSave } from '../src/desktop/project-store';
import { prepareGodotChoice } from '../src/runtime/godot-choice';
import { compileGodotStory } from '../src/runtime/godot-story';
import { godotUiEvents } from '../src/runtime/godot-ui-events';
import { pageStoryFixture } from './fixtures/godot-page-story';
import { addReadingMedia, addReadingResources, readingMediaProject } from './fixtures/godot-reading-media';
import { localInputsProject } from './fixtures/godot-ui-local-inputs';

type Book = ReturnType<typeof compileGodotStory>['book'];
type ReadingPage = NonNullable<Book['ui']['dialogue' | 'choice']>;

function compile(project: Project) {
  const parsed = parseProject(JSON.parse(serializeProjectForSave(project))).project;
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  const before = structuredClone(parsed);
  const { book, media, diagnostics, warnings } = compileGodotStory(parsed, {}, 'reading-media');
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.deepEqual(parsed, before);
  assert.equal(media.get('tide')?.asset.kind, 'video');
  assert.equal(media.get('poster')?.asset.kind, 'image');
  assert.equal(media.has('gull'), false);
  assert.equal(book.pageSpines?.length, 2);
  return book;
}

function singleEffect(program: LoweredBlueprintGraph) {
  const effects = program.blocks.flatMap(block => block.statements).filter(statement => statement.kind === 'effect');
  assert.equal(effects.length, 1);
  return effects[0];
}

function assertPageMedia(book: Book, page: ReadingPage, source: ReturnType<typeof addReadingMedia>) {
  assert.equal(page.pageId, source.pageId);
  const layers = 'layers' in page ? page.layers : [...page.before, ...page.after];
  const video = layers.find(layer => layer.id === source.video.id);
  const spine = layers.find(layer => layer.id === source.spine.id);
  assert.ok(video?.kind === 'video' && !video.button && !video.states && !video.spineEvents);
  assert.deepEqual([video.assetId, video.posterId, video.loop, video.style.imageFit], ['tide', 'poster', false, 'cover']);
  assert.ok(spine?.kind === 'spine' && !spine.videoEvents && spine.spineIndex !== undefined && spine.spineVariants);
  assert.deepEqual(spine.spine, source.spine.spine);
  assert.deepEqual(spine.spineVariants.map(variant => variant.name), ['fly']);
  assert.ok(book.pageSpines && book.uiEvents);
  for (const [index, name] of [[spine.spineIndex, 'idle'], [spine.spineVariants[0].index, 'fly']] as const) {
    const sample: NonNullable<Book['pageSpines']>[number] = book.pageSpines[index];
    assert.equal(sample.assetId, 'gull');
    assert.deepEqual(sample.frame, { width: spine.frame.width, height: spine.frame.height });
    assert.deepEqual([sample.spine?.animation, sample.spine?.autoplay, sample.spine?.speed], [name, true, 1]);
  }

  const play = 'playUiVideo:' + video.id, pause = 'pauseUiVideo:' + video.id, stop = 'stopUiVideo:' + video.id;
  const animate = 'playSpine:' + spine.id, resume = 'pauseSpine:' + spine.id, speed = 'setSpineSpeed:' + spine.id;
  assert.deepEqual(page.videoControls, {
    [play]: { componentId: video.id, operation: 'play' }, [pause]: { componentId: video.id, operation: 'pause' },
    [stop]: { componentId: video.id, operation: 'stop' },
  });
  assert.deepEqual(page.spineControls, {
    [animate]: { componentId: spine.id, operation: 'playSpine', animations: ['fly'] },
    [resume]: { componentId: spine.id, operation: 'pauseSpine' }, [speed]: { componentId: spine.id, operation: 'setSpineSpeed' },
  });
  const { entries } = book.uiEvents;
  function program(indices?: readonly number[]) {
    assert.ok(indices?.length === 1);
    const entry = entries[indices[0]];
    assert.equal(entry.graphId, source.graph.id);
    return entry;
  }
  const commands = {
    V: { [play]: true }, P: { [pause]: true }, T: { [stop]: true },
    G: { [animate]: 'fly', loop: false, restart: true }, H: { [resume]: false }, S: { [speed]: 2 },
  };
  for (const [key, expected] of Object.entries(commands)) {
    const write = singleEffect(program(page.keys?.[key]));
    assert.equal(write.effectId, 'writeUiProperties');
    assert.deepEqual(write.args[0], { kind: 'const', dataType: 'ui', value: source.pageId });
    const record = write.args[1];
    assert.ok(record.kind === 'makeRecord');
    const fields = Object.entries(record.fields).map(([field, input]) => {
      assert.ok(input.kind === 'const');
      return [field, input.value];
    });
    assert.deepEqual(Object.fromEntries(fields), expected, key);
  }
  for (const [indices, event, inputId, dataType, variableId] of [
    [video.videoEvents?.ended, source.ended, 'video:durationKnown', 'boolean', 'known'],
    [video.videoEvents?.failed, source.videoFailed, 'video:error', 'string', 'feedback'],
    [spine.spineEvents?.completed, source.completed, 'spine:animation', 'string', 'feedback'],
    [spine.spineEvents?.failed, source.spineFailed, 'spine:error', 'string', 'feedback'],
  ] as const) {
    const handler = program(indices);
    assert.equal(handler.entries[0].id, 'entry:' + event.id);
    assert.deepEqual(handler.inputTypes, { [inputId]: dataType });
    const write = singleEffect(handler);
    assert.equal(write.effectId, 'setVariable');
    assert.deepEqual(write.args[0], { kind: 'const', dataType: 'string', value: variableId });
    const input = write.args[1];
    assert.ok(input.kind === 'readArg');
    assert.deepEqual([input.inputId, input.dataType], [inputId, dataType]);
  }
}

for (const assigned of [false, true]) {
  test((assigned ? '改绑到自定义页的' : '内置') + '对话页和选项页共享素材和采样，按实际页面隔离播放控制与事件', () => {
    const { project, say, choice } = readingMediaProject(assigned);
    const pages = uiPlaybackSystemPages(project);
    for (const source of [say, choice]) {
      assert.ok(pages.has(source.pageId));
      assert.equal(uiPlaybackPlacementHint(project, source.video.page, source.pageId), undefined);
    }
    assert.equal(pages.has('ui:say'), !assigned);
    assert.equal(pages.has('ui:choice'), !assigned);
    const book = compile(project);
    const { dialogue, choice: menu } = book.ui;
    assert.ok(dialogue && menu);
    assert.ok(dialogue.layers.some(layer => layer.binding === 'dialogue'));
    assert.deepEqual(menu.narration, []);
    const [behind, front] = assigned ? [choice.spine, choice.video] : [choice.video, choice.spine];
    assert.deepEqual(menu.before.map(layer => layer.id), [behind.id]);
    assert.deepEqual(menu.after.map(layer => layer.id), [front.id]);
    assertPageMedia(book, dialogue, say);
    assertPageMedia(book, menu, choice);
  });
}

test('播放剧情临时指定的信笺对话页独立编译媒体、动作采样与反馈，不接管默认对话页', () => {
  const { project, plan } = pageStoryFixture();
  addReadingResources(project);
  const letter = addReadingMedia(project, plan.dialoguePageId, '灯塔信笺');
  const book = compile(project);
  const call = book.nodes[plan.callId];
  assert.ok(call?.kind === 'gamePage' && call.page.playbacks?.some(play => play.target === 'receipt' && play.dialoguePageId === letter.pageId));
  const temporary = book.ui.dialogues?.[letter.pageId];
  assert.ok(temporary && book.ui.dialogue);
  assertPageMedia(book, temporary, letter);
  assert.equal(book.ui.dialogue.pageId, 'ui:say');
  assert.equal(book.ui.dialogue.videoControls, undefined);
  assert.equal(book.ui.dialogue.spineControls, undefined);
  assert.ok(book.ui.dialogue.layers.every(layer => layer.kind !== 'video' && layer.kind !== 'spine'));
});

test('改绑后的对话页和选项页拒绝跨页控制和失效事件目标，同图的其他入口仍可用', () => {
  const { project, say, choice } = readingMediaProject(true);
  say.pauseVideo.properties.componentId = choice.video.id;
  choice.pauseSpine.properties.componentId = say.spine.id;
  say.videoFailed.properties.componentId = 'missing_video';
  choice.spineFailed.properties.componentId = 'missing_spine';
  const errors = validateProject(project).filter(issue => issue.severity === 'error');
  for (const node of [say.pauseVideo, choice.pauseSpine, say.videoFailed, choice.spineFailed]) {
    assert.ok(errors.some(issue => issue.nodeId === node.id), node.id);
  }
  const { book, diagnostics, warnings } = compileGodotStory(project, {}, 'invalid-reading-media');
  assert.deepEqual(diagnostics, []);
  assert.ok(warnings.some(issue => issue.ui?.customPageId === say.pageId && issue.message.includes('视频')));
  assert.ok(warnings.some(issue => issue.ui?.customPageId === choice.pageId && issue.message.includes('骨骼')));
  const { dialogue, choice: menu } = book.ui;
  assert.ok(dialogue && menu);
  assert.equal(dialogue.keys?.P, undefined);
  assert.equal(menu.keys?.H, undefined);
  assert.ok(dialogue.keys?.H && menu.keys?.P);
  assert.deepEqual(Object.keys(dialogue.videoControls!).sort(), ['playUiVideo:' + say.video.id, 'stopUiVideo:' + say.video.id]);
  assert.deepEqual(Object.keys(menu.spineControls!).sort(), ['playSpine:' + choice.spine.id, 'setSpineSpeed:' + choice.spine.id]);
  const video = dialogue.layers.find(layer => layer.id === say.video.id)?.videoEvents;
  const spine = menu.before.find(layer => layer.id === choice.spine.id)?.spineEvents;
  assert.ok(video?.ended?.length === 1 && spine?.completed?.length === 1);
  assert.equal(video.failed, undefined);
  assert.equal(spine.failed, undefined);
});

test('对话页视频类型错误和选项页封面失效分别定位到改绑后的页面与组件', () => {
  const { project, say, choice } = readingMediaProject(true);
  say.video.assetId = 'poster';
  choice.video.posterId = 'missing_poster';
  const { diagnostics, media } = compileGodotStory(project, {}, 'missing-reading-media');
  assert.equal(diagnostics.length, 2);
  for (const [source, assetId] of [[say, 'poster'], [choice, 'missing_poster']] as const) {
    assert.ok(diagnostics.some(issue => issue.assetId === assetId && issue.ui?.customPageId === source.pageId
      && issue.ui.componentId === source.video.id));
  }
  assert.equal(media.get('tide')?.location.ui?.componentId, choice.video.id);
});

test('选项提示语借用对话页正文时，旁白副本不再收集视频、骨骼或事件', () => {
  const { project, choice } = readingMediaProject();
  const events = godotUiEvents(project);
  const media: [string, string | undefined][] = [];
  const warnings: Diagnostic[] = [];
  const menu = prepareGodotChoice(project, (id, _kind, ui) => media.push([id, ui?.componentId]), warnings, false, events);
  assert.deepEqual(warnings, []);
  assert.deepEqual(menu?.narration.map(layer => [layer.kind, layer.binding, layer.prompt]), [['text', 'dialogue', true]]);
  assert.deepEqual(media, [['tide', choice.video.id], ['poster', choice.video.id]]);
  const entries = events.data()?.entries;
  assert.ok(entries?.length && entries.every(entry => entry.graphId === choice.graph.id));
});

test('选项重复列表外的媒体正常播放，移到行内时回退且不收集媒体和事件', () => {
  const project = localInputsProject();
  addReadingResources(project);
  const choice = addReadingMedia(project, 'ui:choice', '航线放映');
  const row = project.ui.components.find(item => item.repeat?.source === 'choices')!;
  const book = compile(project);
  assert.ok(book.ui.choice?.list.repeat);
  assertPageMedia(book, book.ui.choice, choice);
  for (const member of [choice.video, choice.spine]) {
    const owner = project.ui.components.find(item => item.id === member.objectId)!;
    owner.parentId = row.id;
    const invalid = compileGodotStory(project, {}, 'repeated-reading-media');
    assert.ok(invalid.warnings.some(issue => issue.ui?.componentId === row.id && issue.message.includes('行外')));
    assert.equal(invalid.book.ui.choice, undefined);
    assert.equal(invalid.book.pageSpines, undefined);
    assert.ok(!invalid.media.has('tide') && !invalid.media.has('poster'));
    assert.ok(!invalid.book.uiEvents?.entries.some(entry => entry.graphId === choice.graph.id));
    delete owner.parentId;
  }
});
