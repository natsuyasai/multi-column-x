---
name: android-dev-setup
description: "Android ビルド・単体テストの環境準備（Windows の CARGO_HOME の移行、新しい git worktree での生成ファイルの準備、app の単体テストの実行）。Android のビルドやテストが環境起因で失敗したとき、新しい worktree で Android を扱うときに使う"
---

# Android の開発環境の準備 (android-dev-setup)

理由・背景は `docs/development/android-notes.md` を参照。

## CARGO_HOME の移行（Windows / PowerShell）

元のノート: docs/development/android-notes.md「プロジェクトと CARGO_HOME は同じドライブに置く」>「CARGO_HOME の移行手順（Windows / PowerShell）」

Windows で CARGO_HOME をプロジェクトと同じドライブへ移し、Android ビルドの `this and base files have different roots` を解消する手順

以下は移行先を `D:\.cargo` とする例。ビルド中のプロセス、エディタ、Android Studio を終了してから行う（Gradle デーモンは `src-tauri\gen\android` で `.\gradlew.bat --stop`）。

1. 既存のフォルダをコピーする（元は残す）。終了コードは 8 未満なら成功。

   ```powershell
   robocopy "$env:USERPROFILE\.cargo" D:\.cargo /E
   ```

   `bin` の `cargo.exe` などは `rustup.exe` へのシンボリックリンクになっていることがある。この `robocopy`（`/SL` なし）はリンクをリンク先の内容の実ファイルとしてコピーする。rustup のプロキシは実ファイルのコピーでも動作する。

2. PATH の `.cargo\bin` を差し替える。ユーザー PATH とシステム PATH の両方に入っている場合は両方を直す（システム PATH が先に検索される）。次はレジストリの値の型と `%...%` 表記を保って置き換える。

   ```powershell
   # ユーザー PATH
   $envKey = 'HKCU:\Environment'
   $key = Get-Item $envKey
   $path = $key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
   foreach ($old in "$env:USERPROFILE\.cargo\bin", '%USERPROFILE%\.cargo\bin') {
     $path = $path -replace [regex]::Escape($old), 'D:\.cargo\bin'
   }
   Set-ItemProperty $envKey -Name Path -Value $path -Type $key.GetValueKind('Path')
   ```

   システム PATH は、管理者として開いた PowerShell で `$envKey = 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Environment'` に変えて同じ内容を実行する。

3. ユーザー環境変数 `CARGO_HOME` を設定する。

   ```powershell
   [Environment]::SetEnvironmentVariable('CARGO_HOME', 'D:\.cargo', 'User')
   ```

4. サインアウトしてサインインし直す（起動済みのアプリとそこから開くシェルは古い環境変数のままになる）。

5. 旧フォルダの名前を変えてから、新しいシェルで確認する。名前を変えておくと、旧パスへの依存が残っていれば失敗して気付ける。

   ```powershell
   Rename-Item "$env:USERPROFILE\.cargo" .cargo.old
   $env:CARGO_HOME            # D:\.cargo
   (Get-Command cargo).Source # D:\.cargo\bin\cargo.exe
   cargo -V

   # リポジトリのルートで、旧パスを含むビルド生成物を消してから Android ビルド
   cargo clean --manifest-path src-tauri/Cargo.toml
   Remove-Item -Recurse -Force src-tauri\gen\android\app\build, src-tauri\gen\android\.kotlin -ErrorAction SilentlyContinue
   pnpm tauri:android:build:debug
   Get-Content src-tauri\gen\android\tauri.settings.gradle # すべて D:\.cargo を指すこと
   ```

   `tauri.settings.gradle` は git worktree ごとに生成されるため、他の worktree も再ビルドする（またはコピーし直す）まで旧パスを参照する。

6. 問題がなければ旧フォルダを削除する。PATH 以外に旧パスを直接書いている設定（エディタやフックなど）があれば、先に直す。

   ```powershell
   Remove-Item -Recurse -Force "$env:USERPROFILE\.cargo.old"
   ```

## 単体テストの実行と新しい worktree での準備

元のノート: docs/development/android-notes.md「Android の単体テスト実行」>「新しい git worktree での生成ファイル」

Android の単体テストの実行コマンドと、新しい git worktree での生成ファイルの準備

### 単体テストの実行

app モジュールの variant は universal フレーバー付きのため、`./gradlew.bat testDebugUnitTest` では **app のテストは実行されない**。`cd src-tauri/gen/android && ./gradlew.bat :app:testUniversalDebugUnitTest` を使うこと。

（補足: 文字列リソースのテストは `strings.xml` を `File` で読むため Gradle の入力に含まれず、リソースだけ変えると `testUniversalDebugUnitTest` が UP-TO-DATE になる。手元で確認するときは `:app:cleanTestUniversalDebugUnitTest` を併用する。）

### 新しい git worktree での生成ファイル

gitignore 対象の Android 生成ファイル（`src-tauri/gen/android/tauri.settings.gradle`、`src-tauri/gen/android/app/tauri.build.gradle.kts`、`src-tauri/gen/android/app/tauri.properties`）は新しい git worktree には存在せず、`pnpm format` の Kotlin 部や Android 単体テストが失敗する。元のリポジトリから同じパスへコピーすること。
