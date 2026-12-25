/**
 * agent-presets-ipc —— 「智能体管理 / 新建智能体」域（12-26）
 *
 * 域：agentpresets(3)
 * 通道：agentpresets:list / save / remove
 *
 * 数据落盘与校验在主进程 `electron/agent-presets.ts`（一份真相源），渲染层三处消费：
 *   · 主界面智能体切换器（下拉框「我的智能体」+「新建智能体」入口）；
 *   · 设置页「专家/专家团 → 智能体管理」；
 *   · 专家选择区域（composer `+ → 专家` 子面板）。
 * ⛔ 不在这里做校验：只转发给主进程函数（校验口径唯一在 `src/lib/agent-presets.mjs`）。
 */
import { defineFeature } from "../context";
import type { IpcHost } from "../ipc-host";
import { listAgentPresets, removeAgentPreset, saveAgentPreset } from "../agent-presets";

const AGENT_PRESETS_CHANNELS = ["agentpresets:list", "agentpresets:save", "agentpresets:remove"];

export const agentPresetsFeature = defineFeature<null>({
  id: "agentpresets",
  inject: ["ipc"],
  setup: (ctx) => {
    const ipcHost = ctx.get<IpcHost>("ipc");
    if (!ipcHost) throw new Error("agentpresets: 缺少 ipc 服务（宿主未提供）");

    ipcHost.handle("agentpresets:list", async () => listAgentPresets());
    ipcHost.handle("agentpresets:save", async (_event, input?: Record<string, unknown>) => saveAgentPreset(input ?? {}));
    ipcHost.handle("agentpresets:remove", async (_event, id?: string) => removeAgentPreset(String(id ?? "")));

    ctx.effect(() => {
      for (const channel of AGENT_PRESETS_CHANNELS) ipcHost.removeHandler(channel);
    });
  },
});
