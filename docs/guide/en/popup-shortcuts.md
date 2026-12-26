# Popups and shortcuts

## Popup features

These features open content in a separate window.

- **Media popup** — Opens images and videos from the timeline in a separate window. On Android, they open in a full-screen popup only while multiple columns are shown at once (with a single column they open inside the column).
- **Long-press / right-click menu on videos** — Long-press a video in a column (right-click on a PC) to open a menu where you can choose to show it in a popup or download the video (on Android, the popup option is available only while multiple columns are shown). On desktop, choosing "Download video" opens a save dialog, and progress appears as a toast at the bottom of the column (completion and failure messages disappear after a few seconds). Nothing is shown if you cancel the save dialog. On Android, when [Media preview](./settings#media-preview) is on, long-pressing a video or GIF that has not started playing also opens a menu, which includes "Enlarge".
- **Link popup** — Use the **Open URL** (link icon) button in the toolbar (`Ctrl+L`) to open any URL in a dedicated window.
- **Compose window** — Use the **Post** (pencil icon) button in the toolbar (`Ctrl+T`) to open the post composer in a separate window. On desktop, this is the [compose window](#compose-window) described below.
- **Switching accounts inside a popup** — Use the toolbar at the bottom of the popup to switch the account being shown on the spot.
- **Downloading videos (desktop)** — In a popup that is showing a video, a **"Download video"** button appears in the toolbar at the bottom. Play the video, then click it to choose where to save the file and download it (progress is shown in the toolbar).
- **Distributing X's official settings** — In the settings screen opened with "Open official settings" in the app settings, use the **"Apply to columns"** button in the toolbar to apply the settings to the columns of your other accounts ([App settings](./settings#browsing-filters)).

Popups can be closed with the Esc key (you can toggle this under "Popup windows" in the app settings).

![Dialog for opening a URL in a popup](../images/link-popup-dialog.png)

_Enter a URL, choose the account to use, and click "Open" to open it in a dedicated window._

### Compose window (desktop) {#compose-window}

- Only the post box from X's Home page is shown, without the timeline or menus. You post using X's own screen.
- The **"Keep open after posting"** button at the bottom switches what happens after you post (☑ means on; it is on by default). It is the same setting as **"Keep the compose window open after posting"** under "Popup windows" in the app settings.
- When it is off, the window closes after you post or schedule a post, once the post box is empty. It stays open if posting fails and your text or attachments remain. If X changes its screens, the window may no longer close automatically.
- If you move to a page without the post box, such as a post's details, use the **"Back to composer"** button at the bottom to return.
- Closing with **✕** or Esc keeps your unsent draft (it is lost when you switch accounts or quit the app). Esc does not close the window while a panel such as the emoji picker is open, or while you are converting input with an IME.

## Keyboard shortcuts (advanced)

> Shortcuts are available in the desktop versions (Windows / Linux). They don't work on Android. For differences between environments, see [Supported environments and features](./environments). Unless noted otherwise, shortcuts are used together with the **Ctrl** key.

| Shortcut             | Action                        |
| -------------------- | ----------------------------- |
| `Ctrl+T`             | Open the compose window       |
| `Ctrl+L`             | Open a URL in a popup         |
| `Ctrl+N`             | Add a column                  |
| `Ctrl+Shift+A`       | Open account management       |
| `Ctrl+,`             | Open the app settings         |
| `Ctrl+B`             | Collapse/expand the toolbar   |
| `Ctrl+1` to `Ctrl+9` | Jump to the 1st to 9th column |
| `r`                  | Reload the focused column     |
| `?`                  | Show the list of shortcuts    |

`r` and `?` are used without Ctrl (they are disabled while you are typing text).

![Keyboard shortcuts dialog](../images/shortcut-help-dialog.png)

_The list of shortcuts shown with the `?` key. Close it with "Close"._
