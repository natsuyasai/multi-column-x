// バックアップ復元の排他（TS の調停）を写したモデル。
//
// 対象コード（対応表は SKILL.md）:
//   src/store/useAppStore.ts   saveSettings / saveChain / flushPendingSaves / beginRestore / finishRestore / applyRestoredSettings
//   src/services/backup.ts     performRestore
//   src-tauri/src/commands/backup/mod.rs  apply_restore（accounts はディスクの現行値を保ち、appSettings の残りを置き換える）
//   src/hooks/useAccountAddition.ts startAddAccount / src/hooks/useAccounts.ts startReauth（開始時だけ restoreInProgress を見る）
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
    accOpRunning' = false,
    accOps' = 0,
    edits' = 0,
  }

  // saveSettings の要求。今のコードは要求時点で restoreInProgress を見て、立っていれば何も積まない
  def requestSave: int =
    if (not(MUT_CHECK_IN_CHAIN) and restoreInProgress) queued else queued + 1

  // ---- 保存チェーン ----
  // チェーン先頭の保存が始まる: settingsSaveBlocked の判定ののち get() で写しを取り invoke する
  action SaveStart = all {
    queued > 0,
    inflight.none,
    queued' = queued - 1,
    if (MUT_CHECK_IN_CHAIN and restoreInProgress) all {
      // チェーンの中で判定すると、ここで黙って捨てられる
      inflight' = inflight,
      dropped' = true,
    } else all {
      inflight' = { none: false, snap: mem },
      dropped' = dropped,
    },
    mem' = mem, disk' = disk, restoreInProgress' = restoreInProgress, phase' = phase,
    accOpRunning' = accOpRunning, accOps' = accOps, edits' = edits,
  }

  // Rust の save_settings が写しをディスクへ書く
  action SaveFinish = all {
    not(inflight.none),
    disk' = inflight.snap,
    inflight' = { none: true, snap: inflight.snap },
    mem' = mem, restoreInProgress' = restoreInProgress, phase' = phase, queued' = queued,
    dropped' = dropped, accOpRunning' = accOpRunning, accOps' = accOps, edits' = edits,
  }

  // ---- 利用者の操作 ----
  // カラム・全体設定の変更（設定画面がモーダルなので復元中は起きない）
  action UserEdit = all {
    phase == Idle,
    edits < MAX_EDITS,
    edits' = edits + 1,
    mem' = { ...mem, cfg: mem.cfg + 1 },
    queued' = requestSave,
    disk' = disk, restoreInProgress' = restoreInProgress, phase' = phase, inflight' = inflight,
    dropped' = dropped, accOpRunning' = accOpRunning, accOps' = accOps,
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
  }

  // ログイン画面から戻って完了する（addAccount / updateAccount → saveSettings）
  action AccountOpComplete = all {
    accOpRunning,
    accOpRunning' = false,
    mem' = { ...mem, acc: mem.acc + 1 },
    queued' = requestSave,
    disk' = disk, restoreInProgress' = restoreInProgress, phase' = phase, inflight' = inflight,
    dropped' = dropped, accOps' = accOps, edits' = edits,
  }

  // ---- performRestore ----
  action BeginRestore = all {
    phase == Idle,
    not(restoreInProgress),
    restoreInProgress' = true,
    phase' = Flushing,
    mem' = mem, disk' = disk, queued' = queued, inflight' = inflight,
    dropped' = dropped, accOpRunning' = accOpRunning, accOps' = accOps, edits' = edits,
  }

  // await flushPendingSaves(): 呼んだ時点のチェーンが空になるまで待つ
  action FlushDone = all {
    phase == Flushing,
    MUT_SKIP_FLUSH or (queued == 0 and inflight.none),
    phase' = Applying,
    mem' = mem, disk' = disk, restoreInProgress' = restoreInProgress, queued' = queued,
    inflight' = inflight, dropped' = dropped, accOpRunning' = accOpRunning, accOps' = accOps,
    edits' = edits,
  }

  // apply_restore 成功: ディスクの accounts を保ち、appSettings の残りを復元内容にして保存する
  action ApplyRestoreOk = all {
    phase == Applying,
    disk' = { acc: disk.acc, cfg: RESTORED },
    phase' = Recreating,
    mem' = mem, restoreInProgress' = restoreInProgress, queued' = queued, inflight' = inflight,
    dropped' = dropped, accOpRunning' = accOpRunning, accOps' = accOps, edits' = edits,
  }

  // apply_restore 失敗（拒否）: 何も変えずに finally で解除する
  action ApplyRestoreRejected = all {
    phase == Applying,
    phase' = Idle,
    restoreInProgress' = MUT_NO_FINALLY,
    mem' = mem, disk' = disk, queued' = queued, inflight' = inflight,
    dropped' = dropped, accOpRunning' = accOpRunning, accOps' = accOps, edits' = edits,
  }

  // replaceColumnsAndRecreate(apply)（成功でも recreateFailed でも applyRestoredSettings は必ず呼ばれる）
  // → finally で finishRestore。applyRestoredSettings は columns と globalSettings だけを置き換える
  action RecreateAndFinish = all {
    phase == Recreating,
    mem' = { ...mem, cfg: RESTORED },
    phase' = Idle,
    restoreInProgress' = false,
    disk' = disk, queued' = queued, inflight' = inflight,
    dropped' = dropped, accOpRunning' = accOpRunning, accOps' = accOps, edits' = edits,
  }

  action step = any {
    SaveStart, SaveFinish, UserEdit, AccountOpStart, AccountOpComplete,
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
module current { import Restore(MUT_SKIP_FLUSH = false, MUT_CHECK_IN_CHAIN = false, MUT_NO_FINALLY = false, ACCOUNT_OPS = true).* }
// アカウント操作なし（復元と保存だけ）
module noAccountOps { import Restore(MUT_SKIP_FLUSH = false, MUT_CHECK_IN_CHAIN = false, MUT_NO_FINALLY = false, ACCOUNT_OPS = false).* }
// 壊し（それぞれ対応する性質が破れることを確かめる）
module mutSkipFlush { import Restore(MUT_SKIP_FLUSH = true, MUT_CHECK_IN_CHAIN = false, MUT_NO_FINALLY = false, ACCOUNT_OPS = false).* }
module mutCheckInChain { import Restore(MUT_SKIP_FLUSH = false, MUT_CHECK_IN_CHAIN = true, MUT_NO_FINALLY = false, ACCOUNT_OPS = false).* }
module mutNoFinally { import Restore(MUT_SKIP_FLUSH = false, MUT_CHECK_IN_CHAIN = false, MUT_NO_FINALLY = true, ACCOUNT_OPS = false).* }
