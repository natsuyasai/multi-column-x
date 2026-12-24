# Columns

## Using columns

### Adding a column

1. Click the **Add column** (plus icon) button in the toolbar (`Ctrl+N`).
2. Choose an **Account** (the account field is not shown when the page type is "External URL").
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

## Grid layout (advanced)

You can place columns on a grid of rows and columns. On desktop, edit it from
**App settings (`Ctrl+,`) → "Column layout" category**.

### Basic concepts

- Columns are assigned to **grid columns** (vertical groups).
- Placing several columns in the same grid column **stacks them vertically**.
- You can freely increase the number of grid columns and the number of rows in each one.

### How to arrange

1. Open the "Column layout" category.
2. Set **"Columns:"**.
3. Click an empty cell (`+`) in the grid to select it as the destination.
4. Click the column you want to place in the **"Unassigned"** list on the right, and it is placed in the selected cell.
5. Use **"+ Add row"** below a grid column to add more stacked cells to it.
6. Use the **×** button on a placed cell to return that column to Unassigned.

### Height settings

When you click a placed column (cell), **Height settings** appear at the bottom of the screen.

- **Even (auto)** — Divides the height evenly with the other columns in the same grid column.
- **Fixed** — Specifies the height as a number. You can choose **px** or **%** as the unit.

### Display order

Use the **▲ / ▼** buttons in the "Display order" list to change the order of the grid columns (groups).

Finally, click **"Apply"** to apply the layout.

![Column layout category](../images/column-layout-tab.png)

_Assign columns to each grid column, and edit the height settings of the selected column and the "Display order"._

![Stacked column layout](../images/column-layout-stacked.png)

_Placing several columns in the same grid column stacks them vertically, and they are shown together as one group in "Display order"._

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
