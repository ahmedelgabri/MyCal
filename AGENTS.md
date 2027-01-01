# MyCal: notes for coding agents

MyCal is a personal macOS calendar app: Electron, TypeScript, React, Effect in the main process and in the window, and a Swift Contacts helper.

`pnpm check` holds the rules of the code. Run it in the Nix dev shell (`nix develop --command pnpm check`) and do what its messages say; it must pass. A new rule that one check can enforce is a rule in `configs/oxlint/rules.mjs`, not a sentence here: a comparison of agents with and without such sentences showed no gain from them.

What no check can hold:

- **The backlog** is the GitHub project [MyCal](https://github.com/users/ahmedelgabri/projects/2). Work on Todo items only; work that has no item yet gets one first. Set an item to In Progress before you start (`scripts/backlog.sh N Status "In Progress"`). When you finish, close its issue and set it to Done. `docs/BACKLOG.md` has the rest.
- **Every change goes to all three channels.** Implement and verify the same behavior in Stable (Electron), Next (Tauri) and Alpha (Rune) in the same change. Check both renderers and both backends. Bump all three versions together when releasing. Get explicit approval before making an exception. See [channel parity](docs/DEVELOPMENT.md#channel-parity).
- **Storybook is the source of truth for the UI.** Define every new or changed UI state and interaction in Storybook first. Ship the story and app change together, including fixes and removals. Use the same components and styles in both. Keep `Design/Mockup` in sync and remove obsolete examples. Verify the affected stories in Chromium with `pnpm test:storybook` and check that they match the app.
- **Commits.** The repo uses `jj`, not `git`. Make small, atomic commits with Conventional Commits messages; the release notes are made from them.
- **Before a push,** review the commits to push for reuse, simplicity, wasted work and depth (`/simplify` in Claude Code), and fix what it finds.
- **No personal details** in the repo, such as employers or work machines.
- **End-to-end tests may fake calendar data,** for this project only: local servers stand in for Google and iCloud, and a fake helper for macOS Contacts and location. Everything inside MyCal runs for real. This overrides the general "no mocks in end-to-end tests" rule.
