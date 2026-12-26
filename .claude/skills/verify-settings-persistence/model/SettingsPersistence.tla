------------------------- MODULE SettingsPersistence -------------------------
(* settings.json の永続化のモデル。                                          *)
(* 1 アクション = 実コードで「途中で強制終了されうる」単位。                 *)
(* 対応表と前提は ../SKILL.md を参照。                                       *)
EXTENDS Naturals

CONSTANTS
  MaxUserSaves,         \* フロントの save_settings の回数（saveChain で直列）
  MaxExtSaves,          \* extensions::store::save の回数
  MaxBoundsSaves,       \* save_window_bounds の回数
  MaxPopupSaves,        \* ポップアップの位置とサイズの記憶の回数
  MaxKills,             \* 強制終了の回数
  MaxExits,             \* 通常の終了（RunEvent::Exit）の回数
  MaxCorrupt,           \* settings.json が外的要因で壊れる回数
  MutUnlockedChange,    \* 壊し: appSettings の読み取りと変更を SAVE_LOCK の外で行う
  MutSkipValidCheck,    \* 壊し: main の正常性を確かめずに prev へコピー
  MutDirectWrite,       \* 壊し: tmp + rename をやめて main へ直接書く
  MutNoPrevRestore,     \* 壊し: 復旧で prev を使わない
  MutPluginExitSave     \* 壊し: 終了時にストアプラグインが main へ直接書く

Writers == {"user", "ext", "bounds", "popup"}

(* appSettings キー = user（ユーザーの設定）と bounds（ウィンドウ位置）、   *)
(* browserExtensions キー = ext、popupWindowBounds キー = popup。           *)
(* 値は「何回目の変更か」。0 は既定値。                                      *)
Defaults == [user |-> 0, ext |-> 0, bounds |-> 0, popup |-> 0]

Absent == [k |-> "absent", c |-> Defaults]
Broken == [k |-> "broken", c |-> Defaults]
Ok(content) == [k |-> "ok", c |-> content]

VARIABLES
  phase,        \* "running" | "exiting" | "down" | "recovering"
  mem,          \* プラグインのストア（メモリ）
  main,         \* settings.json
  prev,         \* settings.json.prev
  lock,         \* SAVE_LOCK の保持者
  pc,           \* 各書き手の次のステップ
  snap,         \* 各書き手が書こうとしている内容（store.entries()）
  got,          \* save_window_bounds が store.get で読んだ値
  rpc,          \* 復旧、または終了処理の次のステップ
  count,        \* 各書き手の開始回数と、通常の終了の回数（"exit"）
  kills,
  corrupted,
  hurt,         \* 外的破損がまだ直っていない
  userAccepted, \* save_settings がストアへ反映した最新のユーザー設定
  lastDisk,     \* 最後に書き込みが完了した main
  oldDisk,      \* その 1 つ前
  bootOk        \* 直近の起動で期待どおりの設定が読めた

vars == <<phase, mem, main, prev, lock, pc, snap, got, rpc, count, kills,
          corrupted, hurt, userAccepted, lastDisk, oldDisk, bootOk>>

Limit(w) == CASE w = "user"   -> MaxUserSaves
              [] w = "ext"    -> MaxExtSaves
              [] w = "bounds" -> MaxBoundsSaves
              [] w = "popup"  -> MaxPopupSaves

Init ==
  /\ phase = "running"
  /\ mem = Defaults
  /\ main = Absent
  /\ prev = Absent
  /\ lock = "free"
  /\ pc = [w \in Writers |-> "idle"]
  /\ snap = [w \in Writers |-> Defaults]
  /\ got = Defaults
  /\ rpc = "none"
  /\ count = [w \in Writers \cup {"exit"} |-> 0]
  /\ kills = 0
  /\ corrupted = 0
  /\ hurt = FALSE
  /\ userAccepted = 0
  /\ lastDisk = Absent
  /\ oldDisk = Absent
  /\ bootOk = TRUE

CanStart(w) == phase = "running" /\ pc[w] = "idle" /\ count[w] < Limit(w)

Step(w, to) == pc' = [pc EXCEPT ![w] = to]

(* ------------------------------ 書き手 ----------------------------------- *)

\* appSettings を変える書き手（user と bounds）は、読み取りと変更を SAVE_LOCK の内側で行う
\* （settings_file.rs change_and_save_store の change）
AppSettingsWriters == {"user", "bounds"}
FirstChange(w) == IF w = "user" THEN "set" ELSE "get"
AfterChange == IF MutUnlockedChange THEN "lock" ELSE "entries"

AppSettingsStart(w) ==
  /\ w \in AppSettingsWriters /\ CanStart(w)
  /\ count' = [count EXCEPT ![w] = @ + 1]
  /\ Step(w, IF MutUnlockedChange THEN FirstChange(w) ELSE "lock")
  /\ UNCHANGED <<phase, mem, main, prev, lock, snap, got, rpc, kills, corrupted,
                 hurt, userAccepted, lastDisk, oldDisk, bootOk>>

\* settings.rs save_settings: change の中の store.set("appSettings", ...)
UserStoreSet ==
  /\ phase = "running" /\ pc["user"] = "set"
  /\ mem' = [mem EXCEPT !.user = count["user"]]
  /\ userAccepted' = count["user"]
  /\ Step("user", AfterChange)
  /\ UNCHANGED <<phase, main, prev, lock, snap, got, rpc, count, kills,
                 corrupted, hurt, lastDisk, oldDisk, bootOk>>

\* extensions/store.rs save: store.set("browserExtensions", ...)
ExtStoreSet ==
  /\ CanStart("ext")
  /\ mem' = [mem EXCEPT !.ext = count["ext"] + 1]
  /\ count' = [count EXCEPT !["ext"] = @ + 1]
  /\ Step("ext", "lock")
  /\ UNCHANGED <<phase, main, prev, lock, snap, got, rpc, kills, corrupted,
                 hurt, userAccepted, lastDisk, oldDisk, bootOk>>

\* webview/popup_bounds.rs record: store.set("popupWindowBounds", ...)
\* appSettings を読まない（トップレベルの別キーだけを書く）
PopupStoreSet ==
  /\ CanStart("popup")
  /\ mem' = [mem EXCEPT !.popup = count["popup"] + 1]
  /\ count' = [count EXCEPT !["popup"] = @ + 1]
  /\ Step("popup", "lock")
  /\ UNCHANGED <<phase, main, prev, lock, snap, got, rpc, kills, corrupted,
                 hurt, userAccepted, lastDisk, oldDisk, bootOk>>

\* lib.rs save_window_bounds: change の中の store.get("appSettings")
BoundsStoreGet ==
  /\ phase = "running" /\ pc["bounds"] = "get"
  /\ got' = mem
  /\ Step("bounds", "set")
  /\ UNCHANGED <<phase, mem, main, prev, lock, snap, rpc, count, kills,
                 corrupted, hurt, userAccepted, lastDisk, oldDisk, bootOk>>

\* lib.rs save_window_bounds: change の中の merge_window_bounds + store.set("appSettings")
\* appSettings キーを丸ごと置き換える（browserExtensions は別キー）
BoundsStoreSet ==
  /\ phase = "running" /\ pc["bounds"] = "set"
  /\ mem' = [mem EXCEPT !.user = got.user, !.bounds = count["bounds"]]
  /\ got' = Defaults
  /\ Step("bounds", AfterChange)
  /\ UNCHANGED <<phase, main, prev, lock, snap, rpc, count, kills, corrupted,
                 hurt, userAccepted, lastDisk, oldDisk, bootOk>>

\* settings_file.rs change_then_save: SAVE_LOCK.lock()
Lock(w) ==
  /\ phase = "running" /\ pc[w] = "lock" /\ lock = "free"
  /\ lock' = w
  /\ Step(w, IF w \in AppSettingsWriters /\ ~MutUnlockedChange
             THEN FirstChange(w) ELSE "entries")
  /\ UNCHANGED <<phase, mem, main, prev, snap, got, rpc, count, kills,
                 corrupted, hurt, userAccepted, lastDisk, oldDisk, bootOk>>

\* settings_file.rs write_store: store.entries() + to_vec_pretty
\* SAVE_LOCK を保持したまま写しを取る
Entries(w) ==
  /\ phase = "running" /\ pc[w] = "entries"
  /\ snap' = [snap EXCEPT ![w] = mem]
  /\ Step(w, "check")
  /\ UNCHANGED <<phase, mem, main, prev, lock, got, rpc, count, kills,
                 corrupted, hurt, userAccepted, lastDisk, oldDisk, bootOk>>

\* write_settings_atomically: fs::read(main) + is_valid_settings_bytes
CheckMain(w) ==
  /\ phase = "running" /\ pc[w] = "check"
  /\ Step(w, IF main.k = "ok" \/ (MutSkipValidCheck /\ main.k = "broken")
             THEN "copyTruncate" ELSE "writeTmp")
  /\ UNCHANGED <<phase, mem, main, prev, lock, snap, got, rpc, count, kills,
                 corrupted, hurt, userAccepted, lastDisk, oldDisk, bootOk>>

\* write_settings_atomically: fs::copy(main, prev) は先に宛先を切り詰める
CopyPrevTruncate(w) ==
  /\ phase = "running" /\ pc[w] = "copyTruncate"
  /\ prev' = Broken
  /\ Step(w, "copyFinish")
  /\ UNCHANGED <<phase, mem, main, lock, snap, got, rpc, count, kills,
                 corrupted, hurt, userAccepted, lastDisk, oldDisk, bootOk>>

CopyPrevFinish(w) ==
  /\ phase = "running" /\ pc[w] = "copyFinish"
  /\ prev' = main
  /\ Step(w, "writeTmp")
  /\ UNCHANGED <<phase, mem, main, lock, snap, got, rpc, count, kills,
                 corrupted, hurt, userAccepted, lastDisk, oldDisk, bootOk>>

\* atomic_write_with: File::create(tmp) + write_all + sync_all
\* tmp は誰も読まないので内容は snap のまま持つ
WriteTmp(w) ==
  /\ phase = "running" /\ pc[w] = "writeTmp"
  /\ Step(w, IF MutDirectWrite THEN "directTruncate" ELSE "rename")
  /\ UNCHANGED <<phase, mem, main, prev, lock, snap, got, rpc, count, kills,
                 corrupted, hurt, userAccepted, lastDisk, oldDisk, bootOk>>

Commit(w) ==
  /\ main' = Ok(snap[w])
  /\ lastDisk' = Ok(snap[w])
  /\ oldDisk' = lastDisk
  /\ hurt' = FALSE
  /\ lock' = "free"
  /\ snap' = [snap EXCEPT ![w] = Defaults]
  /\ Step(w, "idle")
  /\ UNCHANGED <<phase, mem, prev, got, rpc, count, kills, corrupted,
                 userAccepted, bootOk>>

\* atomic_write_with: fs::rename(tmp, main)
Rename(w) == phase = "running" /\ pc[w] = "rename" /\ Commit(w)

\* MutDirectWrite のときだけ到達する
DirectTruncate(w) ==
  /\ phase = "running" /\ pc[w] = "directTruncate"
  /\ main' = Broken
  /\ Step(w, "directFinish")
  /\ UNCHANGED <<phase, mem, prev, lock, snap, got, rpc, count, kills,
                 corrupted, hurt, userAccepted, lastDisk, oldDisk, bootOk>>

DirectFinish(w) == phase = "running" /\ pc[w] = "directFinish" /\ Commit(w)

(* ------------------------------ 終了と障害 ------------------------------- *)

\* プロセスが無くなる。メモリと SAVE_LOCK は失われ、ファイルは残る
ProcessGone ==
  /\ phase' = "down"
  /\ mem' = Defaults
  /\ lock' = "free"
  /\ pc' = [w \in Writers |-> "idle"]
  /\ snap' = [w \in Writers |-> Defaults]
  /\ got' = Defaults
  /\ rpc' = "none"

\* 通常の終了（RunEvent::Exit）。プラグインは登録済みのストアの save() を呼ぶが、
\* lib.rs settings_store_builder の serialize が必ず Err を返すため、何も書かずに終わる
Exit ==
  /\ phase = "running" /\ count["exit"] < MaxExits
  /\ count' = [count EXCEPT !["exit"] = @ + 1]
  /\ IF MutPluginExitSave
     THEN /\ phase' = "exiting"
          /\ rpc' = "exitTruncate"
          /\ UNCHANGED <<mem, lock, pc, snap, got>>
     ELSE ProcessGone
  /\ UNCHANGED <<main, prev, kills, corrupted, hurt, userAccepted, lastDisk,
                 oldDisk, bootOk>>

\* MutPluginExitSave のときだけ到達する。プラグインの Store::save は fs::write で、
\* SAVE_LOCK も prev も tmp も使わない
ExitTruncate ==
  /\ phase = "exiting" /\ rpc = "exitTruncate"
  /\ main' = Broken
  /\ rpc' = "exitFinish"
  /\ UNCHANGED <<phase, mem, prev, lock, pc, snap, got, count, kills,
                 corrupted, hurt, userAccepted, lastDisk, oldDisk, bootOk>>

ExitFinish ==
  /\ phase = "exiting" /\ rpc = "exitFinish"
  /\ main' = Ok(mem)
  /\ lastDisk' = Ok(mem)
  /\ oldDisk' = lastDisk
  /\ hurt' = FALSE
  /\ ProcessGone
  /\ UNCHANGED <<prev, count, kills, corrupted, userAccepted, bootOk>>

\* プロセスの強制終了
Kill ==
  /\ phase # "down" /\ kills < MaxKills
  /\ kills' = kills + 1
  /\ ProcessGone
  /\ UNCHANGED <<main, prev, count, corrupted, hurt, userAccepted, lastDisk,
                 oldDisk, bootOk>>

\* 外的要因による main の破損。前提: prev が無事で、保存の最中ではない
Corrupt ==
  /\ corrupted < MaxCorrupt /\ phase \notin {"recovering", "exiting"}
  /\ lock = "free" /\ main.k = "ok" /\ prev.k = "ok"
  /\ main' = Broken
  /\ hurt' = TRUE
  /\ corrupted' = corrupted + 1
  /\ UNCHANGED <<phase, mem, prev, lock, pc, snap, got, rpc, count, kills,
                 userAccepted, lastDisk, oldDisk, bootOk>>

(* ------------------------------ 起動と復旧 ------------------------------- *)

Start ==
  /\ phase = "down"
  /\ phase' = "recovering"
  /\ rpc' = "inspect"
  /\ UNCHANGED <<mem, main, prev, lock, pc, snap, got, count, kills,
                 corrupted, hurt, userAccepted, lastDisk, oldDisk, bootOk>>

\* recover_settings_file: main と prev の検査（壊れた main の退避は別ファイル）
Inspect ==
  /\ phase = "recovering" /\ rpc = "inspect"
  /\ rpc' = IF main.k = "broken" /\ prev.k = "ok" /\ ~MutNoPrevRestore
            THEN "restoreTruncate" ELSE "build"
  /\ UNCHANGED <<phase, mem, main, prev, lock, pc, snap, got, count, kills,
                 corrupted, hurt, userAccepted, lastDisk, oldDisk, bootOk>>

\* recover_settings_file: fs::copy(prev, main)
RestoreTruncate ==
  /\ phase = "recovering" /\ rpc = "restoreTruncate"
  /\ main' = Broken
  /\ rpc' = "restoreFinish"
  /\ UNCHANGED <<phase, mem, prev, lock, pc, snap, got, count, kills,
                 corrupted, hurt, userAccepted, lastDisk, oldDisk, bootOk>>

RestoreFinish ==
  /\ phase = "recovering" /\ rpc = "restoreFinish"
  /\ main' = prev
  /\ rpc' = "build"
  /\ UNCHANGED <<phase, mem, prev, lock, pc, snap, got, count, kills,
                 corrupted, hurt, userAccepted, lastDisk, oldDisk, bootOk>>

Loaded == IF main.k = "ok" THEN main.c ELSE Defaults

\* 一度でも保存が完了していれば、最後の保存が読める。
\* 外的破損のあとは 1 世代前までを許す。
Acceptable ==
  \/ lastDisk.k = "absent"
  \/ /\ main.k = "ok"
     /\ IF hurt THEN main \in {lastDisk, oldDisk} ELSE main = lastDisk

\* lib.rs setup のストア生成 + load_settings
BuildStore ==
  /\ phase = "recovering" /\ rpc = "build"
  /\ phase' = "running"
  /\ rpc' = "none"
  /\ mem' = Loaded
  /\ userAccepted' = Loaded.user
  /\ bootOk' = Acceptable
  /\ hurt' = FALSE
  /\ lastDisk' = IF main.k = "ok" THEN main ELSE lastDisk
  /\ oldDisk' = IF main.k = "ok" /\ main # lastDisk THEN main ELSE oldDisk
  /\ UNCHANGED <<main, prev, lock, pc, snap, got, count, kills, corrupted>>

Next ==
  \/ \E w \in AppSettingsWriters : AppSettingsStart(w)
  \/ UserStoreSet
  \/ ExtStoreSet
  \/ PopupStoreSet
  \/ BoundsStoreGet
  \/ BoundsStoreSet
  \/ \E w \in Writers :
       \/ Lock(w)
       \/ Entries(w)
       \/ CheckMain(w)
       \/ CopyPrevTruncate(w)
       \/ CopyPrevFinish(w)
       \/ WriteTmp(w)
       \/ Rename(w)
       \/ DirectTruncate(w)
       \/ DirectFinish(w)
  \/ Exit
  \/ ExitTruncate
  \/ ExitFinish
  \/ Kill
  \/ Corrupt
  \/ Start
  \/ Inspect
  \/ RestoreTruncate
  \/ RestoreFinish
  \/ BuildStore

Spec == Init /\ [][Next]_vars

(* ------------------------------ 性質 ------------------------------------- *)

\* P1: 起動時に、保存済みの設定が初期化されず読める
BootKeepsSettings == bootOk

\* P2: 強制終了だけでは settings.json は壊れない
KillNeverBreaksMain == main.k = "broken" => hurt

\* P3: 保存がすべて終わったら、ディスクはストアと一致する
NoStaleDisk ==
  (phase = "running" /\ ~hurt /\ \A w \in Writers : pc[w] = "idle")
    => IF main.k = "ok" THEN main.c = mem ELSE mem = Defaults

\* P4: ストアへ反映されたユーザー設定は、他の書き手に巻き戻されない
UserSaveKept == phase = "running" => mem.user = userAccepted
=============================================================================
