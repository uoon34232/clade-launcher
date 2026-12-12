<p align="center">
  <img src="docs/media/banner-final.png" alt="Clade Launcher. Simple. Portable. Yours." width="100%">
</p>

# Clade Launcher

**Simple. Portable. Yours.**

[![CI](https://github.com/uoon34232/clade-launcher/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/uoon34232/clade-launcher/actions/workflows/ci.yml)

Clade is a clean, portable launcher for **Minecraft: Java Edition** on Windows. It is about Minecraft itself: installing versions, keeping separate profiles and starting the game. It has no store, no feeds and no built-in content marketplace.

<p align="center"><img src="docs/media/hero-interaction.gif" alt="The Clade home screen: clicking the headline shows a different phrase" width="720"></p>

## Why Clade?

- **Fully portable.** There is no installer. Everything Clade manages lives in one folder you can move or carry with you.
- **Vanilla first.** A plain Minecraft profile stays plain. Mods are optional, and you add them yourself.
- **Separate profiles.** Each profile has its own worlds, settings and mods, so one never affects another.
- **Vanilla, Fabric, Forge, NeoForge and Quilt.** Pick any Minecraft version, then choose a loader if you want one.
- **More than one account.** Switch between Microsoft accounts without touching your profiles.
- **Java taken care of.** Clade downloads the right Java for each version and keeps it inside its own folder.
- **Checks and repairs itself.** If a file is missing or damaged, Clade finds it and fixes it.
- **English and Русский.** Switch the language at any time.
- **Quiet.** No advertising, no news feed and no mod marketplace.

## One launcher, many profiles

A profile is one Minecraft setup: a version, its worlds, its settings and, if you like, its mods.

Create a **Vanilla** profile for any Minecraft version Mojang has published, from the newest release back to the old betas and alphas. Or create a **Modded** profile and choose Fabric, Forge, NeoForge or Quilt. By default, Create Profile stays calm and focused on **Releases** and the automatic **Recommended** loader version, with a quiet one-click toggle whenever you want **Snapshots / Old Beta / Old Alpha** or a specific loader version. Clade installs the version and the loader for you. The mods themselves are yours to add: Clade never downloads or manages them.

Profiles are completely separate. Keeping a heavily modded world next to a clean Vanilla one is safe. Each profile can be renamed at any time without moving or renaming its folder, switched to another Minecraft or compatible loader version in place while keeping its worlds and options, checked with **Verify files**, and opened straight to its `game/` folder from Clade. If a folder inside `instances/` ever has a damaged or unreadable `instance.json`, Clade leaves its files untouched and shows a warning so it never disappears silently while your other profiles keep working. Removing a profile from Clade moves its folder into `instances/.removed/` without deleting anything, and you can restore it in one click from the profile menu at any time.

<p align="center"><img src="docs/media/create-profile.gif" alt="Creating a profile: choosing Vanilla or Modded, a Minecraft version and a loader" width="720"></p>

## Your accounts, independent from your worlds

Add as many Microsoft accounts as you like and switch between them from the bar at the bottom of the window. An account is not tied to a profile, so the same profile can be played with any of your accounts. Switching never changes your worlds, settings or playtime.

Sign in **in your browser** on Microsoft's own page, or **with your phone** by scanning an inline QR code rendered locally in memory for `microsoft.com/link` (with zero external QR requests). Clade never sees your password. There is no cracked, guest or offline mode. From your Account card, you can upload a `PNG` skin, switch live between **Classic** and **Slim** skin models, and preview, equip or hide your owned capes on an interactive 360° 3D stage.

Your saved sign-ins are encrypted with a passphrase you choose, and it cannot be recovered. If you forget it, choose **Forgot passphrase?** on the unlock screen, then **Start fresh**: Clade archives the old encrypted store inside its own folder (`data/retired-vaults/`, nothing is deleted) and you sign in to your accounts again with a new passphrase. Your profiles, worlds, playtime and settings are kept. Starting fresh does not sign you out at Microsoft. Once you have signed in again, you can delete old archived stores from Settings -> `⋯` (`More actions`) -> **Delete archived vaults**.

<p align="center"><img src="docs/media/account-menu.gif" alt="Switching accounts and opening an account card" width="720"></p>

## Truly portable

Download Clade, extract it and run it. Everything it manages, from your profiles and accounts to the Java it downloads, stays in its own folder. Move that folder to another drive, a USB stick or another compatible Windows PC and carry on where you stopped.

There is no installer, and Clade does not need Java, a global `.minecraft` folder or administrator rights.

## English & Русский

Clade speaks English and Russian. Change the language in Settings and the whole window switches at once. On first start it follows your Windows language.

<p align="center"><img src="docs/media/settings-language.gif" alt="Switching Clade between English and Russian in Settings" width="720"></p>

## Project status

Clade `1.0` is the stable portable release for 64-bit Windows 10 and Windows 11 (`x64`).

**In the development build**, Minecraft opens in its own window and Clade minimizes to the Windows taskbar by default. Turn off **Settings → Minimize Clade when Minecraft starts** to leave the launcher open when you play.

While Minecraft is running, clicking **×** hides Clade without stopping the game. Run `Clade.exe` again to bring the same window back. By default, Clade comes back automatically when you exit the last running game, whether you left it minimized or closed it with **×**.

Included in `1.0`: creating, renaming and switching Minecraft or loader versions in place across isolated Vanilla, Fabric, Forge, NeoForge and Quilt profiles (with optional snapshot/historical and pinned loader version toggles), opening a profile's `game/` folder, preparing Minecraft, Java and loaders, checking and repairing files, browser PKCE and Phone QR (`microsoft.com/link`) Microsoft sign-in with your Minecraft skin head as your avatar, uploading skins, live `Classic` / `Slim` skin model switching and an interactive 3D cape carousel, launching Minecraft in a separate window, a single compact Settings sheet (`Language`, `Theme` for `Auto` / `Light` Warm Paper / `Dark` Graphite Paper, `Sounds`, `Memory` with one-click `Auto`, portable folder access, on-demand SHA-256 verified in-app updates via `v1.0.0 · Update`, and `⋯` `More actions` for redacted diagnostics export, deleting archived vaults, and resetting settings), non-destructive profile removal (`instances/.removed/`) with one-click restore, unreadable profile folder warnings, and the English and Russian interface.

Sign-in, Java provisioning, launching and zero-footprint portability have been verified with a real Microsoft/Minecraft account on Windows 11 x64, covering Vanilla (modern and 1.12.2), Fabric, Forge, NeoForge and Quilt. `Clade.exe` is an open-source portable build and is not code-signed with an Authenticode certificate, so Windows may warn about it.

## Download

Download **`Clade-Launcher-Portable.zip`** from **[GitHub Releases](https://github.com/uoon34232/clade-launcher/releases)** (latest release: [`v1.0.0`](https://github.com/uoon34232/clade-launcher/releases/tag/v1.0.0)), extract the `Clade-Launcher` folder to any normal folder or USB drive, and run `Clade.exe`.

To verify the download in PowerShell against the `.sha256` file published next to the ZIP:

```powershell
(Get-FileHash .\Clade-Launcher-Portable.zip -Algorithm SHA256).Hash.ToLower()
Get-Content .\Clade-Launcher-Portable.zip.sha256
```

## Requirements

- **Windows 10 (64-bit) and Windows 11 (64-bit) (`x64`).**
- Nothing to install: extract the ZIP to a normal folder and run `Clade.exe`. No administrator rights are needed.
- **Windows 10 notes:** on an NTFS folder, Clade automatically grants the AppContainer read-and-execute permissions its bundled WebView2 runtime needs on `runtimes/webview2/` (using Win32 security APIs, without administrator rights). FAT32 and exFAT drives cannot store those permissions, so on Windows 10 Clade falls back to the PC's installed Evergreen WebView2 runtime on those drives; prefer NTFS for a removable drive meant for a clean Windows 10 PC that might not have WebView2 installed. Where Windows 11 (22H2+) uses the DWM Mica window backdrop, Windows 10 and Windows 11 21H2 use Clade's warm opaque paper window look.

## Open-source build, not code-signed

Clade is an open-source portable build and is not code-signed. Windows may therefore treat `Clade.exe` with suspicion:

- **SmartScreen** may show a warning before it starts.
- **Smart App Control**, when Windows 11 runs it in enforcement mode, may block `Clade.exe` completely, and it may offer no "Run anyway" option.

Please do not disable or bypass Smart App Control, Defender or any other Windows security feature to run Clade.

## Reporting bugs

[Report a bug](https://github.com/uoon34232/clade-launcher/issues/new/choose) in GitHub Issues. Say which Clade and Windows version you use, what happened and how to reproduce it. Never post passwords, Microsoft sign-in codes, tokens, callback addresses or vault files. Security problems go through [SECURITY.md](SECURITY.md) instead.

## Documentation

- [Technical documentation](docs/TECHNICAL.md): how Clade works and how to build it
- [Releasing](docs/RELEASE.md): how the portable package is built and verified
- [Windows QA](docs/QA-WINDOWS.md): how a package is validated on a clean machine
- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Changelog](CHANGELOG.md)
- [Brand direction](docs/BRANDING.md)

## License

Clade Launcher is licensed under the [Apache License 2.0](LICENSE).

Clade Launcher is an independent project. It is not affiliated with, endorsed by or sponsored by Mojang Studios or Microsoft. Minecraft and related marks belong to their respective owners.
