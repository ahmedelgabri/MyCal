# Backlog

The backlog is the GitHub project **[MyCal](https://github.com/users/ahmedelgabri/projects/2)**. Every item is an issue in this repository, with two fields in the project:

- **Phase**: which part of the plan it belongs to, Phase 1 to Phase 8, or "Later, only if needed".
- **Status**: Todo, In Progress, Done, Undecided, or Won't do. Undecided marks what is put off: not planned yet and not decided against; the issue says what it waits for. Won't do marks what was decided against; the issue says why.

Product choices and their reasons are in [DECISIONS.md](DECISIONS.md). What the app does today is in [FEATURES.md](FEATURES.md). Limits a user meets are in the [README](../README.md#known-limits).

## Reading the backlog

```bash
# Everything, with phase and status
gh project item-list 2 --owner ahmedelgabri --limit 500 --format json \
  --jq '.items[] | [.status, .phase, (.content.number | tostring), .title] | @tsv'

# What is open
gh issue list --repo ahmedelgabri/MyCal --state open --limit 200

# One item
gh issue view 57 --repo ahmedelgabri/MyCal
```

`gh` needs the `project` scope for the first command: `gh auth refresh -s project`. `scripts/backlog.sh` needs `gh`, and `jq`, which comes with macOS.

## Changing the backlog

Closing an issue does not change its Status in the project: the project's "Item closed" workflow is off. It can be turned on under Workflows in the project on github.com. Until it is on, set the Status too. `scripts/backlog.sh` does that by name.

- **Work starts:** `scripts/backlog.sh 57 Status "In Progress"`
- **Work is done:** close the issue, with `Closes #N` in the commit message or `gh issue close N`, then `scripts/backlog.sh N Status Done`.
- **New work:** create an issue, then give it a phase. The script adds it to the project. Work on Todo items only; work that has no item yet gets one first.

  ```bash
  gh issue create --repo ahmedelgabri/MyCal --title "…" --body "…"
  scripts/backlog.sh N Phase "Phase 4"
  scripts/backlog.sh N Status Todo
  ```

- **Put off:** leave the issue open, comment what it waits for, then `scripts/backlog.sh N Status Undecided`.
- **Decided against:** `gh issue close N --reason "not planned"` with a comment that says why, then `scripts/backlog.sh N Status "Won't do"`. Add an entry to [DECISIONS.md](DECISIONS.md) when the reason is worth keeping.

## History

Items finished before 2026-11-18 were moved from this file to the project in one go, as closed issues. Each issue has the text this file had.
