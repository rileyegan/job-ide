#!/usr/bin/env python3
"""One request layer for every job-board and careers-page call.

Rules every caller gets:

- One identified client. The user agent carries a name and an email.
- One request at a time per host, with a pause between requests.
- robots.txt is read once per host per day and followed for web pages.
  A documented public API on API_POLICY skips robots for that host only.
- 429 and 503 pause the host. Retry-After is honored. The run does not wait out
  a long pause; the host is skipped until the pause ends.
- 401, 403, and challenge pages stop that host for seven days. Nothing tries
  to get around a block: no proxies, no rotated agents, no headless browser.
- ETag and Last-Modified are sent back, so an unchanged list costs a 304.
- Each run has a request budget and a per-host budget.

Nothing here logs in, stores cookies past one call chain, or stores tokens.
"""

from __future__ import annotations

import email.utils
import json
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
from dataclasses import dataclass, field
from http.cookiejar import CookieJar

# Hosts whose operator publishes the endpoint for programmatic use.
# robots.txt on these hosts is aimed at crawlers of web pages.
API_POLICY = {
    "boards-api.greenhouse.io": "https://developers.greenhouse.io/job-board.html",
    "api.lever.co": "https://github.com/lever/postings-api",
    "api.ashbyhq.com": "https://developers.ashbyhq.com/docs/public-job-posting-api",
    "query.wikidata.org": "https://meta.wikimedia.org/wiki/User-Agent_policy",
}

PAGE_INTERVAL = 3.0
API_INTERVAL = 1.0
BLOCK_SECONDS = 7 * 24 * 3600
DEFAULT_PAUSE = 300
SOCKET_TIMEOUT = 15
TOTAL_SECONDS = 60
ROBOTS_SILENT = "robots.txt did not answer"
CHALLENGE_MARKERS = (
    "captcha",
    "cf-chl-",
    "challenge-platform",
    "attention required",
    "access denied",
    "are you a robot",
    "px-captcha",
)


@dataclass
class Reply:
    """What one request produced. outcome is the field callers branch on."""

    outcome: str
    status: int | None = None
    url: str = ""
    body: bytes = b""
    headers: dict = field(default_factory=dict)
    note: str = ""

    @property
    def ok(self) -> bool:
        return self.outcome == "ok"

    def text(self) -> str:
        return self.body.decode("utf-8", "replace")

    def json(self):
        return json.loads(self.text())


class Polite:
    """Shared, thread-safe request gate. One instance per run."""

    def __init__(
        self,
        agent: str,
        host_state: dict[str, dict] | None = None,
        validators: dict[str, dict] | None = None,
        budget: int = 500,
        host_budget: int = 120,
    ) -> None:
        if "@" not in agent:
            raise ValueError("The user agent must include a contact email.")
        self.agent = agent
        self.budget = budget
        self.host_budget = host_budget
        self.used = 0
        self.host_used: dict[str, int] = {}
        self.host_state = host_state if host_state is not None else {}
        self.validators = validators if validators is not None else {}
        self.next_at: dict[str, float] = {}
        self.robots: dict[str, urllib.robotparser.RobotFileParser | str] = {}
        self.log: list[dict] = []
        self._lock = threading.Lock()
        self._host_locks: dict[str, threading.Lock] = {}

    def _host_lock(self, host: str) -> threading.Lock:
        with self._lock:
            if host not in self._host_locks:
                self._host_locks[host] = threading.Lock()
            return self._host_locks[host]

    def _interval(self, host: str) -> float:
        base = API_INTERVAL if host in API_POLICY else PAGE_INTERVAL
        parser = self.robots.get(host)
        if isinstance(parser, urllib.robotparser.RobotFileParser):
            delay = parser.crawl_delay(self.agent)
            if delay:
                return max(base, float(delay))
        return base

    def _paused(self, host: str) -> str | None:
        state = self.host_state.get(host) or {}
        until = state.get("pause_until") or 0
        if until > time.time():
            return state.get("reason") or "paused"
        return None

    def _pause(self, host: str, seconds: float, reason: str) -> None:
        with self._lock:
            self.host_state[host] = {
                "pause_until": time.time() + seconds,
                "reason": reason,
            }

    def _spend(self, host: str) -> bool:
        with self._lock:
            if self.used >= self.budget:
                return False
            if self.host_used.get(host, 0) >= self.host_budget:
                return False
            self.used += 1
            self.host_used[host] = self.host_used.get(host, 0) + 1
            return True

    def _wait_turn(self, host: str) -> None:
        delay = self.next_at.get(host, 0) - time.time()
        if delay > 0:
            time.sleep(delay)
        self.next_at[host] = time.time() + self._interval(host)

    def _record(self, method: str, url: str, reply: Reply) -> None:
        with self._lock:
            self.log.append({
                "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "host": urllib.parse.urlparse(url).netloc.lower(),
                "method": method,
                "url": url.split("?")[0],
                "status": reply.status,
                "outcome": reply.outcome,
                "bytes": len(reply.body),
            })

    def _robots_allows(self, url: str, host: str) -> str | None:
        """Return None when allowed, or a reason string. Follows RFC 9309."""
        if host in API_POLICY:
            return None
        parsed = urllib.parse.urlparse(url)
        cached = self.robots.get(host)
        if cached is None:
            robots_url = f"{parsed.scheme}://{parsed.netloc}/robots.txt"
            raw = self._raw("GET", robots_url, host, None, {}, 300_000, robots=True)
            if raw.status is not None and 200 <= raw.status < 300:
                parser = urllib.robotparser.RobotFileParser()
                parser.parse(raw.text().splitlines())
                cached = parser
            elif raw.status is not None and 400 <= raw.status < 500 and raw.status != 429:
                cached = "allow_all"
            else:
                self._pause(host, DEFAULT_PAUSE, ROBOTS_SILENT)
                return ROBOTS_SILENT
            self.robots[host] = cached
        if cached == "allow_all":
            return None
        assert isinstance(cached, urllib.robotparser.RobotFileParser)
        if cached.can_fetch(self.agent, url):
            return None
        return "robots.txt disallows this path"

    def _raw(
        self,
        method: str,
        url: str,
        host: str,
        data: bytes | None,
        headers: dict,
        max_bytes: int,
        opener: urllib.request.OpenerDirector | None = None,
        robots: bool = False,
    ) -> Reply:
        if not self._spend(host):
            return Reply("budget", note="request budget reached")
        with self._host_lock(host):
            self._wait_turn(host)
            full = {"User-Agent": self.agent, "Accept": "*/*", **headers}
            request = urllib.request.Request(url, data=data, headers=full, method=method)
            open_url = opener.open if opener else urllib.request.urlopen
            try:
                started = time.monotonic()
                with open_url(request, timeout=SOCKET_TIMEOUT) as response:
                    pieces, size = [], 0
                    while size <= max_bytes:
                        if time.monotonic() - started > TOTAL_SECONDS:
                            raise TimeoutError(f"no full reply within {TOTAL_SECONDS} seconds")
                        piece = response.read(min(262_144, max_bytes + 1 - size))
                        if not piece:
                            break
                        pieces.append(piece)
                        size += len(piece)
                    body = b"".join(pieces)
                    too_large = len(body) > max_bytes
                    reply = Reply(
                        "too_large" if too_large else "ok",
                        response.status,
                        response.geturl(),
                        body,
                        {key.lower(): value for key, value in response.headers.items()},
                    )
            except urllib.error.HTTPError as exc:
                body = exc.read(4000) if hasattr(exc, "read") else b""
                reply = Reply(
                    "http_error",
                    exc.code,
                    url,
                    body,
                    {key.lower(): value for key, value in (exc.headers or {}).items()},
                )
            except Exception as exc:
                reply = Reply("network_error", None, url, b"", {}, str(exc)[:200])
        if not robots:
            self._record(method, url, reply)
        return reply

    def request(
        self,
        url: str,
        method: str = "GET",
        data: bytes | None = None,
        headers: dict | None = None,
        max_bytes: int = 60_000_000,
        conditional: bool = True,
        opener: urllib.request.OpenerDirector | None = None,
    ) -> Reply:
        host = urllib.parse.urlparse(url).netloc.lower()
        paused = self._paused(host)
        if paused:
            return Reply("paused", url=url, note=paused)
        blocked = self._robots_allows(url, host)
        if blocked == ROBOTS_SILENT:
            return Reply("paused", url=url, note=blocked)
        if blocked:
            return Reply("robots", url=url, note=blocked)
        extra = dict(headers or {})
        if conditional and method == "GET":
            saved = self.validators.get(url) or {}
            if saved.get("etag"):
                extra["If-None-Match"] = saved["etag"]
            if saved.get("last_modified"):
                extra["If-Modified-Since"] = saved["last_modified"]
        reply = self._raw(method, url, host, data, extra, max_bytes, opener)
        return self._judge(url, host, method, reply)

    def _judge(self, url: str, host: str, method: str, reply: Reply) -> Reply:
        if reply.outcome in ("budget", "network_error"):
            return reply
        if reply.outcome == "too_large":
            reply.body = b""
            reply.note = "reply larger than the byte cap; not parsed"
            return reply
        status = reply.status or 0
        if status == 304:
            reply.outcome = "not_modified"
            return reply
        if status in (429, 503):
            wait = retry_after_seconds(reply.headers.get("retry-after"))
            self._pause(host, wait, f"{status} from host")
            reply.outcome = "rate_limited"
            reply.note = f"paused {int(wait)} seconds"
            return reply
        if status in (401, 403) or looks_like_challenge(reply):
            self._pause(host, BLOCK_SECONDS, f"{status or 'challenge'} from host")
            reply.outcome = "blocked"
            reply.note = "host refused; stopped for seven days"
            return reply
        if 200 <= status < 300:
            reply.outcome = "ok"
            if method == "GET":
                etag = reply.headers.get("etag")
                modified = reply.headers.get("last-modified")
                if etag or modified:
                    with self._lock:
                        self.validators[url] = {"etag": etag, "last_modified": modified}
            return reply
        reply.outcome = "http_error"
        return reply

    def session(self) -> urllib.request.OpenerDirector:
        """A short-lived cookie jar for one call chain, such as a CSRF token then a search."""
        return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))


def retry_after_seconds(value: str | None) -> float:
    if not value:
        return DEFAULT_PAUSE
    value = value.strip()
    if value.isdigit():
        return max(1.0, float(value))
    try:
        when = email.utils.parsedate_to_datetime(value)
        return max(1.0, when.timestamp() - time.time())
    except (TypeError, ValueError):
        return DEFAULT_PAUSE


def looks_like_challenge(reply: Reply) -> bool:
    if reply.status is None or not (200 <= reply.status < 300 or reply.status in (401, 403)):
        return False
    kind = reply.headers.get("content-type", "")
    if "html" not in kind:
        return False
    head = reply.body[:20000].decode("utf-8", "replace").lower()
    if "<title" not in head:
        return False
    title_start = head.find("<title")
    title = head[title_start:title_start + 300]
    return any(marker in title for marker in CHALLENGE_MARKERS) or "cf-chl-" in head


def self_check() -> None:
    assert retry_after_seconds("120") == 120.0
    assert retry_after_seconds(None) == DEFAULT_PAUSE
    challenge = Reply("ok", 200, "", b"<html><title>Attention Required! | Cloudflare</title>", {"content-type": "text/html"})
    assert looks_like_challenge(challenge)
    normal = Reply("ok", 200, "", b"<html><title>Careers</title>", {"content-type": "text/html"})
    assert not looks_like_challenge(normal)
    gate = Polite("Test test@example.com", budget=1, host_budget=1)
    assert gate._spend("a.example")
    assert not gate._spend("b.example")
    gate._pause("c.example", 60, "test")
    assert gate._paused("c.example") == "test"
    try:
        Polite("no contact")
    except ValueError:
        pass
    else:
        raise AssertionError("agent without email must fail")
    print("polite self-check ok")


if __name__ == "__main__":
    self_check()
