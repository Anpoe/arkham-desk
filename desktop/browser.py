"""Forward existing Windows shortcuts to the single ARKHAM panel."""
from pathlib import Path
import subprocess
import sys

panel = Path(__file__).resolve().parent / "stage/panel/ARKHAM.exe"
args = ["--background"]
if "--stop" in sys.argv:
    args.append("--stop")
elif "--check" not in sys.argv:
    args.append("--open")
subprocess.Popen([panel, *args], creationflags=subprocess.CREATE_NO_WINDOW)
