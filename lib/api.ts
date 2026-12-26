/**
 * Réduit une photo avant envoi (côté long ≤ max px, JPEG).
 *
 * Pensé pour les téléphones : une photo de 12 à 50 Mpx décodée en entier peut dépasser la mémoire disponible
 * du navigateur (« mémoire insuffisante »). Pour les gros fichiers, le navigateur décode donc directement
 * à taille réduite (createImageBitmap + resizeWidth) au lieu de charger l'image complète.
 */
export async function resizeImage(file: Blob, max = 1600, quality = 0.82): Promise<Blob> {
  let src: CanvasImageSource | null = null;
  let w = 0;
  let h = 0;
  let cleanup = () => {};

  // 1. Décodage réduit directement (gros fichiers)
  if (file.size > 1_500_000 && typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file, { resizeWidth: max, resizeQuality: 'medium' });
      src = bmp;
      w = bmp.width;
      h = bmp.height;
      cleanup = () => bmp.close();
    } catch {
      src = null;
    }
  }

  // 2. Repli : décodage classique (petits fichiers, ou navigateur sans resizeWidth)
  if (!src) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      src = img;
      w = img.naturalWidth;
      h = img.naturalHeight;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const scale = Math.min(1, max / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    cleanup();
    throw new Error("Impossible de préparer la photo (navigateur trop limité). Essaie avec une photo plus petite.");
  }
  ctx.drawImage(src, 0, 0, cw, ch);
  cleanup();

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  canvas.width = 0; // libère la mémoire du canvas tout de suite
  canvas.height = 0;
  if (!blob) throw new Error('Impossible de préparer la photo. Essaie avec une photo plus petite.');
  return blob;
}
