"""Build a relocatable runtime from a clean, uv-managed CPython on this OS."""
import hashlib
import os
import platform
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from urllib.request import urlopen

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
STAGE = HERE / "stage"
SERVICE = STAGE / "service"
WIN = sys.platform == "win32"


def run(*cmd, cwd=ROOT, **kwargs):
    subprocess.run(cmd, cwd=cwd, check=True, **kwargs)


def runtime():
    source = Path(subprocess.check_output(
        ["uv", "python", "find", "--managed-python", "--system", "3.12"],
        encoding="utf-8"
    ).strip()).resolve().parent
    if not WIN:
        source = source.parent
    python = SERVICE / "python"
    site = Path("Lib" if WIN else "lib/python3.12") / "site-packages"
    binary = python / ("python.exe" if WIN else "bin/python3.12")
    if python.exists():
        shutil.rmtree(python)
    def ignore(folder, names):
        # Don't redistribute packages from the builder's base Python.
        if Path(folder) == source / site:
            return names
        return set(names) & {"__pycache__", "include", "test", "tests", "idlelib", "ensurepip", "tcl"}
    shutil.copytree(source, python, symlinks=True, ignore=ignore)
    # As in the Docker build, skip the optional PyMuPDF layout/LLM stack.
    requirements = (ROOT / "backend/requirements.txt").read_text(encoding="utf-8").splitlines()
    mupdf, = [line for line in requirements if line.startswith("pymupdf==")]
    base = STAGE / "requirements.txt"
    base.write_text("\n".join(line for line in requirements if line != mupdf), encoding="utf-8")
    install = ["uv", "pip", "install", "--link-mode", "copy",
               "--python", binary, "--target", python / site]
    # Intel macOS no longer gets wheels for PyMuPDF or cryptography.
    if sys.platform == "darwin" and platform.machine() == "x86_64":
        openssl = subprocess.check_output(["brew", "--prefix", "openssl@3"], text=True).strip()
        os.environ.update(OPENSSL_DIR=openssl, OPENSSL_STATIC="1")
        # Compile against the original interpreter's headers without shipping them.
        headers = source / "include/python3.12"
        if not (headers / "Python.h").is_file():
            raise FileNotFoundError(headers / "Python.h")
        os.environ["CPATH"] = os.pathsep.join(filter(None, [str(headers), os.getenv("CPATH")]))
    else:
        install.extend(["--only-binary", ":all:"])
    run(*install, "-r", base, "tesserocr==2.13.0", "imageio-ffmpeg==0.8.2", "psutil==7.2.2",
        "segno==1.6.6")
    run(*install, "--no-deps", mupdf)
    # Console entry points contain absolute paths to the build environment.
    scripts = python / site / "bin"
    if scripts.exists():
        shutil.rmtree(scripts)
    tess = SERVICE / "tessdata"
    tess.mkdir(exist_ok=True)
    eng = STAGE / "eng.traineddata"
    if not eng.exists():
        url = "https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/4.1.0/eng.traineddata"
        with urlopen(url, timeout=90) as response:
            eng.write_bytes(response.read())
    if hashlib.sha256(eng.read_bytes()).hexdigest() != "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2":
        eng.unlink()
        raise RuntimeError("English OCR data checksum mismatch")
    shutil.copy2(eng, tess)
    shutil.copy2(ROOT / "localization/zh-CN/chi_sim.traineddata", tess)


ignore_backend = shutil.ignore_patterns(
    "tests", "scripts", "__pycache__", "*.pyc", ".env*", "*.db", "*.sqlite3", "*.log"
)


def backend_sources(target):
    shutil.copytree(ROOT / "backend", target / "backend", ignore=ignore_backend)
    for name in ("prepTools.json", "prepToolsDnd.json"):
        path = Path("frontend/src/views/table") / name
        (target / path.parent).mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / path, target / path)
    for path in (ROOT / "alembic.ini", ROOT / "VERSION", ROOT / "LICENSE", HERE / "serve.py",
                 HERE / "manager.py", HERE / "sharing.py"):
        shutil.copy2(path, target)


def sources(dist):
    for name in ["backend", "frontend"]:
        if (SERVICE / name).exists():
            shutil.rmtree(SERVICE / name)
    backend_sources(SERVICE)
    shutil.copytree(dist, SERVICE / "frontend/dist")


if __name__ == "__main__":
    SERVICE.mkdir(parents=True, exist_ok=True)
    if "--sources-only" not in sys.argv:
        runtime()
    # Isolate the build from local .env files and avoid Windows Rolldown
    # aborting when the project path contains non-ASCII characters.
    with tempfile.TemporaryDirectory(prefix="arkham-ui-") as temp:
        ui = Path(temp) / "frontend"
        shutil.copytree(ROOT / "frontend", ui, ignore=shutil.ignore_patterns(
            "node_modules", "dist", "coverage", ".env*", ".vitest"))
        npm = "npm.cmd" if WIN else "npm"
        run(npm, "ci", "--prefer-offline", "--no-audit", "--no-fund", cwd=ui)
        run(npm, "run", "build", cwd=ui, env={**os.environ, "VITE_DEFAULT_LANGUAGE": "zh-CN"})
        sources(ui / "dist")

