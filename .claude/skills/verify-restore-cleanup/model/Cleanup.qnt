// データフォルダの削除予定（pendingDataDirectoryDeletions）を写したモデル。
//
// 対象コード（対応表は SKILL.md）:
//   src/hooks/useAccountRemoval.ts  confirmRemoval / retryPendingDataDirectoryDeletions
//   src/hooks/useColumnRemoval.ts   deleteExternalColumnDataOf（外部カラムの削除 → 失敗なら予定へ）
//   src/store/useAppStore.ts        addPendingDataDirectoryDeletion / setPendingDataDirectoryDeletions
//   src/lib/dataDirectoryGuard.ts   isActiveDataDirectory
//   src/hooks/usePendingDataDirectoryCleanup.ts  起動時に 1 回だけ再実行する effect
//
// 抽象化:
//   - フォルダは DIRS の要素。active = 登録中のアカウント・現存する外部カラムが使うフォルダ。
//     フォルダの ID は毎回新しく採番されるので、一度使われなくなったフォルダが再び使われることはない。
//   - 削除の成否は毎回非決定（WebView2 がフォルダを掴んでいれば失敗する）。
//   - 起動時に読んだ予定には、使用中のフォルダが紛れ込んでいてもよい（ガードはこれへの備え）。
//   - 復元（restoreInProgress）は開始と終了だけを写す。
module Cleanup {
  // ---- 壊しの切り替え（すべて false が今のコード）----
  // 再実行で使用中ガード（isActiveDataDirectory）を見ない
  const MUT_NO_GUARD: bool
  // 修正案: 再実行の終わりに一覧を丸ごと置き換えず、処理した分だけを外す
  const FIX_MERGE: bool
  // 起動時に読んだ予定に、使用中のフォルダが紛れ込んでいる場合を含めるか（D1 のガードはこれへの備え）
  const STRAY: bool

  pure val DIRS = Set("d1", "d2", "d3")

  // ディスク上にあるフォルダ / 使用中のフォルダ / ストアの削除予定
  var onDisk: Set[str]
  var active: Set[str]
  var pending: Set[str]
  // 持ち主（アカウント・外部カラム）を消し終えたフォルダ。ディスクに残るなら予定に載っていなければならない
  var released: Set[str]
  // 持ち主の削除が進行中のフォルダ（WebView を破棄し、削除を await している。ストアにはまだ持ち主がいる）
  var removing: Set[str]
  // 再実行の状態: 実行中か / 未処理 / 失敗して残す分 / 開始時に読んだ使用中のフォルダ / 開始時に読んだ予定
  var retryRunning: bool
  var todo: Set[str]
  var remaining: Set[str]
  var activeSnap: Set[str]
  var pendingSnap: Set[str]
  // 起動時の effect
  var ready: bool
  var startupEffectDone: bool
  var restoreInProgress: bool
  // 使用中のフォルダを削除したか（D1 用）
  var deletedActive: bool

  action init = all {
    nondet a = DIRS.powerset().oneOf()
    nondet orphans = DIRS.exclude(a).powerset().oneOf()
    // 前回の起動から残ったフォルダは予定に載っている。予定には使用中のフォルダが紛れ込みうる
    nondet strayPick = a.powerset().oneOf()
    val stray = if (STRAY) strayPick else Set()
    all {
      active' = a,
      onDisk' = a.union(orphans),
      pending' = orphans.union(stray),
      released' = orphans,
    },
    removing' = Set(),
    retryRunning' = false,
    todo' = Set(),
    remaining' = Set(),
    activeSnap' = Set(),
    pendingSnap' = Set(),
    ready' = false,
    startupEffectDone' = false,
    restoreInProgress' = false,
    deletedActive' = false,
  }

  // ---- 持ち主の削除（カラム削除・アカウント削除）----
  action RemoveOwnerStart = {
    nondet d = active.exclude(removing).oneOf()
    all {
      removing' = removing.union(Set(d)),
      onDisk' = onDisk, active' = active, pending' = pending, released' = released,
      retryRunning' = retryRunning, todo' = todo, remaining' = remaining, activeSnap' = activeSnap,
      pendingSnap' = pendingSnap, ready' = ready, startupEffectDone' = startupEffectDone,
      restoreInProgress' = restoreInProgress, deletedActive' = deletedActive,
    }
  }

  // 削除の await が返る。失敗なら addPendingDataDirectoryDeletion、続けて同期的に持ち主をストアから消す
  action RemoveOwnerFinish = {
    nondet d = removing.oneOf()
    nondet ok = Set(true, false).oneOf()
    all {
      removing' = removing.exclude(Set(d)),
      active' = active.exclude(Set(d)),
      released' = released.union(Set(d)),
      onDisk' = if (ok) onDisk.exclude(Set(d)) else onDisk,
      pending' = if (ok) pending else pending.union(Set(d)),
      retryRunning' = retryRunning, todo' = todo, remaining' = remaining, activeSnap' = activeSnap,
      pendingSnap' = pendingSnap, ready' = ready, startupEffectDone' = startupEffectDone,
      restoreInProgress' = restoreInProgress, deletedActive' = deletedActive,
    }
  }

  // ---- 再実行 ----
  // getState() で予定・アカウント・カラムを読んで始める（設定画面の手動実行、または起動時の effect）
  action startRetry(extraReady: bool, extraDone: bool): bool = all {
    not(retryRunning),
    retryRunning' = true,
    todo' = pending,
    pendingSnap' = pending,
    remaining' = Set(),
    activeSnap' = active,
    ready' = extraReady,
    startupEffectDone' = extraDone,
    onDisk' = onDisk, active' = active, pending' = pending, released' = released,
    removing' = removing, restoreInProgress' = restoreInProgress, deletedActive' = deletedActive,
  }

  action ManualRetry = startRetry(ready, startupEffectDone)

  // 1 件を処理する（for ... of の 1 周。削除は await）
  action RetryStep = {
    nondet d = todo.oneOf()
    nondet ok = Set(true, false).oneOf()
    val guarded = not(MUT_NO_GUARD) and activeSnap.contains(d)
    all {
      retryRunning,
      todo' = todo.exclude(Set(d)),
      if (guarded) all {
        onDisk' = onDisk, remaining' = remaining, deletedActive' = deletedActive,
      } else all {
        onDisk' = if (ok) onDisk.exclude(Set(d)) else onDisk,
        remaining' = if (ok) remaining else remaining.union(Set(d)),
        deletedActive' = (deletedActive or (ok and active.contains(d))),
      },
      retryRunning' = retryRunning, active' = active, pending' = pending, released' = released,
      removing' = removing, activeSnap' = activeSnap, pendingSnap' = pendingSnap, ready' = ready,
      startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
    }
  }

  // setPendingDataDirectoryDeletions(remaining)
  action RetryFinish = all {
    retryRunning,
    todo == Set(),
    retryRunning' = false,
    pending' = if (FIX_MERGE) pending.exclude(pendingSnap).union(remaining) else remaining,
    onDisk' = onDisk, active' = active, released' = released, removing' = removing, todo' = todo,
    remaining' = remaining, activeSnap' = activeSnap, pendingSnap' = pendingSnap, ready' = ready,
    startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
    deletedActive' = deletedActive,
  }

  // ---- 起動時の effect（依存は ready だけ。ready が true になった 1 回だけ走る）----
  action Ready = all {
    not(ready),
    if (restoreInProgress) all {
      // 復元中は ranRef を立てずに return する。effect は再実行されない
      ready' = true,
      startupEffectDone' = false,
      retryRunning' = retryRunning, todo' = todo, remaining' = remaining, activeSnap' = activeSnap,
      pendingSnap' = pendingSnap, onDisk' = onDisk, active' = active, pending' = pending,
      released' = released, removing' = removing, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive,
    } else if (pending == Set() or retryRunning) all {
      ready' = true,
      startupEffectDone' = true,
      retryRunning' = retryRunning, todo' = todo, remaining' = remaining, activeSnap' = activeSnap,
      pendingSnap' = pendingSnap, onDisk' = onDisk, active' = active, pending' = pending,
      released' = released, removing' = removing, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive,
    } else startRetry(true, true),
  }

  action RestoreBegin = all {
    not(restoreInProgress),
    restoreInProgress' = true,
    onDisk' = onDisk, active' = active, pending' = pending, released' = released,
    removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
    activeSnap' = activeSnap, pendingSnap' = pendingSnap, ready' = ready,
    startupEffectDone' = startupEffectDone, deletedActive' = deletedActive,
  }

  action RestoreFinish = all {
    restoreInProgress,
    restoreInProgress' = false,
    onDisk' = onDisk, active' = active, pending' = pending, released' = released,
    removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
    activeSnap' = activeSnap, pendingSnap' = pendingSnap, ready' = ready,
    startupEffectDone' = startupEffectDone, deletedActive' = deletedActive,
  }

  action step = any {
    all { active.exclude(removing) != Set(), RemoveOwnerStart },
    all { removing != Set(), RemoveOwnerFinish },
    ManualRetry,
    all { todo != Set(), RetryStep },
    RetryFinish,
    Ready,
    RestoreBegin,
    RestoreFinish,
  }

  // ---- 性質 ----
  // D1: 使用中のフォルダを削除しない
  val D1_NeverDeleteActive = not(deletedActive)

  // D2: 再実行も持ち主の削除も進行中でないとき、持ち主を消したのにディスクに残るフォルダは必ず予定に載っている
  val D2_NoLostPending =
    (not(retryRunning) and removing == Set()) implies
      released.intersect(onDisk).subseteq(pending)

  // D3: 起動の準備ができ、復元中でなければ、起動時の削除の effect は済んでいる
  val D3_StartupCleanupRuns = (ready and not(restoreInProgress)) implies startupEffectDone
}

// 今のコード（予定に使用中のフォルダが紛れ込む場合を含む / 含まない）
module current { import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = false, STRAY = true).* }
module currentNoStray { import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = false, STRAY = false).* }
// 壊し: 使用中ガードを外す
module mutNoGuard { import Cleanup(MUT_NO_GUARD = true, FIX_MERGE = false, STRAY = true).* }
// 修正案: 再実行の終わりに、処理した分だけを外す
module fixMerge { import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false).* }
