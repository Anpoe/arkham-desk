"""Isolated PDF artwork extraction; run via python -I, never in the web worker."""

import hashlib
import json
import re
import sys
from pathlib import Path

import pymupdf as pdf

MAP = re.compile(
    r"地图|地圖|平面图|平面圖|布局图|示意图|区域图|城镇图|地形图|\b(?:maps?|battlemap|floor\s*plan)\b",
    re.I,
)
NPC = re.compile(r"立绘|立繪|肖像|人物|调查员|调查員|角色|\b(?:portraits?|npcs?)\b", re.I)


def extract(path, output, first, last):
    resources = []
    warnings = []
    seen = set()
    total = 0
    with pdf.open(path) as doc:
        if not doc.is_pdf or doc.needs_pass:
            raise ValueError
        last = last or len(doc)
        if not 1 <= first <= last <= len(doc) or last - first >= 300:
            return {"items": [], "warnings": ["请指定有效页码，每次最多处理 300 页。"]}
        for number in range(first, last + 1):
            try:
                page = doc[number - 1]
                text = page.get_text().strip()
                rect = page.rect
                if rect.is_empty or rect.is_infinite:
                    continue
                areas = []
                blocks = page.get_text("blocks")
                for image in page.get_image_info():
                    clip = pdf.Rect(image["bbox"]) * page.rotation_matrix & rect
                    if (
                        clip.is_empty
                        or min(clip.width, clip.height) < 40
                        or max(image["width"], image["height"]) < 200
                    ):
                        continue
                    ratio = clip.get_area() / rect.get_area()
                    if ratio < 0.009 or (ratio > 0.87 and len(text) > 350):
                        continue
                    near = " ".join(
                        b[4]
                        for b in blocks
                        if (pdf.Rect(b[:4]) * page.rotation_matrix).intersects(
                            clip + (-15, -28, 15, 28)
                        )
                    )
                    caption = near if len(text) > 300 else text
                    category = (
                        "地图"
                        if MAP.search(caption)
                        else "NPC立绘"
                        if NPC.search(caption) and clip.height >= clip.width * 0.82
                        else "CG"
                    )
                    areas.append((clip, category))
                # Keep all labels, walls and vector overlays on a dedicated map sheet.
                if len(text) < 350 and (
                    MAP.search(text)
                    or MAP.search(path.stem)
                    or (not text and not areas and len(page.get_drawings()) > 35)
                ):
                    areas = [(rect, "地图")]
                for clip, category in areas:
                    scale = min(3, 2560 / max(clip.height, clip.width))
                    pix = page.get_pixmap(
                        matrix=pdf.Matrix(scale, scale), clip=clip, alpha=False, annots=False
                    )
                    if min(pix.width, pix.height) < 80:
                        continue
                    data = pix.tobytes("png")
                    digest = hashlib.sha256(data).hexdigest()
                    if digest in seen:
                        continue
                    seen.add(digest)
                    total += len(data)
                    if len(resources) >= 120 or total > 256 * 1024**2:
                        return {
                            "items": resources,
                            "warnings": [
                                *warnings,
                                f"已达到单次处理上限，余下内容请从第 {number} 页分段处理。",
                            ],
                        }
                    (output / digest).write_bytes(data)
                    resources.append(dict(page=number, category=category, digest=digest))
            except (RuntimeError, ValueError, OverflowError):
                warnings.append(f"第 {number} 页无法提取插图。")
    return {"items": resources, "warnings": warnings}


if __name__ == "__main__":
    if sys.platform == "linux":
        import resource

        resource.setrlimit(resource.RLIMIT_AS, (1536 * 1024**2, 1536 * 1024**2))
    src, dest, start, end = sys.argv[1:]
    target = Path(dest)
    result = extract(Path(src), target, int(start), int(end))
    (target / "result.json").write_text(json.dumps(result), encoding="utf-8")
