import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type TextPresentation } from '../src/core/model';
import { applyScreenTextShortcut, dragScreenText, matchesScreenTextShortcut, nudgeScreenText, screenTextShortcuts } from '../src/core/screen-text-placement';
import { effectiveTextStyle, screenTextPlacement } from '../src/core/text-presentation';

const [dialogue, top, middle, bottom] = screenTextShortcuts;

test('首次快捷定位使用默认宽度，只按文字中心匹配当前按钮', () => {
  assert.deepEqual(screenTextShortcuts.map(item => item.name), ['对话框内', '上方', '居中', '下方字幕']);
  assert.deepEqual(screenTextShortcuts.filter(item => matchesScreenTextShortcut({}, item)), [dialogue]);
  for (const [shortcut, vertical] of [[top, .18], [middle, .5], [bottom, .82]] as const) {
    const placed = applyScreenTextShortcut({}, {}, shortcut);
    assert.deepEqual(placed, { placement: 'screen', x: .5, y: vertical, width: .8 });
    assert.deepEqual(screenTextShortcuts.filter(item => matchesScreenTextShortcut({ ...placed, width: .63 }, item)), [shortcut]);
    assert.equal(matchesScreenTextShortcut({ ...placed, x: .505 }, shortcut), false);
    assert.equal(matchesScreenTextShortcut({ ...placed, placement: 'dialogue' }, shortcut), false);
    assert.equal(applyScreenTextShortcut(placed, placed, shortcut), placed);
  }
  const defaultScreen = { placement: 'screen' } as const;
  assert.ok(matchesScreenTextShortcut(defaultScreen, middle));
  assert.equal(applyScreenTextShortcut(defaultScreen, defaultScreen, middle), defaultScreen);
});

test('切回对话框只换显示方式，原坐标、宽度、对齐、预设和字效仍可用', () => {
  const custom: TextPresentation = {
    placement: 'screen', x: -.1, y: .753216, width: 1.125456, align: 'right', presetId: 'builtin_text_whisper',
    textEffects: { outlineWidth: 2, shadowX: 1 }, entrance: 'drop', entranceAnimation: { rotation: 30 }, typeSoundVolume: 0,
  };
  const before = structuredClone(custom);
  const returned = applyScreenTextShortcut(custom, custom, dialogue);
  assert.deepEqual(returned, { ...before, placement: 'dialogue' });
  assert.deepEqual(screenTextPlacement(returned), screenTextPlacement(custom));
  assert.deepEqual(applyScreenTextShortcut(returned, returned, bottom), { ...before, x: .5, y: .82 });
  assert.deepEqual(custom, before);
});

test('快捷定位保留角色与台词预设的宽度来源，不把继承值固化成单句设置', () => {
  const project = createProject();
  project.textPresets = [{ id: 'narration', name: '旁白风格', style: { width: .64, align: 'left', textEffects: { outlineWidth: 3 } } }];
  project.characters.push({ id: 'reader', name: '讲述人', expressions: [], color: '#ffffff', textPresentation: { presetId: 'narration' } });
  const line = { speakerId: 'reader', textPresentation: { presetId: 'builtin_text_whisper', bold: true } };
  const effective = effectiveTextStyle(project, line);
  const placed = applyScreenTextShortcut(line.textPresentation, effective, top);
  assert.deepEqual(placed, { ...line.textPresentation, placement: 'screen', x: .5, y: .18 });
  assert.deepEqual(effectiveTextStyle(project, { ...line, textPresentation: placed }), { ...effective, placement: 'screen', x: .5, y: .18 });
  project.textPresets[0].style.width = .72;
  assert.equal(effectiveTextStyle(project, { ...line, textPresentation: placed }).width, .72);
  const own = { presetId: 'builtin_text_system' };
  const preset = effectiveTextStyle(project, { ...line, textPresentation: own });
  assert.deepEqual(applyScreenTextShortcut(own, preset, dialogue), { ...own, placement: 'dialogue' });
  const centered = applyScreenTextShortcut(own, preset, middle);
  assert.deepEqual(centered, { ...own, placement: 'screen', x: .5, y: .5 });
  assert.equal(effectiveTextStyle(project, { ...line, textPresentation: centered }).width, .7);
});

test('拖动以起点为准，靠近中线吸附，Alt 跳过吸附，手柄只修改宽度', () => {
  const start = { x: .4, y: .6, width: .654321 };
  assert.deepEqual(dragScreenText(start, 'move', .105, -.092, false), { x: .5, y: .5 });
  assert.deepEqual(dragScreenText(start, 'move', .105, -.092, true), { x: .505, y: .508 });
  assert.deepEqual(dragScreenText(start, 'move', 0, -.2, false), { y: .4 });
  assert.deepEqual(dragScreenText(start, 'left', .1, .8, false), { width: .4543 });
  assert.deepEqual(dragScreenText(start, 'right', .1, -.8, false), { width: .8543 });
  assert.deepEqual(dragScreenText(start, 'right', -.4, 0, false), { width: .05 });
  assert.equal(dragScreenText(start, 'left', 0, .4, false), undefined);
  assert.equal(dragScreenText(screenTextPlacement({}), 'move', .004, -.003, false), undefined);
});

test('方向键仅改变一个轴，保留百分比小数精度，Shift 使用大步幅', () => {
  const start = { x: .401234, y: .82, width: .654321 };
  assert.deepEqual(nudgeScreenText(start, 'ArrowLeft', false), { x: .396234 });
  assert.deepEqual(nudgeScreenText(start, 'ArrowRight', true), { x: .451234 });
  assert.deepEqual(nudgeScreenText(start, 'ArrowUp', true), { y: .77 });
  assert.deepEqual(nudgeScreenText(start, 'ArrowDown', false), { y: .825 });
  assert.equal(nudgeScreenText(start, 'Escape', false), undefined);
});
