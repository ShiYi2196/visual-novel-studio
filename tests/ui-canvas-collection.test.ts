import assert from 'node:assert/strict';
import test from 'node:test';
import { collectionPartAtPoint, collectionPartProps, type CollectionEditing } from '../src/renderer/UiCollectionEditing';

test('穿过对象变换框命中列表部件，保留读写模式且仅标记该列表的同类部件', () => {
  let locked = false, resizing = false;
  const part = { dataset: { collectionId: 'slots', collectionPart: 'slotAction', collectionActionMode: 'load' } };
  const component = {
    dataset: { componentId: 'slots', godotCollection: 'true' },
    classList: { contains: (name: string) => locked && name === 'locked' },
    contains: (item: unknown) => item === part,
  };
  const handle = { closest: (selector: string) => selector === '[data-transform-id]' || resizing && selector === '[data-resize-handle]' };
  const child = { closest: (selector: string) => {
    if (selector === '[data-component-id]') return component;
    if (selector === '[data-collection-id][data-collection-part]') return part;
  } };
  const stack = [handle, child];
  const canvas = { contains: () => true, ownerDocument: { elementsFromPoint: () => stack } } as unknown as HTMLElement;
  const selection = collectionPartAtPoint(canvas, 50, 80);
  assert.deepEqual(selection, { componentId: 'slots', part: 'slotAction', actionMode: 'load' });
  const editing: CollectionEditing = { selection, request: 1, previewState: 'idle', savePreviewMode: 'save', select() {}, clear() {} };
  assert.equal(collectionPartProps(editing, 'slots', 'slotAction')['data-collection-selected'], 'true');
  assert.equal(collectionPartProps(editing, 'other', 'slotAction')['data-collection-selected'], undefined);
  assert.equal(collectionPartProps(editing, 'slots', 'item')['data-collection-selected'], undefined);
  assert.equal(collectionPartProps({ ...editing, selection: undefined }, 'slots', 'slotAction')['data-collection-selected'], undefined);
  locked = true;
  assert.equal(collectionPartAtPoint(canvas, 50, 80), undefined);
  locked = false;
  resizing = true;
  assert.equal(collectionPartAtPoint(canvas, 50, 80), undefined);
});
