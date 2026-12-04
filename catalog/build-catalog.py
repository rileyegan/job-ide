#!/usr/bin/env python3
"""Build job-boards.sqlite from schema.sql, seed.sql, and the SEC ticker snapshot."""

import json
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DB_PATH = ROOT / "job-boards.sqlite"
TICKER_PATH = ROOT / "sec-company-tickers.json"
DISCOVERY_LOG = ROOT / "career-discoveries.jsonl"
YC_PATH = ROOT / "yc-companies.json"
APP_LEDGER = Path.home() / "Library/Application Support/job-ide/ledger.json"

# Only set a job country when the workplace text names a country. A city is not enough.
JOB_COUNTRIES = (
    "United States of America",
    "United States",
    "United Kingdom",
    "United Arab Emirates",
    "India",
    "Canada",
    "France",
    "Germany",
    "Mexico",
    "Singapore",
    "Brazil",
    "Nigeria",
    "Israel",
    "Ireland",
    "Netherlands",
    "Australia",
    "Japan",
    "Spain",
    "Sweden",
    "Switzerland",
    "China",
    "Poland",
    "Indonesia",
    "Kenya",
    "South Africa",
    "South Korea",
    "New Zealand",
)

# Career pages already requested. Do not add a URL that has not been checked.
CHECKED_CAREER_PAGES = (
    (
        "spotify-lever",
        "SPOT",
        "Lever",
        "list_feed",
        "https://api.lever.co/v0/postings/spotify?mode=json",
        "verified",
        "2026-11-28",
        "Public company. Lever returned postings.",
    ),
    (
        "visa-smartrecruiters",
        "V",
        "SmartRecruiters",
        "list_feed",
        "https://api.smartrecruiters.com/v1/companies/Visa/postings?limit=1",
        "empty_sample",
        "2026-11-28",
        "Public company. The envelope came back and the content array was empty.",
    ),
    (
        "nvidia-workday",
        "NVDA",
        "Workday",
        "list_feed",
        "https://nvidia.wd5.myworkdayjobs.com/wday/cxs/nvidia/NVIDIAExternalCareerSite/jobs",
        "rate_limited",
        "2026-11-28",
        "Public company. One POST returned JSON. A repeat returned 429.",
    ),
    (
        "asana-bamboohr",
        "ASAN",
        "BambooHR",
        "list_feed",
        "https://asana.bamboohr.com/careers/list",
        "empty_sample",
        "2026-11-28",
        "Public company. JSON list returned with an empty result.",
    ),
)


WATCHED = (
    ("apollo", "Apollo", "private", None, "Named list on 2026-11-30", "Ashby", "apollo", "https://api.ashbyhq.com/posting-api/job-board/apollo", "Private company. The Ashby board returned jobs."),
    ("perplexity", "Perplexity", "private", None, "Named list on 2026-11-30", "Ashby", "perplexity", "https://api.ashbyhq.com/posting-api/job-board/perplexity", "Private company. The Ashby board returned jobs."),
    ("headway", "Headway", "private", None, "Named list on 2026-11-30", "Ashby", "headway", "https://api.ashbyhq.com/posting-api/job-board/headway", "Private company. The Ashby board returned jobs."),
    ("posthog", "PostHog", "private", None, "Named list on 2026-11-30", "Ashby", "posthog", "https://api.ashbyhq.com/posting-api/job-board/posthog", "Private company. The Ashby board returned jobs."),
    ("vanta", "Vanta", "private", None, "Named list on 2026-11-30", "Ashby", "vanta", "https://api.ashbyhq.com/posting-api/job-board/vanta", "Private company. The Ashby board returned jobs."),
    ("cursor", "Cursor", "private", None, "Named list on 2026-11-30", "Ashby", "cursor", "https://api.ashbyhq.com/posting-api/job-board/cursor", "Private company. The Ashby board returned jobs."),
    ("ramp", "Ramp", "private", None, "Named list on 2026-11-30", "Ashby", "ramp", "https://api.ashbyhq.com/posting-api/job-board/ramp", "Private company. The Ashby board returned jobs. A Greenhouse slug named ramp is a different, nearly empty board."),
    ("harvey", "Harvey", "private", None, "Named list on 2026-11-30", "Ashby", "harvey", "https://api.ashbyhq.com/posting-api/job-board/harvey", "Private company. The Ashby board returned jobs."),
    ("datadog", "Datadog", "listed", "DDOG", "Named list on 2026-11-30", "Greenhouse", "datadog", "https://boards-api.greenhouse.io/v1/boards/datadog/jobs?content=false", "Listed company. The Greenhouse board returned jobs."),
    ("anthropic", "Anthropic", "private", None, "Named list on 2026-11-30", "Greenhouse", "anthropic", "https://boards-api.greenhouse.io/v1/boards/anthropic/jobs?content=false", "Private company. The Greenhouse board returned jobs."),
)


def load_watched_companies(connection: sqlite3.Connection) -> None:
    for watched_id, name, ownership, ticker, source, system_name, slug, url, notes in WATCHED:
        cik = None
        if ticker:
            row = connection.execute(
                "SELECT cik FROM listed_ticker WHERE ticker = ?",
                (ticker,),
            ).fetchone()
            if row is None:
                raise SystemExit(f"{ticker} is not in the SEC ticker snapshot.")
            cik = row[0]
        connection.execute(
            """
            INSERT INTO watched_company (
              watched_id, name, ownership, ticker, cik, name_source,
              system_name, slug, list_url, added_on, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (watched_id, name, ownership, ticker, cik, source, system_name, slug, url, "2026-11-30", notes),
        )


def load_listed_companies(connection: sqlite3.Connection) -> None:
    if not TICKER_PATH.exists():
        raise SystemExit(f"Missing SEC ticker snapshot: {TICKER_PATH}")
    payload = json.loads(TICKER_PATH.read_text())
    companies: dict[int, str] = {}
    tickers: list[tuple[str, int]] = []
    for item in payload.values():
        cik = int(item["cik_str"])
        companies.setdefault(cik, str(item["title"]))
        tickers.append((str(item["ticker"]), cik))
    connection.executemany(
        "INSERT INTO listed_company (cik, name) VALUES (?, ?)",
        list(companies.items()),
    )
    connection.executemany(
        "INSERT INTO listed_ticker (ticker, cik) VALUES (?, ?)",
        tickers,
    )


def readiness_for(check_result: str, explicit: str | None = None) -> str:
    if explicit:
        return explicit
    if check_result == "verified":
        return "rows_ready"
    if check_result in ("empty_sample", "rate_limited"):
        return "request_found"
    return "front_door"


def load_checked_career_pages(connection: sqlite3.Connection) -> None:
    for page_id, ticker, system_name, plugin_class, url, result, checked_on, notes in CHECKED_CAREER_PAGES:
        company = connection.execute(
            """
            SELECT listed_company.cik, listed_company.name
            FROM listed_ticker
            JOIN listed_company ON listed_company.cik = listed_ticker.cik
            WHERE listed_ticker.ticker = ?
            """,
            (ticker,),
        ).fetchone()
        if company is None:
            raise SystemExit(f"{ticker} is not in the SEC ticker snapshot.")
        cik, name = company
        connection.execute(
            """
            INSERT INTO career_page (
              career_page_id, cik, company_name, ticker, system_name,
              plugin_class, url, check_result, readiness, checked_on, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                page_id,
                cik,
                name,
                ticker,
                system_name,
                plugin_class,
                url,
                result,
                readiness_for(result),
                checked_on,
                notes,
            ),
        )


def load_discovery_log(connection: sqlite3.Connection) -> None:
    if not DISCOVERY_LOG.exists():
        return
    for line in DISCOVERY_LOG.read_text().splitlines():
        if not line.strip():
            continue
        item = json.loads(line)
        if item["kind"] == "discovery":
            connection.execute(
                """
                INSERT INTO career_discovery (
                  cik, ticker, attempted_on, website, careers_url, http_status, outcome, notes
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    item["cik"],
                    item["ticker"],
                    item["attempted_on"],
                    item.get("website"),
                    item.get("careers_url"),
                    item.get("http_status"),
                    item["outcome"],
                    item["notes"],
                ),
            )
            continue
        if item["kind"] != "page":
            raise SystemExit(f"Unknown discovery log kind: {item['kind']}")
        exists = connection.execute(
            "SELECT 1 FROM career_page WHERE career_page_id = ?",
            (item["career_page_id"],),
        ).fetchone()
        if exists:
            continue
        connection.execute(
            """
            INSERT INTO career_page (
              career_page_id, cik, company_name, ticker, system_name,
              plugin_class, url, check_result, readiness, checked_on, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item["career_page_id"],
                item["cik"],
                item["company_name"],
                item["ticker"],
                item["system_name"],
                item["plugin_class"],
                item["url"],
                item["check_result"],
                readiness_for(item["check_result"], item.get("readiness")),
                item["checked_on"],
                item["notes"],
            ),
        )


def build_company_ledger(connection: sqlite3.Connection) -> None:
    connection.execute(
        """
        INSERT INTO company (company_id, name, cik, ownership, name_source, notes)
        SELECT
          'cik:' || cik,
          name,
          cik,
          'listed',
          'sec',
          'US-listed issuer from the SEC ticker file. No job board is attached yet.'
        FROM listed_company
        """
    )
    connection.row_factory = sqlite3.Row
    for watched in connection.execute("SELECT * FROM watched_company"):
        if watched["cik"] is not None:
            company_id = f"cik:{watched['cik']}"
            connection.execute(
                """
                UPDATE company
                SET name_source = 'sec and named list',
                    notes = ?
                WHERE company_id = ?
                """,
                (watched["notes"], company_id),
            )
        else:
            company_id = f"name:{watched['watched_id']}"
            connection.execute(
                """
                INSERT INTO company (company_id, name, cik, ownership, name_source, notes)
                VALUES (?, ?, NULL, 'private', 'named list', ?)
                """,
                (company_id, watched["name"], watched["notes"]),
            )
        connection.execute(
            """
            INSERT OR IGNORE INTO company_board (
              company_id, system_name, slug, list_url, check_result, notes
            ) VALUES (?, ?, ?, ?, 'verified', ?)
            """,
            (company_id, watched["system_name"], watched["slug"], watched["list_url"], watched["notes"]),
        )
    for page in connection.execute("SELECT * FROM career_page"):
        if page["cik"] is None:
            continue
        company_id = f"cik:{page['cik']}"
        connection.execute(
            """
            INSERT OR IGNORE INTO company_board (
              company_id, system_name, slug, list_url, check_result, notes
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                company_id,
                page["system_name"],
                page["ticker"] or page["career_page_id"],
                page["url"],
                page["check_result"],
                page["notes"],
            ),
        )
    gitlab = connection.execute(
        "SELECT cik FROM listed_ticker WHERE ticker = 'GTLB'"
    ).fetchone()
    if gitlab is None:
        connection.execute(
            """
            INSERT INTO company (company_id, name, cik, ownership, name_source, notes)
            VALUES (
              'name:gitlab',
              'GitLab',
              NULL,
              'private',
              'job board import',
              'Openings were copied into the app ledger from the public Greenhouse board.'
            )
            """
        )
        gitlab_id = "name:gitlab"
    else:
        gitlab_id = f"cik:{gitlab['cik']}"
    connection.execute(
        """
        INSERT OR IGNORE INTO company_board (
          company_id, system_name, slug, list_url, check_result, notes
        ) VALUES (
          ?,
          'Greenhouse',
          'gitlab',
          'https://boards-api.greenhouse.io/v1/boards/gitlab/jobs?content=false',
          'verified',
          'Public Greenhouse board. Openings are already in the app ledger.'
        )
        """,
        (gitlab_id,),
    )
    connection.row_factory = None


def name_key(value: str) -> str:
    suffixes = {"inc", "llc", "ltd", "corp", "co", "company", "incorporated", "limited", "sa"}
    words = (
        value.lower()
        .replace("&", " and ")
        .replace(".", " ")
        .replace(",", " ")
    ).split()
    words = [word for word in words if word.isalnum() or word]
    cleaned = []
    for word in words:
        token = "".join(ch for ch in word if ch.isalnum())
        if token:
            cleaned.append(token)
    while len(cleaned) > 1 and cleaned[-1] in suffixes:
        cleaned.pop()
    return " ".join(cleaned)


def job_country(text: str | None) -> str | None:
    if not text:
        return None
    folded = text.lower()
    for country in sorted(JOB_COUNTRIES, key=len, reverse=True):
        if country.lower() in folded:
            return country
    return None


def load_yc_companies(connection: sqlite3.Connection) -> None:
    if not YC_PATH.exists():
        return
    payload = json.loads(YC_PATH.read_text())
    existing = {
        name_key(row[0]): row[1]
        for row in connection.execute("SELECT name, company_id FROM company")
    }
    for company in payload:
        yc_id = company.get("id")
        yc_name = (company.get("name") or "").strip()
        if yc_id is None or not yc_name:
            continue
        key = name_key(yc_name)
        if key in existing:
            continue
        regions = company.get("regions") or []
        stated = regions[0] if regions else None
        if stated == "Remote":
            stated = None
        places = ", ".join(company.get("locations") or [])
        notes = (
            f"YC directory batch {company.get('batch') or 'unknown'}, "
            f"status {company.get('status') or 'unknown'}. "
            "stated_region is the directory region, not the country of registration. "
            f"Offices named by YC: {places or 'none'}."
        )
        company_id = f"yc:{yc_id}"
        connection.execute(
            """
            INSERT INTO company (
              company_id, name, cik, ownership, name_source, registration_country, stated_region, notes
            ) VALUES (?, ?, NULL, 'private', 'yc directory', NULL, ?, ?)
            """,
            (company_id, yc_name, stated, notes),
        )
        existing[key] = company_id


def load_openings_from_app_ledger(connection: sqlite3.Connection) -> None:
    if not APP_LEDGER.exists():
        return
    ledger = json.loads(APP_LEDGER.read_text())
    companies = {
        name_key(row[0]): row[1]
        for row in connection.execute("SELECT name, company_id FROM company")
    }
    by_id = {row["id"]: row for row in ledger.get("companies") or []}
    for role in ledger.get("requisitions") or []:
        source = by_id.get(role.get("companyId"))
        if source is None:
            continue
        company_id = companies.get(source.get("nameKey") or name_key(source.get("name") or ""))
        if company_id is None:
            continue
        workplace = role.get("location") or ""
        live = "live"
        checked = role.get("lastSeenAt")
        connection.execute(
            """
            INSERT OR REPLACE INTO opening (
              opening_id, company_id, title, workplace_text, job_country,
              sponsorship, live_status, last_checked, source_url, notes
            ) VALUES (?, ?, ?, ?, ?, 'unknown', ?, ?, ?, ?)
            """,
            (
                role["id"],
                company_id,
                role.get("title") or "",
                workplace,
                job_country(workplace),
                live,
                checked,
                role.get("canonicalUrl"),
                "Copied from the app ledger after a board fetch. Sponsorship was not on the list payload. "
                "Job country is set only when the workplace text names a country. A later fetch that omits "
                "this opening marks it missing.",
            ),
        )


def main() -> None:
    if DB_PATH.exists():
        DB_PATH.unlink()
    connection = sqlite3.connect(DB_PATH)
    connection.executescript((ROOT / "schema.sql").read_text())
    connection.executescript((ROOT / "seed.sql").read_text())
    load_listed_companies(connection)
    load_watched_companies(connection)
    load_checked_career_pages(connection)
    load_discovery_log(connection)
    build_company_ledger(connection)
    load_yc_companies(connection)
    load_openings_from_app_ledger(connection)
    connection.commit()
    broken = connection.execute("PRAGMA foreign_key_check").fetchall()
    if broken:
        raise SystemExit(f"Foreign key check failed: {broken}")
    missing = connection.execute(
        """
        SELECT publisher_id FROM publisher
        WHERE publisher_id NOT IN (SELECT publisher_id FROM app_use)
        """
    ).fetchall()
    if missing:
        raise SystemExit(f"Publishers without an app_use row: {missing}")
    payroll = connection.execute(
        """
        SELECT fold_rule FROM endpoint WHERE endpoint_id = 'chicago-employees'
        """
    ).fetchone()
    if payroll != ("do_not_import",):
        raise SystemExit("Chicago payroll file must stay out of the aggregate.")
    payroll_class = connection.execute(
        "SELECT plugin_class FROM publisher WHERE publisher_id = 'chicago-payroll'"
    ).fetchone()
    if payroll_class != ("not_a_board",):
        raise SystemExit("Chicago payroll file must be marked not a career board.")
    careers_class = connection.execute(
        "SELECT plugin_class FROM publisher WHERE publisher_id = 'chicago-careers'"
    ).fetchone()
    if careers_class != ("career_page",):
        raise SystemExit("Chicago CAREERS must be a career-page plugin.")
    orphan_items = connection.execute(
        """
        SELECT item_id FROM work_item
        WHERE stream_id NOT IN (SELECT stream_id FROM work_stream)
        """
    ).fetchall()
    if orphan_items:
        raise SystemExit(f"Work items without a stream: {orphan_items}")
    counts = connection.execute(
        """
        SELECT check_result, COUNT(*) FROM endpoint GROUP BY check_result ORDER BY check_result
        """
    ).fetchall()
    issuers = connection.execute("SELECT COUNT(*) FROM listed_company").fetchone()[0]
    symbols = connection.execute("SELECT COUNT(*) FROM listed_ticker").fetchone()[0]
    pages = connection.execute("SELECT COUNT(*) FROM career_page").fetchone()[0]
    watched = connection.execute("SELECT COUNT(*) FROM watched_company").fetchone()[0]
    print(f"watched companies: {watched}")
    companies = connection.execute("SELECT COUNT(*) FROM company").fetchone()[0]
    private = connection.execute(
        "SELECT COUNT(*) FROM company WHERE ownership = 'private'"
    ).fetchone()[0]
    boards = connection.execute("SELECT COUNT(*) FROM company_board").fetchone()[0]
    print(f"companies: {companies}")
    print(f"private companies: {private}")
    print(f"company boards: {boards}")
    regions = connection.execute(
        """
        SELECT stated_region, COUNT(*) FROM company
        WHERE name_source = 'yc directory' AND stated_region IS NOT NULL
        GROUP BY stated_region ORDER BY COUNT(*) DESC LIMIT 8
        """
    ).fetchall()
    openings = connection.execute("SELECT COUNT(*) FROM opening").fetchone()[0]
    with_country = connection.execute(
        "SELECT COUNT(*) FROM opening WHERE job_country IS NOT NULL"
    ).fetchone()[0]
    print(f"openings: {openings}")
    print(f"openings with a country in the workplace text: {with_country}")
    print("yc regions:")
    for region, count in regions:
        print(f"  {count} {region}")
    print(f"Wrote {DB_PATH}")
    print(f"listed companies: {issuers}")
    print(f"listed tickers: {symbols}")
    print(f"checked career pages: {pages}")
    for result, count in counts:
        print(f"{result}: {count}")


if __name__ == "__main__":
    main()
