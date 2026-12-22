# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Changed
- Moved from Python 3.12 to 3.13, in the refresh workflow and for local development.
  `WINDOWS_SETUP.md` now installs Python from the Microsoft Store and uses the
  `python3.13` command instead of `py -3.12`.
- The refresh workflow only runs on pushes that touch the fetch code, its
  dependencies or the workflow itself, and queues overlapping runs instead of
  cancelling them (a cancelled run never sent its fail ping).
- `fetcher.py` sends the Healthchecks.io **start** ping before each attempt, so each
  attempt is timed on its own. No ping is sent during the 2–3 hour wait before a
  retry, so a grace time under ~3 hours still raises a down alert during that wait.
- Fail pings now keep the end of the traceback (where the exception is) when
  truncating, instead of the beginning.
- `fetcher.py` checks that the upstream columns are date, cash, 3-month, stock in
  that order and fails instead of writing mislabelled data.
- Pinned `requirements.txt` to known-good versions and added `urllib3`, which
  `healthcheck.py` imports directly.
- `refresh_metal()` now fetches incrementally: it reads each existing CSV and only
  re-downloads from the year of its last stored date onward, instead of every year
  back to 2008. Missing or unreadable CSVs are rebuilt in full, and overlapping
  dates keep the freshly fetched values so upstream corrections still apply.
- Bumped `actions/checkout` to `v5` and `actions/setup-python` to `v6` (Node 24
  native), resolving the Node 20 deprecation warning and dropping the
  `FORCE_JAVASCRIPT_ACTIONS_TO_NODE24` workaround.
- Moved the daily refresh schedule from 18:00 to 20:00 UTC (~3 hours after LME
  close) so official prices are reliably settled before the run.

### Added
- Dashboard at <https://c-harsha.github.io/lme/>: interactive graphs of the six metals and
  Cu-Ni 90-10 and 70-30 in rupees or US dollars, ready-made and free date ranges, and a
  price-increase calculator. Rupee prices use the SBI TT rates from `c-harsha/sbi-tt`.
- `WINDOWS_SETUP.md`: step-by-step guide to moving development to a Windows computer,
  with checks, Claude Desktop / Claude Code setup and troubleshooting.
- `CLAUDE.md` maintenance section: checking the job's health, diagnosing failed runs,
  rebuilding a CSV, changing dependencies and rotating the ping key. One-time setup
  steps moved out to `WINDOWS_SETUP.md`.
- README has Windows and Linux/macOS commands for running locally, and notes that
  GitHub often starts scheduled runs hours late.
- `.gitattributes` keeps text files, including the CSVs, stored with LF on every
  platform. CSVs written on Windows (CRLF) are committed as LF, so diffs show only
  real data changes.
- Health monitoring via [Healthchecks.io](https://healthchecks.io/docs/http_api/):
  the refresh job sends **start**, **success**, and **fail** pings around each run.
  - New `healthcheck.py` module — best-effort pings with bounded retries, a request
    timeout, and a body cap; a no-op when `HC_PING_URL` is unset.
  - `fetcher.py` wraps `refresh_all()` to ping start/success/fail (success carries a
    per-metal row-count summary, fail carries the traceback) and re-raises on error.
  - `refresh.yml` passes the `HC_PING_URL` secret to the fetch step.
  - README "Monitoring" section documenting setup and key rotation.
