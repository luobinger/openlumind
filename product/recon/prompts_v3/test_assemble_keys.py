"""Offline route regression for client message keys across v3 guide insertion."""
import asyncio
import os
import sys
from pathlib import Path
from unittest.mock import patch

import tempfile
import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "local_brain_gateway"))
import context_policy
import gateway


def test_original_keys_survive_guide_insertion():
    """相同文本不能混淆身份，插入在对话中间的指南也不能拿走工具结果的编号。"""
    messages = [
        {"role": "user", "content": "查看页面样式", "x_ide_k": 3},
        {"role": "assistant", "content": "", "x_ide_k": 0, "tool_calls": [
            {"id": "style", "type": "function", "function": {"name": "edit_file",
             "arguments": '{"path":"theme.css"}'}}]},
        {"role": "tool", "tool_call_id": "style", "content": "body {}"},
        {"role": "user", "content": "查看页面样式", "x_ide_k": 1},
    ]

    async def request():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=gateway.app),
                                     base_url="http://local") as client:
            response = await client.post("/api/ide/assemble", json={"messages": messages},
                                         headers={"x-ide-tools": "edit_file"})
            response.raise_for_status()
            return response.json()["messages"]

    with tempfile.TemporaryDirectory() as tmpdir, \
            patch.object(context_policy, "data_root", return_value=Path(tmpdir)), \
            patch.dict(os.environ, OPENLUMIND_PROMPT_GRAPH="v3", MICHAEL_UI_GUIDE="auto",
                       AUTO_KNOWLEDGE="0", DESIGN_CHANNEL="0"):
        assembled = asyncio.run(request())
    roles = [m["role"] for m in assembled]
    assert roles == ["system", "user", "assistant", "tool", "user", "user"], roles
    assert assembled[4]["content"] != messages[-1]["content"]
    keys = [m.get("x_ide_k", "absent") for m in assembled]
    assert keys == ["absent", 3, 0, 2, "absent", 1], keys


if __name__ == "__main__":
    test_original_keys_survive_guide_insertion()
    print("1/1 passed")
