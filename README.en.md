# MultiSesion-Net

*[Español](README.md)*

Windows app for keeping several accounts open at once. Each session is a real Brave, Chrome or Edge window with its own accounts, cookies, history and extensions, as if it were a separate browser.

![Grid with four sessions open at once](capturas/mosaico.png)

- **Truly separate accounts:** what you sign in to in one session doesn't exist in the others, and it is still there when you reopen it.
- **Grid:** see every window inside the app. With many, you get live thumbnails.
- **Up to 100 sessions in 10 groups,** with colors, notes, search and your own order.
- **Many at once:** open as many as you want on the same page, or the ones you had last time.
- **Temporary sessions** that delete themselves when you close them.
- **Templates** to reuse a page and browser, and **links from other programs** in the session you choose.

In English and Spanish. Your data stays on your computer.

<img src="capturas/panel.png" alt="Panel with sessions in two groups" width="320">

## Install

1. You need Windows 10 or 11 and at least one of these browsers: Brave, Chrome or Edge.
2. Download the installer (`MultiSesion-Net_…_x64-setup.exe`) from [the latest release](https://github.com/malvarezdam/MultiSesion-Net/releases/latest) and run it. It doesn't ask for administrator rights.
3. The installer isn't signed, so Windows may show “Windows protected your PC”. If you trust whoever gave it to you, select **More info** and then **Run anyway**.

## Use

| I want to… | How |
|---|---|
| Create a session | **New** or `Ctrl+N`: choose a name, color, browser and start page |
| Open it | Select it. If it was already open, its window comes to the front |
| Use an account without leaving it in the list | **Temporary** or `Ctrl+Shift+N`: everything is deleted when you close it |
| Keep a temporary session | **⋯** menu > **Keep session…** |
| Open many at once | **Several**: choose how many, on which page, and whether they are new or saved |
| Reuse a page, browser and color for new sessions | **⋯** menu > **Save as template…**, then pick it in **New** or **Several**. Accounts are not copied |
| Open, close, rename or delete a group | The group's **⋯** menu |
| Pick up where I left off | **Reopen the … from last time**, above the list. It remembers sessions that were open together for at least a minute |
| Sort the list or move a session to another group | Drag it, or use `Alt+↑` and `Alt+↓`. For an empty group, **⋯** menu > **Edit** |
| Write down which account a session has | **⋯** menu > **Edit** > **Note**. You can also search by it. Don't write passwords: it is saved unencrypted |
| See them all at once | **Show as grid**. With many, you see thumbnails: select one to use it |
| See only one group in the grid | The drop-down list at the bottom left |
| Free up space | **⋯** menu > **Clear cache**. You stay signed in |
| Start over | **⋯** menu > **Clear data…** |
| Choose which session opens a link from another program | Turn it on in **⚙** (see below). When you select the link, pick a session or **Temporary** |
| Show the panel from another program | `Ctrl+Alt+M` |
| Open a temporary session from another program | `Ctrl+Alt+T` |

Closing the panel leaves an icon next to the clock. To quit, right-click the icon and choose **Quit**; your browsers stay open.

Use **⚙** to change the shortcuts, the browser for temporary sessions and starting with Windows, and to delete templates.

**Links from other programs.** In **⚙**, check **Offer this app as a browser**, select **Choose in Windows…** and make MultiSesion-Net the default for HTTP and HTTPS. From then on, links in your email or chats ask which session should open them. To stop, first choose another browser in Windows and then uncheck the box.

**Which browser should I choose?** Brave uses the least memory with many sessions, and only the first one downloads about 41 MB; later ones download about 10 MB because they reuse its block lists. Chrome downloads about 7 MB and uses more memory.

## Many sessions

You can save up to 100, in 10 groups of 10. Memory limits how many can be open: with Brave, about 400 MB per session with a page like a long Wikipedia article. A laptop with 16 GB of RAM opened 32, and 38 with an almost empty page.

- If memory runs low, the app stops opening sessions and tells you how many it opened. Close other programs and open the rest.
- Thumbnails use the processor: with 38 sessions just opened, about half of that laptop's.
- Sessions opened before you switch to the grid may look frozen as thumbnails until you enlarge them.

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
