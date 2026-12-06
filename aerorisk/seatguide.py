"""Seat recommendations by traveller preference, built only from a layout's sourced facts.

Each preference returns the seats to highlight, a plain-language reason and any caveat. Nothing is inferred
that the layout data doesn't state, except two general rules that are labelled as such in the text:
  * rows over the wing sit closest to the aircraft's centre of gravity and usually feel bumps least;
  * airlines don't seat children in exit rows.
Preferences we can't support from data (sleeping, quiet cabin, bassinets) are deliberately absent.
"""
from __future__ import annotations

from typing import Any

from .layout import Cabin

SMOOTH_SOURCE = "https://afar.com/magazine/how-to-minimize-turbulence-best-seats-and-flight-tips"


def _ranges(nums: list[int]) -> str:
    nums = sorted(set(nums))
    out, start = [], None
    for i, n in enumerate(nums):
        if start is None:
            start = n
        if i == len(nums) - 1 or nums[i + 1] != n + 1:
            out.append(f"{start}" if start == n else f"{start}–{n}")
            start = None
    return ", ".join(out)


def _rows_text(rows: list[int]) -> str:
    rows = sorted(set(rows))
    return ("row " if len(rows) == 1 else "rows ") + _ranges(rows)


def wing_rows(cabin: Cabin) -> list[int]:
    """Rows over the wing: the over-wing exit rows and two rows either side. For aircraft with no over-wing
    exits (A321neo with four door pairs) the wing sits between the second and third door pairs."""
    rows = cabin.rows
    ow = sorted(e.at_row for e in cabin.exits if e.kind == "overwing" and e.at_row is not None)
    if ow:
        lo, hi = ow[0] - 2, ow[-1] + 2
        return [r for r in rows if lo <= r <= hi]
    mids = sorted(e.pos for e in cabin.exits if e.at_row is None and 0 < e.pos < len(rows) - 1)
    if len(mids) >= 2:
        i0, i1 = int(mids[0] + 0.5), int(mids[1] - 0.5)
        mid = (i0 + i1) // 2
        return [rows[i] for i in range(max(i0, mid - 3), min(i1, mid + 3) + 1)]
    return []


def recommendations(cabin: Cabin) -> dict[str, dict[str, Any]]:
    cfg = cabin.config
    seats = cabin.seats
    sections_only = cfg.get("detail") == "sections_only"
    economy = [s for s in seats if s.cabin == "Economy"] or seats
    out: dict[str, dict[str, Any]] = {}

    # Extra legroom: rows with a sourced pitch well above the cabin default, else exit rows.
    defaults = [s.pitch_in for s in economy if s.pitch_source in ("cabin_default", "default") and s.pitch_in]
    base = min(defaults) if defaults else None
    long_rows = sorted({s.row for s in economy if s.pitch_source == "row_specific" and s.pitch_in and base and s.pitch_in >= base + 4})
    exit_rows = sorted({s.row for s in economy if s.in_exit_row})
    if long_rows:
        pitch = max(s.pitch_in for s in economy if s.row in long_rows)
        why = (f"{_rows_text(long_rows).capitalize()}: about {pitch:g} in of legroom, against about {base:g} in in most rows.")
        pick = [s.seat for s in economy if s.row in long_rows]
    elif exit_rows:
        why = (f"{_rows_text(exit_rows).capitalize()} are exit rows, which usually have extra space. "
               "Our sources don't give their exact pitch.")
        pick = [s.seat for s in economy if s.row in exit_rows]
    else:
        why, pick = "", []
    if pick:
        no_rec = sorted({s.row for s in seats if "no_recline" in s.flags and s.seat in pick})
        caveat = "Exit-row seats come with rules: no children, and you must be willing to help in an emergency."
        if no_rec:
            caveat += f" Seats in {_rows_text(no_rec)} don't recline."
        out["legroom"] = {"label": "Extra legroom", "kind": "good", "seats": pick, "why": why, "caveat": caveat}

    # Window view: window seats that have a window lined up with them.
    if not sections_only:
        bad = set()
        for key in ("no_window", "misaligned_window", "window_disputed"):
            bad.update(x for x in (cfg.get("seat_flags", {}).get(key) or []) if isinstance(x, str))
        win = [s.seat for s in seats if s.position == "window" and s.seat not in bad]
        nowin = [x for x in (cfg.get("seat_flags", {}).get("no_window") or []) if isinstance(x, str)]
        offset = [x for x in (cfg.get("seat_flags", {}).get("misaligned_window") or []) if isinstance(x, str)]
        why = "Window seats (A and F) with a window lined up with the seat."
        notes = []
        if nowin:
            notes.append(f"No window at all: {', '.join(nowin)}")
        if offset:
            notes.append(f"window set off from the seat: {', '.join(offset)}")
        out["window"] = {"label": "Window view", "kind": "good", "seats": win, "why": why,
                         "caveat": ("Avoid these: " + "; ".join(notes) + ".") if notes else "Our sources list no seats without a window on this aircraft."}

    # Smoother ride: over the wing.
    wr = wing_rows(cabin)
    if wr:
        out["smooth"] = {"label": "Smoother ride", "kind": "good", "seats": [s.seat for s in seats if s.row in wr],
                         "why": f"{_rows_text(wr).capitalize()}, over the wing. Pilots say seats near the wings, close to the "
                                f"aircraft's centre of gravity, usually feel turbulence least.",
                         "caveat": "A rule of thumb, not a guarantee: every seat feels strong turbulence. Keep your belt on.",
                         "source": SMOOTH_SOURCE}

    # Quick exit: the first rows of your cabin.
    first_rows = []
    for cab in dict.fromkeys(s.cabin for s in seats):
        rows = sorted({s.row for s in seats if s.cabin == cab})
        first_rows += rows[:5] if cab == "Economy" else rows[:2]
    out["quick"] = {"label": "Quick exit", "kind": "good", "seats": [s.seat for s in seats if s.row in first_rows],
                    "why": f"{_rows_text(first_rows).capitalize()}: the first rows of each cabin, closest to the front door.",
                    "caveat": "At an aerobridge you leave by the front door. With stairs at a remote stand, the rear door may open too."}

    # Near the toilets (to avoid): rows next to the front and rear galleys and toilets.
    if not sections_only:
        rows = cabin.rows
        lav_rows: list[int] = []
        for fac in cfg.get("facilities", []):
            if fac.get("kind") in ("galley_lav", "lavatory"):
                lav_rows += rows[:1] if fac.get("position") == "front" else rows[-2:] if fac.get("position") == "rear" else []
        flagged = [x for x in (cfg.get("seat_flags", {}).get("lavatory_behind") or [])
                   if isinstance(x, str) and int("".join(c for c in x if c.isdigit())) not in lav_rows]
        near = [s.seat for s in seats if s.row in lav_rows] + flagged
        if near:
            out["toilets"] = {"label": "Away from toilets", "kind": "avoid", "seats": sorted(set(near), key=near.index),
                              "why": (f"{_rows_text(lav_rows).capitalize()}" if lav_rows else "Seats")
                                     + (f" and {', '.join(flagged)}" if flagged else "")
                                     + " sit next to the toilets and galley: more queues, noise and light.",
                              "caveat": "Based on where the galleys and toilets are on this layout."}

    # Family: exit rows are off limits for children.
    if exit_rows:
        out["family"] = {"label": "Travelling with children", "kind": "avoid",
                         "seats": [s.seat for s in seats if s.row in exit_rows],
                         "why": f"Children can't sit in exit rows ({_rows_text(exit_rows)}). Any other row works; a three-seat block "
                                "(A–C or D–F) keeps a family together.",
                         "caveat": "Bassinet positions aren't in our data; ask the airline."}
    return out


def best_seats_md(title: str, recs: dict[str, dict[str, Any]]) -> list[str]:
    """Short 'Best seats for…' list used on the page and in the Markdown twin."""
    lines = []
    for key in ("legroom", "window", "smooth", "quick", "toilets", "family"):
        r = recs.get(key)
        if not r:
            continue
        label = {"toilets": "Avoid if you want quiet", "family": "With children"}.get(key, r["label"])
        lines.append(f"- **{label}:** {r['why']} {r.get('caveat', '')}".rstrip())
    return lines


def page_title(p_title: str, recs: dict[str, dict[str, Any]], has_no_window: bool) -> str:
    tail = "best seats, exit rows and seats without windows" if has_no_window else "best seats, exit rows and legroom"
    return f"{p_title}: {tail}"
