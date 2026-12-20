"""Exercise a packaged service without connecting to the user's instance."""
from http.client import HTTPConnection
from pathlib import Path
from queue import Queue
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread


def request(port, path, headers=None):
    conn = HTTPConnection("127.0.0.1", port, timeout=15)
    try:
        conn.request("GET", path, headers=headers or {})
        response = conn.getresponse()
        return response.status, response.read()
    finally:
        conn.close()


def test_service(service):
    python = service / ("python/python.exe" if sys.platform == "win32" else "python/bin/python3.12")
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    with TemporaryDirectory(prefix="ARKHAM 测试 ") as folder:
        home = Path(folder)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        cmd = [python, "-I", "-B", "-X", "utf8", "serve.py", home, str(port)]
        for attempt in range(2):
            with subprocess.Popen(cmd, cwd=service, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  creationflags=flags) as process:
                try:
                    lines = Queue()
                    Thread(target=lambda: lines.put(process.stdout.readline()), daemon=True).start()
                    assert lines.get(timeout=110).strip() == b"READY"
                    status, health = request(port, "/api/health")
                    assert status == 200 and b'"database":"ok"' in health, health
                    assert b'id="root"' in request(port, "/")[1]
                    assert request(port, "/", {"Origin": "https://example.com"})[0] == 403
                    assert request(port, "/", {"Host": "example.com"})[0] == 403
                    if attempt == 0:
                        second = subprocess.run(cmd, cwd=service, capture_output=True, timeout=15,
                                                creationflags=flags)
                        assert second.returncode and second.stdout.strip() == b"BUSY"
                finally:
                    process.stdin.close()
                    try:
                        process.wait(timeout=20)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        raise
                assert process.returncode == 0
            assert (home / "data/ARKHAM.db").is_file()
        subprocess.run([python, "-I", "-B", "-c", """
import sys, pathlib, subprocess
sys.path.insert(0, str(pathlib.Path.cwd()))
from backend.file_locks import FileLock, held_elsewhere
from backend import ocr_engine
from PIL import Image, ImageDraw, ImageFont
import pymupdf
lock = str(pathlib.Path(sys.argv[1]) / "test.lock")
with FileLock(lock):
    assert held_elsewhere(lock)
assert not held_elsewhere(lock)
assert {"chi_sim", "eng"} <= ocr_engine.languages()
ocr_engine.probe()
img = Image.new('RGB', (420, 110), 'white')
ImageDraw.Draw(img).text((20, 10), 'ARKHAM', font=ImageFont.load_default(size=68), fill='black')
text = ocr_engine.recognize(img, 'chi_sim+eng')
assert 'ARKHAM' in text.upper(), text
from imageio_ffmpeg import __file__ as imageio
ffmpeg = next((pathlib.Path(imageio).parent / 'binaries').glob('ffmpeg-*'))
subprocess.run([ffmpeg, '-version'], stdout=subprocess.DEVNULL, check=True,
               creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
""", home], cwd=service, check=True, creationflags=flags)
    print("Desktop service, isolation, restart, locks, OCR and FFmpeg passed.")


if __name__ == "__main__":
    test_service(Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else
                 Path(__file__).resolve().parent / "stage/service")
