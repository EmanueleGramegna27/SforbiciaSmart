/**
 * Script automatico di preparazione Android per Google Play Console (eseguito su Codemagic / CI o PC locale).
 *
 * Cosa fa automaticamente dopo `npx cap add android && npx cap sync android`:
 * 1. Aggiorna `android/variables.gradle` a `compileSdkVersion = 35` e `targetSdkVersion = 35` (Android 15, obbligatorio su Google Play)
 * 2. Copia l'icona ufficiale 1024x1024 di SforbiciaSmart in tutte le cartelle `mipmap-*` di Android
 * 3. Aggiorna `android/app/src/main/AndroidManifest.xml` con:
 *    - Permessi `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `CAMERA` e `<uses-feature android:required="false" />`
 *    - Deep-link `<intent-filter>` per `sforbiciasmart://oauth-callback`
 * 4. Aggiorna `MainActivity.java` con:
 *    - Ponte JavaScript `SforbiciaNativeOAuth` che apre `CustomTabsIntent` (Chrome Custom Tab nativa per evitare `403 disallowed_useragent` di Google OAuth)
 *    - Inoltro automatico di `sforbiciasmart://oauth-callback` a `window.dispatchEvent(new CustomEvent('sforbicia-native-oauth-callback', ...))`
 *    - Gestione automatica di `WebChromeClient.onPermissionRequest` + permessi runtime Android per Microfono (Prenotazione Vocale AI) e Fotocamera (Specchio Look AI)
 * 5. Aggiorna `android/app/build.gradle` con `versionCode`, `versionName "1.0"`, dipendenza `androidx.browser:browser:1.8.0` e firma release automatica `.aab`
 */
import fs from "fs";
import path from "path";

const rootDir = process.cwd();
const androidDir = path.join(rootDir, "android");
const appDir = path.join(androidDir, "app");
const buildNumber = parseInt(
  String(process.env.PROJECT_BUILD_NUMBER || process.env.BUILD_NUMBER || "1").trim(),
  10
) || 1;

if (!fs.existsSync(appDir)) {
  console.error("[prepare-android] Cartella android/app non trovata. Esegui prima: npx cap add android");
  process.exit(1);
}

// 1. Aggiorna android/variables.gradle a targetSdkVersion = 35 e compileSdkVersion = 35 (Android 15)
const variablesGradlePath = path.join(androidDir, "variables.gradle");
if (fs.existsSync(variablesGradlePath)) {
  let varsGradle = fs.readFileSync(variablesGradlePath, "utf8");
  varsGradle = varsGradle.replace(/compileSdkVersion\s*=\s*\d+/g, "compileSdkVersion = 35");
  varsGradle = varsGradle.replace(/targetSdkVersion\s*=\s*\d+/g, "targetSdkVersion = 35");
  varsGradle = varsGradle.replace(/minSdkVersion\s*=\s*\d+/g, "minSdkVersion = 24");
  fs.writeFileSync(variablesGradlePath, varsGradle, "utf8");
  console.log("[prepare-android] Aggiornato variables.gradle (minSdk=24, compileSdk=35, targetSdk=35)");
}

// 2. Copia l'icona SforbiciaSmart in tutte le cartelle mipmap-*
const iconSrc = path.join(rootDir, "mobile", "ios", "AppIcon-1024.png");
const resDir = path.join(appDir, "src", "main", "res");
if (fs.existsSync(iconSrc) && fs.existsSync(resDir)) {
  const mipmapDirs = [
    "mipmap-mdpi",
    "mipmap-hdpi",
    "mipmap-xhdpi",
    "mipmap-xxhdpi",
    "mipmap-xxxhdpi",
  ];
  for (const dirName of mipmapDirs) {
    const targetDir = path.join(resDir, dirName);
    if (fs.existsSync(targetDir)) {
      for (const fileName of ["ic_launcher.png", "ic_launcher_round.png", "ic_launcher_foreground.png"]) {
        const destFile = path.join(targetDir, fileName);
        fs.copyFileSync(iconSrc, destFile);
      }
    }
  }
  console.log("[prepare-android] Copiata icona ufficiale SforbiciaSmart nelle cartelle mipmap-*");
}

// 3. Aggiorna AndroidManifest.xml con permessi Microfono/Fotocamera e intent-filter sforbiciasmart://oauth-callback
const manifestPath = path.join(appDir, "src", "main", "AndroidManifest.xml");
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, "utf8");

  if (!manifest.includes("sforbiciasmart")) {
    const oauthIntentFilter = `
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="sforbiciasmart" android:host="oauth-callback" />
            </intent-filter>`;
    manifest = manifest.replace("</activity>", `${oauthIntentFilter}\n        </activity>`);
  }

  const permissionsBlock = `
    <uses-permission android:name="android.permission.RECORD_AUDIO" />
    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
    <uses-permission android:name="android.permission.CAMERA" />
    <uses-feature android:name="android.hardware.camera" android:required="false" />
    <uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />
    <uses-feature android:name="android.hardware.microphone" android:required="false" />`;

  if (!manifest.includes("android.permission.RECORD_AUDIO")) {
    manifest = manifest.replace("</manifest>", `${permissionsBlock}\n</manifest>`);
  }

  fs.writeFileSync(manifestPath, manifest, "utf8");
  console.log("[prepare-android] Aggiornato AndroidManifest.xml con permessi Microfono/Camera e deep-link sforbiciasmart://oauth-callback");
}

// 4. Aggiorna MainActivity.java con CustomTabs OAuth bridge + WebChromeClient onPermissionRequest per Microfono e Camera
const mainActivityPath = path.join(
  appDir,
  "src",
  "main",
  "java",
  "app",
  "sforbiciasmart",
  "gestionale",
  "MainActivity.java"
);
if (fs.existsSync(mainActivityPath)) {
  const mainActivityJava = `package app.sforbiciasmart.gestionale;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebView;
import androidx.annotation.NonNull;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int REQ_WEBVIEW_PERMISSIONS = 9401;
    private PermissionRequest pendingWebPermissionRequest = null;
    private boolean oauthTabOpened = false;
    private boolean oauthCallbackReceived = false;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureWebViewBridges();
        handleIncomingOAuthIntent(getIntent());
    }

    private void configureWebViewBridges() {
        if (this.bridge == null || this.bridge.getWebView() == null) {
            return;
        }
        WebView webView = this.bridge.getWebView();
        webView.addJavascriptInterface(new OAuthJsBridge(), "SforbiciaNativeOAuth");

        webView.setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                if (request == null) return;
                List<String> needed = new ArrayList<>();
                for (String res : request.getResources()) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                        if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                                != PackageManager.PERMISSION_GRANTED) {
                            needed.add(Manifest.permission.RECORD_AUDIO);
                        }
                    } else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                        if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA)
                                != PackageManager.PERMISSION_GRANTED) {
                            needed.add(Manifest.permission.CAMERA);
                        }
                    }
                }
                if (needed.isEmpty()) {
                    mainHandler.post(() -> request.grant(request.getResources()));
                } else {
                    pendingWebPermissionRequest = request;
                    ActivityCompat.requestPermissions(
                        MainActivity.this,
                        needed.toArray(new String[0]),
                        REQ_WEBVIEW_PERMISSIONS
                    );
                }
            }
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_WEBVIEW_PERMISSIONS && pendingWebPermissionRequest != null) {
            final PermissionRequest req = pendingWebPermissionRequest;
            pendingWebPermissionRequest = null;
            boolean allGranted = grantResults.length > 0;
            for (int r : grantResults) {
                if (r != PackageManager.PERMISSION_GRANTED) {
                    allGranted = false;
                    break;
                }
            }
            if (allGranted) {
                mainHandler.post(() -> req.grant(req.getResources()));
            } else {
                mainHandler.post(req::deny);
            }
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingOAuthIntent(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        if (oauthTabOpened && !oauthCallbackReceived) {
            oauthTabOpened = false;
            long[] delays = new long[]{350L, 800L};
            for (long d : delays) {
                mainHandler.postDelayed(() -> {
                    if (!oauthCallbackReceived && bridge != null && bridge.getWebView() != null) {
                        bridge.getWebView().evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('sforbicia-native-oauth-cancelled'));",
                            null
                        );
                    }
                }, d);
            }
        }
    }

    private void handleIncomingOAuthIntent(Intent intent) {
        if (intent == null) return;
        Uri data = intent.getData();
        if (data != null && "sforbiciasmart".equalsIgnoreCase(data.getScheme())) {
            oauthCallbackReceived = true;
            oauthTabOpened = false;
            final String rawUrl = data.toString()
                .replace("\\\\", "\\\\\\\\")
                .replace("'", "\\\\'");
            final String js = "window.__sforbiciaLastOAuthCallbackUrl = '" + rawUrl + "'; " +
                "window.dispatchEvent(new CustomEvent('sforbicia-native-oauth-callback', { detail: { url: '" + rawUrl + "' } }));";
            long[] delays = new long[]{0L, 250L, 600L};
            for (long d : delays) {
                mainHandler.postDelayed(() -> {
                    if (bridge != null && bridge.getWebView() != null) {
                        bridge.getWebView().evaluateJavascript(js, null);
                    }
                }, d);
            }
        }
    }

    public class OAuthJsBridge {
        @JavascriptInterface
        public void openOAuthSheet(final String url) {
            if (url == null || url.isEmpty()) return;
            mainHandler.post(() -> {
                try {
                    oauthCallbackReceived = false;
                    oauthTabOpened = true;
                    CustomTabsIntent customTabsIntent = new CustomTabsIntent.Builder()
                        .setShowTitle(true)
                        .build();
                    customTabsIntent.launchUrl(MainActivity.this, Uri.parse(url));
                } catch (Exception e) {
                    Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                    startActivity(browserIntent);
                }
            });
        }

        @JavascriptInterface
        public void closeOAuthSheet() {
            oauthTabOpened = false;
        }
    }
}
`;
  fs.writeFileSync(mainActivityPath, mainActivityJava, "utf8");
  console.log("[prepare-android] Aggiornato MainActivity.java con CustomTabs OAuth bridge e WebChromeClient onPermissionRequest");
}

// 5. Aggiorna android/app/build.gradle con versionCode, versionName, androidx.browser e signingConfig release
const appBuildGradlePath = path.join(appDir, "build.gradle");
if (fs.existsSync(appBuildGradlePath)) {
  let gradle = fs.readFileSync(appBuildGradlePath, "utf8");

  gradle = gradle.replace(/versionCode\s+\d+/g, `versionCode ${buildNumber}`);
  gradle = gradle.replace(/versionName\s+"[^"]+"/g, `versionName "1.0"`);

  if (!gradle.includes("androidx.browser:browser")) {
    gradle = gradle.replace(
      /dependencies\s*\{/,
      `dependencies {\n    implementation "androidx.browser:browser:1.8.0"`
    );
  }

  if (!gradle.includes("CM_KEYSTORE_PATH")) {
    gradle = gradle.replace(
      /release\s*\{/,
      `release {\n            if (System.getenv("CM_KEYSTORE_PATH")) {\n                signingConfig signingConfigs.release\n            }`
    );
    const signingBlock = `    signingConfigs {
        release {
            if (System.getenv("CM_KEYSTORE_PATH")) {
                storeFile file(System.getenv("CM_KEYSTORE_PATH"))
                storePassword System.getenv("CM_KEYSTORE_PASSWORD")
                keyAlias System.getenv("CM_KEY_ALIAS")
                keyPassword System.getenv("CM_KEY_PASSWORD")
            }
        }
    }
    buildTypes {`;
    gradle = gradle.replace(/buildTypes\s*\{/, signingBlock);
  }

  fs.writeFileSync(appBuildGradlePath, gradle, "utf8");
  console.log(`[prepare-android] Aggiornato android/app/build.gradle (versionCode=${buildNumber}, versionName=1.0, CustomTabs + release signing)`);
}
