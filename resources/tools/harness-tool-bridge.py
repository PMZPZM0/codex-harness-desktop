#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Harness 宿主能力桥垫片（12-26）。

让任意本机 CLI 智能体（QwenPaw / Claude Code / Codex CLI …）通过自己的 shell 调用
**与 Codex 引擎同一份**宿主工具库（`dispatchRpcCall` 能力网关：生图 / 记忆 / 定时任务 /
知识库 / 画布 / 图像查看 …）。CLI 内置工具照旧可用，宿主独有的能力走这条桥。

用法：
  harness-tool list                       列出宿主全部能力与参数说明
  harness-tool <工具名> '<JSON 参数>'      调用一个能力（参数省略时从 stdin 读 JSON）

环境变量（宿主在启动 CLI 子进程时注入，⛔ 不落提示词）：
  HARNESS_BRIDGE_URL     -> http://127.0.0.1:<port>/rpc?token=<token>
  HARNESS_BRIDGE_CALLER  -> 本次运行的会话/调用者标识（可空）
  HARNESS_BRIDGE_CWD     -> 本次运行的工作目录（可空）
"""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request

USAGE = """用法：
  harness-tool list                      列出宿主能力（名字 + 说明 + 参数 schema）
  harness-tool <工具名> '<JSON 参数>'     调用一个宿主能力（参数省略时读 stdin）

例：
  harness-tool memory_recall '{"query":"项目约定"}'
  harness-tool image_generate '{"prompt":"一只在追蝴蝶的橘猫"}'
"""


def _utf8_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def main(argv: list[str]) -> int:
    _utf8_stdio()
    url = os.environ.get("HARNESS_BRIDGE_URL", "").strip()
    if not url:
        sys.stderr.write("未连接到 Codex Harness 宿主（HARNESS_BRIDGE_URL 未注入）：当前环境不能调用宿主工具。\n")
        return 2
    args = sys.argv[1:]
    if not args or args[0] in ("-h", "--help", "help"):
        sys.stdout.write(USAGE)
        return 0
    name = args[0]
    if name in ("list", "--list", "ls"):
        name = "@catalog"
        payload_args: object = {}
    else:
        raw = " ".join(args[1:]).strip()
        if not raw and not sys.stdin.isatty():
            raw = sys.stdin.read().strip()
        if raw:
            try:
                payload_args = json.loads(raw)
            except Exception as exc:
                sys.stderr.write(f"参数不是合法 JSON：{exc}\n")
                return 2
            if not isinstance(payload_args, dict):
                sys.stderr.write("参数必须是 JSON 对象（如 {\"query\":\"...\"}）\n")
                return 2
        else:
            payload_args = {}
    caller = os.environ.get("HARNESS_BRIDGE_CALLER", "").strip()
    cwd = os.environ.get("HARNESS_BRIDGE_CWD", "").strip()
    body = json.dumps({"name": name, "args": payload_args, "caller": caller, "cwd": cwd}, ensure_ascii=False).encode("utf-8")
    timeout = 900
    try:
        timeout = max(1, int(os.environ.get("HARNESS_BRIDGE_TIMEOUT", "900")))
    except Exception:
        pass
    req = urllib.request.Request(url, data=body, headers={"content-type": "application/json"}, method="POST")
    try:
        # ⛔ 本地回环不走系统代理（Windows/公司代理下 urllib 默认会绕代理，直接挂到超时）。
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as exc:
        sys.stderr.write(f"宿主桥接 HTTP {exc.code}：{exc.reason}\n")
        return 1
    except Exception as exc:
        sys.stderr.write(f"宿主桥接不可用：{exc}\n")
        return 1
    if not isinstance(data, dict):
        sys.stderr.write("宿主桥接返回了无法解析的结果\n")
        return 1
    text = str(data.get("output") or "")
    if data.get("ok"):
        sys.stdout.write(text or "（已完成，没有文本产出）")
        sys.stdout.write("\n")
        return 0
    sys.stderr.write(str(data.get("error") or text or "调用失败（未知原因）"))
    sys.stderr.write("\n")
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
