import java.io.FileInputStream
import java.util.Properties

plugins {
  id("com.android.application")
  id("org.jetbrains.kotlin.android")
  id("rust")
}

val tauriProperties =
  Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
      propFile.inputStream().use { load(it) }
    }
  }

android {
  compileSdk = 36
  namespace = "com.natsuyasai.multicolumnx"
  defaultConfig {
    manifestPlaceholders["usesCleartextTraffic"] = "false"
    applicationId = "com.natsuyasai.multicolumnx"
    minSdk = 24
    targetSdk = 36
    versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
    versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
  }
  signingConfigs {
    create("release") {
      // keystore.properties は gitignore されており CI/デバッグ環境には存在しない。
      // 無い場合は署名設定を空のままにする（unit test や debug ビルドは署名不要のため
      // 構成時に null キャストで落ちないようにする）。リリース署名は本ファイルが存在する
      // 環境（ローカル/リリースCI でSecretsからキーストアとPropertiesを復元）でのみ適用される。
      val keystorePropertiesFile = rootProject.file("keystore.properties")
      if (keystorePropertiesFile.exists()) {
        val keystoreProperties = Properties()
        keystoreProperties.load(FileInputStream(keystorePropertiesFile))
        keyAlias = keystoreProperties["keyAlias"] as String
        keyPassword = keystoreProperties["password"] as String
        storeFile = file(keystoreProperties["storeFile"] as String)
        storePassword = keystoreProperties["password"] as String
      }
    }
  }
  buildTypes {
    getByName("debug") {
      manifestPlaceholders["usesCleartextTraffic"] = "true"
      isDebuggable = true
      isJniDebuggable = true
      isMinifyEnabled = false
      packaging {
        jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
        jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
        jniLibs.keepDebugSymbols.add("*/x86/*.so")
        jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
      }
    }
    getByName("release") {
      isMinifyEnabled = true
      signingConfig = signingConfigs.getByName("release")
      proguardFiles(
        *fileTree(".") { include("**/*.pro") }
          .plus(getDefaultProguardFile("proguard-android-optimize.txt"))
          .toList()
          .toTypedArray(),
      )
    }
  }
  buildFeatures {
    buildConfig = true
  }
  testOptions {
    // unit test で android.util.Log 等の android.jar スタブを no-op として扱う
    unitTests.isReturnDefaultValues = true
  }
  compileOptions {
    // kotlin の jvmTarget と一致させる（食い違うと Gradle がビルドを失敗させる）
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
}

kotlin {
  compilerOptions {
    jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
  }
}

rust {
  rootDirRel = "../../../"
}

dependencies {
  implementation("androidx.webkit:webkit:1.18.0")
  implementation("androidx.appcompat:appcompat:1.8.0")
  implementation("androidx.activity:activity-ktx:1.13.0")
  implementation("com.google.android.material:material:1.14.0")
  // tauri-android が推移的に持ち込む jackson 2.15.3 には既知の脆弱性がある（jackson-core 3 件 /
  // jackson-databind 12 件）。BOM で jackson の全モジュールを修正版の 2.18 系に揃える
  // （BOM は jackson-datatype-json-org なども同じ版に揃える）。
  // Tauri 側が jackson を更新したら、この指定は不要になるので見直すこと。
  implementation(platform("com.fasterxml.jackson:jackson-bom:2.18.13"))
  implementation("androidx.lifecycle:lifecycle-process:2.11.1")
  testImplementation("junit:junit:4.13.2")
  // BridgeMessages.kt が org.json.JSONObject を使う。android.jar の org.json はスタブ
  // （unitTests.isReturnDefaultValues 下でもメソッド本体が空）で JVM 単体テストでは動かないため、
  // 実装を持つ org.json:json を testImplementation で追加しテストクラスパス上で優先させる。
  testImplementation("org.json:json:20260814")
  // mockito-core は mockito-kotlin が推移的に要求する版より新しい版を明示する
  // （5.x は inline mock maker が既定で、MotionEvent 等の final クラスをモックできる）。
  testImplementation("org.mockito.kotlin:mockito-kotlin:6.4.0")
  testImplementation("org.mockito:mockito-core:5.25.0")
  // プロパティベーステスト。JUnit4 の @Test 内から
  // runBlocking 経由で forAll/checkAll を呼ぶ（kotest のテストランナーは使わない）。
  testImplementation("io.kotest:kotest-property:6.2.7")
  androidTestImplementation("androidx.test.ext:junit:1.3.0")
  androidTestImplementation("androidx.test.espresso:espresso-core:3.7.0")
}

apply(from = "tauri.build.gradle.kts")