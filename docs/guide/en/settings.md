# Settings

## App-wide settings

Click the **Settings** (gear icon) button on the toolbar (`Ctrl+,`) to open the app-wide settings. Choose a category in the navigation on the left to switch to that category's page (it always opens on "Display").

On desktop the settings screen fills the whole window. When the window is narrow (less than 896px at the "Standard" app UI display size; larger sizes reach this at wider windows), the navigation on the left is hidden, and a button in the header showing the current category opens the same list.

| Group             | Category           | Contents                                                                                  | Availability                    |
| ----------------- | ------------------ | ----------------------------------------------------------------------------------------- | ------------------------------- |
| General           | Display            | Language, theme and display size, rendering (Linux), API usage monitor                    | All                             |
| General           | Browsing & filters | X official settings, global muted words, users whose reposts are hidden, ads, Grok button | All                             |
| General           | Media              | Video, popup windows, media preview, video playback (Linux)                               | All (items vary by environment) |
| General           | Auto-reload        | Reload timing and when to pause auto-reload                                               | All                             |
| General           | Column defaults    | Initial settings for new columns, and applying them to existing columns                   | All                             |
| General           | Android            | Posting, swipe switching, multi-column view                                               | Android only                    |
| Columns           | Column layout      | Column placement, order, height ([grid layout](./columns#grid-layout-advanced))           | All                             |
| Columns           | Presets            | Save and load layouts                                                                     | Desktop only                    |
| Data & extensions | Extensions         | Add and manage Chrome / Edge extensions                                                   | Windows only                    |
| Data & extensions | Backup             | Export and restore your settings and column setup                                         | All                             |
| App               | Maintenance        | Recreate WebViews, delete data folders                                                    | All                             |
| App               | About              | Current version, update check and user guide                                              | All                             |

Differences between environments are also summarized in [Supported Environments and Features](./environments).

![App settings: Display category](../images/app-settings-general.png)

_Switch categories with the navigation on the left. "Display" lets you configure the app UI display size, the display size inside columns, the theme, and more. (The screenshot shows the Japanese UI.)_

### Applying settings and the unapplied mark

The six categories "Display", "Browsing & filters", "Media", "Auto-reload", "Column defaults", and "Android" share a single draft, and "Column layout" is applied from the same bottom bar. Changes you make across these categories are saved together when you press **"Apply"** at the bottom (**"Cancel"** discards them and closes). A category that has changes you have not applied yet gets a mark (●) in the navigation; the mark disappears if you set the value back.

If a muted-words or hidden-repost-users field has an input error, the settings cannot be applied, and the view switches to "Browsing & filters" and shows the error (the column layout is not applied either). You also can't apply while the column layout has unassigned columns ([grid layout](./columns#grid-layout-advanced)).

If you try to close with **✕** in the header or the Esc key while there are unapplied changes, a confirmation "You have unapplied changes" appears. The same confirmation appears if you press **"Open official settings"** after changing the column layout. **"Discard and close"** throws the changes away and closes; **"Back"** returns to the settings with your edits intact. **"Cancel"** discards the changes and closes without asking.

The other categories (Presets, Extensions, Backup, Maintenance, About) take effect as soon as you use them, and the only button at the bottom is **"Close"** (if another category has unapplied changes, **"Cancel"** / **"Apply"** are shown instead).

On Android, a list of categories (grouped, with a short description for each) is shown first, and tapping a category opens its detail screen. On a detail screen, you can go back to the list with the back button in the header or with the device's back gesture or button (your edits are kept).

### Display

- **Language** — The language of the app's screens.
- **App UI display size** — The size of the app itself, such as the toolbar and the settings screens. The default is "Match device" (on Android it follows the device's font size setting). You can also fix it to "Small / Standard / Large / Extra large" (check "Change the app UI display size" to enable the selection). This is separate from the size of the content inside columns.
- **Display size inside columns** — Choose the zoom level inside columns (the x.com display) from "Small / Standard / Normal / Large / Extra large" (check "Change the display size inside columns" to enable the selection).
- **Theme** — Choose from "Dark / Light / System" (check "Change the theme" to enable the selection).
- **Rendering (Linux)** (Linux only) — Whether to use **"Native rendering (Wayland)"** (off by default). See [Native rendering (Linux)](#native-rendering) for details.
- **API usage monitor** — Whether to enable the API button on the toolbar (which shows API rate limits).

#### Native rendering (Linux) {#native-rendering}

An experimental feature that draws directly with the GPU to make scrolling and videos lighter. Turn on **"Native rendering (Wayland)"**, apply it, and restart the app for it to take effect (after applying, open the settings again and a "Restart now" button appears). Where Wayland is not available, the app runs with conventional rendering even if this is on, and the settings show "The app is currently running with conventional rendering."

While the app is running with native rendering, the following limitations apply.

- The positions of the window and popups are not remembered. Only their sizes are.
- [Media preview](#media-preview) works only on images and videos in columns, not in popup windows. The preview is sized to fit inside the main window.
- The app cannot tell whether it is minimized. The "while minimized" condition for pausing auto-reload has no effect; auto-reload pauses only if you turn on the condition for when no app window has focus.
- If you start the app again while it is running, the existing window may not come to the front and you may only see a notification.

**To go back to conventional rendering**, turn this setting off, apply it, and restart the app. If nothing appears on screen and you cannot open the settings, do the following.

1. If the app is still running without a visible window, quit it first (for example, end "multicolumnx" in the system monitor). While it is running, the next step does not start a new instance.
2. From a terminal, start the app with the environment variable `MULTI_COLUMN_X_DISPLAY_BACKEND=x11`. Example for the AppImage version: `MULTI_COLUMN_X_DISPLAY_BACKEND=x11 ./MultiColumnX_<version>_amd64.AppImage`
3. This applies only to that launch. Turn off "Native rendering (Wayland)" in the app settings and apply it.

### Browsing & filters

- **X official settings** — **"Open official settings"** opens X's official settings screen in a popup window. With the **"Apply to each column"** button on that screen, you can apply those settings to the columns of your other accounts.
- **Global muted words** — Muted words applied to all columns (used together with each column's own muted words). You can also write them in the `/regex/` format.
- **Users whose reposts are hidden** — Hides posts reposted by the specified users (one user ID per line) in all columns (used together with each column's own setting).
- **Ads** — Whether to hide ads.
- **Grok** — Whether to hide the Grok button on each post. Grok-related UI outside of posts, such as the Grok entry in the left sidebar, is not affected.

### Media

- **Video** — Whether to stop videos from autoplaying.
- **Popup windows** — Whether to open images and videos in a popup window (on Android, only while multiple columns are shown). On desktop, you can also set whether to close with the Esc key. On desktop, **"Keep the compose window open after posting"** also chooses whether the compose window stays open after you post (on by default; see [Compose window](./popup-shortcuts#compose-window)).
- **Popup position and size** (desktop only) — **"Fit to main window"** (the default) opens popups inside the main window each time. **"Restore last position and size"** remembers where a popup was when it closed and uses it the next time one opens. Shared by image, video and link popups.
- **Media preview** — Whether to show images and videos in a larger preview (off by default). When it is on, you can also choose whether videos play **with sound** in the preview (desktop and Android; on by default). On desktop you can additionally choose the **maximum size** of the preview and whether to **show previews even when the app is inactive**. See [Media preview](#media-preview) for details.
- **Video playback (Linux)** (Linux only) — Toggles **"Use hardware decoding (VA-API)"**. In the AppImage version, **"Enable H.264"** gets the decoder needed to play videos. Both take effect only after a restart (a "Restart now" button appears).

#### Media preview

Turn on **"Enable media preview"** and apply to see a larger preview of images, videos and GIFs in posts (including quoted posts), those on the "Media" tab of a profile, and the image or video part of link cards. It is off by default.

- **How to show it on desktop** — Rest the cursor on an image or video for 0.5 seconds. While you wait, a small spinner turns at the lower right of the cursor.
- **Maximum size on desktop** — Choose the upper limit of the preview size as a share of the work area of the screen the cursor is on (while the app is running with [native rendering](#native-rendering) on Linux, as a share of the inside of the main window): **Small (40%)**, **Medium (60%)** or **Large (80%)**. The default is **Large**. Both the width and the height stay within this share, and the aspect ratio is kept. A small original is not enlarged to the chosen size; it is shown at up to twice its original pixels. This item appears only on desktop while **"Enable media preview"** is on (it disappears while the check box is cleared, but the chosen value is kept). It applies only to the preview shown when you hover the cursor on desktop. The size of the Android preview and of popup windows opened by clicking does not change.
- **Show previews even when the app is inactive (desktop)** — Off by default: while the app is inactive (another app is in front), no preview appears and an open preview closes. When on, the preview may appear just by hovering, without clicking, while you are using another app. It cannot be changed while "Enable media preview" is off, and it is not shown on Android. A change takes effect from the next preview.
- **How to show it on Android** — Long-press an image to see it full screen (it stays after you lift your finger). Long-pressing a video or GIF opens a menu; choose **"Enlarge"**. It works with one column as well as with several. How long you need to press follows your device settings. It does not appear if your finger moves, if you touch with two fingers, or if you touch the screen to stop a fast scroll.
- **Long-press menu on Android** — Besides "Enlarge", the menu offers **"Download video"** and **"Show video in popup"** when they are available (the popup item requires a column, multiple columns on screen, and the video popup turned on). It also opens on videos that have not started playing. Tapping outside the menu, scrolling or the back gesture closes it without affecting the screen underneath.
- **Sound** — By default, videos play from the beginning with sound and loop. Turn off **"Play sound in video previews"** (desktop and Android) to play them muted on desktop and silently on Android (on Android 8.0 or later, audio playing in other apps is not interrupted; on Android 7.x the OS may still stop other apps' audio). GIFs are always silent regardless of the setting. While a video plays, the same video and any other video making sound in that column are paused, and they resume when the preview closes (regardless of the sound setting). A change applies from the next preview; a preview that is already shown keeps its sound. The option cannot be changed while media preview is off (its value is kept).
- **Closing it on desktop** — It closes when the cursor leaves the media, when you click, or when the column scrolls. The preview does not receive mouse input, so clicks and scrolling where it overlaps reach the screen underneath.
- **Closing it on Android** — Tap the screen or use the back gesture. Swiping, pinching and long-pressing do nothing (you cannot zoom or move to the previous or next image). It also closes, and the sound stops, when you send the app to the background or when the screen size changes, for example by rotating the device.
- **Auto-reload** — While the preview is shown (on Android, also while the long-press menu is open), auto-reload of the original column is postponed to the next cycle.
- **When it does not appear on desktop** — Not over a video that is playing with sound, or over a video's play button or controls. For media covered by the image blur, remove the blur with the toggle button at the top left first. It also does not appear while the app is not active (unless "Show previews even when the app is inactive" is on). With [native rendering](#native-rendering) on Linux, it does not appear over images in popup windows.
- **Image blur and opened media on Android** — You can long-press media covered by the image blur, and it is enlarged without the blur (the blur in the column stays). The preview does not appear on screens where a photo or video is already open full screen.
- **When it cannot be shown** — If the larger image cannot be loaded or the video cannot be played, the enlarged thumbnail stays on screen with a message.
- **Applying changes** — Turning media preview on or off and applying the change reloads the columns. In popup windows that are already open, turning it off takes effect immediately, and turning it on takes effect the next time you open one. **Changing only the maximum size or the sound setting does not reload the columns**, and you do not need to reopen popup windows: the new size is used from the next preview (a preview that is already shown does not change size).

### Auto-reload

Set how auto-reload behaves for the whole app (shared by all columns; the interval of each column is set in "Column defaults" and the column settings).

![App settings: Auto-reload category](../images/app-settings-auto-reload.png)

_Set the reload timing and the conditions under which auto-reload pauses. (The screenshot shows the Japanese UI.)_

- **Reload timing** — Choose "Randomized" or "Exact". The initial value is "Randomized" on a new install and "Exact" if you update from an earlier version. Randomized timing is meant to make X's bot detection (human verification) less likely to trigger; it does not guarantee that X will stop asking you to verify.
- **Auto-reload limit per account (per 60 seconds)** — Shown only with "Randomized" timing. Choose how many times columns of the same account may auto-reload within 60 seconds, from 1 to 12 (the initial value is 4). A higher limit shortens the wait when one account has many columns, but the higher it is, the more likely X is to ask you to verify you are human. Columns still reload at least 5 seconds apart regardless of this setting, so even 12 does not guarantee 12 reloads in 60 seconds. Switching to "Exact" and applying keeps the number you chose.
- **When to pause auto-reload** — While no app window has focus (desktop only), while minimized (on Android, while the app is in the background), and for columns that are not on screen. Turn each on to pause auto-reload under that condition. On a new install only "while minimized" is on; if you update from an earlier version, all of them are off.
- **Suspend columns that are not on screen** (Linux only; off by default) — Closes the pages of columns that are off screen to free memory. See [Columns → Suspending off-screen columns](./columns#column-suspend) for details.

See [Columns → Auto-reload](./columns#auto-reload) for details.

You can see how "Randomized" and "Exact" differ in an interactive chart. → [Auto-reload timing](./auto-reload-timing)

### Column defaults

Set the initial values for newly added columns. The headings are the same as in the column settings (auto-reload, display, images, image blur, and custom CSS). "Auto-reload" here is the default interval and countdown display of each column; the app-wide behavior such as reload timing is set in the "Auto-reload" category.

- The **"Apply to all existing columns"** button at the top of the page applies the defaults you are editing to every existing column (the page explains what is covered).

### Android

Shown only on Android. It includes items such as "Launch the X app with the post button", "Enable swiping to switch columns", and "Show multiple columns on wide screens (tablet / landscape)" ([Using on Android](./android)). When notifications are off on your device, the category list shows "Notifications off", and an **"Open notification settings"** button appears at the top of this category.

### Maintenance

- **WebView** — **"Recreate all WebViews"** recreates all columns in turn (your settings are kept; use it to recover when the display is broken).
- **Delete data folders** — Shown only when data folders that could not be deleted remain (deletion is also attempted automatically at the next launch). **"Retry deleting data folders"** retries the deletion.

### About

Shows the current version and the **"Check for updates"** button ([Updating the App](./update)). The result is shown on the same page. **"Open the releases page"** opens the list of releases on GitHub (what changed in each version) in your default browser.

Under **Help**, **"Open the user guide"** opens this user guide in your default browser (the Japanese version when the display language is Japanese, otherwise the English version).

## Presets (advanced)

> Presets are a desktop feature.

Save your current column setup (layout) under a name and load it all at once later. This is handy when you want to switch layouts by purpose, such as work and hobby.

1. Open App settings (`Ctrl+,`) → the **"Presets" category**.
2. Enter a name under **"Save current layout"** and press the save button.
3. Saved presets appear in the list, where you can use
   - **"Load"** … to switch to that layout.
   - **"Delete"** … to delete the preset.

![Presets category](../images/presets-tab.png)

_Save the current layout under a name, then choose "Load" or "Delete" from the list. (The screenshot shows the Japanese UI.)_

## Extensions (advanced)

> Extension management is **available on Windows only**. The "Extensions" category is not shown on other OSes or on Android.

You can load Chrome / Edge extensions (those that modify pages with content scripts, those with popups or options pages, and so on) into your columns. Added extensions work in the columns of **all accounts**.

Open App settings (`Ctrl+,`) → the **"Extensions" category**, and add an extension in either of the following ways.

- **"Detect from browser"** … Extensions installed in Chrome / Edge on your computer are listed as candidates. Each candidate shows the browser it comes from (Chrome / Edge), and if the same extension exists in both, only the Chrome one is shown. Press **"Add"** on the one you want (already-added ones show "Added"). If neither browser is found, "Chrome / Edge not found" is shown.
- **"Add from folder"** … Choose an unpacked extension folder (a folder containing `manifest.json`). Network folders and folders without a `manifest.json` cannot be added.

The add section also shows where extensions are stored. Extensions for Chromium-based browsers are usually located at `%LOCALAPPDATA%\{organization}\{browser}\User Data\Default\Extensions\<extension ID>\<version>` (Chrome is at `%LOCALAPPDATA%\Google\Chrome\User Data\Default\Extensions`, and Edge is at `%LOCALAPPDATA%\Microsoft\Edge\User Data\Default\Extensions`). For extensions of other browsers such as Brave, or if you have changed the user data location, specify a version folder in this format with "Add from folder".

After adding, the "Added extensions" list also shows the browser each one comes from, and you can do the following.

- **Enabled** … Use the checkbox to enable or disable the extension.
- **Open popup / Open options** … Shown when the extension has a popup or an options page. It opens in a separate window.
- **Delete** … Removes the extension from the list.

When you add, delete, or enable/disable an extension, **all columns are reloaded automatically**.

![Extensions category](../images/extensions-tab.png)

_Candidates from "Detect from browser" and the list of added extensions. You can enable or disable them, show their popups and options, and delete them. (The screenshot shows the Japanese UI.)_

> **Note** — Added extensions may be able to read and modify X pages for all accounts. Only add extensions you trust.
>
> Extensions that depend on Chrome-specific features (such as `sidePanel`) may be added but have some features that do not work. In particular, extensions that detect the content of the open page and are used from a toolbar button may not work, because their popups open in a separate window. Extensions whose original folder was moved or deleted, or that were removed from Chrome / Edge, show "Not found" and are treated as disabled.

## Backup and restore (advanced)

You can export account info (names and colors), column layout, and settings to a single file and restore them later. This is handy when you change devices or want to rebuild your setup.

> **Backups do not include login information (cookies).** You need to log in to X on the destination beforehand. Also, the file contains personal information such as account names, muted words, and users whose reposts are hidden, so be careful when sharing or storing it.

### Create a backup

1. Open App settings (`Ctrl+,`) → the **"Backup" category**.
2. Press **"Export backup"** and choose where to save it (the default file name is `.mcxbackup.json`).

![Backup category](../images/backup-tab.png)

_"Create a backup" and "Restore from backup" are shown side by side. (The screenshot shows the Japanese UI.)_

### Restore from a backup

1. In the destination app, first add (log in to) accounts that correspond to the accounts in the backup.
2. In the "Backup" category, press **"Select backup file"** and choose the file.
3. **Link accounts** — For each account in the backup, choose a logged-in account on the destination. Columns of accounts set to "Don't restore" are not restored. If the backup contains no accounts, you can restore its external URL columns and settings without linking.
4. **Confirm restore** — Check the number of columns to be restored and skipped, then press **"Replace and restore"**.

![Link accounts](../images/backup-mapping.png)

_For each account in the backup, choose the account to restore to. (The screenshot shows the Japanese UI.)_

> Restoring **replaces** your current columns and settings (except window position) with the backup contents. Accounts themselves are not replaced. Log in again to external URL columns after restoring (login data of the previous columns is removed from the device). Your settings just before restoring are backed up automatically.
