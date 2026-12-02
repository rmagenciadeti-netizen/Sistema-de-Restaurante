import { downloadFile, fetchBlob } from '../../lib/api';

// The PDF actions of a contract all work on the SAME stored file the API serves (never a second rendering), so what is shown, printed and saved is one document.

// Opens the file in a hidden frame and calls the browser's print dialog; falls back to a new tab (the browser's own viewer has a print button).
export async function printPdf(path: string): Promise<void> {
  const { blob } = await fetchBlob(path);
  const url = URL.createObjectURL(blob);
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true'); frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  const cleanup = () => { frame.remove(); URL.revokeObjectURL(url); };
  frame.onload = () => {
    try { frame.contentWindow?.focus(); frame.contentWindow?.print(); setTimeout(cleanup, 120_000); }
    catch { window.open(url, '_blank', 'noopener'); setTimeout(cleanup, 120_000); }
  };
  frame.src = url;
  document.body.appendChild(frame);
}

export async function downloadPdf(path: string, fallbackName: string): Promise<void> { await downloadFile(path, fallbackName); }

type SavePicker = (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<{ createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }> }>;

// "Salvar PDF": lets the user choose the folder and name where supported (File System Access API); elsewhere it saves like a download.
export async function savePdfAs(path: string, fallbackName: string): Promise<'picked' | 'downloaded' | 'cancelled'> {
  const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  if (!picker) { await downloadFile(path, fallbackName); return 'downloaded'; }
  const { blob, filename } = await fetchBlob(path);
  try {
    const handle = await picker({ suggestedName: filename ?? fallbackName, types: [{ description: 'Documento PDF', accept: { 'application/pdf': ['.pdf'] } }] });
    const writable = await handle.createWritable(); await writable.write(blob); await writable.close();
    return 'picked';
  } catch (error) { if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled'; throw error; }
}

// Blob URL for the in-page viewer; the caller revokes it when the viewer closes.
export async function pdfObjectUrl(path: string): Promise<string> { return URL.createObjectURL((await fetchBlob(path)).blob); }

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const area = document.createElement('textarea'); area.value = text; area.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(area); area.select();
    try { return document.execCommand('copy'); } finally { area.remove(); }
  }
}
