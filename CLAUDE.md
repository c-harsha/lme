# CLAUDE.md

Instructions for Claude (Claude Desktop's Code tab or Claude Code) for maintaining this repo.
`README.md` is the user-facing doc; keep it in sync when you change the schedule, triggers,
retries, monitoring or CSV columns. First-time setup of a Windows machine is in
`WINDOWS_SETUP.md`; if `.venv/` is missing, start there.

## What this is

Daily LME prices for six metals, scraped from westmetall.com and published as CSVs. Spreadsheets
read them from raw GitHub URLs, so file names, column names and column order are a public
interface: don't change them without asking the user.

| File | Purpose |
|---|---|
| `fetcher.py` | Downloads, checks and cleans the tables, and writes `data/<metal>.csv` |
| `healthcheck.py` | Best-effort Healthchecks.io pings (start / success / fail) |
| `.github/workflows/refresh.yml` | Runs the fetch daily on `ubuntu-latest` and commits the CSVs |
| `data/*.csv` | Generated output: `date,cash_settlement,three_month,lme_stock`, from 2008-01-02 |
| `requirements.txt` | Pinned dependencies |
| `docs/` | Dashboard, served by GitHub Pages at <https://lme.kee.in/> |
| `tests/calc.test.mjs` | Checks for the dashboard calculations |

How a run works: `refresh_all()` handles the metals one by one. `refresh_metal()` reads the
existing CSV, downloads each year from its last date onward (`_fetch_year()`), checks the column
order (`_check_layout()`), cleans the rows (`_clean()`), merges them so that fresh values win, and
rewrites the CSV. If anything fails, the whole run waits 2–3 hours and tries once more.

The daily job runs only on GitHub Actions. Nothing is scheduled on any local machine; a dev
machine is only for editing and testing.

## Platform

Development happens on Windows (moved from Linux in late 2026). CI runs on Linux, so code must
work on both.

- Commands here are for Git Bash, which Claude's Bash tool uses on Windows. In PowerShell, write
  `.venv\Scripts\python.exe` and use the here-string form in `WINDOWS_SETUP.md` step 6 instead of
  `<<'EOF'`; don't pass multi-line code to `python -c`.
- Always call the virtualenv's interpreter by path: `.venv/Scripts/python` (`.venv/bin/python` on
  Linux or macOS). Don't use bare `python` or `python3`: on Windows they're often the Microsoft
  Store stub.
- Build paths with `pathlib`, as `DATA_DIR` does, and never hard-code `\`. Pass
  `encoding="utf-8"` when opening text files. Keep the workflow steps in bash.

## Commands

From the repo root:

```bash
.venv/Scripts/python -m pip install -r requirements.txt   # CI uses Python 3.13
.venv/Scripts/python -m py_compile fetcher.py healthcheck.py

# Live check: parse the current year for every metal, without writing CSVs
.venv/Scripts/python - <<'EOF'
import datetime, time, fetcher
year = datetime.date.today().year
for code in fetcher.METALS:
    print(code, len(fetcher._clean(fetcher._fetch_year(code, year))), "rows")
    time.sleep(1)
EOF

# Ping check: must do nothing without HC_PING_URL (prints "no-op OK")
env -u HC_PING_URL .venv/Scripts/python -c "import healthcheck; healthcheck.ping_start(); healthcheck.ping_success('x'); healthcheck.ping_fail('y'); print('no-op OK')"

gh run list --limit 5                 # recent refresh runs
gh run view <run-id> --log-failed     # why a run failed
gh run watch <run-id> --exit-status
```

`gh workflow run refresh.yml` starts a real refresh: it commits data and pings Healthchecks.io.

`.venv/Scripts/python fetcher.py` does a full refresh and overwrites `data/*.csv`. If it fails it
sleeps 2–3 hours before retrying, so don't run it in the foreground while westmetall.com is
failing. Don't set `HC_PING_URL` locally: it would ping the production check.

The Python code has no test suite. After changing `fetcher.py` or the dependencies, run the compile and live
checks. After changing `healthcheck.py`, run the compile and ping checks. In early January the
live check can show 0 rows until the year's first prices appear; that isn't an error.

## Dashboard

A static page with no build step, libraries or trackers. GitHub Pages publishes `docs/` from `main`
on every push, which doesn't start a data refresh. `docs/CNAME` sets its address, `lme.kee.in`; keep
that file. The domain's DNS is a CNAME to `c-harsha.github.io` in Cloudflare, DNS only (not proxied),
so that GitHub can renew the HTTPS certificate.

- `docs/calc.js` holds every calculation (alloys, rupees, dates, % change) and never touches the
  page. `docs/app.js` draws the page. `METALS` in `app.js` lists what is shown, with alloy weights.
- It reads `data/*.csv` here and `data/usd.csv` in `c-harsha/sbi-tt` from raw.githubusercontent.com,
  and stops with an error if their columns change. The Content-Security-Policy in `index.html`
  blocks every other site.
- Colours belong to a metal (`c` in `METALS`) and are chosen to stay apart for colour-blind
  readers in that order. There are eight, so a ninth metal needs a different design, not a new hue.
- After a change, run the checks (Node, no packages needed), then open the page and look at it:

```bash
node --test tests/calc.test.mjs
.venv/Scripts/python -m http.server 8000 --directory docs --bind 127.0.0.1   # http://127.0.0.1:8000
```

## Maintenance

**Is it healthy?** `gh run list --limit 5` should show daily successes, and after
`git pull --ff-only` the last lines of `data/*.csv` should be a recent LME trading day.
- The cron is 20:00 UTC, but GitHub often starts scheduled runs hours late: in Nov–Dec 2026 most
  started between 23:00 and 10:00 UTC. A late run isn't a fault.
- No commit after a weekend or LME holiday is normal; the run logs "no changes".

**A run failed.** Read `gh run view <run-id> --log-failed` first.
- *Timeouts or 5xx from westmetall.com:* usually temporary. The next run fills in missed days, so
  either wait or start one by hand.
- *`unexpected upstream table layout` or `no <code> table found`:* the site probably changed.
  Compare the live page with `_check_layout()` and `_clean()`, then fix the parser. Don't loosen
  the check.
- *Dependency install or import errors:* see which versions pip installed, and tighten the pin in
  `requirements.txt`.
- *The push in "Commit changes" was rejected:* something else was pushed during the run. Start a
  new one.

**Runs stopped appearing.** Check `gh workflow list --all`. If `refresh` is disabled, run
`gh workflow enable refresh.yml`.

**Healthchecks.io alert but the run succeeded.** The run probably started late, or was in its
2–3 hour retry wait. See "Monitoring" in `README.md`.

**A CSV is damaged or has wrong history.** Restore it from Git if a good version exists.
Otherwise delete that one file and run `fetcher.py`, which rebuilds it from 2008. Review
`git diff --stat data/` before committing.

**Changing dependencies.** Pins are deliberate (pandas: patch releases only). Bump one at a time,
reinstall, run the live check, and confirm Windows wheels exist for Python 3.13. If you change the
Python version, change it in `refresh.yml` and in every doc that mentions 3.13.

**Rotating the ping key.** The user rotates it in Healthchecks.io and runs
`gh secret set HC_PING_URL`, pasting the URL at the prompt. Never ask for the URL in chat.

## Line endings

`.gitattributes` stores every text file as LF in the repo, whatever `core.autocrlf` is set to.
Windows checkouts use CRLF and so does pandas there, so a local `fetcher.py` run shows only real
data changes. Commits are converted back to LF.

- Don't add `eol=lf` to `.gitattributes` or set `core.autocrlf=input`: Windows would then list
  every CSV as modified after each local run. Leave `core.autocrlf` at `true`, the Git for Windows
  default.
- If `git diff --stat data/` shows every line of every CSV changed, don't commit it. Check that
  `.gitattributes` is unchanged (`git check-attr text data/copper.csv` prints `text: set`), then
  run `git restore data/`.

## Git and CI

- Run `git pull --ff-only` before starting work and before pushing: the bot commits
  `data: refresh YYYY-MM-DD` to `main` most days. If you have local commits, use
  `git pull --rebase`.
- `main` has linear history. Rebase or cherry-pick; don't create merge commits.
- Pushing a change to `fetcher.py`, `healthcheck.py`, `requirements.txt` or the workflow starts a
  live refresh, which commits data and pings Healthchecks.io. Watch it finish. Docs-only pushes
  don't start one.
- Log notable changes in `CHANGELOG.md` under `[Unreleased]` (Keep a Changelog). Prefix docs-only
  commits with `docs:`.
- Don't commit CSVs from a routine local run; the bot does that. Discard them with
  `git restore data/`.

## Rules

- The repo is public. Never commit secrets, ping URLs, personal details or machine details.
- Don't hand-edit `data/*.csv`; they're generated.
- Upstream columns are renamed by position, and `_check_layout()` guards their order. Keep it
  strict.
- Monitoring must never break the job: `healthcheck.py` swallows its own errors and does nothing
  without `HC_PING_URL`.
- Be polite to westmetall.com: keep the 1-second pause between pages and the `User-Agent`, and
  don't fetch in parallel.
