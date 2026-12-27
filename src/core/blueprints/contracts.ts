/** Leaf-only contracts: no runtime dependency on the model or any executor. */
export const BLUEPRINT_NUMERIC_TYPES = Object.freeze(['clamp', 'abs', 'round', 'inRange', 'nearlyEqual', 'mapRange', 'lerp'] as const);
export type BlueprintNumericType = typeof BLUEPRINT_NUMERIC_TYPES[number];
export type BlueprintExecutionProfile = 'preview-flow' | 'preview-component-transaction' | 'godot-flow' | 'godot-component-transaction';
export type NumericNodeId = `core.numeric.${BlueprintNumericType}`;
export interface NumericSemanticVersion { readonly id: 'core.numeric.strict'; readonly version: 1 }
export const numericSemanticVersion: NumericSemanticVersion = Object.freeze({ id: 'core.numeric.strict', version: 1 });
export interface NumericPinMetadata {
  readonly id: string;
  readonly name: string;
  readonly dataType: 'number' | 'boolean';
  readonly direction: 'input' | 'output';
  readonly required: boolean;
  readonly defaultValue?: number | boolean;
}
export interface NumericPinHint { readonly unit?: string; readonly min?: number; readonly max?: number; readonly step?: number | 'any' }
export interface NumericSelectField {
  readonly id: string;
  readonly label: string;
  readonly options: Readonly<Record<string, string>>;
  readonly defaultValue: string;
}
export interface NumericNodeDefinition {
  readonly id: NumericNodeId;
  readonly storedType: BlueprintNumericType;
  readonly contractVersion: 1;
  readonly semanticVersion: NumericSemanticVersion;
  readonly display: { readonly name: string; readonly category: '状态与计算'; readonly hint: string };
  readonly pins: readonly NumericPinMetadata[];
  readonly wireInput: string;
  readonly propertyDefaults: Readonly<Record<string, string | number | boolean>>;
  readonly selectFields: readonly NumericSelectField[];
  readonly pure: true;
  readonly compact: true;
  readonly pinHints: Readonly<Record<string, NumericPinHint>>;
  readonly contextCapabilities: readonly [];
}
/** Generic evidence is the actual executor/emitter function, never a support flag. */
export type NumericBindingHandler = (...args: any[]) => unknown;
export interface NumericProfileBinding<Handler extends NumericBindingHandler = NumericBindingHandler> {
  readonly storedType: BlueprintNumericType;
  readonly definitionId: NumericNodeId;
  readonly contractVersion: 1;
  readonly semanticVersion: NumericSemanticVersion;
  readonly handler: Handler;
}
export interface ValidatedNumericProfileBindings<Handler extends NumericBindingHandler> {
  readonly profile: BlueprintExecutionProfile;
  readonly bindings: readonly NumericProfileBinding<Handler>[];
  readonly storedTypes: readonly BlueprintNumericType[];
  readonly get: (storedType: string) => NumericProfileBinding<Handler> | undefined;
  /** Checks version and binding before the adapter may read any inputs. */
  readonly require: (storedType: string, semanticVersion?: NumericSemanticVersion) => NumericProfileBinding<Handler>;
}
export function isNumericSemanticVersion(value: unknown): value is NumericSemanticVersion {
  if (!value || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) return false;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== 2 || !keys.includes('id') || !keys.includes('version')) return false;
  // Read descriptors, not accessors supplied by a candidate binding.
  return Object.getOwnPropertyDescriptor(value, 'id')?.value === 'core.numeric.strict'
    && Object.getOwnPropertyDescriptor(value, 'version')?.value === 1;
}
