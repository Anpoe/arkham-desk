"""Build the optional feature index alongside the localized 5etools packs."""
import json
import sys
from pathlib import Path

from import_5etools import entry_id, read

data = Path(sys.argv[1])
rows = read(data / "optionalfeatures.json")["optionalfeature"]
index = {entry_id("optionalfeature", row): row["featureType"] for row in rows}
Path(sys.argv[2]).write_text(
    "{\n" + ",\n".join(f'  "{key}": {json.dumps(index[key])}' for key in sorted(index)) + "\n}\n",
    encoding="utf-8",
)
