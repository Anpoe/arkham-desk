"""Offline sharing checks. Run with the prepared service's Python interpreter."""

import asyncio
import io
import ipaddress
import json
import unittest
from unittest.mock import AsyncMock, patch

import httpx
from starlette.responses import JSONResponse

from sharing import Listener, Sharing, monitor_cloud


async def echo(scope, receive, send):
    if scope["path"] == "/play":
        return await JSONResponse([scope.get("arkham.play"), bool(scope.get("arkham.local"))])(scope, receive, send)
    await JSONResponse([scope["scheme"], scope["client"][0]])(scope, receive, send)


class SharingTests(unittest.IsolatedAsyncioTestCase):
    async def test_lan(self):
        listener = Listener(echo, ipaddress.ip_network("192.168.2.0/24"))
        listener.url = "http://192.168.2.2:19481"
        listener.ready = True
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=listener, client=("192.168.2.4", 8000)),
            base_url=listener.url,
        ) as client:
            self.assertEqual((await client.post("/play", headers={"Origin": listener.url})).json(), [True, False])
            self.assertEqual((await client.post("/play")).json(), [False, False])
            response = await client.get("/", headers={"X-Forwarded-For": "192.168.2.8"})
            self.assertEqual(response.json(), ["http", "192.168.2.4"])
            self.assertEqual((await client.post("/api/auth/setup")).status_code, 403)
            for headers in ({"Origin": "https://example.com"}, {"Host": "127.0.0.1:19481"}):
                self.assertEqual((await client.get("/", headers=headers)).status_code, 403)
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=listener, client=("192.168.3.4", 8000)),
            base_url=listener.url,
        ) as client:
            self.assertEqual((await client.get("/")).status_code, 403)

    async def test_cloud(self):
        listener = Listener(echo)
        listener.url = "https://example.trycloudflare.com"
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=listener),
            base_url="http://127.0.0.1",
            headers={"Host": "example.trycloudflare.com", "Origin": listener.url,
                     "X-Forwarded-Proto": "https", "CF-Connecting-IP": "203.0.113.1"},
        ) as client:
            self.assertEqual((await client.get("/")).status_code, 403)
            self.assertEqual((await client.get(listener.probe)).text, listener.probe)
            listener.ready = True
            self.assertEqual((await client.get("/")).json(), ["https", "203.0.113.1"])
            self.assertEqual((await client.post("/play")).json(), [True, False])
            for headers in ({"Host": "another.trycloudflare.com"}, {"X-Forwarded-Proto": "http"},
                            {"Origin": "https://another.trycloudflare.com"}):
                self.assertEqual((await client.get("/", headers=headers)).status_code, 403)

    async def test_url_before_verification_and_recovery_after_local_failure(self):
        listener = Listener(echo)
        stream = asyncio.StreamReader()
        url = "https://example.trycloudflare.com"
        events = asyncio.Queue()
        stream.feed_data(f"| {url} |\n".encode())
        proc = type("Process", (), {"stdout": stream})()

        def report(phase, address):
            events.put_nowait((phase, address))

        async def expect(phase):
            self.assertEqual(await asyncio.wait_for(events.get(), 2), (phase, url))

        with patch("sharing.httpx.AsyncClient.get", new_callable=AsyncMock) as get, patch(
            "sharing.asyncio.sleep", new_callable=AsyncMock
        ):
            get.side_effect = [httpx.ConnectError("TLS handshake failed")] * 4 + [
                httpx.Response(200, text=listener.probe)
            ]
            task = asyncio.create_task(monitor_cloud(proc, listener, report))
            try:
                await expect("assigned")
                self.assertFalse(listener.ready)
                stream.feed_data(b"Registered tunnel connection\n")
                await expect("checking")
                await expect("unverified")
                self.assertTrue(listener.ready)
                await expect("active")
                self.assertFalse(task.done())
            finally:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)

    async def test_cancel_and_shutdown(self):
        output = io.StringIO()
        shares = Sharing(None, None, None, 0, output)
        started = asyncio.Event()

        async def run(server, app, home, report):
            report("active", "https://example.trycloudflare.com")
            started.set()
            await asyncio.Future()

        with patch("sharing.run_cloud", run):
            shares.command("cloud")
            shares.command("stop-cloud")
            await shares.close()
            shares.command("cloud")
            shares.command("cloud")
            await asyncio.wait_for(started.wait(), 1)
            await shares.close()
        states = [json.loads(line)["cloud"] for line in output.getvalue().splitlines()]
        self.assertEqual([s["phase"] for s in states], ["off", "active", "off"])
        self.assertTrue(states[1]["qr"])


if __name__ == "__main__":
    unittest.main()
