# Build, sign and release

A build made on your Mac with `pnpm dist` carries the Google client from `.env.local`, if there is one. Do not share such a build.

**The rules for `main`.** A GitHub ruleset, which is not in the repo, protects `main`. Changes come through pull requests; only the owner can push to it directly. A pull request needs both CI jobs green and a review from the owner.

**Pull requests.** CI checks branch pushes on Linux. Opening, reopening or updating a pull request also checks the proposed merge, including changes pushed to a fork. For app changes, the pull request runs the macOS tests and packages an ad hoc build without release secrets.

**Release all three channels together.** Verify [channel parity](DEVELOPMENT.md#channel-parity) first. Bump Stable, [Next](#mycal-next) and [Alpha](#mycal-alpha) in the same push, including both Cargo lockfiles. Check all three workflows and published versions. Get explicit approval before releasing a subset.

**Choose a release.** Increase `version` in `package.json` when you want to ship. Use a patch for fixes (`0.4.0` → `0.4.1`) or a minor version for new features (`0.4.0` → `0.5.0`). Use three numbers, without a prefix, build number or suffix. Do not create the tag yourself.

**What CI publishes.** [CI](../.github/workflows/ci.yml) tests app changes even when the version stays the same. On each push to public upstream `main`, CI compares `package.json` with the latest published GitHub release. A higher version triggers macOS tests, signing, notarization and publication. For `0.4.0`, CI creates tag `v0.4.0`, publishes `MyCal-0.4.0-arm64.dmg`, `MyCal-arm64.zip` and `releases.json`, then updates Homebrew. The notes cover all changes since the previous release. If a release fails before publication, fix the cause and push to `main` without changing the version. Any push to `main`, even a documentation change, will try to publish the pending version. Once published, the same version cannot trigger another release.

**In-app updates.** Only release builds check [the public feed](https://github.com/ahmedelgabri/MyCal/releases/latest/download/releases.json). Keep the feed name stable. It points to the ZIP for that tag and includes its byte count and SHA-256. CI makes the ZIP from the signed app after it checks the notarization ticket and Gatekeeper. Electron’s built-in macOS updater checks the app signature and rejects older bundles. To verify installation, use two public releases from `0.4.0` onward and follow [the release checks](REAL-ACCOUNT-CHECKS.md).

**Identify a build.** Help > Copy Debug Info includes the version and the full commit hash from the CI build. Local builds without a commit show `local build` and do not prompt for updates.

**Homebrew cask.** The cask is in the public tap [ahmedelgabri/homebrew-tap](https://github.com/ahmedelgabri/homebrew-tap). CI needs the secret `HOMEBREW_TAP_TOKEN` to write it: a fine-grained GitHub token with read and write access to **Contents** of the tap repository only. Users need no GitHub credentials. Missing signing or notarization credentials or a missing tap token stop publication. Before updating the tap, CI downloads the published DMG without credentials and verifies its SHA-256 against the build. If that check fails, the release exists but the tap still points to the previous version.

**A notarized build on your own Mac.** `pnpm dist:notarized` signs with the certificate in your keychain and reads the API key from one 1Password item. The item has a file attachment named `AuthKey.p8` and two fields, `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`. Tell the script where the item is, outside the repository, for example in your shell profile: `export MYCAL_NOTARY_ITEM="op://<vault>/<item>"`.

## MyCal Next

MyCal Next is the [Tauri app](TAURI.md), with its own version and [workflow](../.github/workflows/next.yml). Nothing in it changes a release of MyCal.

**Choose a release.** Set `version` in `src-tauri/Cargo.toml` to a version such as `0.6.0-next.1`, and run a build so that `Cargo.lock` follows. The next push to `main` releases it. A plain version such as `0.6.0` releases nothing. Increase only the last number for the next one.

**What the workflow publishes.** The prerelease `v0.6.0-next.1` with the DMG, the update archive and `mycal-next.json`. Then it writes `Casks/mycal-next.rb` and `updates/mycal-next.json` in the tap. Installed copies read that last file.

**Never mark a Next release as the latest.** MyCal updates itself from the release that GitHub calls the latest. The workflow checks this after it publishes.

**Commits.** Use the scope `next` for a change of only MyCal Next, such as `fix(next): …`. The release notes of MyCal leave these out.

**The update key.** Tauri checks a signature of its own on each update, in addition to Apple's. Make the key once:

```bash
nix develop --command pnpm tauri signer generate -w ~/.tauri/mycal-next.key
gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/mycal-next.key
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD   # asks for the password of the key
```

The content of `mycal-next.key.pub` goes in `src-tauri/release.json`. Keep a copy of the key and its password in a password manager: without them, installed copies can never update themselves again. All other secrets are those of MyCal, below.

If a release fails after it is published, use the next number. Do not replace a published file.

## MyCal Alpha

MyCal Alpha is the [Rune app](../experiments/rune/README.md), with its own version and [workflow](../.github/workflows/alpha.yml). It is released like MyCal Next, with the same secrets and the same update key. What differs:

- **The version** is in `experiments/rune/Cargo.toml`, such as `0.6.0-alpha.1`.
- **The files** are `Casks/mycal-alpha.rb` and `updates/mycal-alpha.json` in the tap.
- **Commits.** Use the scope `alpha` for a change of only MyCal Alpha. A change of the backend in `src-tauri` has the scope `next`, and shows in the notes of both apps.
- **Updates.** Tauri is not in this app, so `experiments/rune/src/updates.rs` reads the feed, checks the signature and replaces the app when it quits. Only a build of `scripts/dist-alpha.sh` updates itself.
- **A new version of Rune** is a new `revision` in `experiments/rune/vendor.sh`. The workflow fetches that commit.

## Set up signing, once

The owner of the Apple Developer account does this:

1. **The certificate.** In Xcode: Settings > Accounts > your team > Manage Certificates > **+** > **Developer ID Application**. It lands in your login keychain.
2. **Export it.** In Keychain Access, under My Certificates, right-click "Developer ID Application: …" > Export, as a `.p12` file with a password.
3. **The API key.** In [App Store Connect](https://appstoreconnect.apple.com/access/integrations/api), Users and Access > Integrations > App Store Connect API: create a key with the **Developer** role. Download the `.p8` file (only possible once) and note the **Key ID** and the **Issuer ID**.
4. **Store the secrets** with `gh`, from the folder that holds the two files:

   ```bash
   base64 -i certificate.p12 | gh secret set DEVELOPER_ID_CERTIFICATE_P12
   gh secret set DEVELOPER_ID_CERTIFICATE_PASSWORD   # asks for the .p12 password
   gh secret set APPLE_API_KEY_P8 < AuthKey_XXXXXXXXXX.p8
   gh secret set APPLE_API_KEY_ID                    # asks for the Key ID
   gh secret set APPLE_API_ISSUER                    # asks for the Issuer ID
   ```

5. **Delete the two files.** The certificate stays in your keychain, and the key in the secrets.

> [!CAUTION]
> The certificate's private key signs apps in your name, and the API key can act on your developer account. Keep them in your login keychain and the repository's secrets only, and limit who can change this repository's workflows: a workflow can read every secret.
