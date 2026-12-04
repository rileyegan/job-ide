-- Job IDE catalog of sites that might publish a job list.
-- Checked 2026-11-28. This file is the schema. seed.sql is the rows.
-- The running app does not read this database yet.

PRAGMA foreign_keys = ON;

CREATE TABLE publisher (
  publisher_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('ats', 'aggregator', 'government', 'military', 'dataset')),
  jurisdiction TEXT NOT NULL CHECK (jurisdiction IN ('private', 'federal', 'state', 'county', 'city', 'town', 'military', 'multi')),
  place TEXT NOT NULL,
  homepage TEXT NOT NULL,
  list_access TEXT NOT NULL CHECK (list_access IN ('public_json', 'public_xml', 'public_rss', 'api_key', 'html_only', 'none')),
  account_required INTEGER NOT NULL CHECK (account_required IN (0, 1)),
  -- list_feed: structured feed, the direct plugins.
  -- career_page: public openings site, a separate plugin per system.
  -- not_a_board: a file that is not open jobs. Kept so it is not fetched.
  plugin_class TEXT NOT NULL DEFAULT 'list_feed' CHECK (plugin_class IN ('list_feed', 'career_page', 'not_a_board'))
);

CREATE TABLE endpoint (
  endpoint_id TEXT PRIMARY KEY,
  publisher_id TEXT NOT NULL REFERENCES publisher (publisher_id),
  url_template TEXT NOT NULL,
  http_method TEXT NOT NULL CHECK (http_method IN ('GET', 'POST')),
  auth TEXT NOT NULL CHECK (auth IN ('none', 'api_key')),
  response_shape TEXT NOT NULL,
  checked_on TEXT NOT NULL,
  check_result TEXT NOT NULL CHECK (check_result IN (
    'verified', 'empty_sample', 'key_required', 'html_only', 'unavailable', 'rate_limited'
  )),
  aggregate_role TEXT NOT NULL CHECK (aggregate_role IN ('company_board', 'aggregator', 'catalog_only', 'career_page')),
  fold_rule TEXT NOT NULL CHECK (fold_rule IN ('own_seat', 'attach_when_unique', 'do_not_import', 'page_plugin')),
  pay_parity TEXT NOT NULL CHECK (pay_parity IN ('exact', 'dropped', 'unavailable')),
  notes TEXT NOT NULL
);

CREATE TABLE filter_parity (
  endpoint_id TEXT NOT NULL REFERENCES endpoint (endpoint_id),
  filter_key TEXT NOT NULL,
  parity TEXT NOT NULL CHECK (parity IN ('exact', 'approximate', 'dropped', 'unavailable')),
  detail TEXT NOT NULL,
  PRIMARY KEY (endpoint_id, filter_key)
);

CREATE TABLE sample_call (
  sample_id INTEGER PRIMARY KEY,
  endpoint_id TEXT NOT NULL REFERENCES endpoint (endpoint_id),
  tenant TEXT NOT NULL,
  called_url TEXT NOT NULL,
  observed_on TEXT NOT NULL,
  http_status INTEGER NOT NULL,
  signal TEXT NOT NULL
);

CREATE TABLE app_use (
  publisher_id TEXT PRIMARY KEY REFERENCES publisher (publisher_id),
  app_status TEXT NOT NULL CHECK (app_status IN ('wired', 'experiment', 'catalog_only')),
  connector_id TEXT,
  notes TEXT NOT NULL
);

CREATE TABLE work_stream (
  stream_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  aim TEXT NOT NULL,
  distance TEXT NOT NULL CHECK (distance IN ('near', 'next', 'far', 'watch')),
  sort_order INTEGER NOT NULL
);

CREATE TABLE work_item (
  item_id TEXT PRIMARY KEY,
  stream_id TEXT NOT NULL REFERENCES work_stream (stream_id),
  publisher_id TEXT REFERENCES publisher (publisher_id),
  title TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('done', 'ready', 'blocked', 'out')),
  distance TEXT NOT NULL CHECK (distance IN ('near', 'next', 'far', 'watch')),
  notes TEXT NOT NULL
);

-- US-listed issuers from the SEC ticker file. One company can have several tickers.
-- A row here is not a career page.
CREATE TABLE listed_company (
  cik INTEGER PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE listed_ticker (
  ticker TEXT PRIMARY KEY,
  cik INTEGER NOT NULL REFERENCES listed_company (cik)
);

-- One attempt to find a career page. A failed attempt does not create a career_page row.
CREATE TABLE career_discovery (
  discovery_id INTEGER PRIMARY KEY,
  cik INTEGER NOT NULL REFERENCES listed_company (cik),
  ticker TEXT NOT NULL,
  attempted_on TEXT NOT NULL,
  website TEXT,
  careers_url TEXT,
  http_status INTEGER,
  outcome TEXT NOT NULL CHECK (outcome IN ('recorded', 'no_website', 'no_careers_link', 'request_failed')),
  notes TEXT NOT NULL
);

-- Companies we chose to search. The name source says how they got on the list.
-- The app ledger is a copy of openings. This table is the list of who to fetch.
CREATE TABLE watched_company (
  watched_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  ownership TEXT NOT NULL CHECK (ownership IN ('private', 'listed')),
  ticker TEXT,
  cik INTEGER REFERENCES listed_company (cik),
  name_source TEXT NOT NULL,
  system_name TEXT NOT NULL,
  slug TEXT NOT NULL,
  list_url TEXT NOT NULL,
  added_on TEXT NOT NULL,
  notes TEXT NOT NULL
);

-- One row per company we know. Listed issuers and private names live here together.
-- A job board is an add-on on company_board, not a separate company.
CREATE TABLE company (
  company_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  cik INTEGER UNIQUE REFERENCES listed_company (cik),
  ownership TEXT NOT NULL CHECK (ownership IN ('listed', 'private')),
  name_source TEXT NOT NULL,
  -- Legal country of registration, from a registry. Null until a registry says so.
  registration_country TEXT,
  -- Where a directory says the company is based. Not the legal registration country.
  stated_region TEXT,
  notes TEXT NOT NULL
);

-- An opening from a board fetch. Sponsorship stays unknown until the posting text says it.
-- live means the last fetch still listed it. missing means a later fetch left it out.
CREATE TABLE opening (
  opening_id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES company (company_id),
  title TEXT NOT NULL,
  workplace_text TEXT,
  job_country TEXT,
  sponsorship TEXT NOT NULL CHECK (sponsorship IN ('unknown', 'listed', 'not_listed')),
  live_status TEXT NOT NULL CHECK (live_status IN ('unchecked', 'live', 'missing')),
  last_checked TEXT,
  source_url TEXT,
  notes TEXT NOT NULL
);

CREATE TABLE company_board (
  company_id TEXT NOT NULL REFERENCES company (company_id),
  system_name TEXT NOT NULL,
  slug TEXT NOT NULL,
  list_url TEXT NOT NULL,
  check_result TEXT NOT NULL,
  notes TEXT NOT NULL,
  PRIMARY KEY (company_id, system_name, slug)
);

-- A career page is recorded only after a check. Most listed companies have none yet.
CREATE TABLE career_page (
  career_page_id TEXT PRIMARY KEY,
  cik INTEGER REFERENCES listed_company (cik),
  company_name TEXT NOT NULL,
  ticker TEXT,
  system_name TEXT NOT NULL,
  plugin_class TEXT NOT NULL CHECK (plugin_class IN ('list_feed', 'career_page')),
  url TEXT NOT NULL,
  check_result TEXT NOT NULL,
  -- front_door: the careers site answers, openings are not rows yet.
  -- request_found: the page's own job request answers, rows are not confirmed.
  -- rows_ready: the request returned job rows.
  readiness TEXT NOT NULL CHECK (readiness IN ('front_door', 'request_found', 'rows_ready')),
  checked_on TEXT NOT NULL,
  notes TEXT NOT NULL
);
