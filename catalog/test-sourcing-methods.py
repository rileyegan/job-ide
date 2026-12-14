#!/usr/bin/env python3
"""Compare the standard search with two ways that do not scale.

1. Standard. search-careers.py picks GET, POST, or page-only from the system.
2. Slug guess. Try the short name on Ashby, then Greenhouse, then Lever.
3. Careers link. Open the company website and follow a careers or jobs link.

The script prints counts. It does not write the catalog.
"""

from __future__ import annotations

import importlib.util
import json
import os
import re
import sqlite3
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DB_PATH = ROOT / "job-boards.sqlite"
YC_PATH = ROOT / "yc-companies.json"

def load_script(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / filename)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


discover = load_script("discover_career_pages", "discover-career-pages.py")
search = load_script("search_careers", "search-careers.py")


def agent() -> str:
    value = os.environ.get("JOB_IDE_USER_AGENT", "").strip()
    if not value:
        raise SystemExit("Set JOB_IDE_USER_AGENT to your name and email.")
    return value


def fetch_json(url: str, ua: str):
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return "error", None
    request = urllib.request.Request(url, headers={"User-Agent": ua, "Accept": "application/json"})
    try:
        # Scheme checked above; callers pass fixed API hosts from this test script.
        # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected
        with urllib.request.urlopen(request, timeout=20) as response:
            body = response.read()
            return response.status, json.loads(body.decode("utf-8", "replace"))
    except Exception as exc:
        return getattr(exc, "code", "error"), None


def job_count(payload) -> int | None:
    if isinstance(payload, dict):
        jobs = payload.get("jobs")
        if isinstance(jobs, list):
            return len(jobs)
        content = payload.get("content")
        if isinstance(content, list):
            return len(content)
        result = payload.get("result")
        if isinstance(result, list):
            return len(result)
    if isinstance(payload, list):
        return len([item for item in payload if isinstance(item, dict) and (item.get("text") or item.get("title") or item.get("id"))])
    return None


def board_url(system: str, slug: str) -> str | None:
    if system == "Ashby":
        return f"https://api.ashbyhq.com/posting-api/job-board/{slug}"
    if system == "Greenhouse":
        return f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=false"
    if system == "Lever":
        return f"https://api.lever.co/v0/postings/{slug}?mode=json"
    return None


def slug_forms(name: str, yc_slug: str | None) -> list[str]:
    hyphen = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    compact = re.sub(r"[^a-z0-9]+", "", name.lower())
    forms = []
    for slug in (yc_slug, hyphen, compact):
        if slug and slug not in forms and 2 <= len(slug) <= 40:
            forms.append(slug)
    return forms[:2]


def try_slugs(name: str, yc_slug: str | None, ua: str) -> tuple[str, str, int] | None:
    for slug in slug_forms(name, yc_slug):
        for system in ("Ashby", "Greenhouse", "Lever"):
            url = board_url(system, slug)
            if url is None:
                continue
            status, payload = fetch_json(url, ua)
            count = job_count(payload) if status == 200 else None
            if count is not None and count > 0:
                return system, slug, count
    return None


def try_website(website: str, ua: str) -> tuple[str, str] | None:
    try:
        status, final_url, html = discover.fetch(website, ua)
    except Exception:
        return None
    if status < 200 or status >= 300:
        return None
    careers = discover.choose_careers_link(final_url, html)
    if not careers:
        return None
    try:
        career_status, career_final, _body = discover.fetch(careers, ua)
    except Exception:
        return None
    if career_status < 200 or career_status >= 300:
        return None
    system, plugin_class = discover.classify_url(career_final)
    return system, plugin_class


def test_known_boards(connection: sqlite3.Connection, ua: str) -> dict[str, int]:
    hits = {"jobs": 0, "empty": 0, "failed": 0}
    print("known board")
    for name, system, url in connection.execute(
        "SELECT c.name, b.system_name, b.list_url FROM company_board b JOIN company c ON c.company_id = b.company_id"
    ):
        result = search.search_stored(system, url, ua)
        if result["verdict"] == "rows":
            hits["jobs"] += 1
            label = f"{result['jobs']} jobs"
        elif result["verdict"] in ("empty", "front_door"):
            hits["empty"] += 1
            label = search.label(result)
        else:
            hits["failed"] += 1
            label = search.label(result)
        print(f"  {name}\t{system}\t{result['method']}\t{label}")
    return hits


def sample_yc(limit: int) -> list[dict]:
    payload = json.loads(YC_PATH.read_text())
    chosen = []
    seen_regions = set()
    for company in payload:
        region = (company.get("regions") or ["Unknown"])[0]
        if region in seen_regions:
            continue
        if not company.get("website") or not company.get("name"):
            continue
        seen_regions.add(region)
        chosen.append(company)
        if len(chosen) >= limit:
            break
    return chosen


def test_name_only(companies: list[dict], ua: str) -> dict[str, int]:
    hits = {"slug": 0, "website": 0, "neither": 0}
    print("name only")
    for company in companies:
        name = company["name"]
        region = (company.get("regions") or ["?"])[0]
        slug_hit = try_slugs(name, company.get("slug"), ua)
        site_hit = try_website(company["website"], ua)
        if slug_hit:
            hits["slug"] += 1
            print(f"  {name}\t{region}\tslug {slug_hit[0]} {slug_hit[1]} {slug_hit[2]} jobs")
        elif site_hit:
            hits["website"] += 1
            print(f"  {name}\t{region}\twebsite {site_hit[0]} {site_hit[1]}")
        else:
            hits["neither"] += 1
            print(f"  {name}\t{region}\tnone")
    return hits


def main() -> None:
    ua = agent()
    connection = sqlite3.connect(DB_PATH)
    known = test_known_boards(connection, ua)
    sample = sample_yc(12)
    named = test_name_only(sample, ua)
    print("summary")
    print(
        f"known boards with jobs {known['jobs']}, empty {known['empty']}, failed {known['failed']}"
    )
    print(
        f"name-only sample {len(sample)}: slug hit {named['slug']}, "
        f"website only {named['website']}, neither {named['neither']}"
    )


if __name__ == "__main__":
    main()
