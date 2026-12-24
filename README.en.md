# MultiSesion-Net

*[Español](README.md)*

Windows app for keeping several accounts open at once. Each session is a real Brave, Chrome or Edge window with its own accounts, cookies, history and extensions, as if it were a separate browser.

## Install

1. You need Windows 10 or 11 and at least one of these browsers: Brave, Chrome or Edge.
2. Run `MultiSesion-Net_1.0.0_x64-setup.exe`. It doesn't ask for administrator rights.
3. The installer isn't signed, so Windows may show “Windows protected your PC”. If you trust whoever gave it to you, select **More info** and then **Run anyway**.

## Use

| I want to… | How |
|---|---|
| Create a session | **New** or `Ctrl+N`: choose a name, color, browser and start page |
| Open it | Select it. If it was already open, its window comes to the front |
| Use an account without leaving it in the list | **Temporary** or `Ctrl+Shift+N`: everything is deleted when you close it |
| Keep a temporary session | **⋯** menu > **Keep session…** |
| See them all at once | **Show as grid** |
| Free up space | **⋯** menu > **Clear cache**. You stay signed in |
| Start over | **⋯** menu > **Clear data…** |
| Show the panel from another program | `Ctrl+Alt+M` |
| Open a temporary session from another program | `Ctrl+Alt+T` |

Closing the panel leaves an icon next to the clock. To quit, right-click the icon and choose **Quit**; your browsers stay open.

Use **⚙** to change the shortcuts, the browser for temporary sessions and starting with Windows.

**Which browser should I choose?** Brave uses the least memory with many sessions, but each new session downloads about 37 MB. Chrome downloads about 7 MB and uses more memory.

## Limits

- **It doesn't make you anonymous.** All sessions share the same connection and computer, and a website can link them.
- **It doesn't protect you from someone using your Windows account:** they can open your sessions.
- Deleting a session removes its files, but it isn't a forensic wipe.
- If the computer shuts down suddenly, the last thing you did may be lost, such as an account you signed in to less than a minute earlier.
- Each open session uses memory like a separate browser: about 500-750 MB with two pages.

## Your data

It is stored in `%LOCALAPPDATA%\MultiSesionNet`. **Don't share that folder or keep it in the cloud:** it contains access to your accounts.

When you uninstall, you are asked whether to delete your sessions. If you choose No, they will still be there when you reinstall.

## Troubleshooting

- **“Google Chrome was not found”:** that session's browser was uninstalled. Its data is still saved; reinstall the browser to use it.
- **“Some session files are in use”:** close all its windows, wait a few seconds and try again.
- **“Another program already uses Ctrl+Alt+M”:** choose another shortcut in **⚙**.

For development notes, see [README.md](README.md) and [PLAN.md](PLAN.md) (in Spanish).
