import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blueprintChordNodeType, blueprintChordNodeTypes, canHandleBlueprintCanvasShortcut, createBlueprintChordState,
  hasBlueprintCanvasShortcutModifier, isBlueprintBlankCanvasTarget, isBlueprintShortcutEditableTarget,
  type BlueprintChordKeyboardEvent, type BlueprintChordPointerEvent,
} from '../src/renderer/blueprint-chord-shortcuts';

/** Minimal structural DOM doubles: these pure tests need no window or DOM globals. */
class TestDocument {
  activeElement: Element | null = null;
  display = 'block';
  visibility = 'visible';
  readonly defaultView = { getComputedStyle: () => ({ display: this.display, visibility: this.visibility }) };
}
class TestElement {
  parent: TestElement | undefined;
  isContentEditable = false;
  isConnected = true;
  visible = true;
  constructor(readonly ownerDocument: TestDocument, readonly selectors: readonly string[] = []) {}
  append(...selectors: string[]) { const child = new TestElement(this.ownerDocument, selectors); child.parent = this; return child; }
  contains(target: Node | null): boolean {
    let current = target as unknown as TestElement | undefined;
    while (current) { if (current === this) return true; current = current.parent; }
    return false;
  }
  closest(selector: string): Element | null {
    const choices = selector.split(',').map(part => part.trim());
    let current: TestElement | undefined = this;
    while (current) {
      if (choices.some(choice => current!.selectors.includes(choice))) return current.element;
      current = current.parent;
    }
    return null;
  }
  getClientRects() { return this.visible ? [{ width: 640, height: 480 }] : []; }
  get element() { return this as unknown as HTMLElement; }
  get target() { return this as unknown as EventTarget; }
}
function fixture() {
  const document = new TestDocument(), canvas = new TestElement(document), pane = canvas.append('.react-flow__pane');
  document.activeElement = canvas.element;
  const keyboard = (code = 'KeyB', patch: Partial<BlueprintChordKeyboardEvent & { key: string }> = {}): BlueprintChordKeyboardEvent => ({
    code, defaultPrevented: false, isComposing: false, keyCode: 0, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: pane.target, repeat: false, ...patch,
  });
  const pointer = (patch: Partial<BlueprintChordPointerEvent> = {}): BlueprintChordPointerEvent => ({
    button: 0, defaultPrevented: false, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: pane.target, ...patch,
  });
  return { document, canvas, pane, keyboard, pointer, state: createBlueprintChordState() };
}

test('physical chord codes map to exactly the seven supported node types, independent of key text', () => {
  const f = fixture();
  assert.deepEqual(blueprintChordNodeTypes, { KeyB: 'branch', KeyS: 'sequence', KeyD: 'delay', KeyF: 'forLoop', KeyG: 'gate', KeyO: 'doOnce', KeyC: 'comment' });
  assert.equal(Object.isFrozen(blueprintChordNodeTypes), true);
  for (const [code, type] of Object.entries(blueprintChordNodeTypes)) {
    for (const key of ['b', 'B', '中', 'ß']) {
      f.state.onKeyDown(f.keyboard(code, { key }), f.canvas.element);
      assert.equal(f.state.code, code); assert.equal(f.state.nodeType, type);
      assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), type);
      f.state.onKeyUp(f.keyboard(code));
      assert.equal(f.state.nodeType, undefined);
    }
  }
  for (const code of ['b', 'KeyQ', 'KeyA', 'toString', '__proto__', 'constructor', '']) assert.equal(blueprintChordNodeType(code), undefined);
});

test('holding a key allows consecutive left clicks and autorepeat, but release cancels it', () => {
  const f = fixture();
  assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), undefined);
  f.state.onKeyDown(f.keyboard(), f.canvas.element);
  for (let i = 0; i < 4; i++) {
    assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), 'branch');
    assert.equal(f.state.code, 'KeyB');
  }
  f.state.onKeyDown(f.keyboard('KeyB', { repeat: true }), f.canvas.element);
  assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), 'branch');
  f.state.onKeyUp(f.keyboard('KeyB', { defaultPrevented: true, target: f.canvas.append('input').target }));
  assert.equal(f.state.code, undefined); assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), undefined);
});

test('a different chord replaces the hold; unrelated release preserves it and a non-chord keydown clears it', () => {
  const f = fixture();
  f.state.onKeyDown(f.keyboard('KeyB'), f.canvas.element);
  f.state.onKeyDown(f.keyboard('KeyS'), f.canvas.element);
  f.state.onKeyUp(f.keyboard('KeyB'));
  assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), 'sequence');
  f.state.onKeyUp(f.keyboard('KeyX'));
  assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), 'sequence');
  f.state.onKeyDown(f.keyboard('KeyX'), f.canvas.element);
  assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), undefined);
});

for (const modifier of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey'] as const) {
  test(`${modifier} blocks arming and clicking, clears an old hold, but does not disable the shared shortcut guard`, () => {
    const f = fixture(), modified = { [modifier]: true };
    assert.equal(hasBlueprintCanvasShortcutModifier(f.keyboard('KeyB', modified)), true);
    assert.equal(canHandleBlueprintCanvasShortcut(f.keyboard('KeyD', modified), f.canvas.element), true);
    f.state.onKeyDown(f.keyboard(), f.canvas.element);
    f.state.onKeyDown(f.keyboard('KeyC', modified), f.canvas.element);
    assert.equal(f.state.code, undefined);
    f.state.onKeyDown(f.keyboard('KeyB', modified), f.canvas.element);
    assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), undefined);
    f.state.onKeyDown(f.keyboard(), f.canvas.element);
    assert.equal(f.state.consumeChord(f.pointer(modified), f.canvas.element), undefined);
    assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), undefined);
  });
}

test('pressing or releasing either side of every modifier clears the hold even with no modifier flags', () => {
  const f = fixture();
  for (const modifier of ['Control', 'Meta', 'Alt', 'Shift']) for (const side of ['Left', 'Right']) {
    f.state.onKeyDown(f.keyboard(), f.canvas.element);
    f.state.onKeyDown(f.keyboard(modifier + side), f.canvas.element);
    assert.equal(f.state.code, undefined);
    f.state.onKeyDown(f.keyboard(), f.canvas.element);
    f.state.onKeyUp(f.keyboard(modifier + side, { defaultPrevented: true }));
    assert.equal(f.state.code, undefined);
    assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), undefined);
  }
});

for (const [label, patch] of [
  ['defaultPrevented', { defaultPrevented: true }],
  ['IME isComposing', { isComposing: true }],
  ['IME legacy keyCode 229', { keyCode: 229 }],
] as const) {
  test(`${label} rejects the shared guard, keydown and pointer consume without retaining a sticky key`, () => {
    const f = fixture();
    assert.equal(canHandleBlueprintCanvasShortcut(f.keyboard('KeyB', patch), f.canvas.element), false);
    f.state.onKeyDown(f.keyboard(), f.canvas.element);
    f.state.onKeyDown(f.keyboard('KeyS', patch), f.canvas.element);
    assert.equal(f.state.code, undefined);
    f.state.onKeyDown(f.keyboard(), f.canvas.element);
    assert.equal(f.state.consumeChord(f.pointer(patch), f.canvas.element), undefined);
    assert.equal(f.state.code, undefined);
  });
}

test('React nativeEvent IME flags receive the same guard as native keyboard events', () => {
  const f = fixture();
  for (const nativeEvent of [Object.assign(new Event('keydown'), { isComposing: true }), Object.assign(new Event('keydown'), { keyCode: 229 })]) {
    assert.equal(canHandleBlueprintCanvasShortcut(f.keyboard('KeyB', { nativeEvent }), f.canvas.element), false);
    f.state.onKeyDown(f.keyboard('KeyB', { nativeEvent }), f.canvas.element);
    assert.equal(f.state.code, undefined);
    f.state.onKeyDown(f.keyboard(), f.canvas.element);
    f.state.onKeyUp(f.keyboard('KeyX', { nativeEvent }));
    assert.equal(f.state.code, undefined);
  }
});

test('all editable/form targets and their descendants are exempt, including empty contenteditable and ARIA inputs', () => {
  const f = fixture();
  for (const selector of ['input', 'textarea', 'select', 'form', '[contenteditable]:not([contenteditable="false"])', '[role="textbox"]', '[role="combobox"]', '[role="listbox"]']) {
    const target = f.pane.append(selector), child = target.append('span');
    for (const element of [target, child]) {
      assert.equal(isBlueprintShortcutEditableTarget(element.target), true, selector);
      assert.equal(canHandleBlueprintCanvasShortcut(f.keyboard('KeyB', { target: element.target }), f.canvas.element), false, selector);
      f.state.onKeyDown(f.keyboard('KeyB', { target: element.target }), f.canvas.element);
      assert.equal(f.state.code, undefined, selector);
    }
  }
  const editable = f.pane.append(); editable.isContentEditable = true;
  assert.equal(isBlueprintShortcutEditableTarget(editable.target), true);
  const nonEditable = f.pane.append('[contenteditable="false"]');
  assert.equal(isBlueprintShortcutEditableTarget(nonEditable.target), false);
  assert.equal(canHandleBlueprintCanvasShortcut(f.keyboard('KeyB', { target: nonEditable.target }), f.canvas.element), true);
});

test('dialogs, open popovers, menus, controls and editor sidebars never act as canvas shortcut targets', () => {
  const f = fixture();
  for (const selector of [
    'dialog', '[role="dialog"]', '[role="alertdialog"]', '[popover]:popover-open', '[role="menu"]', '[role="menuitem"]',
    'button', 'a[href]', 'summary', '[role="button"]', '.modal-backdrop', '.content-browser', '.sidebar', '.node-picker',
    '.blueprint-context-menu', '.blueprint-properties', '.blueprint-palette', '.ui-event-library', '.ui-event-sidebar',
  ]) {
    const target = f.pane.append(selector).append('svg');
    assert.equal(canHandleBlueprintCanvasShortcut(f.keyboard('KeyB', { target: target.target }), f.canvas.element), false, selector);
    f.state.onKeyDown(f.keyboard(), f.canvas.element);
    assert.equal(f.state.consumeChord(f.pointer({ target: target.target }), f.canvas.element), undefined, selector);
    assert.equal(f.state.code, undefined, selector);
  }
});

test('an editable or popover focus outside the canvas blocks window-level shortcuts and consumes', () => {
  const f = fixture();
  for (const selector of ['input', '[role="dialog"]', '[popover]:popover-open']) {
    f.state.onKeyDown(f.keyboard(), f.canvas.element);
    const popup = new TestElement(f.document, [selector]); f.document.activeElement = popup.append('span').element;
    assert.equal(canHandleBlueprintCanvasShortcut(f.keyboard(), f.canvas.element), false);
    assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), undefined);
    assert.equal(f.state.code, undefined);
    f.document.activeElement = f.canvas.element;
  }
});

test('Activity-hidden, detached, inert and invisible canvases cannot intercept shortcuts or use an old hold', () => {
  const f = fixture();
  const cases: readonly (() => () => void)[] = [
    () => { f.canvas.visible = false; return () => { f.canvas.visible = true; }; },
    () => { f.canvas.isConnected = false; return () => { f.canvas.isConnected = true; }; },
    () => { f.document.display = 'none'; return () => { f.document.display = 'block'; }; },
    ...['hidden', 'collapse'].map(visibility => () => { f.document.visibility = visibility; return () => { f.document.visibility = 'visible'; }; }),
    ...['[hidden]', '[inert]', '[aria-hidden="true"]'].map(selector => () => {
      const parent = new TestElement(f.document, [selector]); f.canvas.parent = parent;
      return () => { f.canvas.parent = undefined; };
    }),
  ];
  for (const apply of cases) {
    f.state.onKeyDown(f.keyboard(), f.canvas.element);
    const reset = apply();
    assert.equal(canHandleBlueprintCanvasShortcut(f.keyboard(), f.canvas.element), false);
    assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), undefined);
    f.state.onKeyDown(f.keyboard(), f.canvas.element);
    assert.equal(f.state.code, undefined);
    reset();
    assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), undefined);
  }
});

test('missing canvas, non-element target and out-of-canvas events are safely rejected', () => {
  const f = fixture(), outside = new TestElement(f.document);
  assert.equal(canHandleBlueprintCanvasShortcut(f.keyboard(), null), false);
  assert.equal(canHandleBlueprintCanvasShortcut(f.keyboard(), undefined), false);
  for (const target of [null, new EventTarget(), outside.target]) {
    assert.equal(canHandleBlueprintCanvasShortcut(f.keyboard('KeyB', { target }), f.canvas.element), false);
    assert.equal(isBlueprintBlankCanvasTarget(f.canvas.element, target), false);
  }
  assert.equal(isBlueprintShortcutEditableTarget(null), false);
  assert.equal(isBlueprintBlankCanvasTarget(null, f.pane.target), false);
  const svg = f.pane.append('svg');
  assert.equal(canHandleBlueprintCanvasShortcut(f.keyboard('KeyB', { target: svg.target }), f.canvas.element), true);
});

test('only a blank flow pane accepts placement; node, link, handle, selection and overlay descendants never do', () => {
  const f = fixture();
  f.state.onKeyDown(f.keyboard(), f.canvas.element);
  for (const selector of ['.react-flow__node', '.react-flow__edge', '.react-flow__handle', '.react-flow__selection', '.react-flow__nodesselection', '.react-flow__controls', '.react-flow__minimap', '.react-flow__panel']) {
    const target = f.pane.append(selector).append('svg');
    assert.equal(isBlueprintBlankCanvasTarget(f.canvas.element, target.target), false, selector);
    assert.equal(f.state.consumeChord(f.pointer({ target: target.target }), f.canvas.element), undefined, selector);
  }
  assert.equal(isBlueprintBlankCanvasTarget(f.canvas.element, f.canvas.target), false);
  assert.equal(f.state.consumeChord(f.pointer({ target: f.canvas.target }), f.canvas.element), undefined);
  assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), 'branch');
});

test('right and middle clicks cannot place nodes and do not consume the held chord', () => {
  const f = fixture(); f.state.onKeyDown(f.keyboard('KeyD'), f.canvas.element);
  for (const button of [1, 2, 3, -1]) assert.equal(f.state.consumeChord(f.pointer({ button }), f.canvas.element), undefined);
  assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), 'delay');
  assert.equal(f.state.nodeType, 'delay');
});

test('blur and visibilitychange clear via explicit lifecycle wiring; repeats cannot resurrect the hold', () => {
  const f = fixture(), lifecycle = new EventTarget();
  lifecycle.addEventListener('blur', f.state.clear); lifecycle.addEventListener('visibilitychange', f.state.clear);
  try {
    for (const name of ['blur', 'visibilitychange']) {
      f.state.onKeyDown(f.keyboard(), f.canvas.element);
      assert.equal(f.state.nodeType, 'branch');
      lifecycle.dispatchEvent(new Event(name));
      assert.equal(f.state.code, undefined);
      f.state.onKeyDown(f.keyboard('KeyB', { repeat: true }), f.canvas.element);
      assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), undefined);
      f.state.onKeyUp(f.keyboard());
      f.state.onKeyDown(f.keyboard(), f.canvas.element);
      assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), 'branch');
    }
  } finally { lifecycle.removeEventListener('blur', f.state.clear); lifecycle.removeEventListener('visibilitychange', f.state.clear); }
});

test('opening a menu or switching graphs can clear idempotently without requiring the missed keyup', () => {
  const f = fixture();
  for (const reason of ['menu', 'dialog', 'graph']) {
    f.state.onKeyDown(f.keyboard('KeyC'), f.canvas.element);
    f.state.clear(); f.state.clear();
    assert.equal(f.state.code, undefined, reason);
    f.state.onKeyDown(f.keyboard('KeyC', { repeat: true }), f.canvas.element);
    assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), undefined, reason);
  }
  f.state.onKeyDown(f.keyboard('KeyC'), f.canvas.element);
  assert.equal(f.state.consumeChord(f.pointer(), f.canvas.element), 'comment');
});

test('holds belong to the canvas that armed them and cannot bleed across simultaneous editors', () => {
  const first = fixture(), second = fixture();
  first.state.onKeyDown(first.keyboard(), first.canvas.element);
  assert.equal(first.state.consumeChord(second.pointer(), second.canvas.element), undefined);
  assert.equal(first.state.code, undefined);
  assert.equal(first.state.consumeChord(first.pointer(), first.canvas.element), undefined);
  first.state.onKeyDown(first.keyboard(), first.canvas.element);
  first.state.onKeyDown(second.keyboard('KeyB', { repeat: true }), second.canvas.element);
  assert.equal(first.state.code, undefined);
});

test('pure guards and state changes never mutate or cancel caller events', () => {
  const f = fixture(), key = Object.freeze(f.keyboard()), click = Object.freeze(f.pointer());
  assert.equal(canHandleBlueprintCanvasShortcut(key, f.canvas.element), true);
  f.state.onKeyDown(key, f.canvas.element);
  assert.equal(f.state.consumeChord(click, f.canvas.element), 'branch');
  assert.equal(key.defaultPrevented, false); assert.equal(click.defaultPrevented, false);
  f.state.onKeyUp(key); assert.equal(f.state.nodeType, undefined);
});
