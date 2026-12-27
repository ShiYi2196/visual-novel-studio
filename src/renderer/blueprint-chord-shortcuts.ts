import type { BlueprintNodeType } from '../core/blueprint';

/** Use physical codes: Caps Lock and the input method must not change the chord. */
export const blueprintChordNodeTypes = Object.freeze({
  KeyB: 'branch',
  KeyS: 'sequence',
  KeyD: 'delay',
  KeyF: 'forLoop',
  KeyG: 'gate',
  KeyO: 'doOnce',
  KeyC: 'comment',
} as const satisfies Readonly<Record<string, BlueprintNodeType>>);
export type BlueprintChordCode = keyof typeof blueprintChordNodeTypes;

export interface BlueprintCanvasShortcutEvent {
  readonly defaultPrevented: boolean;
  readonly target: EventTarget | null;
  readonly isComposing?: boolean;
  readonly keyCode?: number;
  readonly nativeEvent?: Event & { readonly isComposing?: boolean; readonly keyCode?: number };
}
type ShortcutModifiers = Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;
export type BlueprintChordKeyboardEvent = BlueprintCanvasShortcutEvent & ShortcutModifiers & Pick<KeyboardEvent, 'code'> & Partial<Pick<KeyboardEvent, 'repeat'>>;
export type BlueprintChordPointerEvent = BlueprintCanvasShortcutEvent & ShortcutModifiers & Pick<MouseEvent, 'button'>;

const editableTargets = 'input, textarea, select, form, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="listbox"]';
const shortcutExcludedTargets = 'button, a[href], summary, [role="button"], dialog, [role="dialog"], [role="alertdialog"], [role="menu"], [role="menuitem"], [popover]:popover-open, .modal-backdrop, .content-browser, .sidebar, .node-picker, .blueprint-context-menu, .blueprint-properties, .blueprint-palette, .ui-event-library, .ui-event-sidebar';
const nonBlankTargets = '.react-flow__node, .react-flow__edge, .react-flow__handle, .react-flow__selection, .react-flow__nodesselection, .react-flow__controls, .react-flow__minimap, .react-flow__panel';
const modifierCode = /^(?:Control|Meta|Alt|Shift)(?:Left|Right)?$/;

// No global DOM constructors: this also works for SVG targets and pure node tests.
function targetElement(target: EventTarget | null): Element | undefined {
  const element = target as Element | null;
  return element && typeof element.closest === 'function' ? element : undefined;
}
export function isBlueprintShortcutEditableTarget(target: EventTarget | null): boolean {
  const element = targetElement(target);
  return !!element && (!!(element as HTMLElement).isContentEditable || !!element.closest(editableTargets));
}
function excludedTarget(target: EventTarget | null): boolean {
  const element = targetElement(target);
  return isBlueprintShortcutEditableTarget(target) || !!element?.closest(shortcutExcludedTargets);
}

/** Shared by Ctrl+D, F9 and Q; modifier policy belongs to the individual command. */
export function canHandleBlueprintCanvasShortcut(event: BlueprintCanvasShortcutEvent, canvasElement: HTMLElement | null | undefined): boolean {
  if (event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229 || event.nativeEvent?.keyCode === 229 || !canvasElement) return false;
  const target = targetElement(event.target);
  if (!target || !canvasElement.contains(target) || excludedTarget(event.target)) return false;
  if (canvasElement.isConnected === false || canvasElement.getClientRects().length === 0 || canvasElement.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  const document = canvasElement.ownerDocument;
  if (excludedTarget(document?.activeElement ?? null)) return false;
  const style = document?.defaultView?.getComputedStyle(canvasElement);
  return style?.display !== 'none' && style?.visibility !== 'hidden' && style?.visibility !== 'collapse';
}
export function hasBlueprintCanvasShortcutModifier(event: ShortcutModifiers): boolean {
  return event.ctrlKey || event.metaKey || event.altKey || event.shiftKey;
}
export function blueprintChordNodeType(code: string): BlueprintNodeType | undefined {
  return Object.prototype.hasOwnProperty.call(blueprintChordNodeTypes, code) ? blueprintChordNodeTypes[code as BlueprintChordCode] : undefined;
}

/** A pane ancestor is not enough: node bodies, wires and flow controls are not blank. */
export function isBlueprintBlankCanvasTarget(canvasElement: HTMLElement | null | undefined, target: EventTarget | null): boolean {
  const element = targetElement(target), pane = element?.closest('.react-flow__pane');
  return !!canvasElement && !!element && !!pane && canvasElement.contains(element) && canvasElement.contains(pane)
    && !excludedTarget(target) && !element.closest(nonBlankTargets);
}

export interface BlueprintChordState {
  readonly code: BlueprintChordCode | undefined;
  readonly nodeType: BlueprintNodeType | undefined;
  onKeyDown(event: BlueprintChordKeyboardEvent, canvasElement: HTMLElement | null | undefined): void;
  onKeyUp(event: BlueprintChordKeyboardEvent): void;
  consumeChord(event: BlueprintChordPointerEvent, canvasElement: HTMLElement | null | undefined): BlueprintNodeType | undefined;
  clear(): void;
}

/**
 * Pure state machine: the owner wires clear to blur, visibilitychange, opening a
 * menu/dialog and changing graphs. No listeners, timers or React state are owned here.
 */
export function createBlueprintChordState(): BlueprintChordState {
  let code: BlueprintChordCode | undefined, canvas: HTMLElement | undefined;
  const clear = () => { code = undefined; canvas = undefined; };
  return {
    get code() { return code; },
    get nodeType() { return code ? blueprintChordNodeTypes[code] : undefined; },
    onKeyDown(event, canvasElement) {
      const type = blueprintChordNodeType(event.code);
      if (!type || hasBlueprintCanvasShortcutModifier(event) || !canHandleBlueprintCanvasShortcut(event, canvasElement)) { clear(); return; }
      // Repeats may maintain a hold, but must never resurrect a key after blur,
      // a popup or a modifier cancelled it, even when its keyup was not delivered.
      if (event.repeat) { if (code !== event.code || canvas !== canvasElement) clear(); return; }
      code = event.code as BlueprintChordCode; canvas = canvasElement!;
    },
    onKeyUp(event) {
      // Release must work even when a popup/form already consumed the key event.
      if (event.code === code || modifierCode.test(event.code) || hasBlueprintCanvasShortcutModifier(event) || event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229 || event.nativeEvent?.keyCode === 229) clear();
    },
    consumeChord(event, canvasElement) {
      if (hasBlueprintCanvasShortcutModifier(event) || !canHandleBlueprintCanvasShortcut(event, canvasElement) || canvas !== canvasElement) { clear(); return; }
      if (event.button !== 0 || !code || !isBlueprintBlankCanvasTarget(canvasElement, event.target)) return;
      // Keep the hold for rapid consecutive clicks; only release/clear cancels it.
      return blueprintChordNodeTypes[code];
    },
    clear,
  };
}
