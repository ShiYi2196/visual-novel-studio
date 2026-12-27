/** Blueprint IR v1: pure JSON data only. No runtime/model/renderer imports. */
import type { BlueprintPinType } from './pin-contracts';

export type IrScalar = string | number | boolean | null;
export type IrValue = IrScalar | readonly IrValue[] | { readonly [key: string]: IrValue };
export type IrDataType = BlueprintPinType;
export interface IrConst { readonly kind: 'const'; readonly value: IrValue; readonly dataType: IrDataType }
export interface IrReadLocal { readonly kind: 'readLocal'; readonly slot: string; readonly dataType?: IrDataType; readonly fallback?: IrValue }
export interface IrReadArg { readonly kind: 'readArg'; readonly inputId: string; readonly dataType?: IrDataType }
export interface IrReadState { readonly kind: 'readState'; readonly scope: 'call' | 'page' | 'project' | 'player' | 'component' | 'table' | 'gameData' | 'preference' | 'uiProperty' | 'pageInput' | 'pageOutput'; readonly key: string; readonly memberExpr?: IrExpr; readonly pageExpr?: IrExpr; readonly dataType?: IrDataType }
export interface IrCallPureOp { readonly kind: 'callPureOp'; readonly opId: string; readonly semanticVersion: { readonly id: string; readonly version: number }; readonly args: readonly IrExpr[]; readonly config?: IrValue; readonly originId?: string }
export interface IrLazyBranch { readonly kind: 'lazyBranch'; readonly condExpr: IrExpr; readonly thenExpr: IrExpr; readonly elseExpr: IrExpr }
export interface IrSelectByKey { readonly kind: 'selectByKey'; readonly keyExpr: IrExpr; readonly cases: Readonly<Record<string, IrExpr>>; readonly defaultExpr: IrExpr; readonly keyType?: IrDataType; readonly valueType?: IrDataType }
export interface IrUnary { readonly kind: 'unary'; readonly op: string; readonly operand: IrExpr }
export interface IrBinary { readonly kind: 'binary'; readonly op: string; readonly left: IrExpr; readonly right: IrExpr }
export interface IrFormatText { readonly kind: 'formatText'; readonly format: IrExpr; readonly value: IrExpr }
export interface IrMakeRecord { readonly kind: 'makeRecord'; readonly schemaId: string; readonly fields: Readonly<Record<string, IrExpr>> }
export interface IrGetField { readonly kind: 'getField'; readonly record: IrExpr; readonly field: string }
export interface IrDataOrigin { readonly sourceGraphId: string; readonly sourceNodeId: string; readonly sourcePinId: string; readonly nodeId: string; readonly pinId: string }
export type IrExpr = (IrConst | IrReadLocal | IrReadArg | IrReadState | IrCallPureOp | IrLazyBranch | IrSelectByKey | IrUnary | IrBinary | IrFormatText | IrMakeRecord | IrGetField) & { readonly dataOrigin?: IrDataOrigin; readonly expectedType?: IrDataType };

export interface IrCheckpoint { readonly kind: 'checkpoint'; readonly originId: string; readonly execPinId?: string }
export interface IrEvalToLocal { readonly kind: 'evalToLocal'; readonly slot: string; readonly expr: IrExpr; readonly originId?: string }
export interface IrEffect { readonly kind: 'effect'; readonly effectId: string; readonly resultSlot?: string; readonly semanticVersion?: { readonly id: string; readonly version: number }; readonly args: readonly IrExpr[]; readonly capabilityScope?: string; readonly originId?: string; readonly valueType?: IrDataType }
export interface IrBranch { readonly kind: 'branch'; readonly cond: IrExpr; readonly trueTarget: string; readonly falseTarget: string; readonly originId?: string; readonly truePinId?: string; readonly falsePinId?: string }
export interface IrSwitch { readonly kind: 'switch'; readonly key: IrExpr; readonly table: Readonly<Record<string, string>>; readonly defaultTarget: string; readonly originId?: string; readonly casePinIds?: Readonly<Record<string, string>>; readonly keyType?: IrDataType }
export interface IrJump { readonly kind: 'jump'; readonly target: string }
export interface IrPushSuccessors { readonly kind: 'pushSuccessors'; readonly targets: readonly string[] }
export interface IrCallGraph { readonly kind: 'callGraph'; readonly graphId: string; readonly args: Readonly<Record<string, IrExpr>>; readonly resultSlots?: Readonly<Record<string, string>>; readonly nextTarget?: string; readonly originId?: string }
export interface IrReturn { readonly kind: 'return'; readonly outputs?: Readonly<Record<string, IrExpr>> }
export interface IrSuspend { readonly kind: 'suspend'; readonly suspendKind: 'time' | 'animation' | 'awaitTask' | 'interaction' | 'confirm' | 'story' | 'page'; readonly payload?: IrValue | IrExpr; readonly resumeTarget?: string; readonly resultSlot?: string; readonly originId?: string }
export interface IrFail { readonly kind: 'fail'; readonly code: string; readonly message: string; readonly originId?: string }
export type IrStmt = IrCheckpoint | IrEvalToLocal | IrEffect | IrBranch | IrSwitch | IrJump | IrPushSuccessors | IrCallGraph | IrReturn | IrSuspend | IrFail;
export interface IrBasicBlock { readonly id: string; readonly statements: readonly IrStmt[] }
export interface IrEntryPoint { readonly id: string; readonly graphId: string; readonly blockId: string; readonly execPinId?: string }
export interface IrOriginEntry { readonly authoringNodeId: string; readonly authoringNodeType: string; readonly enteredExecPinId?: string; readonly traversedLinkIds: readonly string[]; readonly bypassedNodeIds?: readonly string[] }
export interface IrOriginMap { readonly graphId: string; readonly graphSemanticHash: string; readonly byInstruction: Readonly<Record<string, IrOriginEntry>>; readonly byDataEdge: Readonly<Record<string, readonly string[]>> }
export interface LoweringDiagnostic { readonly code: string; readonly message: string; readonly nodeId?: string; readonly pinId?: string }
export interface LoweredBlueprintGraph { readonly irVersion: 1; readonly graphId: string; readonly semanticVersion: Readonly<Record<string, { readonly id: string; readonly version: number }>>; readonly entries: readonly IrEntryPoint[]; readonly blocks: readonly IrBasicBlock[]; readonly originMap: IrOriginMap; readonly diagnostics: readonly LoweringDiagnostic[]; readonly inputDefaults?: Readonly<Record<string, IrValue>>; readonly inputTypes?: Readonly<Record<string, IrDataType>>; readonly outputTypes?: Readonly<Record<string, IrDataType>>; readonly outputDefaults?: Readonly<Record<string, IrValue>>; readonly stateDefaults?: Readonly<Record<string, IrValue>>; readonly stateTypes?: Readonly<Record<string, IrDataType>> }
export interface IrFrame { readonly frameId: number; readonly graphId: string; readonly blockId: string; readonly pc: number; readonly locals: Readonly<Record<string, IrValue>>; readonly args?: Readonly<Record<string, IrValue>>; readonly outputs?: Readonly<Record<string, IrValue>>; readonly state?: Readonly<Record<string, IrValue>>; readonly resultSlots?: Readonly<Record<string, string>>; readonly currentOriginId?: string; readonly callNodeId?: string; readonly pendingSuccessors: readonly { readonly blockId: string; readonly pc: number; readonly entryPinId?: string }[]; readonly lease?: IrValue }
export interface IrContinuation { readonly version: 1; readonly taskHandle: string; readonly status: 'queued' | 'running' | 'waiting' | 'completed' | 'cancelled' | 'failed'; readonly frames: readonly IrFrame[]; readonly waitingOn?: { readonly kind: IrSuspend['suspendKind']; readonly token: string; readonly untilElapsed?: number }; readonly outputs?: Readonly<Record<string, IrValue>>; readonly error?: { readonly code: string; readonly message: string }; readonly steps?: number; readonly maxSteps?: number; readonly nextFrameId?: number; readonly sessionId?: string; readonly generation?: number; readonly revision?: number; readonly sequence?: number; readonly elapsed?: number; readonly pageId?: string; readonly pageInstance?: number; readonly graphHashes?: Readonly<Record<string, string>> }

export function deepFreezeIr<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreezeIr(child);
  }
  return value;
}
