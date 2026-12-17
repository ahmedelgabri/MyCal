# MyCal: notes for coding agents

MyCal is a personal macOS calendar app: Electron, TypeScript, React around FullCalendar, Effect in the main process and in the window, and a Swift EventKit helper.

`pnpm check` holds the rules of the code. Run it in the Nix dev shell (`nix develop --command pnpm check`) and do what its messages say; it must pass. A new rule that one check can enforce is a rule in `configs/oxlint/rules.mjs`, not a sentence here: a comparison of agents with and without such sentences showed no gain from them.

What no check can hold:

- **On or after 1 January 2027,** ping me to remove “Calendars on this Mac” (#233) once the notice has shipped for at least a month. Delete this reminder when the integration is removed.
- **The backlog** is the GitHub project [MyCal](https://github.com/users/ahmedelgabri/projects/2). Work on Todo items only; work that has no item yet gets one first. Set an item to In Progress before you start (`scripts/backlog.sh N Status "In Progress"`). When you finish, close its issue and set it to Done. `docs/BACKLOG.md` has the rest.
- **Commits.** The repo uses `jj`, not `git`. Make small, atomic commits with Conventional Commits messages; the release notes are made from them.
- **Before a push,** review the commits to push for reuse, simplicity, wasted work and depth (`/simplify` in Claude Code), and fix what it finds.
- **No personal details** in the repo, such as employers or work machines.
- **End-to-end tests may fake calendar data,** for this project only: local servers stand in for Google and iCloud, and a fake helper for macOS Calendar. Everything inside MyCal runs for real. This overrides the general "no mocks in end-to-end tests" rule.
