"""Package a prepared service on its native OS. No publishing or user data."""
import json
import os
from pathlib import Path
import platform
import subprocess
import shutil
import sys
import time
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_DEFLATED

from prepare import HERE, ROOT, SERVICE, STAGE, WIN, run
from smoke import test_service

TARGET = HERE / "target/release"
OUTPUT = HERE / "out"
VERSION = (ROOT / "VERSION").read_text().strip()


def native_check():
    run("cargo", "build", "--locked", "--release", "--features", "smoke", cwd=HERE)
    binary = TARGET / ("ARKHAM.exe" if WIN else "ARKHAM")
    # resource_dir on macOS is ../Resources relative to the bundle executable.
    with TemporaryDirectory(prefix="arkham-test-") as temp:
        home = Path(temp) / "profile"
        if not WIN:
            # macOS /var is a symlink. Tauri rejects symlinks in the executable path.
            contents = Path(temp).resolve(strict=True) / "ARKHAM.app/Contents"
            (contents / "MacOS").mkdir(parents=True)
            (contents / "Resources").mkdir()
            (contents / "Resources/service").symlink_to(SERVICE, target_is_directory=True)
            binary = Path(shutil.copy2(binary, contents / "MacOS"))
        try:
            run(binary, cwd=STAGE, timeout=150, env={**os.environ, "ARKHAM_TEST_HOME": str(home)},
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except subprocess.SubprocessError:
            for log in home.glob("*.log"):
                print(log.name, log.read_text(errors="replace")[-3000:], file=sys.stderr)
            raise
        if not (home / "data/ARKHAM.db").is_file():
            raise RuntimeError("The native smoke test did not launch its own service")


def windows():
    installer = TARGET / "bundle/nsis" / f"ARKHAM_{VERSION}_x64-setup.exe"
    shutil.copy2(installer, OUTPUT / f"ARKHAM-{VERSION}-Windows-x64-Setup.exe")
    dest = OUTPUT / f"ARKHAM-{VERSION}-Windows-x64-Portable.zip"
    with ZipFile(dest, "w", compression=ZIP_DEFLATED, compresslevel=6) as archive:
        archive.write(TARGET / "ARKHAM.exe", "ARKHAM/ARKHAM.exe")
        archive.writestr("ARKHAM/portable.flag", "")
        for path in sorted(SERVICE.rglob("*")):
            if path.is_file():
                archive.write(path, "ARKHAM/service/" + path.relative_to(SERVICE).as_posix())
    with ZipFile(dest) as archive:
        if archive.testzip() is not None:
            raise RuntimeError("Portable archive failed CRC verification")


def mac():
    name = f"ARKHAM-{VERSION}-macOS-{platform.machine()}"
    app = TARGET / "bundle/macos/ARKHAM.app"
    service = app / "Contents/Resources/service"
    # Preserve executable modes and relative symlinks in standalone CPython.
    shutil.copytree(SERVICE, service, symlinks=True)
    run("codesign", "--force", "--deep", "--sign", "-", app)
    run("codesign", "--verify", "--strict", "--deep", app)
    test_service(service)
    run("ditto", "-c", "-k", "--keepParent", app, OUTPUT / f"{name}.zip")
    with TemporaryDirectory() as temp:
        folder = Path(temp)
        run("ditto", app, folder / "ARKHAM.app")
        (folder / "Applications").symlink_to("/Applications", target_is_directory=True)
        image = OUTPUT / f"{name}.dmg"
        for attempt in range(4):
            try:
                run("hdiutil", "create", "-ov", "-volname", "ARKHAM", "-srcfolder", folder,
                    "-format", "UDZO", image, stderr=subprocess.PIPE, text=True)
                break
            except subprocess.CalledProcessError as error:
                print(error.stderr, file=sys.stderr)
                if "Resource busy" not in error.stderr or attempt == 3:
                    raise
                time.sleep(5 * (attempt + 1))
        run("hdiutil", "verify", image)


if __name__ == "__main__":
    if sys.platform not in ("darwin", "win32"):
        raise SystemExit("Build on Windows or macOS.")
    if json.loads((HERE / "tauri.conf.json").read_text())["version"] != VERSION:
        raise SystemExit("Align VERSION and tauri.conf.json before building.")
    OUTPUT.mkdir(exist_ok=True)
    if "--collect-only" not in sys.argv:
        test_service(SERVICE)
        native_check()
        run("npx.cmd" if WIN else "npx", "--yes", "@tauri-apps/cli@2.13.1", "build",
            "--ci", "-b", "nsis" if WIN else "app", "--", "--locked", cwd=HERE)
    windows() if WIN else mac()

