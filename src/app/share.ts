/** Whether the system has a share sheet that takes this file. Browsers only allow some types. */
export function canShare(file: File): boolean {
  try {
    return !!navigator.canShare?.({ files: [file] });
  } catch {
    return false;
  }
}

export function saveFile(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  // Long enough for the browser to have read it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Call it from a click, or the browser refuses. What can't be shared after all is saved instead. */
export async function shareFile(file: File): Promise<'done' | 'saved'> {
  try {
    await navigator.share({ files: [file] });
  } catch (err) {
    // The player closed the sheet.
    if (err instanceof DOMException && err.name === 'AbortError') return 'done';
    saveFile(file);
    return 'saved';
  }
  return 'done';
}
