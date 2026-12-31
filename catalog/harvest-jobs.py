#!/usr/bin/env python3
"""Find each company's job list once, then refetch it on a schedule.

Two steps, both through polite-fetch.py:

  discover  Open the company website, find the careers page, and read which
            job system it uses (Greenhouse, Lever, Ashby, Workday, Apple,
            Taleo, jobs2web, and others) from the links and scripts on the
            page. Verify the system's list with one call. Record the board
            only when that call answers.
  fetch     Refetch each recorded board no more than once per --min-hours.
            Large paged lists (Workday, Apple, Taleo, jobs2web) resume where
            the last run stopped. An opening is marked missing only after a
            full pass that no longer lists it.

Results go to jobs.sqlite next to this file. It is local and gitignored.

Usage:
  JOB_IDE_USER_AGENT="Your Name you@example.com" python3 harvest-jobs.py websites
  JOB_IDE_USER_AGENT="Your Name you@example.com" python3 harvest-jobs.py seed
  JOB_IDE_USER_AGENT="Your Name you@example.com" python3 harvest-jobs.py discover --limit 50
  JOB_IDE_USER_AGENT="Your Name you@example.com" python3 harvest-jobs.py discover --site "Cursor=https://cursor.com"
  JOB_IDE_USER_AGENT="Your Name you@example.com" python3 harvest-jobs.py fetch
  python3 harvest-jobs.py status
  python3 harvest-jobs.py --self-check
"""

from __future__ import annotations

import argparse
import html as html_lib
import importlib.util
import json
import os
import re
import sqlite3
import sys
import time
import urllib.parse
import uuid
# Personio replies are refused when they declare a DOCTYPE or ENTITY (see read_personio).
# nosemgrep: python.lang.security.use-defused-xml.use-defused-xml
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
JOBS_DB = ROOT / "jobs.sqlite"
CATALOG_DB = ROOT / "job-boards.sqlite"
YC_PATH = ROOT / "yc-companies.json"
SEC_PATH = ROOT / "sec-company-tickers.json"
SEC_SITES = ROOT / "sec-websites.json"


def load_script(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / filename)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


polite = load_script("polite_fetch", "polite-fetch.py")
discover_pages = load_script("discover_career_pages", "discover-career-pages.py")

SCHEMA = """
CREATE TABLE IF NOT EXISTS company_site (
  company_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  website TEXT NOT NULL,
  source TEXT NOT NULL
);

-- One row per discovery attempt. A company is not rechecked inside --recheck-days.
CREATE TABLE IF NOT EXISTS discovery (
  company_id TEXT NOT NULL,
  attempted_at TEXT NOT NULL,
  outcome TEXT NOT NULL,
  careers_url TEXT,
  systems TEXT,
  requests INTEGER NOT NULL,
  note TEXT,
  PRIMARY KEY (company_id, attempted_at)
);

-- A job list we can read. status is the last verification or fetch result.
CREATE TABLE IF NOT EXISTS board (
  board_id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  company_name TEXT NOT NULL,
  system TEXT NOT NULL,
  token TEXT NOT NULL,
  source TEXT NOT NULL,
  found_on TEXT,
  status TEXT NOT NULL,
  jobs_last INTEGER,
  sweep INTEGER NOT NULL DEFAULT 1,
  cursor INTEGER NOT NULL DEFAULT 0,
  last_fetch_at TEXT,
  next_fetch_at TEXT,
  note TEXT
);

-- A system we recognised on a careers page but cannot read yet.
CREATE TABLE IF NOT EXISTS detected_system (
  company_id TEXT NOT NULL,
  system TEXT NOT NULL,
  token TEXT NOT NULL,
  found_on TEXT NOT NULL,
  detected_at TEXT NOT NULL,
  PRIMARY KEY (company_id, system, token)
);

-- live: the latest pass listed it. missing: a full pass after it was seen did not.
CREATE TABLE IF NOT EXISTS opening (
  board_id TEXT NOT NULL REFERENCES board (board_id),
  external_id TEXT NOT NULL,
  title TEXT NOT NULL,
  location TEXT,
  workplace TEXT,
  posted TEXT,
  url TEXT,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  seen_sweep INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('live', 'missing')),
  PRIMARY KEY (board_id, external_id)
);

CREATE TABLE IF NOT EXISTS host_state (
  host TEXT PRIMARY KEY,
  pause_until REAL NOT NULL,
  reason TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS validator (
  url TEXT PRIMARY KEY,
  etag TEXT,
  last_modified TEXT
);

CREATE TABLE IF NOT EXISTS request_log (
  at TEXT NOT NULL,
  host TEXT NOT NULL,
  method TEXT NOT NULL,
  url TEXT NOT NULL,
  status INTEGER,
  outcome TEXT NOT NULL,
  bytes INTEGER NOT NULL
);
"""


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def agent() -> str:
    value = os.environ.get("JOB_IDE_USER_AGENT", "").strip()
    if "@" not in value:
        raise SystemExit("Set JOB_IDE_USER_AGENT to your name and email.")
    return value


def connect() -> sqlite3.Connection:
    connection = sqlite3.connect(JOBS_DB)
    connection.row_factory = sqlite3.Row
    connection.executescript(SCHEMA)
    return connection


def make_gate(connection: sqlite3.Connection, budget: int, host_budget: int):
    hosts = {
        row["host"]: {"pause_until": row["pause_until"], "reason": row["reason"]}
        for row in connection.execute("SELECT * FROM host_state")
    }
    validators = {
        row["url"]: {"etag": row["etag"], "last_modified": row["last_modified"]}
        for row in connection.execute("SELECT * FROM validator")
    }
    return polite.Polite(agent(), hosts, validators, budget=budget, host_budget=host_budget)


class Unconditional:
    """Wraps a gate so every GET skips ETag checks. A board with no stored rows must get a full list."""

    def __init__(self, gate) -> None:
        self.gate = gate

    def request(self, url: str, *args, **kwargs):
        kwargs["conditional"] = False
        return self.gate.request(url, *args, **kwargs)

    def __getattr__(self, name: str):
        return getattr(self.gate, name)


def save_gate(connection: sqlite3.Connection, gate) -> None:
    for host, state in gate.host_state.items():
        connection.execute(
            "INSERT OR REPLACE INTO host_state (host, pause_until, reason) VALUES (?, ?, ?)",
            (host, state["pause_until"], state["reason"]),
        )
    for url, saved in gate.validators.items():
        connection.execute(
            "INSERT OR REPLACE INTO validator (url, etag, last_modified) VALUES (?, ?, ?)",
            (url, saved.get("etag"), saved.get("last_modified")),
        )
    connection.executemany(
        "INSERT INTO request_log (at, host, method, url, status, outcome, bytes) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [(r["at"], r["host"], r["method"], r["url"], r["status"], r["outcome"], r["bytes"]) for r in gate.log],
    )
    gate.log.clear()
    connection.commit()


# ---------------------------------------------------------------------------
# Readers. Each turns a board token into openings. A token is what the system
# needs to find the list: a Greenhouse board name, a Workday host/tenant/site.
# ---------------------------------------------------------------------------

class ReadResult:
    def __init__(self, outcome: str, openings: list[dict] | None = None, complete: bool = True,
                 cursor: int = 0, note: str = "") -> None:
        self.outcome = outcome
        self.openings = openings or []
        self.complete = complete
        self.cursor = cursor
        self.note = note


def _fail(reply) -> ReadResult:
    return ReadResult(reply.outcome, note=f"{reply.status or ''} {reply.note}".strip())


def read_greenhouse(gate, token: str, cursor: int, max_pages: int) -> ReadResult:
    reply = gate.request(f"https://boards-api.greenhouse.io/v1/boards/{urllib.parse.quote(token)}/jobs?content=false")
    if reply.outcome == "not_modified":
        return ReadResult("not_modified")
    if not reply.ok:
        return _fail(reply)
    rows = []
    for job in reply.json().get("jobs") or []:
        rows.append({
            "external_id": str(job.get("id")),
            "title": job.get("title") or "",
            "location": (job.get("location") or {}).get("name"),
            "workplace": None,
            "posted": job.get("first_published") or job.get("updated_at"),
            "url": job.get("absolute_url"),
        })
    return ReadResult("ok", rows)


def read_lever(gate, token: str, cursor: int, max_pages: int) -> ReadResult:
    reply = gate.request(f"https://api.lever.co/v0/postings/{urllib.parse.quote(token)}?mode=json")
    if reply.outcome == "not_modified":
        return ReadResult("not_modified")
    if not reply.ok:
        return _fail(reply)
    payload = reply.json()
    if not isinstance(payload, list):
        return ReadResult("not_a_list")
    rows = []
    for job in payload:
        created = job.get("createdAt")
        rows.append({
            "external_id": str(job.get("id")),
            "title": job.get("text") or "",
            "location": (job.get("categories") or {}).get("location"),
            "workplace": job.get("workplaceType"),
            "posted": datetime.fromtimestamp(created / 1000, timezone.utc).strftime("%Y-%m-%d") if created else None,
            "url": job.get("hostedUrl"),
        })
    return ReadResult("ok", rows)


def read_ashby(gate, token: str, cursor: int, max_pages: int) -> ReadResult:
    reply = gate.request(f"https://api.ashbyhq.com/posting-api/job-board/{urllib.parse.quote(token)}")
    if reply.outcome == "not_modified":
        return ReadResult("not_modified")
    if not reply.ok:
        return _fail(reply)
    rows = []
    for job in reply.json().get("jobs") or []:
        rows.append({
            "external_id": str(job.get("id")),
            "title": job.get("title") or "",
            "location": job.get("location"),
            "workplace": job.get("workplaceType") or ("Remote" if job.get("isRemote") else None),
            "posted": job.get("publishedAt"),
            "url": job.get("jobUrl"),
        })
    return ReadResult("ok", rows)


def read_bamboohr(gate, token: str, cursor: int, max_pages: int) -> ReadResult:
    reply = gate.request(f"https://{token}.bamboohr.com/careers/list", headers={"Accept": "application/json"})
    if reply.outcome == "not_modified":
        return ReadResult("not_modified")
    if not reply.ok:
        return _fail(reply)
    try:
        payload = reply.json()
    except ValueError:
        return ReadResult("not_a_list")
    rows = []
    for job in payload.get("result") or []:
        place = job.get("location") or {}
        rows.append({
            "external_id": str(job.get("id")),
            "title": job.get("jobOpeningName") or "",
            "location": ", ".join(x for x in (place.get("city"), place.get("state")) if x) or None,
            "workplace": "Remote" if job.get("isRemote") else None,
            "posted": None,
            "url": f"https://{token}.bamboohr.com/careers/{job.get('id')}",
        })
    return ReadResult("ok", rows)


def read_workable(gate, token: str, cursor: int, max_pages: int) -> ReadResult:
    reply = gate.request(f"https://apply.workable.com/api/v1/widget/accounts/{urllib.parse.quote(token)}")
    if reply.outcome == "not_modified":
        return ReadResult("not_modified")
    if not reply.ok:
        return _fail(reply)
    rows = []
    for job in reply.json().get("jobs") or []:
        rows.append({
            "external_id": str(job.get("shortcode") or job.get("id")),
            "title": job.get("title") or "",
            "location": ", ".join(x for x in (job.get("city"), job.get("country")) if x) or None,
            "workplace": "Remote" if job.get("telecommuting") else None,
            "posted": job.get("published_on"),
            "url": job.get("url"),
        })
    return ReadResult("ok", rows)


def read_recruitee(gate, token: str, cursor: int, max_pages: int) -> ReadResult:
    reply = gate.request(f"https://{token}.recruitee.com/api/offers/")
    if reply.outcome == "not_modified":
        return ReadResult("not_modified")
    if not reply.ok:
        return _fail(reply)
    rows = []
    for job in reply.json().get("offers") or []:
        rows.append({
            "external_id": str(job.get("id")),
            "title": job.get("title") or "",
            "location": job.get("location"),
            "workplace": "Remote" if job.get("remote") else None,
            "posted": job.get("published_at"),
            "url": job.get("careers_url"),
        })
    return ReadResult("ok", rows)


def read_breezy(gate, token: str, cursor: int, max_pages: int) -> ReadResult:
    reply = gate.request(f"https://{token}.breezy.hr/json")
    if reply.outcome == "not_modified":
        return ReadResult("not_modified")
    if not reply.ok:
        return _fail(reply)
    payload = reply.json()
    if not isinstance(payload, list):
        return ReadResult("not_a_list")
    rows = []
    for job in payload:
        rows.append({
            "external_id": str(job.get("id")),
            "title": job.get("name") or "",
            "location": (job.get("location") or {}).get("name"),
            "workplace": "Remote" if (job.get("location") or {}).get("is_remote") else None,
            "posted": job.get("published_date"),
            "url": job.get("url"),
        })
    return ReadResult("ok", rows)


def read_personio(gate, token: str, cursor: int, max_pages: int) -> ReadResult:
    host, _, slug = token.partition("|")
    reply = gate.request(f"https://{slug}.jobs.personio.{host}/xml?language=en")
    if reply.outcome == "not_modified":
        return ReadResult("not_modified")
    if not reply.ok:
        return _fail(reply)
    try:
        head = reply.body[:4096].lstrip().upper()
        if "<!DOCTYPE" in head or "<!ENTITY" in head:
            return ReadResult("not_a_list")
        root = ET.fromstring(reply.body)
    except ET.ParseError:
        return ReadResult("not_a_list")
    rows = []
    for position in root.iter("position"):
        job_id = position.findtext("id") or ""
        rows.append({
            "external_id": job_id,
            "title": position.findtext("name") or "",
            "location": position.findtext("office"),
            "workplace": None,
            "posted": position.findtext("createdAt"),
            "url": f"https://{slug}.jobs.personio.{host}/job/{job_id}",
        })
    return ReadResult("ok", rows)


def read_workday(gate, token: str, cursor: int, max_pages: int) -> ReadResult:
    """token is host|tenant|site. Pages of 20. Resumes from cursor."""
    host, tenant, site = token.split("|")
    url = f"https://{host}/wday/cxs/{tenant}/{site}/jobs"
    rows: list[dict] = []
    seen: set[str] = set()
    offset = cursor
    for _ in range(max_pages):
        body = json.dumps({"appliedFacets": {}, "limit": 20, "offset": offset, "searchText": ""}).encode()
        reply = gate.request(url, "POST", body, {"Content-Type": "application/json", "Accept": "application/json"})
        if not reply.ok:
            if rows:
                return ReadResult("ok", rows, complete=False, cursor=offset, note=reply.outcome)
            return _fail(reply)
        page = reply.json().get("jobPostings") or []
        paths = [job.get("externalPath") for job in page]
        if not page or all(path in seen for path in paths):
            return ReadResult("ok", rows, complete=True, cursor=0)
        for job in page:
            path = job.get("externalPath") or ""
            seen.add(path)
            rows.append({
                "external_id": path.rsplit("_", 1)[-1] if "_" in path else path,
                "title": job.get("title") or "",
                "location": job.get("locationsText"),
                "workplace": None,
                "posted": job.get("postedOn"),
                "url": f"https://{host}/{site}{path}",
            })
        if len(page) < 20:
            return ReadResult("ok", rows, complete=True, cursor=0)
        offset += 20
    return ReadResult("ok", rows, complete=False, cursor=offset)


APPLE_PAGE = "https://jobs.apple.com/en-us/search?location=united-states-USA"


def read_apple(gate, token: str, cursor: int, max_pages: int) -> ReadResult:
    """token is the location filter, such as postLocation-USA. Pages of 20."""
    session = gate.session()
    first = gate.request(APPLE_PAGE, conditional=False, opener=session, max_bytes=5_000_000)
    if not first.ok:
        return _fail(first)
    csrf = gate.request("https://jobs.apple.com/api/v1/CSRFToken", conditional=False, opener=session,
                        headers={"Accept": "application/json"})
    secret = csrf.headers.get("x-apple-csrf-token") if csrf.ok else None
    if not secret:
        return ReadResult("failed", note="no CSRF header")
    rows: list[dict] = []
    page = cursor or 1
    for _ in range(max_pages):
        body = json.dumps({
            "query": "",
            "filters": {"locations": [token]},
            "page": page,
            "locale": "en-us",
            "sort": "",
            "format": {"longDate": "MMMM D, YYYY", "mediumDate": "MMM D, YYYY"},
        }).encode()
        reply = gate.request(
            "https://jobs.apple.com/api/v1/search",
            "POST",
            body,
            {
                "Accept": "application/json",
                "Content-Type": "application/json",
                "X-Apple-CSRF-Token": secret,
                "locale": "en_US",
                "browserLocale": "en-us",
                "x-b3-traceid": str(uuid.uuid4()),
                "Origin": "https://jobs.apple.com",
                "Referer": APPLE_PAGE,
            },
            opener=session,
        )
        if not reply.ok:
            if rows:
                return ReadResult("ok", rows, complete=False, cursor=page, note=reply.outcome)
            return _fail(reply)
        result = reply.json().get("res") or {}
        batch = result.get("searchResults") or []
        if not batch:
            return ReadResult("ok", rows, complete=True, cursor=0)
        for job in batch:
            places = job.get("locations") or []
            slug = job.get("transformedPostingTitle") or ""
            rows.append({
                "external_id": str(job.get("id")),
                "title": job.get("postingTitle") or "",
                "location": "; ".join(p.get("name") or "" for p in places) or None,
                "workplace": "Remote" if job.get("homeOffice") else None,
                "posted": job.get("postDateInGMT"),
                "url": f"https://jobs.apple.com/en-us/details/{job.get('positionId')}/{slug}",
            })
        total = result.get("totalRecords") or 0
        if page * 20 >= total:
            return ReadResult("ok", rows, complete=True, cursor=0)
        page += 1
    return ReadResult("ok", rows, complete=False, cursor=page)


def read_jsonld(gate, token: str, cursor: int, max_pages: int) -> ReadResult:
    """token is a careers page URL whose HTML carries schema.org JobPosting data."""
    reply = gate.request(token, max_bytes=2_000_000)
    if reply.outcome == "not_modified":
        return ReadResult("not_modified")
    if not reply.ok:
        return _fail(reply)
    return ReadResult("ok", jsonld_postings(reply.text(), token))


_TALEO_HOST = re.compile(r"^[a-z0-9-]+\.taleo\.net$")
_TALEO_SECTION = re.compile(r"^[A-Za-z0-9]+$")
_JOBS2WEB_HOST = re.compile(r"^[a-z0-9-]+\.jobs2web\.com$")
_DATE = re.compile(r"^[A-Z][a-z]{2} \d{1,2}, \d{4}$")
_JOB_NUMBER = re.compile(r"^\d{4,}(?:-\d+)?$")


def _js_strings(text: str, marker: str) -> list[str]:
    """Read the single-quoted strings in one Taleo fillList call."""
    start = text.find(marker)
    if start < 0:
        alt = marker.replace("'", '"')
        start = text.find(alt)
        if start < 0:
            return []
        quote = '"'
    else:
        quote = "'"
    i = text.find("[", start)
    if i < 0:
        return []
    i += 1
    vals: list[str] = []
    while i < len(text):
        while i < len(text) and text[i] in " \n\r\t,":
            i += 1
        if i >= len(text) or text[i] == "]":
            break
        if text[i] != quote:
            break
        i += 1
        buf: list[str] = []
        while i < len(text):
            char = text[i]
            if char == "\\" and i + 1 < len(text):
                buf.append(text[i + 1])
                i += 2
                continue
            if char == quote:
                i += 1
                break
            buf.append(char)
            i += 1
        raw = "".join(buf)
        vals.append(html_lib.unescape(urllib.parse.unquote(raw)))
    return vals


def taleo_openings(page_html: str, host: str, section: str) -> tuple[list[dict], int | None]:
    """Jobs embedded in a Taleo career-section list. Total is the 'N jobs found' count."""
    marker = "api.fillList('requisitionListInterface', 'listRequisition',"
    vals = _js_strings(page_html, marker)
    starts: list[int] = []
    for i in range(0, max(0, len(vals) - 4)):
        ident, title = vals[i], vals[i + 1]
        if not ident.isdigit() or len(ident) < 4 or len(title) < 3 or not re.search(r"[A-Za-z]", title):
            continue
        if vals[i + 2] == ident and vals[i + 3] == title and vals[i + 4] == ident:
            starts.append(i)
    rows: list[dict] = []
    seen: set[str] = set()
    for n, start in enumerate(starts):
        end = starts[n + 1] if n + 1 < len(starts) else len(vals)
        chunk = vals[start:end]
        taleo_id, title = chunk[0], chunk[1].strip()
        req = next((field for field in chunk[5:] if _JOB_NUMBER.match(field) and field != taleo_id), "")
        external = req or taleo_id
        if external in seen or not title:
            continue
        seen.add(external)
        posted = next((field for field in chunk if _DATE.match(field)), None)
        location = next(
            (field.strip() for field in chunk
             if field and field.strip() != title and not _DATE.match(field) and len(field) < 120
             and ("Chicago" in field or "County" in field or " IL" in field or "Washington" in field)),
            None,
        )
        job_key = req or taleo_id
        rows.append({
            "external_id": f"{section}:{external}",
            "title": title,
            "location": location,
            "workplace": None,
            "posted": posted,
            "url": f"https://{host}/careersection/{section}/jobdetail.ftl?job={urllib.parse.quote(job_key)}&lang=en",
        })
    found = re.search(r"(\d+)\s+jobs found", page_html, re.I)
    return rows, int(found.group(1)) if found else None


def _hidden_fields(page_html: str) -> dict[str, str]:
    fields: dict[str, str] = {}
    for match in re.finditer(r"<input[^>]*>", page_html, re.I):
        tag = match.group(0)
        name = re.search(r'name="([^"]+)"', tag)
        if not name:
            continue
        kind = re.search(r'type="([^"]+)"', tag)
        if kind and kind.group(1).lower() not in ("hidden", "text"):
            continue
        value = re.search(r'value="([^"]*)"', tag)
        fields[html_lib.unescape(name.group(1))] = html_lib.unescape(value.group(1)) if value else ""
    return fields


def _taleo_sections(gate, host: str, session) -> list[str]:
    """Career-section ids linked from the Taleo host. Empty when the host names none."""
    reply = gate.request(f"https://{host}/", conditional=False, opener=session, max_bytes=1_500_000)
    text = reply.text() if reply.ok else ""
    if reply.ok:
        text += " " + (reply.url or "")
    found = re.findall(r"/careersection/([A-Za-z0-9]+)/", text)
    sections: list[str] = []
    for section in found:
        if section not in sections:
            sections.append(section)
    return sections


def _read_taleo_section(gate, host: str, section: str, cursor: int, max_pages: int, session) -> ReadResult:
    list_url = f"https://{host}/careersection/{section}/jobsearch.ftl?lang=en"
    reply = gate.request(list_url, conditional=False, opener=session, max_bytes=2_000_000)
    if not reply.ok:
        list_url = f"https://{host}/careersection/{section}/joblist.ftl?lang=en"
        reply = gate.request(list_url, conditional=False, opener=session, max_bytes=2_000_000)
    if not reply.ok:
        return _fail(reply)
    text = reply.text()
    rows, total = taleo_openings(text, host, section)
    if not rows and total is None:
        return ReadResult("not_a_list", note="no Taleo job list on the page")
    page_url = reply.url or list_url
    # The list's own page-size control. 100 is the largest size the form offers.
    if total is not None and len(rows) < total:
        fields = _hidden_fields(text)
        fields["dropListSize"] = "100"
        fields["listRequisition.size"] = "100"
        fields["rlPager.currentPage"] = "1"
        fields["ftlinterfaceid"] = "requisitionListInterface"
        fields["ftlscriptid"] = "actNbElementByPage"
        bigger = gate.request(
            page_url,
            "POST",
            urllib.parse.urlencode(fields).encode(),
            {
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "text/html",
                "Referer": page_url,
            },
            opener=session,
            max_bytes=2_000_000,
            conditional=False,
        )
        if bigger.ok:
            more, more_total = taleo_openings(bigger.text(), host, section)
            if len(more) > len(rows):
                rows, total, text, page_url = more, more_total or total, bigger.text(), bigger.url or page_url
    # cursor is the next page. Page 1 is the GET above. A resumed pass keeps
    # earlier pages, which were stored on the same sweep.
    page = cursor or 1
    pages_read = 0 if cursor else 1
    if cursor:
        rows = []
    seen = {row["external_id"] for row in rows}
    page_size = max(len(rows), 1)
    while total is not None and page * page_size < total and pages_read < max_pages:
        page += 1
        fields = _hidden_fields(text)
        fields["dropListSize"] = "100"
        fields["rlPager.currentPage"] = str(page)
        fields["ftlinterfaceid"] = "requisitionListInterface"
        fields["ftlscriptid"] = "rlPager"
        nxt = gate.request(
            page_url,
            "POST",
            urllib.parse.urlencode(fields).encode(),
            {
                "Content-Type": "application/x-www-form-urlencoded",
                "Accept": "text/html",
                "Referer": page_url,
            },
            opener=session,
            max_bytes=2_000_000,
            conditional=False,
        )
        if not nxt.ok:
            kept = rows
            return ReadResult("ok", kept, complete=False, cursor=page, note=nxt.outcome) if kept else _fail(nxt)
        more, total_now = taleo_openings(nxt.text(), host, section)
        if total_now is not None:
            total = total_now
        added = 0
        for row in more:
            if row["external_id"] not in seen:
                seen.add(row["external_id"])
                rows.append(row)
                added += 1
        text = nxt.text()
        page_url = nxt.url or page_url
        pages_read += 1
        if added == 0:
            break
    complete = total is None or (not cursor and len(seen) >= total) or (cursor and pages_read > 0 and page * page_size >= (total or 0))
    if total is not None and not cursor and len(seen) < total and pages_read >= max_pages:
        complete = False
    next_cursor = 0 if complete else page + 1
    return ReadResult("ok", rows, complete=complete, cursor=next_cursor)


def read_taleo(gate, token: str, cursor: int, max_pages: int) -> ReadResult:
    """token is host or host|section. A host with no section reads each section it links."""
    host, _, section = token.partition("|")
    host = host.lower()
    if not _TALEO_HOST.match(host) or (section and not _TALEO_SECTION.match(section)):
        return ReadResult("failed", note="Taleo token is not a career-section host")
    session = gate.session()
    sections = [section] if section else _taleo_sections(gate, host, session)
    if not sections:
        return ReadResult("not_a_list", note="no career section on the Taleo host")
    rows: list[dict] = []
    complete = True
    last_fail: ReadResult | None = None
    for item in sections:
        read = _read_taleo_section(gate, host, item, cursor if section else 0, max_pages, session)
        if read.outcome != "ok":
            last_fail = read
            complete = False
            continue
        rows.extend(read.openings)
        if not read.complete:
            complete = False
    if not rows and last_fail is not None:
        return last_fail
    return ReadResult("ok", rows, complete=complete, cursor=0 if complete else cursor)


def jobs2web_openings(page_html: str, host: str) -> list[dict]:
    """Jobs listed as tiles on a jobs2web search page."""
    rows: list[dict] = []
    seen: set[str] = set()
    for match in re.finditer(r'<li class="job-tile job-id-(\d+)[^"]*"[^>]*data-url="([^"]+)"', page_html):
        job_id, path = match.group(1), html_lib.unescape(match.group(2))
        if job_id in seen:
            continue
        end = page_html.find('<li class="job-tile', match.end())
        block = page_html[match.start(): end if end != -1 else match.start() + 8000]
        desk = block.split("sub-section-tablet")[0]
        title_match = re.search(r'class="jobTitle-link[^"]*"[^>]*>\s*([^<]+)', desk)
        if not title_match:
            continue
        def field(name: str, source: str = block, ident: str = job_id) -> str:
            found = re.search(rf'id="job-{ident}-desktop-section-{name}-value">(.*?)</div>', source, re.S)
            if not found:
                return ""
            return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", found.group(1))).strip()
        req = field("customfield2")
        seen.add(job_id)
        rows.append({
            "external_id": job_id,
            "title": html_lib.unescape(re.sub(r"\s+", " ", title_match.group(1)).strip()),
            "location": field("location") or None,
            "workplace": None,
            "posted": field("date") or None,
            "url": urllib.parse.urljoin(f"https://{host}/", path),
        })
    return rows


def read_jobs2web(gate, token: str, cursor: int, max_pages: int) -> ReadResult:
    """token is a jobs2web host. Pages of 25, walked by startrow."""
    host = token.lower().strip()
    if not _JOBS2WEB_HOST.match(host):
        return ReadResult("failed", note="jobs2web token is not a jobs2web host")
    rows: list[dict] = []
    seen: set[str] = set()
    start = cursor
    total = None
    for _ in range(max_pages):
        url = (
            f"https://{host}/search/?q=&sortColumn=referencedate"
            f"&sortDirection=desc&startrow={start}"
        )
        reply = gate.request(url, conditional=False, max_bytes=2_000_000)
        if not reply.ok:
            if rows:
                return ReadResult("ok", rows, complete=False, cursor=start, note=reply.outcome)
            return _fail(reply)
        text = reply.text()
        label = re.search(r"Showing\s+(\d+)\s+to\s+(\d+)\s+of\s+(\d+)\s+Jobs", text)
        if label:
            total = int(label.group(3))
        batch = jobs2web_openings(text, host)
        added = 0
        for row in batch:
            if row["external_id"] not in seen:
                seen.add(row["external_id"])
                rows.append(row)
                added += 1
        if not batch or added == 0:
            return ReadResult("ok", rows, complete=True, cursor=0)
        start += len(batch)
        if total is not None and start >= total:
            return ReadResult("ok", rows, complete=True, cursor=0)
        if len(batch) < 25 and total is None:
            return ReadResult("ok", rows, complete=True, cursor=0)
    complete = total is not None and len(rows) >= total
    return ReadResult("ok", rows, complete=complete, cursor=0 if complete else start)


READERS = {
    "Greenhouse": read_greenhouse,
    "Lever": read_lever,
    "Ashby": read_ashby,
    "Workday": read_workday,
    "Apple": read_apple,
    "BambooHR": read_bamboohr,
    "Workable": read_workable,
    "Recruitee": read_recruitee,
    "Breezy": read_breezy,
    "Personio": read_personio,
    "JobPosting markup": read_jsonld,
    "Taleo": read_taleo,
    "jobs2web": read_jobs2web,
}


# ---------------------------------------------------------------------------
# Fingerprints. Each pattern names a system and pulls its token out of a URL
# found in a link, iframe, or script on a careers page.
# ---------------------------------------------------------------------------

FINGERPRINTS: list[tuple[str, re.Pattern]] = [
    ("Greenhouse", re.compile(r"(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io/embed/job_board(?:/js)?\?for=([A-Za-z0-9_-]+)", re.I)),
    ("Greenhouse", re.compile(r"boards-api(?:\.eu)?\.greenhouse\.io/v1/boards/([A-Za-z0-9_-]+)", re.I)),
    ("Greenhouse", re.compile(r"(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io/([A-Za-z0-9_-]+)", re.I)),
    ("Lever", re.compile(r"jobs\.lever\.co/([A-Za-z0-9_.-]+)", re.I)),
    ("Ashby", re.compile(r"jobs\.ashbyhq\.com/([A-Za-z0-9_.%-]+)", re.I)),
    ("Ashby", re.compile(r"posting-api/job-board/([A-Za-z0-9_.%-]+)", re.I)),
    ("Workday", re.compile(r"([a-z0-9-]+\.wd\d+\.myworkdayjobs\.com)/(?:[a-z]{2}-[A-Z]{2}/)?([A-Za-z0-9_-]+)", re.I)),
    ("BambooHR", re.compile(r"//([a-z0-9-]+)\.bamboohr\.com", re.I)),
    ("Workable", re.compile(r"apply\.workable\.com/([A-Za-z0-9_-]+)", re.I)),
    ("Recruitee", re.compile(r"//([a-z0-9-]+)\.recruitee\.com", re.I)),
    ("Breezy", re.compile(r"//([a-z0-9-]+)\.breezy\.hr", re.I)),
    ("Personio", re.compile(r"//([a-z0-9-]+)\.jobs\.personio\.(de|com)", re.I)),
    ("SmartRecruiters", re.compile(r"(?:jobs|careers)\.smartrecruiters\.com/([A-Za-z0-9_-]+)", re.I)),
    ("iCIMS", re.compile(r"//([a-z0-9-]+)\.icims\.com", re.I)),
    ("Taleo", re.compile(r"//([a-z0-9-]+\.taleo\.net)(?:/careersection/([A-Za-z0-9]+))?", re.I)),
    ("jobs2web", re.compile(r"//([a-z0-9-]+\.jobs2web\.com)", re.I)),
    ("SuccessFactors", re.compile(r"//([a-z0-9-]+\.successfactors\.(?:com|eu))", re.I)),
    ("Oracle Recruiting", re.compile(r"//([a-z0-9-]+\.fa\.[a-z0-9-]+\.oraclecloud\.com)", re.I)),
    ("Jobvite", re.compile(r"jobs\.jobvite\.com/([A-Za-z0-9_-]+)", re.I)),
    ("Teamtailor", re.compile(r"//([a-z0-9-]+)\.teamtailor\.com", re.I)),
    ("Rippling", re.compile(r"ats\.rippling\.com/([A-Za-z0-9_-]+)", re.I)),
    ("Gem", re.compile(r"jobs\.gem\.com/([A-Za-z0-9_-]+)", re.I)),
    ("Dover", re.compile(r"app\.dover\.com/(?:jobs|apply)/([A-Za-z0-9_-]+)", re.I)),
    ("Wellfound", re.compile(r"wellfound\.com/company/([A-Za-z0-9_-]+)", re.I)),
    ("ADP", re.compile(r"workforcenow\.adp\.com/[^\s\"'<>]*?[?&]cid=([A-Za-z0-9-]+)", re.I)),
    ("Phenom", re.compile(r"cdn\.phenompeople\.com/CareerConnectResources/([A-Za-z0-9_-]+)", re.I)),
    ("Avature", re.compile(r"//([a-z0-9-]+)\.avature\.net", re.I)),
    ("Eightfold", re.compile(r"//([a-z0-9-]+)\.eightfold\.ai", re.I)),
    ("UKG", re.compile(r"recruiting2?\.ultipro\.com/([A-Za-z0-9_-]+)", re.I)),
    ("Paylocity", re.compile(r"recruiting\.paylocity\.com/[^\s\"'<>]*?/([0-9a-f-]{36})", re.I)),
    ("JazzHR", re.compile(r"//([a-z0-9-]+)\.applytojob\.com", re.I)),
]

NOT_TOKENS = {
    "embed", "js", "v1", "boards", "jobs", "api", "careers", "www", "static", "assets",
    "job_board", "job_app", "app", "apply", "wday", "home", "search", "en", "us", "en-us",
}


def fingerprint(text: str) -> list[tuple[str, str]]:
    """Return (system, token) pairs named anywhere in the text.

    Pages often carry links inside JSON, where / is written as \\/ and
    may be percent-encoded. Both are undone before matching.
    """
    text = text.replace("\\/", "/").replace("%2F", "/").replace("%2f", "/")
    found: list[tuple[str, str]] = []
    for system, pattern in FINGERPRINTS:
        for match in pattern.finditer(text):
            if system == "Workday":
                token = f"{match.group(1).lower()}|{match.group(1).split('.')[0].lower()}|{match.group(2)}"
                if match.group(2).lower() in NOT_TOKENS:
                    continue
            elif system == "Personio":
                token = f"{match.group(2).lower()}|{match.group(1).lower()}"
            elif system == "Taleo":
                host = match.group(1).lower()
                if host in ("www.taleo.net", "taleo.net"):
                    continue
                section = match.group(2)
                token = f"{host}|{section}" if section else host
            else:
                token = urllib.parse.unquote(match.group(1)).strip("/.")
                if token.lower() in NOT_TOKENS or len(token) < 2:
                    continue
            if system == "SuccessFactors" and token.lower().startswith("rmkcdn."):
                continue
            pair = (system, token)
            if pair not in found:
                found.append(pair)
    section_hosts = {
        token.split("|")[0] for system, token in found if system == "Taleo" and "|" in token
    }
    return [
        pair for pair in found
        if not (pair[0] == "Taleo" and "|" not in pair[1] and pair[1] in section_hosts)
    ]


class ScriptParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.blocks: list[str] = []
        self._inside = False
        self._buffer: list[str] = []

    def handle_starttag(self, tag, attrs):
        if tag == "script" and (dict(attrs).get("type") or "").lower() == "application/ld+json":
            self._inside = True
            self._buffer = []

    def handle_data(self, data):
        if self._inside:
            self._buffer.append(data)

    def handle_endtag(self, tag):
        if tag == "script" and self._inside:
            self.blocks.append("".join(self._buffer))
            self._inside = False


def jsonld_postings(page_html: str, page_url: str) -> list[dict]:
    parser = ScriptParser()
    try:
        parser.feed(page_html)
    except Exception:
        return []
    rows: list[dict] = []

    def walk(node):
        if isinstance(node, list):
            for item in node:
                walk(item)
            return
        if not isinstance(node, dict):
            return
        kind = node.get("@type")
        kinds = kind if isinstance(kind, list) else [kind]
        if "JobPosting" in kinds:
            place = node.get("jobLocation")
            place = place[0] if isinstance(place, list) and place else place
            address = (place or {}).get("address") if isinstance(place, dict) else None
            address = address if isinstance(address, dict) else {}
            country = address.get("addressCountry")
            if isinstance(country, dict):
                country = country.get("name")
            location = ", ".join(x for x in (address.get("addressLocality"), address.get("addressRegion"), country) if isinstance(x, str) and x)
            ident = node.get("identifier")
            ident = ident.get("value") if isinstance(ident, dict) else ident
            url = node.get("url") or page_url
            rows.append({
                "external_id": str(ident or url),
                "title": html_lib.unescape(str(node.get("title") or "")),
                "location": location or None,
                "workplace": "Remote" if node.get("jobLocationType") == "TELECOMMUTE" else None,
                "posted": node.get("datePosted"),
                "url": url,
            })
        for key in ("@graph", "itemListElement", "item"):
            if key in node:
                walk(node[key])

    for block in parser.blocks:
        try:
            walk(json.loads(block))
        except ValueError:
            continue
    return rows


SECOND_HOP = re.compile(
    r"((open|current) (positions|roles|jobs|openings|opportunities)"
    r"|job (openings|search|listings|board)"
    r"|(view|see|browse|search|explore|find) (all |open |our |current )?(jobs|openings|positions|roles|opportunities|careers)"
    r"|search for jobs|all (jobs|openings|positions|roles)|career (center|centre|site|portal)"
    r"|join (us|the team|our team)|apply now|we.re hiring|careers? at)",
    re.I,
)


def hop_links(page_url: str, page_html: str, limit: int = 16) -> list[str]:
    """Links on a careers page that may lead to a job list, best first."""
    parser = discover_pages.LinkParser()
    try:
        parser.feed(page_html)
    except Exception:
        return []
    here = urllib.parse.urlparse(page_url)
    ranked: list[tuple[int, int, str]] = []
    seen: set[str] = set()
    for index, (href, text) in enumerate(parser.links):
        label = " ".join(text.split())
        absolute = urllib.parse.urljoin(page_url, href.strip()).split("#")[0]
        if not absolute.startswith("http") or absolute.rstrip("/") == page_url.split("#")[0].rstrip("/"):
            continue
        if absolute in seen:
            continue
        parsed = urllib.parse.urlparse(absolute)
        score = 0
        if SECOND_HOP.search(label):
            score += 3
        # A path that ends at /jobs or /careers is the list. A longer path that
        # only contains "openings" is usually one office or one exemption class.
        if re.search(r"/(jobs?|careers?)/?$", parsed.path, re.I):
            score += 5
        elif re.search(r"/(jobs?|job-search|jobsearch|openings|positions|search-results|opportunities)(/|\.|$)", parsed.path, re.I):
            score += 2
        if re.search(r"\b(employment|jobs?)\b", label, re.I) and re.search(
            r"(employment|jobs?|careers?|openings)", parsed.path, re.I
        ):
            score += 3
        if parsed.netloc != here.netloc and re.search(r"(career|jobs|recruit|talent|hire)", parsed.netloc, re.I):
            score += 2
        if score < 3:
            continue
        seen.add(absolute)
        ranked.append((score, index, absolute))
    ranked.sort(key=lambda item: (-item[0], item[1]))
    return [url for _, _, url in ranked[:limit]]


def second_hop_link(page_url: str, page_html: str) -> str | None:
    """Pick the link most likely to lead to the job list. A separate jobs host wins."""
    links = hop_links(page_url, page_html, limit=1)
    return links[0] if links else None


# A link counts as a job when its parent folder is a job-list word, or the
# last part of the path carries a number. That keeps "/careers/life-at-x" out.
LIST_FOLDERS = {
    "job", "jobs", "job_listing", "job-listing", "job-listings", "job-posts", "job-post", "job-openings",
    "positions", "position", "openings", "opening", "vacancies", "vacancy", "postings", "posting",
    "opportunities", "requisitions", "careers-job", "job-detail", "jobdetail", "details",
}
NAV_WORDS = re.compile(r"^(apply|apply now|learn more|read more|view|details|more|see more|view job|view details)$", re.I)


def site_job_links(page_url: str, page_html: str) -> list[dict]:
    """Jobs listed as plain links on the company's own page."""
    parser = discover_pages.LinkParser()
    try:
        parser.feed(page_html)
    except Exception:
        return []
    here = urllib.parse.urlparse(page_url)
    groups: dict[str, dict[str, str]] = {}
    places: dict[str, str] = {}
    for (href, text), chunks in zip(parser.links, parser.chunks):
        absolute = urllib.parse.urljoin(page_url, href.strip()).split("#")[0].split("?")[0]
        parsed = urllib.parse.urlparse(absolute)
        if parsed.netloc != here.netloc:
            continue
        parts = [p for p in parsed.path.split("/") if p]
        if len(parts) < 2:
            continue
        leaf, parent = parts[-1], parts[-2].lower()
        words = re.split(r"[-_]", leaf)
        has_number = bool(re.search(r"\d{2,}", leaf))
        if parent not in LIST_FOLDERS and not (has_number and re.search(r"(job|career|position|opening|vacanc)", parsed.path, re.I)):
            continue
        if len(words) < 2 and not has_number:
            continue
        label = " ".join(text.split())
        if len(chunks) > 1 and len(chunks[0]) >= 5:
            label = " ".join(chunks[0].split())
            places[absolute] = " · ".join(" ".join(c.split()) for c in chunks[1:3])
        if len(label) < 5 or NAV_WORDS.match(label):
            label = ""
        bucket = groups.setdefault("/".join(parts[:-1]), {})
        if len(label) > len(bucket.get(absolute, "")):
            bucket[absolute] = label
        else:
            bucket.setdefault(absolute, label)
    rows: list[dict] = []
    for folder, links in groups.items():
        if len(links) < 2:
            continue
        for url, label in links.items():
            leaf = url.rstrip("/").rsplit("/", 1)[-1]
            title = label or re.sub(r"[-_]+", " ", re.sub(r"^\d+[-_]?", "", leaf)).strip().title()
            rows.append({
                "external_id": urllib.parse.urlparse(url).path,
                "title": title,
                "location": places.get(url) or None,
                "workplace": None,
                "posted": None,
                "url": url,
            })
    return rows


def read_site_links(gate, token: str, cursor: int, max_pages: int) -> ReadResult:
    """token is a company page URL that lists jobs as plain links."""
    reply = gate.request(token, max_bytes=2_000_000)
    if reply.outcome == "not_modified":
        return ReadResult("not_modified")
    if not reply.ok:
        return _fail(reply)
    return ReadResult("ok", site_job_links(reply.url, reply.text()))


READERS["Site job links"] = read_site_links


# ---------------------------------------------------------------------------
# Discovery
# ---------------------------------------------------------------------------

_HTTP_URL = re.compile(r"https?://[^\s\"'<>]+", re.IGNORECASE)


def hostname_of(url: str) -> str:
    """Lowercase host with a leading www. removed. Empty when the URL has no host."""
    return (urllib.parse.urlparse(url).hostname or "").lower().removeprefix("www.")


def text_links_host(text: str, expected: str) -> bool:
    """True when page text contains an http(s) URL whose host is exactly expected.

    A lookalike such as notjobs.apple.com or jobs.apple.com.evil.com does not count.
    A bare mention of the host, with no URL, does not count either.
    """
    for match in _HTTP_URL.findall(text or ""):
        if hostname_of(match) == expected:
            return True
    return False


def discover_one(gate, company: dict, verify_pages: int) -> dict:
    """Read the company site and its careers page. A careers directory may add job-list links, each with one further hop."""
    start = gate.used
    result = {"company": company, "outcome": "none", "careers_url": None, "boards": [], "detected": [], "note": ""}
    home = gate.request(company["website"], max_bytes=1_500_000, conditional=False)
    if not home.ok:
        result["outcome"] = f"site_{home.outcome}"
        result["note"] = home.note
        result["requests"] = gate.used - start
        return result
    pages = [(home.url, home.text())]
    careers = discover_pages.choose_careers_link(home.url, home.text())
    if not careers and not fingerprint(home.text()):
        origin = "{0.scheme}://{0.netloc}".format(urllib.parse.urlparse(home.url))
        for path in ("/careers", "/jobs"):
            guess = gate.request(origin + path, max_bytes=1_500_000, conditional=False)
            if guess.ok and urllib.parse.urlparse(guess.url).path.rstrip("/") not in ("", "/"):
                careers = guess.url
                result["careers_url"] = guess.url
                pages.append((guess.url, guess.text()))
                break
    elif careers:
        result["careers_url"] = careers
        pages.append((careers, ""))
        if not fingerprint(careers):
            reply = gate.request(careers, max_bytes=1_500_000, conditional=False)
            if reply.ok:
                pages[-1] = (reply.url, reply.text())
                result["careers_url"] = reply.url
    last_url, last_text = pages[-1]
    if careers and last_text and not fingerprint(last_url + last_text) and len(site_job_links(last_url, last_text)) < 2:
        seen_pages = {url.rstrip("/") for url, _ in pages}
        for hop in hop_links(last_url, last_text):
            if hop.rstrip("/") in seen_pages:
                continue
            if fingerprint(hop):
                pages.append((hop, ""))
                seen_pages.add(hop.rstrip("/"))
                continue
            deeper = gate.request(hop, max_bytes=1_500_000, conditional=False)
            if not deeper.ok:
                continue
            pages.append((deeper.url, deeper.text()))
            seen_pages.add(deeper.url.rstrip("/"))
            if fingerprint(deeper.url + "\n" + deeper.text()) or len(site_job_links(deeper.url, deeper.text())) >= 2:
                continue
            nxt = second_hop_link(deeper.url, deeper.text())
            if not nxt or nxt.rstrip("/") in seen_pages:
                continue
            if fingerprint(nxt):
                pages.append((nxt, ""))
                seen_pages.add(nxt.rstrip("/"))
                continue
            further = gate.request(nxt, max_bytes=1_500_000, conditional=False)
            if further.ok:
                pages.append((further.url, further.text()))
                seen_pages.add(further.url.rstrip("/"))
    pairs: list[tuple[str, str, str]] = []
    for url, text in pages:
        for system, token in fingerprint(url + "\n" + text):
            if (system, token) not in [(s, t) for s, t, _ in pairs]:
                pairs.append((system, token, url))
    home_host = hostname_of(home.url)
    if home_host == "apple.com" and any(
        hostname_of(url) == "jobs.apple.com" or text_links_host(text, "jobs.apple.com")
        for url, text in pages
    ):
        pairs.append(("Apple", "postLocation-USA", "https://jobs.apple.com/"))
    known_rows: dict[tuple[str, str], list[dict]] = {}
    if not pairs:
        for url, text in pages[1:]:
            if not text:
                continue
            markup = jsonld_postings(text, url)
            if markup:
                pairs.append(("JobPosting markup", url, url))
                known_rows[("JobPosting markup", url)] = markup
                break
            links = site_job_links(url, text)
            if len(links) >= 2:
                pairs.append(("Site job links", url, url))
                known_rows[("Site job links", url)] = links
                break
    for system, token, found_on in pairs:
        if system not in READERS:
            result["detected"].append((system, token, found_on))
            continue
        if (system, token) in known_rows:
            read = ReadResult("ok", known_rows[(system, token)])
        else:
            read = READERS[system](gate, token, 0, verify_pages)
        if read.outcome in ("ok", "not_modified"):
            result["boards"].append({
                "system": system,
                "token": token,
                "found_on": found_on,
                "jobs": len(read.openings),
                "complete": read.complete,
            })
        else:
            result["detected"].append((system, token, found_on))
    if result["boards"]:
        result["outcome"] = "board"
    elif result["detected"]:
        result["outcome"] = "system_without_reader"
    elif careers:
        result["outcome"] = "careers_page_only"
    else:
        result["outcome"] = "no_careers_link"
    result["requests"] = gate.used - start
    return result


def board_id(company_id: str, system: str, token: str) -> str:
    return f"{company_id}|{system}|{token}"


def save_discovery(connection: sqlite3.Connection, result: dict) -> None:
    company = result["company"]
    stamp = now_iso()
    systems = [f"{b['system']}:{b['token']}" for b in result["boards"]] + [f"{s}:{t}" for s, t, _ in result["detected"]]
    connection.execute(
        "INSERT OR REPLACE INTO discovery VALUES (?, ?, ?, ?, ?, ?, ?)",
        (company["company_id"], stamp, result["outcome"], result["careers_url"], ", ".join(systems) or None,
         result["requests"], result["note"] or None),
    )
    for board in result["boards"]:
        bid = board_id(company["company_id"], board["system"], board["token"])
        same_list = connection.execute(
            "SELECT 1 FROM board WHERE system = ? AND token = ? AND board_id != ?", (board["system"], board["token"], bid)
        ).fetchone()
        if same_list:
            continue
        status = "rows" if board["jobs"] else "empty"
        connection.execute(
            """
            INSERT INTO board (board_id, company_id, company_name, system, token, source, found_on, status, jobs_last, next_fetch_at, note)
            VALUES (?, ?, ?, ?, ?, 'discovered', ?, ?, ?, ?, ?)
            ON CONFLICT(board_id) DO UPDATE SET status = excluded.status, jobs_last = excluded.jobs_last, found_on = excluded.found_on
            """,
            (bid, company["company_id"], company["name"], board["system"], board["token"], board["found_on"], status,
             board["jobs"], stamp, "first page only" if not board["complete"] else None),
        )
    for system, token, found_on in result["detected"]:
        connection.execute(
            "INSERT OR IGNORE INTO detected_system VALUES (?, ?, ?, ?, ?)",
            (company["company_id"], system, token, found_on, stamp),
        )


def candidate_companies(connection: sqlite3.Connection, limit: int, recheck_days: int, source: str | None,
                        retry: list[str] | None = None) -> list[dict]:
    if retry:
        # Every outcome value is bound through a ? placeholder. marks is only "?," repeats.
        marks = ",".join("?" for _ in retry)
        # nosemgrep: python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query
        return [dict(row) for row in connection.execute(
            f"""
            SELECT s.company_id, s.name, s.website, s.source
            FROM company_site s
            JOIN discovery d ON d.company_id = s.company_id
            WHERE d.attempted_at = (SELECT MAX(attempted_at) FROM discovery WHERE company_id = s.company_id)
              AND d.outcome IN ({marks})
              AND s.company_id NOT IN (SELECT company_id FROM board)
            ORDER BY s.company_id LIMIT ?
            """,
            (*retry, limit),
        )]
    cutoff = datetime.fromtimestamp(time.time() - recheck_days * 86400, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    query = """
        SELECT s.company_id, s.name, s.website, s.source
        FROM company_site s
        WHERE s.company_id NOT IN (SELECT company_id FROM discovery WHERE attempted_at >= ?)
          AND s.company_id NOT IN (SELECT company_id FROM board)
    """
    params: list = [cutoff]
    if source:
        query += " AND s.source = ?"
        params.append(source)
    query += " ORDER BY s.source, s.company_id LIMIT ?"
    params.append(limit)
    return [dict(row) for row in connection.execute(query, params)]


def command_discover(args) -> None:
    connection = connect()
    if args.site:
        companies = []
        for item in args.site:
            name, _, url = item.partition("=")
            companies.append({"company_id": f"site:{name.lower()}", "name": name, "website": url, "source": "ad hoc"})
            connection.execute("INSERT OR REPLACE INTO company_site VALUES (?, ?, ?, 'ad hoc')", (f"site:{name.lower()}", name, url))
    else:
        retry = [item.strip() for item in args.retry.split(",")] if args.retry else None
        companies = candidate_companies(connection, args.limit, args.recheck_days, args.source, retry)
    if not companies:
        print("No companies left to check. Run the websites step, or raise --recheck-days.")
        return
    gate = make_gate(connection, args.budget, args.host_budget)
    started = time.time()
    outcomes: dict[str, int] = {}
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        for result in pool.map(lambda c: discover_one(gate, c, 1), companies):
            save_discovery(connection, result)
            outcomes[result["outcome"]] = outcomes.get(result["outcome"], 0) + 1
            boards = ", ".join(f"{b['system']} {b['token']} {b['jobs']}" for b in result["boards"])
            detected = ", ".join(f"{s}" for s, _, _ in result["detected"])
            print(f"  {result['company']['name'][:32]:32}  {result['outcome']:22}  {boards or detected}")
            save_gate(connection, gate)
    print("summary")
    for outcome, count in sorted(outcomes.items(), key=lambda item: -item[1]):
        print(f"  {outcome}: {count}")
    print(f"  companies {len(companies)}, requests {gate.used}, seconds {int(time.time() - started)}")


# ---------------------------------------------------------------------------
# Fetch
# ---------------------------------------------------------------------------

def store_openings(connection: sqlite3.Connection, board: sqlite3.Row, read: ReadResult) -> tuple[int, int]:
    stamp = now_iso()
    added = 0
    for row in read.openings:
        if not row["external_id"] or not row["title"]:
            continue
        exists = connection.execute(
            "SELECT 1 FROM opening WHERE board_id = ? AND external_id = ?", (board["board_id"], row["external_id"])
        ).fetchone()
        if not exists:
            added += 1
        connection.execute(
            """
            INSERT INTO opening (board_id, external_id, title, location, workplace, posted, url, first_seen, last_seen, seen_sweep, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live')
            ON CONFLICT(board_id, external_id) DO UPDATE SET
              title = excluded.title, location = excluded.location, workplace = excluded.workplace,
              posted = excluded.posted, url = excluded.url, last_seen = excluded.last_seen,
              seen_sweep = excluded.seen_sweep, status = 'live'
            """,
            (board["board_id"], row["external_id"], row["title"], row["location"], row["workplace"],
             row["posted"], row["url"], stamp, stamp, board["sweep"]),
        )
    missing = 0
    if read.complete:
        missing = connection.execute(
            "UPDATE opening SET status = 'missing' WHERE board_id = ? AND status = 'live' AND seen_sweep < ?",
            (board["board_id"], board["sweep"]),
        ).rowcount
    return added, missing


def command_fetch(args) -> None:
    connection = connect()
    stamp = now_iso()
    boards = list(connection.execute(
        """
        SELECT * FROM board
        WHERE status IN ('rows', 'empty', 'not_modified', 'partial')
          AND (next_fetch_at IS NULL OR next_fetch_at <= ?)
        ORDER BY COALESCE(last_fetch_at, '') LIMIT ?
        """,
        (stamp, args.limit),
    ))
    if not boards:
        print("Every board was fetched inside --min-hours. Nothing to do.")
        return
    gate = make_gate(connection, args.budget, args.host_budget)
    started = time.time()
    stocked = {row[0] for row in connection.execute("SELECT DISTINCT board_id FROM opening")}

    def run(board):
        try:
            reader_gate = gate if board["board_id"] in stocked else Unconditional(gate)
            return board, READERS[board["system"]](reader_gate, board["token"], board["cursor"], args.max_pages)
        except Exception as exc:
            return board, ReadResult("failed", [], False, board["cursor"], f"{type(exc).__name__}: {str(exc)[:120]}")

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        for board, read in pool.map(run, boards):
            stamp = now_iso()
            if read.outcome == "not_modified":
                connection.execute(
                    "UPDATE opening SET last_seen = ? WHERE board_id = ? AND status = 'live'", (stamp, board["board_id"]))
                status, label = "not_modified", "unchanged (304)"
                next_at = hours_from_now(args.min_hours)
                connection.execute(
                    "UPDATE board SET status = ?, last_fetch_at = ?, next_fetch_at = ? WHERE board_id = ?",
                    (status, stamp, next_at, board["board_id"]))
            elif read.outcome == "ok":
                added, missing = store_openings(connection, board, read)
                if read.complete:
                    status = "rows" if read.openings or board["cursor"] else "empty"
                    next_at = hours_from_now(args.min_hours)
                    connection.execute(
                        "UPDATE board SET status = ?, jobs_last = ?, sweep = sweep + 1, cursor = 0, last_fetch_at = ?, next_fetch_at = ?, note = NULL WHERE board_id = ?",
                        (status, len(read.openings), stamp, next_at, board["board_id"]))
                    label = f"{len(read.openings)} jobs, {added} new, {missing} gone"
                else:
                    next_at = hours_from_now(1)
                    connection.execute(
                        "UPDATE board SET status = 'partial', cursor = ?, last_fetch_at = ?, next_fetch_at = ?, note = ? WHERE board_id = ?",
                        (read.cursor, stamp, next_at, f"resumes at {read.cursor}", board["board_id"]))
                    label = f"{len(read.openings)} jobs this pass, {added} new, resumes next run"
            else:
                connection.execute(
                    "UPDATE board SET status = ?, last_fetch_at = ?, next_fetch_at = ?, note = ? WHERE board_id = ?",
                    ("failed" if read.outcome in ("http_error", "not_a_list", "failed") else board["status"],
                     stamp, hours_from_now(args.min_hours), f"{read.outcome} {read.note}".strip(), board["board_id"]))
                label = f"{read.outcome} {read.note}".strip()
            print(f"  {board['company_name'][:28]:28}  {board['system']:12}  {label}")
            save_gate(connection, gate)
    live = connection.execute("SELECT COUNT(*) FROM opening WHERE status = 'live'").fetchone()[0]
    print(f"summary: boards {len(boards)}, requests {gate.used}, seconds {int(time.time() - started)}, live openings {live}")


def hours_from_now(hours: float) -> str:
    return datetime.fromtimestamp(time.time() + hours * 3600, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ---------------------------------------------------------------------------
# Setup and status
# ---------------------------------------------------------------------------

def command_websites(args) -> None:
    """One Wikidata query for every SEC number with an official website, plus the YC file."""
    connection = connect()
    if not SEC_SITES.exists() or args.refresh:
        gate = make_gate(connection, 5, 5)
        query = "SELECT ?cik ?website WHERE { ?c wdt:P5531 ?cik ; wdt:P856 ?website . }"
        url = "https://query.wikidata.org/sparql?" + urllib.parse.urlencode({"query": query, "format": "json"})
        reply = gate.request(url, headers={"Accept": "application/sparql-results+json"}, conditional=False)
        save_gate(connection, gate)
        if not reply.ok:
            raise SystemExit(f"Wikidata did not answer: {reply.outcome} {reply.status}")
        by_cik: dict[str, list[str]] = {}
        for row in reply.json()["results"]["bindings"]:
            value = row["cik"]["value"].strip()
            if value.isdigit():
                by_cik.setdefault(str(int(value)), []).append(row["website"]["value"])
        SEC_SITES.write_text(json.dumps(by_cik, indent=0, sort_keys=True))
    by_cik = json.loads(SEC_SITES.read_text())
    sec = json.loads(SEC_PATH.read_text())
    names = {}
    for item in sec.values():
        names.setdefault(str(int(item["cik_str"])), item["title"])
    sec_rows = 0
    for cik, sites in by_cik.items():
        if cik not in names:
            continue
        site = discover_pages.choose_website(sites)
        if site:
            connection.execute("INSERT OR IGNORE INTO company_site VALUES (?, ?, ?, 'sec')", (f"cik:{cik}", names[cik], site))
            sec_rows += 1
    yc_rows = 0
    for company in json.loads(YC_PATH.read_text()):
        if company.get("status") not in ("Active", "Public") or not company.get("website"):
            continue
        connection.execute(
            "INSERT OR IGNORE INTO company_site VALUES (?, ?, ?, 'yc')",
            (f"yc:{company['id']}", company["name"], company["website"]),
        )
        yc_rows += 1
    connection.commit()
    print(f"company websites: sec {sec_rows}, yc active or public {yc_rows}")


def parse_board_url(system: str, url: str) -> str | None:
    parsed = urllib.parse.urlparse(url)
    parts = [p for p in parsed.path.split("/") if p]
    if system == "Greenhouse" and "boards" in parts:
        return parts[parts.index("boards") + 1]
    if system == "Ashby" and parts:
        return parts[-1]
    if system == "Lever" and parts:
        return parts[-1]
    if system == "Workday" and "cxs" in parts:
        index = parts.index("cxs")
        return f"{parsed.netloc}|{parts[index + 1]}|{parts[index + 2]}"
    if system == "Apple":
        return "postLocation-USA"
    if system == "BambooHR":
        return parsed.netloc.split(".")[0]
    return None


def command_seed(args) -> None:
    """Copy boards already verified in the catalog. No network."""
    if not CATALOG_DB.exists():
        raise SystemExit("Build the catalog first.")
    catalog = sqlite3.connect(CATALOG_DB)
    connection = connect()
    copied = 0
    for company_id, name, system, url in catalog.execute(
        "SELECT b.company_id, c.name, b.system_name, b.list_url FROM company_board b JOIN company c ON c.company_id = b.company_id"
    ):
        token = parse_board_url(system, url)
        if not token or system not in READERS:
            print(f"  skipped {name} {system}: no reader")
            continue
        connection.execute(
            """
            INSERT OR IGNORE INTO board (board_id, company_id, company_name, system, token, source, found_on, status)
            VALUES (?, ?, ?, ?, ?, 'catalog', ?, 'rows')
            """,
            (board_id(company_id, system, token), company_id, name, system, token, url),
        )
        copied += 1
    connection.commit()
    print(f"boards copied from the catalog: {copied}")


def command_status(args) -> None:
    connection = connect()
    print("company websites:")
    for row in connection.execute("SELECT source, COUNT(*) n FROM company_site GROUP BY source"):
        print(f"  {row['source']}: {row['n']}")
    checked = connection.execute("SELECT COUNT(DISTINCT company_id) FROM discovery").fetchone()[0]
    print(f"companies checked: {checked}")
    for row in connection.execute(
        "SELECT outcome, COUNT(*) n FROM discovery GROUP BY outcome ORDER BY n DESC"
    ):
        print(f"  {row['outcome']}: {row['n']}")
    print("boards by system:")
    for row in connection.execute(
        "SELECT system, COUNT(*) n, SUM(status = 'rows') r FROM board GROUP BY system ORDER BY n DESC"
    ):
        print(f"  {row['system']}: {row['n']} ({row['r']} with rows)")
    print("systems seen without a reader:")
    for row in connection.execute(
        "SELECT system, COUNT(DISTINCT company_id) n FROM detected_system GROUP BY system ORDER BY n DESC"
    ):
        print(f"  {row['system']}: {row['n']}")
    live = connection.execute("SELECT COUNT(*) FROM opening WHERE status = 'live'").fetchone()[0]
    missing = connection.execute("SELECT COUNT(*) FROM opening WHERE status = 'missing'").fetchone()[0]
    print(f"openings: live {live}, missing {missing}")
    paused = connection.execute("SELECT host, reason FROM host_state WHERE pause_until > ?", (time.time(),)).fetchall()
    print(f"hosts paused now: {len(paused)}")
    for row in paused[:10]:
        print(f"  {row['host']}: {row['reason']}")
    day = datetime.fromtimestamp(time.time() - 86400, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    print("requests in the last day, busiest hosts:")
    for row in connection.execute(
        "SELECT host, COUNT(*) n FROM request_log WHERE at >= ? GROUP BY host ORDER BY n DESC LIMIT 8", (day,)
    ):
        print(f"  {row['host']}: {row['n']}")


def self_check() -> None:
    page = '''
      <a href="https://boards.greenhouse.io/acme">Jobs</a>
      <script src="https://boards.greenhouse.io/embed/job_board/js?for=acme2"></script>
      <iframe src="https://jobs.ashbyhq.com/Acme%20Co/embed"></iframe>
      <a href="https://acme.wd5.myworkdayjobs.com/en-US/External">Careers</a>
      <a href="https://jobs.lever.co/acme">Lever</a>
      <a href="https://acme.bamboohr.com/careers">Bamboo</a>
      <a href="https://acme.icims.com/jobs">iCIMS</a>
    '''
    found = fingerprint(page)
    assert ("Greenhouse", "acme") in found, found
    assert ("Greenhouse", "acme2") in found, found
    assert ("Ashby", "Acme Co") in found, found
    assert ("Workday", "acme.wd5.myworkdayjobs.com|acme|External") in found, found
    assert ("Lever", "acme") in found, found
    assert ("BambooHR", "acme") in found, found
    assert ("iCIMS", "acme") in found, found
    assert not any(token in NOT_TOKENS for _, token in found)
    markup = '''<script type="application/ld+json">{"@context":"https://schema.org","@type":"JobPosting",
      "title":"Data Analyst","identifier":{"value":"A1"},"datePosted":"2026-11-30",
      "jobLocation":{"address":{"addressLocality":"Chicago","addressCountry":"US"}}}</script>'''
    rows = jsonld_postings(markup, "https://example.com/careers")
    assert rows and rows[0]["title"] == "Data Analyst" and rows[0]["external_id"] == "A1", rows
    assert second_hop_link("https://e.com/careers", '<a href="/careers/openings">View all jobs</a>') == "https://e.com/careers/openings"
    assert second_hop_link("https://e.com/careers", '<a href="https://careers.e.com/index.php">View Open Opportunities</a>') == \
        "https://careers.e.com/index.php"
    directory = (
        '<a href="/service/current-exempt-openings">Shakman Exempt Current Openings</a>'
        '<a href="/service/jobs">Career Opportunities</a>'
        '<a href="/service/health-employment-information">Health Employment Information</a>'
        '<a href="https://health.example/careers/">Human Resources</a>'
    )
    assert second_hop_link("https://county.example/service-groups/jobs", directory) == "https://county.example/service/jobs"
    hops = hop_links("https://county.example/service-groups/jobs", directory)
    assert "https://county.example/service/health-employment-information" in hops, hops
    assert "https://health.example/careers/" in hops, hops
    assert ("Lever", "acme") in fingerprint('{"url":"https:\\/\\/jobs.lever.co\\/acme"}')
    listing = '''
      <a href="/job_listing/maintenance-technician-nights/">Maintenance Technician</a>
      <a href="/job_listing/quality-inspector-days/">Quality Inspector</a>
      <a href="/careers/life-at-acme">Life at Acme</a>
      <a href="/careers/university-programs">University Programs</a>
    '''
    links = site_job_links("https://e.com/careers/", listing)
    assert [row["title"] for row in links] == ["Maintenance Technician", "Quality Inspector"], links
    numbered = '<a href="/jobs/741294-research-scientist">Research Scientist</a><a href="/jobs/741300-chemist">Chemist</a>'
    assert len(site_job_links("https://e.com/jobs", numbered)) == 2
    split = ('<a href="/careers/job-posts/cnc-programmer"><h3>CNC Programmer</h3><p>Denver, Colorado</p></a>'
             '<a href="/careers/job-posts/test-engineer"><h3>Test Engineer</h3><p>Remote</p></a>')
    first = site_job_links("https://e.com/careers", split)[0]
    assert (first["title"], first["location"]) == ("CNC Programmer", "Denver, Colorado"), first
    assert parse_board_url("Workday", "https://nvidia.wd5.myworkdayjobs.com/wday/cxs/nvidia/NVIDIAExternalCareerSite/jobs") == \
        "nvidia.wd5.myworkdayjobs.com|nvidia|NVIDIAExternalCareerSite"
    assert parse_board_url("Greenhouse", "https://boards-api.greenhouse.io/v1/boards/gitlab/jobs?content=false") == "gitlab"
    assert hostname_of("https://www.Jobs.Apple.com/en-us/search") == "jobs.apple.com"
    assert text_links_host('<a href="https://jobs.apple.com/en-us">Jobs</a>', "jobs.apple.com")
    assert not text_links_host("https://notjobs.apple.com/ https://jobs.apple.com.evil.com/", "jobs.apple.com")
    assert not text_links_host("the page mentions jobs.apple.com with no link", "jobs.apple.com")
    taleo_link = fingerprint('<a href="https://chicago.taleo.net/careersection/100/jobsearch.ftl">Jobs</a>')
    assert ("Taleo", "chicago.taleo.net|100") in taleo_link, taleo_link
    assert not any(token == "www.taleo.net" for _, token in fingerprint('<a href="https://www.taleo.net/">Taleo</a>'))
    assert ("jobs2web", "illinois.jobs2web.com") in fingerprint('<a href="https://illinois.jobs2web.com/">Jobs</a>')
    assert not any(system == "SuccessFactors" for system, _ in fingerprint(
        '<script src="https://rmkcdn.successfactors.com/x.js"></script>'
    ))
    taleo_page = """
    api.fillList('requisitionListInterface', 'listRequisition', ['false','false','false','209203','ADMINISTRATIVE ASSISTANT','209203','ADMINISTRATIVE ASSISTANT','209203','209203','209203','209203','209203','%2451,936','Dec 15, 2026','421682','Apply','209816','LEAD FORENSIC SCIENTIST','209816','LEAD FORENSIC SCIENTIST','209816','209816','209816','209816','209816','%2490,144','Dec 16, 2026','410408-3','Apply']);
    Search Results (2 jobs found)
    """
    taleo_rows, taleo_total = taleo_openings(taleo_page, "chicago.taleo.net", "100")
    assert taleo_total == 2, taleo_total
    assert [row["title"] for row in taleo_rows] == ["ADMINISTRATIVE ASSISTANT", "LEAD FORENSIC SCIENTIST"], taleo_rows
    assert taleo_rows[0]["external_id"] == "100:421682", taleo_rows[0]
    assert taleo_rows[0]["posted"] == "Dec 15, 2026", taleo_rows[0]
    assert "job=421682" in taleo_rows[0]["url"], taleo_rows[0]
    tile = '''
    <li class="job-tile job-id-1459132300" data-url="/job/Chicago-Program-Evaluation-Bureau-Chief-IL-60607/1459132300/">
      <div class="sub-section-desktop">
        <a class="jobTitle-link" href="/job/Chicago-Program-Evaluation-Bureau-Chief-IL-60607/1459132300/">
          Program Evaluation Bureau Chief
        </a>
        <div id="job-1459132300-desktop-section-location-value">Chicago, IL, US, 60607</div>
        <div id="job-1459132300-desktop-section-date-value">Dec 16, 2026</div>
        <div id="job-1459132300-desktop-section-customfield2-value">60779</div>
      </div>
      <div class="sub-section-tablet"></div>
    </li>
    '''
    web_rows = jobs2web_openings(tile, "illinois.jobs2web.com")
    assert len(web_rows) == 1, web_rows
    assert web_rows[0]["title"] == "Program Evaluation Bureau Chief", web_rows[0]
    assert web_rows[0]["location"] == "Chicago, IL, US, 60607", web_rows[0]
    assert web_rows[0]["external_id"] == "1459132300", web_rows[0]
    assert web_rows[0]["url"].endswith("/1459132300/"), web_rows[0]
    polite.self_check()
    print("harvest self-check ok")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--self-check", action="store_true", help="Run local checks. No network.")
    sub = parser.add_subparsers(dest="command")
    websites = sub.add_parser("websites", help="Load company websites: one Wikidata query plus the YC file.")
    websites.add_argument("--refresh", action="store_true", help="Run the Wikidata query again.")
    sub.add_parser("seed", help="Copy boards already verified in the catalog. No network.")
    find = sub.add_parser("discover", help="Find job lists on company websites.")
    find.add_argument("--limit", type=int, default=25, help="Companies this run. Default 25.")
    find.add_argument("--source", choices=["sec", "yc", "ad hoc"], help="Only this company source.")
    find.add_argument("--site", action="append", help='One company, as "Name=https://site". Repeatable.')
    find.add_argument("--recheck-days", type=int, default=30, help="Skip companies checked this recently. Default 30.")
    find.add_argument("--retry", help="Check again companies whose last result was one of these, comma separated.")
    find.add_argument("--workers", type=int, default=4, help="Companies checked at once. Each host still gets one request at a time.")
    find.add_argument("--budget", type=int, default=400, help="Request cap for the run.")
    find.add_argument("--host-budget", type=int, default=60, help="Request cap per host for the run.")
    grab = sub.add_parser("fetch", help="Refetch recorded boards that are due.")
    grab.add_argument("--limit", type=int, default=500, help="Boards this run.")
    grab.add_argument("--min-hours", type=float, default=20, help="Do not refetch a board sooner than this. Default 20.")
    grab.add_argument("--max-pages", type=int, default=25, help="Pages per paged board per run (20 jobs a page). Default 25.")
    grab.add_argument("--workers", type=int, default=4, help="Boards fetched at once. Each host still gets one request at a time.")
    grab.add_argument("--budget", type=int, default=800, help="Request cap for the run.")
    grab.add_argument("--host-budget", type=int, default=120, help="Request cap per host for the run.")
    sub.add_parser("status", help="Print counts. No network.")
    args = parser.parse_args()
    if args.self_check:
        self_check()
        return
    commands = {
        "websites": command_websites,
        "seed": command_seed,
        "discover": command_discover,
        "fetch": command_fetch,
        "status": command_status,
    }
    if args.command not in commands:
        parser.print_help()
        return
    commands[args.command](args)


if __name__ == "__main__":
    main()
