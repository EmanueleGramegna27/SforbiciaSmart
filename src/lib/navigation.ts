/**
 * Safely opens an external URL in a new tab using a transient anchor element
 * with `rel="noopener noreferrer"` (avoiding `window.open`, reverse tabnabbing,
 * and unsafe URL schemes like `javascript:` or `data:`).
 * Returns `true` if the navigation was triggered cleanly.
 */
export function openExternalUrl(url: string): boolean {
  if (!url || typeof url !== "string") return false;
  try {
    const trimmed = url.trim();
    if (!trimmed) return false;
    const parsed = new URL(trimmed, typeof window !== "undefined" ? window.location.origin : "https://sforbiciasmart.app");
    if (!["https:", "http:", "mailto:", "tel:"].includes(parsed.protocol)) {
      console.warn("[Navigation] Blocked disallowed URL scheme:", parsed.protocol);
      return false;
    }
    const anchor = document.createElement("a");
    anchor.href = parsed.href;
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
    }
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    return true;
  } catch (err) {
    console.error("[Navigation] Failed to open external URL:", err);
    return false;
  }
}
