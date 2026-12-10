/**
 * Script automatico di preparazione iOS (eseguito su Mac cloud Codemagic / GitHub Actions o Mac locale).
 *
 * Cosa fa automaticamente dopo `npx cap add ios`:
 * 1. Copia `mobile/ios/PrivacyInfo.xcprivacy` dentro `ios/App/App/PrivacyInfo.xcprivacy` e `ios/App/App/public/PrivacyInfo.xcprivacy`
 * 2. Copia l'icona 1024x1024 RGB senza canale alpha in `ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png`
 * 3. Inserisce in `ios/App/App/Info.plist` i permessi Fotocamera, Galleria, Microfono, `ITSAppUsesNonExemptEncryption = false`, `CFBundleURLTypes` (`sforbiciasmart://`) e `UIApplicationSceneManifest` (richiesto da iOS 27 / Xcode 27+)
 * 4. Aggiorna `ios/App/App/AppDelegate.swift` con il ciclo di vita `UIScene` (`SceneDelegate` + `UIWindowSceneDelegate`) + foglio OAuth in-app (`SFSafariViewController` + `WKScriptMessageHandler`) compatibile da iOS 15.0 fino a iOS 27.2+
 * 5. Imposta `MARKETING_VERSION = 1.0`, `CURRENT_PROJECT_VERSION` e `IPHONEOS_DEPLOYMENT_TARGET = 15.0` in `project.pbxproj`
 * 6. Aggiorna `ios/App/Podfile` a `platform :ios, '15.0'` e imposta `IPHONEOS_DEPLOYMENT_TARGET = '15.0'` + `CODE_SIGNING_ALLOWED = 'NO'` su tutti i target CocoaPods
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

// 3. Aggiorna Info.plist con i permessi richiesti da Apple, ITSAppUsesNonExemptEncryption, CFBundleURLTypes e UIApplicationSceneManifest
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
      key: "NSSpeechRecognitionUsageDescription",
      xml: `\t<key>NSSpeechRecognitionUsageDescription</key>\n\t<string>SforbiciaSmart utilizza il riconoscimento vocale per trascrivere i comandi della Prenotazione Vocale AI in agenda.</string>`,
    },
    {
      key: "ITSAppUsesNonExemptEncryption",
      xml: `\t<key>ITSAppUsesNonExemptEncryption</key>\n\t<false/>`,
    },
    {
      key: "CFBundleURLTypes",
      xml: `\t<key>CFBundleURLTypes</key>
\t<array>
\t\t<dict>
\t\t\t<key>CFBundleURLName</key>
\t\t\t<string>app.sforbiciasmart.gestionale</string>
\t\t\t<key>CFBundleURLSchemes</key>
\t\t\t<array>
\t\t\t\t<string>sforbiciasmart</string>
\t\t\t</array>
\t\t</dict>
\t</array>`,
    },
    {
      key: "UIApplicationSceneManifest",
      xml: `\t<key>UIApplicationSceneManifest</key>
\t<dict>
\t\t<key>UIApplicationSupportsMultipleScenes</key>
\t\t<false/>
\t\t<key>UISceneConfigurations</key>
\t\t<dict>
\t\t\t<key>UIWindowSceneSessionRoleApplication</key>
\t\t\t<array>
\t\t\t\t<dict>
\t\t\t\t\t<key>UISceneConfigurationName</key>
\t\t\t\t\t<string>Default Configuration</string>
\t\t\t\t\t<key>UISceneDelegateClassName</key>
\t\t\t\t\t<string>$(PRODUCT_MODULE_NAME).SceneDelegate</string>
\t\t\t\t\t<key>UISceneStoryboardFile</key>
\t\t\t\t\t<string>Main</string>
\t\t\t\t</dict>
\t\t\t</array>
\t\t</dict>
\t</dict>`,
    },
  ];

  for (const item of additions) {
    if (!plist.includes(`<key>${item.key}</key>`)) {
      plist = plist.replace(/<\/dict>\s*<\/plist>/, `${item.xml}\n</dict>\n</plist>`);
    }
  }
  fs.writeFileSync(infoPlistPath, plist, "utf8");
  console.log(
    "[prepare-ios] Aggiornato ios/App/App/Info.plist con permessi Camera/Microfono/Galleria, Encryption, CFBundleURLTypes e UIApplicationSceneManifest"
  );
}

// 4. Aggiorna AppDelegate.swift e Main.storyboard con SforbiciaBridgeViewController (elimina la fascia bianca inferiore da 34pt mantenendo intatto il margine superiore Dynamic Island) + UIScene lifecycle + SFSafariViewController OAuth bridge
const storyboardPath = path.join(iosAppDir, "Base.lproj", "Main.storyboard");
if (fs.existsSync(storyboardPath)) {
  let sb = fs.readFileSync(storyboardPath, "utf8");
  sb = sb.replace(
    /customClass="CAPBridgeViewController"\s+customModule="Capacitor"/g,
    'customClass="SforbiciaBridgeViewController" customModule="App" customModuleProvider="target"'
  );
  fs.writeFileSync(storyboardPath, sb, "utf8");
  console.log("[prepare-ios] Aggiornato Main.storyboard con SforbiciaBridgeViewController");
}

const appDelegatePath = path.join(iosAppDir, "AppDelegate.swift");
if (fs.existsSync(appDelegatePath)) {
  const modernAppDelegateSwift = `import UIKit
import Capacitor
import SafariServices
import WebKit

class SforbiciaWebView: WKWebView {
    override var safeAreaInsets: UIEdgeInsets {
        let s = super.safeAreaInsets
        return UIEdgeInsets(top: s.top, left: s.left, bottom: 0, right: s.right)
    }
}

@objc(SforbiciaBridgeViewController)
class SforbiciaBridgeViewController: CAPBridgeViewController {

    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        let wv = SforbiciaWebView(frame: frame, configuration: configuration)
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        let appBg = UIColor(red: 248.0/255.0, green: 249.0/255.0, blue: 252.0/255.0, alpha: 1.0)
        wv.backgroundColor = appBg
        wv.scrollView.backgroundColor = appBg
        return wv
    }

    private func removeBottomSafeAreaInset() {
        let windowBottom = self.view.window?.safeAreaInsets.bottom ?? 0
        if windowBottom > 0 && self.additionalSafeAreaInsets.bottom != -windowBottom {
            self.additionalSafeAreaInsets = UIEdgeInsets(top: 0, left: 0, bottom: -windowBottom, right: 0)
        }
        if let scrollView = self.webView?.scrollView {
            if scrollView.contentInset.bottom != 0 {
                scrollView.contentInset.bottom = 0
            }
            if scrollView.verticalScrollIndicatorInsets.bottom != 0 {
                scrollView.verticalScrollIndicatorInsets.bottom = 0
            }
        }
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        removeBottomSafeAreaInset()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        removeBottomSafeAreaInset()
    }

}

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        return true
    }

    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        configuration.storyboard = UIStoryboard(name: "Main", bundle: nil)
        return configuration
    }

    func application(_ application: UIApplication, didDiscardSceneSessions sceneSessions: Set<UISceneSession>) {
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        SceneDelegate.activeShared?.handleIncomingURL(url)
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}

class SceneDelegate: UIResponder, UIWindowSceneDelegate, SFSafariViewControllerDelegate, UIAdaptivePresentationControllerDelegate, WKScriptMessageHandler {

    static weak var activeShared: SceneDelegate?
    var window: UIWindow?
    private weak var activeSafariVC: SFSafariViewController?
    private var isOAuthHandlerRegistered = false

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        SceneDelegate.activeShared = self
        guard let windowScene = (scene as? UIWindowScene) else { return }
        if self.window == nil {
            let window = UIWindow(windowScene: windowScene)
            window.backgroundColor = UIColor(red: 248.0/255.0, green: 249.0/255.0, blue: 252.0/255.0, alpha: 1.0)
            window.rootViewController = SforbiciaBridgeViewController()
            self.window = window
            window.makeKeyAndVisible()
        }
        registerOAuthMessageHandlerWithRetry()
        if let urlContext = connectionOptions.urlContexts.first {
            handleIncomingURL(urlContext.url)
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: urlContext.url, options: [:])
        }
        if let userActivity = connectionOptions.userActivities.first {
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
        }
    }

    private func findBridgeViewController(from vc: UIViewController?) -> CAPBridgeViewController? {
        if let bridgeVC = vc as? CAPBridgeViewController {
            return bridgeVC
        }
        if let nav = vc as? UINavigationController {
            return findBridgeViewController(from: nav.viewControllers.first)
        }
        for child in vc?.children ?? [] {
            if let found = findBridgeViewController(from: child) {
                return found
            }
        }
        return nil
    }

    private func currentWebView() -> WKWebView? {
        return findBridgeViewController(from: self.window?.rootViewController)?.webView
    }

    private func registerOAuthMessageHandlerWithRetry() {
        let delays: [Double] = [0.0, 0.15, 0.5, 1.2, 2.5]
        for delay in delays {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                guard let self = self else { return }
                if let bridgeVC = self.findBridgeViewController(from: self.window?.rootViewController) {
                    let windowBottom = self.window?.safeAreaInsets.bottom ?? 0
                    if windowBottom > 0 && bridgeVC.additionalSafeAreaInsets.bottom != -windowBottom {
                        bridgeVC.additionalSafeAreaInsets = UIEdgeInsets(top: 0, left: 0, bottom: -windowBottom, right: 0)
                    }
                }
                if let webView = self.currentWebView() {
                    webView.scrollView.contentInsetAdjustmentBehavior = .never
                    webView.scrollView.contentInset.bottom = 0
                    webView.scrollView.verticalScrollIndicatorInsets.bottom = 0
                    let appBg = UIColor(red: 248.0/255.0, green: 249.0/255.0, blue: 252.0/255.0, alpha: 1.0)
                    webView.backgroundColor = appBg
                    webView.scrollView.backgroundColor = appBg
                    if !self.isOAuthHandlerRegistered {
                        webView.configuration.userContentController.removeScriptMessageHandler(forName: "sforbiciaOAuth")
                        webView.configuration.userContentController.add(self, name: "sforbiciaOAuth")
                        self.isOAuthHandlerRegistered = true
                    }
                }
            }
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "sforbiciaOAuth" else { return }
        guard let body = message.body as? [String: Any],
              let action = body["action"] as? String else { return }

        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if action == "open",
               let urlString = body["url"] as? String,
               let url = URL(string: urlString) {
                if let existing = self.activeSafariVC {
                    existing.dismiss(animated: false, completion: nil)
                    self.activeSafariVC = nil
                }
                let safariVC = SFSafariViewController(url: url)
                safariVC.delegate = self
                safariVC.modalPresentationStyle = .pageSheet
                safariVC.dismissButtonStyle = .cancel
                safariVC.presentationController?.delegate = self
                self.activeSafariVC = safariVC
                self.window?.rootViewController?.present(safariVC, animated: true, completion: nil)
            } else if action == "close" {
                if let existing = self.activeSafariVC {
                    existing.dismiss(animated: true, completion: nil)
                    self.activeSafariVC = nil
                }
            }
        }
    }

    private func notifyOAuthSheetDismissed() {
        self.activeSafariVC = nil
        let js = "window.dispatchEvent(new CustomEvent('sforbicia-native-oauth-cancelled'));"
        let delays: [Double] = [0.0, 0.25, 0.6]
        for delay in delays {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                self?.currentWebView()?.evaluateJavaScript(js, completionHandler: nil)
            }
        }
    }

    func safariViewControllerDidFinish(_ controller: SFSafariViewController) {
        notifyOAuthSheetDismissed()
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        if presentationController.presentedViewController is SFSafariViewController {
            notifyOAuthSheetDismissed()
        }
    }

    func handleIncomingURL(_ url: URL) {
        if url.scheme?.lowercased() == "sforbiciasmart" {
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                if let existing = self.activeSafariVC {
                    existing.dismiss(animated: true, completion: nil)
                    self.activeSafariVC = nil
                }
                let raw = url.absoluteString
                    .replacingOccurrences(of: "\\\\", with: "\\\\\\\\")
                    .replacingOccurrences(of: "'", with: "\\\\'")
                let js = "window.__sforbiciaLastOAuthCallbackUrl = '\\(raw)'; window.dispatchEvent(new CustomEvent('sforbicia-native-oauth-callback', { detail: { url: '\\(raw)' } }));"
                let delays: [Double] = [0.0, 0.25, 0.6]
                for delay in delays {
                    DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                        self?.currentWebView()?.evaluateJavaScript(js, completionHandler: nil)
                    }
                }
            }
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        for context in URLContexts {
            handleIncomingURL(context.url)
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: context.url, options: [:])
        }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
    }

}
`;
  fs.writeFileSync(appDelegatePath, modernAppDelegateSwift, "utf8");
  console.log("[prepare-ios] Aggiornato ios/App/App/AppDelegate.swift con SforbiciaBridgeViewController, UIScene lifecycle e SFSafariViewController OAuth bridge");
}

// 5. Aggiorna MARKETING_VERSION, CURRENT_PROJECT_VERSION e IPHONEOS_DEPLOYMENT_TARGET = 15.0 in project.pbxproj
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

// 6. Aggiorna Podfile a iOS 15.0 e disabilita Code Signing sui target secondari di CocoaPods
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
