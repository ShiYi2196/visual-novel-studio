import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { exportDiagnostics, exportSettings, exportSettingsSchema } from '../src/core/export-settings';
import { createProject, projectSchema } from '../src/core/model';
import { defaultPreviewEngine, isPreviewEngine, previewModeFor } from '../src/core/preview-engines';
import distribution from '../src/desktop/godot-distribution.json' with { type: 'json' };
import { compileGodotStory } from '../src/runtime/godot-story';

test('新工程和旧 Windows 作品加载后都能直接生成 Godot 剧情，保留导出位置', () => {
  const original = createProject('迁移试验');
  assert.equal(defaultPreviewEngine, 'godot');
  assert.equal(previewModeFor(), 'embedded');
  assert.equal(isPreviewEngine('renpy'), false);
  const directory = 'D:/作品/测试';
  const migrated = projectSchema.parse({ ...original, exportSettings: { directory, windows: { engine: 'renpy' } } });
  assert.equal(exportSettings(migrated).directory, directory);
  for (const project of [original, migrated]) {
    assert.equal(exportSettings(project).windows.engine, 'godot');
    const story = compileGodotStory(project, {}, 'godot-only');
    assert.deepEqual(story.diagnostics.filter(issue => issue.severity === 'error'), []);
    assert.ok(story.book);
  }
});

test('Godot 移动端和网页目标反复保存仍不会误选 Windows', () => {
  const project = createProject('迁移平台');
  for (const platform of ['android', 'web']) {
    const loaded = exportSettingsSchema.parse({ platform, android: { packageName: 'org.example.story' } });
    const restored = exportSettingsSchema.parse(JSON.parse(JSON.stringify(loaded)));
    assert.equal(restored.platform, platform);
    assert.equal(restored.android.packageName, 'org.example.story');
    assert.deepEqual(exportDiagnostics(project, { ...restored, fileName: '测试' }), []);
  }
});

test('发布清单只携带 Godot 运行文件，开发命令都指向现存入口', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  const filters: string[] = manifest.build.extraResources.flatMap((entry: { filter?: string[] }) => entry.filter ?? []);
  const { version, licenses, templates, playerSha256 } = distribution;
  assert.equal(version, '4.8');
  assert.ok(readFileSync('resources/godot/project.godot', 'utf8').includes(`config/features=PackedStringArray("${version}",`));
  for (const hash of [playerSha256, ...Object.values(licenses), ...Object.values(templates)]) assert.match(hash, /^[a-f0-9]{64}$/);
  for (const entry of ['godot/*.gd', 'godot/tools/pack.gd', `godot-bin/Godot_v${version}-stable_win64.exe`, 'godot-bin/windows_release_x86_64.exe',
    ...Object.keys(licenses).map(name => `licenses/godot-${version}/${name}`)]) {
    assert.ok(filters.includes(entry), entry);
  }
  assert.deepEqual(filters.filter(entry => /^(?:runtime|single-exe|spine|tools)\/|^export-tools\.json/.test(entry)), []);
  for (const command of Object.values<string>(manifest.scripts)) {
    for (const [file] of command.matchAll(/scripts\/[\w-]+\.(?:ts|mjs)/g)) assert.ok(existsSync(file), file);
  }
});
