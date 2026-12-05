/**
 * Script automatico di preparazione iOS (eseguito su Mac cloud Codemagic / GitHub Actions o Mac locale).
 *
 * Cosa fa automaticamente dopo `npx cap add ios`:
 * 1. Copia `mobile/ios/PrivacyInfo.xcprivacy` dentro `ios/App/App/PrivacyInfo.xcprivacy`
 * 2. Copia l'icona 1024x1024 RGB senza canale alpha in `ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png`
 * 3. Inserisce in `ios/App/App/Info.plist` i permessi Fotocamera, Galleria, Microfono, versione 1.0 e `ITSAppUsesNonExemptEncryption = false`
 * 4. Crea `ios/App/App/App.entitlements` con Associated Domains (`applinks:sforbiciasmart.app`) e Sign in with Apple
 * 5. Imposta `MARKETING_VERSION = 1.0`, `CURRENT_PROJECT_VERSION` e `CODE_SIGN_ENTITLEMENTS = App/App.entitlements` in `project.pbxproj` senza usare `agvtool`
 */
import fs from "fs";
import path from "path";

const rootDir = process.cwd();
const iosAppDir = path.join(rootDir, "ios", "App", "App");
const pbxprojPath = path.join(rootDir, "ios", "App", "App.xcodeproj", "project.pbxproj");
const buildNumber = String(process.env.BUILD_NUMBER || "1").trim();

if (!fs.existsSync(iosAppDir)) {
  console.error("[prepare-ios] Cartella ios/App/App non trovata. Esegui prima: npx cap add ios");
  process.exit(1);
}

// 1. Copia PrivacyInfo.xcprivacy
const privacySrc = path.join(rootDir, "mobile", "ios", "PrivacyInfo.xcprivacy");
const privacyDest = path.join(iosAppDir, "PrivacyInfo.xcprivacy");
if (fs.existsSync(privacySrc)) {
  fs.copyFileSync(privacySrc, privacyDest);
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

// 4. Crea App.entitlements con Universal Links e Sign in with Apple
const entitlementsPath = path.join(iosAppDir, "App.entitlements");
const entitlementsXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>com.apple.developer.applesignin</key>
\t<array>
\t\t<string>Default</string>
\t</array>
\t<key>com.apple.developer.associated-domains</key>
\t<array>
\t\t<string>applinks:sforbiciasmart.app</string>
\t\t<string>webcredentials:sforbiciasmart.app</string>
\t</array>
</dict>
</plist>
`;
fs.writeFileSync(entitlementsPath, entitlementsXml, "utf8");
console.log("[prepare-ios] Creato ios/App/App/App.entitlements");

// 5. Aggiorna MARKETING_VERSION, CURRENT_PROJECT_VERSION e CODE_SIGN_ENTITLEMENTS in project.pbxproj
if (fs.existsSync(pbxprojPath)) {
  let pbx = fs.readFileSync(pbxprojPath, "utf8");
  pbx = pbx.replace(/MARKETING_VERSION = [^;]+;/g, "MARKETING_VERSION = 1.0;");
  pbx = pbx.replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${buildNumber};`);
  if (!pbx.includes("CODE_SIGN_ENTITLEMENTS")) {
    pbx = pbx.replace(
      /INFOPLIST_FILE = App\/Info\.plist;/g,
      "INFOPLIST_FILE = App/Info.plist;\n\t\t\t\tCODE_SIGN_ENTITLEMENTS = App/App.entitlements;"
    );
  }
  fs.writeFileSync(pbxprojPath, pbx, "utf8");
  console.log(`[prepare-ios] Aggiornato project.pbxproj (MARKETING_VERSION=1.0, CURRENT_PROJECT_VERSION=${buildNumber})`);
}
