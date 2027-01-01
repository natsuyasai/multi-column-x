# Columns

## Using columns

### Adding a column

1. Click the **Add column** (plus icon) button in the toolbar (`Ctrl+N`).
2. Choose an **Account** (the account field is not shown when the page type is "External URL"). If you have not added an account yet, a message is shown instead, and you can add only external URL columns with **"Add an external URL column"**.
3. Choose a **Page type**.

   | Page type                             | What it shows                                                  | Additional input                    |
   | ------------------------------------- | -------------------------------------------------------------- | ----------------------------------- |
   | Home                                  | Home timeline                                                  | Tab name (optional, e.g. Following) |
   | Notifications                         | Notifications                                                  | —                                   |
   | Search                                | Search results                                                 | Search query (e.g. `tauri`)         |
   | Lists                                 | A list                                                         | List ID (e.g. `1234567890`)         |
   | Custom URL                            | Any X page                                                     | URL (e.g. `https://x.com/...`)      |
   | External URL (not tied to an account) | Any URL (non-X sites also work). Has its own dedicated storage | URL                                 |
   | Compose                               | A post-only column that shows just the post form               | —                                   |

4. If needed, enter a **Display name (optional)** (e.g. Work). If you leave it blank, "account name + page type" is used as the display name.
5. Click **Add** to create the column.

![Add column dialog](../images/add-column-dialog.png)

_Choose the account, page type, tab name, and so on, then click "Add" (the screenshot shows the Home example)._

![Adding an external URL column](../images/add-column-external-url.png)

_When you choose "External URL (not tied to an account)" as the page type, a URL field is shown instead of the account field._

### Working with columns (desktop)

Use the buttons in the column header.

- **Scroll to top** (upward chevron icon) — Scrolls the column to the top.
- **Refresh** — Refreshes the column manually.
- **Reload page** — Reloads the column's page.
- **Settings (gear)** — Opens the settings for that column ([Per-column settings](#per-column-settings)).
- **Close column (✕)** — Removes the column. A confirmation dialog appears, and the column is removed when you choose Delete. For an external site column, its data, such as login information, is deleted as well.

To reorder or rearrange columns, use the **"Column layout"** category in the app settings ([Grid layout](#grid-layout-advanced)).

### Auto-reload

Auto-reload is enabled for columns by default (compose, list, and external-site columns are not auto-reloaded). You can change the interval and the countdown display in the column settings, or in "Column defaults" in the app settings. Reloads are skipped while you are scrolling, so they don't get in the way of reading. Notifications and search columns are refreshed without scrolling the page.

When reloads bunch up at short intervals, X may ask you to verify you are human and stop showing content. To avoid this, you can set the following in the "Auto-reload" category of the app settings (shared by all columns).

- **Reload timing**
  - **Randomized** (the initial value on a new install; if you update from an earlier version, it stays "Exact"): Varies the interval slightly each time. Columns that come due at the same time reload one by one, a few seconds apart. If one account has many columns with short intervals, the actual interval can be longer than set (a notice appears next to the interval). How many times one account may reload within 60 seconds can be chosen from 1 to 12 in the "Auto-reload" category of the app settings (the initial value is 4; the higher it is, the more likely X is to ask you to verify you are human). Reload all runs one column at a time and can't be pressed again for 30 seconds after it finishes.
  - **Exact** (the initial value if you update from an earlier version): Reloads exactly on the set interval, and columns that come due at the same time reload together.
  - Randomized timing is meant to make X's bot detection (human verification) less likely to trigger. It does not guarantee that X will stop asking you to verify.
- **When to pause auto-reload**: while no app window has focus (desktop only), while minimized (on Android, while the app is in the background), and for columns that are not on screen. On a new install only "while minimized" is on; if you update from an earlier version, all of them are off. While paused, the column shows a pause mark, and it reloads once when the condition ends.

If timeline requests run low on their rate limit or are refused, auto-reload for that account pauses for a while (up to 15 minutes, or until the rate limit resets). While paused, an indicator appears in the toolbar; press it to see the account and when it will resume. It resumes automatically. You can always reload manually.

When many columns load at once, such as at startup, they load one by one, one second apart.

You can see how "Randomized" and "Exact" differ in an interactive chart. → [Auto-reload timing](./auto-reload-timing)

## Suspending off-screen columns (Linux) {#column-suspend}

On Linux, turn on **"Suspend columns that are not on screen"** in the "Auto-reload" category of the app settings and apply it. When a column has stayed off screen (by horizontal scrolling) for 5 minutes, its page is closed to free memory (off by default). Columns are suspended one per second.

- A suspended column shows "Suspended" in its header. A new-posts mark that was already there stays.
- A suspended column **does not detect new posts** and is not auto-reloaded. Reload all does not reopen it either.
- Scrolling it back on screen reloads and reopens it, which takes a few seconds. **The post you had open and your reading position are lost.**
- Refresh (↺), Reload page (⟳), the reload shortcut, moving to the column with the keyboard, and applying its column settings also reopen it.
- If it can't be reopened, an "Open again" button appears where the column is.
- Columns with desktop notifications on, compose columns, and external site columns are never suspended. A column with unsent text or attachments, or with audible playback, is not suspended while that lasts.
- Restarting the app opens all columns as usual.

## Grid layout (advanced)

You can place columns on a grid of rows and columns. On desktop, edit it from
**App settings (`Ctrl+,`) → "Column layout" category**.

### Basic concepts

- Columns are assigned to **grid columns** (vertical groups). They are shown from left to right as "Col 1", "Col 2", and so on; grid columns that don't fit the window width wrap onto the next line.
- Placing several columns in the same grid column **stacks them vertically**. Rows are packed from the top.
- Columns that are not in any grid column are listed in the **"Unassigned"** strip at the top.

### How to arrange

Open the "Column layout" category in the app settings to see the current layout. Each column is a card showing the account name and page type (or the display name, if you set one), and the height if it is fixed.

| To do this                                  | How                                                                                                                          |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Reorder grid columns                        | Drag a grid column header ("Col 1" and so on). Its columns move with it and the ones in between shift                        |
| Move a column to another grid column        | Drag the card onto an empty part of the destination. It goes to the bottom                                                   |
| Swap two columns                            | Drag a card onto another card. The height setting moves with each column                                                     |
| Unassign a column                           | Drag the card to the "Unassigned" strip, or press the card and then **"Unassign"**                                           |
| Put an unassigned column into a grid column | Drag the card there, or press **"+"** on the grid column and then press the unassigned card                                  |
| Add a grid column                           | Press **"Add empty column"** to add one at the right end                                                                     |
| Remove a grid column                        | Press **"×"** on it. Its columns become unassigned and the grid columns to the right move up (you can't remove the only one) |

Dropping an unassigned card onto a card makes the column underneath unassigned. To cancel a drag, press Esc or release outside any place where you can drop.

**With the keyboard**, focus a card or a grid column header and press **Space** to start moving, choose the target with the arrow keys, and press **Space** (or Tab) again to drop. **Esc** cancels. Cards move to the neighboring grid column with ←/→ and within a grid column with ↑/↓; pressing ↑ above the top card moves to "Unassigned". Headers move with ←/→. Pressing **Enter** on a card opens the height popover described below.

### Height settings

Press a card to open a popover next to it.

- **Even (auto)** — Divides the height evenly with the other columns in the same grid column.
- **Fixed** — Specifies the height as a number. You can choose **px** or **%** as the unit. Enter a whole number of 1 or more (up to 100 for %); other values are not applied and the previous value is kept.

Close the popover by pressing outside it or with the Esc key.

### Reviewing and applying changes

A card whose position or height differs from when you opened the screen gets a **"Changed"** badge, and a card that moved also shows where it was (for example "Col 1 row 1", or "Unassigned"). Columns whose grid column number shifted because you moved or removed a grid column also count as changed.

The bar at the bottom shows the number of changes.

- **"Apply"** — Applies the layout, together with any changes you made in other categories. Only positions and heights are changed; the other column settings stay as they are.
- **"Cancel"** — Discards the changes and closes the settings.
- **"Revert"** — Restores the layout as it was when you opened the screen. The screen stays open.

**You can't apply while there are unassigned columns.** The bar tells you why; put every column into a grid column (to get rid of a column, delete it with **✕** in its header). Your edits are kept when you switch to another category.

On Android you can only change the order ([Using on Android](./android)).

![Column layout category](../images/column-layout-tab.png)

_Cards are listed per grid column. Press a card to set its height; drag headers and cards to move them._

![Stacked column layout](../images/column-layout-stacked.png)

_Placing several columns in the same grid column stacks them vertically._

## Per-column settings

Use the **Settings (gear)** button in the column header (on Android, long-press the tab → Settings) to change settings for that column only.

| Section                        | Settings                                                                                                                                                                                                                                      |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Column                         | Display name (the default name is used if blank), width (px, desktop only; 200–1200)                                                                                                                                                          |
| Auto-reload                    | Enable/disable auto-reload, reload interval (10–3600 seconds), countdown display                                                                                                                                                              |
| Display                        | Hide the header, hide the post box, show the custom menu button, restore scroll position after viewing photos (can be set only when "Shrink images" is on), (Home columns only) show a button to return to where you left off after reloading |
| Images                         | Shrink images (specify the width as `50%` or `200px`)                                                                                                                                                                                         |
| Image blur                     | Blur images (specify the blur amount, e.g. `10px`). Use the button at the top left of each media item to remove or reapply the blur (long-pressing does not toggle it)                                                                        |
| Notifications                  | Whether to show desktop notifications for new posts (not available on Android)                                                                                                                                                                |
| Muted words                    | Enter one word per line. Posts that match are hidden (the `/regex/flags` format is also supported)                                                                                                                                            |
| Users whose reposts are hidden | Enter one user ID per line (the part after @). Posts reposted by the specified users are hidden                                                                                                                                               |
| Allowlist                      | Shows only posts that contain the specified words (the opposite of muted words)                                                                                                                                                               |
| Custom CSS                     | Write any CSS to apply to that column                                                                                                                                                                                                         |

The settings are split into the following four tabs (it always opens on "Basic").

| Tab        | Sections                                               |
| ---------- | ------------------------------------------------------ |
| Basic      | Column, auto-reload, notifications                     |
| Display    | Display, images, image blur                            |
| Filters    | Muted words, users whose reposts are hidden, allowlist |
| Custom CSS | Custom CSS                                             |

- Compose and external-site columns have few settings, so no tabs are shown; the column settings and custom CSS appear on a single page.
- If a muted-words field or similar has an input error and the settings cannot be applied, the view switches to the "Filters" tab and the tab is marked with an error indicator.
- If you try to close with **✕** in the header or the Esc key while there are unapplied changes, a confirmation appears (**"Discard and close"** / **"Back"**). **"Cancel"** discards the changes and closes without asking.
- Use **"Reload"** at the bottom to reload the column right away.
- Changes take effect when you click **"Apply"**.

![Column settings dialog](../images/column-settings.png)

_Change settings for just that column, section by section: display name, width, auto-reload, display, and more._
