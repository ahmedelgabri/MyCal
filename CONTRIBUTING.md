# Contributing

MyCal is first of all a personal project. I own it, and I decide what goes in and what does not. Problem reports and ideas are welcome; for code, open an issue first so that we agree on the change before you write it. If we do not agree, you are free to fork MyCal and make the change in your own copy: the [MIT License](LICENSE) allows it.

- **A problem:** use the "Problem report" template. Do not paste event titles, guest names or mail addresses that you do not want others to read. Help > Copy Debug Info gives information that holds none of these.
- **An idea:** use the "Idea" template. [docs/FEATURES.md](docs/FEATURES.md) lists what MyCal does and what is planned, and [docs/DECISIONS.md](docs/DECISIONS.md) says why some things are not.
- **A security problem:** do not open an issue. [SECURITY.md](SECURITY.md) says what to do.

## Changing the code

1. Set up the project as [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) says. You need a Mac with Apple Silicon, Nix and Xcode.
2. Make the change, with tests for the behavior it changes.
3. Run `nix develop --command pnpm check`. It must pass; its messages say how to fix what it finds. Run `pnpm test:e2e` too when the change touches the app.
4. Write commit messages as [Conventional Commits](https://www.conventionalcommits.org) (`fix: …`, `feat: …`). The release notes are made from them.
5. Open a pull request that names the issue.

Tests use made-up calendar data only. Do not copy events, names, rooms or addresses from a real calendar into the repository.

By contributing, you agree that your contribution is licensed under the [MIT License](LICENSE).
