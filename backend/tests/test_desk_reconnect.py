import asyncio
from pathlib import Path
from unittest.mock import Mock

import pytest


def test_desk_reconnect_after_unauthorized(monkeypatch, tmp_path):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "desktop"))
    import desk_mcp

    http = Mock()
    monkeypatch.setattr(desk_mcp.http.client, "HTTPConnection", http)
    response = http.return_value.getresponse.return_value
    monkeypatch.setattr(desk_mcp.desk_protocol, "ticket", lambda key: tmp_path / str(key))

    async def run():
        connection = desk_mcp.Connection()
        connection.started = connection.auto_host = True
        old = connection.token
        response.status = 403
        with pytest.raises(ValueError):
            await connection.rpc("tools/call", {})
        assert connection.started and connection.token == old
        response.status = 401
        with pytest.raises(desk_mcp.PairingExpired):
            await connection.rpc("tools/call", {"name": "arkham_stories", "arguments": {"action": "save"}})
        assert http.call_count == 2
        assert not connection.started and not connection.auto_host
        assert connection.token != old
        response.status = 200
        response.read.return_value = b'{"result":{"tools":[{"name":"arkham_start_game"}]}}'
        await connection.connect()
        assert connection.started and http.call_count == 3
        assert not list(tmp_path.iterdir())

    asyncio.run(run())
