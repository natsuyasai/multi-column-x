# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile

# tao (ndk_glue.rs) が env.call_method() で "getId" を文字列指定して呼び出す WryActivity のプロパティ。
# proguard-wry.pro の WryActivity の -keep ルールに含まれていないため、リリースビルドで
# 難読化されると ndk_glue.rs:393 の unwrap() が JavaException でパニックしてクラッシュする。
-keepclassmembers class com.natsuyasai.multicolumnx.WryActivity {
    public int getId();
    public void setId(int);
}

# Rust (android_bridge.rs) が env.call_method() で文字列指定して呼び出す MainActivity のメソッド群。
# native 宣言ではないため proguard-wry.pro の native <methods> ルールでは保護されず、
# リリースビルドで難読化されると実行時に NoSuchMethodException でクラッシュする。
-keepclassmembers class com.natsuyasai.multicolumnx.MainActivity {
    public void launchAddAccount(java.lang.String);
    public void launchReauthAccount(java.lang.String, java.lang.String);
    public void scheduleProfileDeletion(java.lang.String);
    public java.lang.String storedAccountIds();
    public void runPendingProfileDeletions(java.lang.String);
    public void removeAccountSessions(java.lang.String);
    public void createColumnWebView(java.lang.String, java.lang.String, int, int, java.lang.String, boolean, java.lang.String);
    public void removeColumnWebView(java.lang.String);
    public void showColumnWebView(java.lang.String, int, int, int, int);
    public void hideColumnWebView(java.lang.String);
    public void evalInColumnWebView(java.lang.String, java.lang.String);
    public void createPopupWebView(java.lang.String, java.lang.String, java.lang.String, java.lang.String);
    public void removePopupWebView(java.lang.String);
    public void hidePopupWebView(java.lang.String);
    public boolean reshowPopupWebView(java.lang.String, java.lang.String);
    public void setAccountCookies(java.lang.String);
    public boolean isWebViewProfileSupported();
    public void launchComposeTweet();
    public java.lang.String downloadAndInstallApk(java.lang.String, java.lang.String);
    public void startBackupExport(java.lang.String, java.lang.String);
    public void startBackupImport(java.lang.String, long);
    public java.lang.String detectXUserId(java.lang.String);
    public void requestVideoNotificationPermission(long);
    public void pickVideoDestination(long, java.lang.String);
    public void writeVideoToDestination(long, java.lang.String, java.lang.String);
    public void deleteVideoDestination(java.lang.String);
    public boolean canShowVideoNotifications();
    public boolean openNotificationSettings();
    public void notifyVideoDownloadStarted();
    public void notifyVideoDownloadProgress(int, int, long, long);
    public void notifyVideoDownloadFinished();
    public void notifyVideoDownloadCompleted(java.lang.String);
    public void notifyVideoDownloadFailed();
    public void setSwipeBarOverlay(boolean, int, int, int, boolean);
    public void setSwipeBarFlash(java.lang.String);
    public void setMediaPopupActive(boolean);
    public void showMediaLayer(java.lang.String, java.lang.String);
}

# wry (main_pipe.rs) が env.call_method() で呼び出す RustWebView のカスタムメソッド。
# proguard-wry.pro に記載がないため難読化されると実行時に NoSuchMethodException でクラッシュする。
-keepclassmembers class com.natsuyasai.multicolumnx.RustWebView {
    public void clearAllBrowsingData();
    public java.lang.String getCookies(java.lang.String);
}

# 端末引き継ぎ用バックアップエージェント（OSがリフレクションでクラス名指定して呼び出すため必須）
-keep class com.natsuyasai.multicolumnx.backup.MultiColumnXBackupAgent { *; }
-keep class com.natsuyasai.multicolumnx.backup.BackupFileSelector { *; }
