/*
 * 復元ペイロードの構造（TS の組み立てと Rust の再検証の契約）を写した Alloy モデル。
 *
 * 対象コード（対応表は SKILL.md）:
 *   src/lib/backupRestore.ts  remapColumns / normalizeGridPositions / buildRestorePayload
 *   src/lib/columnOrder.ts    normalizeOrder
 *   src-tauri/src/commands/backup/restore.rs  compute_new_settings / check_column_reference
 *
 * 1 つのカラム列（本体、またはプリセット 1 件）を入力の並び順 idx つきで表す。
 * buildRestorePayload は本体とプリセットそれぞれに同じ remap → normalize を行うので、
 * 列ごとの性質は 1 列で調べれば足り、列をまたぐ性質（id の一意性）は List を複数置いて調べる。
 * newId は毎回新しい id を返す（crypto.randomUUID）ので、出力 id は互いに異なり既存とも異ならせる。
 */
module RestorePayload

// ---- 壊しの切り替え（Mut を 1 つ足すと、そのシナリオだけ壊れた版を調べる）----
abstract sig Switch {}
one sig MutNoRowTiebreak, MutKeepExternalAccount, MutSkipColCompaction, MutRowDescending,
  MutNoForbiddenCheck extends Switch {}
sig Enabled in Switch {}

sig Id {}
// 復元先の既存アカウント（mapping の行き先）と、復元先に既にあるカラムの id
sig Account {}
sig ExistingColumn { eid: one Id }
// バックアップ内のアカウント
sig BackupAccount { target: lone Account }  // 紐づけ（null は target なし）

abstract sig Kind {}
one sig External, Timeline extends Kind {}

// 入力カラム（バックアップのファイル内のカラム）
sig InCol {
  list: one List,
  idx: one Int,       // 入力の並び順
  kind: one Kind,
  bacc: lone BackupAccount,
  gcol: one Int,
  grow: one Int,
}
// 本体、またはプリセット 1 件
sig List {}

// 出力（remap で残ったカラムだけが持つ）
sig OutCol {
  src: one InCol,
  id: one Id,
  acc: one (Account + Id),  // 外部カラムは自分の id、それ以外はアカウント
  ocol: one Int,
  orow: one Int,
  ord: one Int,
}

// ---- 入力の前提 ----
fact input {
  // 並び順は列ごとに一意
  all disj a, b: InCol | a.list = b.list implies a.idx != b.idx
  all c: InCol | c.idx >= 0
  // 外部カラムはアカウントを持たない。それ以外はバックアップ内のアカウントを持つ（読み込み時に検証済み）
  all c: InCol | c.kind = External iff no c.bacc
  // 手で編集されたファイルを含め、位置は任意（負や 0、重複もありうる）
}

// remapColumns: 外部カラムは常に残し、それ以外は紐づけ先があるときだけ残す
pred kept[c: InCol] { c.kind = External or some c.bacc.target }

fact remap {
  src in OutCol lone -> InCol
  OutCol.src = { c: InCol | kept[c] }
  all o: OutCol | o.src.kind = External implies {
    // 外部カラムは accountId を新しい id に合わせる（壊し: 元の accountId＝古い id のまま）
    MutKeepExternalAccount in Enabled implies (o.acc in Id and o.acc != o.id) else o.acc = o.id
  } else o.acc = o.src.bacc.target
}

// newId（crypto.randomUUID）は既存とも互いとも重ならない id を返す。
// fact にせず、A1 の前提としてだけ使う（A4 では id を縛らず、Rust の再検証が守るかを見る）
pred newIdFresh {
  id in OutCol lone -> Id
  no OutCol.id & ExistingColumn.eid
}

fun peers[o: OutCol]: set OutCol { { p: OutCol | p.src.list = o.src.list } }

// normalizeGridPositions の 1: gridCol を値の昇順で 1..k に詰める（同じ列の中で数える）
fact compactCols {
  all o: OutCol |
    o.ocol = (MutSkipColCompaction in Enabled implies o.src.gcol
              else plus[#{ v: peers[o].src.gcol | v < o.src.gcol }, 1])
}

// normalizeGridPositions の 2: 列ごとに gridRow の昇順（同値は入力順＝安定ソート）で 1..m に詰める
fact compactRows {
  all o: OutCol |
    o.orow = plus[#{ p: peers[o] - o |
                    p.src.gcol = o.src.gcol and
                    ((MutRowDescending in Enabled implies p.src.grow > o.src.grow else p.src.grow < o.src.grow) or
                      (MutNoRowTiebreak not in Enabled and p.src.grow = o.src.grow and p.src.idx < o.src.idx)) }, 1]
}

// normalizeOrder: (gridCol, gridRow) 昇順で 0..n-1（normalize 後は全カラムが割当済み）
fact orders {
  all o: OutCol |
    o.ord = #{ p: peers[o] - o | p.ocol < o.ocol or (p.ocol = o.ocol and p.orow < o.orow) }
}

// ---- Rust の再検証（check_column_reference）が通る条件 ----
pred rustAccepts {
  // 既存カラムと同じ id は拒否（forbidden_ids。壊し: この検査を外す）、ペイロード内（本体＋全プリセット）の重複も拒否
  MutNoForbiddenCheck not in Enabled implies no OutCol.id & ExistingColumn.eid
  all disj a, b: OutCol | a.id != b.id
  // 外部カラムは accountId == id、それ以外は既存アカウント
  all o: OutCol | o.src.kind = External implies o.acc = o.id else o.acc in Account
}

// ---- 性質 ----
// A1: TS が組み立てたペイロード（newId が新しい id を返す前提）は、Rust の再検証を必ず通る（正しい復元が拒否されない）
pred a1 { rustAccepts }

// A2: 同じ列の中で (gridCol, gridRow) は一意（2 つのカラムが同じセルに重ならない）
pred a2 {
  all disj a, b: OutCol | a.src.list = b.src.list implies (a.ocol != b.ocol or a.orow != b.orow)
}

// A3: gridCol は 1..k の連番、各 gridCol の中の gridRow も 1..m の連番（buildGroups で落ちる位置が無い）
fun sameCol[o: OutCol]: set OutCol { { p: peers[o] | p.ocol = o.ocol } }
pred a3 {
  // 値が k 種類あり、すべて 1..k に収まる ⇔ 1..k の連番
  all o: OutCol | o.ocol >= 1 and o.ocol <= #(peers[o].src.gcol) and #(peers[o].ocol) = #(peers[o].src.gcol)
  all o: OutCol | o.orow >= 1 and o.orow <= #sameCol[o] and #(sameCol[o].orow) = #sameCol[o]
}

// A4: Rust の再検証を通ったペイロードなら、外部カラムのデータフォルダ（column-<id>）は出力どうしでも既存カラムとも共有されない
//     （id は縛らない。呼び出し元が TS 以外でも Rust が守るか）
pred a4 {
  all disj a, b: OutCol | (a.src.kind = External and b.src.kind = External) implies a.id != b.id
  all o: OutCol | o.src.kind = External implies o.id not in ExistingColumn.eid
}

// A5: 入力で同じ列にあったカラムは、出力でも左右・上下の関係を保つ
pred a5 {
  all a, b: OutCol | a.src.list = b.src.list implies {
    a.src.gcol < b.src.gcol implies a.ocol < b.ocol
    a.src.gcol = b.src.gcol implies a.ocol = b.ocol
    (a.src.gcol = b.src.gcol and a.src.grow < b.src.grow) implies a.orow < b.orow
  }
}

// 今のコード（壊しなし）: すべて反例なし
check A1_PayloadAcceptedByRust { no Enabled implies (newIdFresh implies a1) } for 5 but 4 Int, 2 List, 7 Id expect 0
check A2_CellsUnique { no Enabled implies a2 } for 5 but 4 Int, 2 List, 7 Id expect 0
// 列の連番は整数の個数の推論が重く、1 列・4 カラムまでに絞る（列どうしは独立なので 1 列で足りる）
check A3_Dense { no Enabled implies a3 } for 4 but 4 Int, 1 List, 5 Id expect 0
check A4_ExternalDataDirNotShared { no Enabled implies (rustAccepts implies a4) } for 5 but 4 Int, 2 List, 7 Id expect 0
check A5_RelativeOrderKept { no Enabled implies a5 } for 5 but 4 Int, 2 List, 7 Id expect 0

// 壊し: それぞれ対応する性質の反例が出ること
check Mut_NoRowTiebreak_A2 { Enabled = MutNoRowTiebreak implies a2 } for 5 but 4 Int, 2 List, 7 Id expect 1
check Mut_KeepExternalAccount_A1 { Enabled = MutKeepExternalAccount implies (newIdFresh implies a1) } for 5 but 4 Int, 2 List, 7 Id expect 1
check Mut_SkipColCompaction_A3 { Enabled = MutSkipColCompaction implies a3 } for 4 but 4 Int, 1 List, 5 Id expect 1
check Mut_RowDescending_A5 { Enabled = MutRowDescending implies a5 } for 5 but 4 Int, 2 List, 7 Id expect 1
check Mut_NoForbiddenCheck_A4 { Enabled = MutNoForbiddenCheck implies (rustAccepts implies a4) } for 5 but 4 Int, 2 List, 7 Id expect 1

// 前提（fact と newIdFresh）が矛盾せず、外部カラムとそれ以外の両方を含む復元を作れること（成立が自明でない確認）
run NonEmpty {
  no Enabled and newIdFresh
  some o: OutCol | o.src.kind = External
  some o: OutCol | o.src.kind = Timeline
  some disj a, b: OutCol | a.src.list = b.src.list and a.ocol = b.ocol
} for 5 but 4 Int, 2 List, 7 Id expect 1
