# Updating the app

You can check for and apply new versions from within the app.

- **Automatic check at startup** — The app checks for a new version when it starts.
- **Manual check** — You can check at any time with the **"Check for updates"** button under App settings (`Ctrl+,`) → "About".

When a new version is available, the **"A new version is available"** dialog appears.

![Update dialog](../images/update-dialog.png)

_The new version number and release notes are shown, and you can choose whether to update now or later._

![Update dialog while downloading](../images/update-dialog-downloading.png)

_When you click "Update", the download progress is shown._

- **Update** — Downloads and applies the update.
  - Windows / Linux (AppImage) … Installs after the download finishes, and the app restarts.
  - Linux (deb) … In-app updates aren't supported, so **"Open release page"** is shown instead of "Update". On the page that opens in your browser, download the new `.deb` from Assets of the latest version and install it over the existing one with `sudo apt install ./MultiColumnX_*.deb` ([Installation](./install#linux)).
  - Android … Downloads the latest APK and launches the installer. Follow the on-screen instructions to install it.
- **Later** — Doesn't update this time. You'll be notified again the next time you start the app.
- **Don't show for 3 days** — You won't be notified at startup for 3 days (72 hours) after you click it, even if a newer version is released in the meantime.
- **Skip this version** — You won't be notified about this version at startup again. You'll be notified when the next new version is released.

Even after choosing "Don't show for 3 days" or "Skip this version", you can update at any time by clicking "Check for updates".

On the first launch after an update, the **"The app has been updated"** dialog shows what changed since the previous launch. Close it with **"Close"**.

> On Windows, a SmartScreen warning may appear when you launch the app after an update. You can continue using the same steps as in [Installation](./install).
