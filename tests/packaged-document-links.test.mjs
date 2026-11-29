import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { bundledDocumentMappings, verifyBundledDocumentLinks } from '../scripts/lib/packaged-documents.mjs';

const root = new URL('../', import.meta.url);

test('installer and portable documentation links close over the explicit distribution files', async () => {
  const metadata = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
  const load = async portable => {
    const mapping = bundledDocumentMappings(metadata, portable);
    return new Map(await Promise.all([...mapping].map(async ([installed, source]) => [installed, await readFile(new URL(source, root), 'utf8')])));
  };
  const installer = await load(false), portable = await load(true);
  assert.ok(installer.has('resources/README.md'));
  assert.ok(installer.has('resources/docs/user-guide.md'));
  assert.ok(installer.has('resources/docs/ui-components-authoring.md'));
  assert.ok(!installer.has('resources/docs/hungry-lamb-interface.md'));
  assert.ok(!installer.has('使用说明.md'));
  assert.equal(portable.get('使用说明.md'), installer.get('resources/docs/portable.md'));
  for (const documents of [installer, portable]) {
    const result = verifyBundledDocumentLinks(documents, new Set(documents.keys()));
    assert.equal(result.localLinksVerified, true);
    assert.ok(result.localLinks > 20);
  }
});

test('local link checker supports Markdown and HTML links without mistaking code samples for links', () => {
  const documents = new Map([
    ['resources/README.md', [
      '# Install', '[Intro](docs/guide.md#数字与文字)', '[Encoded file](<docs/a%20b.md> "reader title")',
      '![Preview](docs/demo(1).png)', '[Privacy][external]', '[external]: https://example.com/privacy',
      '[manual]: docs/guide.md#manual', '<a href="docs/guide.md#manual">Manual</a>', '[Here](#install)',
      '`[example](ignore.md)`', '```md', '[example](ignore.md)', '```',
    ].join('\n')],
    ['resources/docs/guide.md', '# 数字与文字\n\n<a id="manual"></a>'],
    ['resources/docs/a b.md', '# Another guide'],
  ]);
  const packaged = new Set([...documents.keys(), 'resources/docs/demo(1).png']);
  assert.deepEqual(verifyBundledDocumentLinks(documents, packaged), { localLinksVerified: true, localLinks: 6 });
});

test('link checker reports references to omitted documents or anchors instead of reading outside the layout', () => {
  const file = 'resources/docs/guide.md', packaged = new Set([file]);
  for (const [markdown, problem] of [
    ['[Internal](internal.md)', /missing: resources\/docs\/guide\.md → internal\.md/],
    ['[Wrong section](#not-here)', /section is missing/],
    ['[Bad](%2e%2e/%2e%2e/%2e%2e/elsewhere.md)', /escapes the package/],
    ['[Local](file:///private.md)', /must be package-relative/],
    ['Private fixture: `Z:\\private\\guide.md`', /contains local\/internal content/],
  ]) {
    assert.throws(() => verifyBundledDocumentLinks(new Map([[file, markdown]]), packaged), problem);
  }
});
