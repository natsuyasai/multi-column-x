// バックアップ復元の排他（TS の調停）を写したモデル。
//
// 対象コード（対応表は SKILL.md）:
//   src/store/useAppStore.ts   saveSettings / saveChain / flushPendingSaves / beginRestore / finishRestore / applyRestoredSettings
//   src/services/backup.ts     performRestore
//   src-tauri/src/commands/backup/mod.rs  apply_restore（accounts はディスクの現行値を保ち、appSettings の残りを置き換える）
//   src/hooks/useAccountAddition.ts startAddAccount / src/hooks/useAccounts.ts startReauth（開始時だけ restoreInProgress を見る）
//   復元中に抑止した保存は finishRestore（restoreInProgress の解除の後）で 1 回やり直す
//
// 抽象化:
//   - 設定の中身は「版」の整数で表す。acc = accounts、cfg = columns + globalSettings。
//   - RESTORED は復元ファイル由来の cfg。復元は accounts を変えない（Rust が現行値を保つ）。
//   - 保存チェーンは直列。キューの長さ queued と、実行中の保存が読んだ写し inflight で表す。
//   - 設定画面（復元の操作中）はモーダルなので、cfg の手動変更は復元中に起きないとする。
//     アカウントの追加・再認証は別ウィンドウ（ログイン画面）から完了しうるので、復元中にも完了できる。
module Restore {
  // ---- 壊しの切り替え（すべて false が今のコード）----
  // flushPendingSaves を待たずに apply_restore へ進む
  const MUT_SKIP_FLUSH: bool
  // restoreInProgress の判定を要求時点ではなくチェーンの中で行う
  const MUT_CHECK_IN_CHAIN: bool
  // 拒否（apply_restore 失敗）の経路で finishRestore を呼ばない
  const MUT_NO_FINALLY: bool
  // finishRestore で、復元中に抑止した保存をやり直さない（修正前のコード）
  const MUT_NO_DEFERRED_SAVE: bool
  // アカウントの追加・再認証を起こすか（false で復元と保存だけの組み合わせを見る）
  const ACCOUNT_OPS: bool

  // 探索の上限
  pure val MAX_EDITS = 2
  pure val MAX_ACC_OPS = 2
  pure val RESTORED = 100

  type Snap = { acc: int, cfg: int }
  // Idle → Flushing → Applying → Applied → Recreating → Idle（rejected は Applying → Idle）
  type Phase = Idle | Flushing | Applying | Recreating

  var mem: Snap
  var disk: Snap
  var restoreInProgress: bool
  var phase: Phase
  // 保存チェーン: 待ち行列の長さと、実行中の保存が読んだ写し（無ければ none=true）
  var queued: int
  var inflight: { none: bool, snap: Snap }
  // 要求されたが restoreInProgress のためにチェーン内で捨てられた保存があったか（R2 用）
  var dropped: bool
  // 復元中に saveSettings が保存を抑止したか（finishRestore でやり直す）
  var deferred: bool
  // アカウント操作（追加・再認証）の進行中フラグと、行った回数
  var accOpRunning: bool
  var accOps: int
  var edits: int

  action init = all {
    mem' = { acc: 0, cfg: 0 },
    disk' = { acc: 0, cfg: 0 },
    restoreInProgress' = false,
    phase' = Idle,
    queued' = 0,
    inflight' = { none: true, snap: { acc: 0, cfg: 0 } },
    dropped' = false,
    deferred' = false,
    accOpRunning' = false,
    accOps' = 0,
    edits' = 0,
  }

  // saveSettings の要求（newMem は set 直後のメモリ）。
  // 今のコードは要求時点で restoreInProgress を見て、立っていれば何も積まない。
  // チェーンが空なら .then の中身はすぐ（同じタスクのマイクロタスクで）走り、写しを取って invoke する
  // 立っていれば、抑止したことを deferred に記録する（finishRestore でやり直す）。
  action requestSave(newMem: Snap): bool =
    if (not(MUT_CHECK_IN_CHAIN) and restoreInProgress)
      all { queued' = queued, inflight' = inflight, dropped' = dropped, deferred' = true }
    else if (inflight.none and queued == 0)
      if (MUT_CHECK_IN_CHAIN and restoreInProgress)
        // チェーンの中で判定すると、ここで黙って捨てられる
        all { queued' = queued, inflight' = inflight, dropped' = true, deferred' = deferred }
      else
        all { queued' = queued, inflight' = { none: false, snap: newMem }, dropped' = dropped, deferred' = deferred }
    else
      all { queued' = queued + 1, inflight' = inflight, dropped' = dropped, deferred' = deferred }

  // finishRestore の中の保存（restoreInProgress を解除した後に呼ぶので判定で捨てられない）。
  // 抑止した保存が無ければ何も積まない。newMem は解除時点のメモリ
  action finishSave(newMem: Snap): bool =
    if (MUT_NO_DEFERRED_SAVE or not(deferred))
      all { queued' = queued, inflight' = inflight, dropped' = dropped, deferred' = false }
    else if (inflight.none and queued == 0)
      all { queued' = queued, inflight' = { none: false, snap: newMem }, dropped' = dropped, deferred' = false }
    else
      all { queued' = queued + 1, inflight' = inflight, dropped' = dropped, deferred' = false }

  // ---- 保存チェーン ----
  // Rust の save_settings が写しをディスクへ書き、invoke が返る。
  // 待っている次の保存は、同じタスクのマイクロタスクで続けて始まる（間に別の操作は入らない）
  action SaveFinish = all {
    not(inflight.none),
    disk' = inflight.snap,
    if (queued == 0)
      all { queued' = 0, inflight' = { none: true, snap: inflight.snap }, dropped' = dropped }
    else if (MUT_CHECK_IN_CHAIN and restoreInProgress)
      // 待っていた保存はすべてチェーンの中の判定で捨てられる
      all { queued' = 0, inflight' = { none: true, snap: inflight.snap }, dropped' = true }
    else
      all { queued' = queued - 1, inflight' = { none: false, snap: mem }, dropped' = dropped },
    mem' = mem, restoreInProgress' = restoreInProgress, phase' = phase,
    accOpRunning' = accOpRunning, accOps' = accOps, edits' = edits, deferred' = deferred,
  }

  // ---- 利用者の操作 ----
  // カラム・全体設定の変更（設定画面がモーダルなので復元中は起きない）
  action UserEdit = all {
    phase == Idle,
    edits < MAX_EDITS,
    edits' = edits + 1,
    mem' = { ...mem, cfg: mem.cfg + 1 },
    requestSave({ ...mem, cfg: mem.cfg + 1 }),
    disk' = disk, restoreInProgress' = restoreInProgress, phase' = phase,
    accOpRunning' = accOpRunning, accOps' = accOps,
  }

  // アカウントの追加・再認証の開始。開始時だけ restoreInProgress を見る
  action AccountOpStart = all {
    ACCOUNT_OPS,
    not(accOpRunning),
    not(restoreInProgress),
    accOps < MAX_ACC_OPS,
    accOpRunning' = true,
    accOps' = accOps + 1,
    mem' = mem, disk' = disk, restoreInProgress' = restoreInProgress, phase' = phase,
    queued' = queued, inflight' = inflight, dropped' = dropped, edits' = edits,
    deferred' = deferred,
  }

  // ログイン画面から戻って完了する（addAccount / updateAccount → saveSettings）
  action AccountOpComplete = all {
    accOpRunning,
    accOpRunning' = false,
    mem' = { ...mem, acc: mem.acc + 1 },
    requestSave({ ...mem, acc: mem.acc + 1 }),
    disk' = disk, restoreInProgress' = restoreInProgress, phase' = phase,
    accOps' = accOps, edits' = edits,
  }

  // ---- performRestore ----
  action BeginRestore = all {
    phase == Idle,
    not(restoreInProgress),
    restoreInProgress' = true,
    phase' = Flushing,
    mem' = mem, disk' = disk, queued' = queued, inflight' = inflight,
    dropped' = dropped, accOpRunning' = accOpRunning, accOps' = accOps, edits' = edits,
    deferred' = false,
  }

  // await flushPendingSaves(): 呼んだ時点のチェーンが空になるまで待つ
  action FlushDone = all {
    phase == Flushing,
    MUT_SKIP_FLUSH or (queued == 0 and inflight.none),
    phase' = Applying,
    mem' = mem, disk' = disk, restoreInProgress' = restoreInProgress, queued' = queued,
    inflight' = inflight, dropped' = dropped, accOpRunning' = accOpRunning, accOps' = accOps,
    edits' = edits, deferred' = deferred,
  }

  // apply_restore 成功: ディスクの accounts を保ち、appSettings の残りを復元内容にして保存する
  action ApplyRestoreOk = all {
    phase == Applying,
    disk' = { acc: disk.acc, cfg: RESTORED },
    phase' = Recreating,
    mem' = mem, restoreInProgress' = restoreInProgress, queued' = queued, inflight' = inflight,
    dropped' = dropped, accOpRunning' = accOpRunning, accOps' = accOps, edits' = edits,
    deferred' = deferred,
  }

  // apply_restore 失敗（拒否）: 何も変えずに finally で解除する（finishRestore。抑止した保存があればやり直す）
  action ApplyRestoreRejected = all {
    phase == Applying,
    phase' = Idle,
    restoreInProgress' = MUT_NO_FINALLY,
    if (MUT_NO_FINALLY)
      all { queued' = queued, inflight' = inflight, dropped' = dropped, deferred' = deferred }
    else
      finishSave(mem),
    mem' = mem, disk' = disk,
    accOpRunning' = accOpRunning, accOps' = accOps, edits' = edits,
  }

  // replaceColumnsAndRecreate(apply)（成功でも recreateFailed でも applyRestoredSettings は必ず呼ばれる）
  // → finally で finishRestore。applyRestoredSettings は columns と globalSettings だけを置き換える。
  // finishRestore は restoreInProgress を解除した後、抑止した保存があれば 1 回やり直す
  action RecreateAndFinish = all {
    phase == Recreating,
    mem' = { ...mem, cfg: RESTORED },
    phase' = Idle,
    restoreInProgress' = false,
    finishSave({ ...mem, cfg: RESTORED }),
    disk' = disk, accOpRunning' = accOpRunning, accOps' = accOps, edits' = edits,
  }

  action step = any {
    SaveFinish, UserEdit, AccountOpStart, AccountOpComplete,
    BeginRestore, FlushDone, ApplyRestoreOk, ApplyRestoreRejected, RecreateAndFinish,
  }

  // ---- 性質 ----
  // R1: apply_restore が書いた内容は、復元が終わるまで古い保存に上書きされない
  val R1_RestoreNotOverwritten = phase == Recreating implies disk.cfg == RESTORED

  // R2: 要求された保存が restoreInProgress のためにチェーン内で黙って捨てられることはない
  val R2_NoSilentDrop = not(dropped)

  // R3: 復元・保存・アカウント操作がすべて終わった静止状態では、ディスクとメモリが一致する
  val quiescent = phase == Idle and queued == 0 and inflight.none and not(accOpRunning)
  val R3_QuiescentConsistent = quiescent implies disk == mem

  // R4: 復元していないときは restoreInProgress が立っていない（立ったままだと保存が永久に止まる）
  val R4_FlagReleased = phase == Idle implies not(restoreInProgress)
}

// 今のコード
module current { import Restore(MUT_SKIP_FLUSH = false, MUT_CHECK_IN_CHAIN = false, MUT_NO_FINALLY = false, MUT_NO_DEFERRED_SAVE = false, ACCOUNT_OPS = true).* }
// アカウント操作なし（復元と保存だけ）
module noAccountOps { import Restore(MUT_SKIP_FLUSH = false, MUT_CHECK_IN_CHAIN = false, MUT_NO_FINALLY = false, MUT_NO_DEFERRED_SAVE = false, ACCOUNT_OPS = false).* }
// 壊し（それぞれ対応する性質が破れることを確かめる）
module mutSkipFlush { import Restore(MUT_SKIP_FLUSH = true, MUT_CHECK_IN_CHAIN = false, MUT_NO_FINALLY = false, MUT_NO_DEFERRED_SAVE = false, ACCOUNT_OPS = false).* }
module mutCheckInChain { import Restore(MUT_SKIP_FLUSH = false, MUT_CHECK_IN_CHAIN = true, MUT_NO_FINALLY = false, MUT_NO_DEFERRED_SAVE = false, ACCOUNT_OPS = false).* }
module mutNoFinally { import Restore(MUT_SKIP_FLUSH = false, MUT_CHECK_IN_CHAIN = false, MUT_NO_FINALLY = true, MUT_NO_DEFERRED_SAVE = false, ACCOUNT_OPS = false).* }
module mutNoDeferredSave { import Restore(MUT_SKIP_FLUSH = false, MUT_CHECK_IN_CHAIN = false, MUT_NO_FINALLY = false, MUT_NO_DEFERRED_SAVE = true, ACCOUNT_OPS = true).* }
