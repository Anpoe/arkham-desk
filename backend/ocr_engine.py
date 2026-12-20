"""Use the bundled Tesseract library on desktop, the CLI in server installs."""
import os
from pathlib import Path
from typing import Any

_DATA = Path(os.environ.get("ARKHAM_TESSDATA", Path(__file__).resolve().parents[1] / "tessdata"))


def probe() -> None:
    if _DATA.is_dir():
        import tesserocr

        tesserocr.tesseract_version()
    else:
        import pytesseract

        pytesseract.get_tesseract_version()


def languages() -> frozenset[str]:
    if _DATA.is_dir():
        return frozenset(path.stem for path in _DATA.glob("*.traineddata"))
    import pytesseract

    return frozenset(pytesseract.get_languages(config=""))


def recognize(image: Any, lang: str) -> str:
    if _DATA.is_dir():
        import tesserocr

        # The Windows build of libtesseract cannot open a Unicode path.
        # Desktop workers inherit the read-only service directory as cwd.
        path = "tessdata" if Path.cwd() == _DATA.parent else str(_DATA)
        return tesserocr.image_to_text(image, lang=lang, path=path)
    import pytesseract

    return pytesseract.image_to_string(image, lang=lang)
