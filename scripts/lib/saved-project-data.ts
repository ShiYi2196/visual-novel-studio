import path from 'node:path';
import { MAX_PROJECT_BYTES } from '../../src/desktop/project-disk-revision';
import { readPublishedProjectSource } from '../../src/desktop/published-project-source';
import { readPlain } from './game-template-files';

export function readSavedProjectSource(file: string, directory = path.dirname(file)) {
  return readPublishedProjectSource(file, candidate => readPlain(directory, path.relative(directory, candidate), MAX_PROJECT_BYTES));
}
