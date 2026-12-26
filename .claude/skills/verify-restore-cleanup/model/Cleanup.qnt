// データフォルダの削除予定（pendingDataDirectoryDeletions）を写したモデル。
//
// 対象コード（対応表は SKILL.md）:
//   src/hooks/useAccountRemoval.ts  confirmRemoval / retryPendingDataDirectoryDeletions
//   src/hooks/useAccountAddition.ts / accountWindowFlows.ts
//                                   beginAdding / commitAdding / deleteUnusedDataDirectory（追加中の保存先）
//   src/hooks/useColumnRemoval.ts   deleteExternalColumnDataOf（外部カラムの削除 → 失敗なら予定へ）
//   src/store/useAppStore.ts        addPendingDataDirectoryDeletion / setPendingDataDirectoryDeletions
//   src/store/leftoverDataDirectories.ts  前回までの起動から残っているフォルダの記録
//   src/lib/dataDirectoryGuard.ts   isActiveDataDirectory
//   src/hooks/usePendingDataDirectoryCleanup.ts  起動時に 1 回だけ再実行する effect（依存は ready と restoreInProgress）
//
// 抽象化:
//   - フォルダは DIRS の要素。active = 登録中のアカウント・現存する外部カラムが使うフォルダ。
//     フォルダの ID は毎回新しく採番されるので、一度使われなくなったフォルダが再び使われることはない。
//   - 削除の成否は毎回非決定（WebView2 がフォルダを掴んでいれば失敗する）。
//   - 起動時に読んだ予定には、使用中のフォルダが紛れ込んでいてもよい（ガードはこれへの備え）。
//   - 次の起動は init が表す。前の起動の WebKit は終わっているので、前回の残り（leftover）は作り直されない。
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

  // Linux: 削除に成功しても、終了処理中の WebKit がフォルダを作り直しうる（DELETED_DIR_MAY_REAPPEAR）
  const REAPPEAR: bool
  // 作り直されうるのに、持ち主の削除が成功したら予定から外す・載せない（壊し。直す前のコード）
  const MUT_FORGET_ON_DELETE: bool
  // 作り直されうるのに、この起動で手放したフォルダも再実行で消せたら予定から外す（壊し）
  const MUT_FORGET_ON_RETRY: bool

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
  // 再実行で消せたが作り直されうるので残す分も含む
  var keptSnap: Set[str]
  // 前回の起動から残っているフォルダ（leftoverDataDirectories.ts）。この起動の WebView は使っていない
  var leftover: Set[str]
  // この起動で手放したフォルダ。REAPPEAR なら、消した後にディスクへ現れうる
  var gone: Set[str]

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
      leftover' = orphans,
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
    gone' = Set(),
  }

  // 削除に成功したら、予定から外してよい（載せなくてよい）か。Rust の戻り値（作り直されうるか）で決まる
  val forgetOnDelete = not(REAPPEAR) or MUT_FORGET_ON_DELETE

  // ---- 終了処理中の WebKit が、消したフォルダを作り直す。いつ起きるか・何度起きるかは決められない ----
  action Reappear = {
    nondet d = gone.exclude(onDisk).oneOf()
    all {
      onDisk' = onDisk.union(Set(d)),
      active' = active, pending' = pending, released' = released, adding' = adding,
      cancelling' = cancelling, dropping' = dropping, keptSnap' = keptSnap, leftover' = leftover, gone' = gone,
      removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      activeSnap' = activeSnap, pendingSnap' = pendingSnap, ready' = ready,
      startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive,
    }
  }

  // ---- 持ち主の削除（カラム削除・アカウント削除）----
  action RemoveOwnerStart = {
    nondet d = active.exclude(removing).oneOf()
    all {
      adding' = adding,
      cancelling' = cancelling,
      dropping' = dropping,
      keptSnap' = keptSnap, leftover' = leftover, gone' = gone,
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
      keptSnap' = keptSnap, leftover' = leftover, gone' = gone.union(Set(d)),
      removing' = removing.exclude(Set(d)),
      active' = active.exclude(Set(d)),
      released' = released.union(Set(d)),
      onDisk' = if (ok) onDisk.exclude(Set(d)) else onDisk,
      pending' = if (ok and forgetOnDelete) pending else pending.union(Set(d)),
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
      active' = active, released' = released, cancelling' = cancelling, dropping' = dropping, keptSnap' = keptSnap, leftover' = leftover, gone' = gone,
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
      onDisk' = onDisk, released' = released, cancelling' = cancelling, dropping' = dropping, keptSnap' = keptSnap, leftover' = leftover, gone' = gone,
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
      onDisk' = onDisk, active' = active, pending' = pending, keptSnap' = keptSnap, leftover' = leftover, gone' = gone.union(Set(d)),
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
      pending' = if (ok and forgetOnDelete) pending.exclude(Set(d)) else pending.union(Set(d)),
      active' = active, released' = released, adding' = adding, keptSnap' = keptSnap, leftover' = leftover, gone' = gone,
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
      onDisk' = onDisk, adding' = adding, cancelling' = cancelling, keptSnap' = keptSnap, leftover' = leftover, gone' = gone.union(Set(d)),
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
        if (ok and forgetOnDelete) pending.exclude(Set(d))
        else if (MUT_DROP_UNRECORDED) pending else pending.union(Set(d)),
      active' = active, released' = released, adding' = adding, cancelling' = cancelling,
      keptSnap' = keptSnap, leftover' = leftover, gone' = gone, removing' = removing, retryRunning' = retryRunning, todo' = todo,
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
      // 使用中で飛ばした分は、前回の残りの印を消す（takeLeftoverDataDirectory）
      leftover' = if (MUT_NO_GUARD) leftover else leftover.exclude(pending.exclude(kept).intersect(active)),
      gone' = gone,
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
    // 消せても、この起動で手放したフォルダは作り直されうるので予定に残す
    val keep = ok and REAPPEAR and not(MUT_FORGET_ON_RETRY) and not(leftover.contains(d))
    val kept = if (keep) keptSnap.union(Set(d)) else keptSnap
    all {
      adding' = adding,
      cancelling' = cancelling,
      dropping' = dropping,
      keptSnap' = kept,
      leftover' = if (ok) leftover.exclude(Set(d)) else leftover,
      gone' = gone,
      retryRunning,
      todo' = rest,
      onDisk' = if (ok) onDisk.exclude(Set(d)) else onDisk,
      remaining' = rem,
      deletedActive' = (deletedActive or (ok and active.union(adding).contains(d))),
      retryRunning' = rest != Set(),
      pending' = if (rest == Set()) finishedPending(rem, pendingSnap, kept) else pending,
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
      adding' = adding, cancelling' = cancelling, dropping' = dropping, keptSnap' = keptSnap, leftover' = leftover, gone' = gone,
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
      deletedActive' = deletedActive, adding' = adding, cancelling' = cancelling, dropping' = dropping, keptSnap' = keptSnap, leftover' = leftover, gone' = gone,
    } else startupEffect(false),
  }

  // 復元の開始でも effect は再評価されるが、復元中なので return するだけ（何も変わらない）
  action RestoreBegin = all {
      adding' = adding,
      cancelling' = cancelling,
      dropping' = dropping,
      keptSnap' = keptSnap, leftover' = leftover, gone' = gone,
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
      keptSnap' = keptSnap, leftover' = leftover, gone' = gone,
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
    all { REAPPEAR, gone.exclude(onDisk) != Set(), Reappear },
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
    all { REAPPEAR, gone.exclude(onDisk) != Set(), Reappear },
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
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false).*
}
module currentNoStray {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false).*
}
// 壊し: 使用中ガードを外す
module mutNoGuard {
  import Cleanup(MUT_NO_GUARD = true, FIX_MERGE = true, STRAY = true, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false).*
}
// 壊し: 再実行の終わりに、失敗した分で一覧を丸ごと置き換える（直す前のコード）
module mutReplaceAll {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = false, STRAY = false, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false).*
}
// 今のコードに、アカウント追加の操作を含めたもの
module adding {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = true, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false).*
}
module addingNoStray {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false).*
}
// 壊し: 外部サイトカラムの削除を削除予定に載せない
module mutDropUnrecorded {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = true,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false).*
}
// 壊し: 再実行が追加中の保存先を飛ばさない
module mutNoAddingGuard {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = true, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false).*
}
// 壊し: 再実行の終わりに、飛ばした追加中の保存先も一覧から外す
module mutDropAdding {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = true, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false).*
}
// Linux（削除したフォルダが作り直されうる）。予定に使用中のフォルダが紛れ込む場合を含む / 含まない / 追加の操作も含む
module reappear {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = true, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = true, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false).*
}
// 同（紛れ込みなし）
module reappearNoStray {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = true, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false).*
}
// 同（紛れ込みなし、追加・外部カラムの操作を含む）
module reappearAdding {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = true, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false).*
}
// 壊し: 削除に成功したら予定に残さない（直す前のコード）
module mutForgetOnDelete {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = true, MUT_FORGET_ON_DELETE = true, MUT_FORGET_ON_RETRY = false).*
}
// 壊し: 再実行で消せたら、この起動で手放したフォルダも予定から外す
module mutForgetOnRetry {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = true, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = true).*
}
