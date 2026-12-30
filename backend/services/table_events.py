"""Cross-device invalidations only. Each client re-reads its authenticated snapshot."""
import asyncio
from threading import Lock

_lock = Lock()
_watchers = {}


def notify(key):
    with _lock:
        targets = list(_watchers.get(key, ()))
    for loop, event in targets:
        try:
            loop.call_soon_threadsafe(event.set)
        except RuntimeError:
            pass  # The desktop service is closing.


async def stream(key):
    loop, event = asyncio.get_running_loop(), asyncio.Event()
    watcher = loop, event
    with _lock:
        _watchers.setdefault(key, set()).add(watcher)
    try:
        # Periodic renewal checks the login again, even on an idle table.
        deadline = loop.time() + 55
        yield b": online\n\n"
        while loop.time() < deadline:
            try:
                await asyncio.wait_for(event.wait(), 12)
            except TimeoutError:
                yield b": keepalive\n\n"
            else:
                event.clear()
                yield b"data: changed\n\n"
    finally:
        with _lock:
            _watchers[key].discard(watcher)
            if not _watchers[key]:
                del _watchers[key]
