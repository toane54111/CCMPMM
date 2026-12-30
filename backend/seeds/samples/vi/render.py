"""Rebuild the four bundled samples with Python + ReportLab (not needed at app startup)."""
import json
import os
import re
from pathlib import Path

from reportlab.lib.colors import HexColor
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

HERE = Path(__file__).resolve().parent
FONTS = Path(os.getenv("SMARTLIB_FONTS", "C:/Windows/Fonts"))
for name, filename in [("Body", "calibri.ttf"), ("Bold", "calibrib.ttf"), ("Title", "cambriab.ttf")]:
    pdfmetrics.registerFont(TTFont(name, str(FONTS / filename)))

WIDTH, HEIGHT, M = 480, 628, 42
TEXT = WIDTH - 2 * M
INK, GRAY = "#142740", "#475c73"
COLORS = ["#1c5896", "#006c61", "#794093", "#a44120"]


def wrap(text, font, size):
    lines, line = [], ""
    for word in text.split():
        candidate = (line + " " + word).strip()
        if pdfmetrics.stringWidth(candidate, font, size) > TEXT:
            assert line, word
            lines.append(line)
            line = word
        else:
            line = candidate
    return lines + [line]


def render(spec, index):
    accent = COLORS[index]
    c = canvas.Canvas(str(HERE / spec["key"]), pagesize=(WIDTH, HEIGHT), invariant=True)
    c.setTitle(spec["title"])
    c.setAuthor(", ".join(spec["authors"]))
    c.setSubject(spec["category"])
    if index == 0:
        c.addPageLabel(0, "ROMAN_LOWER", 1)
        c.addPageLabel(6, "ARABIC", 1)
    chapter = 0
    for number, page in enumerate(spec["pages"], 1):
        heading = page["heading"]
        cover = index == 0 and number == 1
        if re.match(r"Chương \d+\.", heading):
            chapter += 1
            key = f"chapter-{chapter}"
            c.bookmarkPage(key)
            c.addOutlineEntry(heading, key)
        c.setFillColor(HexColor(accent))
        c.rect(M, HEIGHT-37, 4, 12, fill=1, stroke=0)
        c.rect(M+6, HEIGHT-37, 4, 16, fill=1, stroke=0)
        c.setFont("Bold", 10)
        c.drawString(M+17, HEIGHT-37, "SMARTLIB    /    " + spec["shortTitle"].upper())
        c.setStrokeColor(HexColor("#c5d3e2"))
        c.setLineWidth(0.7)
        for y in [HEIGHT-51, 42]:
            c.line(M, y, WIDTH-M, y)
        c.setFillColor(HexColor(GRAY))
        c.setFont("Bold", 11)
        c.drawRightString(WIDTH-M, 25, "Trang " + page["footerLabel"])
        # Chapter progress ticks stay out of the text index.
        for j in range(3):
            c.setFillColor(HexColor(accent if j < chapter else "#cfdae6"))
            c.rect(M + 18*j, 28, 14, 2.5, fill=1, stroke=0)

        y = HEIGHT - 93
        if cover:
            # Stylized circuit traces and pins on the title page.
            c.setStrokeColor(HexColor(accent))
            c.setLineWidth(1.6)
            for i in range(7):
                x = M + i*24
                h = [48, 82, 62, 102, 76, 54, 86][i]
                c.line(x, y-98, x, y+h-98)
                c.line(x, y+h-98, x+14, y+h-84)
                c.circle(x+16, y+h-82, 2.6)
            y -= 156
        tsize = 33 if cover else 24
        c.setFont("Title", tsize)
        c.setFillColor(HexColor(INK))
        for line in wrap(heading, "Title", tsize):
            c.drawString(M, y, line)
            y -= tsize * 1.16
        c.setFillColor(HexColor(accent))
        if page.get("subheading"):
            c.setFont("Bold", 14)
            for line in wrap(page["subheading"], "Bold", 14):
                c.drawString(M, y, line)
                y -= 18
        else:
            c.rect(M, y+5, 36, 3, fill=1, stroke=0)
        y -= 12
        # Do not let a paragraph flow onto a different physical page.
        for size in [15.5, 15, 14.5, 14, 13.5, 13, 12.5, 12]:
            leading = size * 1.36
            paragraphs = [wrap(p, "Body", size) for p in page["paragraphs"]]
            if y - sum(len(lines)*leading + 11 for lines in paragraphs) + leading+11 > 60:
                break
        else:
            raise ValueError((spec["key"], number, "page overflow"))
        c.setFillColor(HexColor(INK))
        c.setFont("Body", size)
        for lines in paragraphs:
            for line in lines:
                assert pdfmetrics.stringWidth(line, "Body", size) <= TEXT
                c.drawString(M, y, line)
                y -= leading
            y -= 11
        print(spec["key"], number, size, round(y+leading+11))
        c.showPage()
    assert chapter == 3
    c.save()


if __name__ == "__main__":
    for idx, book in enumerate(json.loads((HERE / "textbooks.json").read_text(encoding="utf-8"))):
        render(book, idx)
