"""PDF page inspection worker. No DB, network or model access."""

import sys
import json
import hashlib
from pathlib import Path
import pymupdf as fitz


def render(src, target, numbers):
    with fitz.open(src) as pdf:
        if not pdf.is_pdf or pdf.needs_pass:
            raise ValueError
        pages = numbers or list(range(1, len(pdf) + 1))
        if not pages or min(pages) < 1 or max(pages) > len(pdf) or len(pages) > 500:
            raise ValueError
        total = 0
        for n in pages:
            p = pdf[n - 1]
            r = p.rect
            if not r.width or not r.height:
                raise ValueError
            scale = min(4, 3600 / max(r.width, r.height))
            pix = p.get_pixmap(matrix=fitz.Matrix(scale, scale), annots=False)
            data = pix.tobytes("png")
            total += len(data)
            if total > 512 * 1024**2:
                raise ValueError
            (target / str(n)).write_bytes(data)

            def box(b):
                a = fitz.Rect(b) * p.rotation_matrix & r
                return [
                    round(v, 6)
                    for v in (
                        a.x0 / r.width,
                        a.y0 / r.height,
                        a.width / r.width,
                        a.height / r.height,
                    )
                ]

            images = p.get_image_info(xrefs=True)
            regions = [box(i["bbox"]) for i in images]
            native = []
            for i, area in zip(images[:120], regions):
                if (
                    not i.get("xref")
                    or p.rotation
                    or i["width"] * i["height"] > 12000000
                    or area[2] * area[3] < 0.005
                    or area[2] * area[3] > 0.87
                ):
                    continue
                try:
                    a, b, c, d, _, _ = i["transform"]
                    if a <= 0 or d <= 0 or b or c:
                        continue
                    img = fitz.Pixmap(pdf, i["xref"])
                    if img.n != 3:
                        continue
                    raw = img.tobytes("png")
                    total += len(raw)
                    if total > 512 * 1024**2:
                        raise ValueError
                    key = hashlib.sha256(raw).hexdigest()
                    (target / key).write_bytes(raw)
                    native.append(dict(box=area, digest=key))
                except RuntimeError:
                    continue
            blocks = [box(b[:4]) for b in p.get_text("blocks") if b[4].strip()]
            # Only keep visible stroke candidates. A stroke never proves a wall.
            drawings = p.get_drawings()
            strokes = []

            def vertex(pt):
                v = fitz.Point(pt) * p.rotation_matrix
                return [round(v.x / r.width, 6), round(v.y / r.height, 6)]

            for shape in drawings:
                if shape.get("type") not in ("s", "fs") or not shape.get("stroke_opacity", 1):
                    continue
                for op in shape.get("items", []):
                    if op[0] == "l":
                        strokes.append([vertex(op[1]), vertex(op[2])])
                    elif op[0] == "re":
                        rect = op[1]
                        pts = list(map(vertex, [rect.tl, rect.tr, rect.br, rect.bl]))
                        strokes.extend(zip(pts, pts[1:] + pts[:1]))
                    if len(strokes) >= 2048:
                        break
                if len(strokes) >= 2048:
                    break
            meta = dict(
                strokes=strokes[:2048],
                limited=len(strokes) >= 2048,
                native=native,
                page=n,
                width=pix.width,
                height=pix.height,
                rotation=p.rotation,
                text=p.get_text(sort=True).strip(),
                digest=hashlib.sha256(data).hexdigest(),
                regions=[b for b in regions if b[2] * b[3] > 0.0001][:200],
                blocks=blocks[:300],
                vectors=len(drawings),
            )
            (target / f"{n}.json").write_text(json.dumps(meta), encoding="utf8")


if __name__ == "__main__":
    render(sys.argv[1], Path(sys.argv[2]), json.loads(sys.argv[3]))
