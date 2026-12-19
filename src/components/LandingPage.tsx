import React, { useState, useEffect } from "react";
import {
  Scissors,
  Calendar,
  Users,
  Sparkles,
  ShieldCheck,
  MessageSquare,
  TrendingUp,
  Package,
  Award,
  Check,
  ArrowRight,
  ArrowLeft,
  Play,
  RotateCcw,
  BookOpen,
  ChevronDown,
  Bot,
  Clock,
  Smartphone,
  FileSpreadsheet,
  X,
  Building2,
  Search,
  SlidersHorizontal,
  UserCheck,
  CreditCard,
  Plus,
  Menu,
  CheckCircle2,
  AlertTriangle
} from "lucide-react";

import lookBeforeImg from "../assets/images/look_ai_before_1795004039966.webp";
import lookAfterImg from "../assets/images/look_ai_after_1795004039052.webp";
import { openCookiePreferences } from "../lib/cookieConsent";
import { detectIsMobileApp } from "../lib/platform";
import { usePaidPlansEnabled } from "../lib/billingStatus";
import {
  LEGAL_CONFIG,
  hasFiscalEntityDetails,
  getLegalEntityDisplayName
} from "../lib/legalConfig";

interface LandingPageProps {
  onOpenAuth: (mode: "login" | "register") => void;
  isAuthenticated?: boolean;
}

type PublicPageView = "home" | "guides" | "privacy" | "cookie" | "terms" | "dpa" | "contact";

const ROUTE_SEO_META: Record<
  PublicPageView,
  { path: string; title: string; description: string }
> = {
  home: {
    path: "/",
    title: "SforbiciaSmart — Gestionale per Parrucchieri, Saloni Unisex e Barber Shop",
    description:
      "SforbiciaSmart è il software gestionale cloud in italiano per Parrucchieri, Saloni Unisex e Barber Shop: prenotazioni online 24/7 con link e QR Code, agenda multi-operatore, prenotazione vocale AI, cronologia schede tecniche, lista d'attesa WhatsApp, cassa AI, magazzino e provvigioni."
  },
  guides: {
    path: "/guide",
    title: "Accademia & Guide Pratiche per Saloni e Barber Shop | SforbiciaSmart",
    description:
      "Guide operative gratuite su prenotazioni online 24/7, prenotazione vocale AI, lista d'attesa WhatsApp, calcolo provvigioni collaboratori, schede tecniche colore, recupero clienti inattivi e consulenza Look AI."
  },
  privacy: {
    path: "/privacy",
    title: "Informativa Privacy GDPR | SforbiciaSmart",
    description:
      "Informativa sul trattamento dei dati personali ai sensi dell'Art. 13 GDPR (Regolamento UE 2016/679), basi giuridiche, sub-responsabili, conservazione e diritto all'oblio su SforbiciaSmart."
  },
  terms: {
    path: "/termini",
    title: "Termini e Condizioni di Servizio | SforbiciaSmart",
    description:
      "Condizioni generali di utilizzo di SforbiciaSmart: piani Gratis, Pro ed Elite AI, ruoli staff, pagamenti sicuri su Stripe, accordo DPA e disdetta libera senza vincoli."
  },
  dpa: {
    path: "/dpa",
    title: "Accordo sul Trattamento dei Dati (DPA Art. 28 GDPR) | SforbiciaSmart",
    description:
      "Data Processing Agreement (DPA) ai sensi dell'Art. 28 GDPR tra il Salone (Titolare del Trattamento) e SforbiciaSmart (Responsabile del Trattamento): misure di sicurezza, sub-responsabili e data breach."
  },
  cookie: {
    path: "/cookie",
    title: "Cookie Policy e Preferenze | SforbiciaSmart",
    description:
      "Dettagli sui cookie tecnici essenziali, gestione della sessione sicura e spazi pubblicitari informativi sul Piano Gratis di SforbiciaSmart."
  },
  contact: {
    path: "/contatti",
    title: "Contatti e Supporto Clienti | SforbiciaSmart",
    description:
      "Contatta il supporto tecnico e amministrativo di SforbiciaSmart per assistenza su piani salone, privacy GDPR e configurazione account."
  }
};

function getPublicViewFromPath(pathname: string): PublicPageView {
  const clean = pathname.replace(/\/+$/, "") || "/";
  switch (clean) {
    case "/guide":
      return "guides";
    case "/privacy":
    case "/elimina-account":
      return "privacy";
    case "/cookie":
      return "cookie";
    case "/termini":
      return "terms";
    case "/dpa":
      return "dpa";
    case "/contatti":
      return "contact";
    default:
      return "home";
  }
}

interface GuideArticle {
  id: string;
  number: string;
  category: "agenda" | "collaboratori" | "marketing" | "consulenza";
  categoryLabel: string;
  readTime: string;
  title: string;
  excerpt: string;
  summaryPoints: string[];
  sections: {
    heading: string;
    paragraphs: string[];
    checklist?: string[];
  }[];
}

const OFFICIAL_GUIDES: GuideArticle[] = [
  {
    id: "guida-lista-attesa-whatsapp",
    number: "01",
    category: "agenda",
    categoryLabel: "Agenda & WhatsApp",
    readTime: "5 min di lettura",
    title: "Come azzerare i buchi in agenda con la Lista d'Attesa automatica su WhatsApp",
    excerpt:
      "Ogni disdetta dell'ultimo minuto costa tra i 25 € e i 90 € di mancato incasso. Ecco il metodo operativo per riempire gli slot liberi in meno di 10 minuti senza passare ore al telefono.",
    summaryPoints: [
      "Perché le disdette sotto data erodono fino al 14% del margine mensile di un salone o barber shop",
      "Come registrare i clienti in lista d'attesa indicando fascia oraria e collaboratore preferito",
      "Invio del link di conferma con scadenza automatica per assegnare il posto al primo cliente disponibile"
    ],
    sections: [
      {
        heading: "Il vero costo di una poltrona vuota in salone e in barberia",
        paragraphs: [
          "In un salone di parrucchiere, in un centro unisex o in un barber shop moderno, i costi fissi — affitto dei locali, utenze, contributi del personale e ammortamento delle attrezzature — corrono ogni ora, indipendentemente dal fatto che la poltrona sia occupata o meno. Quando un cliente annulla un taglio, una barba o un servizio tecnico a poche ore dall'appuntamento, quel tempo non può essere recuperato il giorno successivo.",
          "La gestione tradizionale prevede che il titolare o la receptionist interrompa il lavoro per scorrere l'agenda e telefonare a cinque o sei clienti. Nella maggior parte dei casi chi riceve la chiamata è al lavoro, non risponde subito e lo slot rimane scoperto."
        ]
      },
      {
        heading: "Il flusso automatico della Lista d'Attesa SforbiciaSmart",
        paragraphs: [
          "Con SforbiciaSmart, ogni volta che un cliente richiede un orario già saturo (ad esempio il venerdì pomeriggio o il sabato mattina), l'operatore lo inserisce nella Lista d'Attesa digitale in 15 secondi specificando il servizio desiderato e la finestra oraria.",
          "Non appena un appuntamento esistente viene spostato o cancellato in agenda, il sistema rileva automaticamente la compatibilità di durata e collaboratore e propone i clienti ideali da contattare su WhatsApp con un Magic Link protetto."
        ],
        checklist: [
          "Rilevamento istantaneo dello slot liberato in agenda multi-operatore",
          "Filtro automatico per durata del servizio (es. 30 min Taglio & Barba vs 90 min Balayage)",
          "Invio messaggio WhatsApp precompilato con link di prenotazione sicuro",
          "Aggiornamento automatico dell'agenda non appena il cliente tocca 'Conferma Posto'"
        ]
      },
      {
        heading: "Regole d'oro per massimizzare il tasso di risposta",
        paragraphs: [
          "Per ottenere un tasso di copertura superiore all'80%, abitua il team a proporre attivamente l'inserimento in lista d'attesa a tutti i clienti che chiamano per il fine settimana. Sapere che il salone dispone di un sistema prioritario di avviso su WhatsApp aumenta la percezione di organizzazione e fidelizza il cliente."
        ]
      }
    ]
  },
  {
    id: "guida-provvigioni-collaboratori",
    number: "02",
    category: "collaboratori",
    categoryLabel: "Fisco & Collaboratori",
    readTime: "6 min di lettura",
    title: "Calcolo provvigioni collaboratori in salone: come premiare il team senza errori a fine mese",
    excerpt:
      "Separare le percentuali sui servizi tecnici da quelle sulla rivendita prodotti è il modo più sano per motivare parrucchieri e barbieri. Vediamo come automatizzare il conteggio.",
    summaryPoints: [
      "Differenza tra provvigione su servizi eseguiti e provvigione su prodotti rivenduti al cliente",
      "Tracciamento in cassa del collaboratore esecutore per ogni singola voce dello scontrino",
      "Esportazione del prospetto mensile in Excel per il consulente del lavoro in un solo clic"
    ],
    sections: [
      {
        heading: "Perché il calcolo manuale a fine mese genera attriti in salone",
        paragraphs: [
          "Molti titolari di salone dedicano l'ultima domenica del mese a sommare scontrini, foglietti o report parziali per calcolare i premi produzione dello staff. Oltre alla perdita di tempo, la mancanza di trasparenza immediata impedisce al collaboratore di sapere quanto sta producendo durante la settimana.",
          "Un sistema di incentivi funziona davvero quando è oggettivo, verificabile in tempo reale e distingue chiaramente tra il lavoro in poltrona e la consulenza di rivendita home-care."
        ]
      },
      {
        heading: "Impostare percentuali differenziate tra Servizi e Prodotti",
        paragraphs: [
          "In SforbiciaSmart ogni membro del team ha una scheda dedicata in cui il titolare può definire la percentuale di provvigione sui servizi (es. taglio, barba, colore, trattamenti) e una percentuale specifica sulla vendita prodotti (es. shampoo, oli barba, cere, maschere ristrutturanti).",
          "Al momento della chiusura in Cassa, ogni trattamento o prodotto viene associato al collaboratore che lo ha eseguito o consigliato. Il calcolo avviene al centesimo ed è subito consultabile dal Titolare nella sezione Provvigioni."
        ],
        checklist: [
          "Configurazione percentuale personalizzata per singolo operatore",
          "Attribuzione multi-operatore nello stesso checkout (es. colore + piega + prodotto)",
          "Filtro per intervallo di date (settimanale, mensile, trimestrale) e per singola sede",
          "Download immediato del report Excel strutturato per amministrazione e buste paga"
        ]
      }
    ]
  },
  {
    id: "guida-recupero-clienti-inattivi",
    number: "03",
    category: "marketing",
    categoryLabel: "Marketing Clienti",
    readTime: "5 min di lettura",
    title: "Recupero clienti inattivi: come far tornare chi non prenota da oltre 60 giorni",
    excerpt:
      "Acquisire un nuovo cliente in salone costa cinque volte di più rispetto a riattivare chi ti conosce già. Scopri come individuare i clienti dormienti e invitarli a tornare con garbo.",
    summaryPoints: [
      "Individuazione automatica dei clienti che hanno superato la frequenza abituale di ritorno",
      "Creazione di messaggi WhatsApp e Promo Flash con l'aiuto del Copywriter AI integrato",
      "Monitoraggio dei clienti rientrati in salone nel pieno rispetto dei consensi GDPR"
    ],
    sections: [
      {
        heading: "Quando un cliente abituale diventa a rischio abbandono",
        paragraphs: [
          "In media un cliente torna per taglio e rifinitura barba ogni 21–35 giorni, mentre per colore, schiariture e trattamenti tecnici la cadenza varia tra i 35 e i 60 giorni. Quando supera i 60 o 90 giorni senza appuntamenti, la probabilità che abbia provato un concorrente o abbia rimandato per mancanza di tempo cresce drasticamente.",
          "Senza un gestionale che incrocia lo storico delle visite, questi clienti scivolano nel dimenticatoio finché il titolare non si accorge, mesi dopo, di non vederli più."
        ]
      },
      {
        heading: "Come usare il modulo Clienti Inattivi e Promo Flash di SforbiciaSmart",
        paragraphs: [
          "La sezione Recupero Clienti Inattivi analizza in tempo reale la data dell'ultimo passaggio in cassa o in agenda e classifica i clienti che non prenotano da oltre 60, 90 o 120 giorni, mostrando anche lo scontrino medio storico e i servizi preferiti.",
          "Con il Copywriter AI Marketing integrato puoi configurare una Promo Flash (sconto in %, buono in € o trattamento omaggio) e inviare il messaggio personalizzato su WhatsApp con un solo clic."
        ],
        checklist: [
          "Lista automatica ordinata per giorni di assenza e valore storico del cliente",
          "Verifica immediata del consenso marketing GDPR prima dell'invio",
          "Testi eleganti e personalizzati scritti dall'AI sul tono del tuo salone",
          "Tracciamento dello stato di contatto per evitare doppi invii"
        ]
      }
    ]
  },
  {
    id: "guida-magazzino-upselling-cassa",
    number: "04",
    category: "consulenza",
    categoryLabel: "Magazzino & Look AI",
    readTime: "5 min di lettura",
    title: "Gestione magazzino e vendita prodotti in poltrona: alzare lo scontrino medio del 22%",
    excerpt:
      "Dal controllo delle scorte sottosoglia ai suggerimenti di Up-selling AI durante il checkout: il metodo pratico per trasformare il magazzino da costo fermo a fonte di utile.",
    summaryPoints: [
      "Impostazione delle soglie minime di riordino per tinte, ossigeni, cere e shampoo",
      "Come funziona il suggerimento AI in cassa basato sui servizi appena svolti dal cliente",
      "Scarico automatico delle giacenze a ogni vendita registrata nello scontrino"
    ],
    sections: [
      {
        heading: "Evitare le rotture di stock sui prodotti tecnici fondamentali",
        paragraphs: [
          "Restare senza una nuance di colore molto richiesta o senza il prodotto di styling preferito dai clienti il venerdì pomeriggio blocca il lavoro del team e riduce i margini. Allo stesso tempo, immobilizzare migliaia di euro in scaffali pieni di referenze a bassa rotazione riduce la liquidità del salone.",
          "Il magazzino di SforbiciaSmart evidenzia con avvisi visivi chiari solo i prodotti scesi sotto la quantità minima impostata dal titolare, permettendo di preparare l'ordine al fornitore in due minuti."
        ]
      },
      {
        heading: "Up-selling intelligente nel momento esatto del pagamento",
        paragraphs: [
          "Spesso il cliente non acquista lo shampoo professionale, la maschera o l'olio da barba semplicemente perché nessuno glielo propone nel momento giusto. Durante la chiusura del conto nella modale di Cassa, SforbiciaSmart analizza i trattamenti eseguiti e suggerisce all'operatore il prodotto ideale presente in magazzino, completo di prezzo e motivazione rapida."
        ],
        checklist: [
          "Controllo in tempo reale di quantità disponibile, prezzo d'acquisto e prezzo di vendita",
          "Suggerimento contestuale in cassa (es. Maschera Protezione Colore dopo Balayage o Balsamo Barba dopo Rasatura)",
          "Decremento automatico della scorta alla chiusura dello scontrino",
          "Importazione ed esportazione rapida dell'inventario completo via file Excel"
        ]
      }
    ]
  },
  {
    id: "guida-schede-tecniche-colore-taglio",
    number: "05",
    category: "agenda",
    categoryLabel: "Agenda & WhatsApp",
    readTime: "4 min di lettura",
    title: "Schede tecniche colore e morfologia taglio: fidelizzare il cliente in ogni sede",
    excerpt:
      "Memorizzare grammi di colore, volumi di ossigeno, millimetri di sfumatura e note personalizzate garantisce un risultato impeccabile anche se il cliente cambia collaboratore.",
    summaryPoints: [
      "Archiviazione ordinata di formule colore, allergie, misure taglio e prezzi personalizzati",
      "Continuità del servizio garantita tra tutti i collaboratori e tra più sedi del salone",
      "Consultazione istantanea della scheda cliente direttamente dall'appuntamento in agenda"
    ],
    sections: [
      {
        heading: "Il valore della memoria storica in salone",
        paragraphs: [
          "Nulla trasmette più sicurezza a un cliente del sentirsi dire: 'Oggi riprendiamo la stessa formula luminosa dell'ultima volta, alleggerendo leggermente le punte come avevamo annotato'. Al contrario, chiedere ogni volta 'Che colore o che misura avevamo fatto?' abbassa la percezione di professionalità.",
          "Con le Schede Tecniche digitali di SforbiciaSmart, ogni cliente dispone di un registro cronologico in cui annotare miscele, ossigeni, tempi di posa, millimetri per fade e barba, eventuali sensibilità cutanee e listini VIP personalizzati."
        ]
      },
      {
        heading: "Vantaggio decisivo per chi gestisce più collaboratori o più sedi",
        paragraphs: [
          "Se il collaboratore abituale è in ferie o se il cliente prenota in una seconda sede del tuo marchio, chi lo accoglie in poltrona apre la scheda tecnica su smartphone o tablet e conosce esattamente lo storico degli ultimi passaggi e i prodotti acquistati."
        ],
        checklist: [
          "Note tecniche, formule colore e parametri taglio salvati con data e operatore",
          "Prezzi personalizzati per cliente applicati automaticamente in fase di prenotazione",
          "Ricerca rapida per nome, cognome o numero di telefono",
          "Protezione dei dati anagrafici e consensi privacy sempre aggiornati"
        ]
      }
    ]
  },
  {
    id: "guida-consulenza-look-ai",
    number: "06",
    category: "consulenza",
    categoryLabel: "Magazzino & Look AI",
    readTime: "5 min di lettura",
    title: "Specchio Virtuale e Consulenza d'Immagine AI: mostrare taglio e colore prima delle forbici",
    excerpt:
      "Come superare l'indecisione del cliente davanti ai cambi look importanti grazie alla simulazione fotografica Prima & Dopo integrata nel Piano Elite AI.",
    summaryPoints: [
      "Perché molti clienti rinunciano a servizi ad alto margine per timore del risultato finale",
      "Come scattare una foto in poltrona e generare un'anteprima realistica di taglio, barba o colore",
      "Come usare lo Specchio Virtuale AI per distinguere il tuo salone da tutta la concorrenza locale"
    ],
    sections: [
      {
        heading: "Dalla spiegazione a parole alla prova visiva sul volto del cliente",
        paragraphs: [
          "Quante volte una persona vorrebbe osare con un biondo freddo, un balayage caldo, un bob geometrico o un nuovo styling di taglio e barba, ma alla fine sceglie 'solo una spuntatina' per paura di non vedersi bene?",
          "Lo Studio Consulenza Look AI di SforbiciaSmart trasforma il tablet o lo smartphone del salone in uno specchio virtuale: scatti o carichi la foto del cliente, descrivi il cambiamento desiderato e ottieni in pochi secondi un confronto visivo Prima & Dopo realistico sul suo volto reale."
        ]
      },
      {
        heading: "Più sicurezza per il cliente, scontrino più alto per il salone",
        paragraphs: [
          "Vedere in anticipo l'effetto di una schiaritura o di una nuova geometria di taglio azzera l'ansia da cambiamento, facilita l'approvazione di servizi tecnici ad alta marginalità e crea un'esperienza memorabile che i clienti raccontano spontaneamente."
        ],
        checklist: [
          "Confronto interattivo Prima / Dopo direttamente sullo schermo in poltrona",
          "Simulazioni realistiche per Tagli, Colorazioni Tecniche, Sfumature e Stili Barba",
          "Possibilità di specificare dettagli personalizzati per adattare la resa al viso",
          "Integrazione diretta con il profilo cliente nel Piano Elite AI (150 crediti/mese)"
        ]
      }
    ]
  },
  {
    id: "prenotazioni-online-e-vocale-ai",
    number: "07",
    category: "agenda",
    categoryLabel: "Agenda & Prenotazioni",
    readTime: "4 min",
    title: "Prenotazioni Online 24/7 (Link & QR Code) e Prenotazione Vocale AI: agenda sempre piena senza telefono",
    excerpt:
      "Ricevi appuntamenti online senza registrazione per i clienti, con verifica email anti-spam, conferma manuale o automatica e gestione omonimi, e inserisci prenotazioni a voce in 5 secondi quando sei in poltrona.",
    summaryPoints: [
      "Come attivare il link pubblico e il QR Code per singola sede su Instagram, Google Maps e vetrina",
      "Come proteggere l'agenda con verifica email, blocco temporaneo dello slot e approvazione manuale/automatica",
      "Come usare la Prenotazione Vocale AI in salone per dettare un appuntamento senza togliere le mani dalle forbici"
    ],
    sections: [
      {
        heading: "Prenotazioni Online 24/7 senza account per il cliente",
        paragraphs: [
          "Molti clienti vorrebbero prenotare alle 22:00 o la domenica, ma abbandonano se devono scaricare un'app o ricordare l'ennesima password. Con SforbiciaSmart (dai piani Pro ed Elite AI) ogni sede dispone del proprio link personalizzato e del QR Code pronto da stampare: il cliente sceglie uno o più servizi, l'operatore realmente libero in quella fascia e lo slot, quindi inserisce nome, cognome, email e telefono.",
          "Lo slot viene bloccato temporaneamente mentre il cliente conferma cliccando il link ricevuto via email. Il sistema riconosce automaticamente il cliente già presente in rubrica, integra eventuali contatti mancanti e segnala in modo sicuro eventuali omonimi da verificare con un tocco."
        ],
        checklist: [
          "Orari settimanali, fuso orario, durata slot base, ferie e giorni di riposo staff configurabili per ogni sede",
          "Scelta tra Conferma Automatica oppure Approvazione Manuale da parte di Titolare/Receptionist (con estensione a 2x/3x slot anti-sovrapposizione)",
          "Disdetta autonoma del cliente entro le ore di preavviso decise dal salone e notifica immediata allo staff"
        ]
      },
      {
        heading: "Prenotazione Vocale AI in poltrona",
        paragraphs: [
          "Quando ricevi una telefonata o un cliente ti chiede il prossimo appuntamento mentre hai le mani occupate, tocchi il tasto Voce e detti una frase naturale come 'Prenota taglio e piega per Giulia Bianchi domani alle 15:30 con Marco'. L'AI compila in automatico cliente, servizi, data, ora e operatore verificando i conflitti in agenda prima del salvataggio."
        ]
      }
    ]
  }
];

interface TimelineMoment {
  id: string;
  time: string;
  label: string;
  title: string;
  seoLead: string;
  bullets: string[];
}

const TIMELINE_MOMENTS: TimelineMoment[] = [
  {
    id: "0900",
    time: "09:00",
    label: "Apertura & Agenda",
    title: "Agenda multi-operatore e multi-sede pronta in un colpo d'occhio",
    seoLead:
      "Apri il gestionale da PC, tablet in reception o smartphone in poltrona. Tutte le colonne dei collaboratori sono sincronizzate in tempo reale e i clienti importati da Excel sono subito pronti.",
    bullets: [
      "Cambio istantaneo tra sedi diverse dello stesso salone (Multi-Sede)",
      "Importazione massiva clienti e listini da file Excel in 30 secondi",
      "Schede tecniche colore, formule ossigeno e misure taglio collegate a ogni appuntamento"
    ]
  },
  {
    id: "1100",
    time: "11:00",
    label: "Disdetta & Waitlist",
    title: "Qualcuno disdice sotto data? La Lista d'Attesa riempie il buco da sola",
    seoLead:
      "Niente più telefonate frenetiche tra una piega e un taglio. Il sistema incrocia durata e operatore e prepara il messaggio WhatsApp con Magic Link per confermare il posto in un tocco.",
    bullets: [
      "Invio rapido su WhatsApp (wa.me) ai clienti compatibili in Lista d'Attesa",
      "Magic Link personale: il cliente conferma lo slot senza chiamare",
      "Gestione anticipi e caparre automatiche per tutelare i servizi lunghi"
    ]
  },
  {
    id: "1500",
    time: "15:00",
    label: "Cassa, AI & Stock",
    title: "Cassa veloce in 2 tocchi, Up-selling AI e scarico magazzino automatico",
    seoLead:
      "Mentre chiudi il conto, l'AI suggerisce il prodotto di mantenimento perfetto per il trattamento svolto. Alla conferma, lo scontrino registra l'incasso e aggiorna le scorte in magazzino.",
    bullets: [
      "Registro Prestazioni completo con prezzi personalizzati VIP per singolo cliente",
      "Suggerimento di Up-selling AI contestuale per alzare lo scontrino medio (+22%)",
      "Avvisi automatici sui prodotti tecnici e rivendita scesi sotto la soglia minima"
    ]
  },
  {
    id: "1830",
    time: "18:30",
    label: "Clienti Inattivi",
    title: "Riattiva i clienti dormienti su WhatsApp con il Copywriter AI",
    seoLead:
      "Scopri con un filtro chi non passa in salone da oltre 60 giorni. Scegli una Promo Flash (% di sconto, buono € o trattamento omaggio) e lascia che l'AI scriva un invito elegante e personale.",
    bullets: [
      "Elenco automatico clienti inattivi da 60, 90 o 120 giorni filtrato per consenso GDPR",
      "Generatore Promo Flash: scegli %, € fissi oppure Omaggio dedicato",
      "Messaggi WhatsApp naturali scritti dal Copywriter AI con nome cliente pronto"
    ]
  },
  {
    id: "2000",
    time: "20:00",
    label: "Chiusura & Team",
    title: "Provvigioni collaboratori calcolate al centesimo ed Export Excel pronto",
    seoLead:
      "A fine giornata non sommi scontrini a mano. Il Titolare consulta il riepilogo netto tra percentuali sui servizi eseguiti e premi sulla rivendita prodotti, pronto da inviare al commercialista.",
    bullets: [
      "Percentuali separate per singolo collaboratore: Servizi tecnici vs Prodotti rivenduti",
      "Visibilità esclusiva del Titolare su margini, incassi e report economici",
      "Esportazione Excel istantanea di incassi, magazzino, clienti e provvigioni"
    ]
  }
];

const COACH_PROMPTS = [
  {
    id: "buchi",
    question: "Come riempio i buchi del martedì mattina?",
    answer:
      "Ho individuato 14 clienti abituali che non prenotano da oltre 60 giorni con consenso WhatsApp attivo. Puoi attivare una Promo Flash (-15% su Trattamento Ristrutturante o Rifinitura Barba) valida solo martedì 09:00–13:00: ti ho già preparato il testo personalizzato da inviare in un tocco."
  },
  {
    id: "provvigioni",
    question: "Come imposto provvigioni diverse per taglio e prodotti?",
    answer:
      "Vai in Collaboratori → Scheda Operatore: inserisci la % sui Servizi (es. 40%) e quella dedicata alla Rivendita Prodotti (es. 15%). Da quel momento ogni voce chiusa in Cassa aggiorna in automatico il conteggio del mese ed è pronta nell'Export Excel."
  },
  {
    id: "excel",
    question: "Posso importare i clienti che ho già su Excel?",
    answer:
      "Certamente! Apri Clienti → Importa da Excel e carica il tuo file .xlsx o .csv: riconosco in automatico nomi, telefoni, note colore/taglio e consensi senza perdere nessuna scheda storica."
  },
  {
    id: "ruoli",
    question: "Cosa vedono Receptionist e Operatore rispetto al Titolare?",
    answer:
      "La Receptionist gestisce Agenda, Prenotazioni Online 24/7, Prenotazione Vocale AI, Lista d'Attesa WhatsApp, Schede Tecniche e Cassa rapida (con 4 permessi delegabili). L'Operatore in poltrona vede solo i propri appuntamenti e registra la Cronologia Schede Tecniche dei clienti. Incassi totali, Utile Netto e provvigioni restano riservati al Titolare."
  }
];

const FAQ_ITEMS = [
  {
    q: "SforbiciaSmart funziona sia per Saloni di Parrucchiere che per Barber Shop e Centri Unisex?",
    a: "Sì, è progettato in modo unificato per entrambi. In un'unica piattaforma convivono la cronologia schede tecniche colore, tempi di posa e Specchio Virtuale Look AI insieme all'agenda rapida multi-poltrona, agli account Operatore e Receptionist, alla Prenotazione Vocale AI, alla Lista d'Attesa WhatsApp e al calcolo provvigioni per ogni collaboratore."
  },
  {
    q: "Quanto tempo serve per iniziare? Devo installare programmi sul PC?",
    a: "Zero installazioni: SforbiciaSmart è una Web App cloud (PWA) accessibile subito da PC Windows, Mac, iPad, Tablet e Smartphone. Ti registri in 30 secondi, carichi il tuo listino o importi i clienti da Excel e in meno di 3 minuti sei pronto a prendere appuntamenti."
  },
  {
    q: "Il Piano Gratis (€ 0/mese) scade dopo un periodo di prova?",
    a: "No, il Piano Gratis è valido a € 0/mese per sempre su 1 sede operativa e non richiede alcuna carta di credito alla registrazione. Include clienti, appuntamenti, servizi e magazzino (Rivendita e Uso Interno) illimitati, fino a 2 collaboratori, agenda, note tecniche cliente, cassa, performance del mese corrente, Coach AI 24/7 e 1 esportazione Excel al mese per ogni sezione."
  },
  {
    q: "Come funziona la Lista d'Attesa automatica su WhatsApp?",
    a: "Quando un orario è pieno, inserisci il cliente in Lista d'Attesa con servizio e fascia preferita. Se un appuntamento viene annullato, SforbiciaSmart trova automaticamente i clienti compatibili per durata e genera un messaggio WhatsApp con Magic Link sicuro: al primo tocco di conferma, l'agenda si riempie da sola."
  },
  {
    q: "Posso cambiare piano o disdire l'abbonamento Pro o Elite AI quando voglio?",
    a: "Sì, in totale libertà. I pagamenti sono gestiti su infrastruttura certificata Stripe senza vincoli contrattuali annuali obbligatori. Puoi passare da Pro a Elite AI o tornare al Piano Gratis in qualsiasi momento dalla tua Area Account."
  },
  {
    q: "Come funzionano le Prenotazioni Online 24/7 per i miei clienti?",
    a: "Dal Piano Pro ogni sede ha il proprio link pubblico e QR Code stampabile. I clienti prenotano senza registrarsi scegliendo uno o più servizi, l'operatore realmente disponibile e l'orario sugli slot configurati dal salone, confermando via email. Il sistema riconosce e arricchisce automaticamente la scheda cliente, gestisce gli omonimi in sicurezza e ti permette di scegliere tra conferma automatica o approvazione manuale da Titolare/Receptionist."
  },
  {
    q: "Come sono protetti i dati dei miei clienti e la conformità GDPR?",
    a: "Ogni salone opera in un ambiente cloud multi-tenant isolato con regole crittografiche rigorose: nessun altro salone può accedere ai tuoi contatti o incassi. Sono inclusi Accordo DPA (Art. 28 GDPR), separazione ruoli Titolare/Receptionist/Operatore, export completo e rilascio del Certificato Ufficiale di Cancellazione Dati (Art. 17 GDPR)."
  }
];

export default function LandingPage({ onOpenAuth, isAuthenticated = false }: LandingPageProps) {
  const isNativeApp = detectIsMobileApp();

  // Page view synced with real browser URL (/, /guide, /privacy, /termini, /cookie, /contatti)
  const [pageView, setPageView] = useState<PublicPageView>(() =>
    getPublicViewFromPath(window.location.pathname)
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Hero Interactive Preview States
  const [heroTab, setHeroTab] = useState<"agenda" | "clienti" | "cassa" | "provvigioni">("agenda");
  const [simStep, setSimStep] = useState<0 | 1 | 2 | 3>(0);
  const [simRunning, setSimRunning] = useState(false);
  const [heroUpsellAdded, setHeroUpsellAdded] = useState(false);
  const [heroClientIdx, setHeroClientIdx] = useState<0 | 1>(0);
  const [heroExcelExported, setHeroExcelExported] = useState(false);

  // Act 2: Look AI Before/After Slider + Day Timeline
  const [lookSlider, setLookSlider] = useState(54);
  const [activeMomentIdx, setActiveMomentIdx] = useState(1);
  const [selectedBranch, setSelectedBranch] = useState<"milano" | "brera">("milano");
  const [magicLinkConfirmed, setMagicLinkConfirmed] = useState(false);
  const [timelineUpsellAdded, setTimelineUpsellAdded] = useState(false);
  const [promoType, setPromoType] = useState<"percent" | "euro" | "omaggio">("percent");
  const [excelDownloaded, setExcelDownloaded] = useState(false);

  // Act 3: Coach AI Interactive Mini-Chat
  const [selectedPromptId, setSelectedPromptId] = useState<string>(COACH_PROMPTS[0].id);

  // Act 4: Pricing, FAQ, Guides & Legal Modals
  const { paidPlansEnabled } = usePaidPlansEnabled();
  const [billingCycle, setBillingCycle] = useState<"monthly" | "annual">("monthly");
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [guideCategory, setGuideCategory] = useState<
    "all" | "agenda" | "collaboratori" | "marketing" | "consulenza"
  >("all");
  const [guideSearch, setGuideSearch] = useState("");
  const [selectedGuide, setSelectedGuide] = useState<GuideArticle | null>(null);

  // Image error fallbacks
  const [beforeErr, setBeforeErr] = useState(false);
  const [afterErr, setAfterErr] = useState(false);

  // Sync browser Back/Forward history navigation
  useEffect(() => {
    const handlePopState = () => {
      setPageView(getPublicViewFromPath(window.location.pathname));
      setSelectedGuide(null);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // Update SEO <title>, <meta description>, OpenGraph, Twitter & Canonical URL per route
  useEffect(() => {
    const meta = ROUTE_SEO_META[pageView];
    const canonicalUrl = `https://sforbiciasmart.app${meta.path}`;
    document.title = meta.title;

    const setMeta = (selector: string, attr: "content" | "href", value: string) => {
      const el = document.querySelector(selector);
      if (el) el.setAttribute(attr, value);
    };

    setMeta('meta[name="description"]', "content", meta.description);
    setMeta('meta[property="og:title"]', "content", meta.title);
    setMeta('meta[property="og:description"]', "content", meta.description);
    setMeta('meta[property="og:url"]', "content", canonicalUrl);
    setMeta('meta[name="twitter:title"]', "content", meta.title);
    setMeta('meta[name="twitter:description"]', "content", meta.description);
    setMeta('link[rel="canonical"]', "href", canonicalUrl);
  }, [pageView]);

  // Run 4-step live waitlist recovery animation when triggered
  useEffect(() => {
    if (!simRunning) return;
    setHeroTab("agenda");
    const t1 = window.setTimeout(() => setSimStep(1), 650);
    const t2 = window.setTimeout(() => setSimStep(2), 1850);
    const t3 = window.setTimeout(() => {
      setSimStep(3);
      setSimRunning(false);
    }, 3100);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [simRunning]);

  const startLiveWaitlistSimulation = () => {
    setHeroTab("agenda");
    setSimStep(0);
    setSimRunning(true);
    const previewEl = document.getElementById("hero-app-preview");
    if (previewEl && window.innerWidth < 1024) {
      previewEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  const navigateToPage = (view: PublicPageView) => {
    setMobileMenuOpen(false);
    setSelectedGuide(null);
    setPageView(view);
    const nextPath = ROUTE_SEO_META[view].path;
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, "", nextPath);
      window.dispatchEvent(new Event("sforbicia:navigate"));
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const navigateToSection = (sectionId: string) => {
    setMobileMenuOpen(false);
    if (pageView !== "home") {
      navigateToPage("home");
      window.setTimeout(() => {
        document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 90);
    } else {
      document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const openGuidesPage = () => navigateToPage("guides");
  const returnHomeTop = () => {
    if (isNativeApp) {
      if (window.location.pathname !== "/") {
        window.history.pushState({}, "", "/");
        window.dispatchEvent(new Event("sforbicia:navigate"));
      }
      onOpenAuth("login");
      return;
    }
    navigateToPage("home");
  };

  const activeMoment = TIMELINE_MOMENTS[activeMomentIdx];
  const activeCoachPrompt = COACH_PROMPTS.find((p) => p.id === selectedPromptId) || COACH_PROMPTS[0];

  const filteredGuides = OFFICIAL_GUIDES.filter((g) => {
    const matchesCat = guideCategory === "all" || g.category === guideCategory;
    const q = guideSearch.trim().toLowerCase();
    const matchesQuery =
      !q ||
      g.title.toLowerCase().includes(q) ||
      g.excerpt.toLowerCase().includes(q) ||
      g.categoryLabel.toLowerCase().includes(q);
    return matchesCat && matchesQuery;
  });

  return (
    <div
      className="min-h-[100dvh] w-full overflow-x-hidden scroll-smooth bg-[#f0f2f5] text-[#1a2035] font-sans selection:bg-[#1a3a8f] selection:text-white"
    >
      {/* 1. STRICT 3-ZONE TOP BAR CONTRACT (Aligned 100% with Layout.tsx SaaS chrome) */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200/80 shadow-2xs">
        <div className="max-w-[1280px] mx-auto flex items-center justify-between gap-4 px-4 sm:px-6 lg:px-8 h-16">
          {/* Zone 1: Brand mark matching Layout.tsx (#eef2ff icon box + #1a3a8f wordmark) */}
          <button
            type="button"
            onClick={returnHomeTop}
            className="flex items-center gap-2.5 text-left shrink-0 cursor-pointer group"
            aria-label="Torna alla home di SforbiciaSmart"
          >
            <span className="w-10 h-10 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/15 text-[#1a3a8f] flex items-center justify-center shadow-2xs group-hover:bg-[#1a3a8f] group-hover:text-white transition-colors">
              <Scissors className="w-5 h-5" />
            </span>
            <span className="text-lg sm:text-xl font-bold tracking-tight text-[#1a3a8f] whitespace-nowrap">
              SforbiciaSmart
            </span>
          </button>

          {/* Zone 2: 4 concise single-line text links */}
          {!isNativeApp && (
            <nav
              aria-label="Navigazione principale"
              className="hidden md:flex items-center gap-7 text-sm font-semibold text-slate-600"
            >
              <button
                type="button"
                onClick={() => navigateToSection("come-funziona")}
                className="hover:text-[#1a3a8f] transition-colors whitespace-nowrap shrink-0 cursor-pointer py-2"
              >
                Come Funziona
              </button>
              <button
                type="button"
                onClick={() => navigateToSection("funzionalita")}
                className="hover:text-[#1a3a8f] transition-colors whitespace-nowrap shrink-0 cursor-pointer py-2"
              >
                Funzionalità
              </button>
              <button
                type="button"
                onClick={() => navigateToSection("prezzi")}
                className="hover:text-[#1a3a8f] transition-colors whitespace-nowrap shrink-0 cursor-pointer py-2"
              >
                Prezzi
              </button>
              <a
                href="/guide"
                onClick={(e) => {
                  e.preventDefault();
                  openGuidesPage();
                }}
                className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer py-2 flex items-center gap-1.5 ${
                  pageView === "guides"
                    ? "text-[#1a3a8f] font-bold underline underline-offset-4"
                    : "hover:text-[#1a3a8f]"
                }`}
              >
                <BookOpen className="w-4 h-4" />
                <span>Guide</span>
              </a>
            </nav>
          )}

          {/* Zone 3: 1 dominant SaaS button + Mobile drawer trigger */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => (isNativeApp ? returnHomeTop() : onOpenAuth("register"))}
              className="px-4.5 py-2.5 min-h-[44px] text-xs font-bold uppercase tracking-wider text-white bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] rounded-2xl transition-all whitespace-nowrap shrink-0 cursor-pointer shadow-2xs"
            >
              {isNativeApp ? "Torna all'App" : isAuthenticated ? "Area Gestionale" : "Inizia Gratis"}
            </button>
            {!isNativeApp && (
              <button
                type="button"
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                className="md:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-2xl border border-slate-200/80 text-slate-600 hover:text-[#1a3a8f] hover:bg-slate-100 cursor-pointer shadow-2xs"
                aria-label={mobileMenuOpen ? "Chiudi menu" : "Apri menu"}
              >
                {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>
            )}
          </div>
        </div>

        {/* Mobile & Tablet Compact Slide-Down Menu */}
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-slate-200/80 bg-white px-4 py-4 space-y-2 shadow-lg">
            <button
              type="button"
              onClick={() => navigateToSection("come-funziona")}
              className="w-full text-left px-3.5 py-3 min-h-[44px] rounded-2xl text-sm font-semibold text-slate-700 hover:bg-[#eef2ff]/60 hover:text-[#1a3a8f] cursor-pointer"
            >
              Come Funziona
            </button>
            <button
              type="button"
              onClick={() => navigateToSection("funzionalita")}
              className="w-full text-left px-3.5 py-3 min-h-[44px] rounded-2xl text-sm font-semibold text-slate-700 hover:bg-[#eef2ff]/60 hover:text-[#1a3a8f] cursor-pointer"
            >
              Funzionalità Complete
            </button>
            <button
              type="button"
              onClick={() => navigateToSection("prezzi")}
              className="w-full text-left px-3.5 py-3 min-h-[44px] rounded-2xl text-sm font-semibold text-slate-700 hover:bg-[#eef2ff]/60 hover:text-[#1a3a8f] cursor-pointer"
            >
              Listino Prezzi (Gratis / Pro / Elite AI)
            </button>
            <a
              href="/guide"
              onClick={(e) => {
                e.preventDefault();
                openGuidesPage();
              }}
              className="w-full text-left px-3.5 py-3 min-h-[44px] rounded-2xl text-sm font-bold text-[#1a3a8f] bg-[#eef2ff] border border-[#1a3a8f]/15 cursor-pointer flex items-center gap-2"
            >
              <BookOpen className="w-4 h-4" />
              <span>Accademia & Guide Pratiche</span>
            </a>
            <div className="pt-2 border-t border-slate-100 flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenAuth("login");
                }}
                className="flex-1 min-h-[44px] text-xs font-bold uppercase tracking-wider text-[#1a2035] border border-slate-200/80 rounded-2xl hover:bg-slate-50 cursor-pointer"
              >
                Accedi
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenAuth("register");
                }}
                className="flex-1 min-h-[44px] text-xs font-bold uppercase tracking-wider text-white bg-[#1a3a8f] rounded-2xl hover:bg-[#132c6e] cursor-pointer"
              >
                Crea Salone €0
              </button>
            </div>
          </div>
        )}
      </header>

      {/* ===================================================================== */}
      {/* VIEW 1: UNIFIED HOME LANDING PAGE (Match 100% SaaS Light Royal Blue)  */}
      {/* ===================================================================== */}
      {pageView === "home" ? (
        <main id="top">
          {/* ATTO 1: LUMINOUS SAAS HERO (#f0f2f5 / #ffffff + #1a3a8f + #eef2ff blurs) */}
          <section className="relative bg-gradient-to-b from-white via-[#f8f9fc] to-[#f0f2f5] border-b border-slate-200/80 overflow-hidden">
            {/* Lightweight SaaS radial atmospheric glows (GPU-friendly on iOS Safari) */}
            <div
              aria-hidden="true"
              className="absolute -top-36 -left-36 w-[440px] h-[440px] rounded-full pointer-events-none"
              style={{ background: "radial-gradient(circle, rgba(238,242,255,0.95) 0%, rgba(238,242,255,0) 70%)" }}
            />
            <div
              aria-hidden="true"
              className="absolute -bottom-32 -right-32 w-[480px] h-[480px] rounded-full pointer-events-none"
              style={{ background: "radial-gradient(circle, rgba(219,234,254,0.85) 0%, rgba(219,234,254,0) 70%)" }}
            />

            <div className="relative z-10 max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-10 pb-12 lg:pt-16 lg:pb-16">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
                {/* Left Column: Crisp #1a2035 & #1a3a8f SaaS Copy */}
                <div className="lg:col-span-6 space-y-6">
                  <p className="text-[11px] font-bold tracking-widest uppercase text-[#1a3a8f]">
                    Gestionale Cloud Italiano · Parrucchieri, Saloni Unisex & Barber Shop
                  </p>

                  <h1
                    className="text-3xl sm:text-5xl lg:text-[3.15rem] font-bold tracking-tight leading-[1.09] text-[#1a2035]"
                    style={{ textWrap: "balance" }}
                  >
                    Meno pensieri alla cassa.{" "}
                    <span className="text-[#1a3a8f]">Più arte in poltrona.</span>
                  </h1>

                  <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl font-medium">
                    Il software gestionale completo per chi lavora con forbici, colore e barba.{" "}
                    <strong className="text-[#1a2035] font-bold">SforbiciaSmart</strong> unisce prenotazioni online 24/7 (Link &amp; QR Code), agenda multi-operatore con prenotazione vocale AI, cronologia schede tecniche colore, lista d'attesa su WhatsApp, cassa con Up-selling AI, magazzino sottosoglia, provvigioni staff e Specchio Virtuale Look AI. Tutto pronto in{" "}
                    <strong className="text-[#1a3a8f] font-bold">3 minuti</strong>, con un Coach AI 24/7 al tuo fianco.
                  </p>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => onOpenAuth("register")}
                      className="min-h-[48px] px-6 py-3 text-xs sm:text-sm font-bold uppercase tracking-wider text-white bg-[#1a3a8f] hover:bg-[#132c6e] active:scale-[0.98] rounded-2xl shadow-md shadow-blue-900/20 transition-all flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>Crea Salone Gratis (€0)</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={startLiveWaitlistSimulation}
                      className="min-h-[48px] px-5 py-3 text-xs sm:text-sm font-bold text-[#1a3a8f] bg-white hover:bg-[#eef2ff]/70 border border-[#1a3a8f]/20 active:scale-[0.98] rounded-2xl shadow-2xs transition-all flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Play className="w-4 h-4 text-[#1a3a8f]" />
                      <span>Simula Disdetta Live</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-slate-600 font-medium">
                    <button
                      type="button"
                      onClick={() => onOpenAuth("login")}
                      className="text-[#1a3a8f] font-bold underline underline-offset-4 hover:text-[#132c6e] cursor-pointer py-1"
                    >
                      Hai già un account? Accedi
                    </button>
                    <span>·</span>
                    <span>Piano Gratis per sempre su 1 sede</span>
                    <span>·</span>
                    <span>Nessuna carta richiesta</span>
                  </div>
                </div>

                {/* Right Column: Interactive Live App Preview matching real SaaS cards */}
                <div id="hero-app-preview" className="lg:col-span-6">
                  <div className="rounded-3xl bg-white border border-slate-200/80 shadow-xl shadow-gray-200/60 overflow-hidden">
                    {/* SaaS Royal Blue Top Bar */}
                    <div className="px-4 sm:px-5 py-3.5 bg-[#1a3a8f] text-white flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0" />
                        <span className="text-xs font-bold tracking-tight truncate">
                          SforbiciaSmart · Anteprima Operativa
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-blue-100 tabular-nums shrink-0">
                        PC · Tablet · Mobile
                      </span>
                    </div>

                    {/* Interactive App Navigation Tabs */}
                    <div className="px-3 sm:px-4 pt-3 bg-[#f8f9fc] border-b border-slate-200/80 flex items-center gap-1.5 overflow-x-auto">
                      {(
                        [
                          { id: "agenda", label: "Agenda & Waitlist", icon: Calendar },
                          { id: "clienti", label: "Schede Clienti", icon: Users },
                          { id: "cassa", label: "Cassa & AI", icon: TrendingUp },
                          { id: "provvigioni", label: "Provvigioni", icon: Award }
                        ] as const
                      ).map((tab) => {
                        const Icon = tab.icon;
                        const active = heroTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setHeroTab(tab.id)}
                            className={`px-3 py-2.5 min-h-[44px] rounded-t-2xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                              active
                                ? "bg-white text-[#1a3a8f] border-t border-x border-slate-200/80 -mb-px"
                                : "text-slate-600 hover:text-[#1a3a8f]"
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                            <span>{tab.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Interactive Workspace Body */}
                    <div className="p-4 sm:p-5 bg-white text-[#1a2035] space-y-4">
                      {heroTab === "agenda" && (
                        <>
                          {/* Live KPI Summary matching DashboardScreen cards */}
                          <div className="grid grid-cols-3 gap-2.5">
                            <div className="p-3 rounded-2xl bg-[#f8f9fc] border border-slate-200/80">
                              <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider block">
                                Incasso Oggi
                              </span>
                              <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-[#1a2035]">
                                {simStep === 3 ? "€ 1.245,00" : "€ 1.180,00"}
                              </span>
                            </div>
                            <div className="p-3 rounded-2xl bg-[#f8f9fc] border border-slate-200/80">
                              <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider block">
                                Poltrone
                              </span>
                              <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-[#1a3a8f]">
                                {simStep === 3 ? "98% Piene" : "92% Piene"}
                              </span>
                            </div>
                            <div className="p-3 rounded-2xl bg-[#f8f9fc] border border-slate-200/80">
                              <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider block">
                                Waitlist
                              </span>
                              <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-emerald-700">
                                {simStep === 3 ? "Recuperato!" : "3 in attesa"}
                              </span>
                            </div>
                          </div>

                          {/* Multi-Operator Mini Slots */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                            <div className="p-3 rounded-2xl bg-[#eef2ff]/70 border border-[#1a3a8f]/15 space-y-1">
                              <div className="flex justify-between font-bold text-[#1a3a8f] tabular-nums">
                                <span>15:00 · Martina</span>
                                <span>€ 115</span>
                              </div>
                              <p className="text-slate-600 font-medium">
                                Balayage Miele + Gloss + Piega · Giulia M.
                              </p>
                            </div>
                            <div className="p-3 rounded-2xl bg-[#f8f9fc] border border-slate-200/80 space-y-1">
                              <div className="flex justify-between font-bold text-[#1a2035] tabular-nums">
                                <span>15:15 · Luca</span>
                                <span>€ 42</span>
                              </div>
                              <p className="text-slate-600 font-medium">
                                Taglio Sfumato + Barba Panno Caldo · Marco D.
                              </p>
                            </div>
                          </div>

                          {/* Live Interactive Waitlist Slot Recovery Box */}
                          <div
                            className={`p-3.5 rounded-2xl border transition-all ${
                              simStep === 3
                                ? "bg-emerald-50 border-emerald-200/80"
                                : "bg-amber-50/75 border-amber-200/80"
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                              <span className="text-xs font-bold text-[#1a2035] flex items-center gap-1.5">
                                {simStep === 3 ? (
                                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                                ) : (
                                  <MessageSquare className="w-4 h-4 text-amber-700" />
                                )}
                                {simStep === 0 && "16:00 · Slot liberato per disdetta (-€ 65,00)"}
                                {simStep === 1 && "Ricerca clienti compatibili in Lista d'Attesa..."}
                                {simStep === 2 && "Messaggio WhatsApp + Magic Link inviato a Elena R."}
                                {simStep === 3 && "16:00 · Confermato da Elena R. (+€ 65,00 recuperati!)"}
                              </span>
                              <button
                                type="button"
                                onClick={startLiveWaitlistSimulation}
                                className="px-3.5 py-1.5 min-h-[38px] text-[11px] font-bold rounded-xl bg-[#1a3a8f] text-white hover:bg-[#132c6e] transition-colors flex items-center gap-1.5 cursor-pointer shrink-0 shadow-2xs"
                              >
                                {simStep === 3 ? (
                                  <>
                                    <RotateCcw className="w-3 h-3" />
                                    <span>Ripeti</span>
                                  </>
                                ) : (
                                  <>
                                    <Play className="w-3 h-3" />
                                    <span>{simRunning ? "Invio..." : "Recupera su WhatsApp"}</span>
                                  </>
                                )}
                              </button>
                            </div>
                            <div className="w-full h-1.5 bg-black/10 rounded-full overflow-hidden">
                              <div
                                className={`h-full transition-all duration-500 ${
                                  simStep === 3 ? "bg-emerald-600" : "bg-[#1a3a8f]"
                                }`}
                                style={{
                                  width:
                                    simStep === 0
                                      ? "20%"
                                      : simStep === 1
                                      ? "55%"
                                      : simStep === 2
                                      ? "82%"
                                      : "100%"
                                }}
                              />
                            </div>
                          </div>
                        </>
                      )}

                      {heroTab === "clienti" && (
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-600">
                              Scegli profilo di esempio:
                            </span>
                            <div className="inline-flex p-1 bg-[#f0f2f5] rounded-2xl border border-slate-200/80">
                              <button
                                type="button"
                                onClick={() => setHeroClientIdx(0)}
                                className={`px-3 py-1.5 text-xs font-bold rounded-xl cursor-pointer transition-all ${
                                  heroClientIdx === 0
                                    ? "bg-white text-[#1a3a8f] shadow-2xs"
                                    : "text-slate-600"
                                }`}
                              >
                                Chiara B. (Colore)
                              </button>
                              <button
                                type="button"
                                onClick={() => setHeroClientIdx(1)}
                                className={`px-3 py-1.5 text-xs font-bold rounded-xl cursor-pointer transition-all ${
                                  heroClientIdx === 1
                                    ? "bg-white text-[#1a3a8f] shadow-2xs"
                                    : "text-slate-600"
                                }`}
                              >
                                Marco F. (Taglio & Barba)
                              </button>
                            </div>
                          </div>

                          <div className="p-4 rounded-2xl bg-[#f8f9fc] border border-slate-200/80 space-y-2.5 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2">
                              <strong className="text-sm text-[#1a2035]">
                                {heroClientIdx === 0
                                  ? "Chiara Bellini · Cliente VIP"
                                  : "Marco Ferretti · Abbonato Mensile"}
                              </strong>
                              <span className="font-mono font-bold text-emerald-700">
                                Consenso GDPR WhatsApp: Attivo
                              </span>
                            </div>
                            <p className="text-slate-600 leading-relaxed">
                              <strong className="text-[#1a2035]">Scheda Tecnica:</strong>{" "}
                              {heroClientIdx === 0
                                ? "Radice 40g 6.0 + 20g 6.35 Ox 20 vol (35 min). Lunghezze gloss 9.13 per tonalità fredda."
                                : "Skin fade alto 0.5 mm sfumato a pettine, ciuffo forbice leggero. Barba squadrata + Olio Legno di Cedro."}
                            </p>
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-slate-600 font-mono tabular-nums">
                              <span>
                                Prezzo VIP dedicato:{" "}
                                <strong className="text-[#1a3a8f]">
                                  {heroClientIdx === 0 ? "€ 62,00 (Piega incl.)" : "€ 32,00 (Combo)"}
                                </strong>
                              </span>
                              <span>Ultimo passaggio: 18 giorni fa</span>
                            </div>
                          </div>
                        </div>
                      )}

                      {heroTab === "cassa" && (
                        <div className="space-y-3 text-xs">
                          <div className="p-3.5 rounded-2xl bg-[#f8f9fc] border border-slate-200/80 space-y-2">
                            <div className="flex justify-between font-bold text-[#1a2035] border-b border-slate-200/80 pb-2">
                              <span>Chiusura Conto in Poltrona</span>
                              <span className="font-mono tabular-nums text-[#1a3a8f]">
                                Totale: {heroUpsellAdded ? "€ 89,00" : "€ 65,00"}
                              </span>
                            </div>
                            <div className="flex justify-between text-slate-600 font-medium">
                              <span>1x Colore + Taglio & Piega (Op. Martina)</span>
                              <span className="font-mono tabular-nums">€ 65,00</span>
                            </div>
                            {heroUpsellAdded && (
                              <div className="flex justify-between text-emerald-700 font-bold">
                                <span>1x Maschera Sigillante Colore 250ml (-1 Magazzino)</span>
                                <span className="font-mono tabular-nums">€ 24,00</span>
                              </div>
                            )}
                          </div>

                          <div className="p-3.5 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/15 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                            <div>
                              <span className="font-bold text-[#1a3a8f] block">
                                Suggerimento Up-selling AI in Cassa
                              </span>
                              <span className="text-slate-600 font-medium">
                                Proponi Maschera Sigillante Colore 250ml (Scorta: {heroUpsellAdded ? "5" : "6"} pz)
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setHeroUpsellAdded((v) => !v)}
                              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#1a3a8f] text-white font-bold hover:bg-[#132c6e] cursor-pointer shrink-0 flex items-center justify-center gap-1 shadow-2xs"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>{heroUpsellAdded ? "Rimuovi (+€ 24)" : "Aggiungi (+€ 24)"}</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {heroTab === "provvigioni" && (
                        <div className="space-y-3 text-xs">
                          <div className="rounded-2xl border border-slate-200/80 overflow-hidden">
                            <table className="w-full text-left">
                              <thead className="bg-[#f8f9fc] text-slate-600 border-b border-slate-200/80">
                                <tr>
                                  <th className="p-2.5 font-bold">Collaboratore</th>
                                  <th className="p-2.5 font-bold font-mono tabular-nums">Servizi (40%)</th>
                                  <th className="p-2.5 font-bold font-mono tabular-nums">Prodotti (15%)</th>
                                  <th className="p-2.5 font-bold font-mono tabular-nums">Totale</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                                <tr>
                                  <td className="p-2.5 font-sans font-bold text-[#1a2035]">Martina R.</td>
                                  <td className="p-2.5">€ 1.280,00</td>
                                  <td className="p-2.5">€ 112,50</td>
                                  <td className="p-2.5 font-bold text-[#1a3a8f]">€ 1.392,50</td>
                                </tr>
                                <tr>
                                  <td className="p-2.5 font-sans font-bold text-[#1a2035]">Luca V.</td>
                                  <td className="p-2.5">€ 1.040,00</td>
                                  <td className="p-2.5">€ 78,00</td>
                                  <td className="p-2.5 font-bold text-[#1a3a8f]">€ 1.118,00</td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-600 font-medium">
                              Solo il Titolare visualizza i margini completi.
                            </span>
                            <button
                              type="button"
                              onClick={() => setHeroExcelExported(true)}
                              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#1a3a8f] text-white font-bold flex items-center gap-1.5 cursor-pointer hover:bg-[#132c6e] shadow-2xs"
                            >
                              <FileSpreadsheet className="w-3.5 h-3.5" />
                              <span>{heroExcelExported ? "File Excel Pronto!" : "Esporta Excel"}</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Built-in Coach AI Dock matching SaaS light indigo tone */}
                      <div className="p-3.5 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <span className="w-8 h-8 rounded-xl bg-[#1a3a8f] text-white flex items-center justify-center shrink-0 shadow-2xs">
                            <Bot className="w-4 h-4" />
                          </span>
                          <div className="text-xs leading-relaxed">
                            <strong className="block text-[#1a3a8f]">
                              Coach AI 24/7 SforbiciaSmart
                            </strong>
                            <span className="text-slate-700 font-medium">
                              "Domani hai 2 slot liberi: vuoi che prepari il messaggio WhatsApp per i clienti inattivi?"
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigateToSection("coach-ai")}
                          className="px-3.5 py-2 min-h-[38px] rounded-xl bg-white hover:bg-[#1a3a8f] text-[#1a3a8f] hover:text-white border border-[#1a3a8f]/20 text-xs font-bold whitespace-nowrap cursor-pointer shrink-0 transition-colors"
                        >
                          Prova il Coach AI
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Full-Width 4-Metric Quantitative Proof Row (SaaS KPI Card Style) */}
              <div className="mt-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
                <div className="bg-white border border-slate-200/80 rounded-3xl p-5 shadow-2xs">
                  <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#1a2035]">
                    3 minuti
                  </p>
                  <p className="text-xs sm:text-sm text-slate-600 font-medium mt-1">
                    Tempo medio per configurare salone, listino servizi e team senza tecnici
                  </p>
                </div>
                <div className="bg-white border border-slate-200/80 rounded-3xl p-5 shadow-2xs">
                  <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#1a3a8f]">
                    -85% buchi
                  </p>
                  <p className="text-xs sm:text-sm text-slate-600 font-medium mt-1">
                    Poltrone vuote recuperate automaticamente dalla Lista d'Attesa WhatsApp
                  </p>
                </div>
                <div className="bg-white border border-slate-200/80 rounded-3xl p-5 shadow-2xs">
                  <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#1a2035]">
                    +22% scontrino
                  </p>
                  <p className="text-xs sm:text-sm text-slate-600 font-medium mt-1">
                    Aumento medio della rivendita prodotti grazie all'Up-selling AI in cassa
                  </p>
                </div>
                <div className="bg-white border border-slate-200/80 rounded-3xl p-5 shadow-2xs">
                  <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-emerald-700">
                    100% GDPR
                  </p>
                  <p className="text-xs sm:text-sm text-slate-600 font-medium mt-1">
                    Isolamento cloud per sede, ruoli Titolare/Staff e certificato cancellazione dati
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* ATTO 2A: LUMINOUS SAAS SPOTLIGHT — SPECCHIO VIRTUALE LOOK AI (PRIMA <-> DOPO) */}
          <section id="come-funziona" className="py-16 lg:py-24 bg-white border-b border-slate-200/80">
            <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
              <div className="max-w-3xl space-y-3">
                <p className="text-[11px] font-bold tracking-widest uppercase text-[#1a3a8f]">
                  Consulenza d'Immagine & Memoria Tecnica
                </p>
                <h2
                  className="text-2xl sm:text-4xl font-bold tracking-tight text-[#1a2035]"
                  style={{ textWrap: "balance" }}
                >
                  Mostra il nuovo look prima delle forbici. Salva la formula per sempre.
                </h2>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed font-medium">
                  Che il tuo salone realizzi balayage, colorazioni sartoriali, tagli geometrici o sfumature fade con rifinitura barba,{" "}
                  <strong className="text-[#1a2035]">SforbiciaSmart</strong> elimina l'indecisione in poltrona con lo Specchio Virtuale Look AI e custodisce ogni formula nella Scheda Tecnica del cliente.
                </p>
              </div>

              {/* Luminous SaaS Royal-Indigo Soft Container (replaces harsh black box) */}
              <div className="rounded-3xl bg-gradient-to-br from-[#eef2ff] via-[#f8f9fc] to-white p-6 sm:p-8 lg:p-10 shadow-sm border border-[#1a3a8f]/15 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
                {/* Interactive Draggable Portrait Slider */}
                <div className="lg:col-span-6 space-y-4">
                  <div className="relative w-full max-w-md mx-auto aspect-[3/4] rounded-3xl overflow-hidden border border-[#1a3a8f]/20 bg-white select-none shadow-lg">
                    {/* Base Image: DOPO (After) */}
                    {!afterErr ? (
                      <img
                        src={lookAfterImg}
                        alt="Risultato finale dopo la trasformazione balayage e onde morbide in salone"
                        width={450}
                        height={602}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        onError={() => setAfterErr(true)}
                        className="absolute inset-0 w-full h-full object-cover"
                      />
                    ) : (
                      <div className="absolute inset-0 bg-gradient-to-br from-[#eef2ff] to-blue-100 flex items-center justify-center p-6 text-center text-sm font-bold text-[#1a3a8f]">
                        Anteprima DOPO · Balayage Miele & Onde
                      </div>
                    )}

                    {/* Clipped Overlay: PRIMA (Before) */}
                    <div
                      className="absolute inset-0 overflow-hidden"
                      style={{ clipPath: `inset(0 ${100 - lookSlider}% 0 0)` }}
                    >
                      {!beforeErr ? (
                        <img
                          src={lookBeforeImg}
                          alt="Stato iniziale prima del servizio taglio e colore in salone"
                          width={450}
                          height={602}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={() => setBeforeErr(true)}
                          className="absolute inset-0 w-full h-full object-cover"
                        />
                      ) : (
                        <div className="absolute inset-0 bg-gradient-to-br from-slate-200 to-slate-100 flex items-center justify-center p-6 text-center text-sm font-bold text-[#1a2035]">
                          Stato PRIMA · Capello Naturale
                        </div>
                      )}
                    </div>

                    {/* Vertical Divider Handle */}
                    <div
                      aria-hidden="true"
                      className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_12px_rgba(26,58,143,0.75)] pointer-events-none"
                      style={{ left: `${lookSlider}%` }}
                    >
                      <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-10 h-10 rounded-full bg-white text-[#1a3a8f] border border-[#1a3a8f]/20 shadow-lg flex items-center justify-center">
                        <SlidersHorizontal className="w-4 h-4" />
                      </div>
                    </div>

                    {/* Corner Labels */}
                    <span className="absolute top-3 left-3 px-2.5 py-1 rounded-xl bg-white/90 text-[11px] font-bold tracking-wider uppercase text-[#1a2035] shadow-2xs">
                      Prima
                    </span>
                    <span className="absolute top-3 right-3 px-2.5 py-1 rounded-xl bg-[#1a3a8f] text-[11px] font-bold tracking-wider uppercase text-white shadow-2xs">
                      Dopo Look AI
                    </span>
                  </div>

                  {/* Accessible Range Slider + Quick Presets */}
                  <div className="max-w-md mx-auto space-y-2.5">
                    <div className="flex items-center justify-between text-xs text-[#1a2035]">
                      <label htmlFor="look-ai-range" className="font-bold">
                        Trascina per confrontare Prima ↔ Dopo
                      </label>
                      <span className="font-mono font-bold tabular-nums text-[#1a3a8f]">
                        {lookSlider}%
                      </span>
                    </div>
                    <input
                      id="look-ai-range"
                      type="range"
                      min={5}
                      max={95}
                      value={lookSlider}
                      onChange={(e) => setLookSlider(Number(e.target.value))}
                      className="w-full accent-[#1a3a8f] h-2 bg-slate-200 rounded-lg cursor-pointer"
                    />
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => setLookSlider(85)}
                        className="min-h-[40px] px-2 py-1.5 rounded-2xl bg-white hover:bg-[#eef2ff] text-[#1a2035] border border-slate-200/80 text-xs font-bold cursor-pointer shadow-2xs"
                      >
                        Vedi Prima
                      </button>
                      <button
                        type="button"
                        onClick={() => setLookSlider(50)}
                        className="min-h-[40px] px-2 py-1.5 rounded-2xl bg-white hover:bg-[#eef2ff] text-[#1a2035] border border-slate-200/80 text-xs font-bold cursor-pointer shadow-2xs"
                      >
                        Confronto 50%
                      </button>
                      <button
                        type="button"
                        onClick={() => setLookSlider(12)}
                        className="min-h-[40px] px-2 py-1.5 rounded-2xl bg-[#1a3a8f] hover:bg-[#132c6e] text-white text-xs font-bold cursor-pointer shadow-2xs"
                      >
                        Vedi Dopo AI
                      </button>
                    </div>
                  </div>
                </div>

                {/* Right Column: How Look AI + Schede Tecniche work together */}
                <div className="lg:col-span-6 space-y-6">
                  <div className="space-y-3">
                    <span className="text-[11px] font-bold uppercase tracking-widest text-[#1a3a8f]">
                      Specchio Virtuale Look AI · Esclusiva Piano Elite AI
                    </span>
                    <h3 className="text-2xl sm:text-3xl font-bold tracking-tight leading-tight text-[#1a2035]">
                      Zero paura di cambiare look: il cliente approva l'anteprima sul suo volto reale.
                    </h3>
                    <p className="text-sm sm:text-base text-slate-600 leading-relaxed font-medium">
                      Scatta o carica una foto direttamente dal tablet o dallo smartphone in poltrona: in pochi secondi SforbiciaSmart genera l'anteprima realistica di taglio, schiaritura, colore o styling barba.
                    </p>
                  </div>

                  {/* Interactive Technical Card Preview connected to Look AI */}
                  <div className="rounded-3xl bg-white border border-slate-200/80 p-5 space-y-3 shadow-2xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                      <span className="text-xs font-bold text-[#1a2035] flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-[#1a3a8f]" />
                        Scheda Tecnica Associata al Cliente
                      </span>
                      <span className="text-[11px] font-mono font-bold text-emerald-700">
                        Sincronizzata su tutte le sedi
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-600">
                      <div className="p-3.5 rounded-2xl bg-[#f8f9fc] border border-slate-200/70">
                        <span className="text-[11px] font-bold text-[#1a3a8f] block mb-1">
                          Formula Colore / Misure Taglio
                        </span>
                        <p className="leading-relaxed">
                          Schiaritura Balayage Miele + Gloss 9.13 · Taglio scalato alle spalle. (Oppure per Barber: Fade 0.5mm + Barba oli essenziali)
                        </p>
                      </div>
                      <div className="p-3.5 rounded-2xl bg-[#f8f9fc] border border-slate-200/70">
                        <span className="text-[11px] font-bold text-[#1a3a8f] block mb-1">
                          Prezzi Personalizzati VIP
                        </span>
                        <p className="leading-relaxed font-mono tabular-nums">
                          Listino cliente salvato: € 88,00 invece di € 98,00 · Nota cute delicata sempre visibile in agenda.
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => onOpenAuth("register")}
                      className="min-h-[48px] px-6 py-3 rounded-2xl bg-[#1a3a8f] hover:bg-[#132c6e] text-white text-xs sm:text-sm font-bold uppercase tracking-wider flex items-center gap-2 cursor-pointer shadow-md shadow-blue-900/15"
                    >
                      <span>Prova SforbiciaSmart Gratis</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateToSection("prezzi")}
                      className="min-h-[48px] px-5 py-3 rounded-2xl bg-white border border-slate-200/90 hover:bg-[#eef2ff]/60 text-xs sm:text-sm font-bold text-[#1a2035] cursor-pointer shadow-2xs"
                    >
                      Confronta Piani Pro & Elite AI
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* ATTO 2B: TIMELINE INTERATTIVA "UNA GIORNATA IN SALONE (09:00 -> 20:00)" */}
          <section id="funzionalita" className="py-16 lg:py-24 bg-[#f0f2f5] border-b border-slate-200/80">
            <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
                <div className="max-w-2xl space-y-3">
                  <p className="text-[11px] font-bold tracking-widest uppercase text-[#1a3a8f]">
                    Tutte le Funzionalità · Dalla Prima Serranda alla Chiusura Serale
                  </p>
                  <h2
                    className="text-2xl sm:text-4xl font-bold tracking-tight text-[#1a2035]"
                    style={{ textWrap: "balance" }}
                  >
                    Una giornata tipo nel tuo salone, dalle 09:00 alle 20:00.
                  </h2>
                </div>
                <p className="text-sm text-slate-600 font-medium max-w-md">
                  Seleziona un orario della giornata per testare dal vivo ogni strumento del gestionale per parrucchieri e barber shop.
                </p>
              </div>

              {/* 5 Interactive Hour Tabs matching Layout.tsx active blue style */}
              <div className="flex lg:grid lg:grid-cols-5 gap-2.5 overflow-x-auto pb-2 lg:pb-0">
                {TIMELINE_MOMENTS.map((moment, idx) => {
                  const active = idx === activeMomentIdx;
                  return (
                    <button
                      key={moment.id}
                      type="button"
                      onClick={() => setActiveMomentIdx(idx)}
                      className={`min-w-[175px] lg:min-w-0 p-4 rounded-2xl border text-left transition-all cursor-pointer shrink-0 ${
                        active
                          ? "bg-[#1a3a8f] text-white border-[#1a3a8f] shadow-md shadow-blue-900/15"
                          : "bg-white text-[#1a2035] border-slate-200/80 hover:border-[#1a3a8f]/40 hover:bg-[#eef2ff]/30 shadow-2xs"
                      }`}
                    >
                      <span
                        className={`text-xs font-mono font-bold block ${
                          active ? "text-blue-100" : "text-[#1a3a8f]"
                        }`}
                      >
                        {moment.time}
                      </span>
                      <span className="text-sm font-bold block mt-0.5">{moment.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Active Moment Interactive Stage */}
              <div className="bg-white rounded-3xl border border-slate-200/80 shadow-2xs p-6 sm:p-8 lg:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
                {/* Left Copy */}
                <div className="lg:col-span-6 space-y-5">
                  <div className="flex items-center gap-2 text-xs font-mono font-bold text-[#1a3a8f]">
                    <Clock className="w-4 h-4" />
                    <span>ORE {activeMoment.time} · {activeMoment.label.toUpperCase()}</span>
                  </div>
                  <h3 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#1a2035] leading-tight">
                    {activeMoment.title}
                  </h3>
                  <p className="text-sm sm:text-base text-slate-600 leading-relaxed font-medium">
                    {activeMoment.seoLead}
                  </p>
                  <ul className="space-y-2.5 pt-1">
                    {activeMoment.bullets.map((b, i) => (
                      <li key={i} className="flex items-start gap-2.5 text-sm text-slate-700">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-1" />
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Right Tactile Mini-Module Preview */}
                <div className="lg:col-span-6">
                  {activeMoment.id === "0900" && (
                    <div className="rounded-3xl bg-[#f8f9fc] border border-slate-200/80 p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#1a2035] flex items-center gap-1.5">
                          <Building2 className="w-4 h-4 text-[#1a3a8f]" />
                          Selettore Multi-Sede Istantaneo
                        </span>
                        <div className="inline-flex p-1 bg-white rounded-2xl border border-slate-200/80">
                          <button
                            type="button"
                            onClick={() => setSelectedBranch("milano")}
                            className={`px-3 py-1.5 text-xs font-bold rounded-xl cursor-pointer ${
                              selectedBranch === "milano"
                                ? "bg-[#1a3a8f] text-white"
                                : "text-slate-600"
                            }`}
                          >
                            Sede Centro
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedBranch("brera")}
                            className={`px-3 py-1.5 text-xs font-bold rounded-xl cursor-pointer ${
                              selectedBranch === "brera"
                                ? "bg-[#1a3a8f] text-white"
                                : "text-slate-600"
                            }`}
                          >
                            Sede Brera
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div className="p-3.5 rounded-2xl bg-white border border-slate-200/80">
                          <span className="text-slate-600 font-bold uppercase tracking-wider text-[10px] block">
                            Collaboratori Attivi
                          </span>
                          <strong className="text-base font-bold text-[#1a2035] font-mono">
                            {selectedBranch === "milano" ? "5 Operatori" : "3 Operatori"}
                          </strong>
                        </div>
                        <div className="p-3.5 rounded-2xl bg-white border border-slate-200/80">
                          <span className="text-slate-600 font-bold uppercase tracking-wider text-[10px] block">
                            Clienti da Excel
                          </span>
                          <strong className="text-base font-bold text-emerald-700 font-mono">
                            {selectedBranch === "milano" ? "1.240 Schede" : "680 Schede"}
                          </strong>
                        </div>
                      </div>

                      <div className="p-3.5 rounded-2xl bg-white border border-slate-200/80 text-xs space-y-1.5">
                        <div className="flex justify-between font-bold text-[#1a3a8f]">
                          <span>09:30 · Appuntamento Sincronizzato</span>
                          <span className="font-mono">45 min</span>
                        </div>
                        <p className="text-slate-600">
                          {selectedBranch === "milano"
                            ? "Poltrona 2 · Federica L. (Ritocco Radice + Piega) · Nota allergia già in evidenza"
                            : "Poltrona 1 · Matteo G. (Taglio Sfumato + Barba) · Listino VIP applicato"}
                        </p>
                      </div>
                    </div>
                  )}

                  {activeMoment.id === "1100" && (
                    <div className="rounded-3xl bg-[#f8f9fc] border border-slate-200/80 p-5 space-y-4">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-[#1a2035]">
                          Anteprima Messaggio WhatsApp & Magic Link
                        </span>
                        <span className="text-[11px] font-mono text-emerald-700 font-bold">
                          Anticipo protetto: € 20,00
                        </span>
                      </div>

                      <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200/80 text-xs text-slate-800 space-y-2.5">
                        <p className="leading-relaxed">
                          "Ciao Giulia! Si è appena liberato un posto oggi alle <strong>11:30</strong> con Martina per il tuo Balayage + Piega. Vuoi bloccarlo subito?"
                        </p>
                        <button
                          type="button"
                          onClick={() => setMagicLinkConfirmed((v) => !v)}
                          className={`w-full min-h-[42px] px-4 py-2 rounded-xl font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                            magicLinkConfirmed
                              ? "bg-emerald-700 text-white"
                              : "bg-white text-emerald-800 border border-emerald-300 hover:bg-emerald-100/60"
                          }`}
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>
                            {magicLinkConfirmed
                              ? "Posto Confermato in Agenda! (Clicca per testare di nuovo)"
                              : "Magic Link: Tocca per Confermare il Posto alle 11:30"}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  {activeMoment.id === "1500" && (
                    <div className="rounded-3xl bg-[#f8f9fc] border border-slate-200/80 p-5 space-y-3.5 text-xs">
                      <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200/80 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                          <div>
                            <strong className="text-amber-900 block">
                              Avviso Magazzino Sottosoglia
                            </strong>
                            <span className="text-amber-800">
                              Tinta 7.1 Biondo Cenere · Scorta attuale: 2 tubi (Soglia min: 5)
                            </span>
                          </div>
                        </div>
                        <Package className="w-4 h-4 text-amber-700 shrink-0" />
                      </div>

                      <div className="p-4 rounded-2xl bg-white border border-slate-200/80 space-y-2.5">
                        <div className="flex justify-between font-bold text-[#1a2035]">
                          <span>Registro Prestazioni & Up-selling AI</span>
                          <span className="font-mono tabular-nums text-[#1a3a8f]">
                            Totale: {timelineUpsellAdded ? "€ 74,00" : "€ 55,00"}
                          </span>
                        </div>
                        <p className="text-slate-600">
                          Servizio eseguito: Taglio + Trattamento Cheratina (€ 55,00)
                        </p>
                        <button
                          type="button"
                          onClick={() => setTimelineUpsellAdded((v) => !v)}
                          className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#eef2ff] hover:bg-blue-100 border border-[#1a3a8f]/15 text-[#1a3a8f] font-bold flex items-center justify-between cursor-pointer"
                        >
                          <span>
                            {timelineUpsellAdded
                              ? "Aggiunto Olio Ristrutturante (+€ 19,00 · -1 Stock)"
                              : "Suggerimento AI: Proponi Olio Ristrutturante (+€ 19,00)"}
                          </span>
                          <Plus className="w-4 h-4 shrink-0" />
                        </button>
                      </div>
                    </div>
                  )}

                  {activeMoment.id === "1830" && (
                    <div className="rounded-3xl bg-[#f8f9fc] border border-slate-200/80 p-5 space-y-3.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[#1a2035]">
                          Generatore Promo Flash · Clienti &gt; 60gg
                        </span>
                        <div className="inline-flex p-1 bg-white rounded-2xl border border-slate-200/80">
                          {(
                            [
                              { id: "percent", label: "-15%" },
                              { id: "euro", label: "-€ 10" },
                              { id: "omaggio", label: "Omaggio" }
                            ] as const
                          ).map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => setPromoType(p.id)}
                              className={`px-2.5 py-1.5 font-bold rounded-xl cursor-pointer ${
                                promoType === p.id
                                  ? "bg-[#1a3a8f] text-white"
                                  : "text-slate-600"
                              }`}
                            >
                              {p.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="p-4 rounded-2xl bg-white border border-slate-200/80 space-y-2">
                        <div className="flex items-center justify-between text-[11px] text-slate-600">
                          <span>Testo scritto dal Copywriter AI</span>
                          <span className="text-emerald-700 font-bold">18 destinatari GDPR</span>
                        </div>
                        <p className="text-slate-700 leading-relaxed italic">
                          {promoType === "percent" &&
                            '"Ciao Sara, è da un po\' che non ci vediamo in salone! Questa settimana abbiamo riservato per te il 15% di attenzione sul tuo prossimo servizio colore o piega. Ti aspettiamo!"'}
                          {promoType === "euro" &&
                            '"Ciao Marco, ci farebbe piacere rivederti in poltrona! Fino a venerdì hai un buono dedicato di € 10,00 sul tuo prossimo Taglio & Barba. Scrivici qui per scegliere l\'orario!"'}
                          {promoType === "omaggio" &&
                            '"Ciao Elena, per il tuo ritorno in salone questa settimana ti regaliamo una Maschera Ristrutturante in poltrona insieme al tuo servizio abituale. Rispondi per prenotare!"'}
                        </p>
                      </div>
                    </div>
                  )}

                  {activeMoment.id === "2000" && (
                    <div className="rounded-3xl bg-[#f8f9fc] border border-slate-200/80 p-5 space-y-3.5 text-xs">
                      <div className="p-4 rounded-2xl bg-white border border-slate-200/80 space-y-2.5">
                        <div className="flex justify-between items-center border-b border-slate-100 pb-2">
                          <span className="font-bold text-[#1a2035]">
                            Riepilogo Provvigioni Mese Corrente
                          </span>
                          <span className="font-mono font-bold text-[#1a3a8f]">
                            Solo Titolare
                          </span>
                        </div>
                        <div className="flex justify-between font-mono tabular-nums">
                          <span className="font-sans text-slate-700">
                            Quota Servizi Tecnici (Taglio, Barba, Colore)
                          </span>
                          <strong className="text-[#1a2035]">€ 2.320,00</strong>
                        </div>
                        <div className="flex justify-between font-mono tabular-nums">
                          <span className="font-sans text-slate-700">
                            Quota Rivendita Prodotti Home-Care
                          </span>
                          <strong className="text-emerald-700">€ 190,50</strong>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setExcelDownloaded(true)}
                        className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#1a3a8f] hover:bg-[#132c6e] text-white font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-2xs"
                      >
                        <FileSpreadsheet className="w-4 h-4" />
                        <span>
                          {excelDownloaded
                            ? "Prospetto Excel Scaricato per il Consulente!"
                            : "Scarica Prospetto Provvigioni Excel"}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* ATTO 3: COACH AI MINI-CHAT LIVE + CASSAFORTE SICUREZZA & RUOLI */}
          <section id="sicurezza" className="py-16 lg:py-24 bg-white border-b border-slate-200/80">
            <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
                {/* Left Column: Live Coach AI Interactive Mini-Chat in Royal SaaS Blue */}
                <div
                  id="coach-ai"
                  className="lg:col-span-6 rounded-3xl bg-gradient-to-br from-[#1a3a8f] to-[#152f73] text-white p-6 sm:p-8 flex flex-col justify-between space-y-6 shadow-xl shadow-blue-950/15"
                >
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-blue-100">
                      <Bot className="w-4 h-4" />
                      <span>Metti alla prova il Coach AI 24/7</span>
                    </div>
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight leading-tight">
                      Non sei mai solo davanti allo schermo: hai un assistente sempre pronto.
                    </h2>
                    <p className="text-sm text-blue-100/90 leading-relaxed">
                      Tocca una domanda reale qui sotto per vedere come il Coach AI integrato guida te e il tuo staff giorno dopo giorno.
                    </p>
                  </div>

                  {/* Selectable Real Questions */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {COACH_PROMPTS.map((item) => {
                      const active = item.id === selectedPromptId;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setSelectedPromptId(item.id)}
                          className={`p-3 min-h-[48px] rounded-2xl text-left text-xs font-bold transition-all cursor-pointer border ${
                            active
                              ? "bg-white text-[#1a3a8f] border-white shadow-sm"
                              : "bg-white/10 text-white border-white/20 hover:bg-white/20"
                          }`}
                        >
                          {item.question}
                        </button>
                      );
                    })}
                  </div>

                  {/* Instant Simulated Conversation Bubble */}
                  <div className="rounded-2xl bg-white text-[#1a2035] p-4 sm:p-5 space-y-3 shadow-sm">
                    <div className="flex justify-end">
                      <div className="px-3.5 py-2 rounded-2xl rounded-tr-xs bg-[#eef2ff] border border-[#1a3a8f]/15 text-[#1a3a8f] text-xs font-bold max-w-[88%]">
                        {activeCoachPrompt.question}
                      </div>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <span className="w-8 h-8 rounded-xl bg-[#1a3a8f] text-white flex items-center justify-center shrink-0 mt-0.5">
                        <Bot className="w-4 h-4" />
                      </span>
                      <div className="p-3.5 rounded-2xl rounded-tl-xs bg-[#f8f9fc] border border-slate-200/80 text-xs sm:text-sm text-slate-700 leading-relaxed">
                        {activeCoachPrompt.answer}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Column: Cassaforte del Salone (Matches DashboardScreen bento tiles) */}
                <div className="lg:col-span-6 flex flex-col justify-between space-y-6">
                  <div className="space-y-2.5">
                    <p className="text-[11px] font-bold tracking-widest uppercase text-[#1a3a8f]">
                      Sicurezza, Privacy GDPR & Controllo Totale
                    </p>
                    <h2 className="text-2xl sm:text-3xl font-bold text-[#1a2035] tracking-tight">
                      La cassaforte digitale dei dati del tuo salone.
                    </h2>
                    <p className="text-sm sm:text-base text-slate-600 leading-relaxed font-medium">
                      I clienti e gli incassi sono il patrimonio più prezioso della tua attività. SforbiciaSmart li protegge con regole bancarie e accesso selettivo per lo staff.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 flex-1">
                    <div className="p-5 rounded-3xl bg-[#f8f9fc] border border-slate-200/80 space-y-2.5 shadow-2xs">
                      <div className="w-10 h-10 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/10 flex items-center justify-center text-[#1a3a8f]">
                        <UserCheck className="w-5 h-5" />
                      </div>
                      <h3 className="text-sm font-bold text-[#1a2035]">
                        Ruoli Titolare, Receptionist &amp; Operatore
                      </h3>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        La Receptionist gestisce agenda, prenotazioni online 24/7, cassa e clienti; l&apos;Operatore vede solo i propri appuntamenti e compila le schede tecniche; solo il Titolare vede incassi totali, utile netto e provvigioni.
                      </p>
                    </div>

                    <div className="p-5 rounded-3xl bg-[#f8f9fc] border border-slate-200/80 space-y-2.5 shadow-2xs">
                      <div className="w-10 h-10 rounded-2xl bg-emerald-50 border border-emerald-200/80 flex items-center justify-center text-emerald-700">
                        <ShieldCheck className="w-5 h-5" />
                      </div>
                      <h3 className="text-sm font-bold text-[#1a2035]">
                        Isolamento Cloud & Certificato GDPR
                      </h3>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        Database isolato per singolo salone. Diritto all'oblio con Certificato Ufficiale di Cancellazione Dati (Legal-Hash).
                      </p>
                    </div>

                    <div className="p-5 rounded-3xl bg-[#f8f9fc] border border-slate-200/80 space-y-2.5 shadow-2xs">
                      <div className="w-10 h-10 rounded-2xl bg-[#eef2ff] border border-[#1a3a8f]/10 flex items-center justify-center text-[#1a3a8f]">
                        <CreditCard className="w-5 h-5" />
                      </div>
                      <h3 className="text-sm font-bold text-[#1a2035]">
                        Pagamenti Trasparenti Stripe
                      </h3>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        Nessun vincolo contrattuale: disdici quando vuoi in un clic dalla tua Area Account tornando gratis al Piano Free.
                      </p>
                    </div>

                    <div className="p-5 rounded-3xl bg-[#f8f9fc] border border-slate-200/80 space-y-2.5 shadow-2xs">
                      <div className="w-10 h-10 rounded-2xl bg-amber-50 border border-amber-200/80 flex items-center justify-center text-amber-700">
                        <Smartphone className="w-5 h-5" />
                      </div>
                      <h3 className="text-sm font-bold text-[#1a2035]">
                        PC, Mac, Tablet & Smartphone
                      </h3>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        Web App PWA immediata: nessun programma pesante da installare, sincronizzazione live tra reception e poltrone.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* ATTO 4: LISTINO PREZZI + CONFRONTO PIANI + FAQ + ACCADEMIA CALLOUT */}
          <section id="prezzi" className="py-16 lg:py-24 bg-[#f0f2f5] border-b border-slate-200/80">
            <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
                <div className="max-w-2xl space-y-3">
                  <p className="text-[11px] font-bold tracking-widest uppercase text-[#1a3a8f]">
                    Prezzi Trasparenti · Senza Costi Nascosti
                  </p>
                  <h2
                    className="text-2xl sm:text-4xl font-bold tracking-tight text-[#1a2035]"
                    style={{ textWrap: "balance" }}
                  >
                    Inizia gratis per sempre. Cresci con l'Intelligenza Artificiale quando vuoi.
                  </h2>
                </div>

                {/* Billing Switcher */}
                <div className="inline-flex p-1 bg-white rounded-2xl border border-slate-200/80 shadow-2xs self-start">
                  <button
                    type="button"
                    onClick={() => setBillingCycle("monthly")}
                    className={`min-h-[40px] px-4 py-2 text-xs sm:text-sm font-bold rounded-xl transition-all cursor-pointer ${
                      billingCycle === "monthly"
                        ? "bg-[#1a3a8f] text-white shadow-2xs"
                        : "text-slate-600 hover:text-[#1a3a8f]"
                    }`}
                  >
                    Mensile
                  </button>
                  <button
                    type="button"
                    onClick={() => setBillingCycle("annual")}
                    className={`min-h-[40px] px-4 py-2 text-xs sm:text-sm font-bold rounded-xl transition-all cursor-pointer ${
                      billingCycle === "annual"
                        ? "bg-[#1a3a8f] text-white shadow-2xs"
                        : "text-slate-600 hover:text-[#1a3a8f]"
                    }`}
                  >
                    Annuale (fino a -12%)
                  </button>
                </div>
              </div>

              {!paidPlansEnabled && (
                <div className="bg-blue-50/80 border border-[#1a3a8f]/20 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm text-[#1a2035] shadow-2xs">
                  <div className="flex items-start gap-2.5">
                    <Sparkles className="w-4 h-4 text-[#1a3a8f] shrink-0 mt-0.5" />
                    <p className="leading-relaxed">
                      <strong>Fase Lancio Gratuito attiva:</strong> puoi registrarti subito sul <strong>Piano Gratis (€0/mese)</strong> e usare SforbiciaSmart da Web e App Mobile (iOS e Android) senza alcuna carta. I piani <strong>Pro</strong> ed <strong>Elite AI</strong> saranno attivabili a breve.
                    </p>
                  </div>
                </div>
              )}

              {/* 3 Pricing Cards */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
                {/* Plan 1: Gratis */}
                <div className="bg-white rounded-3xl border border-slate-200/80 p-6 sm:p-8 flex flex-col justify-between space-y-6 shadow-2xs">
                  <div className="space-y-4">
                    <span className="text-[11px] font-bold uppercase tracking-widest text-slate-600 block">
                      Piano 01 · Base Completa
                    </span>
                    <h3 className="text-2xl font-bold text-[#1a2035]">Gratis</h3>
                    <div className="flex items-baseline gap-1 font-mono tabular-nums">
                      <span className="text-4xl font-bold text-[#1a2035]">€ 0</span>
                      <span className="text-xs text-slate-600 font-sans">/ mese per sempre</span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                      Ideale per iniziare subito a ordinare agenda, schede clienti, cassa e magazzino senza carte di credito.
                    </p>
                    <ul className="space-y-2.5 pt-4 border-t border-slate-100 text-xs sm:text-sm text-slate-700">
                      <li className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span><strong>1 Sede operativa</strong> · Fino a <strong>2 Collaboratori</strong></span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span><strong>Clienti, Agenda, Servizi & Magazzino illimitati</strong> (Rivendita + Uso Interno)</span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span>Schede tecniche colore/barba, Cassa & Performance del mese corrente</span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span><strong>Coach AI 24/7</strong> (Assistente guida integrato)</span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span>1 Export Excel/mese per sezione · Discreto box partner</span>
                      </li>
                    </ul>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenAuth("register")}
                    className="w-full min-h-[48px] py-3 px-4 text-xs sm:text-sm font-bold uppercase tracking-wider text-[#1a2035] bg-[#f0f2f5] hover:bg-[#eef2ff] border border-slate-200/80 rounded-2xl transition-colors cursor-pointer"
                  >
                    Inizia Gratis Ora
                  </button>
                </div>

                {/* Plan 2: Pro */}
                <div className="bg-white rounded-3xl border border-[#1a3a8f]/35 shadow-sm p-6 sm:p-8 flex flex-col justify-between space-y-6">
                  <div className="space-y-4">
                    <span className="text-[11px] font-bold uppercase tracking-widest text-[#1a3a8f] block">
                      Piano 02 · Gestione, Team & Utile Netto
                    </span>
                    <h3 className="text-2xl font-bold text-[#1a2035]">Pro</h3>
                    <div className="flex items-baseline gap-1 font-mono tabular-nums">
                      <span className="text-4xl font-bold text-[#1a3a8f]">
                        {billingCycle === "monthly" ? "€ 20" : "€ 18"}
                      </span>
                      <span className="text-xs text-slate-600 font-sans">
                        / mese {billingCycle === "annual" ? "(€ 216/anno)" : ""}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                      Zero pubblicità, team senza limiti con provvigioni e controllo reale dell'Utile Netto del salone.
                    </p>
                    <ul className="space-y-2.5 pt-4 border-t border-slate-100 text-xs sm:text-sm text-slate-700">
                      <li className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span>Fino a <strong>3 Sedi</strong> · <strong>Collaboratori illimitati + Account Receptionist &amp; Operatore</strong> · <strong>Zero Pubblicità</strong></span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span><strong>Prenotazioni Online 24/7</strong> (Link &amp; QR Code per sede, multi-servizio, verifica email, approvazione manuale o automatica)</span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span><strong>Cronologia Schede Tecniche Cliente</strong> &amp; <strong>Prenotazione Vocale AI</strong></span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span><strong>Provvigioni Collaboratori</strong>, <strong>Storico Performance</strong> &amp; <strong>Utile Netto con Spese</strong></span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span><strong>Email Promemoria 24h</strong>, <strong>Lista d&apos;Attesa WhatsApp</strong> &amp; <strong>Listini VIP</strong></span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span><strong>Importazione Excel massiva</strong> &amp; Export Excel illimitati</span>
                      </li>
                    </ul>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenAuth("register")}
                    className="w-full min-h-[48px] py-3 px-4 text-xs sm:text-sm font-bold uppercase tracking-wider text-white bg-[#1a3a8f] hover:bg-[#132c6e] rounded-2xl shadow-md shadow-blue-900/15 transition-colors cursor-pointer"
                  >
                    {paidPlansEnabled ? "Attiva Piano Pro" : "In arrivo · Inizia Gratis"}
                  </button>
                </div>

                {/* Plan 3: Elite AI in SaaS Royal Blue (Most Popular / Growth Suite) */}
                <div className="bg-gradient-to-br from-[#1a3a8f] to-[#132c6e] text-white rounded-3xl border-2 border-amber-400/90 p-6 sm:p-8 flex flex-col justify-between space-y-6 shadow-xl shadow-blue-950/20">
                  <div className="space-y-4">
                    <span className="text-[11px] font-bold uppercase tracking-widest text-amber-300 block">
                      Piano 03 · Più Scelto · Si ripaga con 1 cliente
                    </span>
                    <h3 className="text-2xl font-bold text-white">Elite AI</h3>
                    <div className="flex items-baseline gap-1 font-mono tabular-nums">
                      <span className="text-4xl font-bold text-white">
                        {billingCycle === "monthly" ? "€ 40" : "€ 35"}
                      </span>
                      <span className="text-xs text-blue-100 font-sans">
                        / mese {billingCycle === "annual" ? "(€ 420/anno)" : ""}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-blue-100 leading-relaxed">
                      Solo <strong>+€0,65 al giorno rispetto a Pro</strong>: Cruscotto Analista del Salone, recensioni Google, recupero inattivi, Up-selling AI e Specchio Look AI.
                    </p>
                    <ul className="space-y-2.5 pt-4 border-t border-white/15 text-xs sm:text-sm text-white/95">
                      <li className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                        <span>Tutto il Piano Pro + <strong>Sedi Illimitate</strong></span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                        <span><strong>Cruscotto Analista del Salone</strong> (Mappa Poltrone Vuote, Rivendita & Scontrino Staff, Impatto Disdette)</span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                        <span><strong>Email Recensioni Google Post Check-out</strong> (per sede) + <strong>Compleanni</strong></span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                        <span><strong>Recupero Clienti Inattivi & Promo Flash WhatsApp</strong> + <strong>AI Up-selling in Cassa</strong></span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                        <span><strong>Specchio Virtuale Look AI (Prima & Dopo)</strong> · 150 crediti/mese</span>
                      </li>
                    </ul>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenAuth("register")}
                    className="w-full min-h-[48px] py-3 px-4 text-xs sm:text-sm font-bold uppercase tracking-wider text-[#1a2035] bg-amber-400 hover:bg-amber-300 rounded-2xl transition-colors cursor-pointer shadow-sm"
                  >
                    {paidPlansEnabled ? "Scegli Elite AI" : "In arrivo · Inizia Gratis"}
                  </button>
                </div>
              </div>

              {/* Compact Comparison Table */}
              <div className="bg-white rounded-3xl border border-slate-200/80 overflow-x-auto shadow-2xs">
                <table className="w-full text-left text-xs sm:text-sm min-w-[600px]">
                  <thead className="bg-[#f8f9fc] border-b border-slate-200/80 text-[#1a2035]">
                    <tr>
                      <th className="p-4 font-bold">Confronto Funzionalità</th>
                      <th className="p-4 font-bold font-mono">Gratis (€0)</th>
                      <th className="p-4 font-bold font-mono text-[#1a3a8f]">Pro (€20)</th>
                      <th className="p-4 font-bold font-mono text-amber-700">Elite AI (€40)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    <tr>
                      <td className="p-4 font-semibold">Sedi Gestibili</td>
                      <td className="p-4 font-mono">1 Sede</td>
                      <td className="p-4 font-mono font-bold">Fino a 3 Sedi</td>
                      <td className="p-4 font-mono font-bold text-[#1a3a8f]">Illimitate</td>
                    </tr>
                    <tr>
                      <td className="p-4 font-semibold">Clienti, Appuntamenti, Servizi & Magazzino (Rivendita + Uso Interno)</td>
                      <td className="p-4 font-bold text-emerald-700">Illimitati</td>
                      <td className="p-4 font-bold text-emerald-700">Illimitati</td>
                      <td className="p-4 font-bold text-emerald-700">Illimitati</td>
                    </tr>
                    <tr>
                      <td className="p-4 font-semibold">Collaboratori, Account Receptionist &amp; Account Operatore</td>
                      <td className="p-4 font-mono">Max 2 Staff</td>
                      <td className="p-4 font-bold text-emerald-700">Illimitati + Receptionist &amp; Operatore</td>
                      <td className="p-4 font-bold text-emerald-700">Illimitati + Receptionist &amp; Operatore</td>
                    </tr>
                    <tr>
                      <td className="p-4 font-semibold">Prenotazioni Online 24/7 (Link &amp; QR Code per Sede, Verifica Email, Disdetta Self-Service)</td>
                      <td className="p-4 text-slate-600">—</td>
                      <td className="p-4 font-bold text-emerald-700">Incluso</td>
                      <td className="p-4 font-bold text-emerald-700">Incluso</td>
                    </tr>
                    <tr>
                      <td className="p-4 font-semibold">Cronologia Schede Tecniche Cliente &amp; Prenotazione Vocale AI</td>
                      <td className="p-4 text-slate-600">Note base</td>
                      <td className="p-4 font-bold text-emerald-700">Incluso</td>
                      <td className="p-4 font-bold text-emerald-700">Incluso</td>
                    </tr>
                    <tr>
                      <td className="p-4 font-semibold">SforbiciaSmart Coach AI (Guida 24/7)</td>
                      <td className="p-4 font-bold text-emerald-700">Incluso</td>
                      <td className="p-4 font-bold text-emerald-700">Incluso</td>
                      <td className="p-4 font-bold text-emerald-700">Incluso</td>
                    </tr>
                    <tr>
                      <td className="p-4 font-semibold">Provvigioni Staff, Storico Performance &amp; Utile Netto con Spese</td>
                      <td className="p-4 text-slate-600">Solo mese corrente</td>
                      <td className="p-4 font-bold text-emerald-700">Incluso</td>
                      <td className="p-4 font-bold text-emerald-700">Incluso</td>
                    </tr>
                    <tr>
                      <td className="p-4 font-semibold">Email Promemoria 24h, Lista d&apos;Attesa WhatsApp &amp; Listini VIP</td>
                      <td className="p-4 text-slate-600">—</td>
                      <td className="p-4 font-bold text-emerald-700">Incluso</td>
                      <td className="p-4 font-bold text-emerald-700">Incluso</td>
                    </tr>
                    <tr>
                      <td className="p-4 font-semibold">Export Excel (Clienti, Magazzino, Team, Performance) & Import Massivo</td>
                      <td className="p-4 font-mono">1 / mese per sezione</td>
                      <td className="p-4 font-bold text-emerald-700">Illimitati + Import</td>
                      <td className="p-4 font-bold text-emerald-700">Illimitati + Import</td>
                    </tr>
                    <tr>
                      <td className="p-4 font-semibold">Cruscotto Analista del Salone (Poltrone Vuote, Rivendita Staff, Disdette)</td>
                      <td className="p-4 text-slate-600">—</td>
                      <td className="p-4 text-slate-600">—</td>
                      <td className="p-4 font-bold text-[#1a3a8f]">Incluso</td>
                    </tr>
                    <tr>
                      <td className="p-4 font-semibold">Email Recensioni Google Post Check-out & Compleanni</td>
                      <td className="p-4 text-slate-600">—</td>
                      <td className="p-4 text-slate-600">—</td>
                      <td className="p-4 font-bold text-[#1a3a8f]">Incluso</td>
                    </tr>
                    <tr>
                      <td className="p-4 font-semibold">Recupero Clienti Inattivi & Promo Flash WhatsApp</td>
                      <td className="p-4 text-slate-600">—</td>
                      <td className="p-4 text-slate-600">—</td>
                      <td className="p-4 font-bold text-[#1a3a8f]">Incluso</td>
                    </tr>
                    <tr>
                      <td className="p-4 font-semibold">AI Up-selling in Cassa & Specchio Look AI</td>
                      <td className="p-4 text-slate-600">—</td>
                      <td className="p-4 text-slate-600">—</td>
                      <td className="p-4 font-bold text-[#1a3a8f]">Incluso (150 crediti)</td>
                    </tr>
                    <tr>
                      <td className="p-4 font-semibold">Esperienza senza Pubblicità</td>
                      <td className="p-4 text-slate-600">Box Partner</td>
                      <td className="p-4 font-bold text-emerald-700">Zero Pubblicità</td>
                      <td className="p-4 font-bold text-emerald-700">Zero Pubblicità</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          {/* DEDICATED CALLOUT TO GUIDES ACADEMY */}
          <section className="py-12 bg-white border-b border-slate-200/80">
            <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8">
              <div className="rounded-3xl bg-[#eef2ff] border border-[#1a3a8f]/15 p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
                <div className="space-y-2 max-w-2xl">
                  <span className="text-[11px] font-bold uppercase tracking-widest text-[#1a3a8f] flex items-center gap-1.5">
                    <BookOpen className="w-4 h-4" />
                    Accademia & Guide Pratiche SforbiciaSmart
                  </span>
                  <h2 className="text-xl sm:text-2xl font-bold text-[#1a2035] tracking-tight">
                    Vuoi leggere i nostri manuali operativi prima di iniziare?
                  </h2>
                  <p className="text-sm text-slate-600 font-medium">
                    Abbiamo preparato {OFFICIAL_GUIDES.length} guide pratiche dedicate su Prenotazioni Online 24/7 &amp; Vocale AI, Lista d'Attesa WhatsApp, calcolo provvigioni, recupero clienti inattivi, schede colore, gestione magazzino e Consulenza Look AI.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openGuidesPage}
                  className="min-h-[48px] px-6 py-3 rounded-2xl bg-[#1a3a8f] hover:bg-[#132c6e] text-white text-xs sm:text-sm font-bold uppercase tracking-wider flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer shadow-md shadow-blue-900/15"
                >
                  <span>Apri le {OFFICIAL_GUIDES.length} Guide Pratiche</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </section>

          {/* FAQ SECTION */}
          <section className="py-16 lg:py-20 bg-white border-b border-slate-200/80">
            <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-widest text-[#1a3a8f]">
                  Domande Frequenti
                </p>
                <h2 className="text-2xl sm:text-3xl font-bold text-[#1a2035] tracking-tight">
                  Tutto quello che ti serve sapere prima di iniziare
                </h2>
              </div>

              <div className="divide-y divide-slate-200 border-t border-b border-slate-200">
                {FAQ_ITEMS.map((item, idx) => {
                  const isOpen = openFaqIndex === idx;
                  return (
                    <div key={idx} className="py-4">
                      <button
                        type="button"
                        onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                        className="w-full min-h-[44px] flex items-center justify-between gap-4 text-left py-1 cursor-pointer"
                      >
                        <span className="text-sm sm:text-base font-bold text-[#1a2035]">
                          {item.q}
                        </span>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-600 shrink-0 transition-transform ${
                            isOpen ? "rotate-180 text-[#1a3a8f]" : ""
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <p className="text-xs sm:text-sm text-slate-600 leading-relaxed mt-2.5 pr-6">
                          {item.a}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* FINAL CONVERSION CALLOUT in SaaS Royal Blue */}
          <section className="py-16 bg-gradient-to-br from-[#1a3a8f] to-[#132c6e] text-white">
            <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-6">
              <h2
                className="text-2xl sm:text-4xl font-bold tracking-tight"
                style={{ textWrap: "balance" }}
              >
                Porta ordine, clienti ricorrenti e serenità nel tuo salone oggi stesso.
              </h2>
              <p className="text-sm sm:text-base text-blue-100 max-w-2xl mx-auto leading-relaxed">
                Registrati in meno di un minuto con il Piano Gratis (€0/mese) e prova subito la potenza di SforbiciaSmart su PC, Tablet o Smartphone.
              </p>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => onOpenAuth("register")}
                  className="w-full sm:w-auto min-h-[48px] px-7 py-3.5 text-xs sm:text-sm font-bold uppercase tracking-wider text-[#1a3a8f] bg-white hover:bg-[#eef2ff] rounded-2xl transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-md"
                >
                  Crea Salone Gratis (€0)
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth("login")}
                  className="w-full sm:w-auto min-h-[48px] px-6 py-3.5 text-xs sm:text-sm font-bold uppercase tracking-wider text-white bg-white/10 hover:bg-white/20 border border-white/25 rounded-2xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Accedi al Gestionale
                </button>
              </div>
            </div>
          </section>
        </main>
      ) : pageView === "guides" ? (
        /* =================================================================== */
        /* VIEW 2: DEDICATED "ACCADEMIA & GUIDE PRATICHE" SECTION              */
        /* =================================================================== */
        <main className="min-h-[75vh] bg-[#f0f2f5]">
          <section className="bg-gradient-to-br from-[#1a3a8f] to-[#132c6e] text-white py-12 lg:py-16 border-b border-[#1a3a8f]">
            <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
              <a
                href="/"
                onClick={(e) => {
                  e.preventDefault();
                  returnHomeTop();
                }}
                className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-2xl bg-white/15 hover:bg-white/25 text-xs sm:text-sm font-bold text-white cursor-pointer transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Torna alla Home</span>
              </a>

              <div className="max-w-3xl space-y-3">
                <p className="text-[11px] font-bold uppercase tracking-widest text-blue-100">
                  Accademia SforbiciaSmart · Risorse Gratuite per Titolari & Team
                </p>
                <h1
                  className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight"
                  style={{ textWrap: "balance" }}
                >
                  Guide pratiche per far crescere il tuo salone o barber shop.
                </h1>
                <p className="text-sm sm:text-base text-blue-100 leading-relaxed">
                  Strategie reali, esempi di messaggi WhatsApp, gestione provvigioni e schede tecniche spiegati passo passo in italiano chiaro.
                </p>
              </div>
            </div>
          </section>

          <section className="py-12 lg:py-16">
            <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
              {/* Search + Category Filters */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="relative w-full lg:max-w-sm">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={guideSearch}
                    onChange={(e) => setGuideSearch(e.target.value)}
                    placeholder="Cerca una guida (es. WhatsApp, provvigioni, look)..."
                    className="w-full min-h-[44px] pl-10 pr-4 py-2.5 bg-white border border-slate-200/90 rounded-2xl text-sm text-[#1a2035] focus:outline-none focus:border-[#1a3a8f] shadow-2xs"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      { id: "all", label: `Tutte (${OFFICIAL_GUIDES.length})` },
                      { id: "agenda", label: "Agenda & WhatsApp" },
                      { id: "collaboratori", label: "Fisco & Collaboratori" },
                      { id: "marketing", label: "Marketing Clienti" },
                      { id: "consulenza", label: "Magazzino & Look AI" }
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setGuideCategory(cat.id)}
                      className={`min-h-[40px] px-3.5 py-2 text-xs font-bold rounded-2xl border transition-colors cursor-pointer ${
                        guideCategory === cat.id
                          ? "bg-[#1a3a8f] text-white border-[#1a3a8f]"
                          : "bg-white text-slate-600 border-slate-200/80 hover:border-[#1a3a8f]/40"
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 3-Column Clean Editorial Cards matching SaaS rounded-3xl cards */}
              {filteredGuides.length === 0 ? (
                <div className="bg-white border border-slate-200/80 rounded-3xl p-10 text-center space-y-3 shadow-2xs">
                  <p className="text-sm font-bold text-[#1a2035]">
                    Nessuna guida trovata per "{guideSearch}"
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setGuideSearch("");
                      setGuideCategory("all");
                    }}
                    className="min-h-[40px] px-4 py-2 text-xs font-bold text-white bg-[#1a3a8f] rounded-2xl cursor-pointer"
                  >
                    Mostra tutte le {OFFICIAL_GUIDES.length} guide
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {filteredGuides.map((guide) => (
                    <article
                      key={guide.id}
                      className="bg-white border border-slate-200/80 rounded-3xl p-6 flex flex-col justify-between space-y-5 hover:border-[#1a3a8f]/40 hover:shadow-md transition-all shadow-2xs"
                    >
                      <div className="space-y-3">
                        <div className="text-xs font-medium text-slate-600">
                          <span className="font-mono font-bold text-[#1a3a8f]">
                            Guida {guide.number}
                          </span>
                          {" · "}
                          <span>{guide.categoryLabel}</span>
                          {" · "}
                          <span>{guide.readTime}</span>
                        </div>
                        <h2 className="text-lg font-bold text-[#1a2035] leading-snug tracking-tight">
                          {guide.title}
                        </h2>
                        <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                          {guide.excerpt}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => setSelectedGuide(guide)}
                        className="min-h-[44px] w-full px-4 py-2.5 rounded-2xl bg-[#f8f9fc] hover:bg-[#eef2ff] border border-slate-200/80 text-xs sm:text-sm font-bold text-[#1a3a8f] flex items-center justify-between cursor-pointer transition-colors"
                      >
                        <span>Leggi la guida completa</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </article>
                  ))}
                </div>
              )}

              {/* Bottom CTA in Guides Page (Web Only) */}
              {!isNativeApp && (
                <div className="rounded-3xl bg-gradient-to-br from-[#1a3a8f] to-[#132c6e] text-white p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-lg">
                  <div className="space-y-1">
                    <h3 className="text-lg sm:text-xl font-bold">
                      Pronto a mettere in pratica questi metodi nel tuo salone?
                    </h3>
                    <p className="text-xs sm:text-sm text-blue-100">
                      Crea il tuo spazio gratuito SforbiciaSmart in 30 secondi su PC, Tablet o Smartphone.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenAuth("register")}
                    className="min-h-[48px] px-6 py-3 rounded-2xl bg-white text-[#1a3a8f] hover:bg-[#eef2ff] text-xs sm:text-sm font-bold uppercase tracking-wider whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isAuthenticated ? "Torna al Gestionale" : "Inizia Gratis (€0)"}
                  </button>
                </div>
              )}
            </div>
          </section>
        </main>
      ) : (
        /* =================================================================== */
        /* VIEW 3: REAL INDEXABLE LEGAL & CONTACT PAGES (/privacy, /termini..) */
        /* =================================================================== */
        <main className="min-h-[75vh] bg-[#f0f2f5]">
          <section className="bg-gradient-to-br from-[#1a3a8f] to-[#132c6e] text-white py-12 lg:py-14 border-b border-[#1a3a8f]">
            <div className="max-w-[1000px] mx-auto px-4 sm:px-6 lg:px-8 space-y-5">
              <a
                href="/"
                onClick={(e) => {
                  e.preventDefault();
                  returnHomeTop();
                }}
                className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-2xl bg-white/15 hover:bg-white/25 text-xs sm:text-sm font-bold text-white cursor-pointer transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>{isNativeApp ? "Torna all'App" : "Torna alla Home"}</span>
              </a>

              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-widest text-blue-100">
                  {LEGAL_CONFIG.brandName} · Documentazione Ufficiale · Aggiornamento {LEGAL_CONFIG.lastUpdatedLabel} (v{LEGAL_CONFIG.legalVersion})
                </p>
                <h1 className="text-2xl sm:text-4xl font-bold tracking-tight">
                  {pageView === "privacy" && "Informativa sulla Privacy (Art. 13 GDPR UE 2016/679)"}
                  {pageView === "cookie" && "Cookie Policy & Tecnologie di Archiviazione"}
                  {pageView === "terms" && "Termini e Condizioni Generali di Servizio"}
                  {pageView === "dpa" && "Accordo sul Trattamento dei Dati — DPA (Art. 28 GDPR)"}
                  {pageView === "contact" && "Contatti & Supporto Ufficiale SforbiciaSmart"}
                </h1>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                {(
                  [
                    { view: "privacy", label: "Privacy GDPR", href: "/privacy" },
                    { view: "dpa", label: "DPA (Art. 28 GDPR)", href: "/dpa" },
                    { view: "cookie", label: "Cookie Policy", href: "/cookie" },
                    { view: "terms", label: "Termini di Servizio", href: "/termini" },
                    { view: "contact", label: "Contatti & Supporto", href: "/contatti" }
                  ] as const
                ).map((item) => (
                  <a
                    key={item.view}
                    href={item.href}
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToPage(item.view);
                    }}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors flex items-center ${
                      pageView === item.view
                        ? "bg-white text-[#1a3a8f]"
                        : "bg-white/15 text-white hover:bg-white/25"
                    }`}
                  >
                    {item.label}
                  </a>
                ))}
              </div>
            </div>
          </section>

          <section className="py-10 lg:py-14">
            <div className="max-w-[1000px] mx-auto px-4 sm:px-6 lg:px-8">
              <article className="bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-10 shadow-2xs space-y-6 text-sm sm:text-base text-slate-600 leading-relaxed">
                {pageView === "privacy" && (
                  <>
                    <div className="space-y-2">
                      <h2 className="text-lg font-bold text-[#1a2035]">
                        1. Titolare del Trattamento e Ruoli GDPR
                      </h2>
                      <p>
                        La presente informativa è resa ai sensi dell&apos;<strong>Art. 13 del Regolamento (UE) 2016/679 (GDPR)</strong> in relazione alla piattaforma software cloud (SaaS) <strong>{getLegalEntityDisplayName()}</strong>, raggiungibile all&apos;indirizzo <strong>{LEGAL_CONFIG.domain}</strong> e tramite app mobile/PWA, contattabile all&apos;indirizzo email <strong>{LEGAL_CONFIG.contactEmail}</strong>.
                      </p>
                      {hasFiscalEntityDetails() ? (
                        <div className="bg-[#f8f9fc] border border-slate-200/80 rounded-2xl p-4 text-xs sm:text-sm text-slate-700 space-y-1">
                          {LEGAL_CONFIG.ragioneSociale && (
                            <p><strong>Soggetto gestore:</strong> {LEGAL_CONFIG.ragioneSociale}</p>
                          )}
                          {LEGAL_CONFIG.partitaIva && (
                            <p><strong>Partita IVA:</strong> {LEGAL_CONFIG.partitaIva}</p>
                          )}
                          {LEGAL_CONFIG.sedeLegale && (
                            <p><strong>Sede Legale:</strong> {LEGAL_CONFIG.sedeLegale}</p>
                          )}
                          {LEGAL_CONFIG.pec && (
                            <p><strong>PEC:</strong> {LEGAL_CONFIG.pec}</p>
                          )}
                          {(LEGAL_CONFIG.ufficioRegistroImprese || LEGAL_CONFIG.numeroRea) && (
                            <p>
                              <strong>Registro Imprese / REA:</strong>{" "}
                              {[LEGAL_CONFIG.ufficioRegistroImprese, LEGAL_CONFIG.numeroRea ? `REA ${LEGAL_CONFIG.numeroRea}` : ""].filter(Boolean).join(" · ")}
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs sm:text-sm bg-[#f8f9fc] border border-slate-200/80 rounded-2xl p-4 text-slate-600">
                          <strong>Nota identificativa:</strong> i dati fiscali e di iscrizione completi (Ditta/Ragione Sociale, Partita IVA, Sede Legale, PEC, Ufficio Registro Imprese CCIAA e Numero REA) vengono integrati in questa informativa prima dell&apos;attivazione commerciale e della fatturazione live dei piani a pagamento.
                        </p>
                      )}
                      <p>
                        Per i dati relativi all&apos;account del gestore del salone (registrazione, autenticazione, piano attivo e supporto), <strong>{LEGAL_CONFIG.brandName}</strong> opera quale <strong>Titolare del Trattamento</strong>. Per i dati inseriti dal Salone o raccolti dai clienti finali tramite la pagina pubblica di <strong>Prenotazione Online</strong> (anagrafiche, email/telefono di conferma, appuntamenti, cronologia schede tecniche colore/taglio, prestazioni), il Salone resta <strong>Titolare autonomo del Trattamento</strong> e {LEGAL_CONFIG.brandName} opera quale <strong>Responsabile del Trattamento</strong> secondo l&apos;<a href="/dpa" onClick={(e) => { e.preventDefault(); navigateToPage("dpa"); }} className="text-[#1a3a8f] font-bold hover:underline">Accordo DPA (Art. 28 GDPR)</a>.
                      </p>
                    </div>

                    <div className="space-y-2">
                      <h2 className="text-lg font-bold text-[#1a2035]">
                        2. Categorie di Dati Trattati e Basi Giuridiche (Art. 6 GDPR)
                      </h2>
                      <ul className="list-disc list-inside space-y-1.5">
                        <li>
                          <strong>Dati dell&apos;account e del salone</strong> (nome, email, telefono, sedi, preferenze, ruoli Titolare/Receptionist/Operatore e log di accettazione legale): trattati per l&apos;<strong>esecuzione del contratto di servizio</strong> (Art. 6, par. 1, lett. b GDPR).
                        </li>
                        <li>
                          <strong>Dati operativi del Salone e delle Prenotazioni Online</strong> (clienti finali, richieste di prenotazione online con conferma email, appuntamenti, schede tecniche, magazzino, provvigioni): trattati su istruzione documentata del Salone ai sensi dell&apos;Art. 28 GDPR.
                        </li>
                        <li>
                          <strong>Dati di fatturazione e adempimenti normativi</strong> (quando applicabili): trattati per <strong>obbligo legale e fiscale</strong> (Art. 6, par. 1, lett. c GDPR).
                        </li>
                        <li>
                          <strong>Log tecnici di sicurezza e prevenzione abusi</strong> (rate-limiting, verifica token, tracciamento errori): trattati per <strong>legittimo interesse</strong> alla sicurezza della piattaforma (Art. 6, par. 1, lett. f GDPR).
                        </li>
                        {!isNativeApp && (
                          <li>
                            <strong>Cookie pubblicitari sul solo Piano Gratis Web</strong>: attivati esclusivamente previo <strong>consenso esplicito dell&apos;utente</strong> (Art. 6, par. 1, lett. a GDPR), sempre revocabile dal pannello preferenze cookie.
                          </li>
                        )}
                      </ul>
                    </div>

                    <div className="space-y-2">
                      <h2 className="text-lg font-bold text-[#1a2035]">
                        3. Funzionalità AI (Look Studio &amp; Prenotazione Vocale) — Trattamento Effimero
                      </h2>
                      <p>
                        Quando l&apos;utente utilizza volontariamente la <strong>Consulenza Look AI</strong> (piano Elite AI) o la <strong>Prenotazione Vocale AI</strong> (piani Pro ed Elite AI), le fotografie scattate/caricate o le registrazioni audio vocali vengono trasmesse su canale cifrato TLS ai servizi AI esclusivamente per generare l&apos;anteprima o la trascrizione strutturata in tempo reale. I file multimediali inviati non vengono archiviati permanentemente sui server {LEGAL_CONFIG.brandName} né ceduti per l&apos;addestramento di modelli pubblici. Per la fotografia in poltrona, il Salone si impegna a raccogliere preventivamente il consenso verbale o scritto del proprio cliente finale.
                      </p>
                    </div>

                    <div className="space-y-2">
                      <h2 className="text-lg font-bold text-[#1a2035]">
                        4. Destinatari, Sub-Responsabili e Trasferimenti Extra-UE
                      </h2>
                      <p>
                        I dati non vengono mai venduti né ceduti a terze parti per finalità di marketing esterno. Per erogare l&apos;infrastruttura cloud, {LEGAL_CONFIG.brandName} si avvale di fornitori qualificati (nominati sub-responsabili ove applicabile):
                      </p>
                      <ul className="list-disc list-inside space-y-1.5">
                        <li><strong>Google Cloud / Firebase</strong> (hosting, database isolato Firestore e autenticazione);</li>
                        {!isNativeApp && (
                          <li><strong>Stripe</strong> (gestione sicura pagamenti e abbonamenti);</li>
                        )}
                        <li><strong>Zoho Mail (EU)</strong> (invio email di servizio, verifica account, codici monouso di accesso e conferma OTP a 6 cifre, promemoria 24h, compleanni e inviti recensioni);</li>
                        <li><strong>Google Gemini AI</strong> (elaborazioni AI richieste dall&apos;utente: AI Coach, Prenotazione Vocale, Up-selling e Look Studio);</li>
                        {!isNativeApp && (
                          <li><strong>Google AdSense / AdMob</strong> (esclusivamente sul Piano Gratis e previo consenso pubblicitario ove richiesto).</li>
                        )}
                      </ul>
                      <p>
                        Qualora alcuni fornitori trattino dati al di fuori dello Spazio Economico Europeo (es. Stati Uniti), il trasferimento avviene nel rispetto del Capo V GDPR tramite decisioni di adeguatezza (<strong>EU–U.S. Data Privacy Framework</strong>) e/o <strong>Clausole Contrattuali Tipo (SCC)</strong> approvate dalla Commissione Europea.
                      </p>
                    </div>

                    <div className="space-y-2">
                      <h2 className="text-lg font-bold text-[#1a2035]">
                        5. Tempi di Conservazione, Sicurezza e Diritto all&apos;Oblio (Art. 17 GDPR)
                      </h2>
                      <ul className="list-disc list-inside space-y-1.5">
                        <li><strong>Dati account e archivi del salone:</strong> conservati per l&apos;intera durata del rapporto fino a richiesta di cancellazione dell&apos;account.</li>
                        <li><strong>Codici monouso di accesso e conferma (OTP 6 cifre):</strong> validità massima di 10 minuti, conservati esclusivamente in forma di hash crittografico salato e cancellati immediatamente dopo l&apos;utilizzo o alla scadenza.</li>
                        <li><strong>Richieste di prenotazione online non confermate:</strong> blocco temporaneo di 15 minuti con scadenza automatica; i token di verifica e disdetta sono conservati esclusivamente sotto forma di hash crittografico monouso.</li>
                        <li><strong>Contenuti multimediali AI (foto Look Studio / audio prenotazione vocale):</strong> elaborazione effimera in tempo reale senza salvataggio permanente server-side.</li>
                        <li><strong>Log di sicurezza e rate-limit:</strong> conservati in memoria o per il tempo strettamente necessario alla protezione da abusi.</li>
                        <li><strong>Documentazione contabile/fiscale (se presente):</strong> conservata per 10 anni in adempimento degli obblighi di legge italiani.</li>
                      </ul>
                      <p>
                        Ogni account opera in una partizione logica isolata mediante regole di sicurezza crittografiche Firebase Firestore e comunicazioni cifrate HTTPS/TLS. In qualsiasi momento il Titolare del salone può esportare i propri dati in formato Excel standard oppure eseguire la cancellazione definitiva e irreversibile dell&apos;account dalla sezione <em>Info Account</em>, ricevendo il <strong>Certificato di Avvenuta Cancellazione Dati</strong> (codice Legal-Hash) e conferma via email.
                      </p>
                    </div>

                    <div className="space-y-2">
                      <h2 className="text-lg font-bold text-[#1a2035]">
                        6. Diritti dell&apos;Interessato e Reclamo al Garante (Artt. 12 e 15–22 GDPR)
                      </h2>
                      <p>
                        In ogni momento puoi esercitare i diritti di accesso, rettifica, cancellazione, limitazione, portabilità e opposizione scrivendo a <strong>{LEGAL_CONFIG.contactEmail}</strong> (riscontro entro 30 giorni ai sensi dell&apos;Art. 12, par. 3 GDPR). Resta sempre salvo il diritto di proporre reclamo all&apos;<strong>Autorità Garante per la Protezione dei Dati Personali</strong> (<a href="https://www.garanteprivacy.it" target="_blank" rel="noopener noreferrer" className="text-[#1a3a8f] font-bold hover:underline">www.garanteprivacy.it</a>) o all&apos;autorità di controllo competente.
                      </p>
                    </div>

                    <div id="elimina-account" className="bg-[#f8f9fc] border border-slate-200/80 rounded-2xl p-5 space-y-3">
                      <h2 className="text-base sm:text-lg font-bold text-[#1a2035]">
                        7. Procedura di Eliminazione Account e Dati Personali (Art. 17 GDPR)
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-600">
                        Gli utenti di <strong>{LEGAL_CONFIG.brandName}</strong> possono richiedere ed eseguire in qualsiasi momento l&apos;eliminazione definitiva del proprio account e di tutti i dati associati tramite due modalità:
                      </p>
                      <ol className="list-decimal list-inside space-y-1.5 text-xs sm:text-sm text-slate-700">
                        <li>
                          <strong>Eliminazione istantanea self-service (da App o da Web):</strong> accedi al tuo account, apri la sezione <strong>Profilo &amp; Account → Eliminazione Account &amp; GDPR</strong> e premi <strong>&ldquo;Elimina Account e Tutti i Dati&rdquo;</strong>. L&apos;operazione cancella immediatamente l&apos;account, le credenziali, i saloni, i clienti, gli appuntamenti, le schede tecniche e i collaboratori, rilasciando il <em>Certificato di Cancellazione Legal-Hash</em>.
                        </li>
                        <li>
                          <strong>Richiesta via email (anche dopo aver disinstallato l&apos;app):</strong> invia un&apos;email dall&apos;indirizzo associato al tuo account a <strong>{LEGAL_CONFIG.contactEmail}</strong> con oggetto <em>&ldquo;Richiesta Eliminazione Account SforbiciaSmart&rdquo;</em>; la cancellazione totale viene completata entro 72 ore lavorative senza necessità di reinstallare l&apos;app.
                        </li>
                      </ol>
                      <div className="pt-1 flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() => onOpenAuth("login")}
                          className="px-4 py-2.5 rounded-xl bg-[#1a3a8f] hover:bg-[#152f73] text-white text-xs font-bold transition-colors cursor-pointer"
                        >
                          Accedi per Eliminare l&apos;Account
                        </button>
                        <span className="text-[11px] text-slate-500">
                          Dati eliminati subito: profilo, saloni, clienti, agenda, schede tecniche. Conservati per soli obblighi di legge: eventuali documenti fiscali/contabili (10 anni ex art. 2220 c.c.).
                        </span>
                      </div>
                    </div>
                  </>
                )}

                {pageView === "dpa" && (
                  <>
                    <div className="space-y-2">
                      <h2 className="text-lg font-bold text-[#1a2035]">
                        1. Oggetto, Parti e Ruoli (Art. 28 GDPR)
                      </h2>
                      <p>
                        Il presente Accordo sul Trattamento dei Dati (<strong>Data Processing Agreement — DPA</strong>) costituisce parte integrante dei <a href="/termini" onClick={(e) => { e.preventDefault(); navigateToPage("terms"); }} className="text-[#1a3a8f] font-bold hover:underline">Termini di Servizio</a> di <strong>{LEGAL_CONFIG.brandName}</strong> ed è stipulato ai sensi dell&apos;<strong>Articolo 28 del Regolamento (UE) 2016/679 (GDPR)</strong> tra:
                      </p>
                      <ul className="list-disc list-inside space-y-1.5">
                        <li>
                          <strong>Il Cliente / Gestore del Salone</strong>, che determina le finalità e i mezzi del trattamento dei dati dei propri clienti finali e collaboratori, operando quale <strong>Titolare del Trattamento</strong>;
                        </li>
                        <li>
                          <strong>{getLegalEntityDisplayName()}</strong> ({LEGAL_CONFIG.domain}, email: <strong>{LEGAL_CONFIG.contactEmail}</strong>), che eroga l&apos;infrastruttura SaaS gestionale e tratta tali dati esclusivamente per conto del Salone, operando quale <strong>Responsabile del Trattamento</strong>.
                        </li>
                      </ul>
                      {hasFiscalEntityDetails() ? (
                        <div className="bg-[#f8f9fc] border border-slate-200/80 rounded-2xl p-4 text-xs sm:text-sm text-slate-700 space-y-1">
                          {LEGAL_CONFIG.ragioneSociale && (
                            <p><strong>Responsabile del Trattamento:</strong> {LEGAL_CONFIG.ragioneSociale}</p>
                          )}
                          {LEGAL_CONFIG.partitaIva && (
                            <p><strong>Partita IVA:</strong> {LEGAL_CONFIG.partitaIva}</p>
                          )}
                          {LEGAL_CONFIG.sedeLegale && (
                            <p><strong>Sede Legale:</strong> {LEGAL_CONFIG.sedeLegale}</p>
                          )}
                          {LEGAL_CONFIG.pec && (
                            <p><strong>PEC:</strong> {LEGAL_CONFIG.pec}</p>
                          )}
                          {(LEGAL_CONFIG.ufficioRegistroImprese || LEGAL_CONFIG.numeroRea) && (
                            <p>
                              <strong>Registro Imprese / REA:</strong>{" "}
                              {[LEGAL_CONFIG.ufficioRegistroImprese, LEGAL_CONFIG.numeroRea ? `REA ${LEGAL_CONFIG.numeroRea}` : ""].filter(Boolean).join(" · ")}
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs sm:text-sm bg-[#f8f9fc] border border-slate-200/80 rounded-2xl p-4 text-slate-600">
                          <strong>Nota identificativa:</strong> i dati fiscali completi del fornitore (Ditta/Ragione Sociale, Partita IVA, Sede Legale, PEC, CCIAA e Numero REA) vengono integrati in questo accordo prima dell&apos;avvio della fatturazione commerciale live.
                        </p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <h2 className="text-lg font-bold text-[#1a2035]">
                        2. Natura, Finalità, Tipologie di Dati e Categorie di Interessati
                      </h2>
                      <p>
                        Il Responsabile tratta i dati personali esclusivamente per consentire al Titolare l&apos;utilizzo delle funzioni del gestionale (agenda appuntamenti, <strong>prenotazioni online pubbliche 24/7 con verifica email e disdetta self-service</strong>, anagrafiche clienti e associazione automatica, cronologia schede tecniche colore/taglio, gestione team/receptionist/operatori, registro prestazioni, lista d&apos;attesa WhatsApp, promemoria ed email transazionali, analisi gestionali e strumenti AI).
                      </p>
                      <ul className="list-disc list-inside space-y-1.5">
                        <li><strong>Categorie di interessati:</strong> clienti finali del salone (inclusi gli utenti che inviano una richiesta di prenotazione online); collaboratori, receptionist e operatori autorizzati dal Titolare.</li>
                        <li><strong>Tipologie di dati personali:</strong> dati anagrafici e di contatto (nome, cognome, telefono, email, data di nascita), storico appuntamenti e prestazioni, note tecniche/formule colore-taglio, ruoli e provvigioni collaboratori, immagini o comandi vocali elaborati in tempo reale su richiesta dell&apos;utente.</li>
                      </ul>
                      <p>
                        Il Titolare del Salone si impegna a non inserire categorie particolari di dati ex Art. 9 GDPR non strettamente necessarie e a fornire ai propri clienti finali idonea informativa privacy (inclusa la pagina pubblica di prenotazione online).
                      </p>
                    </div>

                    <div className="space-y-2">
                      <h2 className="text-lg font-bold text-[#1a2035]">
                        3. Obblighi del Responsabile del Trattamento
                      </h2>
                      <ul className="list-disc list-inside space-y-1.5">
                        <li>Trattare i dati personali esclusivamente su istruzione documentata del Titolare (inclusa l&apos;operatività impartita tramite l&apos;interfaccia del gestionale), salvo obblighi di legge UE o nazionali.</li>
                        <li>Garantire la riservatezza delle persone e dei sistemi autorizzati al trattamento e non vendere, cedere o riutilizzare le anagrafiche del salone per scopi estranei al servizio.</li>
                        <li>Assistere il Titolare nell&apos;evasione delle richieste degli interessati (accesso, rettifica, esportazione Excel, cancellazione Art. 17 GDPR) attraverso strumenti self-service integrati e supporto privacy asincrono via <strong>{LEGAL_CONFIG.contactEmail}</strong>.</li>
                      </ul>
                    </div>

                    <div className="space-y-2">
                      <h2 className="text-lg font-bold text-[#1a2035]">
                        4. Misure Tecniche e Organizzative di Sicurezza (Art. 32 GDPR)
                      </h2>
                      <ul className="list-disc list-inside space-y-1.5">
                        <li><strong>Isolamento multi-tenant rigoroso:</strong> partizionamento logico per <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">ownerId</code> / <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">tenant_id</code> applicato lato server e tramite regole di sicurezza crittografiche Firebase Firestore.</li>
                        <li><strong>Controllo accessi basato sui ruoli (RBAC):</strong> separazione rigorosa tra <em>Titolare</em>, <em>Receptionist</em> (con deleghe granulari spente di default) e <em>Operatore</em> (visibilità limitata ai propri appuntamenti e alle schede tecniche).</li>
                        <li><strong>Cifratura:</strong> comunicazioni cifrate HTTPS/TLS in transito e cifratura a riposo gestita dall&apos;infrastruttura cloud Google/Firebase.</li>
                        <li><strong>Protezione applicativa:</strong> autenticazione con verifica crittografica dei token ID, rate-limiting sugli endpoint sensibili e prevenzione SSRF/XSS.</li>
                      </ul>
                    </div>

                    <div className="space-y-2">
                      <h2 className="text-lg font-bold text-[#1a2035]">
                        5. Sub-Responsabili Autorizzati
                      </h2>
                      <p>
                        Con l&apos;accettazione del presente DPA, il Titolare concede autorizzazione generale al ricorso ai seguenti sub-responsabili infrastrutturali, vincolati a livelli di protezione conformi all&apos;Art. 28 GDPR:
                      </p>
                      <div className="overflow-x-auto rounded-2xl border border-slate-200/80">
                        <table className="w-full text-left text-xs sm:text-sm min-w-[520px]">
                          <thead className="bg-[#f8f9fc] border-b border-slate-200/80 text-[#1a2035]">
                            <tr>
                              <th className="p-3 font-bold">Sub-Responsabile</th>
                              <th className="p-3 font-bold">Ruolo / Servizio</th>
                              <th className="p-3 font-bold">Garanzie Trasferimento</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 text-slate-600">
                            <tr>
                              <td className="p-3 font-semibold text-[#1a2035]">Google Cloud / Firebase</td>
                              <td className="p-3">Database cloud Firestore, autenticazione e hosting applicativo</td>
                              <td className="p-3">EU–U.S. DPF &amp; SCC (Art. 46 GDPR)</td>
                            </tr>
                            {!isNativeApp && (
                              <tr>
                                <td className="p-3 font-semibold text-[#1a2035]">Stripe</td>
                                <td className="p-3">Elaborazione pagamenti e gestione abbonamenti SaaS</td>
                                <td className="p-3">PCI-DSS Livello 1, DPF &amp; SCC</td>
                              </tr>
                            )}
                            <tr>
                              <td className="p-3 font-semibold text-[#1a2035]">Zoho Mail (EU)</td>
                              <td className="p-3">Invio email transazionali, codici monouso OTP, promemoria 24h, compleanni e recensioni</td>
                              <td className="p-3">Infrastruttura UE / GDPR DPA</td>
                            </tr>
                            <tr>
                              <td className="p-3 font-semibold text-[#1a2035]">Google Gemini AI</td>
                              <td className="p-3">Elaborazione effimera per AI Coach, Prenotazione Vocale, Up-selling e Look AI</td>
                              <td className="p-3">EU–U.S. DPF &amp; SCC (Art. 46 GDPR)</td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <h2 className="text-lg font-bold text-[#1a2035]">
                        6. Violazioni di Dati Personali (Data Breach — Art. 33 GDPR)
                      </h2>
                      <p>
                        In caso di violazione accertata di dati personali che coinvolga l&apos;archivio del Salone, {LEGAL_CONFIG.brandName} informa il Titolare senza ingiustificato ritardo all&apos;indirizzo email associato all&apos;account, fornendo le informazioni tecniche disponibili sulla natura dell&apos;evento, sulle misure adottate per contenere il rischio e sul supporto per eventuali notifiche al Garante.
                      </p>
                    </div>

                    <div className="space-y-2">
                      <h2 className="text-lg font-bold text-[#1a2035]">
                        7. Durata, Restituzione e Cancellazione alla Cessazione
                      </h2>
                      <p>
                        Il presente DPA resta efficace per tutta la durata di utilizzo dell&apos;account {LEGAL_CONFIG.brandName}. Prima della cessazione, il Titolare può esportare in autonomia i propri dati in formato Excel (.xlsx). Alla chiusura mediante la funzione self-service di eliminazione account (<em>Info Account → Eliminazione Account &amp; GDPR</em>), tutte le collezioni cloud del salone e gli account collegati dello staff vengono cancellati definitivamente con rilascio del <strong>Certificato di Cancellazione Legal-Hash</strong>.
                      </p>
                    </div>
                  </>
                )}

                {pageView === "cookie" && (
                  <>
                    <div className="space-y-2">
                      <h2 className="text-lg font-bold text-[#1a2035]">
                        1. Cookie Tecnici e di Sessione Essenziali
                      </h2>
                      <p>
                        {LEGAL_CONFIG.brandName} utilizza cookie tecnici e token di archiviazione locale strettamente necessari per mantenere attiva e sicura la sessione dell&apos;utente (Firebase Authentication), salvare le preferenze sui cookie e memorizzare la sede operativa selezionata. Tali strumenti non richiedono consenso preventivo.
                      </p>
                    </div>
                    {!isNativeApp && (
                      <div className="space-y-2">
                        <h2 className="text-lg font-bold text-[#1a2035]">
                          2. Spazi Pubblicitari sul Piano Gratis e Partner (Google AdSense)
                        </h2>
                        <p>
                          Esclusivamente nel <strong>Piano Gratis (€0/mese)</strong> su Web possono essere mostrati spazi pubblicitari conformi alle policy Google AdSense e partner di settore. Gli script pubblicitari e gli eventuali cookie di profilazione non vengono caricati prima del consenso esplicito dell&apos;utente (o dell&apos;eventuale piattaforma CMP certificata). Passando ai piani <strong>Pro</strong> o <strong>Elite AI</strong>, ogni spazio pubblicitario viene automaticamente disattivato.
                        </p>
                      </div>
                    )}
                    {!isNativeApp ? (
                      <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                        <p className="text-xs sm:text-sm text-slate-600">
                          Puoi rivedere o revocare in qualsiasi momento le tue preferenze sui cookie non essenziali.
                        </p>
                        <button
                          type="button"
                          onClick={openCookiePreferences}
                          className="px-4 py-2.5 rounded-xl bg-[#eef2ff] hover:bg-[#e0e7ff] text-[#1a3a8f] border border-[#1a3a8f]/20 text-xs font-bold transition-colors cursor-pointer"
                        >
                          Gestisci preferenze cookie
                        </button>
                      </div>
                    ) : (
                      <div className="pt-2 border-t border-slate-100">
                        <p className="text-xs sm:text-sm text-slate-600">
                          L&apos;app mobile utilizza esclusivamente archiviazione tecnica essenziale per la sessione di accesso e non impiega cookie pubblicitari o di tracciamento.
                        </p>
                      </div>
                    )}
                  </>
                )}

                {pageView === "terms" && (
                  <>
                    <div className="space-y-2">
                      <h2 className="text-lg font-bold text-[#1a2035]">
                        1. Fornitore del Servizio e Configurazioni Cloud
                      </h2>
                      {isNativeApp ? (
                        <p>
                          {LEGAL_CONFIG.brandName} ({LEGAL_CONFIG.domain}) è una piattaforma software cloud gestionale sincronizzata per saloni di acconciatura, centri unisex e barber shop, comprendente agenda appuntamenti multi-operatore, anagrafiche clienti e schede tecniche, prenotazioni online 24/7, gestione collaboratori, cassa, magazzino, analisi delle performance e strumenti di assistenza AI.
                        </p>
                      ) : (
                        <>
                          <p>
                            {LEGAL_CONFIG.brandName} ({LEGAL_CONFIG.domain}) è una piattaforma software cloud gestionale per saloni di acconciatura, centri unisex e barber shop, disponibile in tre livelli operativi sincronizzati:
                          </p>
                          <ul className="list-disc list-inside space-y-1.5">
                            <li>
                              <strong>Profilo Gratis (€0/mese):</strong> 1 sede operativa, fino a 2 collaboratori, clienti/appuntamenti/servizi/magazzino illimitati, note tecniche cliente, cassa, performance del mese corrente, Coach AI 24/7 e 1 export Excel/mese per sezione.
                            </li>
                            <li>
                              <strong>Profilo Pro (€20/mese oppure €216/anno):</strong> fino a 3 sedi, collaboratori illimitati + <strong>Account Receptionist</strong> e <strong>Account Operatore</strong> dedicati, <strong>Prenotazioni Online 24/7</strong> (link pubblico e QR Code per sede), <strong>Cronologia Schede Tecniche Cliente</strong>, <strong>Prenotazione Vocale AI</strong>, provvigioni collaboratori, storico performance completo, Utile Netto &amp; spese personalizzabili, export/import Excel illimitati, listini VIP, email promemoria 24h e Lista d&apos;Attesa WhatsApp.
                            </li>
                            <li>
                              <strong>Profilo Elite AI (€40/mese oppure €420/anno):</strong> tutto il profilo Pro più sedi illimitate, Cruscotto Analista del Salone, email recensioni Google post check-out, email compleanni, recupero clienti inattivi &amp; Promo Flash WhatsApp, AI Up-selling in cassa e Specchio Look AI (150 crediti mensili).
                            </li>
                          </ul>
                        </>
                      )}
                      {hasFiscalEntityDetails() ? (
                        <p className="text-xs sm:text-sm bg-[#f8f9fc] border border-slate-200/80 rounded-2xl p-4 text-slate-700">
                          <strong>Soggetto gestore:</strong> {LEGAL_CONFIG.ragioneSociale}
                          {LEGAL_CONFIG.partitaIva ? ` · P.IVA ${LEGAL_CONFIG.partitaIva}` : ""}
                          {LEGAL_CONFIG.sedeLegale ? ` · ${LEGAL_CONFIG.sedeLegale}` : ""}
                          {LEGAL_CONFIG.pec ? ` · PEC: ${LEGAL_CONFIG.pec}` : ""}
                          {LEGAL_CONFIG.ufficioRegistroImprese ? ` · CCIAA: ${LEGAL_CONFIG.ufficioRegistroImprese}` : ""}
                          {LEGAL_CONFIG.numeroRea ? ` · REA: ${LEGAL_CONFIG.numeroRea}` : ""}
                        </p>
                      ) : (
                        <p className="text-xs sm:text-sm bg-[#f8f9fc] border border-slate-200/80 rounded-2xl p-4 text-slate-600">
                          <strong>Nota identificativa:</strong> i dati fiscali completi del fornitore (Ditta/Ragione Sociale, Partita IVA, Sede Legale, PEC, CCIAA e Numero REA) vengono integrati prima dell&apos;attivazione commerciale.
                        </p>
                      )}
                    </div>
                    {!isNativeApp && (
                      <div className="space-y-2">
                        <h2 className="text-lg font-bold text-[#1a2035]">
                          2. Fatturazione Sicura e Disdetta Senza Vincoli
                        </h2>
                        <p>
                          I pagamenti ricorrenti per i piani a pagamento sono gestiti su infrastruttura certificata PCI-DSS Stripe. Il Titolare può disattivare il rinnovo o tornare al Piano Gratis in qualsiasi momento dalla sezione <em>Info Account</em> senza costi di uscita né penali.
                        </p>
                      </div>
                    )}
                    <div className="space-y-2">
                      <h2 className="text-lg font-bold text-[#1a2035]">
                        3. Trattamento Dati Clienti del Salone, Accordo DPA (Art. 28 GDPR) e Manleva Consenso Comunicazioni
                      </h2>
                      <p>
                        Il Salone resta unico <strong>Titolare autonomo del Trattamento</strong> dei dati dei propri clienti finali e collaboratori inseriti nella piattaforma o acquisiti tramite il link pubblico di Prenotazione Online. L&apos;utilizzo di {LEGAL_CONFIG.brandName} comporta l&apos;accettazione dell&apos;<a href="/dpa" onClick={(e) => { e.preventDefault(); navigateToPage("dpa"); }} className="text-[#1a3a8f] font-bold hover:underline">Accordo sul Trattamento dei Dati (DPA Art. 28 GDPR)</a> e la presa visione dell&apos;<a href="/privacy" onClick={(e) => { e.preventDefault(); navigateToPage("privacy"); }} className="text-[#1a3a8f] font-bold hover:underline">Informativa Privacy</a>.
                      </p>
                      <p>
                        <strong>Obbligo esclusivo di consenso e clausola di manleva:</strong> spetta esclusivamente al Salone informare i propri clienti finali e raccogliere preventivamente idonea base giuridica e/o consenso privacy e marketing prima di attivare o inviare tramite la piattaforma: (i) promemoria appuntamenti 24h prima; (ii) email automatiche di auguri di compleanno con sconto/omaggio; (iii) messaggi WhatsApp per Lista d&apos;Attesa, recupero clienti inattivi e Promo Flash; (iv) inviti email alle recensioni Google post check-out; (v) campagne email promozionali; (vi) fotografie per lo Specchio Virtuale Look AI. Il Salone dichiara e garantisce di aver legittimamente acquisito tali consensi e si impegna a <strong>manlevare e tenere integralmente indenne {getLegalEntityDisplayName()}</strong> da qualsiasi reclamo, contestazione, richiesta di risarcimento o sanzione amministrativa derivante dall&apos;invio di comunicazioni non autorizzate o dall&apos;inserimento illecito di dati di terzi.
                      </p>
                    </div>
                    <div className="space-y-2">
                      <h2 className="text-lg font-bold text-[#1a2035]">
                        4. Modello Self-Service, Assistenza Asincrona e Disponibilità
                      </h2>
                      <p>
                        {LEGAL_CONFIG.brandName} è erogato come piattaforma software cloud <strong>100% self-service e automatizzata</strong>, fornita nello stato in cui si trova (<em>&ldquo;as-is&rdquo;</em>) tramite Web, PWA e app mobile. L&apos;operatività quotidiana, l&apos;importazione dati Excel, la gestione delle sedi e la cancellazione GDPR operano in autonomia senza intervento manuale.
                      </p>
                      <p>
                        Il supporto operativo di primo livello è fornito h24/7 dall&apos;assistente automatico integrato <strong>SforbiciaSmart AI Coach</strong> e dalle guide pubbliche. <strong>Non sono previsti assistenza telefonica, canali WhatsApp, live chat con operatore umano, servizi di reperibilità né SLA di risposta o intervento in tempo reale.</strong> Eventuali comunicazioni amministrative o tecniche inviate a <strong>{LEGAL_CONFIG.contactEmail}</strong> vengono gestite esclusivamente in modalità asincrona, con tempi indicativi di riscontro di 3–5 giorni lavorativi (esclusi festivi, periodi di sospensione o manutenzioni programmate).
                      </p>
                      <p>
                        Le credenziali di accesso (password e codici monouso OTP a 6 cifre inviati via email) sono strettamente personali: l&apos;utente è tenuto a custodirle con cura e a non condividerle con soggetti non autorizzati.
                      </p>
                    </div>
                  </>
                )}

                {pageView === "contact" && (
                  <>
                    <p>
                      {LEGAL_CONFIG.brandName} è progettato per essere utilizzato in completa autonomia: configurazione sedi, <strong>importazione massiva Excel</strong> di clienti/listini/team e cancellazione GDPR sono <strong>100% self-service</strong> dentro il gestionale, con il supporto immediato dell&apos;<strong>AI Coach integrato 24/7</strong>.
                    </p>
                    <div className="bg-[#f8f9fc] border border-slate-200/80 rounded-2xl p-5 sm:p-6 space-y-3 text-[#1a2035]">
                      <p>
                        <strong>Email Amministrativa &amp; Privacy (gestione asincrona):</strong>{" "}
                        <a
                          href={`mailto:${LEGAL_CONFIG.contactEmail}`}
                          className="text-[#1a3a8f] font-bold hover:underline"
                        >
                          {LEGAL_CONFIG.contactEmail}
                        </a>
                      </p>
                      <p className="text-xs sm:text-sm text-slate-600">
                        Le richieste email vengono gestite esclusivamente in modalità asincrona (tempi indicativi di risposta: 3–5 giorni lavorativi; non è previsto supporto telefonico, WhatsApp o pronto intervento in tempo reale). Le richieste GDPR sono evase nei termini di legge (entro 30 giorni).
                      </p>
                      <p>
                        <strong>Sito Web Ufficiale:</strong> {LEGAL_CONFIG.domain}
                      </p>
                      {hasFiscalEntityDetails() && (
                        <div className="pt-2 border-t border-slate-200/70 text-xs sm:text-sm text-slate-600 space-y-1">
                          {LEGAL_CONFIG.ragioneSociale && (
                            <p><strong>Ragione Sociale:</strong> {LEGAL_CONFIG.ragioneSociale}</p>
                          )}
                          {LEGAL_CONFIG.partitaIva && (
                            <p><strong>Partita IVA:</strong> {LEGAL_CONFIG.partitaIva}</p>
                          )}
                          {LEGAL_CONFIG.sedeLegale && (
                            <p><strong>Sede Legale:</strong> {LEGAL_CONFIG.sedeLegale}</p>
                          )}
                          {LEGAL_CONFIG.pec && (
                            <p><strong>PEC:</strong> {LEGAL_CONFIG.pec}</p>
                          )}
                          {(LEGAL_CONFIG.ufficioRegistroImprese || LEGAL_CONFIG.numeroRea) && (
                            <p>
                              <strong>Registro Imprese / REA:</strong>{" "}
                              {[LEGAL_CONFIG.ufficioRegistroImprese, LEGAL_CONFIG.numeroRea ? `REA ${LEGAL_CONFIG.numeroRea}` : ""].filter(Boolean).join(" · ")}
                            </p>
                          )}
                        </div>
                      )}
                      <p>
                        <strong>Assistente AI Coach automatico in-app:</strong> disponibile 24 ore su 24, 7 giorni su 7 direttamente all&apos;interno del gestionale.
                      </p>
                    </div>
                  </>
                )}
              </article>
            </div>
          </section>
        </main>
      )}

      {/* QUIET FOOTER WITH REAL INDEXABLE LEGAL & GUIDE LINKS */}
      <footer className="bg-white border-t border-slate-200/80 py-12 text-xs text-slate-600">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
            <div className="space-y-2.5 md:col-span-2">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-xl bg-[#eef2ff] border border-[#1a3a8f]/10 flex items-center justify-center text-[#1a3a8f]">
                  <Scissors className="w-4 h-4" />
                </span>
                <span className="text-lg font-bold tracking-tight text-[#1a3a8f]">
                  SforbiciaSmart
                </span>
              </div>
              <p className="text-slate-600 max-w-md leading-relaxed">
                Gestionale cloud professionale in italiano per Saloni di Parrucchiere, Centri Acconciatura Unisex e Barber Shop. Agenda multi-operatore, cassa tecnica, magazzino, provvigioni e intelligenza artificiale.
              </p>
            </div>

            {!isNativeApp && (
              <div className="space-y-2">
                <span className="font-bold text-[#1a2035] block">Esplora</span>
                <ul className="space-y-2">
                  <li>
                    <button
                      type="button"
                      onClick={() => navigateToSection("come-funziona")}
                      className="hover:text-[#1a3a8f] hover:underline cursor-pointer text-left"
                    >
                      Specchio AI & Schede Tecniche
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      onClick={() => navigateToSection("funzionalita")}
                      className="hover:text-[#1a3a8f] hover:underline cursor-pointer text-left"
                    >
                      Timeline Funzionalità 09:00–20:00
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      onClick={() => navigateToSection("prezzi")}
                      className="hover:text-[#1a3a8f] hover:underline cursor-pointer text-left"
                    >
                      Prezzi (Gratis / Pro / Elite AI)
                    </button>
                  </li>
                  <li>
                    <a
                      href="/guide"
                      onClick={(e) => {
                        e.preventDefault();
                        openGuidesPage();
                      }}
                      className="hover:text-[#1a3a8f] hover:underline cursor-pointer text-left font-bold text-[#1a3a8f] inline-block"
                    >
                      Accademia & Guide Operative
                    </a>
                  </li>
                </ul>
              </div>
            )}

            <div className="space-y-2">
              <span className="font-bold text-[#1a2035] block">Informazioni Legali</span>
              <ul className="space-y-2">
                <li>
                  <a
                    href="/privacy"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToPage("privacy");
                    }}
                    className="hover:text-[#1a3a8f] hover:underline cursor-pointer text-left inline-block"
                  >
                    Informativa Privacy GDPR
                  </a>
                </li>
                <li>
                  <a
                    href="/dpa"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToPage("dpa");
                    }}
                    className="hover:text-[#1a3a8f] hover:underline cursor-pointer text-left inline-block"
                  >
                    Accordo DPA (Art. 28 GDPR)
                  </a>
                </li>
                <li>
                  <a
                    href="/cookie"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToPage("cookie");
                    }}
                    className="hover:text-[#1a3a8f] hover:underline cursor-pointer text-left inline-block"
                  >
                    Cookie Policy
                  </a>
                </li>
                {!isNativeApp && (
                  <li>
                    <button
                      type="button"
                      onClick={openCookiePreferences}
                      className="hover:text-[#1a3a8f] hover:underline cursor-pointer text-left inline-block"
                    >
                      Gestisci preferenze cookie
                    </button>
                  </li>
                )}
                <li>
                  <a
                    href="/termini"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToPage("terms");
                    }}
                    className="hover:text-[#1a3a8f] hover:underline cursor-pointer text-left inline-block"
                  >
                    Termini e Condizioni di Servizio
                  </a>
                </li>
                <li>
                  <a
                    href="/contatti"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToPage("contact");
                    }}
                    className="hover:text-[#1a3a8f] hover:underline cursor-pointer text-left inline-block"
                  >
                    Contatti &amp; Supporto Clienti
                  </a>
                </li>
              </ul>
            </div>
          </div>

          <div className="pt-6 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-4 text-slate-600">
            <p>
              © {new Date().getFullYear()} {getLegalEntityDisplayName()}
              {LEGAL_CONFIG.partitaIva ? ` · P.IVA ${LEGAL_CONFIG.partitaIva}` : ""}
              {LEGAL_CONFIG.numeroRea ? ` · REA ${LEGAL_CONFIG.numeroRea}` : ""} · sforbiciasmart.app · Tutti i diritti riservati.
            </p>
            <p>Conforme al Regolamento UE 2016/679 (GDPR) · Infrastruttura Cloud Criptata</p>
          </div>
        </div>
      </footer>

      {/* MODAL 1: FULL EDITORIAL GUIDE READER */}
      {selectedGuide && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200/80 rounded-3xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-[#f8f9fc] border-b border-slate-200/80 flex items-center justify-between gap-4">
              <div className="text-xs text-slate-600">
                <span className="font-mono font-bold text-[#1a3a8f]">
                  Guida Ufficiale {selectedGuide.number}
                </span>
                {" · "}
                <span>{selectedGuide.categoryLabel}</span>
                {" · "}
                <span>{selectedGuide.readTime}</span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedGuide(null)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-600 hover:text-[#1a3a8f] rounded-xl hover:bg-slate-200/60 cursor-pointer"
                aria-label="Chiudi articolo"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 sm:p-8 overflow-y-auto space-y-6 text-slate-700">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#1a2035] leading-tight">
                {selectedGuide.title}
              </h2>

              <div className="bg-[#f8f9fc] border border-slate-200/80 rounded-2xl p-4 space-y-2">
                <span className="text-xs font-bold text-[#1a3a8f] block">
                  In questa guida operativa imparerai:
                </span>
                <ul className="space-y-1.5 text-xs sm:text-sm text-slate-700">
                  {selectedGuide.summaryPoints.map((pt, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {selectedGuide.sections.map((sec, idx) => (
                <div key={idx} className="space-y-3">
                  <h3 className="text-lg sm:text-xl font-bold text-[#1a2035]">
                    {sec.heading}
                  </h3>
                  {sec.paragraphs.map((p, pIdx) => (
                    <p key={pIdx} className="text-sm sm:text-base leading-relaxed text-slate-600">
                      {p}
                    </p>
                  ))}
                  {sec.checklist && (
                    <ul className="bg-[#eef2ff]/70 border border-[#1a3a8f]/15 rounded-2xl p-4 space-y-2 text-xs sm:text-sm text-slate-800">
                      {sec.checklist.map((item, cIdx) => (
                        <li key={cIdx} className="flex items-start gap-2">
                          <Check className="w-4 h-4 text-[#1a3a8f] shrink-0 mt-0.5" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>

            <div className="px-6 py-4 bg-[#f8f9fc] border-t border-slate-200/80 flex flex-col sm:flex-row items-center justify-between gap-3">
              <span className="text-xs text-slate-600">
                Vuoi applicare subito questo metodo nel tuo salone?
              </span>
              <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end">
                <button
                  type="button"
                  onClick={() => setSelectedGuide(null)}
                  className="min-h-[42px] px-4 py-2 text-xs font-bold text-slate-700 bg-white border border-slate-200/80 rounded-2xl hover:bg-slate-100 cursor-pointer"
                >
                  Chiudi Articolo
                </button>
                {!isNativeApp && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedGuide(null);
                      onOpenAuth("register");
                    }}
                    className="min-h-[42px] px-4 py-2 text-xs font-bold text-white bg-[#1a3a8f] hover:bg-[#132c6e] rounded-2xl cursor-pointer"
                  >
                    {isAuthenticated ? "Torna al Gestionale" : "Prova Gratis SforbiciaSmart"}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
