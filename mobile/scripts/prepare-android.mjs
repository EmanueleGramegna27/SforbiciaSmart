/**
 * Script automatico di preparazione Android per Google Play Console (eseguito su Codemagic / CI o PC locale).
 *
 * Cosa fa automaticamente dopo `npx cap add android && npx cap sync android`:
 * 1. Aggiorna `android/variables.gradle` a `minSdkVersion = 24`, `compileSdkVersion = 36` e `targetSdkVersion = 36` (Android 16, obbligatorio su Google Play) e aggiunge `android.suppressUnsupportedCompileSdk=36` in `gradle.properties`
 * 2. Genera automaticamente icone Android ridimensionate alle esatte densità `mipmap-mdpi..xxxhdpi` + Adaptive Icon foreground con safe-zone centrata su sfondo `#1a3a8f` (zero ritagli sulla home screen)
 * 3. Configura tema, colori brand `#1a3a8f`/`#f8f9fc` e Splash Screen nativa Android 7–15 (`colors.xml`, `styles.xml`, `values-v31/styles.xml`, `drawable/splash.xml`)
 * 4. Aggiorna `AndroidManifest.xml` (solo permessi necessari: `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `CAMERA` con `required="false"`) e `res/xml/file_paths.xml` per `FileProvider`
 * 5. Aggiorna `MainActivity.java` con:
 *    - Gestione nativa Edge-to-Edge Android 15 (`WindowCompat` + `WindowInsetsCompat` per status bar, fotocamera, barra navigazione e tastiera IME + icone scure leggibili)
 *    - Gestione automatica `WebChromeClient.onPermissionRequest` + permessi runtime Android per Microfono (Prenotazione Vocale AI) e Fotocamera (Specchio Look AI)
 *    - Ponte nativo sicuro `SforbiciaAndroidExport` (`FileProvider` + Share/Save Sheet Android) per PDF, Excel, QR Code e foto Look AI
 *    - Gestione nativa tasto/gesto Indietro (`OnBackPressedCallback`) collegata all'app + doppio tocco per uscire
 * 6. Aggiorna `android/app/build.gradle` con `versionCode`, `versionName "1.0"` e firma release automatica `.aab` (Codemagic keystore)
 */
import fs from "fs";
import path from "path";
import zlib from "zlib";

const rootDir = process.cwd();
const androidDir = path.join(rootDir, "android");
const appDir = path.join(androidDir, "app");
const resDir = path.join(appDir, "src", "main", "res");
const buildNumber =
  parseInt(String(process.env.PROJECT_BUILD_NUMBER || process.env.BUILD_NUMBER || "1").trim(), 10) || 1;

if (!fs.existsSync(appDir)) {
  console.error("[prepare-android] Cartella android/app non trovata. Esegui prima: npx cap add android");
  process.exit(1);
}

// ============================================================================
// Pure-Node PNG Decoder / Bilinear Resizer / Encoder (zero dipendenze esterne)
// ============================================================================
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePngToRgba(pngBuffer) {
  if (pngBuffer.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    throw new Error("File PNG non valido");
  }
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];
  let offset = 8;

  while (offset < pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.toString("ascii", offset + 4, offset + 8);
    const data = pngBuffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }

  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Formato PNG non supportato (bitDepth=${bitDepth}, colorType=${colorType})`);
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const raw = Buffer.alloc(height * stride);

  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (stride + 1)];
    const srcRowStart = y * (stride + 1) + 1;
    const dstRowStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = inflated[srcRowStart + x];
      const left = x >= bpp ? raw[dstRowStart + x - bpp] : 0;
      const up = y > 0 ? raw[dstRowStart - stride + x] : 0;
      const upLeft = y > 0 && x >= bpp ? raw[dstRowStart - stride + x - bpp] : 0;
      let recon = val;
      if (filter === 1) recon = (val + left) & 0xff;
      else if (filter === 2) recon = (val + up) & 0xff;
      else if (filter === 3) recon = (val + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paethPredictor(left, up, upLeft)) & 0xff;
      raw[dstRowStart + x] = recon;
    }
  }

  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0, j = 0; i < raw.length; i += bpp, j += 4) {
    rgba[j] = raw[i];
    rgba[j + 1] = raw[i + 1];
    rgba[j + 2] = raw[i + 2];
    rgba[j + 3] = bpp === 4 ? raw[i + 3] : 255;
  }
  return { width, height, rgba };
}

function resizeRgbaBox(src, dstW, dstH) {
  const dst = Buffer.alloc(dstW * dstH * 4);
  const scaleX = src.width / dstW;
  const scaleY = src.height / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy0 = y * scaleY;
    const sy1 = Math.min(src.height, (y + 1) * scaleY);
    const iy0 = Math.floor(sy0);
    const iy1 = Math.max(iy0 + 1, Math.ceil(sy1));

    for (let x = 0; x < dstW; x++) {
      const sx0 = x * scaleX;
      const sx1 = Math.min(src.width, (x + 1) * scaleX);
      const ix0 = Math.floor(sx0);
      const ix1 = Math.max(ix0 + 1, Math.ceil(sx1));

      let r = 0, g = 0, b = 0, a = 0, count = 0;
      for (let sy = iy0; sy < iy1 && sy < src.height; sy++) {
        for (let sx = ix0; sx < ix1 && sx < src.width; sx++) {
          const idx = (sy * src.width + sx) * 4;
          r += src.rgba[idx];
          g += src.rgba[idx + 1];
          b += src.rgba[idx + 2];
          a += src.rgba[idx + 3];
          count++;
        }
      }
      const dIdx = (y * dstW + x) * 4;
      dst[dIdx] = Math.round(r / count);
      dst[dIdx + 1] = Math.round(g / count);
      dst[dIdx + 2] = Math.round(b / count);
      dst[dIdx + 3] = Math.round(a / count);
    }
  }
  return { width: dstW, height: dstH, rgba: dst };
}

function createPaddedAdaptiveForeground(src, canvasSize, innerRatio, bgRgb) {
  const innerSize = Math.max(1, Math.round(canvasSize * innerRatio));
  const scaled = resizeRgbaBox(src, innerSize, innerSize);
  const canvas = Buffer.alloc(canvasSize * canvasSize * 4);

  for (let i = 0; i < canvas.length; i += 4) {
    canvas[i] = bgRgb[0];
    canvas[i + 1] = bgRgb[1];
    canvas[i + 2] = bgRgb[2];
    canvas[i + 3] = 255;
  }

  const offset = Math.floor((canvasSize - innerSize) / 2);
  for (let y = 0; y < innerSize; y++) {
    for (let x = 0; x < innerSize; x++) {
      const sIdx = (y * innerSize + x) * 4;
      const dIdx = ((y + offset) * canvasSize + (x + offset)) * 4;
      canvas[dIdx] = scaled.rgba[sIdx];
      canvas[dIdx + 1] = scaled.rgba[sIdx + 1];
      canvas[dIdx + 2] = scaled.rgba[sIdx + 2];
      canvas[dIdx + 3] = scaled.rgba[sIdx + 3];
    }
  }
  return { width: canvasSize, height: canvasSize, rgba: canvas };
}

function encodePngFromRgba(img) {
  function makeChunk(type, data) {
    const typeBuf = Buffer.from(type, "ascii");
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowStride = img.width * 4;
  const raw = Buffer.alloc(img.height * (rowStride + 1));
  for (let y = 0; y < img.height; y++) {
    raw[y * (rowStride + 1)] = 0; // filter None
    img.rgba.copy(raw, y * (rowStride + 1) + 1, y * rowStride, (y + 1) * rowStride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ============================================================================
// 1. Aggiorna android/variables.gradle a minSdk=24, compileSdk=36, targetSdk=36 (Android 16)
// ============================================================================
const variablesGradlePath = path.join(androidDir, "variables.gradle");
if (fs.existsSync(variablesGradlePath)) {
  let varsGradle = fs.readFileSync(variablesGradlePath, "utf8");
  varsGradle = varsGradle.replace(/compileSdkVersion\s*=\s*\d+/g, "compileSdkVersion = 36");
  varsGradle = varsGradle.replace(/targetSdkVersion\s*=\s*\d+/g, "targetSdkVersion = 36");
  varsGradle = varsGradle.replace(/minSdkVersion\s*=\s*\d+/g, "minSdkVersion = 24");
  fs.writeFileSync(variablesGradlePath, varsGradle, "utf8");
  console.log("[prepare-android] Aggiornato variables.gradle (minSdk=24, compileSdk=36, targetSdk=36)");
}

// Garantisce compatibilità AGP 8.2.x (Capacitor 6) con compileSdk=36 senza blocchi Gradle
const gradlePropsPath = path.join(androidDir, "gradle.properties");
if (fs.existsSync(gradlePropsPath)) {
  let props = fs.readFileSync(gradlePropsPath, "utf8");
  if (!props.includes("android.suppressUnsupportedCompileSdk")) {
    props = `${props.trimEnd()}\nandroid.suppressUnsupportedCompileSdk=36\n`;
    fs.writeFileSync(gradlePropsPath, props, "utf8");
    console.log("[prepare-android] Aggiunto android.suppressUnsupportedCompileSdk=36 in android/gradle.properties");
  }
}

// ============================================================================
// 2. Genera icone mipmap-* ridimensionate + Adaptive Icon Foreground safe-zone
// ============================================================================
const iconSrc = path.join(rootDir, "mobile", "ios", "AppIcon-1024.png");
if (fs.existsSync(iconSrc) && fs.existsSync(resDir)) {
  try {
    const decoded = decodePngToRgba(fs.readFileSync(iconSrc));
    const brandBgRgb = [decoded.rgba[0], decoded.rgba[1], decoded.rgba[2]];
    const mipmapSpecs = [
      { dir: "mipmap-mdpi", launcher: 48, foreground: 108 },
      { dir: "mipmap-hdpi", launcher: 72, foreground: 162 },
      { dir: "mipmap-xhdpi", launcher: 96, foreground: 216 },
      { dir: "mipmap-xxhdpi", launcher: 144, foreground: 324 },
      { dir: "mipmap-xxxhdpi", launcher: 192, foreground: 432 },
    ];

    for (const spec of mipmapSpecs) {
      const targetDir = path.join(resDir, spec.dir);
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }
      const launcherPng = encodePngFromRgba(resizeRgbaBox(decoded, spec.launcher, spec.launcher));
      // 66% safe zone centrata su sfondo #1a3a8f per evitare ritagli Adaptive Icon (cerchio/squircle/splash)
      const foregroundPng = encodePngFromRgba(
        createPaddedAdaptiveForeground(decoded, spec.foreground, 0.66, brandBgRgb)
      );
      fs.writeFileSync(path.join(targetDir, "ic_launcher.png"), launcherPng);
      fs.writeFileSync(path.join(targetDir, "ic_launcher_round.png"), launcherPng);
      fs.writeFileSync(path.join(targetDir, "ic_launcher_foreground.png"), foregroundPng);
    }
    console.log("[prepare-android] Generate icone mipmap-* ridimensionate + Adaptive Icon safe-zone (66%)");
  } catch (err) {
    console.warn("[prepare-android] Fallback copia icona diretta:", err?.message || err);
    for (const dirName of ["mipmap-mdpi", "mipmap-hdpi", "mipmap-xhdpi", "mipmap-xxhdpi", "mipmap-xxxhdpi"]) {
      const targetDir = path.join(resDir, dirName);
      if (fs.existsSync(targetDir)) {
        for (const fileName of ["ic_launcher.png", "ic_launcher_round.png", "ic_launcher_foreground.png"]) {
          fs.copyFileSync(iconSrc, path.join(targetDir, fileName));
        }
      }
    }
  }
}

// ============================================================================
// 3. Configura colori brand, Adaptive Icon background e Splash Screen Android 7-15
// ============================================================================
if (fs.existsSync(resDir)) {
  const valuesDir = path.join(resDir, "values");
  const valuesV31Dir = path.join(resDir, "values-v31");
  const drawableDir = path.join(resDir, "drawable");
  fs.mkdirSync(valuesDir, { recursive: true });
  fs.mkdirSync(valuesV31Dir, { recursive: true });
  fs.mkdirSync(drawableDir, { recursive: true });

  const mipmapAnydpiDir = path.join(resDir, "mipmap-anydpi-v26");
  fs.mkdirSync(mipmapAnydpiDir, { recursive: true });

  // Rimuove eventuali vecchi splash.png e ic_launcher_background.xml di default Capacitor
  for (const entry of fs.readdirSync(resDir)) {
    if (entry === "drawable" || entry.startsWith("drawable-")) {
      for (const legacyFile of ["splash.png", "ic_launcher_background.xml", "ic_launcher_foreground.xml"]) {
        const legacyPath = path.join(resDir, entry, legacyFile);
        if (fs.existsSync(legacyPath)) {
          fs.unlinkSync(legacyPath);
        }
      }
    }
  }

  fs.writeFileSync(
    path.join(valuesDir, "ic_launcher_background.xml"),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#1A3A8F</color>
</resources>
`,
    "utf8"
  );

  const adaptiveIconXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
`;
  fs.writeFileSync(path.join(mipmapAnydpiDir, "ic_launcher.xml"), adaptiveIconXml, "utf8");
  fs.writeFileSync(path.join(mipmapAnydpiDir, "ic_launcher_round.xml"), adaptiveIconXml, "utf8");

  fs.writeFileSync(
    path.join(valuesDir, "colors.xml"),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="colorPrimary">#1A3A8F</color>
    <color name="colorPrimaryDark">#132C6E</color>
    <color name="colorAccent">#1A3A8F</color>
    <color name="sforbicia_bg">#F8F9FC</color>
    <color name="sforbicia_brand">#1A3A8F</color>
    <color name="sforbicia_white">#FFFFFF</color>
</resources>
`,
    "utf8"
  );

  fs.writeFileSync(
    path.join(drawableDir, "splash.xml"),
    `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:drawable="@color/sforbicia_brand" />
    <item
        android:width="180dp"
        android:height="180dp"
        android:gravity="center"
        android:drawable="@mipmap/ic_launcher_foreground" />
</layer-list>
`,
    "utf8"
  );

  fs.writeFileSync(
    path.join(valuesDir, "styles.xml"),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme" parent="Theme.AppCompat.Light.DarkActionBar">
        <item name="colorPrimary">@color/colorPrimary</item>
        <item name="colorPrimaryDark">@color/colorPrimaryDark</item>
        <item name="colorAccent">@color/colorAccent</item>
    </style>

    <style name="AppTheme.NoActionBar" parent="Theme.AppCompat.Light.NoActionBar">
        <item name="windowActionBar">false</item>
        <item name="windowNoTitle">true</item>
        <item name="android:background">@null</item>
        <item name="android:windowBackground">@color/sforbicia_bg</item>
        <item name="android:statusBarColor">@color/sforbicia_white</item>
        <item name="android:navigationBarColor">@color/sforbicia_bg</item>
        <item name="android:windowLightStatusBar">true</item>
    </style>

    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="android:background">@drawable/splash</item>
        <item name="android:statusBarColor">@color/sforbicia_brand</item>
        <item name="android:navigationBarColor">@color/sforbicia_brand</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>
    </style>
</resources>
`,
    "utf8"
  );

  // Android 12+ Splash Screen API ufficiale
  fs.writeFileSync(
    path.join(valuesV31Dir, "styles.xml"),
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="android:windowSplashScreenBackground">@color/sforbicia_brand</item>
        <item name="android:windowSplashScreenAnimatedIcon">@mipmap/ic_launcher_foreground</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>
    </style>
</resources>
`,
    "utf8"
  );

  // FileProvider paths per export PDF / Excel / QR Code / Foto Look AI
  const xmlDir = path.join(resDir, "xml");
  fs.mkdirSync(xmlDir, { recursive: true });
  const filePathsXml = path.join(xmlDir, "file_paths.xml");
  if (fs.existsSync(filePathsXml)) {
    let fp = fs.readFileSync(filePathsXml, "utf8");
    if (!fp.includes("shared_exports")) {
      fp = fp.replace(
        "</paths>",
        `    <cache-path name="sforbicia_exports" path="shared_exports/" />\n</paths>`
      );
      fs.writeFileSync(filePathsXml, fp, "utf8");
    }
  } else {
    fs.writeFileSync(
      filePathsXml,
      `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-path name="my_images" path="." />
    <cache-path name="my_cache_images" path="." />
    <cache-path name="sforbicia_exports" path="shared_exports/" />
</paths>
`,
      "utf8"
    );
  }
  console.log("[prepare-android] Configurati colori brand, tema light status bar, Splash Screen Android 7-15 e FileProvider paths");
}

// ============================================================================
// 4. Aggiorna AndroidManifest.xml (solo permessi Camera & Microfono non obbligatori)
// ============================================================================
const manifestPath = path.join(appDir, "src", "main", "AndroidManifest.xml");
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, "utf8");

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
  console.log("[prepare-android] Aggiornato AndroidManifest.xml con permessi Microfono/Camera (required=false)");
}

// ============================================================================
// 5. Aggiorna MainActivity.java: Edge-to-Edge Android 15 + Permissions + Export Bridge + Back Button
// ============================================================================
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
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int REQ_WEBVIEW_PERMISSIONS = 9401;
    private static final int MAX_EXPORT_BASE64_LENGTH = 26 * 1024 * 1024;
    private static final long BACK_PRESS_EXIT_WINDOW_MS = 2000L;

    private PermissionRequest pendingWebPermissionRequest = null;
    private long lastBackPressedAt = 0L;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureEdgeToEdgeAndSystemBars();
        configureWebViewBridges();
        configureBackNavigation();
    }

    private void configureEdgeToEdgeAndSystemBars() {
        Window window = getWindow();
        if (window == null) return;

        WindowCompat.setDecorFitsSystemWindows(window, false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }

        window.setStatusBarColor(Color.WHITE);
        window.setNavigationBarColor(Color.parseColor("#F8F9FC"));

        View decorView = window.getDecorView();
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decorView);
        if (controller != null) {
            controller.setAppearanceLightStatusBars(true);
            controller.setAppearanceLightNavigationBars(true);
        }

        final View contentRoot = findViewById(android.R.id.content);
        if (contentRoot != null) {
            contentRoot.setBackgroundColor(Color.WHITE);
            ViewCompat.setOnApplyWindowInsetsListener(contentRoot, (view, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars()
                        | WindowInsetsCompat.Type.displayCutout()
                        | WindowInsetsCompat.Type.ime()
                );
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(contentRoot);
        }
    }

    private void configureWebViewBridges() {
        if (this.bridge == null || this.bridge.getWebView() == null) {
            return;
        }
        WebView webView = this.bridge.getWebView();
        webView.setBackgroundColor(Color.parseColor("#F8F9FC"));
        webView.addJavascriptInterface(new AndroidExportBridge(), "SforbiciaAndroidExport");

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

    private void configureBackNavigation() {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (bridge != null && bridge.getWebView() != null) {
                    final WebView webView = bridge.getWebView();
                    webView.evaluateJavascript(
                        "(function(){try{return !!(window.__sforbiciaHandleAndroidBack && window.__sforbiciaHandleAndroidBack());}catch(e){return false;}})()",
                        result -> {
                            if ("true".equals(result)) {
                                return;
                            }
                            if (webView.canGoBack()) {
                                webView.goBack();
                                return;
                            }
                            handleDoubleTapExit();
                        }
                    );
                } else {
                    handleDoubleTapExit();
                }
            }
        });
    }

    private void handleDoubleTapExit() {
        long now = System.currentTimeMillis();
        if (now - lastBackPressedAt < BACK_PRESS_EXIT_WINDOW_MS) {
            finish();
        } else {
            lastBackPressedAt = now;
            Toast.makeText(
                MainActivity.this,
                "Premi di nuovo Indietro per uscire",
                Toast.LENGTH_SHORT
            ).show();
        }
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

    public class AndroidExportBridge {
        @JavascriptInterface
        public boolean exportBase64File(
            final String base64Data,
            final String fileName,
            final String mimeType,
            final String title
        ) {
            if (base64Data == null || base64Data.isEmpty() || base64Data.length() > MAX_EXPORT_BASE64_LENGTH) {
                return false;
            }
            try {
                String cleanBase64 = base64Data;
                int commaIdx = cleanBase64.indexOf(',');
                if (commaIdx >= 0) {
                    cleanBase64 = cleanBase64.substring(commaIdx + 1);
                }
                final byte[] fileBytes = Base64.decode(cleanBase64, Base64.DEFAULT);
                if (fileBytes == null || fileBytes.length == 0) {
                    return false;
                }

                String rawName = (fileName == null || fileName.trim().isEmpty()) ? "sforbiciasmart_file" : fileName.trim();
                String safeName = rawName.replaceAll("[^a-zA-Z0-9._-]", "_");
                while (safeName.contains("..")) {
                    safeName = safeName.replace("..", "_");
                }
                if (safeName.startsWith(".")) {
                    safeName = "file_" + safeName.substring(1);
                }
                if (safeName.length() > 120) {
                    safeName = safeName.substring(safeName.length() - 120);
                }
                final String finalSafeName = safeName;

                final File exportDir = new File(getCacheDir(), "shared_exports");
                if (!exportDir.exists() && !exportDir.mkdirs()) {
                    return false;
                }
                pruneOldExports(exportDir);

                final File outFile = new File(exportDir, finalSafeName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(fileBytes);
                    fos.flush();
                }

                final String safeMime = (mimeType == null || mimeType.trim().isEmpty())
                    ? "application/octet-stream"
                    : mimeType.trim();
                final String chooserTitle = (title == null || title.trim().isEmpty())
                    ? "Salva o condividi file"
                    : title.trim();

                final Uri contentUri = FileProvider.getUriForFile(
                    MainActivity.this,
                    getPackageName() + ".fileprovider",
                    outFile
                );

                mainHandler.post(() -> {
                    try {
                        Intent shareIntent = new Intent(Intent.ACTION_SEND);
                        shareIntent.setType(safeMime);
                        shareIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                        shareIntent.putExtra(Intent.EXTRA_SUBJECT, finalSafeName);
                        shareIntent.setClipData(ClipData.newRawUri(finalSafeName, contentUri));
                        shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        Intent chooser = Intent.createChooser(shareIntent, chooserTitle);
                        chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        startActivity(chooser);
                    } catch (Exception e) {
                        Toast.makeText(
                            MainActivity.this,
                            "Impossibile aprire il menu di condivisione file.",
                            Toast.LENGTH_SHORT
                        ).show();
                    }
                });
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        private void pruneOldExports(File dir) {
            File[] files = dir.listFiles();
            if (files == null || files.length <= 10) return;
            Arrays.sort(files, Comparator.comparingLong(File::lastModified));
            for (int i = 0; i < files.length - 10; i++) {
                //noinspection ResultOfMethodCallIgnored
                files[i].delete();
            }
        }
    }
}
`;
  fs.writeFileSync(mainActivityPath, mainActivityJava, "utf8");
  console.log(
    "[prepare-android] Aggiornato MainActivity.java (Edge-to-Edge Android 15, Camera/Mic permissions, File Export bridge, Back button)"
  );
}

// ============================================================================
// 6. Aggiorna android/app/build.gradle con versionCode, versionName e signingConfig release
// ============================================================================
const appBuildGradlePath = path.join(appDir, "build.gradle");
if (fs.existsSync(appBuildGradlePath)) {
  let gradle = fs.readFileSync(appBuildGradlePath, "utf8");

  gradle = gradle.replace(/versionCode\s+\d+/g, `versionCode ${buildNumber}`);
  gradle = gradle.replace(/versionName\s+"[^"]+"/g, `versionName "1.0"`);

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
  console.log(
    `[prepare-android] Aggiornato android/app/build.gradle (versionCode=${buildNumber}, versionName=1.0, release signing)`
  );
}
