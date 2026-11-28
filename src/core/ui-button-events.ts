export const uiButtonEvents = {
 hover: { name: '悬停时', unreal: 'OnHovered', description: '鼠标进入按钮范围时触发一次。' },
 unhover: { name: '移出时', unreal: 'OnUnhovered', description: '鼠标离开按钮范围时触发一次。' },
 press: { name: '按下时', unreal: 'OnPressed', description: '按下立即触发一次，适合按压反馈；不会在按住期间反复触发。' },
 release: { name: '松开时', unreal: 'OnReleased', description: '在本按钮按下后松开时触发，即使鼠标已移到按钮外。' },
} as const;
export const uiClickEventDescription = '在按钮内按下并松开，或用键盘确认时触发；拖到外面松开不算点击。';
export type UiButtonEvent = keyof typeof uiButtonEvents;
export const isUiButtonEvent = (value: string): value is UiButtonEvent => Object.hasOwn(uiButtonEvents,value);
