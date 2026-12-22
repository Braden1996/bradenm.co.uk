"""Apply lossless WOFF2 table transforms without changing the decoded font."""

import argparse
from copy import copy
from io import BytesIO
from pathlib import Path

from fontTools.ttLib import TTFont


def decoded_tables(data: bytes) -> dict[str, bytes]:
    font = TTFont(BytesIO(data), recalcTimestamp=False)
    tables = {tag: font.reader[tag] for tag in font.reader.keys()}
    # Repacking changes the container checksum, not the font's drawing or layout.
    head = tables["head"]
    tables["head"] = head[:8] + bytes(4) + head[12:]
    return tables


def optimize(path: Path) -> None:
    original = path.read_bytes()
    font = TTFont(BytesIO(original), recalcTimestamp=False)
    if font.flavor != "woff2":
        raise ValueError(f"Expected WOFF2 font: {path}")

    # The optional horizontal-metrics transform reuses glyph bounding boxes
    # instead of storing the same left side bearings twice. FontTools enables
    # the outline transform by default, but does not enable this one.
    font.flavorData = copy(font.flavorData)
    font.flavorData.transformedTables = font.flavorData.transformedTables | {"hmtx"}
    # Keep output deterministic even if optional Python packages are installed.
    font.cfg["fontTools.ttLib.tables.otBase:USE_HARFBUZZ_REPACKER"] = False
    output = BytesIO()
    font.save(output)
    candidate = output.getvalue()

    # Verify every decoded table, including outlines, hints, character maps,
    # variation axes, glyph substitutions and positioning. A smaller file is
    # never accepted merely because its visible sample happens to look right.
    if decoded_tables(original) != decoded_tables(candidate):
        raise ValueError(f"WOFF2 transform changed decoded font tables: {path}")

    if len(candidate) < len(original):
        path.write_bytes(candidate)
    print(f"{path.name}: {len(original):,} -> {path.stat().st_size:,} bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fonts", type=Path, nargs="+")
    for font_path in parser.parse_args().fonts:
        optimize(font_path)
