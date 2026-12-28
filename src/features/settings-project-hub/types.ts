/** 项目协同设置页的共享类型（IPC 返回在生成物里是 unknown，这里统一收窄）。 */
import type { ProjectHubSnapshot } from "../../lib/project-hub.mjs";

export type OpResult = {
  ok: boolean;
  error?: string;
  state?: ProjectHubSnapshot;
  result?: Record<string, unknown>;
};

export type RunAction = (promise: Promise<unknown>, okMessage?: string) => Promise<OpResult>;

export type PanelProps = {
  snapshot: ProjectHubSnapshot;
  projectId: string;
  run: RunAction;
  busy: string;
  openAppConfirm?: (title: string, message: string, confirmLabel?: string) => Promise<boolean>;
};
