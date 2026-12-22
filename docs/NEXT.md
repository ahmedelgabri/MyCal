# Trying MyCal Next

**Not open for installation yet.** Stable is MyCal. Next is an opt-in preview. Do not use the development builds or a copy of the old prototype with your calendars. A Stable update with the launch guard must ship first.

## Once the preview opens

1. Update MyCal first. Keep both signed apps together in Applications. Remove old copies of the app from other folders. An old binary cannot honor the guard.
2. Finish any pending changes. Choose **MyCal → Quit MyCal Completely**. Closing a window or pressing ⌘Q leaves the service in the menu bar.
3. Use the preview DMG from the GitHub prerelease, or install the separate cask:

   ```sh
   brew install --cask ahmedelgabri/tap/mycal-next
   ```

4. Open **MyCal Next**. Choose **Copy MyCal** for a one-time copy, **Start Fresh** for an empty calendar, or **Cancel**. Allow Keychain access only for the signed apps. Copying needs no terminal command. An existing Next or prototype profile is never replaced.
5. Check Accounts, calendars, reminders and settings before making changes. Grant macOS permissions separately if needed. If a provider rejects a copied token, sign in again. Copying does not move the login item. Enable at most one app at login.

If the copy stops, quit both apps completely. Check disk space and Keychain access. Open the app that owns any unsent changes and resolve them, then quit it completely and try again. Never remove a profile to force a new copy.

## Commands, updates and rollback

|             | Stable     | Next            |
| ----------- | ---------- | --------------- |
| App         | MyCal      | MyCal Next      |
| Command     | `mycal`    | `mycal-next`    |
| Event links | `mycal://` | `mycal-next://` |
| Cask        | `mycal`    | `mycal-next`    |

Use Settings → General for manual command installation. The casks link each command automatically. Try `mycal-next --version`, `mycal-next calendars --json`, `mycal-next events`, `mycal-next next`, or `mycal-next open '<mycal-next://event link>'`. The two commands do not redirect to one another.

Use a current Homebrew version that supports `preflight_steps` and `uninstall_preflight_steps`. If Homebrew reports “Another command uses” a path, check where the link points. Move the link only if it belongs to you, then retry. Do not use `--force`. Older casks cannot protect links you have redirected, so check them before the first upgrade or uninstall.

A blocked uninstall can make Homebrew forget that you trust the cask. If Homebrew reports an untrusted cask, verify the tap and restore trust only for the affected command: `brew trust --cask ahmedelgabri/tap/mycal-next` for Next or `brew trust --cask ahmedelgabri/tap/mycal` for Stable. Then retry the uninstall.

Next checks its own update feed. Use **Check now** in Settings or **Restart to Update** in the menu bar. A preview is never a Stable update.

To return to Stable, wait for writes to finish, quit Next completely, then open MyCal. **Do not copy files back.** Your local settings can diverge. Changes sent to Google, iCloud or calendars on this Mac are real: returning to Stable does not undo edits, invitations, deletions or blocks. You may need to sign in again.

To stop using Next, unlink a manually installed command from Next's Settings first. Quit it completely and remove only MyCal Next.app, or run `brew uninstall --cask mycal-next`. Do not use `--zap` if you want to keep your Next data.

Report the two version numbers, macOS version, installation method, which app was running, steps and result. Do not attach account files, databases, tokens, private event details or an unreviewed debug report.

## Maintainer release gate

- Run `pnpm build:all`, `pnpm test:channels`, `pnpm test:e2e`, `pnpm test:e2e:next`, the packaged checks and both budgets inside `nix develop`. Use `pnpm dist:unsigned` and `pnpm dist:next` only for local layout checks. Never distribute those builds.
- Complete the signed upgrade, import, provider, rollback and performance checks in [the evaluation record](STABLE-AND-NEXT.md). Require a separate release decision. Never bump the root version for a preview.
- Restrict the `next` GitHub environment to protected main with required review. Set `GUARDED_STABLE` to the verified current Stable tag, `NEXT_UPDATE_KEY` to the preview public key, and supply the Apple, updater and tap credentials named in `.github/workflows/next.yml`. Keep the private key outside this repository.
- The manual workflow accepts only the version in `src-tauri/Cargo.toml`, such as `0.6.0-next.1`. Its GitHub release is a prerelease, never latest. The cask is `Casks/mycal-next.rb`; the dedicated feed is `updates/mycal-next.json` in the tap. The signed archive is versioned. A retry of the same version verifies the published assets and resumes tap updates without replacing binaries.
- To pause, disable the Next workflow, withdraw only the Next cask and serve the previous known-good signed Next feed. If no good preview exists, withdraw the feed. A staged update may still install. Tell affected users to return to Stable. Ship a higher fixed preview version rather than forcing a downgrade. Never change Stable's feed.
