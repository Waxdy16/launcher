<p align="center">
  <img src="assets/wax-logo.png" alt="WaxLauncher logo" width="120">
</p>

<h1 align="center">WaxLauncher</h1>
<p align="center">An independent Minecraft Java Edition launcher with integrated modpack management and exclusive client-side features.</p>

<p align="center">
  <a href="https://github.com/Waxdy16/launcher-releases/releases/latest"><strong>Download for Windows</strong></a> ·
  <a href="https://github.com/Waxdy16/launcher-releases/releases">Changelog</a> ·
  <a href="https://forms.gle/4R9V8pJQcWLi2FsV9">Feedback</a>
</p>

## Features

- Microsoft account sign-in and multiple account support
- Custom modpacks with Vanilla, Fabric, Forge, NeoForge and Quilt
- Modrinth integration for mods, resource packs, shaders and modpacks
- Import and export of `.mrpack` files
- Automatic Java installation
- Multiple Minecraft instances running at the same time
- Custom skins and capes with 3D previews
- Modpack pinning, duplication and playtime tracking
- Automatic launcher updates and a dedicated News page
- English and Czech language support
- WaxCore: optional custom third-person nametags with the Wax signature

## WaxCore compatibility

| Minecraft version | Loader | Status |
| --- | --- | --- |
| 1.21.11 | Fabric | Supported |
| 1.21.7 | Fabric | Coming soon |
| 1.21.4 | Fabric | Coming soon |
| Other versions | All | Not supported yet |

WaxCore is optional and can be enabled or disabled directly in the launcher. It is intended for cosmetic use and does not require a server-side mod.

## Installation

1. Open the [latest release](https://github.com/Waxdy16/launcher-releases/releases/latest).
2. Download the Windows `.exe` setup file.
3. Run the installer and sign in with a Microsoft account that owns Minecraft Java Edition.

The launcher is currently distributed as an unsigned Windows application. Windows may display a security warning. If you are unsure about a download, inspect the source and build the application yourself instead.

## Build from source

Requirements: Windows, Git, Node.js and npm.

```sh
git clone https://github.com/Waxdy16/launcher.git
cd launcher
npm ci
npm start
```

To create a local Windows x64 installer:

```sh
npm run dist
```

Build output is placed in `dist/`. Rebuilding WaxCore itself additionally requires JDK 21; see `waxcore-setup.js` and `waxcore-rebuild.js`.

## Transparency and security

This repository makes the launcher source code available for public inspection. Account handling, game launching, content downloads and the update mechanism can be reviewed here.

Public source code does not by itself establish that a distributed executable was built from exactly that code, nor does it guarantee that the application is free of vulnerabilities. Independent security review is welcome.

Please do not include passwords, account tokens or other private information when reporting an issue.

## Feedback

Report bugs or suggest features using the [WaxLauncher feedback form](https://forms.gle/4R9V8pJQcWLi2FsV9).

Financial support is not available at this time.

## Disclaimer

WaxLauncher is an independent community project and is not affiliated with, endorsed by, or sponsored by Mojang or Microsoft. Minecraft is a trademark of its respective owner. A legitimate Minecraft Java Edition account is required to play.