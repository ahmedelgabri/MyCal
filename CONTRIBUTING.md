# Contributing

MyCal is a personal project. [Problem reports and ideas](https://github.com/ahmedelgabri/MyCal/issues/new/choose) are welcome. Only invited collaborators can open pull requests. You can fork MyCal and change your own copy under the [MIT License](LICENSE).

- **A problem:** use the "Problem report" template. Do not paste event titles, guest names or mail addresses that you do not want others to read. Help > Copy Debug Info gives information that holds none of these.
- **An idea:** use the "Idea or request" template. [docs/FEATURES.md](docs/FEATURES.md) lists what MyCal does and what is planned, and [docs/DECISIONS.md](docs/DECISIONS.md) says why some things are not.
- **A security problem:** do not open an issue. [SECURITY.md](SECURITY.md) says what to do.

## For invited collaborators

Agree on the change in an issue before writing code.

1. Set up the project as [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) says. You need a Mac with Apple Silicon, Nix and Xcode.
2. Make and test the change in [all three channels](docs/DEVELOPMENT.md#channel-parity): Stable, Next and Alpha. [Storybook](docs/DEVELOPMENT.md) is the source of truth for the UI. Define UI changes there first, update `Design/Mockup` in the same change and run `pnpm test:storybook`.
3. Run `nix develop --command pnpm check`. It must pass; its messages say how to fix what it finds. Run `pnpm test:e2e` too when the change touches the app.
4. Write commit messages as [Conventional Commits](https://www.conventionalcommits.org) (`fix: …`, `feat: …`). The release notes are made from them.
5. Open a pull request that names the issue.

Tests use made-up calendar data only. Do not copy events, names, rooms or addresses from a real calendar into the repository.

By contributing, you agree that your contribution is licensed under the [MIT License](LICENSE).
