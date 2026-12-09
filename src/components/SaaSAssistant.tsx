import React, { useState, useRef, useEffect } from "react";
import { authFetch } from "../lib/api";
import { detectIsMobileApp } from "../lib/platform";
import {
  Sparkles,
  X,
  Send,
  Loader2,
  MessageCircle,
  BookOpen,
  Calendar,
  CreditCard,
  Mail,
  Globe,
  Flag,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

interface Message {
  id: string;
  role: "user" | "model";
  content: string;
  source?: string;
  note?: string;
  timestamp: Date;
}

interface SaaSAssistantProps {
  currentTab?: string;
  setCurrentTab?: (tab: string) => void;
}

export default function SaaSAssistant({ currentTab: _currentTab, setCurrentTab: _setCurrentTab }: SaaSAssistantProps) {
  const isNativeApp = detectIsMobileApp();
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([
    {
      id: "welcome",
      role: "model",
      content: isNativeApp
        ? "Ciao! Sono **SforbiciaSmart AI Coach**, il tuo assistente integrato.\n\nChiedimi pure aiuto su Prenotazioni Online 24/7 (Link & QR Code), Prenotazione Vocale AI, Agenda, Cassa, Automazioni Email (Promemoria 24h, Compleanni, Recensioni Google), Lista d'Attesa WhatsApp o AI Marketing!"
        : "Ciao! Sono **SforbiciaSmart AI Coach**, il tuo assistente gratuito incluso in tutti i piani.\n\nChiedimi pure aiuto su Prenotazioni Online 24/7 (Link & QR Code), Prenotazione Vocale AI, Agenda, Cassa, Automazioni Email, Lista d'Attesa WhatsApp, AI Marketing o gestione Piani!",
      timestamp: new Date(),
    },
  ]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [hasNewMessage, setHasNewMessage] = useState(false);
  const [reportedMsgIds, setReportedMsgIds] = useState<Record<string, boolean>>({});

  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isLoading]);

  useEffect(() => {
    if (!isOpen && messages.length > 1) {
      setHasNewMessage(true);
    }
  }, [messages.length, isOpen]);

  const handleOpenToggle = () => {
    setIsOpen(!isOpen);
    if (!isOpen) {
      setHasNewMessage(false);
    }
  };

  const handleSendMessage = async (textToSend: string) => {
    if (!textToSend.trim() || isLoading) return;

    const userMsgId = `user-${Date.now()}`;
    const userMessage: Message = {
      id: userMsgId,
      role: "user",
      content: textToSend,
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    setIsLoading(true);

    try {
      const history = [...messages, userMessage].map((msg) => ({
        role: msg.role,
        content: msg.content,
      }));

      const response = await authFetch("/api/chat", {
        method: "POST",
        body: JSON.stringify({ messages: history, isNativeApp }),
      });

      if (!response.ok) {
        throw new Error("Errore durante la comunicazione con il server.");
      }

      const data = await response.json();

      setMessages((prev) => [
        ...prev,
        {
          id: `ai-${Date.now()}`,
          role: "model",
          content: data.text || "Non ho ricevuto risposta. Riprova.",
          source: data.source,
          note: data.note,
          timestamp: new Date(),
        },
      ]);
    } catch (error) {
      console.error("Chat error:", error);
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "model",
          content: "Mi dispiace, si è verificato un errore di connessione. Riprova tra qualche istante.",
          timestamp: new Date(),
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const starterQuestions = [
    {
      label: "Prenotazioni Online 24/7 & QR",
      text: "Come attivo le Prenotazioni Online 24/7, il link/QR Code e la conferma manuale o automatica?",
      icon: Globe,
    },
    {
      label: "Agenda, Vocale AI & Lista d'Attesa",
      text: "Come funziona la Prenotazione Vocale AI in Agenda e come gestisco la Lista d'Attesa WhatsApp?",
      icon: Calendar,
    },
    {
      label: "Cassa, Check-out & Up-selling",
      text: "Come registro un check-out in cassa e come funziona l'AI Up-selling?",
      icon: CreditCard,
    },
    isNativeApp
      ? {
          label: "Email 24h, Compleanni & Google",
          text: "Come funzionano i promemoria email 24h, i compleanni e le recensioni Google per sede?",
          icon: Mail,
        }
      : {
          label: "Piani Gratis, Pro & Elite AI",
          text: "Quali sono le differenze tra i piani Gratis, Pro ed Elite AI?",
          icon: Sparkles,
        },
  ];

  const renderInlineBold = (raw: string): React.ReactNode => {
    const boldRegex = /\*\*(.*?)\*\*/g;
    if (!boldRegex.test(raw)) return raw;
    const parts = raw.split(/\*\*(.*?)\*\*/g);
    return parts.map((part, i) =>
      i % 2 === 1 ? (
        <strong key={i} className="font-extrabold text-blue-950">
          {part}
        </strong>
      ) : (
        part
      )
    );
  };

  const formatMessageText = (text: string) => {
    return text.split("\n").map((line, index) => {
      const trimmed = line.trim();

      if (trimmed.startsWith("* ") || trimmed.startsWith("- ")) {
        const clean = trimmed.replace(/^[*-]\s+/, "");
        return (
          <li key={index} className="ml-4 list-disc my-1 text-sm text-slate-700 leading-relaxed">
            {renderInlineBold(clean)}
          </li>
        );
      }

      const numMatch = trimmed.match(/^(\d+)\.\s+(.*)/);
      if (numMatch) {
        return (
          <li key={index} className="ml-4 list-decimal my-1 text-sm text-slate-700 leading-relaxed">
            {renderInlineBold(numMatch[2])}
          </li>
        );
      }

      if (!trimmed) {
        return <div key={index} className="h-2" />;
      }

      return (
        <p key={index} className="text-sm text-slate-700 leading-relaxed my-0.5">
          {renderInlineBold(line)}
        </p>
      );
    });
  };

  return (
    <div
      className="fixed right-4 sm:right-6 z-40 font-sans"
      style={{ bottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
    >
      {/* Floating Toggle Button */}
      <motion.button
        onClick={handleOpenToggle}
        id="btn-chatbot-toggle"
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.95 }}
        className={`w-12 h-12 sm:w-14 sm:h-14 rounded-full flex items-center justify-center shadow-xl cursor-pointer relative transition-all ${
          isOpen
            ? "bg-slate-800 text-white"
            : "bg-[#1a3a8f] text-white hover:bg-[#152f73]"
        }`}
      >
        {isOpen ? (
          <X className="w-5 h-5 sm:w-6 sm:h-6" />
        ) : (
          <div className="relative">
            <MessageCircle className="w-5 h-5 sm:w-6 sm:h-6" />
            <Sparkles className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-300 absolute -top-1.5 -right-1.5" />
          </div>
        )}

        {hasNewMessage && !isOpen && (
          <span className="absolute top-0 right-0 flex h-3.5 w-3.5">
            <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-red-500 ring-2 ring-white"></span>
          </span>
        )}
      </motion.button>

      {/* Slide-over/Floating Chat Window */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            id="panel-chatbot"
            initial={{ opacity: 0, y: 30, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 30, scale: 0.95 }}
            className="absolute bottom-15 sm:bottom-18 right-0 w-[calc(100vw-2rem)] sm:w-[400px] h-[520px] max-h-[78vh] bg-white rounded-3xl shadow-2xl border border-slate-200/80 flex flex-col overflow-hidden"
          >
            {/* Header Banner */}
            <div className="bg-[#1a3a8f] p-4 text-white flex items-center justify-between border-b border-blue-900/10">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-white/10 flex items-center justify-center text-amber-300">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-semibold text-sm tracking-wide">SforbiciaSmart AI Coach</h3>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                    <span className="text-[10px] text-blue-100 font-medium">Guida Assistente Attiva</span>
                  </div>
                </div>
              </div>
              <button
                onClick={() => setIsOpen(false)}
                className="text-blue-100 hover:text-white p-1 hover:bg-white/10 rounded-lg transition-all"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Chat History & Starter Queries Area */}
            <div className="flex-1 overflow-y-auto p-4 bg-slate-50/50 space-y-4">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"} animate-fadeIn`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl p-3.5 shadow-sm text-sm ${
                      msg.role === "user"
                        ? "bg-[#1a3a8f] text-white rounded-br-none"
                        : "bg-white text-slate-800 border border-slate-100 rounded-bl-none"
                    }`}
                  >
                    {msg.role === "model" && (
                      <div className="flex items-center gap-1.5 mb-1.5 text-[10px] text-blue-800 font-bold tracking-wider uppercase">
                        <Sparkles className="w-3.5 h-3.5 text-[#1a3a8f]" />
                        <span>SforbiciaSmart AI Coach</span>
                      </div>
                    )}

                    <div className="space-y-1">
                      {msg.role === "user" ? (
                        <p className="leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                      ) : (
                        formatMessageText(msg.content)
                      )}
                    </div>

                    {msg.source && (
                      <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between text-[9px] text-slate-400">
                        <span>Sorgente risorsa:</span>
                        <span
                          className={`px-1.5 py-0.5 rounded font-bold uppercase ${
                            msg.source === "local-assistant-fallback"
                              ? "bg-amber-50 text-amber-700 border border-amber-100"
                              : "bg-blue-50 text-blue-700 border border-blue-100"
                          }`}
                        >
                          {msg.source !== "local-assistant-fallback" ? "Assistente AI" : "Manuale Interno"}
                        </span>
                      </div>
                    )}

                    {msg.note && (
                      <div className="mt-1.5 text-[9px] text-amber-700 bg-amber-50/50 p-1 rounded font-medium">
                        ⚠️ {msg.note}
                      </div>
                    )}

                    {msg.role === "model" && msg.id !== "welcome" && (
                      <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center justify-end">
                        {reportedMsgIds[msg.id] ? (
                          <span className="text-[10px] font-semibold text-emerald-600">
                            ✓ Segnalazione inviata per revisione
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setReportedMsgIds((prev) => ({ ...prev, [msg.id]: true }))
                            }
                            className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                            title="Segnala risposta AI imprecisa o inappropriata"
                          >
                            <Flag className="w-2.5 h-2.5" />
                            <span>Segnala risposta AI</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {isLoading && (
                <div className="flex justify-start animate-fadeIn">
                  <div className="bg-white border border-slate-100 rounded-2xl rounded-bl-none p-3.5 shadow-sm max-w-[85%] flex items-center gap-3">
                    <Loader2 className="w-4 h-4 text-[#1a3a8f] animate-spin" />
                    <span className="text-xs text-slate-500 font-semibold uppercase tracking-wider animate-pulse">
                      Sto analizzando la guida...
                    </span>
                  </div>
                </div>
              )}

              {messages.length <= 2 && !isLoading && (
                <div className="pt-4 border-t border-slate-100/80 space-y-2 animate-fadeIn">
                  <div className="flex items-center gap-2 text-slate-500 font-bold text-xs uppercase tracking-wider mb-2">
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>Domande Frequenti / Guide Rapide</span>
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    {starterQuestions.map((q, idx) => {
                      const Icon = q.icon;
                      return (
                        <button
                          key={idx}
                          onClick={() => handleSendMessage(q.text)}
                          className="w-full text-left p-3 rounded-xl bg-white hover:bg-blue-50/50 border border-slate-100 hover:border-blue-100 text-slate-700 transition-all flex items-center gap-3 text-xs font-semibold cursor-pointer select-none shadow-sm/5 group"
                        >
                          <div className="w-7 h-7 rounded-lg bg-blue-50 text-[#1a3a8f] flex items-center justify-center shrink-0 group-hover:bg-[#1a3a8f] group-hover:text-white transition-all">
                            <Icon className="w-4 h-4" />
                          </div>
                          <span className="flex-1 truncate">{q.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Input field area */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendMessage(input);
              }}
              className="p-3 pb-2 bg-white border-t border-slate-100 space-y-1.5"
            >
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Chiedimi aiuto su SforbiciaSmart..."
                  disabled={isLoading}
                  className="flex-1 p-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-1 focus:ring-[#1a3a8f] focus:border-[#1a3a8f] disabled:opacity-50 text-slate-800 placeholder-slate-400"
                />
                <button
                  type="submit"
                  disabled={!input.trim() || isLoading}
                  className="w-10 h-10 rounded-xl bg-[#1a3a8f] text-white hover:bg-[#152f73] flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-all shrink-0"
                >
                  <Send className="w-4.5 h-4.5" />
                </button>
              </div>
              <p className="text-[10px] text-slate-400 text-center leading-tight">
                Risposte generate automaticamente da Intelligenza Artificiale (Art. 50 Reg. UE 2024/1689 — AI Act).
              </p>
            </form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
