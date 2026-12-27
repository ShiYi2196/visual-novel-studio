import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { parametersResetWithSettings } from '../src/core/parameter-sets';
import { uiPageControllerProjection } from '../src/core/ui-logic';
import { prepareGodotPreferencesPage } from '../src/runtime/godot-preferences-page';
import { compileGodotStory } from '../src/runtime/godot-story';

const source = projectSchema.parse(JSON.parse(await readFile('resources/templates/aihong/project.vns.json', 'utf8')));

function compile(project: Project, blueprintDebug = true) {
  const result = compileGodotStory(project, { flowStart: 'launch', blueprintDebug }, 'author-page');
  assert.deepEqual(result.diagnostics, []);
  return result;
}

test('设置页复用作品的滑条、选项、按钮和确认页面，恢复范围不扩大到剧情参数', () => {
  const { book } = compile(source);
  const page = book.preferencesPage!;
  assert.equal(page.pageId, 'ui:preferences');
  assert.ok(page.confirmation);
  assert.ok(book.windowSettings?.windowSize);
  const music = page.controls.ai_settings_musicvolume;
  assert.equal(music.identity, 'musicVolume');
  assert.ok('slider' in music && music.slider?.thumb?.idle);
  assert.ok('travel' in music && music.travel.span > 0 && !music.travel.instant);
  const speed = page.controls.ai_settings_textspeed;
  assert.ok('travel' in speed && speed.travel.instant);
  const resolution = page.controls.ai_settings_resolution;
  assert.ok('options' in resolution && resolution.options.length > 1 && resolution.selector?.arrowId);
  const button = (id: string) => page.layers.find(layer => layer.id === id)?.button;
  assert.equal(button('ai_settings_buttonback')?.action, 'return');
  assert.equal(button('ai_settings_initbutton')?.action, 'resetPreferences');
  assert.deepEqual(button('ai_settings_skip_skipread')?.preferenceWrite, { identity: 'skipAll', value: false });
  assert.deepEqual(page.reset, Object.fromEntries(parametersResetWithSettings(source).map(item => [item.id, item.initial])));
  assert.equal(page.reset?.ai_caution, undefined);
  assert.ok(Object.values(book.saveChapters ?? {}).includes(source.chapters[0].name));
});

test('移动六个系统页面的返回对象后，调试和发布都输出新位置，不污染其他页面', () => {
  type Role = 'preferences' | 'save' | 'history' | 'gallery' | 'musicRoom' | 'voiceCollection';
  type Book = ReturnType<typeof compile>['book'];
  function layers(book: Book, role: Role) {
    if (role === 'preferences') return book.preferencesPage!.layers;
    const page = book.recordPages![role === 'musicRoom' ? 'music' : role]!;
    return [...page.before, ...page.after];
  }
  const roles: Role[] = ['preferences', 'save', 'history', 'gallery', 'musicRoom', 'voiceCollection'];
  const baseline = compile(source).book;
  for (const role of roles) {
    const next = structuredClone(source);
    const button = layers(baseline, role).find(layer => layer.button?.action === 'return' && !layer.button.disabled)!;
    const projected = uiPageControllerProjection(next, `ui:${role}`).components.find(component => component.id === button.id)!;
    const owner = next.ui.components.find(component => component.id === (projected.objectId ?? projected.id))!;
    owner.y -= .03;
    const moved = projectSchema.parse(next);
    for (const debug of [true, false]) {
      const book = compile(moved, debug).book;
      const updated = layers(book, role).find(layer => layer.id === button.id)!;
      assert.ok(updated.frame.matrix[5] < button.frame.matrix[5], role);
      if (role === 'save') {
        const load = book.recordPages!.load!;
        assert.deepEqual([...load.before, ...load.after].find(layer => layer.id === button.id)?.frame, updated.frame);
      }
      for (const other of roles.filter(item => item !== role)) assert.deepEqual(layers(book, other), layers(baseline, other));
    }
  }
});

test('默认设置面板不编译额外布局，确认页面不可用时仅停用需要确认的按钮', () => {
  assert.equal(compile(createProject('默认设置')).book.preferencesPage, undefined);
  const { book } = compile(source);
  const warnings: ReturnType<typeof compile>['warnings'] = [];
  const page = prepareGodotPreferencesPage(source, book.variables, book.menuPreferences, () => {}, warnings, () => { throw new Error('缺少确认页面'); });
  assert.ok(page?.layers.find(item => item.id === 'ai_settings_initbutton')?.button?.disabled);
  assert.ok(!page?.layers.find(item => item.id === 'ai_settings_buttonback')?.button?.disabled);
  assert.ok(warnings.some(issue => issue.ui?.componentId === 'ai_settings_initbutton' && issue.message.includes('缺少确认页面')));
});
