"""Validate the tagged source and publish only a complete desktop release."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tomllib


def run(*args):
    return subprocess.check_output(args, encoding="utf-8").strip()


def check(tag):
    version = Path("VERSION").read_text().strip()
    cargo = tomllib.loads(Path("desktop/Cargo.toml").read_text())["package"]
    locked, = (p for p in tomllib.loads(Path("desktop/Cargo.lock").read_text())["package"]
               if p["name"] == cargo["name"])
    tauri = json.loads(Path("desktop/tauri.conf.json").read_text())["version"]
    if not (re.fullmatch(r"v\d+\.\d+\.\d+", tag) and tag == "v" + version
            and version == cargo["version"] == locked["version"] == tauri):
        raise SystemExit("Tag and application versions must match")
    return version


def prepare(version, folder):
    prefix = f"ARKHAM-{version}-"
    files = [folder / (prefix + name) for name in (
        "Windows-x64-Setup.exe", "Windows-x64-Portable.zip",
        "macOS-arm64.dmg", "macOS-arm64.zip",
        "macOS-x86_64.dmg", "macOS-x86_64.zip",
    )]
    hashes = {}
    for file in files:
        if not file.is_file() or not file.stat().st_size:
            raise SystemExit(f"Missing or empty package: {file}")
        with file.open("rb") as stream:
            hashes[file.name] = hashlib.file_digest(stream, "sha256").hexdigest()
    sums = folder / "SHA256SUMS.txt"
    sums.write_text("".join(f"{digest}  {name}\n" for name, digest in hashes.items()))
    hashes[sums.name] = hashlib.sha256(sums.read_bytes()).hexdigest()
    return files + [sums], hashes


def publish(tag, version):
    files, hashes = prepare(version, Path("packages"))
    base = f"{os.environ['GITHUB_SERVER_URL']}/{os.environ['GITHUB_REPOSITORY']}/releases/download/{tag}"
    changes = run("git", "for-each-ref", "--format=%(contents)", "refs/tags/" + tag)
    notes = Path("release-notes.md")
    links = [f"- [{label}]({base}/{file.name})" for label, file in zip(
        ["Windows x64 安装版", "Windows x64 便携版", "Mac Apple Silicon",
         "Mac Intel", "SHA-256 校验值"], [files[i] for i in (0, 1, 2, 4, 6)])]
    notes.write_text("## 下载\n\n" + "\n".join(links) +
                     "\n\n便携版请完整解压后运行 ARKHAM.exe，升级前请备份 profile。"
                     "Windows 版未签名，Mac 版未经公证。\n\n## 本次更新\n\n" +
                     (changes or "桌面版更新 " + tag), encoding="utf-8")
    title = "Arkham Desk " + tag
    if subprocess.run(["gh", "release", "view", tag], stdout=subprocess.DEVNULL).returncode:
        run("gh", "release", "create", tag, "--verify-tag", "--draft",
            "--title", title, "--notes-file", str(notes))
    if run("gh", "release", "view", tag, "--json", "isDraft", "--jq", ".isDraft") != "true":
        raise SystemExit("Refusing to replace a public release")
    run("gh", "release", "upload", tag, *files, "--clobber")
    assets = json.loads(run("gh", "release", "view", tag, "--json", "assets"))["assets"]
    actual = {a["name"]: a["digest"] for a in assets if a["state"] == "uploaded"}
    if len(assets) != len(hashes) or actual != {k: "sha256:" + v for k, v in hashes.items()}:
        raise SystemExit("Remote assets differ from local packages, keeping draft")
    print(run("gh", "release", "edit", tag, "--draft=false", "--latest",
              "--title", title, "--notes-file", str(notes)))


if __name__ == "__main__":
    ref = os.environ["GITHUB_REF_NAME"]
    current = check(ref)
    if sys.argv[1] == "publish":
        publish(ref, current)
