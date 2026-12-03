---
name: bump-version
description: Release a new minor version. Audit the pending changes, bump the minor version, date the changelog, then commit, tag, and push. Use only when the user asks for a version bump or release.
---

# Bump the version

Asking for this skill is the user's permission to stage, commit, tag, and push this one
release, which `AGENTS.md` otherwise withholds. Work from the project root, stop at the first
step that fails, and report it. Never pass `--no-verify` or `--force`, amend, or retag.

## 1. Audit

Keep it brief: look for what would make the release wrong, not for style.

- `git fetch origin`, then `git status -sb`: the branch is `main`, tracks `origin/main`,
  and is not behind it.
- The changes since the last commit: `git status --short` and `git diff HEAD`, reading
  untracked files too. They go into the release commit.
- Unpushed commits: `git log --stat @{u}..HEAD`. The push publishes them; with a clean tree,
  they are what you audit.
- The release range: `git log --oneline <last tag>..HEAD`, the last tag from
  `git describe --tags --abbrev=0`.
- CI: `gh run list --branch main --limit 5` when `gh` works. A failed run counts unless a
  later commit fixed it.

Stop without bumping and list the findings when:

- Work looks unfinished: conflict markers, new `TODO` or `FIXME` notes, leftover debug
  output, focused or skipped tests, or a change missing the tests or docs it needs.
- Something must not be committed: secrets, `.env` or local settings, machine-specific
  paths, personal data, hand-edited generated files, or stray scratch and log files.
- Uncommitted code changes fail `scripts/run_checks.py --fix`, scoped as `AGENTS.md` says.
  Review what the fixers changed.
- `## Unreleased` in `CHANGELOG.md` is empty, misses a user-facing feature or critical fix
  from the release range, or describes something that is not in it.
- The version in `backend/pyproject.toml` already differs from `HEAD`, or the new tag
  exists locally or on `origin` (`git ls-remote --tags origin`).

Findings that do not block the release go in the final report.

## 2. Bump and date

- In `backend/pyproject.toml`, raise the minor version and reset the patch, for example from
  `0.16.29` to `0.17.0`. Change only the `version` line. The result is `<version>` below.
- In `CHANGELOG.md`, insert `## <version> - <YYYY-MM-DD>` (today) directly below
  `## Unreleased`, with a blank line on each side. The entries fall under the new heading
  and `## Unreleased` stays as an empty heading, as in earlier releases
  (`git show <last tag> -- CHANGELOG.md`). Leave the entries and released sections as they are.

## 3. Commit, tag, and push

```sh
git add -A
git commit -m "Bumped version to <version>"
git tag -a v<version> -m "<version>"
git push --atomic origin main v<version>
```

The pre-commit hook runs the lint checks and keeps a staged version that differs from the
parent, so the minor bump is not raised to a patch release. Before tagging, confirm that
`git show HEAD:backend/pyproject.toml` holds the new version and `git status` is clean;
changes the hook's fixers left behind are a stop. Tags keep the existing `v<version>` form,
annotated with the bare version.

Report the version, the commit and tag, every commit the push published, and any audit notes.
