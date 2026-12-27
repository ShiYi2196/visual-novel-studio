import assert from 'node:assert/strict';
import test from 'node:test';
import { gameRuntimeSlots } from '../src/core/game-runtime';
import { createAuthoringProject, type StoryLine, type UiComponent } from '../src/core/model';
import { effectiveTextStyle, screenTextPlacement, textRuntimeLook } from '../src/core/text-presentation';
import { uiPageControllerProjection } from '../src/core/ui-logic';
import { compileGodotStory } from '../src/runtime/godot-story';

function fixture() {
  const project = createAuthoringProject('雨夜的留言');
  project.assets.push({ id: 'letters', kind: 'font', name: '纸上字', path: 'assets/letters.otf' },
    { id: 'emphasis', kind: 'font', name: '强调字', path: 'assets/emphasis.ttf' },
    { id: 'tap', kind: 'audio', name: '字音', path: 'assets/tap.wav' });
  project.characters.push({ id: 'friend', name: '小满', color: '#aabbcc', expressions: [],
    textPresentation: { fontAssetId: 'letters', color: '#f5eeee', bold: true, italic: true, align: 'center', speed: 'cps', cps: 4,
      typeSoundId: 'tap', typeSoundEvery: 2, typeSoundVolume: .6, textEffects: { outlineWidth: 2, shadowY: 3 } } });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const line: StoryLine = { id: 'words', text: '夜，\n𠀀雨！', actions: [], speakerId: 'friend',
    textPresentation: { bold: false, textEffects: { outlineColor: '#eab666' } }, textPauses: [{ at: 2, seconds: .5 }],
    textSpans: [{ start: 3, end: 4, style: { fontAssetId: 'emphasis', bold: true, speed: 2, sizeScale: 1.25, color: '#ffab49' } }] };
  passage.lines = [line, { id: 'ordinary', text: '平常的一天。', actions: [] }];
  const compile = () => {
    const { book, diagnostics, media } = compileGodotStory(project, {}, 'test');
    const [dialogue, ordinary] = book.nodes[passage.id]!.lines!;
    return { dialogue, ordinary, diagnostics, media, book };
  };
  return { project, passage, line, compile };
}

function authoredPage() {
  const setup = fixture();
  const { project } = setup;
  const component = (id: string, fields: Partial<UiComponent>): UiComponent => ({
    id, page: 'say', kind: 'panel', text: '', x: 0, y: 0, width: 1, height: 1, ...fields,
  });
  project.width = 1920;
  project.height = 1080;
  project.ui.pages = { ...project.ui.pages, say: { layout: 'custom', showQuickMenu: false } };
  project.assets.push(...['paper', 'next', 'normal', 'hover'].map(id => ({ id, name: id, kind: 'image' as const, path: `assets/${id}.png` })));
  project.ui.components = [
    component('paper_owner', { objectRoot: true, y: 655 / 1080, height: 425 / 1080, style: { playerOpacity: true } }),
    component('paper_image', { kind: 'image', objectId: 'paper_owner', assetId: 'paper', style: { imageFit: 'stretch' } }),
    component('name', { kind: 'text', binding: 'speaker', style: { fontSize: 45, fontAssetId: 'letters' } }),
    component('words', { kind: 'text', binding: 'dialogue', x: 202 / 1920, y: 869 / 1080, width: 1507 / 1920, height: 211 / 1080,
      style: { fontAssetId: 'emphasis', fontSize: 32, textColor: '#ffffff', align: 'right' } }),
    component('indicator', { dialogueIndicator: { version: 1, targetId: 'words', assetId: 'next', width: 42 } }),
    component('tools', { objectRoot: true }),
    component('read', { kind: 'button', objectId: 'tools', action: 'auto', text: '自动', skin: { hideText: true }, clickSoundId: 'tap' }),
    component('icon', { kind: 'image', objectId: 'tools', inheritState: true, assetId: 'normal', skin: { hover: 'hover' } }),
  ];
  return setup;
}

test('Godot 自定义对话页保留图层位置、姓名、正文、继续提示、阅读按钮和跟随状态的图标', () => {
  const { project, compile } = authoredPage();
  const before = structuredClone(project);
  const { book, diagnostics, media, ordinary, dialogue } = compile();
  assert.deepEqual(diagnostics, []);
  const page = book.ui.dialogue!;
  const layer = (id: string) => page.layers.find(item => item.id === id)!;
  assert.equal(page.pageId, 'ui:say');
  assert.deepEqual(layer('paper_image').frame.matrix.slice(4), [0, 655]);
  assert.deepEqual(layer('paper_image').opacity, [{ player: true }]);
  assert.deepEqual(layer('words').frame.matrix.slice(4), [202, 869]);
  assert.equal(layer('words').frame.width, 1507);
  assert.equal(layer('name').style.fontSize, 45);
  assert.equal(layer('read').button?.action, 'auto');
  assert.equal(layer('icon').owner, 'read');
  assert.equal(layer('icon').states?.pressed, 'hover');
  assert.equal(page.indicator?.assetId, 'next');
  assert.equal(page.indicator?.width, 42);
  assert.deepEqual([ordinary.fontAssetId, ordinary.textColor, ordinary.fontSize, ordinary.align], ['emphasis', '#ffffff', 32, 'right']);
  assert.deepEqual([dialogue.fontAssetId, dialogue.textColor, dialogue.align], ['letters', '#f5eeee', 'center']);
  for (const id of ['paper', 'next', 'normal', 'hover', 'letters', 'emphasis', 'tap']) assert.ok(media.has(id), id);
  assert.deepEqual(project, before);
});

test('画面字幕不会继承对话框字体，正文被隐藏时给出提示并保留默认阅读能力', () => {
  const { project, passage, compile } = authoredPage();
  passage.lines[1].textPresentation = { placement: 'screen' };
  const { ordinary } = compile();
  assert.equal(ordinary.fontAssetId, undefined);
  assert.equal(ordinary.align, 'center');
  project.ui.components.find(item => item.id === 'words')!.visible = false;
  const { book, warnings, media } = compileGodotStory(project, {}, 'fallback');
  assert.equal(book.ui.dialogue, undefined);
  assert.equal(media.has('paper'), false);
  assert.ok(warnings.some(item => item.code === 'preview.godot.dialogue' && item.ui?.componentId === 'words'));
});

test('Godot 正文的阴影保留在页面上，逐句只携带自己的覆盖项，独立字幕不继承页面', () => {
  const { project, line, compile } = authoredPage();
  const words = project.ui.components.find(component => component.id === 'words')!;
  const effects = { shadowColor: '#b377ff99', shadowX: -5, shadowY: 8, shadowBlur: 9, shadowSpread: 3, shadowOpacity: .5,
    outlineWidth: 3, outlineColor: '#38288c', outlineOpacity: .4 };
  Object.assign(words.style!, effects);
  project.variables.push({ id: 'blur', name: '柔化', type: 'number', initial: 7, persistent: false });
  words.propertyControls = { shadowBlur: { mode: 'follow', parameterId: 'blur' } };
  const { book, diagnostics, ordinary, dialogue } = compile();
  assert.deepEqual(diagnostics, []);
  const body = book.ui.dialogue!.layers.find(item => item.id === words.id)!;
  for (const [key, value] of Object.entries(effects)) assert.equal(body.style[key as keyof typeof effects], value);
  assert.equal(body.bindings?.shadowBlur?.initial, 7);
  assert.equal(ordinary.textEffects, undefined);
  assert.deepEqual(dialogue.textEffects, { outlineWidth: 2, shadowY: 3, outlineColor: '#eab666' });
  line.textPresentation = { placement: 'screen', textEffects: { shadowOpacity: 0 } };
  assert.deepEqual(compile().dialogue.textEffects, { outlineWidth: 2, shadowY: 3, shadowOpacity: 0 });
});

test('Godot 逐字时刻与打字音同源，换行不消耗时长，非 BMP 字符、停顿及局部变速共用字符位置', () => {
  const { compile, project } = fixture();
  const before = structuredClone(project);
  const { dialogue, ordinary, diagnostics, media, book } = compile();
  assert.deepEqual(diagnostics, []);
  assert.equal(dialogue.text, '夜，\n𠀀雨！');
  assert.deepEqual(dialogue.revealTimes, [.25, .5, 1.125, 1.375, 1.625]);
  assert.equal(dialogue.duration, 1.625);
  assert.deepEqual(dialogue.typeSound, { assetId: 'tap', volume: .6, times: [.25, 1.375] });
  assert.deepEqual([...media.keys()].sort(), ['emphasis', 'letters', 'tap']);
  assert.deepEqual([dialogue.align, dialogue.textColor, dialogue.bold, dialogue.italic, dialogue.fontAssetId], ['center', '#f5eeee', false, true, 'letters']);
  assert.deepEqual(dialogue.textEffects, { outlineWidth: 2, shadowY: 3, outlineColor: '#eab666' });
  assert.deepEqual(JSON.parse(JSON.stringify(dialogue.textRuns)), [{ start: 3, end: 4, fontAssetId: 'emphasis', bold: true, sizeScale: 1.25, color: '#ffab49' }]);
  assert.equal(ordinary.textRuns, undefined);
  assert.equal(ordinary.typeSound, undefined);
  assert.equal(ordinary.bold, undefined);
  assert.doesNotMatch(JSON.stringify(book), /assets\/|\.wav|\.ttf|\.otf/);
  assert.deepEqual(project, before);
});

test('局部样式只传可见区间，后写入的覆盖优先，速度不创建冗余样式段，原文不拼排版标记', () => {
  const { line, compile } = fixture();
  line.text = '[url=literal]别解析[/url]\n第二行';
  line.textSpans = [{ start: 1, end: 8, style: { bold: true } }, { start: 3, end: 5, style: { speed: .5 } },
    { start: 8, end: 12, style: { bold: true } }, { start: 90, end: 96, style: { fontAssetId: 'missing' } }];
  const { dialogue, diagnostics } = compile();
  assert.deepEqual(diagnostics, []);
  assert.equal(dialogue.text, line.text);
  assert.deepEqual(dialogue.textRuns?.map(run => [run.start, run.end, run.bold]), [[1, 3, true], [5, 12, true]]);
});

test('瞬间显示、音量为零、没有可发音的字都不会启动打字音或收集多余音频', () => {
  for (const mode of ['instant', 'mute', 'punctuation', 'player']) {
    const { project, line, compile } = fixture();
    line.textPresentation = mode === 'instant' ? { speed: 'instant' } : mode === 'mute' ? { typeSoundVolume: 0 } : mode === 'player' ? { speed: 'player' } : {};
    if (mode === 'player') {
      project.playerDefaults = { textSpeed: 0 };
      gameRuntimeSlots(project).find(slot => slot.key === 'textSpeed')!.component.enabled = false;
      project.playerPreferenceSettings = { textSpeed: { visible: false } };
    }
    if (mode === 'punctuation') line.text = ' 。…🙂\n！';
    const { dialogue, media, diagnostics } = compile();
    assert.deepEqual(diagnostics, []);
    assert.equal(dialogue.typeSound, undefined, mode);
    assert.equal(media.has('tap'), false, mode);
  }
});

test('未绑定字速但允许从菜单调整时，立即显示不播放字音，恢复逐字显示仍有音频', () => {
  const { project, line, compile } = fixture();
  line.textPresentation = { speed: 'player' };
  project.playerDefaults = { textSpeed: 0 };
  gameRuntimeSlots(project).find(slot => slot.key === 'textSpeed')!.component.enabled = false;
  const { book, dialogue, diagnostics, media } = compile();
  assert.deepEqual(diagnostics, []);
  assert.ok(book.ui.dialogue?.layers.some(layer => layer.button?.action === 'preferences' && !layer.button.disabled));
  assert.ok(book.menuPreferences.some(row => row.key === 'textSpeed' && !row.fixed));
  assert.equal(dialogue.typeSound, undefined);
  assert.equal(dialogue.playerTiming?.sound?.assetId, 'tap');
  assert.ok(media.has('tap'));
});

test('Godot 缺失字体、无效音频或过大排版参数定位到对应台词', () => {
  const { project, passage, line, compile } = fixture();
  project.assets.find(item => item.id === 'emphasis')!.path = 'web.woff2';
  project.assets = project.assets.filter(item => item.id !== 'tap');
  line.textPresentation = { sizeScale: Number.MAX_VALUE };
  const { diagnostics } = compile();
  assert.equal(diagnostics.length, 3);
  assert.ok(diagnostics.every(issue => issue.nodeId === passage.id && issue.lineId === line.id));
  assert.ok(diagnostics.some(issue => issue.assetId === 'emphasis' && /格式/.test(issue.message)));
  assert.ok(diagnostics.some(issue => issue.assetId === 'tap' && /不存在/.test(issue.message)));
  assert.ok(diagnostics.some(issue => /文字大小/.test(issue.message)));
});

test('画面字幕的中心和宽度与编辑器 共用计算，默认居中且不把整句排版带到下一句', () => {
  const { line, compile, project } = fixture();
  delete line.speakerId;
  line.textPresentation = { placement: 'screen', speed: 'cps', cps: 8 };
  const { dialogue, ordinary, diagnostics } = compile();
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(dialogue.place, { x: .5, y: .5, width: .8 });
  assert.equal(dialogue.align, 'center');
  assert.equal(ordinary.place, undefined);
  assert.equal(ordinary.align, undefined);
  assert.equal(dialogue.textRuns?.[0].fontAssetId, 'emphasis');
  assert.deepEqual(dialogue.revealTimes, [.125, .25, .8125, .9375, 1.0625]);
  for (const style of [{ x: 0, y: .82, width: .71 }, { x: -.25, y: 1.1, width: 1.75 }, { x: .4, y: 0 }]) {
    line.textPresentation = { placement: 'screen', ...style, align: 'right' };
    const effective = effectiveTextStyle(project, line);
    const compiled = compile();
    assert.deepEqual(compiled.diagnostics, []);
    assert.deepEqual(compiled.dialogue.place, screenTextPlacement(effective));
    assert.deepEqual(compiled.dialogue.place, textRuntimeLook(project, effective, line.text)?.place);
    assert.equal(compiled.dialogue.align, 'right');
  }
});

test('切回对白使用正文区域字号，角色预设的字幕位置可独立覆盖，字音、局部样式和停顿不受影响', () => {
  const { line, compile, project } = fixture();
  const inherited = project.characters[0].textPresentation!;
  Object.assign(inherited, { placement: 'screen', x: .3, y: .25, width: .63, align: 'left' });
  line.textPresentation = { y: .7 };
  const { dialogue: subtitle } = compile();
  assert.deepEqual(subtitle.place, { x: .3, y: .7, width: .63 });
  assert.equal(subtitle.align, 'left');
  assert.equal(subtitle.speaker, '小满');
  line.textPresentation.placement = 'dialogue';
  const { dialogue, diagnostics } = compile();
  assert.deepEqual(diagnostics, []);
  const { place: _place, ...same } = subtitle;
  assert.equal(subtitle.fontSize, project.ui.fontSize);
  const body = uiPageControllerProjection(project, 'ui:say').components.find(component => component.binding === 'dialogue')!;
  same.fontSize = body.style!.fontSize!;
  assert.deepEqual(dialogue, same);
  assert.equal(line.textPresentation.y, .7);
});

test('异常的画面位置或宽度定位到台词，未启用的位置不妨碍正常对白', () => {
  const { line, passage, compile } = fixture();
  for (const invalid of [{ width: 0 }, { width: -1 }, { width: Number.MAX_VALUE }, { x: NaN }, { y: Infinity }]) {
    line.textPresentation = { ...invalid, placement: 'screen' };
    const { diagnostics } = compile();
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0].lineId, line.id);
    assert.equal(diagnostics[0].nodeId, passage.id);
    assert.match(diagnostics[0].message, /画面文字位置或宽度/);
    line.textPresentation.placement = 'dialogue';
    assert.deepEqual(compile().diagnostics, []);
  }
});
