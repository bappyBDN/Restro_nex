"""Private MCP server + internal MCP client for খবর নিন (official `mcp` Python SDK).

The server is never mounted on HTTP or stdio: each AI request opens an in-memory MCP session
(`create_connected_server_and_client_session`) *after* the verified AISecurityContext is bound, so every tool
handler inherits that context. Tool arguments cannot carry tenant/branch/user (schemas forbid extra fields), and
handlers fail closed when no context is bound.
"""
import json
from contextlib import asynccontextmanager
from datetime import timedelta

import anyio
from mcp import types
from mcp.server.lowlevel import Server
from mcp.shared.memory import create_connected_server_and_client_session

from .context import bind_context, current_context
from .tools import execute, visible_tools

OUTPUT_SCHEMA = {
    "type": "object",
    "required": ["tool", "status", "data", "retrieved_at", "source"],
    "properties": {
        "tool": {"type": "string"},
        "status": {"type": "string", "enum": ["ok", "empty", "partial", "missing", "unsupported", "denied", "invalid", "error"]},
        "metric": {"type": ["string", "null"]},
        "definition": {"type": ["string", "null"]},
        "period": {"type": ["object", "null"]},
        "data": {"type": "object"},
        "record_count": {"type": ["integer", "null"]},
        "notes": {"type": "array", "items": {"type": "string"}},
        "error": {"type": ["string", "null"]},
        "branch_scope": {"type": "string"},
        "retrieved_at": {"type": "string"},
        "source": {"type": "string", "const": "restaurant_database"},
    },
}


def _schema(spec) -> dict:
    s = spec.args.model_json_schema()
    s["additionalProperties"] = False
    s.pop("title", None)
    return s


def build_server() -> Server:
    server = Server("restonex-insights", version="1.0.0",
                    instructions="Read-only, tenant-scoped RestroNex business metrics. Values are integer paisa (৳1 = 100 paisa).")

    @server.list_tools()
    async def _list() -> list[types.Tool]:
        ctx = current_context()  # only tools this user may call are even advertised
        return [types.Tool(name=t.name, title=t.title, description=t.description, inputSchema=_schema(t), outputSchema=OUTPUT_SCHEMA,
                           annotations=types.ToolAnnotations(readOnlyHint=True, destructiveHint=False, idempotentHint=True,
                                                             openWorldHint=False))
                for t in visible_tools(ctx)]

    @server.call_tool()
    async def _call(name: str, arguments: dict) -> dict:
        ctx = current_context()

        def run():
            with bind_context(ctx):  # worker thread gets the same immutable context, nothing else
                return execute(name, arguments)
        return await anyio.to_thread.run_sync(run)

    return server


_SERVER = build_server()


class MCPClient:
    """Thin wrapper over an MCP ClientSession used by the agent orchestrator."""

    def __init__(self, session):
        self.session = session
        self.calls: list[dict] = []

    async def tools(self) -> list[types.Tool]:
        return (await self.session.list_tools()).tools

    async def call(self, name: str, arguments: dict | None) -> dict:
        res = await self.session.call_tool(name, arguments or {})
        if res.structuredContent:
            out = res.structuredContent
        else:  # SDK schema-validation failure or error result: keep it honest
            text = " ".join(c.text for c in res.content if getattr(c, "type", "") == "text")[:300]
            try:
                out = json.loads(text)
            except ValueError:
                out = {"tool": name, "status": "invalid", "data": {}, "error": text or "tool_error", "notes": [],
                       "retrieved_at": "", "source": "restaurant_database"}
        self.calls.append(out)
        return out


@asynccontextmanager
async def mcp_client(ctx):
    """Open a private in-memory MCP session bound to one verified request context."""
    with bind_context(ctx):
        async with create_connected_server_and_client_session(_SERVER, read_timeout_seconds=timedelta(seconds=30)) as session:
            yield MCPClient(session)
