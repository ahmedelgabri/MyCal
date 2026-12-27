# Try MyCal Alpha

MyCal Alpha is MyCal without a web view: the whole window is drawn by [Rune](https://github.com/anomalyco/rune), a UI framework for Rust. It starts faster, scrolls more smoothly and uses less memory. It is the youngest of the three apps, so expect more problems than in [MyCal Next](NEXT.md), and please report them.

It needs an Apple Silicon Mac with macOS 14 or later.

## Install

```bash
brew install --cask ahmedelgabri/tap/mycal-alpha
```

It is a separate app with an orange icon. MyCal and MyCal Next stay as they are, and all three can run at the same time. MyCal Alpha updates itself.

## The first start

MyCal Alpha copies the events, accounts and settings of MyCal. It changes nothing in MyCal. After that the two are independent, like two Macs with the same accounts.

- macOS asks again for access to contacts, notifications and your location.
- An account can ask you to sign in again.
- Each open app shows its own notifications, so you can see one two or three times. Quit the other apps, or turn their notifications off in System Settings.
- **An event you changed offline in MyCal** shows in MyCal Alpha after MyCal is online and has sent it. Open MyCal online once before you remove it, or that change is lost.

No MyCal on this Mac? Then MyCal Alpha starts empty, and you add your accounts as usual.

It has no "Calendars on this Mac". [What else is different](../experiments/rune/README.md#what-is-different-from-mycal).

## Report a problem

[Open a problem report](https://github.com/ahmedelgabri/MyCal/issues/new?template=bug.yml) and choose **MyCal Alpha**. Say whether MyCal has the same problem. **Help > Copy Debug Info** gives the version; it holds no events, calendar names or addresses.

## Go back to MyCal

```bash
brew uninstall --cask mycal-alpha
```

Add `--zap` to remove its data too. MyCal and its data are not touched.
