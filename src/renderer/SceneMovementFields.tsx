import type { Scene } from '../core/model';
import { defaultMovement, movementDirections, movementHint, movementKeyboard, rebindMovementKey, type SceneMovement } from '../core/scene-movement';
import { updateSceneMovement, type SceneTraits } from '../core/scene-world';
import type { SceneWorldEdit } from './SceneWorldDialog';

type Control = NonNullable<SceneTraits['control']>;

export const sceneControlNames: Record<Control, string> = {
  scene: '场景', arrows: '方向键', wasd: 'WASD', ijkl: 'IJKL',
};

export function SceneMovementFields({ scene, apply, control = 'scene', changeControl }: {
  scene?: Scene; apply: SceneWorldEdit; control?: Control; changeControl: (control: Control) => void;
}) {
  return <>
    <label className="scene-world-field"><span>控制分组</span>
      <select aria-label="控制分组" value={control} onChange={event => changeControl(event.currentTarget.value as Control)}>
        <option value="scene">跟随场景设置</option>
        <option value="arrows">仅方向键</option>
        <option value="wasd">仅 WASD</option>
        <option value="ijkl">仅 IJKL</option>
      </select>
    </label>
    {control === 'scene' && (scene ? <SceneInputSettings scene={scene} apply={apply} />
      : <p>每个实例使用所在场景的移动控制。</p>)}
    <p>同一按键可控制多个对象，移动对象之间互不阻挡。</p>
  </>;
}

function SceneInputSettings({ scene, apply }: { scene: Scene; apply: SceneWorldEdit }) {
  const movement = scene.movement ?? defaultMovement;
  const change = (value: SceneMovement) => apply('调整本场景移动控制', project => updateSceneMovement(project, scene.id, value));
  return <details className="scene-movement">
    <summary><span>场景移动控制<small>{movementHint(movement)}</small></span></summary>
    <div className="scene-movement-options">
      <label className="scene-world-field"><span>键盘</span>
        <select aria-label="键盘" value={movement.keyboard} onChange={event => change(movementKeyboard(movement, event.currentTarget.value as SceneMovement['keyboard']))}>
          <option value="wasd">方向键和 WASD</option>
          <option value="arrows">仅方向键</option>
          <option value="custom">自定义字母键</option>
        </select>
      </label>
      {movement.keyboard === 'custom' && <>
        <div className="scene-movement-keys">
          {movementDirections.map((direction, index) => <label key={direction} className="scene-world-field"><span>{direction}</span>
            <select aria-label={direction} value={movement.keys[index]} onChange={event => change(rebindMovementKey(movement, index, event.currentTarget.value))}>
              {Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', key => <option key={key} value={key}>{key}</option>)}
            </select>
          </label>)}
        </div>
        <p>选已占用的字母时，两个方向会互换按键。</p>
      </>}
      <label className="scene-world-field"><span>屏幕摇杆</span>
        <select aria-label="屏幕摇杆" value={movement.pointer} onChange={event => change({ ...movement, pointer: event.currentTarget.value as SceneMovement['pointer'] })}>
          <option value="auto">仅在触屏设备显示</option>
          <option value="always">总是显示，可用鼠标拖动</option>
          <option value="off">关闭</option>
        </select>
      </label>
      <label className="scene-movement-pad"><input type="checkbox" checked={movement.gamepad} onChange={event => change({ ...movement, gamepad: event.currentTarget.checked })} />手柄左摇杆和方向键</label>
      <p>本场景中跟随场景设置的对象共用这些输入。有自由探索节点时仅在探索中移动，否则手动阅读时可移动。速度设为 0 停止移动。</p>
      {scene.movement && <button type="button" className="small-button" onClick={() => change(defaultMovement)}>恢复默认控制</button>}
    </div>
  </details>;
}
