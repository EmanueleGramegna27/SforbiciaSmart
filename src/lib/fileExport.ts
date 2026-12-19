import { detectIsMobileApp } from "./platform";

interface AndroidExportBridgeApi {
  exportBase64File?: (
    base64Data: string,
    fileName: string,
    mimeType: string,
    title: string
  ) => boolean;
}

function getAndroidExportBridge(): AndroidExportBridgeApi | null {
  if (typeof window === "undefined") return null;
  const bridge = (window as any).SforbiciaAndroidExport as AndroidExportBridgeApi | undefined;
  return bridge && typeof bridge.exportBase64File === "function" ? bridge : null;
}

function blobToBase64DataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Impossibile convertire il file per l'esportazione."));
      }
    };
    reader.onerror = () => reject(reader.error || new Error("Errore lettura file."));
    reader.readAsDataURL(blob);
  });
}

/**
 * Exports a Blob as a downloadable file on Desktop/Web browsers,
 * uses the native Android FileProvider bridge (`SforbiciaAndroidExport`) on Android Capacitor,
 * and seamlessly uses the native OS Share Sheet (`navigator.share({ files })`) on iOS Capacitor.
 */
export async function exportBlobFile(
  blob: Blob,
  fileName: string,
  title?: string
): Promise<boolean> {
  const safeName = fileName.replace(/[\\/:*?"<>|]+/g, "_");
  const isNative = detectIsMobileApp();
  const mimeType = blob.type || "application/octet-stream";

  // 1) Native Android Capacitor bridge (FileProvider + Android Share/Save sheet)
  const androidBridge = getAndroidExportBridge();
  if (isNative && androidBridge?.exportBase64File) {
    try {
      const dataUrl = await blobToBase64DataUrl(blob);
      const handled = androidBridge.exportBase64File(
        dataUrl,
        safeName,
        mimeType,
        title || safeName
      );
      if (handled) {
        return true;
      }
    } catch (err) {
      console.warn("[FileExport] Android native bridge fallback:", err);
    }
  }

  // 2) Native iOS / mobile Web Share API with files
  if (
    isNative &&
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof File !== "undefined"
  ) {
    try {
      const file = new File([blob], safeName, {
        type: mimeType,
      });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: title || safeName,
          files: [file],
        });
        return true;
      }
    } catch (err: any) {
      // User cancelled share sheet -> treat as handled cleanly
      if (err?.name === "AbortError") {
        return true;
      }
      console.warn("[FileExport] Native share fallback to blob download:", err);
    }
  }

  // 3) Standard Web / Desktop download fallback
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = safeName;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}

/**
 * Exports a Data URL (e.g. QR Code PNG or generated image) safely across Web, iOS, and Android.
 */
export async function exportDataUrlFile(
  dataUrl: string,
  fileName: string,
  title?: string
): Promise<boolean> {
  const safeName = fileName.replace(/[\\/:*?"<>|]+/g, "_");
  const isNative = detectIsMobileApp();
  const mimeMatch = dataUrl.match(/^data:([^;]+);base64,/i);
  const mimeType = mimeMatch?.[1] || "image/png";

  const androidBridge = getAndroidExportBridge();
  if (isNative && androidBridge?.exportBase64File) {
    try {
      const handled = androidBridge.exportBase64File(
        dataUrl,
        safeName,
        mimeType,
        title || safeName
      );
      if (handled) {
        return true;
      }
    } catch (err) {
      console.warn("[FileExport] Android dataUrl bridge fallback:", err);
    }
  }

  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return exportBlobFile(blob, safeName, title);
}

/**
 * Mobile/Web-safe wrapper around SheetJS workbook export.
 */
export async function exportWorkbookFile(
  XLSX: any,
  workbook: any,
  fileName: string
): Promise<boolean> {
  const isNative = detectIsMobileApp();
  if (!isNative) {
    XLSX.writeFile(workbook, fileName);
    return true;
  }
  const wbout = XLSX.write(workbook, { bookType: "xlsx", type: "array" });
  const blob = new Blob([wbout], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  return exportBlobFile(blob, fileName, "Esportazione SforbiciaSmart");
}

/**
 * Mobile/Web-safe wrapper around jsPDF export.
 */
export async function exportPdfFile(
  pdfDoc: any,
  fileName: string
): Promise<boolean> {
  const isNative = detectIsMobileApp();
  if (!isNative) {
    pdfDoc.save(fileName);
    return true;
  }
  const blob = pdfDoc.output("blob");
  return exportBlobFile(blob, fileName, "Documento PDF SforbiciaSmart");
}
