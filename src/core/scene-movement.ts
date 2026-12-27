import { z } from 'zod';

const letter = z.string().regex(/^[A-Z]$/, '移动按键请选择 A 到 Z 的字母。');
const devices = {
  gamepad: z.boolean(),
  pointer: z.enum(['auto', 'always', 'off']),
};

export const sceneMovementSchema = z.discriminatedUnion('keyboard', [
  z.strictObject({ keyboard: z.enum(['wasd', 'arrows']), ...devices }),
  z.strictObject({
    keyboard: z.literal('custom'),
    keys: z.tuple([letter, letter, letter, letter]).refine(keys => new Set(keys).size === 4, '四个移动方向不能使用相同的按键。'),
    ...devices,
  }),
]);

export type SceneMovement = z.infer<typeof sceneMovementSchema>;
export const defaultMovement: SceneMovement = Object.freeze({ keyboard: 'wasd', pointer: 'auto', gamepad: true });
export const movementDirections = ['向左', '向右', '向上', '向下'] as const;

export function movementKeyboard(movement: SceneMovement, keyboard: SceneMovement['keyboard']): SceneMovement {
  if (keyboard === movement.keyboard) return movement;
  const { gamepad, pointer } = movement;
  return keyboard === 'custom' ? { keyboard, gamepad, pointer, keys: ['A', 'D', 'W', 'S'] } : { keyboard, gamepad, pointer };
}

export function rebindMovementKey(movement: SceneMovement, index: number, key: string): SceneMovement {
  if (movement.keyboard !== 'custom' || !Number.isInteger(index) || !movement.keys[index]) throw new Error('请先选择自定义移动方向。');
  const keys: typeof movement.keys = [...movement.keys];
  const previous = keys.indexOf(key);
  if (previous >= 0) keys[previous] = keys[index];
  keys[index] = key;
  return sceneMovementSchema.parse({ ...movement, keys });
}

export function movementHint(movement: SceneMovement = defaultMovement) {
  const controls = [movement.keyboard === 'custom'
    ? movementDirections.map((label, index) => movement.keys[index] + ' ' + label).join('、')
    : movement.keyboard === 'wasd' ? '方向键或 WASD' : '方向键'];
  if (movement.gamepad) controls.push('手柄');
  if (movement.pointer !== 'off') controls.push(movement.pointer === 'auto' ? '触屏摇杆' : '屏幕摇杆');
  return controls.join(' · ');
}
