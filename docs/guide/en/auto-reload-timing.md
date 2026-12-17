---
title: Auto-reload timing
description: See how Randomized and Exact timing differ for column auto-reload, with an interactive chart.
---

<script setup>
import AutoReloadTimingDemo from "../../.vitepress/components/AutoReloadTimingDemo.vue";
</script>

# Auto-reload timing

With "Randomized" timing, column auto-reloads no longer bunch up. Compare it with "Exact" in the charts below.

<AutoReloadTimingDemo lang="en" />

## How to read the charts

- Time moves from left to right. Each row is one column.
- A round mark is a moment when that column reloaded.
- A hatched band is a time of "Wait" (see [What "Wait" means](#what-wait-means)).
- The vertical line is the current time. Press "Play" to move time forward, or drag the slider to any moment.
- The count at the left of each row matches what the column header shows: the seconds until the next reload, or "Wait".
- The number next to each chart's title is the most reloads that started within 5 seconds of each other. The lower it is, the less the reloads overlap.
- Below the charts you can change the number of columns, the reload interval, and the limit per account (per 60 seconds). The limit affects the Randomized chart only. "Try another pattern" changes how the randomness turns out.

## How Exact and Randomized differ

- **Exact**: Reloads exactly on the set interval. Columns that start counting at the same time all reload at the same time.
- **Randomized**: Each interval varies by up to ±20%. Columns also reload one at a time, at least 5 seconds after the previous reload. Columns of the same account also have a limit on how many may reload within 60 seconds (1 to 12 in the settings; the initial value is 4).

## What "Wait" means

A column is waiting when its reload time has come but it has not reloaded yet. It is waiting for its turn, for example because the previous reload was less than 5 seconds ago, or because the account has reached its limit. While waiting, the count shows "Wait". When its turn comes, it reloads and starts counting toward the next time.

Because of waiting, the actual interval between reloads can be longer than the one you set.

## About the example in the charts

- The charts show a case where all columns belong to the same account and start counting at the same time. This is when reloads overlap the most, such as after the app has been minimized for a long time and then brought back.
- When the app starts, it loads columns one second apart. So with Exact timing the reloads are not perfectly simultaneous, but they still follow one another about a second apart.
- The Randomized chart is calculated with the same rules as the app.

## Which to choose

- If X has asked you to verify you are human, or you have many columns, Randomized is recommended. Reloads are less likely to bunch up.
- Even with Randomized, there is no guarantee that X will stop asking you to verify.
- Choose Exact if you want reloads exactly on the set interval.

## Where to set it

Choose it in "Reload timing" in the "Auto-reload" category of the app settings. See [Columns → Auto-reload](./columns#auto-reload) and [Settings → Auto-reload](./settings#auto-reload) for details.
