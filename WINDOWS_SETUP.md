# Setting up on Windows

Step-by-step guide to moving development of this repo to a Windows computer. Do it once per
machine. For day-to-day work afterwards, see [CLAUDE.md](CLAUDE.md), which Claude reads
automatically.

## What moves and what doesn't

- **The daily refresh doesn't move.** It runs on GitHub Actions, not on any computer of yours,
  and carries on during and after the move.
- **Everything the project needs is in Git.** A clone brings the code, all the price data, the
  full history and the docs. There are no private files to copy by hand.
- **The one secret stays on GitHub.** `HC_PING_URL` is a GitHub Actions secret. Don't copy it
  to the new machine.
- **Recreated on the new machine:** the Python virtualenv (`.venv/`), the GitHub sign-in and
  Claude's settings.

Run the commands in **PowerShell** unless a step says otherwise. You don't need to open it as
administrator, but some installers may ask for permission.

## 1. Install the tools

```powershell
winget install --id Git.Git -e
winget install --id GitHub.cli -e
winget install --id 9PNRBTZXMB4Z --source msstore
winget install --id Anthropic.Claude -e
```

These are Git for Windows (which includes Git Bash), the GitHub CLI, Python 3.13 from the
Microsoft Store (the same Python version CI uses), and Claude Desktop.

If you also want Claude Code in the terminal:

```powershell
irm https://claude.ai/install.ps1 | iex
```

**Close PowerShell and open a new window**, then check:

```powershell
git --version
gh --version
python3.13 --version
```

Each should print a version number. If one says "not recognized", sign out of Windows and back
in, then try again.

## 2. Set your Git identity

Use the same name and email as on the old computer, so new commits stay linked to your GitHub
account. On the old computer, `git config --global user.name` and
`git config --global user.email` show them.

```powershell
git config --global user.name  "<your name>"
git config --global user.email "<your email>"
```

## 3. Sign in to GitHub

```powershell
gh auth login --hostname github.com --git-protocol https --web --scopes workflow
gh auth setup-git
gh auth status
```

Follow the browser prompts and sign in as `c-harsha`. The status should list the `repo` and
`workflow` scopes. Without `workflow`, GitHub rejects pushes that change the workflow file.
You don't need an SSH key.

## 4. Clone the repo

The repo goes in `A:\Documents\Claude\work\lme`. Make sure OneDrive or another sync tool isn't
syncing that folder, because it can lock files inside `.git`.

```powershell
mkdir A:\Documents\Claude\work -Force
cd A:\Documents\Claude\work
gh repo clone c-harsha/lme
cd lme
git status
```

`git status` should say `nothing to commit, working tree clean`.

## 5. Create the Python environment

```powershell
python3.13 -m venv .venv
.venv\Scripts\python.exe -m pip install --upgrade pip
.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Every dependency has a ready-made Windows (x64) package for Python 3.13 (checked 2026-12-22),
so nothing should need compiling.

## 6. Check that it works

Run these from `A:\Documents\Claude\work\lme`. None of them changes any data or contacts the monitoring service.

```powershell
# 1. The code compiles (prints nothing if OK)
.venv\Scripts\python.exe -m py_compile fetcher.py healthcheck.py

# 2. Monitoring pings do nothing on this machine (prints "no-op OK")
Remove-Item Env:HC_PING_URL -ErrorAction SilentlyContinue
.venv\Scripts\python.exe -c "import healthcheck; healthcheck.ping_start(); healthcheck.ping_success('x'); healthcheck.ping_fail('y'); print('no-op OK')"

# 3. Live prices can be read for all six metals (prints a row count for each)
@'
import datetime, time, fetcher
year = datetime.date.today().year
for code in fetcher.METALS:
    print(code, len(fetcher._clean(fetcher._fetch_year(code, year))), "rows")
    time.sleep(1)
'@ | .venv\Scripts\python.exe -

# 4. GitHub access works (lists the latest refresh runs)
gh run list --limit 3

# 5. You're allowed to push (sends nothing)
git push --dry-run

# 6. Nothing was changed by accident
git status
```

The closing `'@` must be at the very start of its line. In early January the row counts can be 0
until the first prices of the year are published.

## 7. Open the project in Claude

**Claude Desktop:** start Claude from the Start menu, sign in and open the **Code** tab (it needs
a paid Claude plan). By the prompt box, set the environment to **Local**, then use the project
folder control → **Open folder…** and choose `A:\Documents\Claude\work\lme`.

**Claude Code in the terminal:**

```powershell
cd A:\Documents\Claude\work\lme
claude
```

Either way, Claude reads `CLAUDE.md` by itself. To confirm, send this as your first message:

> Read CLAUDE.md, run the checks under "Commands", and tell me whether this machine is ready and
> whether the latest daily refresh succeeded. Don't change anything.

Permission approvals, plugins and other Claude settings are per machine. This project doesn't
need any particular ones, so approve commands as they come up rather than copying
`.claude/settings.local.json` from the old machine.

## 8. Retire the old computer

Only do this once every check in step 6 passes on Windows.

1. In the old checkout, make sure nothing is left behind. The first command should show no
   changed files, and the other two should print nothing:

   ```bash
   git status --short
   git log --branches --not --remotes --oneline
   git stash list
   ```

2. If you're giving up the old computer completely, remove its SSH key under GitHub → Settings →
   SSH and GPG keys, then run `gh auth logout` on it. Skip this if it still uses GitHub for other
   projects, and leave keys that belong to other machines or services alone.
3. If you're wiping it, also revoke any other access tokens saved on it.

## Troubleshooting

- **`python` or `python3` opens the Microsoft Store, prints nothing or runs another version.** Use
  `.venv\Scripts\python.exe`, or `python3.13` before the virtualenv exists.
- **`python3.13` isn't recognized.** Open a new PowerShell window. If that doesn't help, check that
  Python 3.13 is turned on under Settings → Apps → Advanced app settings → App execution aliases,
  or reinstall it from the Microsoft Store.
- **`py` isn't recognized.** The Microsoft Store version of Python 3.13 doesn't include the `py`
  launcher. Use `python3.13`.
- **`Activate.ps1 cannot be loaded because running scripts is disabled`.** You don't need to
  activate the virtualenv; call `.venv\Scripts\python.exe` directly, as above.
- **pip tries to build pandas or lxml from source.** The virtualenv isn't using 64-bit (x64)
  Python 3.13. Delete `.venv` and repeat step 5.
- **`git push` asks for a username or password.** Run `gh auth setup-git`.
- **A push is rejected and mentions the `workflow` scope.** Run
  `gh auth refresh -h github.com -s workflow`.
- **Claude Code can't find Git Bash.** Set the `CLAUDE_CODE_GIT_BASH_PATH` environment variable
  to `C:\Program Files\Git\bin\bash.exe` and restart Claude.
- **Every CSV shows as changed.** See "Line endings" in [CLAUDE.md](CLAUDE.md#line-endings).
