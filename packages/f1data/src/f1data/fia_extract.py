"""Structured tables from downloaded FIA documents (see fia.py).

Parsers, one per document type; each row keeps its provenance (file, SHA-256,
document number, publication time, page):

  pu_usage          "PU elements used per driver up to now": cumulative count per
                    driver and power-unit element (ICE, TC, MGU-H, MGU-K, ES, CE, EX).
  rnc_usage         "RNCs used per driver up to now": gearbox case/cassette and
                    driveline counts.
  car_updates       "Car Presentation Submissions": one row per declared upgrade
                    (team, component, primary reason, geometry change, description).
  tyre_nominations  "Pirelli Preview": the three nominated slick compounds (C1-C6)
                    and minimum starting pressures front/rear.
  entry_lists       "Entry List": one row per driver, the race drivers of each car
                    (role "race") and the extra drivers allowed in first practice
                    (role "practice"), with name, nationality and team as printed.
                    Car numbers carry footnote markers in the text layer (car 19 with
                    footnote 1 reads "191"), so drivers are identified by name.
  starting_grids    "Provisional / Final Starting Grid" of a race (sprint grids are
                    left out): one row per grid slot, in grid order, with the grid
                    penalties already applied, then the pit-lane starters and the
                    cars the notes list as withdrawn (status grid / pit_lane /
                    withdrawn); 2019 grids (and a few later ones) are images without
                    a text layer: their approved manual readings come from
                    config/fia-corrections.json (method "manual"; parsed rows are
                    "parsed" and a reading never replaces them), otherwise reported.
  grid_penalties    stewards' decisions whose Decision imposes a grid penalty or a
                    pit-lane start: the car, the session, a drop of N places, the
                    back of the grid or the pit lane, and the decision's wording
                    (which says where it is served); also a decision that only
                    cancels an earlier one (cancellation true, no penalty), so the
                    cancelled penalty does not stay in force.
  grid_penalty_reasons  for each of those penalties: whose it is, the car's (parts,
                    settings, work on the car) or the driver's (an offence), and the
                    fact the stewards state.
  collision_decisions  stewards' decisions about cars that touched or a driver forced
                    off: the car the decision is about, the other cars it names, the
                    session, whether the cars collided, and whether the stewards blamed
                    nobody (cleared).

The PDFs are text-based (not scans). Layout-dependent parsers check what they
read (row counts, value ranges) and report problems instead of guessing; a
document that fails a check is listed in tables/extract-problems.json, with the names of
the tables the run looked for: one without a file had no row.
"""

import json
import re

import pandas as pd
import pdfplumber

from .paths import CONFIG_DIR
from .storage import atomic_json, utcnow, write_table

# ---------------------------------------------------------------- usage tables

# number, optional name (words not starting with a digit), counts. The name is
# empty when team and driver wrap above and below the numbers (2019 sheets).
USAGE_ROW = re.compile(r"^(\d{1,2})((?:\s+[^\d\s]\S*)*)((?:\s+\d{1,2})+)\s*$")


class ExtractionProblem(ValueError):
    pass


# A driver row whose car number is missing or garbled in the source (2019 Abu
# Dhabi prints no number for Sainz; 2026 Mexico prints "i" for Stroll).
UNNUMBERED_ROW = re.compile(r"^(?:\S{1,2}\s+)?([A-Z][^\d]*?[a-z][^\d]*?)((?:\s+\d{1,2})+)\s*$")


def usage_rows(lines, columns, warnings=None):
    """Rows as published. A row without a readable car number keeps its name and
    gets driver_number None; a driver-like row with the wrong number of values
    is reported in `warnings` instead of being dropped silently."""
    rows = []
    for line in lines:
        text = line.strip()
        match = USAGE_ROW.match(text)
        number = int(match.group(1)) if match else None
        if not match:
            match = UNNUMBERED_ROW.match(text)
            if not match or len(match.group(2).split()) != len(columns):
                continue
            name, values = match.group(1), match.group(2)
        else:
            name, values = match.group(2), match.group(3)
        counts = [int(v) for v in values.split()]
        if len(counts) != len(columns):
            if warnings is not None and name.strip() and len(counts) >= len(columns) - 2:
                warnings.append(f"row has {len(counts)} values for {len(columns)} columns: {text}")
            continue
        rows.append({"driver_number": number, "car_driver": name.strip(), **dict(zip(columns, counts))})
    return rows


def check_usage(rows, columns, what):
    if not 18 <= len(rows) <= 24:
        raise ExtractionProblem(f"{what}: {len(rows)} driver rows (expected 18-24)")
    # Keyed on number and name: sheets occasionally print a wrong number (2025
    # China lists Hadjar under Lawson's 30); such rows are kept as published.
    if len({(r["driver_number"], r["car_driver"]) for r in rows}) != len(rows):
        raise ExtractionProblem(f"{what}: duplicate driver rows")
    if any(not 0 <= r[c] <= 30 for r in rows for c in columns):
        raise ExtractionProblem(f"{what}: count outside 0-30")


def _stack(parts):
    """Join heading pieces stacked in one column: "MGU" over "-K" -> "MGU-K"."""
    text = ""
    for part in parts:
        text = text + part if (text.endswith("-") or part.startswith("-") or not text) else f"{text} {part}"
    return text


def pu_columns(words):
    """Element headings right of "Driver", read by position because they wrap
    (2026: "MGU" / "-K", "PU-" / "CE"). Returns (columns, header top) or None."""
    drivers = [w for w in words if w["text"] == "Driver"]
    for driver in drivers:
        parts = [w for w in words if w["x0"] > driver["x1"] and abs(w["top"] - driver["top"]) <= 14
                 and re.fullmatch(r"[A-Z-]{1,8}", w["text"])]
        clusters = []
        for w in sorted(parts, key=lambda w: (w["x0"] + w["x1"]) / 2):
            centre = (w["x0"] + w["x1"]) / 2
            if clusters and abs(centre - clusters[-1][0]) <= 9:
                clusters[-1][1].append(w)
            else:
                clusters.append([centre, [w]])
        columns = [_stack([w["text"] for w in sorted(ws, key=lambda w: w["top"])]) for _, ws in clusters]
        if len(columns) >= 5:
            return columns
    return None


def parse_pu_usage(pdf, warnings=None):
    for page_number, page in enumerate(pdf.pages, 1):
        # tight letter spacing: 2019 sheets otherwise glue two headings ("MGU-MGU-")
        columns = pu_columns(page.extract_words(x_tolerance=1.5))
        if not columns:
            continue
        rows = []
        # the table can run onto the next page
        for number, later in enumerate(pdf.pages[page_number - 1:], page_number):
            rows += [{**r, "page": number}
                     for r in usage_rows((later.extract_text() or "").splitlines(), columns, warnings)]
        check_usage(rows, columns, "PU usage")
        return rows, columns
    raise ExtractionProblem("PU usage: header row not found")


def parse_rnc_usage(pdf, warnings=None):
    """Column headings wrap over several lines, so their order is read from word
    positions: 'case' (case and cassette) versus 'driveline'."""
    for page_number, page in enumerate(pdf.pages, 1):
        words = page.extract_words()
        x = {w["text"].strip(",").lower(): w["x0"] for w in words}
        if "driveline" not in x or "case" not in x:
            continue
        columns = sorted([("gearbox_case_cassette", x["case"]), ("gearbox_driveline", x["driveline"])],
                         key=lambda item: item[1])
        columns = [name for name, _ in columns]
        rows = usage_rows((page.extract_text() or "").splitlines(), columns, warnings)
        check_usage(rows, columns, "RNC usage")
        return [{**r, "page": page_number} for r in rows], columns
    raise ExtractionProblem("RNC usage: column headings not found")


# ---------------------------------------------------------------- car presentation

CAR_COLUMNS = (("component", "updated"), ("primary_reason", "primary"),
               ("geometric_difference", "geometric"), ("description", "brief"))
# a team without an update: "No updates submitted for this event", or a line that says only "No Updates", "No update for this event"
NO_UPDATES = re.compile(r"no updates submitted|^\W*no updates?(?: (?:for|at|to|this)\b.*)?\W*$", re.I)
# Column starts (points) on 2024 sheets, used when a page draws its headings as an image.
DEFAULT_EDGES = {"component": 94.0, "primary_reason": 170.0, "geometric_difference": 270.0, "description": 516.0}


def _lines(page):
    return [line.strip() for line in (page.extract_text() or "").splitlines() if line.strip()]


HEADING_STARTS = ("updated", "primary", "geometric", "brief", "component", "for update", "version")

# Entrant names change with sponsors ("Visa Cash App RB", "Stake F1 Team Kick
# Sauber"); map them to Jolpica constructor IDs. First match wins.
TEAM_IDS = (("red bull", "red_bull"), ("visa cash app", "rb"), ("racing bulls", "rb"), ("alphatauri", "alphatauri"),
            ("mercedes", "mercedes"), ("ferrari", "ferrari"), ("mclaren", "mclaren"), ("aston martin", "aston_martin"),
            ("alpine", "alpine"), ("williams", "williams"), ("sauber", "sauber"), ("alfa romeo", "alfa"),
            ("haas", "haas"), ("cadillac", "cadillac"), ("audi", "audi"))


def team_id(name):
    lowered = (name or "").lower()
    return next((team for key, team in TEAM_IDS if key in lowered), None)


def _team_name(lines):
    """The team is the line just above the table headings (whose lines come in
    varying order) or the "no updates" note. Styles vary: "SCUDERIA FERRARI",
    "*Mercedes-AMG PETRONAS F1 Team*". A continuation page has neither and keeps
    the previous team."""
    # only pages that carry the table headings (or the "no updates" note) name a
    # team; descriptions on continuation pages may start with "Updated ..."
    if not any("brief description" in line.lower() or NO_UPDATES.search(line) for line in lines):
        return None
    for i, line in enumerate(lines):
        lowered = line.lower()
        if lowered.startswith(HEADING_STARTS) or NO_UPDATES.search(line):
            j = i - 1
            while j >= 0 and lines[j].lower().startswith(HEADING_STARTS):
                j -= 1
            if j < 0 or lines[j].lower().startswith("car presentation"):
                return None
            return lines[j].strip("* ").strip()
    return None


def _column_edges(words):
    """x-position where each column starts, from the header words."""
    starts = {}
    for name, anchor in CAR_COLUMNS:
        hits = [w for w in words if w["text"].lower() == anchor]
        if not hits:
            return None, None
        starts[name] = min(hits, key=lambda w: w["top"])
    # headings wrap onto a second line ("component", "for update", "version")
    second = [w for w in words if w["text"].lower() in ("component", "version", "works")
              and 0 < w["top"] - starts["component"]["top"] < 20]
    header_bottom = max(w["bottom"] for w in [*starts.values(), *second]) + 1
    # cell text can start left of its heading; the item number sits further left
    return {name: w["x0"] - (14 if name == "component" else 10) for name, w in starts.items()}, header_bottom


def _column_of(x, edges):
    column = None
    for name, start in sorted(edges.items(), key=lambda item: item[1]):
        if x >= start:
            column = name
    return column  # None: the item-number column left of the first heading


def _join(words):
    """Group words into lines (tops within 3 pt), then read each line left to
    right. Sorting by rounded top alone put a slightly lower dash ahead of the
    words on its line (2024 Belgium, Alpine)."""
    lines = []
    for w in sorted(words, key=lambda w: w["top"]):
        if lines and abs(w["top"] - lines[-1][0]) <= 3:
            lines[-1][1].append(w)
        else:
            lines.append([w["top"], [w]])
    return " ".join(" ".join(w["text"] for w in sorted(ws, key=lambda w: w["x0"])) for _, ws in lines).strip()


def _centre(word):
    return (word["x0"] + word["x1"]) / 2, (word["top"] + word["bottom"]) / 2


def _rows_from_rules(page, words, numbers):
    """Read items using the table's drawn dividers: thin filled rectangles (< 2 pt
    tall), one segment per column. Background strips behind each text line are
    tall rectangles and are ignored, so a row is everything between two
    dividers, per column. Where a column has no divider between two items but
    the number column does, the cell is shared (merged); where no column has
    one, the divider is missing and the rows split halfway between the numbers.
    Returns None unless the dividers show five columns (number + four)."""
    rules = [r for r in page.rects if r["height"] <= 2 and r["width"] > 15]
    if not numbers:
        return None
    # Columns come from the vertical borders. Horizontal dividers are drawn either
    # per column or as one line across several columns (2026 Haas), so a divider
    # bounds every column it crosses.
    verticals = sorted(r["x0"] for r in page.rects if r["width"] <= 2 and r["height"] > 8)
    edges = []
    for x in verticals:
        if not edges or x - edges[-1] > 3:
            edges.append(x)
    if len(edges) == len(CAR_COLUMNS) + 2:
        columns = [[a, b] for a, b in zip(edges, edges[1:])]
    else:
        # no usable vertical borders: one column per group of divider segments
        columns = []
        for rule in sorted(rules, key=lambda r: r["x0"]):
            if columns and abs(rule["x0"] - columns[-1][0]) <= 3:
                columns[-1][1] = min(columns[-1][1], rule["x1"])
            else:
                columns.append([rule["x0"], rule["x1"]])
    if len(columns) != len(CAR_COLUMNS) + 1:
        return None
    boundaries = []
    for x0, x1 in columns:
        middle = (x0 + x1) / 2
        boundaries.append(sorted({round(r["top"], 1) for r in rules if r["x0"] - 2 <= middle <= r["x1"] + 2}))
    centres = sorted(_centre(n)[1] for n in numbers)
    for upper, lower in zip(centres, centres[1:]):
        if not any(upper < y < lower for y in boundaries[0]):  # divider missing in every column
            for ys in boundaries:
                if not any(upper < y < lower for y in ys):
                    ys.append((upper + lower) / 2)
    boundaries = [sorted(ys) for ys in boundaries]
    rows = []
    for number in numbers:
        y = _centre(number)[1]
        record = {}
        for (name, _), (x0, x1), ys in zip(CAR_COLUMNS, columns[1:], boundaries[1:]):
            above, below = [b for b in ys if b <= y], [b for b in ys if b > y]
            if not above or not below:
                return None
            top, bottom = above[-1], below[0]
            record[name] = _join([w for w in words if x0 - 1 <= _centre(w)[0] <= x1 + 1
                                  and top - 1 <= _centre(w)[1] <= bottom + 1])
        rows.append((int(number["text"]), record))
    return rows


def _rows_from_cells(table, words, numbers):
    """Read each item from the table's own cells. The row's height is its
    number cell; each column's text is every word inside that column's cells
    overlapping the row. Cell borders, not headings, bound the columns, so text
    that starts left of its heading stays in its column, and a merged cell
    (one description shared by several items) is given to each item it spans.
    Returns None when the cells don't show the expected four columns, and the
    caller falls back to heading positions."""
    cells = [c for c in table.cells if c[2] - c[0] > 15]  # drop the thin spacer cells
    rows = []
    for number in numbers:
        x, y = _centre(number)
        holders = [c for c in cells if c[0] <= x <= c[2] and c[1] <= y <= c[3]]
        if not holders:
            return None
        band = min(holders, key=lambda c: c[3] - c[1])
        middle = (band[1] + band[3]) / 2
        in_row = [c for c in cells if c[0] >= band[2] - 1 and c[1] <= middle <= c[3]]
        spans = sorted({(round(c[0], 1), round(c[2], 1)) for c in in_row})
        if len(spans) != len(CAR_COLUMNS):
            return None
        record = {}
        for (name, _), (x0, x1) in zip(CAR_COLUMNS, spans):
            column = [c for c in cells if abs(c[0] - x0) <= 1.5 and abs(c[2] - x1) <= 1.5
                      and c[3] > band[1] + 1 and c[1] < band[3] - 1]
            top, bottom = min(c[1] for c in column), max(c[3] for c in column)
            record[name] = _join([w for w in words if x0 - 1 <= _centre(w)[0] <= x1 + 1
                                  and top - 1 <= _centre(w)[1] <= bottom + 1])
        rows.append((int(number["text"]), record))
    return rows


def parse_car_presentation(pdf):
    """Rows are vertically centred in their cells, so a row's band is taken from
    pdfplumber's table rows: a band starts at a table row whose item-number cell
    holds a number and runs until the next such row."""
    updates, team, edges, no_update_teams, unparsed = [], None, None, [], []
    for page_number, page in enumerate(pdf.pages, 1):
        lines = _lines(page)
        if page_number == 1 or not lines:
            continue  # cover page, or a photo page
        # A team page opens with the "Car Presentation - <event>" title and the
        # team on the next line; continuation pages have no title.
        new_team_page = lines[0].lower().startswith("car presentation")
        named = None
        if new_team_page and len(lines) > 1 and not lines[1].lower().startswith(HEADING_STARTS):
            named = lines[1].strip("* ").strip()
        named = named or _team_name(lines)
        if named:
            team = named
        if any(NO_UPDATES.search(line) for line in lines):
            no_update_teams.append(team)
            continue
        words = page.extract_words(keep_blank_chars=False, use_text_flow=False)
        page_edges, header_bottom = _column_edges(words)
        if page_edges:
            edges = page_edges
        elif new_team_page:
            # headings drawn as an image: use the standard column positions
            edges, header_bottom = dict(DEFAULT_EDGES), 0
        elif edges is None:
            continue
        else:
            header_bottom = 0  # continuation page without headings
        tables = page.find_tables()
        if not tables:
            if new_team_page:
                unparsed.append({"team": team, "page": page_number,
                                 "reason": "team page has no text table (scanned image); read the page and enter it as a correction"})
            continue
        table = max(tables, key=lambda t: (t.bbox[3] - t.bbox[1]) * (t.bbox[2] - t.bbox[0]))
        body = [w for w in words if w["top"] >= header_bottom and table.bbox[1] - 2 <= w["top"] <= table.bbox[3] + 2]
        # pdfplumber lists a merged row and also the stripes inside it; an item
        # starts at the top of the outermost table row holding its number.
        numbers = [w for w in body if _column_of(w["x0"], edges) is None and w["text"].isdigit()]
        starts = []
        for number in sorted(numbers, key=lambda w: w["top"]):
            # rows holding this number but no other item number
            holders = [row.bbox[1] for row in table.rows if row.bbox[1] - 1 <= number["top"] <= row.bbox[3] + 1
                       and not any(other is not number and row.bbox[1] - 1 <= other["top"] <= row.bbox[3] + 1
                                   for other in numbers)]
            top = min(holders) if holders else number["top"] - 4
            if starts and top <= starts[-1][0]:
                top = number["top"] - 4
            starts.append((top, int(number["text"])))
        if not starts and updates and updates[-1]["team"] == team:
            # continuation of the previous page's last row
            last = updates[-1]
            for name, _ in CAR_COLUMNS:
                text = _join([w for w in body if _column_of(w["x0"], edges) == name])
                if text:
                    last[name] = f"{last[name]} {text}".strip()
            continue
        ordered = sorted(numbers, key=lambda w: w["top"])
        for method, reader in (("rules", lambda: _rows_from_rules(page, words, ordered)),
                               ("cells", lambda: _rows_from_cells(table, words, ordered))):
            found = reader()
            if found is not None:
                for item, record in found:
                    updates.append({"team": team, "item": item, "page": page_number, "columns_inferred": False,
                                    "method": method, **record})
                break
        if found is not None:
            continue
        bands = [(top, starts[i + 1][0] if i + 1 < len(starts) else table.bbox[3] + 2, item)
                 for i, (top, item) in enumerate(starts)]
        for top, bottom, item in bands:
            inside = [w for w in body if top - 1 <= w["top"] < bottom - 1]
            record = {"team": team, "item": item, "page": page_number, "columns_inferred": True,
                      "method": "headings"}
            for name, _ in CAR_COLUMNS:
                record[name] = _join([w for w in inside if _column_of(w["x0"], edges) == name])
            updates.append(record)
    if not updates and not no_update_teams:
        raise ExtractionProblem("car presentation: no team pages recognised")
    # a numbered row with no text in any column is empty in the source itself
    # (Red Bull, 2026 Barcelona, item 3); log it rather than fail the document
    empty = [r for r in updates if not any(r[name] for name, _ in CAR_COLUMNS)]
    unparsed += [{"team": r["team"], "page": r["page"], "reason": f"item {r['item']} is empty in the source"}
                 for r in empty]
    updates = [r for r in updates if r not in empty]
    for record in updates:
        if not record["component"] or not record["team"]:
            raise ExtractionProblem(f"car presentation: incomplete row {record}")
        record["primary_reason"] = re.sub(r"\s*-\s*", " - ", record["primary_reason"]).strip()
    return updates, no_update_teams, unparsed


# ---------------------------------------------------------------- Pirelli preview

PRESSURE_ROW = re.compile(r"\b(Front|Rear)\s+(\d{2}(?:\.\d)?)\s*psi\s+(\d{2}(?:\.\d)?)\s*psi\s+(\d{2}(?:\.\d)?)\s*psi")
CAMBER = re.compile(r"Camber limit\s+(-?\d+(?:\.\d+)?)\s*°\s+(-?\d+(?:\.\d+)?)\s*°")


def parse_pirelli(path):
    """The preview is a graphic layout that pdfplumber reads letter-spaced and
    incomplete; PDFium's text layer is clean ("Compound C2 C1 C3", "Front 26.0
    psi 25.0 psi 22.0 psi"). Camber limits are kept as printed (two values; the
    sheet does not label which axle each belongs to in the text layer)."""
    import pypdfium2
    document = pypdfium2.PdfDocument(str(path))
    try:
        text = " ".join(document[i].get_textpage().get_text_range() for i in range(len(document)))
    finally:
        document.close()
    text = re.sub(r"\s+", " ", text)
    # The selection block runs from "Compound" to the pressure chart's axis
    # ("10 12 14 ..."); its labels come in varying order and repeat (Q3 tyre,
    # mandatory race tyres), so the nomination is the set of compounds in it.
    block = re.search(r"Compound\b(.*?)\b10 12 14\b", text)
    if block:
        numbers = sorted({int(n) for n in re.findall(r"\bC([1-6])\b", block.group(1))})
    else:
        # some sheets (2023 Spain) lack the labels in PDFium's text layer, while
        # pdfplumber reads them as lines "C 1", "C 2", "C 3"
        with pdfplumber.open(path) as pdf:
            lines = [line.strip() for page in pdf.pages for line in (page.extract_text() or "").splitlines()]
        numbers = sorted({int(m.group(1)) for line in lines if (m := re.fullmatch(r"C\s*([1-6])", line))})
        if not numbers:
            raise ExtractionProblem("Pirelli preview: compound selection not found")
    if len(numbers) != 3:
        raise ExtractionProblem(f"Pirelli preview: compounds C{numbers} are not three distinct")
    record = {"hard": f"C{numbers[0]}", "medium": f"C{numbers[1]}", "soft": f"C{numbers[2]}"}
    for axle, slick, inter, wet in PRESSURE_ROW.findall(text)[:2]:
        side = axle.lower()
        record.update({f"min_pressure_{side}_slick_psi": float(slick), f"min_pressure_{side}_inter_psi": float(inter),
                       f"min_pressure_{side}_wet_psi": float(wet)})
    if not all(15 <= v <= 35 for k, v in record.items() if k.startswith("min_pressure")):
        raise ExtractionProblem("Pirelli preview: pressure outside 15-35 psi")
    camber = CAMBER.search(text)
    if camber:
        record["camber_limits_deg"] = f"{camber.group(1)},{camber.group(2)}"
    return record


# ---------------------------------------------------------------- entry lists

ENTRY_ROW = re.compile(r"^(\d+)\s+(.+?)\s+([A-Z]{3})\s+(.+)$")
# from 2026 a three-letter abbreviation column comes first: "No. TLA Driver Nat Team Constructor"
ENTRY_ROW_TLA = re.compile(r"^(\d+)\s+[A-Z]{3}\s+(.+?)\s+([A-Z]{3})\s+(.+)$")
FOOTNOTE_SIZE = 7.0          # pt: superscript footnote markers (6.5 pt in 2026) beside 10 pt text


def _body_text(page):
    """The page's text without superscripts: a footnote marker beside a car number
    otherwise joins it ("31" + "10" read as 3110, Mexico 2026)."""
    body = page.filter(lambda o: o.get("object_type") != "char" or o.get("size", FOOTNOTE_SIZE) >= FOOTNOTE_SIZE)
    return body.extract_text() or ""


def parse_entry_list(pdf):
    """Rows (raw_number, driver_name, nationality, team, role) of an entry list; the
    2026 layout's abbreviation column is read past, not into the name, and footnote
    superscripts are left out (review 2026-11-27: every 2026 list failed on its
    header, and footnote numbers joined car numbers)."""
    rows, role, started, pattern = [], "race", False, ENTRY_ROW
    for page in pdf.pages:
        for line in _body_text(page).splitlines():
            line = line.strip()
            header = re.match(r"No\.?\s+(TLA\s+)?Driver", line)
            if header:
                started, pattern = True, ENTRY_ROW_TLA if header.group(1) else ENTRY_ROW
                continue
            if line.startswith("In addition"):
                role = "practice"
                continue
            match = pattern.match(line) if started else None
            if match:
                rows.append({"raw_number": match.group(1), "driver_name": match.group(2),
                             "nationality": match.group(3), "team": match.group(4), "role": role})
    if sum(r["role"] == "race" for r in rows) < 10:
        raise ExtractionProblem(f"entry list: only {sum(r['role'] == 'race' for r in rows)} race drivers read")
    return rows


# ---------------------------------------------------------------- starting grids

# "<slot> <car> <NAME..." with the slot counting up from 1; two slots share a text
# line in the two-column layout, so pairs are searched anywhere in the text.
GRID_PAIR = re.compile(r"(?:^|\s)(\d{1,2}) (\d{1,2}) (?=[A-Z])")
MIN_GRID_SLOTS = 15
PIT_LANE_HEADING = "DRIVERS REQUIRED TO START FROM THE PIT LANE"
PIT_LANE_CAR = re.compile(r"(?m)^(\d{1,2}) (?=[A-Z])")          # "24 ZHOU Guanyu * 1:33.258"
SECTION_END = re.compile(r"(?m)^(?:NOTES|\* ?PENALTIES)")
# "Car 18 - Withdrawn", and from 2025 "Car 18 - Withdrawal from the competition" (Spain 2025)
WITHDRAWN = re.compile(r"Cars? ([\d ,&]+?) ?[-–�] ?Withdraw(?:n|al)\b")


def parse_starting_grid(pdf):
    """Rows (grid_position, raw_number, status) of a starting grid. Status "grid":
    the numbered slots, in grid order; a pair counts only as the next slot (1, 2,
    ...) with a car not yet placed, so lap times, document numbers and penalty
    notes are not read. "pit_lane": the cars listed under the pit-lane heading, in
    the listed order, given the slots after the grid's. "withdrawn": cars the notes
    list as withdrawn (grid_position None). The cover page is skipped."""
    pages = pdf.pages[1:] or pdf.pages
    # a text layer printed twice with a small offset reads "6" as "66" (Australia 2026
    # provisional grid): overlapping duplicate characters are removed first
    text = "\n".join(page.dedupe_chars().extract_text() or "" for page in pages)
    grid_text, _, rest = text.partition(PIT_LANE_HEADING)
    rows, seen = [], set()
    for slot, car in GRID_PAIR.findall(grid_text):
        if int(slot) == len(rows) + 1 and car not in seen:
            rows.append({"grid_position": int(slot), "raw_number": car, "status": "grid"})
            seen.add(car)
    if len(rows) < MIN_GRID_SLOTS:
        raise ExtractionProblem(f"starting grid: only {len(rows)} slots read (no text layer?)")
    end = SECTION_END.search(rest)
    for car in PIT_LANE_CAR.findall(rest[:end.start()] if end else rest):
        if car not in seen:
            rows.append({"grid_position": len(rows) + 1, "raw_number": car, "status": "pit_lane"})
            seen.add(car)
    for cars in WITHDRAWN.findall(text):
        for car in re.findall(r"\d{1,2}", cars):
            if car not in seen:
                rows.append({"grid_position": None, "raw_number": car, "status": "withdrawn"})
                seen.add(car)
    return rows


# ---------------------------------------------------------------- grid penalties

DECISION_FIELD = re.compile(r"\nDecision\s+(.*?)(?:\nReason\b|$)", re.S)
NUMBER_WORDS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
                "ten": 10, "fifteen": 15, "twenty": 20}
PLACES = re.compile(r"(\d+|" + "|".join(NUMBER_WORDS) + r")[\s-]*(?:grid\s+)?(?:place|position)s?\b"
                    r"|(?:drop|penalty) of (\d+|" + "|".join(NUMBER_WORDS) + r") grid", re.I)
BACK_OF_GRID = re.compile(r"(?:back|rear) of the (?:starting )?grid|behind (?:any|all) other classified drivers?", re.I)
DOCUMENT_NUMBER = re.compile(r"\bDocument\s+(\d+)\b")
# "Decision 26 is cancelled and replaced by ..." (Belgium 2022), and other wordings of the same act
REPLACES = re.compile(r"\b(?:Decision|Document)\s+(?:No\.?\s*)?(\d+)\s+(?:is|has been)\s+(?:hereby\s+)?"
                      r"(?:cancell?ed|canceled|withdrawn|rescinded|revoked|annulled|superseded)"
                      r"|\b(?:replaces|supersedes|cancels|withdraws)\s+(?:the\s+)?(?:Decision|Document)\s+"
                      r"(?:No\.?\s*)?(\d+)", re.I)
# a sentence withdrawing or denying a sanction, not imposing one
WITHDRAWS = re.compile(r"\b(?:withdrawn|rescinded|revoked|annulled|cancell?ed|canceled|lifted|waived)\b"
                       r"|\bno (?:grid )?(?:place |position )?penalty\b|\bno further action\b", re.I)


def parse_grid_penalty(text):
    """{driver_number, session, decision, places, back_of_grid, pit_lane, next_event,
    fia_document, replaces, cancellation} of a stewards' decision whose Decision field
    imposes a grid penalty, the back of the grid ("behind any other classified driver"
    from 2023) or a pit-lane start, or that only cancels an earlier decision
    (cancellation true, no penalty; the car when named); None otherwise (no Decision
    field, none of these in it, or a penalty without a car number). fia_document: the
    document's number at its event; replaces: the number of the decision it cancels,
    if any, read whether or not this decision imposes a penalty (review 2026-11-27: a
    cancellation without grid wording left the cancelled penalty in force)."""
    field = DECISION_FIELD.search(text)
    decision = re.sub(r"\s+", " ", field.group(1)).strip() if field else ""
    number, cancels = DOCUMENT_NUMBER.search(text), REPLACES.search(decision)
    replaces = int(cancels.group(1) or cancels.group(2)) if cancels else None
    fia_document = int(number.group(1)) if number else None
    car = re.search(r"No\s*/\s*Driver\s+(\d{1,2})\b", text)
    session = re.search(r"\nSession\s+(.+)", text)
    session = session.group(1).strip() if session else None
    # what the decision imposes: without the cancelling phrase and without sentences that
    # withdraw or deny a penalty ("The five grid place penalty is withdrawn", "No grid
    # penalty applies"); "Decision 26 is cancelled and replaced by Drop of 5 Grid
    # Positions" (Belgium 2022) keeps its new drop (review 2026-11-27)
    imposed = decision[:cancels.start()] + decision[cancels.end():] if cancels else decision
    # by clause, so "the five grid place penalty is withdrawn and a drop of two grid
    # positions is imposed" keeps its new drop
    imposed = " ".join(c for c in re.split(r"(?<=\.)\s+|;\s*|,?\s+(?:and|but|while)\s+", imposed)
                       if c and not WITHDRAWS.search(c))
    pit_lane = bool(re.search(r"start\b.*\bfrom the pit ?lane", imposed, re.I))
    if not re.search(r"\bgrid\b", imposed, re.I) and not pit_lane and not BACK_OF_GRID.search(imposed):
        if replaces is None:
            return None
        return {"driver_number": car.group(1) if car else None, "session": session, "decision": decision,
                "places": None, "back_of_grid": False, "pit_lane": False, "next_event": False,
                "fia_document": fia_document, "replaces": replaces, "cancellation": True}
    if car is None:
        return None
    places = PLACES.search(imposed)
    count = None
    if places:
        word = (places.group(1) or places.group(2)).lower()
        count = int(word) if word.isdigit() else NUMBER_WORDS[word]
    return {"driver_number": car.group(1), "session": session,
            "decision": decision, "places": count, "back_of_grid": bool(BACK_OF_GRID.search(imposed)),
            "pit_lane": pit_lane, "next_event": bool(re.search(r"\bnext\b", imposed, re.I)),
            "fia_document": fia_document, "replaces": replaces, "cancellation": False}


FACT_FIELD = re.compile(r"\nFact\s*(.*?)\n(?:Offence|Infringement|Decision)", re.S)
# what was done to the car: a part or a setting changed, too many parts used, work on it when it is closed
ON_THE_CAR = re.compile(r"combustion engine|turbo ?charger|motor generator|\bMGU|energy store|control electronics|power unit"
                        r"|gear ?box|parc ferm|set ?-?up of|suspension|chassis|survival cell|\b(?:wing|floor)\b.*\bchanged|parts have been replaced|brake map"
                        r"|\bSECU\b|accumulated \d+ grid place|work on the car|did not cover", re.I)
# what a driver did
BY_THE_DRIVER = re.compile(r"\bimped|collision|collided|made contact|\bflags?\b|overt[ao]|slowly|reduced speed|minimum time|reversed into"
                           r"|incident between|series of moves|leave the track|for weighing|reprimands|fast lane", re.I)
# the team said that it sent the car out by mistake
SENT_BY_MISTAKE = re.compile(r"gave the instruction for the cars? to be released, in error", re.I)


def parse_penalty_reason(text):
    """{whose, fact} of a decision that imposes a grid penalty. whose: "car" (a part, a setting, work on the
    car, a car the team released by mistake: the next driver of the car would have had it too), "driver" (what
    the driver did), or None when the Fact field says neither. The car comes first: a decision about parts can
    also name a session or a flag."""
    field = FACT_FIELD.search(text)
    fact = re.sub(r"\s+", " ", field.group(1)).strip() if field else ""
    fact = re.split(r"\s*Infring?e?ment Breach", fact)[0]
    if ON_THE_CAR.search(fact) or SENT_BY_MISTAKE.search(re.sub(r"\s+", " ", text)):
        whose = "car"
    else:
        whose = "driver" if BY_THE_DRIVER.search(fact) else None
    return {"whose": whose, "fact": fact}


# what a decision about contact or a driver forced off is called (not one about the pit lane)
CONTACT_TITLE = re.compile(r"collision|incident|crash|forcing|forced", re.I)
OTHER_TITLE = re.compile(r"pit[ -]?(?:lane|entry|exit|stop)|reconnaissance|summon", re.I)
NO_BLAME = re.compile(r"no further action", re.I)
SHARED_BLAME = re.compile(r"neither driver|no driver was (?:wholly|predominantly)|not (?:wholly|predominantly)"
                          r"|racing incident", re.I)
IMPOSED = re.compile(r"\bDecision:? (?:(?!\bReason).)*?(?:(?<!\bno )penalt|reprimand|disqualif|drop of|warning)", re.I)


def parse_collision(text, title):
    """{driver_number, others, session, collision, cleared} of a stewards' decision about
    contact between cars or a driver forced off, None for any other decision. The car the
    decision is about is the one at fault unless cleared: no further action, or reasons
    that call it a racing incident or blame neither driver and nothing imposed."""
    if not CONTACT_TITLE.search(title) or OTHER_TITLE.search(title):
        return None
    flat = re.sub(r"\s+", " ", text)
    car = re.search(r"No ?/ ?Driver:? (\d{1,2})\b", flat, re.I) or re.search(r"\bcar (\d{1,2})\b", title, re.I)
    if car is None:
        return None
    session = re.search(r"\bSession:? (Race|Sprint|Qualifying|Practice|Free|P\d|Warm|Laps|Reconn|Formation)", flat, re.I)
    at = flat.lower().find("reason")
    others = sorted({n for n in re.findall(r"\bcar (\d{1,2})\b", flat, re.I) if n != car.group(1)}, key=int)
    return {"driver_number": car.group(1), "others": ",".join(others),
            "session": session.group(1).lower() if session else None,
            "collision": "collision" in flat.lower(),
            "cleared": bool(NO_BLAME.search(flat)
                            or SHARED_BLAME.search(flat[max(at, 0):]) and not IMPOSED.search(flat))}


# ---------------------------------------------------------------- driver

def kind_of(entry):
    title = entry["title"].lower()
    if entry["category"] == "pu_elements" and "used per driver" in title:
        return "pu_usage"
    if entry["category"] == "components" and "used per driver" in title:
        return "rnc_usage"
    if entry["category"] == "car_presentation" and "procedure" not in title:
        return "car_updates"
    # pre-season testing previews list every compound, not a race nomination
    if entry["category"] == "tyres" and "pirelli preview" in title and "test" not in entry["event"].lower():
        return "tyre_nominations"
    if entry["category"] == "entry_list" or title.endswith("entry list"):
        return "entry_lists"
    if entry["category"] == "starting_grid" and "sprint" not in title and "infringement" not in title:
        return "starting_grids"
    if entry["category"] in ("decision", "infringement"):   # "Offence - Car N" to 2022, "Infringement - Car N" from 2023
        return "grid_penalties"
    return None


PROVENANCE = ("season", "event", "event_id", "doc_number", "title", "published_utc", "url", "sha256")
CORRECTIONS = CONFIG_DIR / "fia-corrections.json"


def load_corrections(path=CORRECTIONS):
    """Manual readings of pages without a text layer, keyed by (file, page).
    Kept in the repository: they are human work, unlike the re-downloadable data."""
    if not path.is_file():
        # fail loudly: silently skipping would drop verified manual readings
        raise FileNotFoundError(f"FIA corrections file not found: {path}")
    entries = json.loads(path.read_text(encoding="utf-8")).get("car_presentation", [])
    return {(e["file"], e["page"]): e for e in entries}


GRID_STATUSES = ("grid", "pit_lane", "withdrawn")


def load_grid_corrections(path=CORRECTIONS):
    """Manual readings of starting grids printed as images (the "starting_grids"
    section: 2019 and a few later documents), keyed by file, as rows of
    parse_starting_grid: the grid slots 1..N in order, then the pit-lane starters,
    whose slot (none printed) is the next one in listed order as the parser gives it,
    then the withdrawn cars without a slot. Each reading is checked (slot order, a
    car listed once, its approval) and refused otherwise."""
    if not path.is_file():
        raise FileNotFoundError(f"FIA corrections file not found: {path}")
    out = {}
    for e in json.loads(path.read_text(encoding="utf-8")).get("starting_grids", []):
        where, rows = e["file"], []
        if where in out:
            raise ValueError(f"starting-grid correction repeated: {where}")
        if not e.get("approved"):
            raise ValueError(f"starting-grid correction not approved: {where}")
        statuses = [r["status"] for r in e["rows"]]
        if any(s not in GRID_STATUSES for s in statuses) or statuses != sorted(statuses, key=GRID_STATUSES.index):
            raise ValueError(f"starting-grid correction rows are not grid, pit lane, withdrawn in order: {where}")
        if len({r["raw_number"] for r in e["rows"]}) != len(e["rows"]):
            raise ValueError(f"starting-grid correction lists a car twice: {where}")
        for r in e["rows"]:
            slot = None if r["status"] == "withdrawn" else len(rows) + 1
            if r["grid_position"] != slot and not (r["status"] == "pit_lane" and r["grid_position"] is None):
                raise ValueError(f"starting-grid correction: car {r['raw_number']} at slot {r['grid_position']}, "
                                 f"expected {slot}: {where}")
            rows.append({"grid_position": slot, "raw_number": str(r["raw_number"]), "status": r["status"]})
        if sum(s == "grid" for s in statuses) < MIN_GRID_SLOTS:
            raise ValueError(f"starting-grid correction with fewer than {MIN_GRID_SLOTS} slots: {where}")
        out[where] = {**e, "rows": rows}
    return out


SOURCE_KIND = {"car_updates_none": "car_updates", "collision_decisions": "grid_penalties",
               "grid_penalty_reasons": "grid_penalties"}      # table -> the document kind it comes from
BOOLEAN_COLUMNS = {"grid_penalties": ("back_of_grid", "pit_lane", "next_event", "cancellation"),
                   "collision_decisions": ("collision", "cleared")}


def as_flag(value):
    """A stored flag as a bool: True/False, "True"/"False" (a string column), missing = False."""
    if isinstance(value, str):
        if value.strip().lower() not in ("true", "false"):
            raise ValueError(f"not a flag: {value!r}")
        return value.strip().lower() == "true"
    return False if value is None or pd.isna(value) else bool(value)


def extract(root, seasons=None, kinds=None):
    """Parse every document of the known kinds (or only `kinds`) into tables/."""
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))["files"]
    tables = {"pu_usage": [], "rnc_usage": [], "car_updates": [], "car_updates_none": [], "tyre_nominations": [],
              "entry_lists": [], "starting_grids": [],
              "grid_penalties": [], "grid_penalty_reasons": [], "collision_decisions": []}
    problems, counts, applied, failed = [], {}, 0, set()
    corrections, grid_readings, grids_read_manually = load_corrections(), load_grid_corrections(), 0
    for key, entry in sorted(manifest.items()):
        kind = kind_of(entry)
        if kind is None or (seasons and entry["season"] not in seasons) or (kinds and kind not in kinds):
            continue
        source = {name: entry.get(name) for name in PROVENANCE} | {"file": key}
        try:
            if kind == "tyre_nominations":            # parse_pirelli opens the file itself
                tables["tyre_nominations"].append({**source, **parse_pirelli(root / key)})
            else:
                with pdfplumber.open(root / key) as pdf:   # each document opened once (review 2026-11-27)
                    if kind in ("pu_usage", "rnc_usage"):
                        warnings = []
                        rows, columns = (parse_pu_usage if kind == "pu_usage" else parse_rnc_usage)(pdf, warnings)
                        problems += [{"file": key, "kind": kind, "error": f"warning: {w}"} for w in warnings]
                        for row in rows:
                            for column in columns:
                                tables[kind].append({**source, "page": row["page"], "driver_number": row["driver_number"],
                                                     "car_driver": row["car_driver"], "element": column,
                                                     "count": row[column]})
                    elif kind == "car_updates":
                        rows, none, unparsed = parse_car_presentation(pdf)
                        for u in unparsed:
                            fix = corrections.get((key, u["page"]))
                            if fix is None:
                                problems.append({"file": key, "kind": kind, "team": u["team"], "page": u["page"],
                                                 "error": u["reason"]})
                                continue
                            applied += 1
                            if fix["status"] == "no_updates":
                                none.append(u["team"])
                            else:
                                rows += [{"team": u["team"], "page": u["page"], "columns_inferred": False,
                                          "method": "manual", **update} for update in fix["updates"]]
                        unknown = {r["team"] for r in rows if team_id(r["team"]) is None} | \
                                  {team for team in none if team_id(team) is None}
                        if unknown:
                            raise ExtractionProblem(f"car presentation: unrecognised team names {sorted(map(str, unknown))}")
                        tables["car_updates"] += [{**source, "team_id": team_id(row["team"]), **row} for row in rows]
                        tables["car_updates_none"] += [{**source, "team_id": team_id(team), "team": team} for team in none]
                    elif kind == "entry_lists":
                        tables["entry_lists"] += [{**source, **row} for row in parse_entry_list(pdf)]
                    elif kind == "starting_grids":
                        grid_kind = "final" if "final" in entry["title"].lower() else "provisional"
                        reading = grid_readings.get(key)
                        try:
                            rows, method = parse_starting_grid(pdf), "parsed"
                        except ExtractionProblem:
                            # a grid printed as an image: its approved manual reading, if any
                            if reading is None:
                                raise
                            if reading["title"] != entry["title"]:
                                raise ExtractionProblem(f"starting-grid correction is for {reading['title']!r}, "
                                                        f"the document is {entry['title']!r}")
                            rows, method = reading["rows"], "manual"
                            grids_read_manually += 1
                        else:
                            if reading is not None:      # the text layer wins; the reading is never applied
                                problems.append({"file": key, "kind": kind, "error": "warning: a manual reading "
                                                 "exists but the text layer was parsed; the parsed rows are kept"})
                        tables["starting_grids"] += [{**source, "grid_kind": grid_kind, "method": method, **row}
                                                     for row in rows]
                    elif kind == "grid_penalties":
                        text = "\n".join(page.extract_text() or "" for page in pdf.pages)
                        contact = parse_collision(text, entry["title"])
                        if contact is not None:
                            tables["collision_decisions"].append({**source, **contact})
                        penalty = parse_grid_penalty(text)
                        if penalty is not None:
                            tables["grid_penalties"].append({**source, **penalty})
                            if not penalty["cancellation"]:
                                why = parse_penalty_reason(text)
                                tables["grid_penalty_reasons"].append(
                                    {**source, "driver_number": penalty["driver_number"],
                                     "decision": penalty["decision"], **why})
                                if why["whose"] is None:
                                    problems.append({"file": key, "kind": kind, "error": "warning: the fact says neither "
                                                     f"the car nor the driver: {why['fact'][:120]}"})
            counts[kind] = counts.get(kind, 0) + 1
        except (ExtractionProblem, ValueError, KeyError) as error:
            problems.append({"file": key, "kind": kind, "error": str(error)})
            failed.add((kind, int(entry["season"])))
            print(f"PROBLEM {key}: {error}", flush=True)
    written, looked_for = {}, set()
    for name, rows in tables.items():
        if kinds and SOURCE_KIND.get(name, name) not in kinds:
            continue
        looked_for.add(name)
        path = root / "tables" / f"{name}.parquet"
        # a run of some seasons replaces exactly those seasons' rows, also with none
        # left (review 2026-11-27: it replaced the whole table, and a season whose
        # rows were all gone kept its stale rows)
        if rows or (seasons and path.is_file()):
            frame = pd.DataFrame(rows)
            if seasons and path.is_file():
                # a season with a document of this kind that could not be read keeps its
                # earlier rows: an incomplete result never replaces them (review 2026-11-27)
                unread = {s for k, s in failed if k == SOURCE_KIND.get(name, name)}
                replaced = {int(s) for s in seasons} - unread
                for season in sorted(unread & {int(s) for s in seasons}):
                    print(f"KEPT {name} {season}: a document could not be read, the earlier rows stay", flush=True)
                if len(frame):
                    frame = frame[frame.season.astype(int).isin(replaced)]
                kept = pd.read_parquet(path)
                kept = kept[~kept.season.astype(int).isin(replaced)]
                frame = pd.concat([kept.drop(columns=["below_previous_sheet"], errors="ignore"), frame],
                                  ignore_index=True)
            for column in BOOLEAN_COLUMNS.get(name, ()):
                # one boolean dtype on both sides of a merge: an older table without the
                # column, or a "False" string, must not read as true downstream
                if column in frame:
                    frame[column] = frame[column].map(as_flag).astype("boolean")
                else:
                    frame[column] = pd.array([False] * len(frame), dtype="boolean")
            if frame.empty:
                frame = pd.DataFrame(columns=frame.columns)
            if name in ("pu_usage", "rnc_usage") and not frame.empty:
                # Counts are cumulative, so a drop means the FIA corrected an earlier
                # sheet (e.g. Norris EX 3 -> 2, France 2022). Values stay as published.
                frame = frame.sort_values(["published_utc", "doc_number"], kind="stable")
                previous = frame.groupby(["season", "driver_number", "car_driver", "element"])["count"].shift()
                frame["below_previous_sheet"] = frame["count"] < previous
            frame = frame.astype({c: "string" for c in frame.columns if frame[c].dtype == object})
            written[name] = write_table(frame, path, {})
    report = root / "tables" / "extract-problems.json"
    if (kinds or seasons) and report.is_file():
        # a partial run keeps the other kinds' and seasons' problems (counts: this run's
        # for its kinds, the earlier run's for the rest)
        earlier = json.loads(report.read_text(encoding="utf-8"))
        def ours(p):
            season = manifest.get(p.get("file"), {}).get("season")
            return (not kinds or p.get("kind") in kinds) and (not seasons or season in seasons)
        counts = {**{k: v for k, v in earlier.get("documents_parsed", {}).items() if kinds and k not in kinds}, **counts}
        problems = [p for p in earlier.get("problems", []) if not ours(p)] + problems
        looked_for |= set(earlier.get("tables", []))
        if kinds and "car_updates" not in kinds:     # kinds None: car updates were extracted too
            applied = earlier.get("corrections_applied", 0)
        if kinds and "starting_grids" not in kinds:
            grids_read_manually = earlier.get("starting_grids_read_manually", 0)
    atomic_json(report, {"extracted_at_utc": utcnow(), "documents_parsed": counts, "tables": sorted(looked_for),
                         "corrections_applied": applied,
                         "starting_grids_read_manually": grids_read_manually, "problems": problems})
    return written, counts, problems
