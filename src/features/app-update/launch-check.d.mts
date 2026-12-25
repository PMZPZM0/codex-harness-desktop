/** 启动版本检查（12-25）类型声明 */
export type BrandUpdateState = {
  currentVersion: string;
  hasUpdate: boolean;
  latestVersion: string;
  phase: string;
  checked: boolean;
};
export declare function getBrandUpdateState(): BrandUpdateState;
export declare function subscribeBrandUpdate(fn: () => void): () => void;
export declare function ensureLaunchUpdateCheck(): void;
export declare function _resetLaunchUpdateCheckForTest(): void;
