"""Weekly check of the outbound links in data/resources.json (run by the deploy workflow on Mondays).

Results go to data/linkcheck.json. Sites behind bot protection answer 403/429; those are reported as
'unverified', not broken. Only 404/410 and names that don't resolve count as broken; timeouts count as unverified.
"""
from __future__ import annotations

import datetime as dt
import json
import socket
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UA = "Mozilla/5.0 (compatible; MyLuckySeat link check; +https://myluckyseat.in)"


def urls(resources: dict) -> list[tuple[str, str]]:
    out = []
    for group in ("trackers", "airport", "turbulence", "seatmaps", "india"):
        for r in resources.get(group, []):
            out.append((f"{group}:{r['id']}", r.get("example") or r["url"]))
    for code, a in resources["airlines"].items():
        out.append((f"{code}:checkin", a["checkin"]["url"]))
        out.append((f"{code}:checkin_source", a["checkin"]["source"]))
        if a.get("baggage"):
            out.append((f"{code}:baggage", a["baggage"]))
    return out


def check(url: str) -> tuple[str, int | None]:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html,*/*"})
    try:
        with urllib.request.urlopen(req, timeout=25) as r:   # noqa: S310 (fixed https URLs from our own registry)
            return "ok", r.status
    except urllib.error.HTTPError as e:
        if e.code in (404, 410):
            return "broken", e.code
        return "unverified", e.code
    except urllib.error.URLError as e:
        # A name that doesn't resolve is broken; timeouts and dropped connections are usually bot
        # protection (IndiGo and Air India drop requests from cloud servers), so they stay unverified.
        if isinstance(getattr(e, "reason", None), socket.gaierror):
            return "broken", None
        return "unverified", None
    except (TimeoutError, ConnectionError, OSError):
        return "unverified", None


def main(force: bool = False) -> int:
    if not force and dt.date.today().weekday() != 0:
        print("linkcheck: runs on Mondays (use --force)")
        return 0
    resources = json.loads((ROOT / "data" / "resources.json").read_text())
    results = []
    for name, url in urls(resources):
        status, code = check(url)
        results.append({"name": name, "url": url, "status": status, "http": code})
        print(f"{status:10} {code!s:5} {name:28} {url}")
    broken = [r for r in results if r["status"] == "broken"]
    (ROOT / "data" / "linkcheck.json").write_text(json.dumps(
        {"checked_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(), "broken": len(broken),
         "results": results}, indent=1) + "\n")
    if broken:
        print(f"::warning::{len(broken)} outbound link(s) look broken: " + ", ".join(r["name"] for r in broken))
    return 0


if __name__ == "__main__":
    sys.exit(main(force="--force" in sys.argv))
