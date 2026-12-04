# Build, sign and release

`pnpm dist` builds the app and a DMG into `dist/`. A build made on your Mac carries the Google client from `.env.local`, if there is one; do not share such a build.

**Contributing.** `main` takes changes through pull requests; only the owner can push to it directly. A pull request needs both CI jobs green and a review from the owner ([CODEOWNERS](../.github/CODEOWNERS)). CI checks every branch on Linux with `pnpm check`. The macOS job, which builds the app and runs the end-to-end tests, runs for `main` and for branches with an open pull request, to save macOS minutes; it publishes nothing for a pull request. A change that touches only docs, Markdown, Storybook, unit tests or the linters' and the editor's settings skips the macOS job, so it is not built and makes no release; `NOT_THE_APP` in [ci.yml](../.github/workflows/ci.yml) is the exact list.

**Releases.** CI builds every push to `main` without a Google client and publishes the DMG as a GitHub release. Its version is the one in `package.json`, how many commits the build has, and the commit, such as `0.2.0-412.g1a2b3c4`. The count gives releases an order.

- **Release notes.** `scripts/release-notes.mjs` writes them from the commits since the last release, grouped by their Conventional Commits type. This is why a commit message has that form.
- **A cancelled run.** A build is compared with the last release, not with the last push, so the commits of a run that was cancelled are in the next release.
- **The packaged app is started once.** CI runs `pnpm test:packaged` on the app in `dist/` before it keeps the DMG.
- **Storybook.** A push to `main` that touches the kit also publishes Storybook to GitHub Pages ([storybook.yml](../.github/workflows/storybook.yml)).

**Homebrew cask.** After each release CI writes `Casks/mycal.rb` in the public tap [ahmedelgabri/homebrew-tap](https://github.com/ahmedelgabri/homebrew-tap), from `scripts/homebrew-cask.mjs`. The cask does two jobs: Homebrew installs from it, and MyCal reads its version once a day to tell people that a newer release is out. It needs one more secret, `HOMEBREW_TAP_TOKEN`: a fine-grained GitHub token with read and write access to **Contents** of the tap repository only. Without the secret the release is made and the cask stays as it is.

While this repository is private, the cask downloads the DMG through the GitHub API with the token of the person who installs it: `HOMEBREW_GITHUB_API_TOKEN="$(gh auth token)" brew install --cask ahmedelgabri/tap/mycal`. When the repository is public, the cask can point at the release's download address and needs no token.

**Signing.** A release is signed with an Apple **Developer ID Application** certificate and notarized by Apple. CI does both for every push to `main`, with the five secrets below, after the end-to-end tests pass. A pull request is packaged with `pnpm package:unsigned`, the packaging step of `pnpm dist:unsigned`, and signed ad hoc: such a build shows the "unverified developer" warning on any Mac but the one that built it.

- `pnpm dist` signs with the Developer ID certificate in your keychain. It also notarizes when `APPLE_API_KEY` (the path of the `.p8` file), `APPLE_API_KEY_ID` and `APPLE_API_ISSUER` are set. Without a certificate it makes an app that does not start; use `pnpm dist:unsigned` then.
- The app and the EventKit helper inside it are signed with the hardened runtime and [build/entitlements.mac.plist](../build/entitlements.mac.plist): JIT for Electron, and calendars and contacts, without which macOS would never show its permission question.

**A notarized build on your own Mac.** `pnpm dist:notarized` does what CI does: it signs with the certificate in your keychain, reads the API key from 1Password for that one build, notarizes, and checks the result. The dev shell has the 1Password CLI (`op`). It needs one 1Password item with:

- a file attachment named `AuthKey.p8`, the API key;
- a field named `APPLE_API_KEY_ID`, the key's ID;
- a field named `APPLE_API_ISSUER`, the issuer ID.

Tell the script where the item is, outside the repository, for example in your shell profile:

```bash
export MYCAL_NOTARY_ITEM="op://<vault>/<item>"
```

Setting it up, once, by the owner of the Apple Developer account:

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

| Secret | What it is |
| --- | --- |
| `DEVELOPER_ID_CERTIFICATE_P12` | The Developer ID Application certificate and its private key, as a base64 `.p12` file |
| `DEVELOPER_ID_CERTIFICATE_PASSWORD` | The password of that file |
| `APPLE_API_KEY_P8` | The App Store Connect API key, the text of the `.p8` file |
| `APPLE_API_KEY_ID` | The key's ID |
| `APPLE_API_ISSUER` | The issuer ID of your App Store Connect team |

> [!CAUTION]
> The certificate's private key signs apps in your name, and the API key can act on your developer account. Keep them in your login keychain and the repository's secrets only, and limit who can change this repository's workflows: a workflow can read every secret.

CI fails the release when a signed app is not notarized: it checks the attached ticket with `stapler` and asks Gatekeeper with `spctl`. Without the signing secrets, `main` is packaged ad hoc and still released, with a warning in the run.
