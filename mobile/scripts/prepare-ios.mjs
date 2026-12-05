/**
 * Script automatico di preparazione iOS (eseguito su Mac cloud Codemagic / GitHub Actions o Mac locale).
 *
 * Cosa fa automaticamente dopo `npx cap add ios`:
 * 1. Copia `mobile/ios/PrivacyInfo.xcprivacy` dentro `ios/App/App/PrivacyInfo.xcprivacy` e `ios/App/App/public/PrivacyInfo.xcprivacy`
 * 2. Copia l'icona 1024x1024 RGB senza canale alpha in `ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png`
 * 3. Inserisce in `ios/App/App/Info.plist` i permessi Fotocamera, Galleria, Microfono, versione 1.0 e `ITSAppUsesNonExemptEncryption = false`
 * 4. Imposta `MARKETING_VERSION = 1.0`, `CURRENT_PROJECT_VERSION` e `IPHONEOS_DEPLOYMENT_TARGET = 15.0` in `project.pbxproj`
 * 5. Aggiorna `ios/App/Podfile` a `platform :ios, '15.0'` e imposta `IPHONEOS_DEPLOYMENT_TARGET = '15.0'` + `CODE_SIGNING_ALLOWED = 'NO'` su tutti i target CocoaPods
 */
import fs from "fs";
import path from "path";

const rootDir = process.cwd();
const iosAppDir = path.join(rootDir, "ios", "App", "App");
const podfilePath = path.join(rootDir, "ios", "App", "Podfile");
const pbxprojPath = path.join(rootDir, "ios", "App", "App.xcodeproj", "project.pbxproj");
const buildNumber = String(
  process.env.PROJECT_BUILD_NUMBER || process.env.BUILD_NUMBER || "1"
).trim();

if (!fs.existsSync(iosAppDir)) {
  console.error("[prepare-ios] Cartella ios/App/App non trovata. Esegui prima: npx cap add ios");
  process.exit(1);
}

// 1. Copia PrivacyInfo.xcprivacy
const privacySrc = path.join(rootDir, "mobile", "ios", "PrivacyInfo.xcprivacy");
const privacyDest = path.join(iosAppDir, "PrivacyInfo.xcprivacy");
const privacyPublicDest = path.join(iosAppDir, "public", "PrivacyInfo.xcprivacy");
if (fs.existsSync(privacySrc)) {
  fs.copyFileSync(privacySrc, privacyDest);
  if (fs.existsSync(path.join(iosAppDir, "public"))) {
    fs.copyFileSync(privacySrc, privacyPublicDest);
  }
  console.log("[prepare-ios] Copiato PrivacyInfo.xcprivacy -> ios/App/App/PrivacyInfo.xcprivacy");
}

// 2. Copia AppIcon-1024.png (RGB 24-bit senza alpha)
const iconSrc = path.join(rootDir, "mobile", "ios", "AppIcon-1024.png");
const iconSetDir = path.join(iosAppDir, "Assets.xcassets", "AppIcon.appiconset");
if (fs.existsSync(iconSrc) && fs.existsSync(iconSetDir)) {
  const iconDest = path.join(iconSetDir, "AppIcon-512@2x.png");
  fs.copyFileSync(iconSrc, iconDest);
  console.log("[prepare-ios] Copiata icona App Store 1024x1024 -> AppIcon-512@2x.png");
}

// 3. Aggiorna Info.plist con i permessi richiesti da Apple e ITSAppUsesNonExemptEncryption
const infoPlistPath = path.join(iosAppDir, "Info.plist");
if (fs.existsSync(infoPlistPath)) {
  let plist = fs.readFileSync(infoPlistPath, "utf8");
  const additions = [
    {
      key: "NSCameraUsageDescription",
      xml: `\t<key>NSCameraUsageDescription</key>\n\t<string>SforbiciaSmart utilizza la fotocamera per scattare foto dei clienti nello Specchio Virtuale Look AI.</string>`,
    },
    {
      key: "NSPhotoLibraryUsageDescription",
      xml: `\t<key>NSPhotoLibraryUsageDescription</key>\n\t<string>SforbiciaSmart accede alla galleria per caricare foto nello Specchio Virtuale Look AI e salvare i risultati.</string>`,
    },
    {
      key: "NSPhotoLibraryAddUsageDescription",
      xml: `\t<key>NSPhotoLibraryAddUsageDescription</key>\n\t<string>SforbiciaSmart salva nella galleria le anteprime generate dallo Specchio Virtuale Look AI.</string>`,
    },
    {
      key: "NSMicrophoneUsageDescription",
      xml: `\t<key>NSMicrophoneUsageDescription</key>\n\t<string>SforbiciaSmart utilizza il microfono per la Prenotazione Vocale AI degli appuntamenti in agenda.</string>`,
    },
    {
      key: "ITSAppUsesNonExemptEncryption",
      xml: `\t<key>ITSAppUsesNonExemptEncryption</key>\n\t<false/>`,
    },
  ];

  for (const item of additions) {
    if (!plist.includes(`<key>${item.key}</key>`)) {
      plist = plist.replace(/<\/dict>\s*<\/plist>/, `${item.xml}\n</dict>\n</plist>`);
    }
  }
  fs.writeFileSync(infoPlistPath, plist, "utf8");
  console.log("[prepare-ios] Aggiornato ios/App/App/Info.plist con permessi Camera/Microfono/Galleria e Encryption");
}

// 4. Aggiorna MARKETING_VERSION, CURRENT_PROJECT_VERSION e IPHONEOS_DEPLOYMENT_TARGET = 15.0 in project.pbxproj
if (fs.existsSync(pbxprojPath)) {
  let pbx = fs.readFileSync(pbxprojPath, "utf8");
  pbx = pbx.replace(/MARKETING_VERSION = [^;]+;/g, "MARKETING_VERSION = 1.0;");
  pbx = pbx.replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${buildNumber};`);
  pbx = pbx.replace(/IPHONEOS_DEPLOYMENT_TARGET = [^;]+;/g, "IPHONEOS_DEPLOYMENT_TARGET = 15.0;");
  fs.writeFileSync(pbxprojPath, pbx, "utf8");
  console.log(
    `[prepare-ios] Aggiornato project.pbxproj (MARKETING_VERSION=1.0, CURRENT_PROJECT_VERSION=${buildNumber}, IPHONEOS_DEPLOYMENT_TARGET=15.0)`
  );
}

// 5. Aggiorna Podfile a iOS 15.0 e disabilita Code Signing sui target secondari di CocoaPods
if (fs.existsSync(podfilePath)) {
  let podfile = fs.readFileSync(podfilePath, "utf8");
  podfile = podfile.replace(/13\.0/g, "15.0");
  podfile = podfile.replace(/14\.0/g, "15.0");

  if (!podfile.includes("CODE_SIGNING_ALLOWED")) {
    const podSigningSnippet = `  assertDeploymentTarget(installer)
  installer.pods_project.build_configurations.each do |config|
    config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '15.0'
  end
  installer.pods_project.targets.each do |target|
    target.build_configurations.each do |config|
      config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '15.0'
      config.build_settings['CODE_SIGNING_ALLOWED'] = 'NO'
      config.build_settings['CODE_SIGNING_REQUIRED'] = 'NO'
      config.build_settings['EXPANDED_CODE_SIGN_IDENTITY'] = ''
    end
  end`;
    if (podfile.includes("assertDeploymentTarget(installer)")) {
      podfile = podfile.replace("assertDeploymentTarget(installer)", podSigningSnippet);
    }
    fs.writeFileSync(podfilePath, podfile, "utf8");
    console.log(
      "[prepare-ios] Aggiornato ios/App/Podfile con IPHONEOS_DEPLOYMENT_TARGET=15.0 e CODE_SIGNING_ALLOWED=NO"
    );
  }
}
