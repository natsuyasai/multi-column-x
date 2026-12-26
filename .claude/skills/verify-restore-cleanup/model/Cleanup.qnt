// データフォルダの削除予定（pendingDataDirectoryDeletions）を写したモデル。
//
// 対象コード（対応表は SKILL.md）:
//   src/hooks/useAccountRemoval.ts  confirmRemoval / retryPendingDataDirectoryDeletions
//   src/hooks/useAccountAddition.ts / accountWindowFlows.ts
//                                   beginAdding / commitAdding / deleteUnusedDataDirectory（追加中の保存先）
//   src/hooks/useColumnRemoval.ts   deleteExternalColumnDataOf（外部カラムの削除 → 失敗なら予定へ）
//   src/store/useAppStore.ts        addPendingDataDirectoryDeletion / setPendingDataDirectoryDeletions
//   src/lib/dataDirectoryGuard.ts   isActiveDataDirectory
//   src/hooks/usePendingDataDirectoryCleanup.ts  起動時に 1 回だけ再実行する effect（依存は ready と restoreInProgress）
//
// 抽象化:
//   - フォルダは DIRS の要素。active = 登録中のアカウント・現存する外部カラムが使うフォルダ。
//     フォルダの ID は毎回新しく採番されるので、一度使われなくなったフォルダが再び使われることはない。
//   - 削除の成否は毎回非決定（WebView2 がフォルダを掴んでいれば失敗する）。
//   - 起動時に読んだ予定には、使用中のフォルダが紛れ込んでいてもよい（ガードはこれへの備え）。
//   - 復元（restoreInProgress）は開始と終了だけを写す。
module Cleanup {
  // ---- 壊しの切り替え（MUT_NO_GUARD = false, FIX_MERGE = true が今のコード）----
  // 再実行で使用中ガード（isActiveDataDirectory）を見ない
  const MUT_NO_GUARD: bool
  // 再実行の終わりに、更新時点の一覧から開始時に読んだ分を外し、失敗した分を足す（今のコード）。
  // false は直す前の「失敗した分で一覧を丸ごと置き換える」（壊し）
  const FIX_MERGE: bool
  // 起動時に読んだ予定に、使用中のフォルダが紛れ込んでいる場合を含めるか（D1 のガードはこれへの備え）
  const STRAY: bool
  // アカウント追加と外部サイトカラムの削除（下の ColumnDrop）の操作を含めるか。含めると状態が大きく増え、10 手の verify が終わらないため、
  // 追加に関わる性質は手数を減らした別のモジュールで調べる
  const ADDING: bool
  // 再実行で追加中の保存先を飛ばさない（壊し）
  const MUT_NO_ADDING_GUARD: bool
  // 再実行の終わりに、飛ばした追加中の保存先も一覧から外す（壊し）
  const MUT_DROP_ADDING: bool
  // 外部サイトカラムの削除で、削除予定に載せずに削除を始め、失敗しても載せない（壊し）
  const MUT_DROP_UNRECORDED: bool

  pure val DIRS = Set("d1", "d2", "d3")

  // ディスク上にあるフォルダ / 使用中のフォルダ / ストアの削除予定
  var onDisk: Set[str]
  var active: Set[str]
  var pending: Set[str]
  // 持ち主（アカウント・外部カラム）を消し終えたフォルダ。ディスクに残るなら予定に載っていなければならない
  var released: Set[str]
  // 持ち主の削除が進行中のフォルダ（WebView を破棄し、削除を await している。ストアにはまだ持ち主がいる）
  var removing: Set[str]
  // 再実行の状態: 実行中か / 削除を待つフォルダ / 失敗して残す分 / 開始時に読んだ使用中のフォルダ / 開始時に読んだ予定
  var retryRunning: bool
  var todo: Set[str]
  var remaining: Set[str]
  var activeSnap: Set[str]
  var pendingSnap: Set[str]
  // 起動時の effect
  var ready: bool
  var startupEffectDone: bool
  var restoreInProgress: bool
  // 使用中・追加中のフォルダを削除したか（D1 用）
  var deletedActive: bool
  // 追加中（ログイン済みで未登録）/ 取りやめて削除を await している保存先
  var adding: Set[str]
  var cancelling: Set[str]
  // 持ち主をストアから先に外して、削除を await している外部サイトカラムのフォルダ
  var dropping: Set[str]
  // 開始時に読んだ予定のうち、追加中で飛ばした分
  var keptSnap: Set[str]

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
    adding' = Set(),
    cancelling' = Set(),
    dropping' = Set(),
    keptSnap' = Set(),
  }

  // ---- 持ち主の削除（カラム削除・アカウント削除）----
  action RemoveOwnerStart = {
    nondet d = active.exclude(removing).oneOf()
    all {
      adding' = adding,
      cancelling' = cancelling,
      dropping' = dropping,
      keptSnap' = keptSnap,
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
      adding' = adding,
      cancelling' = cancelling,
      dropping' = dropping,
      keptSnap' = keptSnap,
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

  // ---- アカウント追加 ----
  // beginAddingDataDirectory: 新しいフォルダを作り、同じ同期の中で追加中の印と削除予定への登録をする
  action AddStart = {
    nondet d = DIRS.exclude(onDisk).exclude(active).exclude(released).exclude(pending).oneOf()
    all {
      onDisk' = onDisk.union(Set(d)),
      adding' = adding.union(Set(d)),
      pending' = pending.union(Set(d)),
      active' = active, released' = released, cancelling' = cancelling, dropping' = dropping, keptSnap' = keptSnap,
      removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      activeSnap' = activeSnap, pendingSnap' = pendingSnap, ready' = ready,
      startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive,
    }
  }

  // addAccount → commitAddingDataDirectory（同じ同期の中）
  action AddSubmit = {
    nondet d = adding.oneOf()
    all {
      active' = active.union(Set(d)),
      adding' = adding.exclude(Set(d)),
      pending' = pending.exclude(Set(d)),
      onDisk' = onDisk, released' = released, cancelling' = cancelling, dropping' = dropping, keptSnap' = keptSnap,
      removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      activeSnap' = activeSnap, pendingSnap' = pendingSnap, ready' = ready,
      startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive,
    }
  }

  // deleteUnusedDataDirectory の前半（追加中の印を外して削除を await）
  action AddCancelStart = {
    nondet d = adding.oneOf()
    all {
      adding' = adding.exclude(Set(d)),
      cancelling' = cancelling.union(Set(d)),
      dropping' = dropping,
      released' = released.union(Set(d)),
      onDisk' = onDisk, active' = active, pending' = pending, keptSnap' = keptSnap,
      removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      activeSnap' = activeSnap, pendingSnap' = pendingSnap, ready' = ready,
      startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive,
    }
  }

  // 削除が返る。成功なら予定から外し、失敗なら予定に足す
  action AddCancelFinish = {
    nondet d = cancelling.oneOf()
    nondet ok = Set(true, false).oneOf()
    all {
      cancelling' = cancelling.exclude(Set(d)),
      dropping' = dropping,
      onDisk' = if (ok) onDisk.exclude(Set(d)) else onDisk,
      pending' = if (ok) pending.exclude(Set(d)) else pending.union(Set(d)),
      active' = active, released' = released, adding' = adding, keptSnap' = keptSnap,
      removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      activeSnap' = activeSnap, pendingSnap' = pendingSnap, ready' = ready,
      startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive,
    }
  }

  // useColumnRemoval: 先にストアから外し、削除予定に載せてから、WebView の破棄を待って削除する
  action ColumnDropStart = {
    nondet d = active.exclude(removing).oneOf()
    all {
      active' = active.exclude(Set(d)),
      released' = released.union(Set(d)),
      dropping' = dropping.union(Set(d)),
      pending' = if (MUT_DROP_UNRECORDED) pending else pending.union(Set(d)),
      onDisk' = onDisk, adding' = adding, cancelling' = cancelling, keptSnap' = keptSnap,
      removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      activeSnap' = activeSnap, pendingSnap' = pendingSnap, ready' = ready,
      startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive,
    }
  }

  // 削除が返る。成功なら予定から外し、失敗なら予定に残す（足し直す）
  action ColumnDropFinish = {
    nondet d = dropping.oneOf()
    nondet ok = Set(true, false).oneOf()
    all {
      dropping' = dropping.exclude(Set(d)),
      onDisk' = if (ok) onDisk.exclude(Set(d)) else onDisk,
      pending' =
        if (ok) pending.exclude(Set(d))
        else if (MUT_DROP_UNRECORDED) pending else pending.union(Set(d)),
      active' = active, released' = released, adding' = adding, cancelling' = cancelling,
      keptSnap' = keptSnap, removing' = removing, retryRunning' = retryRunning, todo' = todo,
      remaining' = remaining, activeSnap' = activeSnap, pendingSnap' = pendingSnap,
      ready' = ready, startupEffectDone' = startupEffectDone,
      restoreInProgress' = restoreInProgress, deletedActive' = deletedActive,
    }
  }

  action AddSteps = any {
    all { ADDING, active.exclude(removing) != Set(), ColumnDropStart },
    all { dropping != Set(), ColumnDropFinish },
    all { ADDING, DIRS.exclude(onDisk).exclude(active).exclude(released).exclude(pending) != Set(), AddStart },
    all { adding != Set(), AddSubmit },
    all { adding != Set(), AddCancelStart },
    all { cancelling != Set(), AddCancelFinish },
  }

  // ---- 再実行 ----
  // retryPendingDataDirectoryDeletions は、getState() のあと for ... of の各周で
  // isActiveDataDirectory を見て、使用中でなければ削除を await する。別の操作が割り込めるのは
  // この await の間だけで、使用中で飛ばす周・最後の await のあとの setPendingDataDirectoryDeletions は
  // 同期で続く。そのため「削除を待つフォルダ」だけを todo に持ち、待ちが無くなった手で一覧を書き換える。

  // 再実行の終わりの setPendingDataDirectoryDeletions((current) => [...current から開始時に読んだ分を除く, ...remaining]) が書く一覧
  def finishedPending(rem: Set[str], snap: Set[str], kept: Set[str]): Set[str] = {
    val drop = if (MUT_DROP_ADDING) snap else snap.exclude(kept)
    if (FIX_MERGE) pending.exclude(drop).union(rem) else rem
  }

  // 開始: getState() で予定・アカウント・カラムを読む（設定画面の手動実行、または起動時の effect）
  // restoreAfter: この手の後の restoreInProgress（復元の終了と同じ手で起動時の effect が走る場合に false）
  action startRetry(extraReady: bool, extraDone: bool, restoreAfter: bool): bool = {
    val kept = if (MUT_NO_ADDING_GUARD) Set() else pending.intersect(adding)
    val waits = pending.exclude(kept).filter(d => MUT_NO_GUARD or not(active.contains(d)))
    all {
      keptSnap' = kept,
      adding' = adding,
      cancelling' = cancelling,
      dropping' = dropping,
      not(retryRunning),
      pendingSnap' = pending,
      remaining' = Set(),
      activeSnap' = active,
      todo' = waits,
      // 削除を待つフォルダが無ければ、その場で（同期で）一覧を書き換えて終わる
      retryRunning' = waits != Set(),
      pending' = if (waits == Set()) finishedPending(Set(), pending, kept) else pending,
      ready' = extraReady,
      startupEffectDone' = extraDone,
      onDisk' = onDisk, active' = active, released' = released,
      removing' = removing, restoreInProgress' = restoreAfter, deletedActive' = deletedActive,
    }
  }

  action ManualRetry = startRetry(ready, startupEffectDone, restoreInProgress)

  // 1 件の削除の await が返る。待つフォルダが残っていなければ、続けて同期で一覧を書き換える
  action RetryStep = {
    nondet d = todo.oneOf()
    nondet ok = Set(true, false).oneOf()
    val rem = if (ok) remaining else remaining.union(Set(d))
    val rest = todo.exclude(Set(d))
    all {
      adding' = adding,
      cancelling' = cancelling,
      dropping' = dropping,
      keptSnap' = keptSnap,
      retryRunning,
      todo' = rest,
      onDisk' = if (ok) onDisk.exclude(Set(d)) else onDisk,
      remaining' = rem,
      deletedActive' = (deletedActive or (ok and active.union(adding).contains(d))),
      retryRunning' = rest != Set(),
      pending' = if (rest == Set()) finishedPending(rem, pendingSnap, keptSnap) else pending,
      active' = active, released' = released,
      removing' = removing, activeSnap' = activeSnap, pendingSnap' = pendingSnap, ready' = ready,
      startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
    }
  }

  // ---- 起動時の effect（依存は ready と restoreInProgress。ranRef で 1 回に限る）----
  // effect の本体（ranRef を立てる側）。予定が空か再実行中なら何もしない。restoreAfter はこの手の後の restoreInProgress
  action startupEffect(restoreAfter: bool): bool =
    if (pending == Set() or retryRunning) all {
      ready' = true,
      startupEffectDone' = true,
      restoreInProgress' = restoreAfter,
      retryRunning' = retryRunning, todo' = todo, remaining' = remaining, activeSnap' = activeSnap,
      pendingSnap' = pendingSnap, onDisk' = onDisk, active' = active, pending' = pending,
      released' = released, removing' = removing, deletedActive' = deletedActive,
      adding' = adding, cancelling' = cancelling, dropping' = dropping, keptSnap' = keptSnap,
    } else startRetry(true, true, restoreAfter)

  // ready が true になる。復元中なら ranRef を立てずに return する（復元の終了で再評価される）
  action Ready = all {
    not(ready),
    if (restoreInProgress) all {
      ready' = true,
      startupEffectDone' = false,
      retryRunning' = retryRunning, todo' = todo, remaining' = remaining, activeSnap' = activeSnap,
      pendingSnap' = pendingSnap, onDisk' = onDisk, active' = active, pending' = pending,
      released' = released, removing' = removing, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive, adding' = adding, cancelling' = cancelling, dropping' = dropping, keptSnap' = keptSnap,
    } else startupEffect(false),
  }

  // 復元の開始でも effect は再評価されるが、復元中なので return するだけ（何も変わらない）
  action RestoreBegin = all {
      adding' = adding,
      cancelling' = cancelling,
      dropping' = dropping,
      keptSnap' = keptSnap,
    not(restoreInProgress),
    restoreInProgress' = true,
    onDisk' = onDisk, active' = active, pending' = pending, released' = released,
    removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
    activeSnap' = activeSnap, pendingSnap' = pendingSnap, ready' = ready,
    startupEffectDone' = startupEffectDone, deletedActive' = deletedActive,
  }

  // finishRestore（performRestore の finally）。ready の時点で復元中だった（effect が未実行）なら、
  // restoreInProgress の変化で effect が再評価されて走る。effect の本体は ManualRetry と同じく
  // いつ割り込んでもよい再実行の開始なので、終了と同じ手にまとめても D1・D2 で調べる順序は減らない
  action RestoreFinish = all {
    restoreInProgress,
    if (ready and not(startupEffectDone)) startupEffect(false)
    else RestoreFinishOnly,
  }

  // 復元の終了だけ（effect は走らない）
  action RestoreFinishOnly = all {
      adding' = adding,
      cancelling' = cancelling,
      dropping' = dropping,
      keptSnap' = keptSnap,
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
    Ready,
    RestoreBegin,
    RestoreFinish,
    AddSteps,
  }

  // 壊し: effect の依存が ready だけ（直す前のコード）。復元が終わっても effect は再評価されない
  action stepReadyOnlyDeps = any {
    all { active.exclude(removing) != Set(), RemoveOwnerStart },
    all { removing != Set(), RemoveOwnerFinish },
    ManualRetry,
    all { todo != Set(), RetryStep },
    Ready,
    RestoreBegin,
    all { restoreInProgress, RestoreFinishOnly },
    AddSteps,
  }

  // ---- 性質 ----
  // D1: 使用中・追加中のフォルダを削除しない
  val D1_NeverDeleteActive = not(deletedActive)

  // D2: 再実行も持ち主の削除も進行中でないとき、持ち主を消したのにディスクに残るフォルダは必ず予定に載っている
  val D2_NoLostPending =
    (not(retryRunning) and removing == Set() and dropping == Set()) implies
      released.intersect(onDisk).subseteq(pending)

  // D4: 追加中の保存先は、いつアプリを終了しても回収できるよう削除予定に載っている
  val D4_AddingRecorded = adding.subseteq(pending)

  // D3: 起動の準備ができ、復元中でなければ、起動時の削除の effect は済んでいる
  val D3_StartupCleanupRuns = (ready and not(restoreInProgress)) implies startupEffectDone
}

// 今のコード（予定に使用中のフォルダが紛れ込む場合を含む / 含まない）
module current {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = true, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false).*
}
module currentNoStray {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false).*
}
// 壊し: 使用中ガードを外す
module mutNoGuard {
  import Cleanup(MUT_NO_GUARD = true, FIX_MERGE = true, STRAY = true, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false).*
}
// 壊し: 再実行の終わりに、失敗した分で一覧を丸ごと置き換える（直す前のコード）
module mutReplaceAll {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = false, STRAY = false, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false).*
}
// 今のコードに、アカウント追加の操作を含めたもの
module adding {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = true, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false).*
}
module addingNoStray {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false).*
}
// 壊し: 外部サイトカラムの削除を削除予定に載せない
module mutDropUnrecorded {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = true).*
}
// 壊し: 再実行が追加中の保存先を飛ばさない
module mutNoAddingGuard {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = true, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false).*
}
// 壊し: 再実行の終わりに、飛ばした追加中の保存先も一覧から外す
module mutDropAdding {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = true, MUT_DROP_UNRECORDED = false).*
}
