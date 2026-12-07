# Publishing MWS Charts to a PRIVATE GitHub repo

git is not installed on this Mac yet. Do this once, in Terminal.

## 1. Install git and the GitHub CLI
```bash
xcode-select --install          # Apple Command Line Tools (includes git); click Install in the dialog
git --version                   # should print a version
brew install gh                 # optional, only if Homebrew is installed; or create the repo on github.com instead
```

## 2. Create the local repository
```bash
cd ~/Flow/mws-charts
git init -b main
git config user.name  "Your Name"
git config user.email "you@example.com"
git add .
git status                      # READ THIS LIST before committing (see step 3)
```

## 3. Check that nothing secret is staged
```bash
.venv/bin/python scripts/secret_scan.py          # must print: secret scan: CLEAN
git ls-files | grep -E '^data/|\.env$|secrets|\.db$|\.key$|\.pkl$|LOCAL_ADMIN' && echo "STOP: remove these" || echo "ok"
```
`.gitignore` already excludes `data/` (database, server key, `secrets.json`, `LOCAL_ADMIN.txt`, tick recordings,
Market Lab data), `.env`, `.venv/`, `__pycache__/` and logs. If anything slipped in: `git rm --cached <file>`.

## 4. First commit
```bash
git commit -m "MWS Charts with Market Lab"
```

## 5. Create the PRIVATE repo and push
With the GitHub CLI:
```bash
gh auth login                   # follow the prompts (browser sign-in)
gh repo create mws-charts --private --source=. --remote=origin --push
```
Or on github.com: New repository, name `mws-charts`, choose **Private**, do NOT add a README/.gitignore, then:
```bash
git remote add origin https://github.com/<your-user>/mws-charts.git
git push -u origin main
```

## 6. Give someone access
github.com → the repo → Settings → Collaborators → Add people. They then run:
```bash
git clone https://github.com/<your-user>/mws-charts.git
cd mws-charts
./run.sh                        # Windows: run.bat
```
and follow "Quick start for a new user" in README.md (each person uses their own Angel One API keys).

## Later updates
```bash
.venv/bin/python scripts/secret_scan.py && git add . && git commit -m "describe the change" && git push
```
