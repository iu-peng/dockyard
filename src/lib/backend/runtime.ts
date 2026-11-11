/** 运行在 Tauri 容器内为真；浏览器原型下为假，页面据此降级为演示数据。 */
export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
