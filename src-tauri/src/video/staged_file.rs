//! 利用者が選んだ保存先を、書き終えたときだけ置き換えるための一時ファイル。
//! 保存先へ直接書くと、途中で失敗したときに上書き対象だった元のファイルも失われる。
//! 動画とバックアップの保存で使う。

use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};

/// 保存先と同じフォルダに作る一時ファイル。[`StagedFile::commit`] せずに破棄すると削除する。
///
/// Windows では開いているファイルの削除と rename が失敗するため、書き込みに使った
/// `File` は commit と破棄の前に必ず閉じておくこと。
pub(crate) struct StagedFile {
    target: PathBuf,
    temp: PathBuf,
}

impl StagedFile {
    /// 一時ファイルを作り、書き込み用の `File` とともに返す。
    /// 既存の保存先に書き込めない場合（読み取り専用・使用中など）は、書き始める前に失敗する。
    pub(crate) fn create(path: &Path) -> io::Result<(Self, File)> {
        let target = resolve_target(path)?;
        // 元の名前に継ぎ足すと、ファイル名の長さの上限を超えることがある
        let temp = target.with_file_name(format!(".mcx-{}.part", uuid::Uuid::new_v4().simple()));
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        Ok((Self { target, temp }, file))
    }

    /// 書き込んだ内容をディスクへ確定させてから、保存先を置き換える。
    pub(crate) fn commit(self) -> io::Result<()> {
        OpenOptions::new()
            .write(true)
            .open(&self.temp)?
            .sync_all()?;
        fs::rename(&self.temp, &self.target)
    }
}

impl Drop for StagedFile {
    fn drop(&mut self) {
        // commit した後は rename 済みで残っていないため、失敗は無視する
        let _ = fs::remove_file(&self.temp);
    }
}

/// 既存のファイルを置き換えられるかを、開いて確かめる。
fn open_for_replace(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const GENERIC_WRITE: u32 = 0x4000_0000;
        const DELETE: u32 = 0x0001_0000;
        // 他のアプリが削除の共有なしで開いていると rename だけが失敗するため、削除の権限も要求する
        options.access_mode(GENERIC_WRITE | DELETE);
    }
    options.write(true).open(path)
}

/// 実際に置き換えるファイルを返す。シンボリックリンクはリンクを残し、リンク先を置き換える
/// （リンク先が無いリンクは、リンク自体を置き換える）。
fn resolve_target(path: &Path) -> io::Result<PathBuf> {
    match open_for_replace(path) {
        Ok(_) if path.is_symlink() => fs::canonicalize(path),
        Ok(_) => Ok(path.to_path_buf()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(path.to_path_buf()),
        Err(e) => Err(e),
    }
}

/// `write` が書いた内容で `path` を置き換える。失敗したら `path` は変更しない。
#[cfg(any(desktop, test))]
pub(crate) fn write_replacing(
    path: &Path,
    write: impl FnOnce(&mut File) -> io::Result<()>,
) -> io::Result<()> {
    let (staged, mut file) = StagedFile::create(path)?;
    write(&mut file)?;
    drop(file);
    staged.commit()
}

/// `bytes` で `path` を置き換える。失敗したら `path` は変更しない。
#[cfg(any(desktop, test))]
pub(crate) fn replace_with(path: &Path, bytes: &[u8]) -> io::Result<()> {
    write_replacing(path, |file| io::Write::write_all(file, bytes))
}

#[cfg(all(test, not(target_os = "android")))]
mod tests {
    use std::io::Write;

    use super::*;

    fn file_names(dir: &Path) -> Vec<String> {
        fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect()
    }

    #[test]
    fn 書き込みが途中で失敗しても元のファイルが残り一時ファイルは残らない() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.json");
        fs::write(&path, b"original").unwrap();

        let result = write_replacing(&path, |file| {
            file.write_all(b"partial")?;
            Err(io::Error::other("disk full"))
        });

        assert!(result.is_err());
        assert_eq!(fs::read(&path).unwrap(), b"original");
        assert_eq!(file_names(dir.path()), ["a.json"]);
    }

    #[test]
    fn 新しい保存先にも書き込める() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.json");

        replace_with(&path, b"new").unwrap();

        assert_eq!(fs::read(&path).unwrap(), b"new");
        assert_eq!(file_names(dir.path()), ["a.json"]);
    }

    #[test]
    fn 長さの上限に近い名前の保存先にも書き込める() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(format!("{}.mp4", "a".repeat(240)));

        // Windows はパス全体の長さの上限で作れないことがある
        if fs::write(&path, b"old").is_err() {
            return;
        }
        replace_with(&path, b"new").unwrap();

        assert_eq!(fs::read(&path).unwrap(), b"new");
    }

    #[test]
    fn 読み取り専用の既存ファイルは書き始める前に失敗し変更しない() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.json");
        fs::write(&path, b"original").unwrap();
        let writable = fs::metadata(&path).unwrap().permissions();
        let mut readonly = writable.clone();
        readonly.set_readonly(true);
        fs::set_permissions(&path, readonly).unwrap();
        // root で実行すると読み取り専用でも書き込めるため、確かめられない
        let is_enforced = OpenOptions::new().write(true).open(&path).is_err();

        let mut started = false;
        let result = write_replacing(&path, |_| {
            started = true;
            Ok(())
        });

        fs::set_permissions(&path, writable).unwrap();
        if is_enforced {
            assert!(result.is_err());
            assert!(!started);
            assert_eq!(fs::read(&path).unwrap(), b"original");
        }
    }

    #[cfg(windows)]
    #[test]
    fn 他のアプリが開いていて置き換えられないファイルは書き始める前に失敗する() {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_SHARE_READ_WRITE: u32 = 0x1 | 0x2;

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.mp4");
        fs::write(&path, b"original").unwrap();
        let _in_use = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ_WRITE)
            .open(&path)
            .unwrap();

        let mut started = false;
        let result = write_replacing(&path, |_| {
            started = true;
            Ok(())
        });

        assert!(result.is_err());
        assert!(!started);
        assert_eq!(fs::read(&path).unwrap(), b"original");
        assert_eq!(file_names(dir.path()), ["a.mp4"]);
    }

    #[cfg(unix)]
    #[test]
    fn シンボリックリンクはリンクを残してリンク先を置き換える() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("real.json");
        let link = dir.path().join("link.json");
        fs::write(&real, b"original").unwrap();
        std::os::unix::fs::symlink(&real, &link).unwrap();

        replace_with(&link, b"new").unwrap();

        assert!(link.is_symlink());
        assert_eq!(fs::read(&real).unwrap(), b"new");
    }
}
