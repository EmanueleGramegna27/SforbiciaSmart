import { detectIsMobileApp } from "./platform";

/**
 * Exports a Blob as a downloadable file on Desktop/Web browsers,
 * and seamlessly uses the native OS Share Sheet (`navigator.share({ files })`)
 * on iOS/Android mobile containers where silent `<a download>` is often blocked.
 */
export async function exportBlobFile(
  blob: Blob,
  fileName: string,
  title?: string
): Promise<boolean> {
  const safeName = fileName.replace(/[\\/:*?"<>|]+/g, "_");
  const isNative = detectIsMobileApp();

  if (
    isNative &&
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof File !== "undefined"
  ) {
    try {
      const file = new File([blob], safeName, {
        type: blob.type || "application/octet-stream",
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

  // Standard Web / Desktop download fallback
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
