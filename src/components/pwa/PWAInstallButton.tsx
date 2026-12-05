import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Smartphone, X, CheckCircle2, Share } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { detectIsMobileApp } from '../../lib/platform';

interface PWAInstallButtonProps {
  variant?: 'header' | 'menu';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'header' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [installedSuccess, setInstalledSuccess] = useState(false);

  // Never show browser/PWA install prompts inside installed PWA or native App Store / Play Store container
  if (isInstalled || detectIsMobileApp()) {
    return null;
  }

  const handleInstallClick = async () => {
    const success = await install();
    if (success) {
      setInstalledSuccess(true);
      setTimeout(() => setInstalledSuccess(false), 4000);
    }
  };

  // Chromium / Android / Desktop / Edge install flow
  if (isInstallable) {
    return (
      <>
        {variant === 'menu' ? (
          <button
            type="button"
            onClick={handleInstallClick}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-2xl bg-gradient-to-r from-[#1a3a8f] to-indigo-600 hover:from-[#152f73] hover:to-indigo-700 text-white text-xs font-bold shadow-xs transition cursor-pointer active:scale-[0.98]"
            title="Installa SforbiciaSmart come app sul dispositivo"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>Installa App sul Dispositivo</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={handleInstallClick}
            className="flex items-center justify-center gap-1.5 p-2 sm:px-3 sm:py-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white text-xs font-bold shadow-xs transition cursor-pointer shrink-0"
            title="Installa SforbiciaSmart come app nativa sul dispositivo"
            aria-label="Installa App"
          >
            <Download className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
            <span className="hidden sm:inline">Installa App</span>
          </button>
        )}

        {installedSuccess &&
          typeof document !== 'undefined' &&
          createPortal(
            <div className="fixed bottom-5 right-5 z-[9999] bg-slate-900 text-white text-xs p-3.5 rounded-2xl shadow-xl flex items-center gap-2 animate-fadeIn">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>App installata con successo sulla schermata home!</span>
            </div>,
            document.body
          )}
      </>
    );
  }

  // iOS Safari flow
  if (isIOS) {
    return (
      <>
        {variant === 'menu' ? (
          <button
            type="button"
            onClick={() => setShowIOSGuide(true)}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-2xl bg-[#eef2ff] hover:bg-indigo-100 text-[#1a3a8f] border border-[#1a3a8f]/15 text-xs font-bold transition cursor-pointer active:scale-[0.98]"
            title="Istruzioni per installare l'app su iPhone o iPad"
          >
            <Smartphone className="w-4 h-4 shrink-0" />
            <span>Installa App su iPhone / iPad</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setShowIOSGuide(true)}
            className="flex items-center justify-center gap-1.5 p-2 sm:px-3 sm:py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition cursor-pointer shrink-0 border border-slate-200/70"
            title="Installa SforbiciaSmart su iPhone / iPad"
            aria-label="Installa su iOS"
          >
            <Smartphone className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-[#1a3a8f] shrink-0" />
            <span className="hidden sm:inline">Installa su iOS</span>
          </button>
        )}

        {showIOSGuide &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto animate-fadeIn"
              onClick={() => setShowIOSGuide(false)}
            >
              <div
                className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl border border-slate-200 space-y-4 my-auto"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-indigo-50 text-[#1a3a8f] flex items-center justify-center font-bold shrink-0">
                      <Smartphone className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">Installa su iPhone / iPad</h3>
                      <p className="text-[11px] text-slate-500">Usa SforbiciaSmart a schermo intero</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowIOSGuide(false)}
                    className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer transition"
                    aria-label="Chiudi"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-2.5 text-xs text-slate-600">
                  <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-slate-50 border border-slate-100">
                    <span className="w-5 h-5 rounded-full bg-slate-900 text-white flex items-center justify-center text-[10px] font-bold shrink-0 mt-0.5">1</span>
                    <p>Tocca l'icona <strong>Condividi</strong> (<Share className="w-3.5 h-3.5 inline mx-0.5 text-blue-600" />) nella barra di Safari in basso.</p>
                  </div>

                  <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-slate-50 border border-slate-100">
                    <span className="w-5 h-5 rounded-full bg-slate-900 text-white flex items-center justify-center text-[10px] font-bold shrink-0 mt-0.5">2</span>
                    <p>Scorri l'elenco e seleziona <strong>"Aggiungi alla schermata Home"</strong>.</p>
                  </div>

                  <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-slate-50 border border-slate-100">
                    <span className="w-5 h-5 rounded-full bg-slate-900 text-white flex items-center justify-center text-[10px] font-bold shrink-0 mt-0.5">3</span>
                    <p>Tocca <strong>Aggiungi</strong> in alto a destra: l'icona apparirà sul tuo schermo come una vera app!</p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="w-full py-3 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition cursor-pointer"
                >
                  Ho Capito
                </button>
              </div>
            </div>,
            document.body
          )}
      </>
    );
  }

  return null;
};

export default PWAInstallButton;
