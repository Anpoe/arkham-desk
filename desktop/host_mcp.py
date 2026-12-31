"""Local stdio transport for the same Arkham Desk MCP host. Python 3.10+."""
import http.client
import json
import os
import sys


class PairingExpired(ValueError):
    """The host rejected the bearer before dispatching the RPC."""


def forward(port, token, message):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=270 if (message.get("params") or {}).get("arguments", {}).get("action") == "visual_preflight" else 180 if (message.get("params") or {}).get("name") in ("arkham_artwork","arkham_manage") else 35)
    try:
        connection.request("POST", "/api/table/host/mcp", json.dumps(message).encode(), {
            "Content-Type": "application/json", "Accept": "application/json, text/event-stream",
            "Authorization": "Bearer " + token})
        reply = connection.getresponse()
        if reply.status == 401:
            raise PairingExpired("Connection expired")
        if not 200 <= reply.status < 300:
            raise ValueError("Connection refused")
        if "id" in message:
            return json.loads(reply.read())
    finally:
        connection.close()


def main():
    port = int(os.environ["ARKHAM_MCP_PORT"])
    token = os.environ.pop("ARKHAM_MCP_TOKEN")
    if not 1 <= port <= 65535 or not token:
        raise SystemExit("Invalid Arkham MCP settings")
    for line in sys.stdin.buffer:
        message = None
        try:
            message = json.loads(line)
            if not isinstance(message, dict):
                raise ValueError
            result = forward(port, token, message)
        except (OSError, ValueError, http.client.HTTPException):
            if isinstance(message, dict) and "id" not in message:
                continue
            result = dict(jsonrpc="2.0", id=message.get("id") if isinstance(message, dict) else None,
                          error=dict(code=-32000, message="Check Arkham Desk port and pairing"))
        if result is not None:
            print(json.dumps(result), flush=True)


if __name__ == "__main__":
    main()
