<script setup lang="ts">
// 自動更新のタイミングの図。計算は src/lib/autoReloadTimingSimulation.ts（アプリと同じ規則）で行い、
// ここは描画と再生だけを持つ。ロジックを足すときは src/lib に寄せてテストを書くこと（.vue は型チェック・lint の対象外）。
import { computed, onBeforeUnmount, reactive } from "vue";
import { normalizeAutoReloadAccountMaxStarts } from "@/lib/autoReloadScheduler";
import {
  countLabel,
  maxOverlap,
  simulateAutoReload,
  type SimulatedColumn,
  type SimulationTiming,
} from "@/lib/autoReloadTimingSimulation";
import { header as jaHeader } from "@/locales/ja/columns.json";
import { header as enHeader } from "@/locales/en/columns.json";
import { autoReload as jaSettings } from "@/locales/ja/settings.json";
import { autoReload as enSettings } from "@/locales/en/settings.json";

const props = defineProps<{ lang: "ja" | "en" }>();

/** 再生にかかる時間（秒）。周期によらず一定で、倍率を変えて合わせる */
const PLAY_SECONDS = 20;
/** タブが隠れて戻ったときに時刻が飛ばないよう、1 フレームで進める実時間の上限（秒） */
const MAX_FRAME_SECONDS = 0.1;
/** 画面の初期表示を毎回同じにするための固定の種（クリックしたときだけ乱数で替える） */
const INITIAL_SEED = 2;
const COLUMN_COUNTS = [2, 3, 4, 5, 6, 7, 8];
const INTERVALS = [30, 60, 300];
const MAX_STARTS = Array.from({ length: 12 }, (_, i) => i + 1);

const text = {
  ja: {
    strict: jaSettings.timing.strict,
    jitter: jaSettings.timing.jitter,
    wait: jaHeader.queued,
    column: (name: string) => `カラム ${name}`,
    overlap: (n: number) => `5 秒未満の間に始まった更新: 最大 ${n} 件`,
    play: "再生",
    pause: "一時停止",
    speed: (x: string) => `${x} 倍速で進みます`,
    time: "時刻",
    timeValue: (s: number, d: number) => `${s} 秒 / ${d} 秒`,
    columns: "カラムの数",
    interval: "更新周期",
    seconds: (n: number) => `${n} 秒`,
    limit: "同じアカウントの上限（60 秒あたり）",
    limitNote: "同じアカウントの上限は「揺らぎあり」の図だけに効きます",
    times: (n: number) => `${n} 回`,
    another: "別の揺らぎで試す",
    legendReload: "更新した時点",
    legendWait: "待機（更新予定を過ぎて、順番を待っている間）",
    legendNow: "いまの時刻",
    unit: "秒",
    summary: (name: string, reloads: number[], waits: number) =>
      `${name}: ${reloads.length > 0 ? reloads.map((s) => `${s} 秒`).join("、") + "に更新" : "更新なし"}${waits > 0 ? `。待機 ${waits} 回` : ""}`,
    controls: "操作",
    conditions: "条件",
    diagramLabel: (name: string) => `${name}のタイムライン`,
  },
  en: {
    strict: enSettings.timing.strict,
    jitter: enSettings.timing.jitter,
    wait: enHeader.queued,
    column: (name: string) => `Column ${name}`,
    overlap: (n: number) =>
      `Reloads started within 5 seconds of each other: up to ${n}`,
    play: "Play",
    pause: "Pause",
    speed: (x: string) => `Plays at ${x}x speed`,
    time: "Time",
    timeValue: (s: number, d: number) => `${s} s / ${d} s`,
    columns: "Number of columns",
    interval: "Reload interval",
    seconds: (n: number) => `${n} s`,
    limit: "Limit per account (per 60 seconds)",
    limitNote: "The limit per account affects the Randomized chart only",
    times: (n: number) => `${n}`,
    another: "Try another pattern",
    legendReload: "A reload",
    legendWait: "Wait (past its scheduled time, waiting for its turn)",
    legendNow: "Current time",
    unit: "s",
    summary: (name: string, reloads: number[], waits: number) =>
      `${name}: ${reloads.length > 0 ? `reloads at ${reloads.map((s) => `${s} s`).join(", ")}` : "no reloads"}${waits > 0 ? `. Waits: ${waits}` : ""}`,
    controls: "Controls",
    conditions: "Conditions",
    diagramLabel: (name: string) => `${name} timeline`,
  },
};
const tx = computed(() => text[props.lang]);

const state = reactive({
  columnCount: 5,
  intervalSec: 60,
  accountMaxStarts: normalizeAutoReloadAccountMaxStarts(undefined),
  seed: INITIAL_SEED,
  /** 表示中の時刻（秒）。両方の図で共有する。初期は終端（全期間を表示） */
  time: 60 * 3,
  playing: false,
});

const duration = computed(() => state.intervalSec * 3);
const shown = computed(() => Math.min(Math.floor(state.time), duration.value));
const speedLabel = computed(() => {
  const x = duration.value / PLAY_SECONDS;
  return Number.isInteger(x) ? String(x) : x.toFixed(1);
});

function simulate(timing: SimulationTiming): SimulatedColumn[] {
  return simulateAutoReload({
    timing,
    columnCount: state.columnCount,
    intervalSec: state.intervalSec,
    accountMaxStarts: state.accountMaxStarts,
    seed: state.seed,
    durationSec: duration.value,
  });
}

interface Diagram {
  timing: SimulationTiming;
  title: string;
  columns: SimulatedColumn[];
  overlap: number;
}

const diagrams = computed<Diagram[]>(() =>
  (["strict", "jitter"] as const).map((timing) => {
    const columns = simulate(timing);
    return {
      timing,
      title: tx.value[timing],
      columns,
      overlap: maxOverlap(columns),
    };
  }),
);

const ticks = computed(() => [0, 1, 2, 3].map((n) => n * state.intervalSec));

function columnName(index: number): string {
  return tx.value.column(String.fromCharCode(65 + index));
}

function pct(sec: number): string {
  return `${(sec / duration.value) * 100}%`;
}

function reloadsShown(column: SimulatedColumn): number[] {
  return column.reloads.filter((s) => s <= shown.value);
}

function waitStyle(wait: { from: number; to: number }) {
  const end = Math.min(wait.to, shown.value);
  return {
    left: pct(wait.from),
    width: `calc(${pct(Math.max(end - wait.from, 0))} + 0.25rem)`,
  };
}

function waitsShown(column: SimulatedColumn) {
  return column.waits.filter((w) => w.from <= shown.value);
}

function label(column: SimulatedColumn): string {
  return countLabel(column.states[shown.value], tx.value.wait);
}

// --- 再生 ---
let frame: number | null = null;
let lastStamp = 0;

function stop(): void {
  state.playing = false;
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
}

function step(stamp: number): void {
  const elapsed = Math.min((stamp - lastStamp) / 1000, MAX_FRAME_SECONDS);
  lastStamp = stamp;
  state.time = Math.min(
    state.time + (elapsed * duration.value) / PLAY_SECONDS,
    duration.value,
  );
  if (state.time >= duration.value) {
    stop();
    return;
  }
  frame = requestAnimationFrame(step);
}

function togglePlay(): void {
  if (state.playing) {
    stop();
    return;
  }
  if (state.time >= duration.value) state.time = 0;
  state.playing = true;
  lastStamp = performance.now();
  frame = requestAnimationFrame(step);
}

function onSlide(event: Event): void {
  stop();
  state.time = Number((event.target as HTMLInputElement).value);
}

/** 条件が変わったら再生を止めて、新しい条件の全期間を表示する */
function showWholePeriod(): void {
  stop();
  state.time = duration.value;
}

function onCondition(
  key: "columnCount" | "intervalSec" | "accountMaxStarts",
  event: Event,
): void {
  state[key] = Number((event.target as HTMLSelectElement).value);
  showWholePeriod();
}

function anotherPattern(): void {
  state.seed = Math.floor(Math.random() * 0x100000000);
  showWholePeriod();
}

onBeforeUnmount(stop);
</script>

<template>
  <div class="arl-demo">
    <section
      v-for="diagram in diagrams"
      :key="diagram.timing"
      class="arl-diagram"
      :aria-label="tx.diagramLabel(diagram.title)"
    >
      <div class="arl-head">
        <h3 class="arl-title">{{ diagram.title }}</h3>
        <p
          class="arl-overlap"
          :class="{ 'arl-overlap-many': diagram.overlap >= 2 }"
          aria-live="polite"
        >
          {{ tx.overlap(diagram.overlap) }}
        </p>
      </div>
      <div
        v-for="(column, index) in diagram.columns"
        :key="index"
        class="arl-row"
      >
        <span class="arl-name">{{ columnName(index) }}</span>
        <span
          class="arl-count"
          :class="{ 'arl-count-wait': column.states[shown].queued }"
          >{{ label(column) }}</span
        >
        <div class="arl-track-wrap">
          <div
            class="arl-track"
            role="img"
            :aria-label="
              tx.summary(columnName(index), column.reloads, column.waits.length)
            "
          >
            <span
              v-for="(wait, w) in waitsShown(column)"
              :key="`w${w}`"
              class="arl-wait"
              :style="waitStyle(wait)"
            />
            <span
              v-for="sec in reloadsShown(column)"
              :key="sec"
              class="arl-dot"
              :style="{ left: pct(sec) }"
            />
            <span class="arl-now" :style="{ left: pct(shown) }" />
          </div>
        </div>
      </div>
      <div class="arl-row arl-axis-row" aria-hidden="true">
        <span class="arl-name" />
        <span class="arl-count" />
        <div class="arl-track-wrap">
          <div class="arl-axis">
            <span
              v-for="tick in ticks"
              :key="tick"
              class="arl-tick"
              :style="{ left: pct(tick) }"
              >{{ tick }}{{ tx.unit }}</span
            >
          </div>
        </div>
      </div>
    </section>

    <ul class="arl-legend">
      <li><span class="arl-dot arl-legend-mark" />{{ tx.legendReload }}</li>
      <li>
        <span class="arl-wait arl-legend-mark arl-legend-wait" />{{
          tx.legendWait
        }}
      </li>
      <li>
        <span class="arl-now arl-legend-mark arl-legend-now" />{{
          tx.legendNow
        }}
      </li>
    </ul>

    <div class="arl-controls" role="group" :aria-label="tx.controls">
      <div class="arl-play">
        <button type="button" class="arl-button" @click="togglePlay">
          {{ state.playing ? tx.pause : tx.play }}
        </button>
        <p class="arl-speed">{{ tx.speed(speedLabel) }}</p>
      </div>
      <div class="arl-slider">
        <label for="arl-time">{{ tx.time }}</label>
        <input
          id="arl-time"
          type="range"
          min="0"
          :max="duration"
          step="1"
          :value="shown"
          :aria-valuetext="tx.timeValue(shown, duration)"
          @input="onSlide"
        />
        <span class="arl-time-value">{{ tx.timeValue(shown, duration) }}</span>
      </div>
    </div>

    <div class="arl-controls" role="group" :aria-label="tx.conditions">
      <label class="arl-field">
        <span>{{ tx.columns }}</span>
        <select
          :value="state.columnCount"
          @change="onCondition('columnCount', $event)"
        >
          <option v-for="n in COLUMN_COUNTS" :key="n" :value="n">
            {{ n }}
          </option>
        </select>
      </label>
      <label class="arl-field">
        <span>{{ tx.interval }}</span>
        <select
          :value="state.intervalSec"
          @change="onCondition('intervalSec', $event)"
        >
          <option v-for="n in INTERVALS" :key="n" :value="n">
            {{ tx.seconds(n) }}
          </option>
        </select>
      </label>
      <label class="arl-field">
        <span>{{ tx.limit }}</span>
        <select
          :value="state.accountMaxStarts"
          :aria-describedby="'arl-limit-note'"
          @change="onCondition('accountMaxStarts', $event)"
        >
          <option v-for="n in MAX_STARTS" :key="n" :value="n">
            {{ tx.times(n) }}
          </option>
        </select>
      </label>
      <button type="button" class="arl-button" @click="anotherPattern">
        {{ tx.another }}
      </button>
      <p id="arl-limit-note" class="arl-note arl-limit-note">
        {{ tx.limitNote }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.arl-demo {
  margin: 1.5rem 0;
  color: var(--vp-c-text-1);
}
.arl-diagram {
  margin-bottom: 1.5rem;
  padding: 0.75rem;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-soft);
}
.arl-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.25rem 1rem;
  margin-bottom: 0.5rem;
}
.arl-title {
  margin: 0;
  padding: 0;
  border: 0;
  font-size: 1.125rem;
  line-height: 1.75rem;
}
.arl-overlap {
  margin: 0;
  font-size: 0.875rem;
  color: var(--vp-c-text-2);
}
.arl-overlap-many {
  color: var(--vp-c-danger-1);
  font-weight: 600;
}
.arl-row {
  display: grid;
  grid-template-columns: 4.5rem 3.25rem minmax(0, 1fr);
  align-items: center;
  column-gap: 0.25rem;
}
.arl-name {
  font-size: 0.875rem;
  white-space: nowrap;
}
.arl-count {
  font-size: 0.875rem;
  font-variant-numeric: tabular-nums;
  color: var(--vp-c-text-2);
}
.arl-count-wait {
  color: var(--vp-c-warning-1);
  font-weight: 600;
}
.arl-track-wrap {
  min-width: 0;
  padding: 0 0.75rem;
}
.arl-track {
  position: relative;
  height: 1.75rem;
}
.arl-track::before {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  border-top: 1px solid var(--vp-c-divider);
}
.arl-dot {
  position: absolute;
  top: 50%;
  width: 0.75rem;
  height: 0.75rem;
  margin: -0.375rem 0 0 -0.375rem;
  border-radius: 50%;
  background: var(--vp-c-brand-1);
  box-shadow: 0 0 0 2px var(--vp-c-bg-soft);
}
.arl-wait {
  position: absolute;
  top: 0.25rem;
  bottom: 0.25rem;
  margin-left: -0.125rem;
  border: 1px solid var(--vp-c-warning-1);
  border-radius: 2px;
  background: repeating-linear-gradient(
    45deg,
    var(--vp-c-warning-soft) 0 3px,
    var(--vp-c-warning-1) 3px 5px
  );
}
.arl-now {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 0;
  border-left: 2px solid var(--vp-c-text-1);
}
.arl-axis {
  position: relative;
  height: 1.25rem;
}
.arl-tick {
  position: absolute;
  top: 0;
  transform: translateX(-50%);
  font-size: 0.75rem;
  color: var(--vp-c-text-2);
  white-space: nowrap;
}
.arl-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1.25rem;
  margin: 0 0 1rem;
  padding: 0;
  list-style: none;
  font-size: 0.875rem;
}
.arl-legend li {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
}
.arl-legend-mark {
  position: static;
  flex: none;
  margin: 0;
}
.arl-legend-wait {
  width: 1.5rem;
  height: 0.875rem;
}
.arl-legend-now {
  height: 1rem;
}
.arl-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 0.75rem 1rem;
  margin-bottom: 0.75rem;
}
.arl-play {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}
.arl-speed,
.arl-note {
  margin: 0;
  font-size: 0.75rem;
  color: var(--vp-c-text-2);
}
.arl-slider {
  display: flex;
  flex: 1 1 14rem;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
  font-size: 0.875rem;
}
.arl-slider input[type="range"] {
  flex: 1 1 auto;
  min-width: 0;
  height: 2.75rem;
  accent-color: var(--vp-c-brand-1);
}
.arl-time-value {
  min-width: 5.5rem;
  font-variant-numeric: tabular-nums;
  color: var(--vp-c-text-2);
}
.arl-field {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  font-size: 0.875rem;
}
.arl-field select {
  min-height: 2.75rem;
  padding: 0 0.5rem;
  font-size: 0.875rem;
  color: var(--vp-c-text-1);
  background: var(--vp-c-bg);
  border: 1px solid var(--vp-c-border);
  border-radius: 6px;
  /* VitePress の既定が appearance を消すので、開閉の山形を CSS で描く（ライト・ダークとも文字色の変数に追従） */
  appearance: none;
  padding-right: 2rem;
  background-image:
    linear-gradient(45deg, transparent 50%, var(--vp-c-text-2) 50%),
    linear-gradient(135deg, var(--vp-c-text-2) 50%, transparent 50%);
  background-position:
    calc(100% - 1.125rem) 50%,
    calc(100% - 0.75rem) 50%;
  background-size: 0.375rem 0.375rem;
  background-repeat: no-repeat;
}
.arl-limit-note {
  flex-basis: 100%;
}
.arl-button {
  min-height: 2.75rem;
  padding: 0 1rem;
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--vp-button-brand-text);
  background: var(--vp-button-brand-bg);
  border: 1px solid var(--vp-button-brand-border);
  border-radius: 6px;
  cursor: pointer;
}
.arl-button:hover {
  background: var(--vp-button-brand-hover-bg);
}
.arl-button:active {
  background: var(--vp-button-brand-active-bg);
}
.arl-button:focus-visible,
.arl-field select:focus-visible,
.arl-slider input:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}
</style>
