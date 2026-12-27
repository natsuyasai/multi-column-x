// データフォルダの削除予定（pendingDataDirectoryDeletions）を写したモデル。
//
// 対象コード（対応表は SKILL.md）:
//   src/hooks/useAccountRemoval.ts  confirmRemoval / retryPendingDataDirectoryDeletions
//   src/hooks/useAccountAddition.ts / accountWindowFlows.ts
//                                   beginAdding / commitAdding / deleteUnusedDataDirectory（追加中の保存先）
//   src/hooks/useColumnRemoval.ts   deleteExternalData（外部カラムの削除 → 失敗なら予定へ）
//                                   reauthOnDesktop（新しい保存先は AddStart 等、古い保存先は ReauthSwitch）
//   src/store/useAppStore.ts        addPendingDataDirectoryDeletion / setPendingDataDirectoryDeletions /
//                                   loadPreset（withoutRestoredColumnDirectories）
//   src/store/leftoverDataDirectories.ts  前回までの起動から残っているフォルダの記録
//   src/lib/dataDirectoryGuard.ts   isActiveDataDirectory
//   src/services/backup.ts          performRestore（復元で使われなくなった外部カラム → deleteOrphanedExternalData）
//   src-tauri/src/commands/webview/external_deletion.rs  使うことを知らせた後の削除の取りやめ
//   src-tauri/src/commands/webview/external_leftovers.rs  設定に記録の無い残りを起動時に見つける
//   src/hooks/usePendingDataDirectoryCleanup.ts  起動時に 1 回だけ再実行する effect（依存は ready と restoreInProgress）
//
// 抽象化:
//   - フォルダは DIRS の要素。active = 登録中のアカウント・現存する外部カラムが使うフォルダ。
//     新しいフォルダの ID は毎回採番される。一度手放したフォルダが再び使われるのは、プリセットの読み込みで
//     外部カラムが戻るとき（ColumnRestore。REVIVE のシナリオだけに含める）。
//   - 削除の成否は毎回非決定（WebView2 がフォルダを掴んでいれば失敗する）。
//   - 起動時に読んだ予定には、使用中のフォルダが紛れ込んでいてもよい（ガードはこれへの備え）。
//   - 次の起動は init が表す。前の起動の WebKit は終わっているので、前回の残り（leftover）は作り直されない。
//   - 復元（restoreInProgress）は開始と終了だけを写す。
module Cleanup {
  // ---- 壊しの切り替え（MUT_NO_GUARD = false, FIX_MERGE = true が今のコード）----
  // 再実行で使用中ガード（isActiveDataDirectory）を見ない
  const MUT_NO_GUARD: bool
  // 再実行が、消せた 1 件ごとに、その時点の一覧からその 1 件だけを外す（今のコード）。
  // false は直す前の「最後に、失敗した分で一覧を丸ごと置き換える」（壊し）
  const FIX_MERGE: bool
  // 起動時に読んだ予定に、使用中のフォルダが紛れ込んでいる場合を含めるか（D1 のガードはこれへの備え）
  const STRAY: bool
  // アカウント追加と外部サイトカラムの削除（下の ColumnDrop）の操作を含めるか。含めると状態が大きく増え、10 手の verify が終わらないため、
  // 追加に関わる性質は手数を減らした別のモジュールで調べる
  const ADDING: bool
  // 再実行で追加中の保存先を飛ばさない（壊し）
  const MUT_NO_ADDING_GUARD: bool
  // 再実行が、飛ばした追加中の保存先も一覧から外す（壊し）
  const MUT_DROP_ADDING: bool
  // 外部サイトカラムの削除で、削除予定に載せずに削除を始め、失敗しても載せない（壊し）
  const MUT_DROP_UNRECORDED: bool

  // Linux: 削除に成功しても、終了処理中の WebKit がフォルダを作り直しうる（DELETED_DIR_MAY_REAPPEAR）
  const REAPPEAR: bool
  // 作り直されうるのに、持ち主の削除が成功したら予定から外す・載せない（壊し。直す前のコード）
  const MUT_FORGET_ON_DELETE: bool
  // 作り直されうるのに、この起動で手放したフォルダも再実行で消せたら予定から外す（壊し）
  const MUT_FORGET_ON_RETRY: bool

  // プリセットの読み込みで外部カラムが戻る操作（ColumnRestore）を含めるか
  const REVIVE: bool
  // 戻った外部カラムのフォルダを予定から外さない（壊し。直す前のコード）
  const MUT_KEEP_REVIVED: bool
  // 戻った外部カラムのフォルダの「前回の残り」の印を消さない（壊し）
  const MUT_KEEP_LEFTOVER: bool

  // 復元での置き換え・設定に記録の無い残りの掃除・外部カラムの追加の途中を含めるか
  const SWEEP: bool
  // 復元で使われなくなったフォルダを消さない（壊し。直す前のコード）
  const MUT_KEEP_REPLACED: bool
  // 掃除の候補を、起動時ではなく掃除の時点のディスクから決める（壊し）
  const MUT_LATE_SCAN: bool

  // 戻った外部カラムの、進行中の削除を取りやめない（壊し。直す前のコード）
  const MUT_NO_KEEP: bool
  // 再認証での切り替えや、カラムを閉じた設定を、まだ保存できていない場合を含めるか
  const UNSAVED: bool
  // 切り替えを保存できていなくても、古い保存先を消す（壊し。直す前のコード）
  const MUT_IGNORE_UNSAVED: bool
  // 閉じたカラムを外した設定の保存を確かめずに、フォルダを消す（壊し。直す前のコード）
  const MUT_DROP_UNSAVED: bool
  // 保存できていない間も、再実行で消す（壊し）
  const MUT_RETRY_UNSAVED: bool

  pure val DIRS = Set("d1", "d2", "d3")

  // ディスク上にあるフォルダ / 使用中のフォルダ / ストアの削除予定
  var onDisk: Set[str]
  var active: Set[str]
  var pending: Set[str]
  // 持ち主（アカウント・外部カラム）を消し終えたフォルダ。ディスクに残るなら予定に載っていなければならない
  var released: Set[str]
  // 持ち主の削除が進行中のフォルダ（WebView を破棄し、削除を await している。ストアにはまだ持ち主がいる）
  var removing: Set[str]
  // 再実行の状態: 実行中か / 削除を待つフォルダ / 失敗した分（FIX_MERGE = false の壊しだけが使う）
  var retryRunning: bool
  var todo: Set[str]
  var remaining: Set[str]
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
  // 前回の起動から残っているフォルダ（leftoverDataDirectories.ts）。この起動の WebView は使っていない
  var leftover: Set[str]
  // この起動で手放したフォルダ。REAPPEAR なら、消した後にディスクへ現れうる
  var gone: Set[str]

  // 起動時（setup）に見つけた、どの設定からも参照されず、削除予定にも無いフォルダ（external_leftovers.rs）
  var found: Set[str]
  // 作ったが、まだカラムとしてストアに入っていないフォルダ（useColumnAddition の await の間）
  var creating: Set[str]

  // 再認証やカラムを閉じる操作で手放したが、まだ保存できず、ディスクの設定が指している保存先 / それを消したか（D7 用）
  var diskRef: Set[str]
  var deletedReferenced: bool

  action init = all {
    nondet a = DIRS.powerset().oneOf()
    nondet orphans = DIRS.exclude(a).powerset().oneOf()
    // 前回の起動から残ったフォルダは予定に載っている。予定には使用中のフォルダが紛れ込みうる
    nondet strayPick = a.powerset().oneOf()
    val stray = if (STRAY) strayPick else Set()
    // 以前の版の復元などで、予定に載らずに残ったもの
    nondet unlistedPick = orphans.powerset().oneOf()
    val unlisted = if (SWEEP) unlistedPick else Set()
    all {
      found' = unlisted,
      creating' = Set(),
      active' = a,
      onDisk' = a.union(orphans),
      pending' = orphans.exclude(unlisted).union(stray),
      released' = orphans,
      leftover' = orphans.exclude(unlisted),
    },
    removing' = Set(),
    retryRunning' = false,
    todo' = Set(),
    remaining' = Set(),
    ready' = false,
    startupEffectDone' = false,
    restoreInProgress' = false,
    deletedActive' = false,
    diskRef' = Set(),
    deletedReferenced' = false,
    adding' = Set(),
    cancelling' = Set(),
    dropping' = Set(),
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
      found' = found, creating' = creating, cancelling' = cancelling, dropping' = dropping, leftover' = leftover, gone' = gone,
      removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      ready' = ready,
      startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive, diskRef' = diskRef, deletedReferenced' = deletedReferenced,
    }
  }

  // ---- 持ち主の削除（カラム削除・アカウント削除）----
  action RemoveOwnerStart = {
    nondet d = active.exclude(removing).oneOf()
    all {
      adding' = adding,
      found' = found, creating' = creating, cancelling' = cancelling,
      dropping' = dropping,
      leftover' = leftover, gone' = gone,
      removing' = removing.union(Set(d)),
      onDisk' = onDisk, active' = active, pending' = pending, released' = released,
      retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      ready' = ready, startupEffectDone' = startupEffectDone,
      restoreInProgress' = restoreInProgress, deletedActive' = deletedActive, diskRef' = diskRef, deletedReferenced' = deletedReferenced,
    }
  }

  // 削除の await が返る。失敗なら addPendingDataDirectoryDeletion、続けて同期的に持ち主をストアから消す
  action RemoveOwnerFinish = {
    nondet d = removing.oneOf()
    nondet ok = Set(true, false).oneOf()
    all {
      adding' = adding,
      found' = found, creating' = creating, cancelling' = cancelling,
      dropping' = dropping,
      leftover' = leftover, gone' = gone.union(Set(d)),
      removing' = removing.exclude(Set(d)),
      active' = active.exclude(Set(d)),
      released' = released.union(Set(d)),
      onDisk' = if (ok) onDisk.exclude(Set(d)) else onDisk,
      pending' = if (ok and forgetOnDelete) pending else pending.union(Set(d)),
      retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      ready' = ready, startupEffectDone' = startupEffectDone,
      restoreInProgress' = restoreInProgress, deletedActive' = deletedActive, diskRef' = diskRef, deletedReferenced' = deletedReferenced,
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
      active' = active, released' = released, found' = found, creating' = creating, cancelling' = cancelling, dropping' = dropping, leftover' = leftover, gone' = gone,
      removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      ready' = ready,
      startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive, diskRef' = diskRef, deletedReferenced' = deletedReferenced,
    }
  }

  // addAccount → commitAddingDataDirectory（同じ同期の中）
  action AddSubmit = {
    nondet d = adding.exclude(diskRef).oneOf()
    all {
      active' = active.union(Set(d)),
      adding' = adding.exclude(Set(d)),
      pending' = pending.exclude(Set(d)),
      onDisk' = onDisk, released' = released, found' = found, creating' = creating, cancelling' = cancelling, dropping' = dropping, leftover' = leftover, gone' = gone,
      removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      ready' = ready,
      startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive, diskRef' = diskRef, deletedReferenced' = deletedReferenced,
    }
  }

  // deleteUnusedDataDirectory の前半（追加中の印を外して削除を await）。切り替えを保存できていない再認証の
  // 古い保存先は消さず、印と予定を残す（isSwitchSaved）
  def cancellable = if (MUT_IGNORE_UNSAVED) adding else adding.exclude(diskRef)
  action AddCancelStart = {
    nondet d = cancellable.oneOf()
    all {
      adding' = adding.exclude(Set(d)),
      found' = found, creating' = creating, cancelling' = cancelling.union(Set(d)),
      dropping' = dropping,
      released' = released.union(Set(d)),
      onDisk' = onDisk, active' = active, pending' = pending, leftover' = leftover, gone' = gone.union(Set(d)),
      removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      ready' = ready,
      startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive, diskRef' = diskRef, deletedReferenced' = deletedReferenced,
    }
  }

  // 削除が返る。成功なら予定から外し、失敗なら予定に足す
  action AddCancelFinish = {
    nondet d = cancelling.oneOf()
    nondet ok = Set(true, false).oneOf()
    all {
      found' = found, creating' = creating, cancelling' = cancelling.exclude(Set(d)),
      dropping' = dropping,
      onDisk' = if (ok) onDisk.exclude(Set(d)) else onDisk,
      pending' = if (ok and forgetOnDelete) pending.exclude(Set(d)) else pending.union(Set(d)),
      active' = active, released' = released, adding' = adding, leftover' = leftover, gone' = gone,
      removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      ready' = ready,
      startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive, diskRef' = diskRef, deletedReferenced' = (deletedReferenced or (ok and diskRef.contains(d))),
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
      onDisk' = onDisk, adding' = adding, found' = found, creating' = creating, cancelling' = cancelling, leftover' = leftover, gone' = gone.union(Set(d)),
      removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      ready' = ready,
      startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive, diskRef' = if (UNSAVED) diskRef.union(Set(d)) else diskRef, deletedReferenced' = deletedReferenced,
    }
  }

  // 削除が返る。成功なら予定から外し、失敗なら予定に残す（足し直す）。
  // 保存できていなければ消さずに終える（ensureSettingsSaved。失敗と同じく、フォルダも予定も残る）
  action ColumnDropFinish = {
    nondet d = dropping.oneOf()
    nondet deletes = Set(true, false).oneOf()
    val ok = deletes and (not(UNSAVED) or MUT_DROP_UNSAVED or not(diskRef.contains(d)))
    all {
      dropping' = dropping.exclude(Set(d)),
      onDisk' = if (ok) onDisk.exclude(Set(d)) else onDisk,
      pending' =
        if (ok and forgetOnDelete) pending.exclude(Set(d))
        else if (MUT_DROP_UNRECORDED) pending else pending.union(Set(d)),
      active' = active, released' = released, adding' = adding, found' = found, creating' = creating, cancelling' = cancelling,
      leftover' = leftover, gone' = gone, removing' = removing, retryRunning' = retryRunning, todo' = todo,
      remaining' = remaining,
      ready' = ready, startupEffectDone' = startupEffectDone,
      restoreInProgress' = restoreInProgress, deletedActive' = (deletedActive or (ok and active.contains(d))), diskRef' = diskRef, deletedReferenced' = (deletedReferenced or (UNSAVED and ok and diskRef.contains(d))),
    }
  }

  // loadPreset / applyRestoredSettings: 手放した外部カラムが同じフォルダのまま戻り、同じ同期の中で予定と
  // 「前回の残り」の印から外れる。削除を待っているフォルダも戻りうる。使うことを Rust に知らせるので
  // （keepExternalColumnData）、進行中の削除は取りやめになり、結果が返っても予定を変えない。
  // 取りやめた削除は dropping / todo から除いて表す
  def restorable = released.exclude(cancelling)
    // 起動時の候補は、どのプリセットからも参照されていない
    .exclude(found)
  action ColumnRestore = {
    nondet d = restorable.oneOf()
    all {
      active' = active.union(Set(d)),
      released' = released.exclude(Set(d)),
      onDisk' = onDisk.union(Set(d)),
      pending' = if (MUT_KEEP_REVIVED) pending else pending.exclude(Set(d)),
      leftover' = if (MUT_KEEP_LEFTOVER) leftover else leftover.exclude(Set(d)),
      gone' = gone.exclude(Set(d)),
      adding' = adding, found' = found, creating' = creating, cancelling' = cancelling, dropping' = if (MUT_NO_KEEP) dropping else dropping.exclude(Set(d)),
      removing' = removing, retryRunning' = (retryRunning and todo.exclude(Set(d)) != Set()), todo' = todo.exclude(Set(d)), remaining' = remaining,
      ready' = ready,
      startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive, diskRef' = diskRef, deletedReferenced' = deletedReferenced,
    }
  }

  // reauthOnDesktop の切り替え（同じ同期の中）: 新しい保存先を登録し、古い保存先を「途中で使っている」印つきで
  // 予定に載せる。この後の削除は AddCancelStart / AddCancelFinish と同じ（deleteUnusedDataDirectory）
  action ReauthSwitch = {
    nondet fresh = adding.exclude(diskRef).oneOf()
    nondet old = active.exclude(removing).oneOf()
    nondet saved = Set(true, false).oneOf()
    all {
      active' = active.exclude(Set(old)).union(Set(fresh)),
      adding' = adding.exclude(Set(fresh)).union(Set(old)),
      pending' = pending.exclude(Set(fresh)).union(Set(old)),
      onDisk' = onDisk, released' = released, found' = found, creating' = creating, cancelling' = cancelling, dropping' = dropping, leftover' = leftover, gone' = gone,
      removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      ready' = ready,
      startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive, diskRef' = if (UNSAVED and not(saved)) diskRef.union(Set(old)) else diskRef, deletedReferenced' = deletedReferenced,
    }
  }

  // 後の保存が成功し、ディスクの設定も新しい保存先を指す
  action SaveLater = all {
    diskRef' = Set(), deletedReferenced' = deletedReferenced,
    onDisk' = onDisk, active' = active, pending' = pending, released' = released, adding' = adding,
    found' = found, creating' = creating, cancelling' = cancelling, dropping' = dropping, leftover' = leftover, gone' = gone,
    removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
    ready' = ready, startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
    deletedActive' = deletedActive,
  }

  // useColumnAddition: get_external_column_data_directory がフォルダを作ってから、addColumn までに await がある
  action ColumnAddStart = {
    nondet d = DIRS.exclude(onDisk).exclude(active).exclude(released).exclude(pending).oneOf()
    all {
      onDisk' = onDisk.union(Set(d)), creating' = creating.union(Set(d)), found' = found,
      active' = active, pending' = pending, released' = released, adding' = adding,
      cancelling' = cancelling, dropping' = dropping, leftover' = leftover, gone' = gone,
      removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      ready' = ready, startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive, diskRef' = diskRef, deletedReferenced' = deletedReferenced,
    }
  }
  action ColumnAddFinish = {
    nondet d = creating.oneOf()
    all {
      creating' = creating.exclude(Set(d)), active' = active.union(Set(d)), found' = found,
      onDisk' = onDisk, pending' = pending, released' = released, adding' = adding,
      cancelling' = cancelling, dropping' = dropping, leftover' = leftover, gone' = gone,
      removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      ready' = ready, startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive, diskRef' = diskRef, deletedReferenced' = deletedReferenced,
    }
  }

  // performRestore: 配置とプリセットが置き換わり、以前の外部カラムがどこからも参照されなくなる。
  // コードは復元の完了後に deleteOrphanedExternalData で消す。モデルは復元中に消し終えることも許す（広い側）
  action RestoreReplace = {
    nondet d = active.exclude(removing).oneOf()
    all {
      active' = active.exclude(Set(d)), released' = released.union(Set(d)), gone' = gone.union(Set(d)),
      dropping' = if (MUT_KEEP_REPLACED) dropping else dropping.union(Set(d)),
      found' = found, creating' = creating, onDisk' = onDisk, pending' = pending, adding' = adding,
      cancelling' = cancelling, leftover' = leftover,
      removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      ready' = ready, startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive, diskRef' = diskRef, deletedReferenced' = deletedReferenced,
    }
  }

  action AddSteps = any {
    all { SWEEP, DIRS.exclude(onDisk).exclude(active).exclude(released).exclude(pending) != Set(), ColumnAddStart },
    all { creating != Set(), ColumnAddFinish },
    all { SWEEP, restoreInProgress, active.exclude(removing) != Set(), RestoreReplace },
    all { REVIVE, restorable != Set(), ColumnRestore },
    all { adding.exclude(diskRef) != Set(), active.exclude(removing) != Set(), ReauthSwitch },
    all { diskRef != Set(), SaveLater },
    all { ADDING, active.exclude(removing) != Set(), ColumnDropStart },
    all { dropping != Set(), ColumnDropFinish },
    all { ADDING, DIRS.exclude(onDisk).exclude(active).exclude(released).exclude(pending) != Set(), AddStart },
    all { adding.exclude(diskRef) != Set(), AddSubmit },
    all { cancellable != Set(), AddCancelStart },
    all { cancelling != Set(), AddCancelFinish },
  }

  // ---- 再実行 ----
  // retryPendingDataDirectoryDeletions は、開始時に読んだ予定を 1 件ずつ判定し、使用中・追加中でなければ削除を
  // await する。別の操作が割り込めるのはこの await の間だけ。コードは自分の番で判定するが、モデルは開始時に
  // まとめて判定し、「削除を待つフォルダ」を todo に持つ。

  // 開始: getState() で予定を読む（設定画面の手動実行、または起動時の effect）。
  // 追加中は飛ばして予定に残し、使用中は飛ばしてその場で予定から外す
  // restoreAfter: この手の後の restoreInProgress（復元の終了と同じ手で起動時の effect が走る場合に false）
  action startRetry(pend: Set[str], left: Set[str], rest: Set[str], extraReady: bool, extraDone: bool, restoreAfter: bool): bool = {
    val kept = if (MUT_NO_ADDING_GUARD) Set() else pend.intersect(adding)
    val skipped = if (MUT_NO_GUARD) Set() else pend.exclude(kept).intersect(active)
    val waits = pend.exclude(kept).exclude(skipped)
    val dropped = if (MUT_DROP_ADDING) skipped.union(kept) else skipped
    all {
      not(retryRunning),
      // 使用中で飛ばした分は、前回の残りの印を消す（takeLeftoverDataDirectory）
      leftover' = left.exclude(skipped),
      gone' = gone,
      adding' = adding,
      found' = rest, creating' = creating, cancelling' = cancelling,
      dropping' = dropping,
      remaining' = Set(),
      todo' = waits,
      retryRunning' = waits != Set(),
      pending' = if (not(FIX_MERGE) and waits == Set()) Set() else pend.exclude(dropped),
      ready' = extraReady,
      startupEffectDone' = extraDone,
      onDisk' = onDisk, active' = active, released' = released,
      removing' = removing, restoreInProgress' = restoreAfter, deletedActive' = deletedActive, diskRef' = diskRef, deletedReferenced' = deletedReferenced,
    }
  }

  action ManualRetry = startRetry(pending, leftover, found, ready, startupEffectDone, restoreInProgress)

  // 1 件の削除の await が返る。消せたら、その 1 件だけをその場で予定から外す
  action RetryStep = {
    nondet d = todo.oneOf()
    nondet deletes = Set(true, false).oneOf()
    // 保存できていない変更が 1 つでもあれば消さない（1 件ごとに確かめる）
    val ok = deletes and (not(UNSAVED) or MUT_RETRY_UNSAVED or diskRef == Set())
    val rem = if (ok) remaining else remaining.union(Set(d))
    val rest = todo.exclude(Set(d))
    // 消せても、この起動で手放したフォルダは作り直されうるので予定に残す
    val keep = REAPPEAR and not(MUT_FORGET_ON_RETRY) and not(leftover.contains(d))
    all {
      retryRunning,
      adding' = adding,
      found' = found, creating' = creating, cancelling' = cancelling,
      dropping' = dropping,
      leftover' = if (ok) leftover.exclude(Set(d)) else leftover,
      gone' = gone,
      todo' = rest,
      onDisk' = if (ok) onDisk.exclude(Set(d)) else onDisk,
      remaining' = rem,
      deletedActive' = (deletedActive or (ok and active.union(adding).union(creating).contains(d))),
      diskRef' = diskRef, deletedReferenced' = (deletedReferenced or (UNSAVED and ok and diskRef.contains(d))),
      retryRunning' = rest != Set(),
      pending' =
        if (not(FIX_MERGE)) (if (rest == Set()) rem else pending)
        else if (ok and not(keep)) pending.exclude(Set(d)) else pending,
      active' = active, released' = released,
      removing' = removing, ready' = ready,
      startupEffectDone' = startupEffectDone, restoreInProgress' = restoreInProgress,
    }
  }

  // ---- 起動時の effect（依存は ready と restoreInProgress。ranRef で 1 回に限る）----
  // effect の本体（ranRef を立てる側）。予定が空か再実行中なら何もしない。restoreAfter はこの手の後の restoreInProgress
  // 先に、起動時に見つけた候補のうち今も使っていないものを、前回の残りとして予定に載せる
  def swept =
    if (MUT_LATE_SCAN) onDisk.exclude(active).exclude(adding).exclude(pending).exclude(dropping).exclude(cancelling)
    else found.exclude(active)
  action startupEffect(restoreAfter: bool): bool =
    if (pending.union(swept) == Set() or retryRunning) all {
      ready' = true,
      startupEffectDone' = true,
      restoreInProgress' = restoreAfter,
      retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      onDisk' = onDisk, active' = active, pending' = pending.union(swept),
      released' = released, removing' = removing, deletedActive' = deletedActive, diskRef' = diskRef, deletedReferenced' = deletedReferenced,
      adding' = adding, found' = Set(), creating' = creating, cancelling' = cancelling, dropping' = dropping, leftover' = leftover.union(swept), gone' = gone,
    } else startRetry(pending.union(swept), leftover.union(swept), Set(), true, true, restoreAfter)

  // ready が true になる。復元中なら ranRef を立てずに return する（復元の終了で再評価される）
  action Ready = all {
    not(ready),
    if (restoreInProgress) all {
      ready' = true,
      startupEffectDone' = false,
      retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
      onDisk' = onDisk, active' = active, pending' = pending,
      released' = released, removing' = removing, restoreInProgress' = restoreInProgress,
      deletedActive' = deletedActive, diskRef' = diskRef, deletedReferenced' = deletedReferenced, adding' = adding, found' = found, creating' = creating, cancelling' = cancelling, dropping' = dropping, leftover' = leftover, gone' = gone,
    } else startupEffect(false),
  }

  // 復元の開始でも effect は再評価されるが、復元中なので return するだけ（何も変わらない）
  action RestoreBegin = all {
      adding' = adding,
      found' = found, creating' = creating, cancelling' = cancelling,
      dropping' = dropping,
      leftover' = leftover, gone' = gone,
    not(restoreInProgress),
    restoreInProgress' = true,
    onDisk' = onDisk, active' = active, pending' = pending, released' = released,
    removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
    ready' = ready,
    startupEffectDone' = startupEffectDone, deletedActive' = deletedActive, diskRef' = diskRef, deletedReferenced' = deletedReferenced,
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
      found' = found, creating' = creating, cancelling' = cancelling,
      dropping' = dropping,
      leftover' = leftover, gone' = gone,
    restoreInProgress' = false,
    onDisk' = onDisk, active' = active, pending' = pending, released' = released,
    removing' = removing, retryRunning' = retryRunning, todo' = todo, remaining' = remaining,
    ready' = ready,
    startupEffectDone' = startupEffectDone, deletedActive' = deletedActive, diskRef' = diskRef, deletedReferenced' = deletedReferenced,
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

  // D6: 起動時の掃除が済んだ後は、以前の版が記録せずに残したものや、復元で使われなくなったものも含めて、
  // 使わないフォルダは消えているか、削除予定に載っている
  val D6_NothingLeftBehind =
    (startupEffectDone and not(retryRunning) and removing == Set() and dropping == Set()) implies
      released.intersect(onDisk).subseteq(pending)

  // D5: 使用中のフォルダは削除予定に載っていない（紛れ込みなしのとき）。載っていると、プリセットに参照だけを
  // 残して使用中でなくなった後の起動で、ログイン情報ごと消える
  val D5_ActiveNotPending = active.intersect(pending) == Set()

  // D7: ディスクの設定がまだ指している保存先を消さない。消すと、次の起動でログインが失われる
  val D7_NeverDeleteReferenced = not(deletedReferenced)

  // D3: 起動の準備ができ、復元中でなければ、起動時の削除の effect は済んでいる
  val D3_StartupCleanupRuns = (ready and not(restoreInProgress)) implies startupEffectDone
}

// 今のコード（予定に使用中のフォルダが紛れ込む場合を含む / 含まない）
module current {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = true, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
module currentNoStray {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 壊し: 使用中ガードを外す
module mutNoGuard {
  import Cleanup(MUT_NO_GUARD = true, FIX_MERGE = true, STRAY = true, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 壊し: 再実行の終わりに、失敗した分で一覧を丸ごと置き換える（直す前のコード）
module mutReplaceAll {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = false, STRAY = false, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 今のコードに、アカウント追加の操作を含めたもの
module adding {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = true, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
module addingNoStray {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 壊し: 外部サイトカラムの削除を削除予定に載せない
module mutDropUnrecorded {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = true,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 壊し: 再実行が追加中の保存先を飛ばさない
module mutNoAddingGuard {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = true, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 壊し: 再実行の終わりに、飛ばした追加中の保存先も一覧から外す
module mutDropAdding {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = true, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// Linux（削除したフォルダが作り直されうる）。予定に使用中のフォルダが紛れ込む場合を含む / 含まない / 追加の操作も含む
module reappear {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = true, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = true, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 同（紛れ込みなし）
module reappearNoStray {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = true, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 同（紛れ込みなし、追加・外部カラムの操作を含む）
module reappearAdding {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = true, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 壊し: 削除に成功したら予定に残さない（直す前のコード）
module mutForgetOnDelete {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = true, MUT_FORGET_ON_DELETE = true, MUT_FORGET_ON_RETRY = false,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 壊し: 再実行で消せたら、この起動で手放したフォルダも予定から外す
module mutForgetOnRetry {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = true, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = true,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// プリセットで外部カラムが戻る操作を含む（Linux、紛れ込みなし、追加・再認証・外部カラムの操作を含む）
module revive {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = true, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = true, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 壊し: 戻った外部カラムのフォルダを削除予定から外さない（直す前のコード）
module mutKeepRevived {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = true, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = true, MUT_KEEP_REVIVED = true, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 壊し: 戻った外部カラムのフォルダを「前回の残り」のままにする
module mutKeepLeftover {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = true, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = true, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = true,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 復元での置き換えと、記録の無い残りの掃除を含む（Linux、プリセットでの復活を含む）
module sweep {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = true, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = true, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = true, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 壊し: 復元で使われなくなったフォルダを消さない（直す前のコード）
module mutKeepReplaced {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = true, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = true, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = true, MUT_KEEP_REPLACED = true, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 壊し: 掃除の候補を、掃除の時点のディスクから決める
module mutLateScan {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = false,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = true, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = true, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = true, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = true,
    MUT_NO_KEEP = false, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 壊し: 戻った外部カラムの、進行中の削除を取りやめない（直す前のコード）
module mutNoKeep {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = true, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = true, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = true, UNSAVED = false, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 再認証での切り替えを保存できない場合を含む
module unsaved {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = true, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 壊し: 切り替えを保存できていなくても、古い保存先を消す（直す前のコード）
module mutIgnoreUnsaved {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = true, MUT_IGNORE_UNSAVED = true,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = false).*
}
// 壊し: 閉じたカラムを外した設定の保存を確かめずに消す（直す前のコード）
module mutDropUnsaved {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = true, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = true, MUT_RETRY_UNSAVED = false).*
}
// 壊し: 保存できていない間も再実行で消す
module mutRetryUnsaved {
  import Cleanup(MUT_NO_GUARD = false, FIX_MERGE = true, STRAY = false, ADDING = true,
    MUT_NO_ADDING_GUARD = false, MUT_DROP_ADDING = false, MUT_DROP_UNRECORDED = false,
    REAPPEAR = false, MUT_FORGET_ON_DELETE = false, MUT_FORGET_ON_RETRY = false,
    REVIVE = false, MUT_KEEP_REVIVED = false, MUT_KEEP_LEFTOVER = false,
    SWEEP = false, MUT_KEEP_REPLACED = false, MUT_LATE_SCAN = false,
    MUT_NO_KEEP = false, UNSAVED = true, MUT_IGNORE_UNSAVED = false,
    MUT_DROP_UNSAVED = false, MUT_RETRY_UNSAVED = true).*
}
