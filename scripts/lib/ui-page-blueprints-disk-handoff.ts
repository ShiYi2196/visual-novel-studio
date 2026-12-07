import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { MAX_PROJECT_BYTES } from '../../src/desktop/project-disk-revision';
import { PROJECT_FILENAME } from '../../src/desktop/project-store';
import { indexedProjectDocuments } from '../../src/desktop/ui-page-asset-store';
import { plainDirectory, readPlain, sha256 } from './game-template-files';

const entry = z.object({ id: z.string(), file: z.string(), bytes: z.number().int().positive(), sha256: z.string().regex(/^[a-f0-9]{64}$/u) });
const manifest = z.object({ schemaVersion: z.literal(27), pageBlueprintStorageVersion: z.literal([1, 2]), id: z.string(), assets: z.array(z.never()),
  runtimeExtensions: z.array(z.never()).optional(), ui: z.object({ customPages: z.array(z.never()) }), pageBlueprints: z.object({ pages: z.array(entry).min(1).max(128) }) });

export async function copyUiPageBlueprintDisk(projectFile: string, destination: string) {
  assert.equal(path.basename(projectFile), PROJECT_FILENAME);
  await plainDirectory(path.dirname(destination));
  const root = path.dirname(projectFile), bytes = await readPlain(root, PROJECT_FILENAME, MAX_PROJECT_BYTES);
  const raw: unknown = JSON.parse(bytes.toString('utf8'));
  const { id, pageBlueprints: { pages } } = manifest.parse(raw);
  const documents = indexedProjectDocuments(raw, bytes.length);
  assert.equal(new Set(pages.map(page => page.id)).size, pages.length);
  assert.ok(documents.reduce((total, { entry }) => total + entry.bytes, bytes.length) <= MAX_PROJECT_BYTES);
  await fs.mkdir(destination);
  for (const { entry } of documents) {
    const contents = await readPlain(root, entry.file, entry.bytes);
    assert.equal(contents.length, entry.bytes); assert.equal(sha256(contents), entry.sha256);
    const target = path.join(destination, entry.file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, contents, { flag: 'wx' });
  }
  await fs.writeFile(path.join(destination, PROJECT_FILENAME), bytes, { flag: 'wx' });
  return { id, index: { file: PROJECT_FILENAME, sha256: sha256(bytes), bytes: bytes.length }, pages };
}
