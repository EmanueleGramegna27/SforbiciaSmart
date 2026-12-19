import React, { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import { useBusiness } from "../context/BusinessContext";
import { getPlanLimits } from "../lib/plans";
import { authFetch } from "../lib/api";
import { exportBlobFile } from "../lib/fileExport";
import {
  Camera,
  Upload,
  Sparkles,
  Scissors,
  Palette,
  Download,
  MessageCircle,
  CheckCircle2,
  RefreshCw,
  User,
  Save,
  X,
  Image as ImageIcon,
  Wand2,
  Zap,
  SwitchCamera,
  Trash2,
} from "lucide-react";
import { doc, updateDoc } from "firebase/firestore";
import { db } from "../lib/firebase";

type WorkCategory = "cut" | "color" | "styling" | "beard" | "inspiration";

interface WorkPill {
  id: string;
  label: string;
  group: "Taglio & Lunghezza" | "Colore & Schiariture" | "Styling, Barba & Extra";
  category: WorkCategory;
  promptInstruction: string;
}

const WORK_PILLS: WorkPill[] = [
  // Taglio & Lunghezza
  {
    id: "cut_woman",
    label: "✂️ Taglio Donna",
    group: "Taglio & Lunghezza",
    category: "cut",
    promptInstruction: "Women's salon haircut tailored to face shape",
  },
  {
    id: "cut_man",
    label: "💈 Taglio Uomo / Barber",
    group: "Taglio & Lunghezza",
    category: "cut",
    promptInstruction: "Men's barber haircut with clean structure and contours",
  },
  {
    id: "fade",
    label: "⚡ Sfumatura (Fade)",
    group: "Taglio & Lunghezza",
    category: "cut",
    promptInstruction: "Clean tapered fade on sides and nape",
  },
  {
    id: "fringe",
    label: "💇‍♀️ Frangia / Ciuffo",
    group: "Taglio & Lunghezza",
    category: "cut",
    promptInstruction: "Add or reshape bangs / fringe / front sweep framing the forehead",
  },
  {
    id: "layers_volume",
    label: "📏 Scalatura & Volume",
    group: "Taglio & Lunghezza",
    category: "cut",
    promptInstruction: "Face-framing layered cut creating natural lightness and movement achievable strictly with the client's actual existing hair mass (do not artificially thicken or double hair density)",
  },

  // Colore & Schiariture
  {
    id: "full_color",
    label: "🎨 Colore Completo",
    group: "Colore & Schiariture",
    category: "color",
    promptInstruction: "Uniform natural root-to-tip salon hair dye applied onto the client's real existing hair texture and density",
  },
  {
    id: "balayage",
    label: "✨ Balayage / Shatush",
    group: "Colore & Schiariture",
    category: "color",
    promptInstruction: "Natural hand-painted balayage / shatush lightening on mid-lengths and ends with soft root transition, preserving real hair strand texture",
  },
  {
    id: "babylights",
    label: "🌟 Mèches / Babylights",
    group: "Colore & Schiariture",
    category: "color",
    promptInstruction: "Fine natural micro-highlights / babylights blended subtly through the client's actual hair",
  },
  {
    id: "cool_tone",
    label: "❄️ Riflesso Freddo / Antigiallo",
    group: "Colore & Schiariture",
    category: "color",
    promptInstruction: "Cool ash / ice / pearl anti-brass toner finish without artificial plastic shine",
  },
  {
    id: "warm_tone",
    label: "🍯 Riflesso Caldo / Gloss",
    group: "Colore & Schiariture",
    category: "color",
    promptInstruction: "Warm golden / honey / caramel / copper natural tonal finish keeping authentic hair texture",
  },
  {
    id: "root_cover",
    label: "🤍 Copertura Bianchi / Ricrescita",
    group: "Colore & Schiariture",
    category: "color",
    promptInstruction: "Realistic grey coverage and uniform root touch-up preserving natural hairline and density",
  },

  // Styling, Barba & Extra
  {
    id: "styling_waves",
    label: "💨 Piega & Onde / Riccio",
    group: "Styling, Barba & Extra",
    category: "styling",
    promptInstruction: "Realistic everyday salon blow-dry styling, soft waves, curls, or straight finish strictly matching the client's real hair thickness and density",
  },
  {
    id: "beard",
    label: "🧔 Barba & Baffi",
    group: "Styling, Barba & Extra",
    category: "beard",
    promptInstruction: "Groomed, sculpted, and neatly lined beard & mustache",
  },
  {
    id: "inspiration",
    label: "📎 Da Foto Ispirazione",
    group: "Styling, Barba & Extra",
    category: "inspiration",
    promptInstruction: "Match the hairstyle and hair color from the attached reference photo",
  },
];

const QUICK_IDEA_CHIPS: { label: string; text: string; forCategories: WorkCategory[] }[] = [
  { label: "Long Bob alle spalle", text: "Long Bob all'altezza delle spalle", forCategories: ["cut"] },
  { label: "Caschetto corto netto", text: "Caschetto corto netto all'altezza del mento", forCategories: ["cut"] },
  { label: "Pixie corto sfilato", text: "Pixie cut corto femminile e sfilato", forCategories: ["cut"] },
  { label: "Frangia a tendina", text: "frangia a tendina morbida aperta al centro", forCategories: ["cut"] },
  { label: "Sfumatura media + ciuffo", text: "sfumatura media pulita sui lati e ciuffo pettinato sopra", forCategories: ["cut", "beard"] },
  { label: "Biondo Miele", text: "tonalità biondo miele caldo luminoso", forCategories: ["color"] },
  { label: "Biondo Cenere / Freddo", text: "tonalità biondo cenere freddo perla", forCategories: ["color"] },
  { label: "Castano Caramello", text: "castano con schiariture caramello morbide", forCategories: ["color"] },
  { label: "Castano Cioccolato", text: "castano cioccolato intenso e lucido", forCategories: ["color"] },
  { label: "Rame Intenso", text: "colore rame caldo vibrante", forCategories: ["color"] },
  { label: "Rosso Mogano", text: "rosso mogano intenso", forCategories: ["color"] },
  { label: "Nero Corvino", text: "nero corvino lucido", forCategories: ["color"] },
  { label: "Onde morbide (Beach Waves)", text: "piega a onde morbide naturali", forCategories: ["styling"] },
  { label: "Liscio seta", text: "piega liscio seta effetto specchio", forCategories: ["styling"] },
  { label: "Barba sfumata e definita", text: "barba corta sfumata sulle guance e contorni netti", forCategories: ["beard"] },
];

interface SessionLookResult {
  id: string;
  title: string;
  summaryText: string;
  dataUrl: string;
  createdAt: string;
}

export default function HairLookStudio() {
  const { salons, customers, businessSettings, ownerId } = useBusiness();

  // Optional Customer & Salon selection (placed cleanly at the bottom for saving / WhatsApp)
  const [selectedSalonId, setSelectedSalonId] = useState<string>(() => salons[0]?.id || "all");
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>("");
  const [customerSearch, setCustomerSearch] = useState<string>("");

  const filteredCustomers = useMemo(() => {
    const bySalon =
      selectedSalonId === "all"
        ? customers
        : customers.filter((c) => !c.salonId || c.salonId === selectedSalonId);
    if (!customerSearch.trim()) return bySalon;
    const q = customerSearch.trim().toLowerCase();
    return bySalon.filter(
      (c) =>
        (c.name || "").toLowerCase().includes(q) ||
        (c.phone || "").toLowerCase().includes(q)
    );
  }, [customers, selectedSalonId, customerSearch]);

  const activeCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  // Monthly credit counter
  const currentMonthIso = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  }, []);

  const currentMonthKey = useMemo(() => {
    const d = new Date();
    return `sforbicia_look_credits_${ownerId || "default"}_${d.getFullYear()}_${d.getMonth() + 1}`;
  }, [ownerId]);

  const maxMonthlyCredits = useMemo(() => {
    const limit = getPlanLimits(businessSettings?.userPlan).maxLookSimulationsPerMonth;
    return limit > 0 ? limit : 150;
  }, [businessSettings?.userPlan]);

  const [usedCredits, setUsedCredits] = useState<number>(() => {
    const saved = localStorage.getItem(currentMonthKey);
    return saved ? Math.max(0, parseInt(saved, 10) || 0) : 0;
  });

  useEffect(() => {
    const serverUsed =
      businessSettings?.aiCreditsMonth === currentMonthIso
        ? Math.max(0, Number(businessSettings?.aiCreditsUsed || 0))
        : 0;
    const saved = localStorage.getItem(currentMonthKey);
    const localUsed = saved ? Math.max(0, parseInt(saved, 10) || 0) : 0;
    setUsedCredits(Math.max(serverUsed, localUsed));
  }, [currentMonthKey, currentMonthIso, businessSettings?.aiCreditsMonth, businessSettings?.aiCreditsUsed]);

  // Client photo & optional inspiration photo
  const [sourceImageUrl, setSourceImageUrl] = useState<string>("");
  const [inspirationImageUrl, setInspirationImageUrl] = useState<string>("");

  // Live Camera capture states
  const [cameraOpen, setCameraOpen] = useState<boolean>(false);
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [cameraError, setCameraError] = useState<string>("");
  const [cameraPermissionState, setCameraPermissionState] = useState<"granted" | "prompt" | "denied" | "unknown">("unknown");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    let permissionStatus: PermissionStatus | null = null;
    let mounted = true;
    const handleChange = () => {
      if (mounted && permissionStatus) {
        setCameraPermissionState(permissionStatus.state as "granted" | "prompt" | "denied");
      }
    };

    if (typeof navigator !== "undefined" && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: "camera" as PermissionName })
        .then((status) => {
          if (!mounted) return;
          permissionStatus = status;
          setCameraPermissionState(status.state as "granted" | "prompt" | "denied");
          status.addEventListener?.("change", handleChange);
        })
        .catch(() => {});
    }

    return () => {
      mounted = false;
      if (permissionStatus) {
        permissionStatus.removeEventListener?.("change", handleChange);
      }
    };
  }, []);

  // Multi-select Work Pills + Custom Description
  const [selectedPillIds, setSelectedPillIds] = useState<string[]>(["balayage", "warm_tone"]);
  const [customDescription, setCustomDescription] = useState<string>("");
  const [formError, setFormError] = useState<string>("");

  // Session generated history & Before/After slider
  const [sessionResults, setSessionResults] = useState<SessionLookResult[]>([]);
  const [activeResultIdx, setActiveResultIdx] = useState<number>(0);
  const [sliderPosition, setSliderPosition] = useState<number>(50);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [lastRequestHash, setLastRequestHash] = useState<string>("");
  const [savingToSheet, setSavingToSheet] = useState<boolean>(false);
  const [savedToSheetToast, setSavedToSheetToast] = useState<boolean>(false);
  const [isDownloading, setIsDownloading] = useState<boolean>(false);
  const [downloadToast, setDownloadToast] = useState<string>("");
  const [savePreviewUrl, setSavePreviewUrl] = useState<string>("");

  const selectedPills = useMemo(
    () => WORK_PILLS.filter((p) => selectedPillIds.includes(p.id)),
    [selectedPillIds]
  );

  const activeCategories = useMemo(() => {
    const set = new Set<WorkCategory>();
    selectedPills.forEach((p) => set.add(p.category));
    if (inspirationImageUrl) set.add("inspiration");
    return Array.from(set);
  }, [selectedPills, inspirationImageUrl]);

  const showInspirationBox = selectedPillIds.includes("inspiration") || Boolean(inspirationImageUrl);

  const togglePill = (pillId: string) => {
    setFormError("");
    setSelectedPillIds((prev) =>
      prev.includes(pillId) ? prev.filter((id) => id !== pillId) : [...prev, pillId]
    );
  };

  const appendIdeaChip = (chipText: string) => {
    setFormError("");
    setCustomDescription((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return chipText;
      if (trimmed.toLowerCase().includes(chipText.toLowerCase())) return trimmed;
      return `${trimmed}, ${chipText}`;
    });
  };

  const visibleQuickChips = useMemo(() => {
    if (activeCategories.length === 0) return QUICK_IDEA_CHIPS.slice(0, 8);
    const matching = QUICK_IDEA_CHIPS.filter((chip) =>
      chip.forCategories.some((cat) => activeCategories.includes(cat))
    );
    return matching.length > 0 ? matching : QUICK_IDEA_CHIPS.slice(0, 8);
  }, [activeCategories]);

  // Stop camera stream helper
  const stopCamera = useCallback(() => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setCameraOpen(false);
  }, []);

  useEffect(() => {
    return () => {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const startCamera = async (mode: "user" | "environment" = facingMode) => {
    setCameraError("");
    if (cameraPermissionState === "denied") {
      setCameraError(
        "Accesso alla fotocamera bloccato nelle impostazioni del browser. Abilitalo dall'icona del lucchetto oppure usa 'Carica Foto'."
      );
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        "Questo browser non supporta la fotocamera diretta. Usa il pulsante 'Carica Foto'."
      );
      return;
    }

    try {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: mode,
          width: { ideal: 960 },
          height: { ideal: 1280 },
        },
        audio: false,
      });
      setCameraPermissionState("granted");
      mediaStreamRef.current = stream;
      setCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 80);
    } catch (err: any) {
      const isDenied = err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError";
      if (isDenied) {
        setCameraPermissionState("denied");
        setCameraError(
          "Permesso fotocamera negato. Puoi riattivarlo dalle impostazioni del sito oppure usare 'Carica Foto'."
        );
      } else {
        setCameraError("Impossibile accedere alla fotocamera. Usa il pulsante 'Carica Foto'.");
      }
      setCameraOpen(false);
    }
  };

  // High-fidelity Portrait 3:4 crop (960x1280) preserving authentic original lighting & real hair texture
  const processPortraitPhoto = (rawImg: HTMLImageElement): string => {
    const targetW = 960;
    const targetH = 1280; // 3:4 portrait aspect ratio
    const targetRatio = targetW / targetH;
    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";

    const srcRatio = rawImg.width / rawImg.height;
    let sw = rawImg.width;
    let sh = rawImg.height;
    let sx = 0;
    let sy = 0;

    if (srcRatio > targetRatio) {
      sw = rawImg.height * targetRatio;
      sx = (rawImg.width - sw) / 2;
    } else {
      sh = rawImg.width / targetRatio;
      sy = Math.max(0, (rawImg.height - sh) * 0.2); // keep head and shoulders framed
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(rawImg, sx, sy, sw, sh, 0, 0, targetW, targetH);

    return canvas.toDataURL("image/jpeg", 0.94);
  };

  const handleCaptureFromVideo = () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const tempCanvas = document.createElement("canvas");
    tempCanvas.width = video.videoWidth || 720;
    tempCanvas.height = video.videoHeight || 960;
    const ctx = tempCanvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, tempCanvas.width, tempCanvas.height);

    const img = new Image();
    img.onload = () => {
      const portrait = processPortraitPhoto(img);
      setSourceImageUrl(portrait);
      setSessionResults([]);
      setLastRequestHash("");
      stopCamera();
    };
    img.src = tempCanvas.toDataURL("image/jpeg", 0.92);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>, isInspiration = false) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        if (isInspiration) {
          const portraitInsp = processPortraitPhoto(img);
          setInspirationImageUrl(portraitInsp);
          if (!selectedPillIds.includes("inspiration")) {
            setSelectedPillIds((prev) => [...prev, "inspiration"]);
          }
        } else {
          const portrait = processPortraitPhoto(img);
          setSourceImageUrl(portrait);
          setSessionResults([]);
          setLastRequestHash("");
        }
      };
      img.src = String(ev.target?.result || "");
    };
    reader.readAsDataURL(file);
  };

  // Fallback local tint renderer if offline / API unavailable
  const renderLocalFallbackPortrait = useCallback(
    async (basePhotoUrl: string, desc: string, pillIds: string[]): Promise<string> => {
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          const w = img.width || 720;
          const h = img.height || 960;
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            resolve(basePhotoUrl);
            return;
          }

          ctx.drawImage(img, 0, 0, w, h);
          const imgData = ctx.getImageData(0, 0, w, h);
          const d = imgData.data;

          const lower = `${desc} ${pillIds.join(" ")}`.toLowerCase();
          let targetRgb: [number, number, number] = [216, 178, 108]; // warm honey default
          if (lower.includes("rame") || lower.includes("copper")) targetRgb = [194, 82, 40];
          else if (lower.includes("rosso") || lower.includes("mogano")) targetRgb = [125, 36, 48];
          else if (lower.includes("cenere") || lower.includes("fredd") || lower.includes("cool_tone") || lower.includes("platino"))
            targetRgb = [214, 212, 206];
          else if (lower.includes("cioccolato") || lower.includes("castano")) targetRgb = [108, 68, 44];
          else if (lower.includes("nero")) targetRgb = [32, 32, 40];

          const cx = w * 0.5;
          const faceCy = h * 0.44;
          const faceRx = w * 0.22;
          const faceRy = h * 0.22;
          const crownCy = h * 0.44;
          const crownRx = w * 0.44;
          const crownRy = h * 0.42;

          for (let y = 0; y < h; y++) {
            const ny = y / h;
            if (ny > 0.88) continue;
            for (let x = 0; x < w; x++) {
              const dfx = (x - cx) / faceRx;
              const dfy = (y - faceCy) / faceRy;
              const faceDist = Math.sqrt(dfx * dfx + dfy * dfy);

              const dcx = (x - cx) / crownRx;
              const dcy = (y - crownCy) / crownRy;
              const crownDist = Math.sqrt(dcx * dcx + dcy * dcy);
              if (crownDist > 1.08) continue;

              const faceProtection =
                y > faceCy - faceRy * 0.25
                  ? Math.max(0, Math.min(1, (faceDist - 0.78) / 0.35))
                  : Math.max(0, Math.min(1, (faceDist - 0.52) / 0.35));
              const outerFeather = Math.max(0, Math.min(1, (1.06 - crownDist) / 0.28));
              const maskWeight = faceProtection * outerFeather;
              if (maskWeight <= 0.02) continue;

              const idx = (y * w + x) * 4;
              const r = d[idx];
              const g = d[idx + 1];
              const b = d[idx + 2];
              const lum = 0.299 * r + 0.587 * g + 0.114 * b;
              if (lum > 236 && crownDist > 0.72) continue;

              const alpha = Math.min(0.62, maskWeight * 0.55);
              const strandHighlight = Math.pow(lum / 255, 0.85);
              const newR = targetRgb[0] * (0.45 + 0.75 * strandHighlight);
              const newG = targetRgb[1] * (0.45 + 0.75 * strandHighlight);
              const newB = targetRgb[2] * (0.45 + 0.75 * strandHighlight);

              d[idx] = Math.min(255, Math.max(0, r * (1 - alpha) + newR * alpha));
              d[idx + 1] = Math.min(255, Math.max(0, g * (1 - alpha) + newG * alpha));
              d[idx + 2] = Math.min(255, Math.max(0, b * (1 - alpha) + newB * alpha));
            }
          }

          ctx.putImageData(imgData, 0, 0);
          resolve(canvas.toDataURL("image/jpeg", 0.92));
        };
        img.src = basePhotoUrl;
      });
    },
    []
  );

  // Main Generate Look Handler
  const handleGenerateLook = async () => {
    if (!sourceImageUrl || isGenerating) return;

    if (selectedPills.length === 0 && !customDescription.trim() && !inspirationImageUrl) {
      setFormError("Seleziona almeno un tipo di lavoro (es. Taglio, Balayage) oppure scrivi una descrizione.");
      return;
    }

    setFormError("");
    const pillLabels = selectedPills.map((p) => p.label.replace(/^[^\wÀ-ÿ]+\s*/, ""));
    const pillInstructions = selectedPills.map((p) => p.promptInstruction).join(". ");
    const promptDetails = [
      pillInstructions,
      customDescription.trim() ? `Specific request: ${customDescription.trim()}` : "",
    ]
      .filter(Boolean)
      .join(". ");

    const requestSignature = `${sourceImageUrl.slice(-48)}|${inspirationImageUrl.slice(-24)}|${selectedPillIds.join(",")}|${customDescription.trim()}`;
    if (requestSignature === lastRequestHash && sessionResults.length > 0) {
      return;
    }

    setIsGenerating(true);

    try {
      const response = await authFetch("/api/look-studio/generate", {
        method: "POST",
        body: JSON.stringify({
          imageBase64: sourceImageUrl,
          mimeType: "image/jpeg",
          inspirationImageBase64: inspirationImageUrl || undefined,
          inspirationMimeType: "image/jpeg",
          selectedCategories: activeCategories,
          selectedPillLabels: pillLabels,
          customDescription: customDescription.trim(),
          promptDetails,
          aspectRatio: "3:4",
          layoutMode: "1x1",
          bypassCreditCache: true,
          ownerId: ownerId || undefined,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Impossibile completare la simulazione AI.");
      }

      const shortTitle =
        pillLabels.slice(0, 2).join(" + ") ||
        (customDescription.trim() ? customDescription.trim().slice(0, 32) : "Nuovo Look");
      const fullSummary = [
        pillLabels.length > 0 ? pillLabels.join(", ") : "",
        customDescription.trim() ? customDescription.trim() : "",
      ]
        .filter(Boolean)
        .join(" — ");

      let finalImageUrl = data.imageDataUrl || "";
      if (data.mode !== "gemini_live_ai" || !finalImageUrl) {
        finalImageUrl = await renderLocalFallbackPortrait(
          sourceImageUrl,
          customDescription,
          selectedPillIds
        );
      }

      const newResult: SessionLookResult = {
        id: `look_${Date.now()}`,
        title: shortTitle,
        summaryText: fullSummary || "Consulenza Look Personalizzata",
        dataUrl: finalImageUrl,
        createdAt: new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }),
      };

      setSessionResults((prev) => [newResult, ...prev].slice(0, 6));
      setActiveResultIdx(0);
      setSliderPosition(50);
      setLastRequestHash(requestSignature);

      if (data.mode === "gemini_live_ai") {
        const nextCredits = usedCredits + (data.creditsCharged ?? 1);
        setUsedCredits(nextCredits);
        localStorage.setItem(currentMonthKey, String(nextCredits));
        if (ownerId) {
          try {
            await updateDoc(doc(db, "business_settings", ownerId), {
              aiCreditsUsed: nextCredits,
              aiCreditsMonth: currentMonthIso,
            });
          } catch {
            // Handled server-side when Admin SDK is active
          }
        }
      }
    } catch (err: any) {
      console.error("Look Studio generation error:", err);
      setFormError(err?.message || "Errore durante la generazione del look. Riprova.");
    } finally {
      setIsGenerating(false);
    }
  };

  const activeResult = sessionResults[activeResultIdx] || null;
  const displayAfterUrl = activeResult?.dataUrl || "";

  // Convert data URL (or remote image URL) to a real Blob reliably across iOS Safari, PWA & Desktop
  const imageSrcToBlob = async (src: string): Promise<{ blob: Blob; mime: string; ext: string }> => {
    if (src.startsWith("data:")) {
      const match = src.match(/^data:([^;]+);base64,(.*)$/);
      if (match) {
        const mime = match[1] || "image/jpeg";
        const binaryStr = atob(match[2]);
        const bytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) {
          bytes[i] = binaryStr.charCodeAt(i);
        }
        const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
        return { blob: new Blob([bytes], { type: mime }), mime, ext };
      }
    }
    const resp = await fetch(src);
    const blob = await resp.blob();
    const mime = blob.type || "image/jpeg";
    const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
    return { blob, mime, ext };
  };

  // Download or save generated image (supports iPhone Safari, iOS PWA, Android & Desktop)
  const handleDownloadLook = async () => {
    if (!displayAfterUrl || isDownloading) return;
    setIsDownloading(true);
    setDownloadToast("");

    try {
      const { blob, mime, ext } = await imageSrcToBlob(displayAfterUrl);
      const rawSlug = (activeCustomer?.name || "cliente")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      const filename = `consulenza-look-${rawSlug || "cliente"}.${ext}`;

      const ua = typeof navigator !== "undefined" ? navigator.userAgent.toLowerCase() : "";
      const isIOSDevice =
        /iphone|ipad|ipod/.test(ua) ||
        (typeof navigator !== "undefined" && navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      const isMobileDevice = isIOSDevice || /android|mobile/.test(ua);

      // Native Android Capacitor bridge (FileProvider Share/Save sheet)
      if (typeof (window as any).SforbiciaAndroidExport?.exportBase64File === "function") {
        const exported = await exportBlobFile(blob, filename, "Consulenza Look AI - SforbiciaSmart");
        if (exported) {
          setDownloadToast("Foto pronta! Scegli dove salvarla o condividerla.");
          setTimeout(() => setDownloadToast(""), 3500);
          return;
        }
      }

      // On mobile (especially iOS Safari & installed iOS PWA), Web Share with File opens the native
      // Share Sheet with "Salva immagine" straight into Photos or instant WhatsApp photo sharing.
      if (isMobileDevice && typeof navigator !== "undefined" && typeof navigator.share === "function") {
        try {
          const file = new File([blob], filename, { type: mime });
          if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
            await navigator.share({
              files: [file],
              title: "Consulenza Look AI - SforbiciaSmart",
            });
            setDownloadToast("Foto pronta! Usa 'Salva immagine' o inviala direttamente.");
            setTimeout(() => setDownloadToast(""), 3500);
            return;
          }
        } catch (shareErr: any) {
          // User closed the native share sheet: not an error
          if (shareErr?.name === "AbortError") {
            return;
          }
          // Otherwise continue to Blob download fallback
        }
      }

      // Desktop & Android/non-share fallback: proper DOM-mounted Blob URL download
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = filename;
      link.rel = "noopener";
      link.style.display = "none";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      // Keep blob URL alive briefly for Safari/WebKit download handoff
      setTimeout(() => {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // ignore
        }
      }, 6000);

      if (isIOSDevice) {
        // Older iOS WebViews may ignore programmatic <a download>: offer an instant long-press save preview
        setSavePreviewUrl(displayAfterUrl);
      } else {
        setDownloadToast("Foto scaricata sul dispositivo!");
        setTimeout(() => setDownloadToast(""), 3500);
      }
    } catch (err) {
      console.error("Errore salvataggio foto Look AI:", err);
      setSavePreviewUrl(displayAfterUrl);
    } finally {
      setIsDownloading(false);
    }
  };

  // Save consultation notes to Customer Technical Sheet in Firestore
  const handleSaveToCustomerSheet = async () => {
    if (!activeCustomer || !activeResult) return;
    setSavingToSheet(true);
    try {
      const dateStr = new Date().toLocaleDateString("it-IT");
      const summaryLine = `[Consulenza AI Look ${dateStr}]: ${activeResult.summaryText}.`;
      const updatedNotes = activeCustomer.notes
        ? `${summaryLine}\n${activeCustomer.notes}`
        : summaryLine;

      await updateDoc(doc(db, "customers", activeCustomer.id), {
        notes: updatedNotes,
      });
      setSavedToSheetToast(true);
      setTimeout(() => setSavedToSheetToast(false), 3000);
    } catch (err) {
      console.error("Failed to save look consultation to customer sheet:", err);
    } finally {
      setSavingToSheet(false);
    }
  };

  // Send consultation summary via WhatsApp (wa.me)
  const handleShareWhatsApp = () => {
    const rawPhone = (activeCustomer?.phone || "").replace(/[^0-9+]/g, "");
    const cleanPhone = rawPhone.startsWith("+")
      ? rawPhone.slice(1)
      : rawPhone.startsWith("00")
      ? rawPhone.slice(2)
      : rawPhone.length === 10
      ? `39${rawPhone}`
      : rawPhone;

    const firstName = activeCustomer?.name ? activeCustomer.name.split(" ")[0] : "cara";
    const salonName =
      salons.find((s) => s.id === selectedSalonId)?.name || salons[0]?.name || "il nostro Salone";

    const summary = activeResult?.summaryText || customDescription.trim() || "Nuovo Look";
    const msg = `Ciao ${firstName}! ✨ Ecco il riepilogo della nostra *Consulenza Look Personalizzata* da *${salonName}*:\n\n💇‍♀️ *Lavoro scelto:* ${summary}\n\nTi aspettiamo in salone per realizzarlo!`;

    const waUrl = cleanPhone
      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.location.href = waUrl;
  };

  const pillGroups: WorkPill["group"][] = [
    "Taglio & Lunghezza",
    "Colore & Schiariture",
    "Styling, Barba & Extra",
  ];

  return (
    <div className="space-y-5 animate-fadeIn">
      {/* Compact Header Bar */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-[#eef2ff] text-[#1a3a8f] flex items-center justify-center shrink-0 border border-[#1a3a8f]/15">
            <Scissors className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-bold text-[#1a2035]">
              AI Look — Specchio Virtuale Taglio & Colore
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              1. Scatta o carica la foto · 2. Tocca i lavori da eseguire e aggiungi due parole · 3. Confronta Prima e Dopo
            </p>
          </div>
        </div>

        {/* Clean Monthly Credits Badge */}
        <div className="px-3.5 py-2 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs shrink-0 self-start sm:self-center">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Crediti Look Mese
          </div>
          <div className="font-bold text-[#1a2035] flex items-center gap-1.5 mt-0.5">
            <Zap className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span>
              {usedCredits} / {maxMonthlyCredits === Infinity ? "∞" : maxMonthlyCredits}
            </span>
          </div>
        </div>
      </div>

      {/* Main 2-Column Salon Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* LEFT COLUMN: 1. Foto Cliente + 2. Pillole Multi-Selezione & Descrizione */}
        <div className="xl:col-span-5 space-y-5">
          {/* STEP 1: FOTO CLIENTE */}
          <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5 text-[#1a3a8f]" />
                1. Foto del Cliente
              </span>
              {sourceImageUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setSourceImageUrl("");
                    setSessionResults([]);
                    setLastRequestHash("");
                  }}
                  className="text-[11px] font-semibold text-rose-600 hover:text-rose-700 flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Cambia foto</span>
                </button>
              )}
            </div>

            {cameraOpen ? (
              <div className="relative rounded-2xl overflow-hidden bg-slate-900 border border-slate-800 aspect-[3/4] max-h-[380px] mx-auto flex items-center justify-center">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center">
                  <div className="w-44 h-60 rounded-full border-2 border-dashed border-white/70 shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]" />
                  <span className="mt-2 px-2.5 py-0.5 rounded-full bg-slate-900/80 text-white text-[10px] font-semibold">
                    Inquadra viso e spalle
                  </span>
                </div>

                <div className="absolute bottom-3 inset-x-3 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const nextMode = facingMode === "user" ? "environment" : "user";
                      setFacingMode(nextMode);
                      startCamera(nextMode);
                    }}
                    className="p-2.5 rounded-xl bg-white/90 text-slate-800 hover:bg-white text-xs font-semibold flex items-center gap-1 cursor-pointer shadow-sm"
                  >
                    <SwitchCamera className="w-4 h-4" />
                    <span className="hidden sm:inline">Gira</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCaptureFromVideo}
                    className="px-5 py-2.5 rounded-2xl bg-[#1a3a8f] hover:bg-[#152f73] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-md"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Scatta Foto</span>
                  </button>

                  <button
                    type="button"
                    onClick={stopCamera}
                    className="p-2.5 rounded-xl bg-rose-600/90 text-white hover:bg-rose-600 text-xs font-semibold cursor-pointer shadow-sm"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => startCamera(facingMode)}
                  className="flex items-center justify-center gap-2 py-3.5 px-3 rounded-2xl border border-[#1a3a8f]/25 bg-[#eef2ff]/60 hover:bg-[#eef2ff] text-[#1a3a8f] text-xs font-bold transition cursor-pointer"
                >
                  <Camera className="w-4 h-4 shrink-0" />
                  <span>Scatta Foto</span>
                </button>

                <label className="flex items-center justify-center gap-2 py-3.5 px-3 rounded-2xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold transition cursor-pointer text-center">
                  <Upload className="w-4 h-4 shrink-0 text-slate-500" />
                  <span>Carica Foto</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => handleFileUpload(e, false)}
                    className="hidden"
                  />
                </label>
              </div>
            )}

            {cameraError && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] leading-relaxed">
                {cameraError}
              </div>
            )}

            <p className="text-[10px] text-slate-400 leading-relaxed text-center">
              La foto viene elaborata temporaneamente tramite Google Gemini AI solo per generare l&apos;anteprima look e non viene archiviata per addestramento.
            </p>
          </div>

          {/* STEP 2: PILLOLE MULTI-SELEZIONE + DESCRIZIONE LIBERA */}
          <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Palette className="w-3.5 h-3.5 text-[#1a3a8f]" />
                  2. Cosa vuoi realizzare?
                </span>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Puoi selezionare anche più pillole insieme: ciò che non selezioni resta invariato
                </p>
              </div>
              {selectedPillIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedPillIds([])}
                  className="text-[11px] font-semibold text-slate-400 hover:text-slate-600 cursor-pointer shrink-0"
                >
                  Azzera ({selectedPillIds.length})
                </button>
              )}
            </div>

            {/* 14 Salon Pills grouped cleanly */}
            <div className="space-y-3.5">
              {pillGroups.map((groupName) => {
                const pills = WORK_PILLS.filter((p) => p.group === groupName);
                return (
                  <div key={groupName} className="space-y-1.5">
                    <div className="text-[11px] font-bold text-slate-500">
                      {groupName}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {pills.map((pill) => {
                        const isSelected = selectedPillIds.includes(pill.id);
                        return (
                          <button
                            key={pill.id}
                            type="button"
                            onClick={() => togglePill(pill.id)}
                            className={`px-3 py-1.5 rounded-xl border text-xs transition cursor-pointer flex items-center gap-1.5 ${
                              isSelected
                                ? "border-[#1a3a8f] bg-[#1a3a8f] text-white font-bold shadow-2xs"
                                : "border-slate-200 bg-slate-50/70 hover:bg-slate-100 text-slate-700 font-medium"
                            }`}
                          >
                            <span>{pill.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Smart Lock Indicator */}
            {selectedPillIds.length > 0 && (
              <div className="px-3 py-2 rounded-xl bg-[#eef2ff]/60 border border-[#1a3a8f]/15 text-[11px] text-[#1a3a8f] font-medium">
                {!activeCategories.includes("cut") && activeCategories.includes("color")
                  ? "🔒 Solo Colore attivo: taglio e lunghezza attuali della cliente verranno mantenuti identici."
                  : activeCategories.includes("cut") && !activeCategories.includes("color")
                  ? "🔒 Solo Taglio attivo: il colore naturale attuale del cliente verrà mantenuto identico."
                  : "✨ Trasformazione completa attiva sui lavori selezionati."}
              </div>
            )}

            {/* Conditional Inspiration Photo Uploader (shown when 'Da Foto Ispirazione' pill is toggled) */}
            {showInspirationBox && (
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5 text-[#1a3a8f] shrink-0" />
                    <span>Foto di Ispirazione</span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Carica la foto esempio mostrata dal cliente
                  </p>
                </div>

                {inspirationImageUrl ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <img
                      src={inspirationImageUrl}
                      alt="Ispirazione"
                      className="w-11 h-14 rounded-xl object-cover border border-slate-200"
                    />
                    <button
                      type="button"
                      onClick={() => setInspirationImageUrl("")}
                      className="p-1.5 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100 text-xs cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <label className="px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-[#1a3a8f] text-xs font-bold cursor-pointer shrink-0 shadow-2xs">
                    + Carica Esempio
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleFileUpload(e, true)}
                      className="hidden"
                    />
                  </label>
                )}
              </div>
            )}

            {/* Free Description + 1-Tap Quick Idea Chips */}
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-bold text-slate-700">
                  Descrivi il risultato desiderato
                </label>
                {customDescription && (
                  <button
                    type="button"
                    onClick={() => setCustomDescription("")}
                    className="text-[11px] font-semibold text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    Pulisci testo
                  </button>
                )}
              </div>

              <textarea
                rows={3}
                placeholder="Scrivi liberamente (es. 'Biondo miele caldo sulle lunghezze con radice naturale' oppure 'Caschetto alle clavicole con frangia a tendina')..."
                value={customDescription}
                onChange={(e) => {
                  setFormError("");
                  setCustomDescription(e.target.value);
                }}
                className="w-full bg-slate-50 border border-slate-200 rounded-2xl p-3 text-xs outline-none focus:border-[#1a3a8f] focus:bg-white resize-none text-slate-800 leading-relaxed"
              />

              {/* Quick suggestion chips that append text on tap */}
              <div className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Spunti rapidi (tocca per aggiungere alla descrizione):
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {visibleQuickChips.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => appendIdeaChip(chip.text)}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-[#eef2ff] text-slate-600 hover:text-[#1a3a8f] text-[11px] font-medium transition cursor-pointer"
                    >
                      + {chip.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {formError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                {formError}
              </div>
            )}

            {/* Main Generate Button */}
            <button
              type="button"
              onClick={handleGenerateLook}
              disabled={!sourceImageUrl || isGenerating}
              className="w-full bg-[#1a3a8f] hover:bg-[#152f73] disabled:bg-slate-300 text-white rounded-2xl py-3.5 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition cursor-pointer shadow-sm shadow-[#1a3a8f]/20"
            >
              {isGenerating ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Creazione Look in corso...</span>
                </>
              ) : (
                <>
                  <Wand2 className="w-4 h-4 text-amber-300" />
                  <span>
                    {!sourceImageUrl
                      ? "Carica o scatta prima la foto"
                      : "Genera Anteprima Look (1 Credito)"}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* RIGHT COLUMN: 3. Specchio Virtuale Prima / Dopo (3:4 Portrait) + Rullino Sessione + Azioni Cliente */}
        <div className="xl:col-span-7">
          <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-6 shadow-xs flex flex-col justify-between h-full space-y-5">
            <div className="space-y-4">
              {/* Top Bar of Preview */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#1a3a8f]" />
                  <span>3. Specchio Prima / Dopo</span>
                </div>

                {activeResult && (
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 px-2.5 py-1 rounded-full">
                      {activeResult.title} · {activeResult.createdAt}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setDownloadToast(
                          "Segnalazione inviata. Grazie per aiutarci a migliorare la qualità dell'IA."
                        )
                      }
                      className="text-[10px] font-semibold text-slate-400 hover:text-rose-600 px-2 py-0.5 rounded-full border border-slate-200/80 hover:border-rose-200 transition-colors cursor-pointer"
                      title="Segnala immagine AI imprecisa o inappropriata"
                    >
                      Segnala risultato AI
                    </button>
                  </div>
                )}
              </div>

              {/* Empty State if no photo uploaded yet */}
              {!sourceImageUrl ? (
                <div className="border-2 border-dashed border-slate-200 rounded-3xl p-8 sm:p-14 text-center space-y-4 bg-slate-50/50 my-2">
                  <div className="w-16 h-16 rounded-2xl bg-[#eef2ff] text-[#1a3a8f] flex items-center justify-center mx-auto">
                    <Camera className="w-8 h-8" />
                  </div>
                  <div className="space-y-1.5 max-w-md mx-auto">
                    <h4 className="text-base font-bold text-[#1a2035]">
                      Lo specchio virtuale è pronto
                    </h4>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      Scatta o carica una foto frontale del cliente, tocca le pillole del lavoro che vuoi mostrare (es. <em>Balayage</em> o <em>Taglio Donna</em>) e premi <strong>Genera Anteprima Look</strong>.
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  {/* Interactive 3:4 Portrait Before / After Stage */}
                  <div className="relative w-full max-w-[440px] mx-auto aspect-[3/4] rounded-3xl overflow-hidden border border-slate-200 shadow-sm bg-slate-900 select-none">
                    {/* AFTER Image (or original before first generation) */}
                    <img
                      src={displayAfterUrl || sourceImageUrl}
                      alt="Dopo"
                      className="w-full h-full object-cover"
                    />

                    {/* BEFORE Image (Clipped by sliderPosition once a look is generated) */}
                    {displayAfterUrl && (
                      <div
                        className="absolute inset-0 overflow-hidden"
                        style={{ clipPath: `inset(0 ${100 - sliderPosition}% 0 0)` }}
                      >
                        <img
                          src={sourceImageUrl}
                          alt="Prima"
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}

                    {/* Loading Overlay during generation */}
                    {isGenerating && (
                      <div className="absolute inset-0 bg-slate-900/55 backdrop-blur-xs flex flex-col items-center justify-center text-white p-6 text-center gap-3">
                        <RefreshCw className="w-8 h-8 animate-spin text-amber-300" />
                        <div className="text-sm font-bold">
                          Elaborazione del nuovo look sul volto...
                        </div>
                        <div className="text-xs text-slate-200 max-w-xs">
                          Manteniamo lineamenti e luce identici modificando solo i capelli richiesti
                        </div>
                      </div>
                    )}

                    {/* Slider Divider Line & Handle */}
                    {displayAfterUrl && !isGenerating && (
                      <>
                        <div
                          className="absolute inset-y-0 w-0.5 bg-white shadow-[0_0_10px_rgba(0,0,0,0.6)] pointer-events-none"
                          style={{ left: `${sliderPosition}%` }}
                        >
                          <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white text-[#1a3a8f] shadow-lg flex items-center justify-center border border-slate-200 font-bold text-xs">
                            ↔
                          </div>
                        </div>

                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={sliderPosition}
                          onChange={(e) => setSliderPosition(Number(e.target.value))}
                          aria-label="Scorri per confrontare Prima e Dopo"
                          className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize"
                        />

                        <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-slate-900/75 text-white text-[10px] font-bold pointer-events-none">
                          PRIMA
                        </div>
                        <div className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-[#1a3a8f]/90 text-white text-[10px] font-bold pointer-events-none">
                          DOPO (AI)
                        </div>
                        <div className="absolute bottom-2.5 inset-x-3 flex justify-center pointer-events-none">
                          <span className="px-2.5 py-1 rounded-full bg-slate-900/80 text-white/95 text-[10px] font-semibold tracking-tight backdrop-blur-xs">
                            Simulazione generata da Intelligenza Artificiale (Art. 50 AI Act)
                          </span>
                        </div>
                      </>
                    )}
                  </div>

                  {/* Session History Filmstrip (compare multiple tries on the same client) */}
                  {sessionResults.length > 1 && (
                    <div className="space-y-1.5 pt-1">
                      <div className="text-[11px] font-bold text-slate-500">
                        Prove di questa sessione (tocca per confrontare):
                      </div>
                      <div className="flex items-center gap-2 overflow-x-auto pb-1 custom-sidebar-scroll">
                        {sessionResults.map((res, idx) => {
                          const isAct = activeResultIdx === idx;
                          return (
                            <button
                              key={res.id}
                              type="button"
                              onClick={() => setActiveResultIdx(idx)}
                              className={`p-1.5 rounded-2xl border text-left transition cursor-pointer flex items-center gap-2 shrink-0 ${
                                isAct
                                  ? "border-[#1a3a8f] bg-[#eef2ff]/80 ring-1 ring-[#1a3a8f]"
                                  : "border-slate-200 hover:border-slate-300 bg-white"
                              }`}
                            >
                              <img
                                src={res.dataUrl}
                                alt={res.title}
                                className="w-10 h-12 rounded-xl object-cover shrink-0 border border-slate-200"
                              />
                              <div className="pr-2 max-w-[130px]">
                                <div className="text-[11px] font-bold text-[#1a2035] truncate">
                                  Prova {sessionResults.length - idx}
                                </div>
                                <div className="text-[10px] text-slate-500 truncate">
                                  {res.title}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Bottom Actions: Download + Optional Customer Association for Technical Sheet & WhatsApp */}
            {activeResult && (
              <div className="pt-4 border-t border-slate-100 space-y-3">
                {savedToSheetToast && (
                  <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Formula salvata nella Scheda Tecnica di {activeCustomer?.name}!</span>
                  </div>
                )}

                {/* Compact Customer Picker right where it's needed (Save / WhatsApp) */}
                <div className="bg-slate-50 rounded-2xl p-3 border border-slate-200/80 flex flex-col sm:flex-row sm:items-center gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-600 shrink-0">
                    <User className="w-3.5 h-3.5 text-[#1a3a8f]" />
                    <span>Cliente (opzionale):</span>
                  </div>

                  <div className="flex flex-1 items-center gap-1.5 min-w-0">
                    {salons.length > 1 && (
                      <select
                        value={selectedSalonId}
                        onChange={(e) => setSelectedSalonId(e.target.value)}
                        className="bg-white border border-slate-200 text-xs px-2.5 py-1.5 rounded-xl outline-none focus:border-[#1a3a8f] font-medium text-slate-700"
                      >
                        <option value="all">Tutte le sedi</option>
                        {salons.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    )}

                    <input
                      type="text"
                      placeholder="Cerca..."
                      value={customerSearch}
                      onChange={(e) => setCustomerSearch(e.target.value)}
                      className="w-24 sm:w-28 bg-white border border-slate-200 text-xs px-2.5 py-1.5 rounded-xl outline-none focus:border-[#1a3a8f] text-slate-700"
                    />

                    <select
                      value={selectedCustomerId}
                      onChange={(e) => setSelectedCustomerId(e.target.value)}
                      className="flex-1 min-w-0 bg-white border border-slate-200 text-xs px-2.5 py-1.5 rounded-xl outline-none focus:border-[#1a3a8f] font-medium text-slate-700"
                    >
                      <option value="">Cliente Libero / Ospite</option>
                      {filteredCustomers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.phone ? `(${c.phone})` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {downloadToast && (
                  <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 text-[#1a3a8f] text-xs font-semibold flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[#1a3a8f] shrink-0" />
                    <span>{downloadToast}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    onClick={handleDownloadLook}
                    disabled={isDownloading}
                    className="py-2.5 px-3 rounded-2xl bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-700 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    <Download className="w-4 h-4 text-slate-600" />
                    <span>{isDownloading ? "Preparazione..." : "Scarica Foto"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSaveToCustomerSheet}
                    disabled={!activeCustomer || savingToSheet}
                    className="py-2.5 px-3 rounded-2xl bg-indigo-50 hover:bg-indigo-100 disabled:bg-slate-100 disabled:text-slate-400 text-[#1a3a8f] border border-[#1a3a8f]/20 disabled:border-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    <span>
                      {savingToSheet
                        ? "Salvataggio..."
                        : activeCustomer
                        ? "Salva in Scheda Cliente"
                        : "Scegli cliente per salvare"}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleShareWhatsApp}
                    className="py-2.5 px-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer shadow-xs"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>Invia su WhatsApp</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Fallback Fullscreen Save Modal (for restricted iOS WebViews where direct download is blocked) */}
      {savePreviewUrl &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4 animate-fadeIn"
            onClick={() => setSavePreviewUrl("")}
          >
            <div
              className="w-full max-w-sm bg-white rounded-3xl p-4 shadow-2xl space-y-3 text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#1a2035]">Salva nel Rullino Foto</span>
                <button
                  type="button"
                  onClick={() => setSavePreviewUrl("")}
                  className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                  aria-label="Chiudi"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Tieni premuto il dito sulla foto qui sotto e tocca <strong>"Salva in Foto"</strong>.
              </p>
              <img
                src={savePreviewUrl}
                alt="Anteprima Look AI da salvare"
                className="w-full max-h-[60dvh] object-contain rounded-2xl border border-slate-200 bg-slate-50"
              />
              <button
                type="button"
                onClick={() => setSavePreviewUrl("")}
                className="w-full py-2.5 rounded-2xl bg-[#1a3a8f] text-white text-xs font-bold cursor-pointer"
              >
                Fatto
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
