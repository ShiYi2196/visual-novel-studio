export type SettingsSection = 'project' | 'resources' | 'play' | 'export' | 'ai' | 'editor' | 'interface';

export const settingsTopics = [
  { section: 'project', label: '作品名称', keywords: '标题 改名 游戏名称', selector: '.settings-project-name input' },
  { section: 'project', label: '游戏版本', keywords: '作品版本 version 版本号', selector: 'input.settings-project-version' },
  { section: 'project', label: '画面宽度', keywords: '分辨率 尺寸 画面大小', selector: 'input.settings-project-width' },
  { section: 'project', label: '画面高度', keywords: '画面纵向尺寸', selector: 'input.settings-project-height' },
  { section: 'project', label: '故事入口', keywords: '主线 开始游戏 默认起点 段落', selector: '[aria-label="故事入口"]' },
  { section: 'interface', label: '全局主题与玩家设置', keywords: '全局界面 游戏皮肤 对白 字体 主题 音量 玩家初始值', selector: 'h3' },
  { section: 'interface', label: '游戏运行时常驻对象', keywords: '常驻对象 音量 音频 全屏 窗口 对白 普通参数 玩家设置', selector: '[data-project-game-runtime]' },
  { section: 'interface', label: '系统确认项与提示语', keywords: '二次确认 确认框 退出游戏 返回标题 覆盖存档 删除存档 读取存档 恢复初始设置', selector: '[data-ui-inspector-group="系统确认项与提示语"] > summary' },
  { section: 'resources', label: '素材导入方式', keywords: '复制 引用 资源管理', selector: '[aria-label="素材导入方式"]' },
  { section: 'resources', label: '项目资源文件夹', keywords: '素材位置 相对路径 目录 同步', selector: '[aria-label="项目资源文件夹"]' },
  { section: 'play', label: '试玩方式', keywords: '预览 F5 窗口 内嵌 编辑器内 独立窗口', selector: '.settings-play-mode select' },
  { section: 'play', label: '从这里开始', keywords: '试玩 预览起点 当前段落 起点', selector: '[aria-label="从这里开始"]' },
  { section: 'play', label: '测试初始状态', keywords: '试玩 参数 变量 初始值', selector: '.settings-test-states summary' },
  { section: 'export', label: '导出平台', keywords: 'Windows Android 游戏导出 打包 ZIP EXE APK AAB', selector: '.export-platforms button[aria-pressed=true]' },
  { section: 'export', label: '导出文件位置', keywords: '路径 保存位置 输出目录 文件名', selector: '.export-location-row input' },
  { section: 'export', label: '游戏图标', keywords: 'PNG 图标大小 启动图标', selector: '.settings-export-icon' },
  { section: 'export', label: '导出环境', keywords: '运行时 SDK JDK RenPy 构建工具 签名', selector: '.export-check-heading' },
  { section: 'ai', label: 'AI 服务', keywords: 'API 地址 密钥 模型 本地服务 连接设置', selector: '.ai-settings-heading h3' },
  { section: 'editor', label: '编辑器配色', keywords: '编辑器外观 风格 深色 浅色 夜间 颜色', selector: '.editor-theme-picker button[aria-pressed=true]' },
] as const satisfies readonly { section: SettingsSection; label: string; keywords: string; selector: string }[];

export type SettingsTopic = typeof settingsTopics[number];

export function findSettingsTopics(query: string): SettingsTopic[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return settingsTopics.filter(topic => {
    const searchable = `${topic.label} ${topic.keywords}`.toLocaleLowerCase();
    return terms.every(term => searchable.includes(term));
  });
}
