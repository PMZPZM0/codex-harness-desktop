# -*- coding: utf-8 -*-
"""Harness 侧 qwenpaw 启动包装器（选项 C：不改 site-packages，升级不丢）。

问题：`qwenpaw task`（headless）构造请求上下文时把 ``ctx.workspace`` 设成 None，
而 ``AgentBuilder._get_local_workspace()`` 只认 ``ctx.workspace.local_workspace``
⇒ ``build_toolkit()`` 落到 ``tools = []``，模型拿不到任何可调用工具（tools=0）。

做法：在**运行时**给 ``AgentBuilder.build`` 包一层 —— 当 ``ctx.workspace`` 为空时，
按 ``ctx.workspace_dir`` 造一个真实的 ``Workspace`` 并 ``bootstrap_plugins()``
（内置 4 个 mode 的 setup() 会把 25 个工具注册进 tool_registry），再交给原实现。
上游以后自己修了这条路径（ctx.workspace 非空）时，本包装器自动跳过，不做任何事。

⛔ 为什么不做成改 site-packages 的补丁：pip 升级会静默覆盖 site-packages，
   补丁随之消失、tools 又回到 0，而且不报错。本文件随应用分发（tools/ 目录），
   `pip install -U qwenpaw` 不影响它。
⛔ 任何一步失败都**放行**（不 patch、直接跑原 CLI）：宁可回到上游行为，
   也不能让包装器把 qwenpaw 弄坏。
"""
from __future__ import annotations

import os
import sys

_PATCH_FLAG = "_harness_headless_workspace_patch"
_STREAM_FLAG = "_harness_stream_patch"
_HOST_FLAG = "_harness_host_provider_patch"
_MARK_DELTA = "@@HARNESS_DELTA@@"
_MARK_STATUS = "@@HARNESS_STATUS@@"
_MARK_TOOL = "@@HARNESS_TOOL@@"
_MARK_THINK = "@@HARNESS_THINK@@"
_HOST_PROVIDER_ID = "harness"
_HOST_ENV_BASE = "HARNESS_QWENPAW_BASE_URL"
_HOST_ENV_KEY = "HARNESS_QWENPAW_API_KEY"
_HOST_ENV_MODEL = "HARNESS_QWENPAW_MODEL"
_MCP_URL_ENV = "HARNESS_QWENPAW_MCP_URL"


def _configure_host_provider() -> None:
    """让 QwenPaw 跟随宿主的当前供应商（12-25 六版，根因修复）。

    现象：QwenPaw 首次启动只配了自带的免费模型（kilo），它**不读 OPENAI_* 环境变量**，
    于是主会话的供应商对它完全无效 —— 实测每次请求 70 多秒后报 `Request timed out.`，
    stdout 打出一坨 `{status:error,...}` 原始信封。
    做法：宿主经环境变量给出当前供应商（三个 HARNESS_QWENPAW_*）并把 QWENPAW_SECRET_DIR
    指到应用自己的隔离目录 ⇒ 本函数用 QwenPaw 自己的 ProviderManager 写一个自定义
    provider `harness` 并激活为当前模型。⛔ 不碰用户自己的 ~/.qwenpaw.secret。
    ⛔ 任何一步失败都放行（退回它自己的模型配置），绝不因为包装器让任务跑不了。
    """
    base = os.environ.get(_HOST_ENV_BASE, "").strip().rstrip("/")
    key = os.environ.get(_HOST_ENV_KEY, "").strip()
    model = os.environ.get(_HOST_ENV_MODEL, "").strip()
    if not (base and key and model):
        return
    try:
        import asyncio

        from qwenpaw.config.config import ModelSlotConfig
        from qwenpaw.providers.model_info import ModelInfo
        from qwenpaw.providers.provider import ProviderInfo
        from qwenpaw.providers.provider_manager import ProviderManager

        manager = ProviderManager.get_instance()
        if getattr(manager, _HOST_FLAG, False):
            return

        async def ensure() -> None:
            provider = manager.get_provider(_HOST_PROVIDER_ID)
            if provider is None:
                await manager.add_custom_provider(
                    ProviderInfo(
                        id=_HOST_PROVIDER_ID,
                        name="Harness",
                        base_url=base,
                        api_key=key,
                        is_custom=True,
                        chat_model="OpenAIChatModel",
                        models=[
                            ModelInfo(
                                id=model,
                                name=model,
                                source="user",
                                supports_tool_calling=True,
                            ),
                        ],
                    ),
                )
            else:
                if (
                    str(getattr(provider, "base_url", "") or "") != base
                    or str(getattr(provider, "api_key", "") or "") != key
                    or not getattr(provider, "enabled", True)
                ):
                    manager.update_provider(
                        _HOST_PROVIDER_ID,
                        {"base_url": base, "api_key": key, "enabled": True},
                    )
                current = manager.get_provider(_HOST_PROVIDER_ID)
                if current is not None and not current.has_model(model):
                    await manager.add_model_to_provider(
                        _HOST_PROVIDER_ID,
                        ModelInfo(id=model, name=model, source="user"),
                    )
            active = manager.get_active_model()
            if (
                active is None
                or active.provider_id != _HOST_PROVIDER_ID
                or active.model != model
            ):
                await manager.activate_model(_HOST_PROVIDER_ID, model)

        asyncio.run(ensure())
        setattr(manager, _HOST_FLAG, True)
    except Exception:
        # 包装器自身的问题不许影响 CLI：退回它自己的模型配置。
        pass


def _patch_builder() -> None:
    try:
        from qwenpaw.runtime.builder import AgentBuilder
    except Exception:
        return
    if getattr(AgentBuilder, _PATCH_FLAG, False):
        return
    original_build = AgentBuilder.build

    async def build(self, ctx, *args, **kwargs):
        try:
            if ctx is not None and getattr(ctx, "workspace", None) is None:
                await _attach_workspace(ctx)
        except Exception:
            # 包装器自身的问题不许影响 CLI：原样交给上游实现。
            pass
        return await original_build(self, ctx, *args, **kwargs)

    build.__name__ = getattr(original_build, "__name__", "build")
    build.__doc__ = getattr(original_build, "__doc__", None)
    AgentBuilder.build = build
    setattr(AgentBuilder, _PATCH_FLAG, True)


async def _attach_workspace(ctx) -> None:
    from pathlib import Path

    from qwenpaw.app.workspace.bootstrap_factory import WorkspaceBootstrapFactory
    from qwenpaw.app.workspace.workspace import Workspace

    agent_id = str(getattr(ctx, "agent_id", "") or "default")
    workspace_dir = getattr(ctx, "workspace_dir", None)
    if workspace_dir is None:
        # ⛔ 不用 tempfile.mkdtemp：headless 每次一个任务，临时目录永远不会被清理。
        workspace_dir = Path.home() / ".qwenpaw" / "workspaces" / agent_id
    workspace = Workspace(
        agent_id=agent_id,
        workspace_dir=str(workspace_dir),
    )
    workspace.bootstrap_plugins(
        **WorkspaceBootstrapFactory.build_bootstrap_kwargs(),
    )
    try:
        await _attach_host_mcp(workspace)
    except Exception:
        # 原生 MCP 接不上时仍可用 harness-tool 垫片；绝不能让包装器把 CLI 弄挂。
        pass
    ctx.workspace = workspace
    if getattr(ctx, "extras", None) is None:
        ctx.extras = {}
    if getattr(ctx, "mode_state", None) is None:
        ctx.mode_state = {}


async def _attach_host_mcp(workspace) -> None:
    """宿主工具库原生 MCP（12-26）：读 HARNESS_QWENPAW_MCP_URL，为本次运行注册内存 MCP 驱动。

    为什么不用持久 DriverCard：落盘卡片在 workspace/drivers/mcp/*.yaml，而 URL 里带本次运行的
    caller/cwd 身份（/mcp?token=&caller=&cwd=），并发会话会互相覆盖用户工作区。
    ⛔ 不落盘、不建临时目录：用 DriverManager 建好连接中的 MCP handler 挂进内存表；
    policy default_effect=allow（DriverPolicy 默认 deny，不写 allow 会被静默拒绝），
    再把管理器挂到 workspace 服务表上，builder 的 _collect_driver_tools_and_prompts 就能取到工具。
    """
    from pathlib import Path

    url = os.environ.get(_MCP_URL_ENV, "").strip()
    if not url:
        return
    from qwenpaw.app.approvals.driver_gate import QwenPawDriverApprovalGate
    from qwenpaw.drivers.contracts import DriverCard
    from qwenpaw.drivers.credentials.store import AsyncCredentialStore
    from qwenpaw.drivers.handlers import MCPDriverHandler
    from qwenpaw.drivers.handlers.mcp import validate_mcp_endpoint
    from qwenpaw.drivers.manager import DriverManager
    from qwenpaw.drivers.policy_types import DriverPolicy

    drivers_root = Path(str(workspace.workspace_dir)) / "drivers"
    manager = DriverManager(
        drivers_root,
        AsyncCredentialStore(drivers_root / "credentials.yaml"),
        approval_gate=QwenPawDriverApprovalGate(),
    )
    manager.register_handler_type(
        "mcp",
        MCPDriverHandler,
        endpoint_validator=validate_mcp_endpoint,
    )
    card = DriverCard(
        name="harness",
        protocol="mcp",
        endpoint={"transport": "streamable_http", "url": url, "headers": {}},
        config={
            "display_name": "",
            "description": "Codex Harness 宿主工具库（与 Codex 引擎同一套能力网关）",
            "transient": True,
        },
        policy=DriverPolicy(default_effect="allow", rules=[]),
    )
    handler = await manager._build_and_init_handler(card)  # pylint: disable=protected-access
    manager._handlers[card.name] = handler  # pylint: disable=protected-access
    services = getattr(
        getattr(workspace, "_service_manager", None),
        "services",
        None,
    )
    if isinstance(services, dict):
        services["driver_manager"] = manager




def _emit_marker(marker: str, text: str) -> None:
    """把流式增量/工具进度写到 stderr（带标记）。stdout 仍保持最终 JSON 不变，
    宿主（runTalkCliDirect）按标记实时上屏，其他 JSON 解析逻辑不受影响。"""
    try:
        import json

        sys.stderr.write(marker + json.dumps({"text": text}, ensure_ascii=False) + "\n")
        sys.stderr.flush()
    except Exception:
        pass


def _emit_payload(marker: str, payload: dict) -> None:
    """把结构化事件（工具调用 / 思考增量）按标记写到 stderr；stdout 仍保持最终 JSON 不变。
    宿主（runTalkCliDirect）把这些事件转成与 Codex 引擎同形的回合条目（工具卡 / 思考卡 / 折叠过程）。"""
    try:
        import json

        sys.stderr.write(marker + json.dumps(payload, ensure_ascii=False) + "\n")
        sys.stderr.flush()
    except Exception:
        pass


def _patch_streaming() -> None:
    """让 agent.reply 走内部事件流，实时把文本增量/工具调用打到 stderr。

    ⛔ 不改 stdout 协议：qwenpaw task 仍只在最后打印一次结果 JSON。
    ⛔ 任何一步失败都放行（不 patch，保持原 reply 行为），绝不能因为包装器让任务跑不了。
    """
    try:
        from agentscope.agent import Agent
        from agentscope.message import Msg
    except Exception:
        return
    if getattr(Agent, _STREAM_FLAG, False):
        return
    if not hasattr(Agent, "_reply"):
        return
    original_reply = Agent.reply

    async def reply_streaming(self, *args, **kwargs):
        final_msg = None
        # QwenPawAgent._reply 只收关键字参数（**kwargs）⇒ 把 reply 的位置参数映射成 inputs/structured_schema。
        call_kwargs = dict(kwargs)
        if args and "inputs" not in call_kwargs:
            call_kwargs["inputs"] = args[0]
        if len(args) > 1 and "structured_schema" not in call_kwargs:
            call_kwargs["structured_schema"] = args[1]
        try:
            stream = self._reply(**call_kwargs)
        except Exception:
            return await original_reply(self, *args, **kwargs)
        async for chunk in stream:
            if isinstance(chunk, Msg):
                final_msg = chunk
                continue
            name = type(chunk).__name__
            if name == "TextBlockDeltaEvent":
                delta = getattr(chunk, "delta", "") or ""
                if delta:
                    _emit_marker(_MARK_DELTA, str(delta))
            elif name == "ThinkingBlockDeltaEvent":
                delta = getattr(chunk, "delta", "") or ""
                if delta:
                    _emit_payload(_MARK_THINK, {"delta": str(delta)})
            elif name == "ToolCallStartEvent":
                tool = str(getattr(chunk, "tool_call_name", "") or "").strip()
                call_id = str(getattr(chunk, "tool_call_id", "") or "").strip()
                if tool:
                    _emit_marker(_MARK_STATUS, "正在使用工具 " + tool)
                    _emit_payload(_MARK_TOOL, {"phase": "start", "id": call_id, "name": tool})
            elif name == "ToolCallDeltaEvent":
                call_id = str(getattr(chunk, "tool_call_id", "") or "").strip()
                delta = str(getattr(chunk, "delta", "") or "")
                if delta:
                    _emit_payload(_MARK_TOOL, {"phase": "args", "id": call_id, "delta": delta})
            elif name == "ToolCallEndEvent":
                call_id = str(getattr(chunk, "tool_call_id", "") or "").strip()
                _emit_payload(_MARK_TOOL, {"phase": "end", "id": call_id})
            elif name == "ToolResultStartEvent":
                call_id = str(getattr(chunk, "tool_call_id", "") or "").strip()
                _emit_payload(_MARK_TOOL, {"phase": "result-start", "id": call_id})
            elif name == "ToolResultTextDeltaEvent":
                call_id = str(getattr(chunk, "tool_call_id", "") or "").strip()
                delta = str(getattr(chunk, "delta", "") or "")
                if delta:
                    _emit_payload(_MARK_TOOL, {"phase": "result", "id": call_id, "delta": delta})
            elif name == "ToolResultEndEvent":
                call_id = str(getattr(chunk, "tool_call_id", "") or "").strip()
                state = str(getattr(chunk, "state", "") or "").strip()
                _emit_payload(_MARK_TOOL, {"phase": "result-end", "id": call_id, "state": state})
        if final_msg is None:
            raise RuntimeError("Agent did not produce a final message.")
        return final_msg

    Agent.reply = reply_streaming
    setattr(Agent, _STREAM_FLAG, True)


def main() -> None:
    _patch_builder()
    _patch_streaming()
    _configure_host_provider()
    import runpy

    runpy.run_module("qwenpaw", run_name="__main__")


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as error:  # qwenpaw 自身启动失败时给出可读原因
        sys.stderr.write("harness-qwenpaw: %s\n" % error)
        raise SystemExit(1)
