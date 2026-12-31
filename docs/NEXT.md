# Try MyCal Next

MyCal Next is MyCal on another base: Tauri in place of Electron. It is smaller and uses less memory. It has the same features, and it is a preview: expect problems, and please report them.

It needs an Apple Silicon Mac with macOS 14.4 or later.

## Install

```bash
brew install --cask ahmedelgabri/tap/mycal-next
```

It is a separate app. MyCal stays as it is, and both can run at the same time. MyCal Next updates itself.

## The first start

MyCal Next copies the events, accounts and settings of MyCal. It changes nothing in MyCal. After that the two are independent, like two Macs with the same accounts.

- macOS may ask separately for Contacts, notifications and location. MyCal Next does not request access to macOS Calendars.
- An account can ask you to sign in again.
- With both apps open, each notification shows twice. Quit one of them, or turn its notifications off in System Settings.
- **An event you changed offline in MyCal** shows in MyCal Next after MyCal is online and has sent it. Open MyCal online once before you remove it, or that change is lost.

If you used **Calendars on this Mac**, [connect the accounts directly](USAGE.md#upgrading-to-mycal-2). MyCal Next does not import those calendars. If MyCal is not installed, MyCal Next starts empty.

## Report a problem

[Open a problem report](https://github.com/ahmedelgabri/MyCal/issues/new?template=bug.yml) and choose **MyCal Next**. Say whether MyCal has the same problem. **Help > Copy Debug Info** gives the version; it holds no events, calendar names or addresses.

[What is different on purpose](TAURI.md#what-differs).

## Go back to MyCal

```bash
brew uninstall --cask mycal-next
```

Add `--zap` to remove its data too. MyCal and its data are not touched.
