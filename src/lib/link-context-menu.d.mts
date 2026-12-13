/** 链接右键菜单事件箱（.mjs）的类型声明。 */
export type LinkContextMenuRequest = { x: number; y: number; href: string; text?: string; at?: number };
export declare function openLinkContextMenu(menu: LinkContextMenuRequest): void;
export declare function closeLinkContextMenu(): void;
export declare function getLinkContextMenu(): LinkContextMenuRequest | null;
export declare function subscribeLinkContextMenu(fn: (menu: LinkContextMenuRequest | null) => void): () => void;
