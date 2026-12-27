# 叙事工坊 v0.8.2-alpha.1

这是 `godot` 分支的首个源码预发布，供开发者复现引擎迁移后的编辑器、测试现有功能和跟踪后续改动。GitHub 提供源码 ZIP 和 tar.gz。需要 Windows 安装包或便携版可下载 [v0.8.1 正式版](https://github.com/ShiYi2196/visual-novel-studio/releases/tag/v0.8.1)。

## 本版变化

- 试玩和 Windows x64、Web、Android APK 游戏导出共用 Godot 4.8 标准版播放器。
- 支持在编辑器内嵌窗口或独立窗口试玩，从指定台词起播，并在调试时查看变量和定位剧情。
- 场景编辑支持父子对象、碰撞、移动和触发区。页面与剧情演出支持动态布局、文字动画和多轨时间轴。

## 从源码运行

在 Windows x64 上准备 Node.js 22.12 或更新版本、pnpm 11.25.0 和 Godot 4.8 标准版。按照[开发与构建说明](https://github.com/ShiYi2196/visual-novel-studio/blob/v0.8.2-alpha.1/docs/repository-layout.md#开发与构建)设置 Godot 路径，在源码根目录依次运行 `corepack pnpm install --frozen-lockfile` 和 `corepack pnpm dev`。游戏导出还需准备对应平台的模板。

## 已知限制

- 页面打开、关闭和状态恢复相关的自动化回归仍有失败。编辑画布与 Godot 试玩之间的显示差异仍在处理。
- Android 导出仍待真机验证。
- 旧版 `.rpy` 导入和执行已停用。请在作品副本上验证旧工程，保留原始工程和素材。
