#!/usr/bin/env python3
"""Search every careers page already stored, using one rule per system.

The company list is not a list of careers pages. A page is searched only after
its address is already in company_board. This script does not guess short names
and does not write the catalog.

Rules:
  Ashby, Greenhouse, Lever, SmartRecruiters, BambooHR, Workable
      GET the stored list URL. Count the job array.
  Workday
      POST the stored list URL. A GET of that URL is the wrong request.
  Apple
      POST the jobs search. The United States filter value is postLocation-USA.
      The locale header is en_US. The token comes from the CSRF response header
      and is not stored.
  Anything else, including a company careers site
      Confirm the page answers. Do not treat the HTML as job rows.

A later run that no longer lists an opening is what marks that opening missing.
This script only reports the search result.
"""

from __future__ import annotations

import http.cookiejar
import json
import os
import sqlite3
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DB_PATH = ROOT / "job-boards.sqlite"

# Systems whose stored URL is a JSON list. One GET.
LIST_GET = frozenset({
    "Ashby",
    "Greenhouse",
    "Lever",
    "SmartRecruiters",
    "BambooHR",
    "Workable",
})

# Body that returned JSON for the NVIDIA Workday board on 2026-11-28.
# limit 20 is enough to see whether rows exist. The total field is the count.
WORKDAY_BODY = {
    "appliedFacets": {},
    "limit": 20,
    "offset": 0,
    "searchText": "",
}

# Body the Apple search page sent on 2026-12-01. It returned 4629 United States roles.
APPLE_SEARCH = "https://jobs.apple.com/api/v1/search"
APPLE_PAGE = "https://jobs.apple.com/en-us/search?location=united-states-USA"
APPLE_BODY = {
    "query": "",
    "filters": {"locations": ["postLocation-USA"]},
    "page": 1,
    "locale": "en-us",
    "sort": "",
    "format": {"longDate": "MMMM D, YYYY", "mediumDate": "MMM D, YYYY"},
}


def user_agent() -> str:
    value = os.environ.get("JOB_IDE_USER_AGENT", "").strip()
    if not value:
        raise SystemExit("Set JOB_IDE_USER_AGENT to your name and email.")
    return value


def request_kind(system_name: str) -> str:
    """Which request this system gets. PAGE means the address is not a job list."""
    if system_name in ("Workday", "Apple"):
        return "POST"
    if system_name in LIST_GET:
        return "GET"
    return "PAGE"


def is_apple(system_name: str, url: str) -> bool:
    """Apple's careers front door and its search API use the same POST."""
    if system_name == "Apple":
        return True
    parsed = urllib.parse.urlparse(url)
    host = parsed.netloc.lower().removeprefix("www.")
    if host == "jobs.apple.com":
        return True
    return host == "apple.com" and "/careers/" in parsed.path


def count_jobs(payload) -> int | None:
    """Return a job count, 0 when the list is empty, or None when this is not a list.

    Workday's total field is not the opening count. On 2026-11-30 it read 2000,
    then 0 on the next page, and a far offset repeated the first page.
    Count jobPostings instead. SmartRecruiters totalFound is the list size
    when the content array is only one page.
    """
    if isinstance(payload, dict):
        inner = payload.get("res")
        if isinstance(inner, dict) and "searchResults" in inner:
            payload = inner
        results = payload.get("searchResults")
        if isinstance(results, list):
            total = payload.get("totalRecords")
            if isinstance(total, int):
                return total
            return len(results)
        postings = payload.get("jobPostings")
        if isinstance(postings, list):
            return len(postings)
        found = payload.get("totalFound")
        if isinstance(found, int):
            return found
        for key in ("jobs", "content", "result"):
            rows = payload.get(key)
            if isinstance(rows, list):
                return len(rows)
        return None
    if isinstance(payload, list):
        return len([
            item for item in payload
            if isinstance(item, dict) and (item.get("text") or item.get("title") or item.get("id"))
        ])
    return None


def _call(url: str, agent: str, method: str, data: bytes | None, read_body: bool):
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return None, b""
    headers = {"User-Agent": agent, "Accept": "application/json, text/html, */*"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    request = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        # Scheme checked above; callers pass board API hosts from the catalog.
        # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected
        with urllib.request.urlopen(request, timeout=30) as response:
            body = response.read() if read_body else response.read(64)
            return response.status, body
    except urllib.error.HTTPError as exc:
        detail = exc.read(200)
        return exc.code, detail


def apple_search(agent: str) -> dict:
    """POST the Apple search that returned United States job rows on 2026-12-01."""
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

    def open_url(url: str, headers: dict, data: bytes | None = None, method: str | None = None):
        request = urllib.request.Request(url, data=data, headers=headers, method=method)
        with opener.open(request, timeout=30) as response:
            return response.status, response.headers, response.read()

    try:
        open_url(APPLE_PAGE, {"User-Agent": agent, "Accept": "text/html"})
        _status, headers, _body = open_url(
            "https://jobs.apple.com/api/v1/CSRFToken",
            {"User-Agent": agent, "Accept": "application/json"},
        )
    except Exception as exc:
        return {"method": "POST", "verdict": "failed", "status": None, "jobs": None, "detail": str(exc)}
    token = headers.get("X-Apple-CSRF-Token")
    if not token:
        return {"method": "POST", "verdict": "failed", "status": None, "jobs": None, "detail": "missing token"}
    search_headers = {
        "User-Agent": agent,
        "Accept": "application/json",
        "Content-Type": "application/json",
        "X-Apple-CSRF-Token": token,
        "locale": "en_US",
        "browserLocale": "en-us",
        "x-b3-traceid": str(uuid.uuid4()),
        "Origin": "https://jobs.apple.com",
        "Referer": APPLE_PAGE,
    }
    try:
        status, _headers, body = open_url(
            APPLE_SEARCH,
            search_headers,
            json.dumps(APPLE_BODY).encode(),
            "POST",
        )
    except urllib.error.HTTPError as exc:
        return {"method": "POST", "verdict": "failed", "status": exc.code, "jobs": None, "detail": ""}
    except Exception as exc:
        return {"method": "POST", "verdict": "failed", "status": None, "jobs": None, "detail": str(exc)}
    if status == 429:
        return {"method": "POST", "verdict": "rate_limited", "status": status, "jobs": None, "detail": ""}
    if status != 200:
        return {"method": "POST", "verdict": "failed", "status": status, "jobs": None, "detail": ""}
    try:
        payload = json.loads(body.decode("utf-8", "replace"))
    except json.JSONDecodeError:
        return {"method": "POST", "verdict": "failed", "status": status, "jobs": None, "detail": "not a job list"}
    jobs = count_jobs(payload)
    if jobs is None:
        return {"method": "POST", "verdict": "failed", "status": status, "jobs": None, "detail": "not a job list"}
    if jobs == 0:
        return {"method": "POST", "verdict": "empty", "status": status, "jobs": 0, "detail": ""}
    return {"method": "POST", "verdict": "rows", "status": status, "jobs": jobs, "detail": "United States"}


def search_stored(system_name: str, url: str, agent: str) -> dict:
    """Run the one request this system allows. Does not invent a different URL."""
    if is_apple(system_name, url):
        return apple_search(agent)
    kind = request_kind(system_name)
    if kind == "PAGE":
        try:
            status, _body = _call(url, agent, "GET", None, read_body=False)
        except Exception as exc:
            return {"method": "page", "verdict": "failed", "status": None, "jobs": None, "detail": str(exc)}
        if status == 429:
            return {"method": "page", "verdict": "rate_limited", "status": status, "jobs": None, "detail": ""}
        if 200 <= status < 300:
            return {"method": "page", "verdict": "front_door", "status": status, "jobs": None, "detail": ""}
        return {"method": "page", "verdict": "failed", "status": status, "jobs": None, "detail": ""}

    data = json.dumps(WORKDAY_BODY).encode() if kind == "POST" else None
    method = "POST" if kind == "POST" else "GET"
    try:
        status, body = _call(url, agent, method, data, read_body=True)
    except Exception as exc:
        return {"method": method, "verdict": "failed", "status": None, "jobs": None, "detail": str(exc)}
    if status == 429:
        return {"method": method, "verdict": "rate_limited", "status": status, "jobs": None, "detail": ""}
    if status != 200:
        return {"method": method, "verdict": "failed", "status": status, "jobs": None, "detail": ""}
    try:
        payload = json.loads(body.decode("utf-8", "replace"))
    except json.JSONDecodeError:
        return {"method": method, "verdict": "failed", "status": status, "jobs": None, "detail": "not a job list"}
    jobs = count_jobs(payload)
    if jobs is None:
        return {"method": method, "verdict": "failed", "status": status, "jobs": None, "detail": "not a job list"}
    if jobs == 0:
        return {"method": method, "verdict": "empty", "status": status, "jobs": 0, "detail": ""}
    detail = "first page" if method == "POST" else ""
    return {"method": method, "verdict": "rows", "status": status, "jobs": jobs, "detail": detail}


def label(result: dict) -> str:
    verdict = result["verdict"]
    if verdict == "rows" and result["detail"] == "first page":
        return f"{result['jobs']} jobs on the first page"
    if verdict == "rows" and result["detail"]:
        return f"{result['jobs']} jobs, {result['detail']}"
    if verdict == "rows":
        return f"{result['jobs']} jobs"
    if verdict == "front_door":
        return "page answers, no job rows"
    if verdict == "empty":
        return "empty list"
    if verdict == "rate_limited":
        return "rate limited"
    return "failed"


def verify_stored(connection: sqlite3.Connection, agent: str) -> dict[str, int]:
    totals = {"rows": 0, "empty": 0, "front_door": 0, "rate_limited": 0, "failed": 0}
    print("stored careers pages")
    rows = connection.execute(
        """
        SELECT c.name, b.system_name, b.list_url
        FROM company_board b
        JOIN company c ON c.company_id = b.company_id
        ORDER BY b.system_name, c.name
        """
    )
    for name, system_name, url in rows:
        result = search_stored(system_name, url, agent)
        totals[result["verdict"]] += 1
        print(f"  {name}\t{system_name}\t{result['method']}\t{label(result)}")
    uncovered = connection.execute(
        """
        SELECT COUNT(*)
        FROM company c
        LEFT JOIN company_board b ON b.company_id = c.company_id
        WHERE b.company_id IS NULL
        """
    ).fetchone()[0]
    stored = connection.execute("SELECT COUNT(*) FROM company_board").fetchone()[0]
    print("summary")
    print(
        f"stored pages {stored}: "
        f"rows {totals['rows']}, empty {totals['empty']}, "
        f"front door {totals['front_door']}, rate limited {totals['rate_limited']}, "
        f"failed {totals['failed']}"
    )
    print(f"companies with no stored page {uncovered}: not searched")
    return totals


def self_check() -> None:
    assert request_kind("Greenhouse") == "GET"
    assert request_kind("Workday") == "POST"
    assert request_kind("Apple") == "POST"
    assert request_kind("company site") == "PAGE"
    assert is_apple("company site", "https://www.apple.com/careers/us/")
    assert is_apple("Apple", "https://jobs.apple.com/api/v1/search")
    assert not is_apple("company site", "https://example.com/careers")
    assert count_jobs({"res": {"searchResults": [{}], "totalRecords": 4629}}) == 4629
    assert count_jobs({"res": {"searchResults": [], "totalRecords": 0}}) == 0
    assert count_jobs({"jobs": [{}, {}]}) == 2
    assert count_jobs({"jobs": []}) == 0
    assert count_jobs({"totalFound": 3, "content": []}) == 3
    assert count_jobs({"total": 2000, "jobPostings": [{}]}) == 1
    assert count_jobs([{"text": "Role"}]) == 1
    assert count_jobs({"hello": "page"}) is None
    print("self-check ok")


def main() -> None:
    import argparse

    parser = argparse.ArgumentParser(description="Search every stored careers page with one rule per system.")
    parser.add_argument("--self-check", action="store_true", help="Check the rules locally. Does not use the network.")
    args = parser.parse_args()
    if args.self_check:
        self_check()
        return
    if not DB_PATH.exists():
        raise SystemExit("Build the catalog first: python3 catalog/build-catalog.py")
    agent = user_agent()
    connection = sqlite3.connect(DB_PATH)
    verify_stored(connection, agent)


if __name__ == "__main__":
    main()
