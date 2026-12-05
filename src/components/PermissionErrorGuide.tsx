import React from "react";
import { Shield, RefreshCw, HelpCircle, Mail } from "lucide-react";

interface PermissionErrorGuideProps {
  collectionPath: string | null;
  onDismiss: () => void;
}

export default function PermissionErrorGuide({ collectionPath, onDismiss }: PermissionErrorGuideProps) {
  return (
    <div className="bg-white border-2 border-amber-200 rounded-3xl p-6 md:p-8 shadow-xl shadow-amber-100/40 max-w-2xl mx-auto my-6 animate-fadeIn">
      <div className="flex items-start gap-4">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 shrink-0">
          <Shield className="w-6 h-6" />
        </div>
        <div className="space-y-2 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-2.5 py-0.5 rounded-full uppercase tracking-wider">
              Verifica Permessi Sessione
            </span>
            {collectionPath && (
              <span className="text-xs text-gray-400 font-mono">
                Sezione: {collectionPath}
              </span>
            )}
          </div>
          <h3 className="font-serif text-xl font-bold text-[#1a2035] leading-tight">
            Accesso temporaneamente bloccato per questa risorsa
          </h3>
          <p className="text-gray-600 text-sm leading-relaxed">
            Il sistema di sicurezza ha impedito la lettura o la modifica dei dati richiesti. Questo accade solitamente se la sessione è scaduta, se il ruolo dell'account (Titolare, Receptionist o Operatore) è stato appena aggiornato o se stai tentando un'operazione non prevista per il tuo profilo.
          </p>
        </div>
      </div>

      <div className="mt-6 border-t border-gray-100 pt-5 space-y-3">
        <h4 className="font-bold text-xs text-gray-500 uppercase tracking-widest flex items-center gap-2">
          <HelpCircle className="w-4 h-4 text-[#1a3a8f]" /> Cosa puoi fare subito:
        </h4>

        <ol className="list-decimal pl-5 space-y-2 text-xs font-semibold text-gray-600 leading-relaxed">
          <li>
            Clicca su <span className="text-slate-800 font-bold">Ricarica App</span> qui sotto per sincronizzare i permessi e aggiornare il token di sessione.
          </li>
          <li>
            Se utilizzi un account <span className="text-slate-800 font-bold">Receptionist</span> o <span className="text-slate-800 font-bold">Operatore</span>, verifica con il Titolare che la sede e i permessi del profilo siano ancora attivi nella sezione Team.
          </li>
          <li>
            Se l'avviso dovesse ripresentarsi dopo il ricaricamento, esci e riesegui l'accesso oppure contatta il supporto tecnico.
          </li>
        </ol>

        <div className="mt-4 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 flex items-center gap-2.5 text-xs text-slate-600">
          <Mail className="w-4 h-4 text-[#1a3a8f] shrink-0" />
          <span>
            Supporto tecnico:{" "}
            <a href="mailto:support@sforbiciasmart.app" className="font-bold text-[#1a3a8f] hover:underline">
              support@sforbiciasmart.app
            </a>
          </span>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <button
          type="button"
          onClick={onDismiss}
          className="border border-amber-300 hover:bg-amber-50 text-amber-900 font-bold text-xs uppercase tracking-wider px-5 py-2.5 rounded-xl transition-all outline-none cursor-pointer"
        >
          Chiudi Avviso
        </button>
        <button
          type="button"
          onClick={() => {
            onDismiss();
            window.location.reload();
          }}
          className="bg-[#1a3a8f] hover:bg-[#152f73] text-white font-bold text-xs uppercase tracking-wider px-5 py-2.5 rounded-xl transition-all shadow-md active:scale-98 outline-none cursor-pointer inline-flex items-center gap-2"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Ricarica App
        </button>
      </div>
    </div>
  );
}
