#!/usr/bin/env python3
"""Find a listed company's career page and save it only when the request works.

Looks up the official website on Wikidata by SEC CIK, follows a careers or jobs
link on that site, and classifies the address. A career_page row is written only
after a successful response. A failed lookup is stored as an attempt, not a URL.

Usage:
  JOB_IDE_USER_AGENT="Your Name you@example.com" python3 discover-career-pages.py --ticker AAPL
  JOB_IDE_USER_AGENT="Your Name you@example.com" python3 discover-career-pages.py --limit 5
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DB_PATH = ROOT / "job-boards.sqlite"
LOG_PATH = ROOT / "career-discoveries.jsonl"

CAREER_HREF = re.compile(r"(career|jobs?|join-us|work-with-us)", re.I)
SKIP_SCHEME = ("mailto:", "javascript:", "tel:", "#")

# Host fragment, system name, plugin class. List feeds get an API check.
SYSTEMS = (
    ("greenhouse.io", "Greenhouse", "list_feed"),
    ("lever.co", "Lever", "list_feed"),
    ("ashbyhq.com", "Ashby", "list_feed"),
    ("myworkdayjobs.com", "Workday", "list_feed"),
    ("bamboohr.com", "BambooHR", "list_feed"),
    ("smartrecruiters.com", "SmartRecruiters", "list_feed"),
    ("workable.com", "Workable", "list_feed"),
    ("governmentjobs.com", "NeoGov", "career_page"),
    ("taleo.net", "Taleo", "career_page"),
    ("taleo.com", "Taleo", "career_page"),
    ("jobs2web.com", "jobs2web", "career_page"),
    ("icims.com", "iCIMS", "career_page"),
    ("successfactors.com", "SuccessFactors", "career_page"),
    ("personio.de", "Personio", "list_feed"),
    ("personio.com", "Personio", "list_feed"),
)


def user_agent() -> str:
    agent = os.environ.get("JOB_IDE_USER_AGENT", "").strip()
    if not agent:
        raise SystemExit(
            "Set JOB_IDE_USER_AGENT to your name and email. "
            "Wikidata and the SEC expect a request they can identify."
        )
    return agent


def choose_website(urls: list[str]) -> str | None:
    """Pick one official site from a pile of locale homepages."""
    if not urls:
        return None

    def rank(url: str) -> tuple[int, int, str]:
        parsed = urllib.parse.urlparse(url)
        host = parsed.netloc.lower().removeprefix("www.")
        path = parsed.path.strip("/")
        score = path.count("/")
        if path:
            score += 2
        if not host.endswith(".com"):
            score += 4
        if host.endswith(".cn") or ".cn/" in url:
            score += 6
        return (score, len(url), url)

    return sorted(urls, key=rank)[0]


def classify_url(url: str) -> tuple[str, str]:
    host = urllib.parse.urlparse(url).netloc.lower()
    for fragment, system_name, plugin_class in SYSTEMS:
        if fragment in host:
            return system_name, plugin_class
    return "company site", "career_page"


class LinkParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.links: list[tuple[str, str]] = []
        self.chunks: list[list[str]] = []
        self._href: str | None = None
        self._text: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag != "a":
            return
        href = dict(attrs).get("href")
        if href:
            self._href = href
            self._text = []

    def handle_data(self, data: str) -> None:
        if self._href is not None:
            self._text.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self._href is not None:
            self.links.append((self._href, "".join(self._text)))
            self.chunks.append([piece.strip() for piece in self._text if piece.strip()])
            self._href = None
            self._text = []


def choose_careers_link(page_url: str, html: str) -> str | None:
    parser = LinkParser()
    parser.feed(html)
    page = urllib.parse.urlparse(page_url)
    candidates: list[tuple[int, str]] = []
    for href, text in parser.links:
        raw = href.strip()
        if not raw or raw.lower().startswith(SKIP_SCHEME):
            continue
        absolute = urllib.parse.urljoin(page_url, raw)
        parsed = urllib.parse.urlparse(absolute)
        if parsed.scheme not in ("http", "https"):
            continue
        blob = f"{parsed.path} {text}"
        if not CAREER_HREF.search(blob):
            continue
        score = 0
        if parsed.netloc == page.netloc:
            score -= 5
        if re.search(r"/careers?(/|$)", parsed.path, re.I):
            score -= 3
        elif re.search(r"/jobs?(/|$)", parsed.path, re.I):
            score -= 2
        candidates.append((score, absolute.split("#")[0]))
    if not candidates:
        return None
    return sorted(candidates)[0][1]


def fetch(url: str, agent: str, method: str = "GET", data: bytes | None = None) -> tuple[int, str, str]:
    """Return status, final URL, and a capped body. Raises on network failure."""
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ValueError(f"not an http(s) address: {url}")
    headers = {"User-Agent": agent, "Accept": "text/html,application/json,application/xml,*/*"}
    request = urllib.request.Request(url, data=data, headers=headers, method=method)
    # Scheme checked above; callers pass company website and career page URLs.
    # nosemgrep: python.lang.security.audit.dynamic-urllib-use-detected.dynamic-urllib-use-detected
    with urllib.request.urlopen(request, timeout=20) as response:
        body = response.read(400_000).decode("utf-8", "replace")
        return response.status, response.geturl(), body


def wikidata_websites(cik: int, agent: str) -> list[str]:
    query = f'''
    SELECT ?website WHERE {{
      ?company wdt:P5531 "{cik:010d}" ;
               wdt:P856 ?website .
    }} LIMIT 40
    '''
    address = "https://query.wikidata.org/sparql?" + urllib.parse.urlencode(
        {"query": query, "format": "json"}
    )
    status, _final, body = fetch(address, agent)
    if status != 200:
        raise RuntimeError(f"Wikidata returned {status}")
    payload = json.loads(body)
    return [row["website"]["value"] for row in payload["results"]["bindings"]]


def list_feed_check(system_name: str, url: str, agent: str) -> tuple[str, str] | None:
    """If this host has a known list API, request it. Return url and result, or None."""
    parsed = urllib.parse.urlparse(url)
    parts = [part for part in parsed.path.split("/") if part]
    if system_name == "Greenhouse" and parts:
        token = parts[0]
        api = f"https://boards-api.greenhouse.io/v1/boards/{urllib.parse.quote(token)}/jobs?content=false"
        status, _final, body = fetch(api, agent)
        if status == 200 and '"jobs"' in body:
            return api, "verified"
    if system_name == "Lever" and parts:
        site = parts[0] if parts[0] != "postings" else parts[-1]
        api = f"https://api.lever.co/v0/postings/{urllib.parse.quote(site)}?mode=json"
        status, _final, body = fetch(api, agent)
        if status == 200 and body.lstrip().startswith("["):
            return api, "verified"
    if system_name == "Ashby" and parts:
        token = parts[-1]
        api = f"https://api.ashbyhq.com/posting-api/job-board/{urllib.parse.quote(token)}"
        status, _final, body = fetch(api, agent)
        if status == 200 and '"jobs"' in body:
            return api, "verified"
    return None


def append_log(item: dict) -> None:
    with LOG_PATH.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(item, ensure_ascii=True) + "\n")


def record(connection: sqlite3.Connection, company: sqlite3.Row, result: dict) -> None:
    today = date.today().isoformat()
    connection.execute(
        """
        INSERT INTO career_discovery (
          cik, ticker, attempted_on, website, careers_url, http_status, outcome, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            company["cik"],
            company["ticker"],
            today,
            result.get("website"),
            result.get("careers_url"),
            result.get("http_status"),
            result["outcome"],
            result["notes"],
        ),
    )
    log_item = {
        "kind": "discovery",
        "cik": company["cik"],
        "ticker": company["ticker"],
        "attempted_on": today,
        "website": result.get("website"),
        "careers_url": result.get("careers_url"),
        "http_status": result.get("http_status"),
        "outcome": result["outcome"],
        "notes": result["notes"],
    }
    if result["outcome"] == "recorded":
        page_id = f"discovered-{company['ticker'].lower()}"
        readiness = "rows_ready" if result["check_result"] == "verified" else "front_door"
        connection.execute(
            """
            INSERT INTO career_page (
              career_page_id, cik, company_name, ticker, system_name,
              plugin_class, url, check_result, readiness, checked_on, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                page_id,
                company["cik"],
                company["name"],
                company["ticker"],
                result["system_name"],
                result["plugin_class"],
                result["url"],
                result["check_result"],
                readiness,
                today,
                result["notes"],
            ),
        )
        log_item_page = {
            "kind": "page",
            "career_page_id": page_id,
            "cik": company["cik"],
            "company_name": company["name"],
            "ticker": company["ticker"],
            "system_name": result["system_name"],
            "plugin_class": result["plugin_class"],
            "url": result["url"],
            "check_result": result["check_result"],
            "readiness": readiness,
            "checked_on": today,
            "notes": result["notes"],
        }
        append_log(log_item_page)
    append_log(log_item)
    connection.commit()


def investigate(company: sqlite3.Row, agent: str) -> dict:
    try:
        websites = wikidata_websites(int(company["cik"]), agent)
    except Exception as exc:
        return {"outcome": "request_failed", "notes": f"Wikidata did not answer. {exc}"}
    website = choose_website(websites)
    if website is None:
        return {"outcome": "no_website", "notes": "Wikidata has no official website for this SEC number."}
    try:
        status, final_site, html = fetch(website, agent)
    except Exception as exc:
        return {
            "outcome": "request_failed",
            "website": website,
            "notes": f"The official website did not answer. {exc}",
        }
    if status < 200 or status >= 300:
        return {
            "outcome": "request_failed",
            "website": website,
            "http_status": status,
            "notes": f"The official website returned {status}.",
        }
    careers = choose_careers_link(final_site, html)
    if careers is None:
        return {
            "outcome": "no_careers_link",
            "website": website,
            "http_status": status,
            "notes": "The official website answered and had no careers or jobs link.",
        }
    try:
        career_status, career_final, _body = fetch(careers, agent)
    except Exception as exc:
        return {
            "outcome": "request_failed",
            "website": website,
            "careers_url": careers,
            "notes": f"The careers link did not answer. {exc}",
        }
    if career_status < 200 or career_status >= 300:
        return {
            "outcome": "request_failed",
            "website": website,
            "careers_url": careers,
            "http_status": career_status,
            "notes": f"The careers link returned {career_status}.",
        }
    system_name, plugin_class = classify_url(career_final)
    saved_url = career_final
    check_result = "html_only"
    notes = f"Followed {website} to {career_final}."
    try:
        feed = list_feed_check(system_name, career_final, agent)
    except Exception as exc:
        feed = None
        notes += f" The list feed did not answer. {exc}"
    if feed is not None:
        saved_url, check_result = feed
        plugin_class = "list_feed"
        notes += " The list feed answered."
    return {
        "outcome": "recorded",
        "website": website,
        "careers_url": career_final,
        "http_status": career_status,
        "system_name": system_name,
        "plugin_class": plugin_class,
        "url": saved_url,
        "check_result": check_result,
        "notes": notes,
    }


def next_companies(connection: sqlite3.Connection, ticker: str | None, limit: int) -> list[sqlite3.Row]:
    connection.row_factory = sqlite3.Row
    if ticker:
        row = connection.execute(
            """
            SELECT listed_company.cik, listed_company.name, listed_ticker.ticker
            FROM listed_ticker
            JOIN listed_company ON listed_company.cik = listed_ticker.cik
            WHERE listed_ticker.ticker = ?
            """,
            (ticker.upper(),),
        ).fetchone()
        if row is None:
            raise SystemExit(f"{ticker} is not in the SEC list.")
        return [row]
    return list(
        connection.execute(
            """
            SELECT listed_company.cik, listed_company.name, MIN(listed_ticker.ticker) AS ticker
            FROM listed_company
            JOIN listed_ticker ON listed_ticker.cik = listed_company.cik
            WHERE listed_company.cik NOT IN (SELECT cik FROM career_page WHERE cik IS NOT NULL)
              AND listed_company.cik NOT IN (SELECT cik FROM career_discovery)
            GROUP BY listed_company.cik
            ORDER BY listed_company.cik
            LIMIT ?
            """,
            (limit,),
        )
    )


def self_check() -> None:
    assert choose_website(["https://apple.com.cn/", "https://apple.com/"]) == "https://apple.com/"
    assert classify_url("https://jobs.lever.co/spotify")[0] == "Lever"
    assert classify_url("https://boards.greenhouse.io/gitlab")[0] == "Greenhouse"
    html = '<a href="/careers">Jobs</a><a href="https://example.com/about">About</a>'
    assert choose_careers_link("https://example.com/", html) == "https://example.com/careers"
    print("self-check ok")


def main() -> None:
    parser = argparse.ArgumentParser(description="Find and record career pages for US-listed companies.")
    parser.add_argument("--ticker", help="One ticker, such as AAPL. Skips companies that were already checked when omitted.")
    parser.add_argument("--limit", type=int, default=1, help="How many unchecked companies to try. Default 1.")
    parser.add_argument("--self-check", action="store_true", help="Run the local checks and do not touch the network.")
    args = parser.parse_args()
    if args.self_check:
        self_check()
        return
    if not DB_PATH.exists():
        raise SystemExit("Build the catalog first: python3 catalog/build-catalog.py")
    agent = user_agent()
    connection = sqlite3.connect(DB_PATH)
    connection.row_factory = sqlite3.Row
    companies = next_companies(connection, args.ticker, args.limit)
    if not companies:
        print("No unchecked companies in this batch.")
        return
    for index, company in enumerate(companies):
        if index:
            time.sleep(2)
        result = investigate(company, agent)
        record(connection, company, result)
        print(f"{company['ticker']}\t{result['outcome']}\t{result.get('url') or result.get('careers_url') or ''}")


if __name__ == "__main__":
    main()
