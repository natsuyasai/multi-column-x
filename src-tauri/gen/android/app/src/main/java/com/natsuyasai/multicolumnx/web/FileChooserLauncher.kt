package com.natsuyasai.multicolumnx.web

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.util.Log
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import androidx.activity.result.ActivityResultCaller
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import com.natsuyasai.multicolumnx.util.FileChooserCallbackHolder
import com.natsuyasai.multicolumnx.util.normalizeAcceptTypes
import com.natsuyasai.multicolumnx.util.pickChooserUris
import com.natsuyasai.multicolumnx.util.startFileChooser

/**
 * `<input type="file">` のファイル選択（SAF）の起動と、結果の WebView への返却。
 *
 * [caller] の registerForActivityResult は Activity の生成完了前（onCreate 前）に呼ぶ必要があるため、
 * このクラスは Activity のプロパティ初期化子で生成すること。UI スレッドからのみ操作する。
 */
class FileChooserLauncher(
  caller: ActivityResultCaller,
) {
  // ファイル選択結果を受け取るまでコールバックを保持する。
  private val fileChooserCallbacks = FileChooserCallbackHolder<Array<Uri?>?>()

  // ファイル選択ダイアログ（SAF）。
  private val fileChooserLauncher: ActivityResultLauncher<Intent> =
    caller.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
      val callback = fileChooserCallbacks.consume() ?: return@registerForActivityResult
      // キャンセル等で RESULT_OK 以外の場合は null で解決する。
      // ここで解決しないと WebView 側が待ち続け、以降のファイル選択が無反応になる。
      if (result.resultCode != Activity.RESULT_OK) {
        Log.d(TAG, "fileChooserLauncher: resultCode=${result.resultCode} (not OK) -> resolve with null")
        callback(null)
        return@registerForActivityResult
      }
      // FileChooserParams.parseResult は intent.getData() しか見ないため、Google フォトなど
      // 選択結果を clipData にだけ入れて返すプロバイダの選択（単一選択でも）を取りこぼす。
      // そのため clipData があればそちらを優先し、無い場合のみ parseResult にフォールバックする。
      val clipData = result.data?.clipData
      val uris =
        pickChooserUris(
          clipItemCount = clipData?.itemCount ?: 0,
          clipItemAt = { i -> clipData?.getItemAt(i)?.uri },
          parsed = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data),
        )
      Log.d(
        TAG,
        "fileChooserLauncher: resultCode=${result.resultCode} " +
          "clipItemCount=${clipData?.itemCount ?: 0} resolvedUriCount=${uris?.size ?: 0}",
      )
      callback(uris)
    }

  // <input type="file"> のファイル選択。ネイティブ WebView の WebChromeClient は
  // これを実装しないと何も起こらない（デフォルト実装は false を返すだけ）ため、
  // SAF のファイル選択 Intent を起動して結果を filePathCallback へ返す。
  // カメラ撮影（capture 属性）は対象外で、常にファイル選択にフォールバックする。
  fun showFileChooser(
    filePathCallback: ValueCallback<Array<Uri?>?>,
    fileChooserParams: WebChromeClient.FileChooserParams,
  ): Boolean {
    val intent = fileChooserParams.createIntent()
    if (fileChooserParams.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) {
      intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
    }
    // createIntent() は acceptTypes の先頭1件しか type に反映しないため、
    // 複数指定時は EXTRA_MIME_TYPES で全 MIME を渡す（画像と動画の同時選択に必要）。
    val mimeTypes =
      normalizeAcceptTypes(fileChooserParams.acceptTypes) {
        MimeTypeMap.getSingleton().getMimeTypeFromExtension(it)
      }
    if (mimeTypes.size > 1) {
      intent.putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes)
    }
    if (intent.type.isNullOrEmpty() || intent.type?.startsWith(".") == true) {
      intent.type = mimeTypes.firstOrNull() ?: "*/*"
    }
    // 選択を開けない（選択アプリが無い・画面の破棄と重なったなど）ときは null で解決する。
    // 解決しないとページ側が待ち続けて以降のファイル選択が無反応になり、例外はアプリを落とす。
    // 自分で解決したときも true を返す（false だと WebView 側でも解決されて二重になるおそれがある）。
    return startFileChooser(
      set = { fileChooserCallbacks.set { uris -> filePathCallback.onReceiveValue(uris) } },
      launch = { fileChooserLauncher.launch(intent) },
      consume = { fileChooserCallbacks.consume()?.invoke(null) },
      onError = { e -> Log.w(TAG, "onShowFileChooser: failed to launch ${intent.type}: ${e.message}") },
    )
  }

  /** 未解決のファイル選択を null で解決する（画面の破棄で WebView 側が待ち続けないように）。 */
  fun resolvePendingWithNull() {
    fileChooserCallbacks.consume()?.invoke(null)
  }

  private companion object {
    // ログのタグは分離前（MainActivity）と同じにして、既存の logcat の絞り込みを変えない。
    private const val TAG = "MainActivity"
  }
}