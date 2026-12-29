/** Identification d'une plante par photo (Pl@ntNet, appelé via /api/identifier pour garder la clé secrète). */

export type IdentResult = {
  /** nom scientifique, sans auteur : « Monstera deliciosa » */
  scientific: string;
  /** nom courant en français si Pl@ntNet en connaît un */
  common: string | null;
  family: string | null;
  /** 0 à 1 */
  score: number;
  /** photos d'exemple de cette espèce (adresses), pour comparer avec ta plante */
  images: string[];
};

type PlantnetSpecies = {
  scientificNameWithoutAuthor?: string;
  scientificName?: string;
  commonNames?: string[];
  family?: { scientificNameWithoutAuthor?: string; scientificName?: string };
};

type PlantnetImage = { url?: { o?: string; m?: string; s?: string } };

/** Réduit la réponse brute de Pl@ntNet à ce dont l'appli a besoin. */
export function parsePlantnet(json: unknown): IdentResult[] {
  const results =
    (json as { results?: { score?: number; species?: PlantnetSpecies; images?: PlantnetImage[] }[] } | null)?.results ?? [];
  const out: IdentResult[] = [];
  for (const r of results) {
    const sp = r.species;
    const scientific = sp?.scientificNameWithoutAuthor ?? sp?.scientificName;
    if (!scientific) continue;
    out.push({
      scientific,
      common: sp?.commonNames?.[0] ?? null,
      family: sp?.family?.scientificNameWithoutAuthor ?? sp?.family?.scientificName ?? null,
      score: typeof r.score === 'number' ? r.score : 0,
      images: (r.images ?? [])
        .map((i) => i.url?.m ?? i.url?.s ?? i.url?.o)
        .filter((u): u is string => !!u && u.startsWith('https://'))
        .slice(0, 3),
    });
  }
  return out.slice(0, 5);
}

/** Envoie la photo (déjà réduite) au serveur de l'appli ; renvoie les espèces probables. */
export async function identifyPlant(photo: Blob, token: string): Promise<IdentResult[]> {
  const form = new FormData();
  form.append('image', photo, 'photo.jpg');
  const res = await fetch('/api/identifier', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
  const data = (await res.json().catch(() => ({}))) as { results?: IdentResult[]; error?: string };
  if (!res.ok) throw new Error(data.error ?? `Erreur ${res.status}`);
  return data.results ?? [];
}
