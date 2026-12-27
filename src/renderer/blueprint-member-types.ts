import type { BlueprintDataType } from '../core/blueprint';

/** Author-facing labels only: stored pin types and the runtime contract stay unchanged. */
export const blueprintMemberTypes: Record<BlueprintDataType, {
  name: string;
  group: '基础值' | '对象引用' | '高级';
  description: string;
  example: string;
}> = {
  tableRow: { name: '数据行', group: '对象引用', description: '数据表和行的稳定引用。', example: '读取数据行 → 读取行字段。' },
  boolean: { name: '开关', group: '基础值', description: '只有“是”和“否”两种状态，用于条件判断。', example: '例如：是否看过开场、是否显示提示。' },
  number: { name: '数值', group: '基础值', description: '可以计算和比较的数值，也可填写小数。', example: '例如：好感度、音量、等待秒数。' },
  string: { name: '文字', group: '基础值', description: '一段文字，用于显示内容或比较文字是否相同。', example: '例如：玩家姓名、提示内容。' },
  uiTransform: { name: '界面变换', group: '基础值', description: '按需传入位置、大小、旋转等变换；未填写的维度沿用设计值。', example: '组合界面变换 → 显示确认框 · 窗口变换。' },
  list: { name: '列表', group: '高级', description: '组件传递的一组同类型数据，列表项类型由组件定义声明。', example: '组件字段 → 读取组件状态。' },
  stageObject: { name: '舞台对象引用', group: '对象引用', description: '独立小游戏中配置的角色或视觉对象，用于读取属性和播放动画。', example: '获取舞台对象 → 播放舞台对象动画。' },
  uiObject: { name: '界面对象引用', group: '对象引用', description: '本次页面实例中可寻址的对象，不是对象名称。', example: '获取界面对象 → 获取对象组件 → 设置组件属性。' },
  asset: { name: '素材引用', group: '对象引用', description: '选择工程中的素材，使用时需符合目标所需的素材种类。', example: '读取输入 → 切换背景 · 背景素材。' },
  scene: { name: '场景引用', group: '对象引用', description: '选择剧情目录中的场景／小章节，用于决定跳到哪段剧情。', example: '读取输入 → 切换场景 · 目标场景。' },
  story: { name: '剧情位置', group: '对象引用', description: '选择章节中的具体段落，改名后仍保留引用。', example: '读取场景参数 → 播放剧情。' },
  character: { name: '角色引用', group: '对象引用', description: '选择工程中定义的角色，用于指定显示哪个角色。', example: '读取输入 → 显示角色 · 角色。' },
  ui: { name: '页面引用', group: '对象引用', description: '选择界面列表中的页面，用于打开指定页面。', example: '读取输入 → 打开页面 · 页面。' },
  component: { name: '控件引用', group: '对象引用', description: '选择页面中的控件，用于读取或调整它的文字、位置等属性。', example: '读取输入 → 设置组件属性 · 界面组件。' },
  any: { name: '任意值', group: '高级', description: '暂不限定值的类型，具体用法由连接到的节点决定。', example: '需要多种类型共用同一接口时使用。' },
  exec: { name: '执行', group: '高级', description: '连接动作的执行顺序，不保存数据。', example: '例如：先显示角色，再播放音效。' },
};
