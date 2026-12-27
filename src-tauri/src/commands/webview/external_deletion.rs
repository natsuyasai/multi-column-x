//! 外部サイトカラムのデータフォルダの削除。
//!
//! 閉じたカラムは、プリセットの読み込みで同じフォルダのまま戻りうる。削除は WebView がフォルダを放すまで
//! 繰り返すので、その間に戻されると、使い始めたフォルダを消してしまう。次の 2 つで防ぐ。
//! - 先に別の名前へ変えてから消す。中身を順に消すと、使用中のファイルで失敗したときに欠けたフォルダが残るが、
//!   名前の変更は、成功するか何も起きないかのどちらかになる
//! - 戻したカラムは `keep` で使うことを知らせる。以後の試行は取りやめる
use std::collections::HashMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use crate::commands::account::{
    retry_with_delay, DELETE_RETRY_INTERVAL, DELETE_RETRY_MAX_ATTEMPTS,
};

/// 名前を変えたフォルダの目印（`column-<ID>.deleting-<乱数>`）。名前を変えた後に消せなかったものは、
/// 同じフォルダの削除の再実行か、次の起動の掃除（`external_leftovers`）が消す。
const DELETING_MARK: &str = ".deleting-";

/// フォルダごとの、使うと知らされた回数。削除の開始時から変わっていれば、途中で戻されている。
static KEPT: Mutex<Option<HashMap<PathBuf, u64>>> = Mutex::new(None);

fn kept() -> MutexGuard<'static, Option<HashMap<PathBuf, u64>>> {
    KEPT.lock().unwrap_or_else(|e| e.into_inner())
}

fn count(kept: &Option<HashMap<PathBuf, u64>>, dir: &Path) -> u64 {
    kept.as_ref()
        .and_then(|counts| counts.get(dir))
        .copied()
        .unwrap_or(0)
}

/// 削除の結果。
#[derive(Debug, PartialEq)]
pub(crate) enum Deletion {
    /// 消した（元から無い場合を含む）。
    Deleted,
    /// 途中で使われることになった。そのフォルダは、もうこの削除の対象ではない。
    Kept,
    /// 消せずに残っている。
    Failed,
}

/// フォルダを使うことを知らせ、無ければ作る。進行中の削除は取りやめになる。
pub(crate) fn keep(dir: &Path) -> io::Result<()> {
    let mut kept = kept();
    *kept
        .get_or_insert_default()
        .entry(dir.to_path_buf())
        .or_default() += 1;
    std::fs::create_dir_all(dir)
}

/// 名前を変えたフォルダなら、元の名前を返す。
pub(crate) fn name_before_deletion(name: &str) -> Option<&str> {
    name.split_once(DELETING_MARK).map(|(before, _)| before)
}

pub(crate) async fn delete(dir: &Path) -> Deletion {
    delete_with(dir, DELETE_RETRY_INTERVAL, |from, to| {
        std::fs::rename(from, to)
    })
    .await
}

/// `rename` は注入できる（使用中で失敗する状況を、どの OS でも再現するため）。
async fn delete_with<F>(dir: &Path, interval: Duration, rename: F) -> Deletion
where
    F: Fn(&Path, &Path) -> io::Result<()>,
{
    let name = dir.file_name().unwrap_or_default().to_string_lossy();
    let started = count(&kept(), dir);
    let renamed = if name_before_deletion(&name).is_some() {
        Ok(())
    } else {
        let target = dir.with_file_name(format!(
            "{name}{DELETING_MARK}{}",
            uuid::Uuid::new_v4().simple()
        ));
        retry_with_delay(DELETE_RETRY_MAX_ATTEMPTS, interval, || async {
            // 確かめてから名前を変えるまでの間に使い始められないよう、ロックを持ったまま行う
            let kept = kept();
            if count(&kept, dir) != started || !dir.exists() {
                return Ok(());
            }
            rename(dir, &target)
        })
        .await
    };
    let removed = match renamed {
        Ok(()) => {
            retry_with_delay(DELETE_RETRY_MAX_ATTEMPTS, interval, || async {
                remove_renamed(dir)
            })
            .await
        }
        Err(e) => Err(e),
    };
    conclude(dir, started, removed)
}

/// 途中で使われることになっていれば、消せたかどうかによらず `Kept` にする。
/// 名前を変えた後なら、同じ名前のフォルダは戻したカラムの新しいものになっている。
fn conclude(dir: &Path, started: u64, removed: io::Result<()>) -> Deletion {
    if let Err(e) = &removed {
        log::warn!("failed to delete {}: {e}", dir.display());
    }
    if count(&kept(), dir) != started {
        return Deletion::Kept;
    }
    match removed {
        Ok(()) => Deletion::Deleted,
        Err(_) => Deletion::Failed,
    }
}

/// `dir` の名前を変えたもの（前に消せずに残ったものを含む）と、名前を変えたものとして渡された `dir` 自身を消す。
fn remove_renamed(dir: &Path) -> io::Result<()> {
    let entries = match std::fs::read_dir(dir.parent().unwrap_or(dir)) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        entries => entries?,
    };
    for entry in entries {
        let name = entry?.file_name();
        let Some(before) = name.to_str().and_then(name_before_deletion) else {
            continue;
        };
        let path = dir.with_file_name(&name);
        if path != dir && dir.file_name() != Some(before.as_ref()) {
            continue;
        }
        match std::fs::remove_dir_all(&path) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => {}
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use std::fs;

    const NOW: Duration = Duration::ZERO;

    struct Column {
        root: tempfile::TempDir,
        dir: PathBuf,
    }

    impl Column {
        fn new() -> Self {
            let root = tempfile::tempdir().unwrap();
            let dir = root.path().join("column-a");
            fs::create_dir_all(dir.join("Default")).unwrap();
            fs::write(dir.join("Default").join("Cookies"), "login").unwrap();
            Self { root, dir }
        }

        fn has_login(&self) -> bool {
            fs::read(self.dir.join("Default").join("Cookies")).is_ok_and(|text| text == b"login")
        }

        fn entries(&self) -> Vec<String> {
            fs::read_dir(self.root.path())
                .unwrap()
                .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
                .collect()
        }
    }

    fn in_use() -> io::Error {
        io::Error::from(io::ErrorKind::PermissionDenied)
    }

    #[tokio::test]
    async fn フォルダを跡を残さず消す() {
        let column = Column::new();
        assert_eq!(delete(&column.dir).await, Deletion::Deleted);
        assert_eq!(column.entries(), Vec::<String>::new());
        assert_eq!(delete(&column.dir).await, Deletion::Deleted);
    }

    #[tokio::test]
    async fn 使用中でなくなった時点で消す() {
        let column = Column::new();
        let attempts = Cell::new(0);
        let result = delete_with(&column.dir, NOW, |from, to| {
            attempts.set(attempts.get() + 1);
            if attempts.get() < 3 {
                return Err(in_use());
            }
            fs::rename(from, to)
        })
        .await;
        assert_eq!((result, attempts.get()), (Deletion::Deleted, 3));
        assert_eq!(column.entries(), Vec::<String>::new());
    }

    #[tokio::test]
    async fn 使用中のまま消せなければデータを欠けさせずに残す() {
        let column = Column::new();
        let result = delete_with(&column.dir, NOW, |_, _| Err(in_use())).await;
        assert_eq!(result, Deletion::Failed);
        assert!(column.has_login());
    }

    #[tokio::test]
    async fn 待つ間に使うことになったフォルダは消さずに残す() {
        let column = Column::new();
        let attempts = std::sync::atomic::AtomicU32::new(0);
        let delete = delete_with(
            &column.dir,
            Duration::from_millis(30),
            |from, to| match attempts.fetch_add(1, std::sync::atomic::Ordering::SeqCst) {
                0 => Err(in_use()),
                _ => fs::rename(from, to),
            },
        );
        let restore = async {
            tokio::time::sleep(Duration::from_millis(10)).await;
            keep(&column.dir).unwrap();
        };
        let (result, ()) = tokio::join!(delete, restore);
        assert_eq!(result, Deletion::Kept);
        assert!(column.has_login());
        assert_eq!(column.entries(), ["column-a"]);
    }

    #[test]
    fn 名前を変えた後に使うことになったら消せたかどうかによらず対象から外れる() {
        let column = Column::new();
        let started = count(&kept(), &column.dir);
        assert_eq!(conclude(&column.dir, started, Ok(())), Deletion::Deleted);
        assert_eq!(
            conclude(&column.dir, started, Err(in_use())),
            Deletion::Failed
        );
        keep(&column.dir).unwrap();
        for removed in [Ok(()), Err(in_use())] {
            assert_eq!(conclude(&column.dir, started, removed), Deletion::Kept);
        }
    }

    #[tokio::test]
    async fn 使うことになった後の新しい削除は取りやめない() {
        let column = Column::new();
        keep(&column.dir).unwrap();
        assert_eq!(delete(&column.dir).await, Deletion::Deleted);
    }

    #[test]
    fn 使うことを知らせるとフォルダができる() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("external_columns").join("column-a");
        keep(&dir).unwrap();
        assert!(dir.is_dir());
    }

    #[tokio::test]
    async fn 名前を変えたまま残ったフォルダはどちらの名前を渡しても消す() {
        let left_name = "column-a.deleting-0123";
        for target in ["column-a", left_name] {
            let column = Column::new();
            fs::rename(&column.dir, column.dir.with_file_name(left_name)).unwrap();
            for other in ["column-ab.deleting-0123", "column-b"] {
                fs::create_dir(column.dir.with_file_name(other)).unwrap();
            }
            let result = delete(&column.dir.with_file_name(target)).await;
            assert_eq!(result, Deletion::Deleted);
            let mut entries = column.entries();
            entries.sort();
            assert_eq!(entries, ["column-ab.deleting-0123", "column-b"], "{target}");
        }
    }

    #[test]
    fn 名前を変えたフォルダだけ元の名前を求められる() {
        assert_eq!(
            name_before_deletion("column-a.deleting-0123"),
            Some("column-a")
        );
        assert_eq!(name_before_deletion("column-a"), None);
    }
}
