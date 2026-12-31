# Job board catalog

SQLite record of sites that might publish a job list, and how Job IDE treats each one. The check date is 2026-11-28. The app does not read this database yet.

A publisher is the site. An endpoint is the URL pattern and the result of calling it. Filter parity says what a filter can honestly do on that payload. A sample call is one URL that was actually requested. App use says whether the desktop app imports it. There are two work streams. Plug in the job boards stores active jobs and the posting text. Compare a resume starts after that, and uses the local model only on jobs already stored.

There are two plugin classes. A list feed is a structured JSON, XML, or RSS list. A career page is a public openings site, with its own plugin per system (NeoGov, PeopleSoft, and the same idea for boards whose list we have not unlocked). Taleo and jobs2web lists are read by `harvest-jobs.py`. The Chicago employee file is not a career board and is not imported.

`company` is the combined list. Every US-listed issuer is one row. Private names from a handed list are more rows. The YC directory adds startups, with the region YC publishes. That region is where YC says the company is based. It is not the legal country of registration. `registration_country` stays empty until a registry such as the SEC filing or the GLEIF legal-entity file says the country. `company_board` hangs a Greenhouse, Ashby, or other board off that company after the board has returned jobs. `opening` is one job from a fetch. It is live when the latest fetch still lists it. Sponsorship stays unknown until the posting text says otherwise. Job country is filled only when the workplace text names a country.

## Find the next career page

The checker reads the official website from Wikidata, follows a careers or jobs link, and writes a row only when that request succeeds. A miss is stored as an attempt. Set `JOB_IDE_USER_AGENT` to your name and email. Wikidata expects a request it can identify.

```bash
# =============================================================================
# COMMAND GLOSSARY — tools used in this script
# -----
# python3  Python interpreter. Here: looks up one listed company and may write
#          one career page into the local catalog database.
# =============================================================================

# Look up AAPL, follow its careers link, and save the address only if it answers.
# Reads the catalog database. Writes one attempt, and a career page only on success.
# Contacts Wikidata and the company website.
JOB_IDE_USER_AGENT="Your Name you@example.com" python3 catalog/discover-career-pages.py --ticker AAPL

# Check the link picker without contacting any site.
# Changes nothing.
python3 catalog/discover-career-pages.py --self-check
```

Company boards (Greenhouse, Lever, Ashby, and the other applicant-tracking lists) each stay their own seat. Aggregators such as Himalayas attach to a company-board seat only when the company, title, and location match exactly one seat. HTML career sites, recruiting pages, and the Chicago employee file stay out.

## Search a stored careers page

A company row is not a careers page. Search only the address already stored on `company_board`. The system picks the request. Do not guess a short name across the whole company list.

| System | Request | What counts as jobs |
| --- | --- | --- |
| Ashby, Greenhouse, Lever, SmartRecruiters, BambooHR, Workable | GET the stored list | The job array has rows |
| Workday | POST the stored list | The `jobPostings` page has rows. The total field is not the opening count. Walk later pages by raising offset until a page is empty or repeats an earlier page. |
| Apple | POST `https://jobs.apple.com/api/v1/search` | `totalRecords`. The United States filter value is `postLocation-USA`. The locale header is `en_US` and `browserLocale` is `en-us`. The token is read from the CSRF response header and is not stored. |
| Taleo | GET the career-section list, then the page-size form | The list script names each opening. A host with more than one career section is read section by section. |
| jobs2web | GET `/search/` on the stored host | Each job tile is one opening. Later pages raise `startrow` by the tiles already read. |
| Company site, NeoGov, and the other page systems | GET the page | Nothing. A 200 means the front door answers |

An empty list is a real answer. A page that answers with HTML is a front door, not a list. A company with no stored page is not searched. Finding that page is the discovery step above. A later fetch that leaves an opening out is what marks it missing.

```bash
# =============================================================================
# COMMAND GLOSSARY — tools used in this script
# -----
# python3  Python interpreter. Here: requests each stored careers page and
#          prints whether that system's request returned jobs.
# =============================================================================

# Check the request rules without contacting any site.
# Changes nothing.
python3 catalog/search-careers.py --self-check

# Search every stored careers page. Prints a count per company.
# Reads the catalog. Does not write it. Contacts each stored board once.
JOB_IDE_USER_AGENT="Your Name you@example.com" python3 catalog/search-careers.py
```

## Rebuild the database

```bash
# =============================================================================
# COMMAND GLOSSARY — tools used in this script
# -----
# python3  Python interpreter. Here: rebuilds the SQLite catalog from the SQL files.
# =============================================================================

# Rebuild job-boards.sqlite from schema.sql and seed.sql.
# Deletes the old database file in this folder, then writes a new one. Does not fetch any site.
python3 catalog/build-catalog.py
```
