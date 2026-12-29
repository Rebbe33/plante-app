import { createClient } from '@supabase/supabase-js';
import { parsePlantnet } from '@/lib/identify';

export const runtime = 'nodejs';

const json = (body: unknown, status = 200) => Response.json(body, { status });

/**
 * POST /api/identifier : reçoit une photo, interroge Pl@ntNet avec la clé secrète du serveur.
 * Réservé aux personnes connectées (sinon n'importe qui pourrait épuiser le quota gratuit).
 */
export async function POST(req: Request) {
  const key = process.env.PLANTNET_API_KEY;
  if (!key) {
    return json({ error: "L'identification n'est pas encore activée : ajoute la variable PLANTNET_API_KEY dans Vercel." }, 503);
  }

  // 1. on vérifie que la personne est connectée
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!token || !url || !anon) return json({ error: 'Connecte-toi pour identifier une plante.' }, 401);
  const { data, error } = await createClient(url, anon).auth.getUser(token);
  if (error || !data.user) return json({ error: 'Session expirée : reconnecte-toi.' }, 401);

  // 2. la photo
  let image: FormDataEntryValue | null = null;
  try {
    image = (await req.formData()).get('image');
  } catch {
    return json({ error: 'Photo illisible.' }, 400);
  }
  if (!(image instanceof Blob) || image.size === 0) return json({ error: 'Aucune photo reçue.' }, 400);
  if (image.size > 4_000_000) return json({ error: 'Photo trop lourde.' }, 413);

  // 3. Pl@ntNet
  const out = new FormData();
  out.append('images', image, 'photo.jpg');
  out.append('organs', 'auto');
  let res: Response;
  try {
    res = await fetch(
      `https://my-api.plantnet.org/v2/identify/all?api-key=${encodeURIComponent(key)}&lang=fr&nb-results=5&include-related-images=true`,
      { method: 'POST', body: out }
    );
  } catch {
    return json({ error: 'Le service de reconnaissance est injoignable. Réessaie dans un moment.' }, 502);
  }

  if (res.status === 404) return json({ results: [] }); // « aucune espèce trouvée »
  if (res.status === 429) return json({ error: "Limite quotidienne de reconnaissances atteinte. Réessaie demain ou saisis l'espèce à la main." }, 429);
  if (res.status === 401 || res.status === 403) return json({ error: 'Clé Pl@ntNet refusée : vérifie PLANTNET_API_KEY dans Vercel.' }, 502);
  if (!res.ok) return json({ error: `Le service de reconnaissance a répondu une erreur (${res.status}).` }, 502);

  return json({ results: parsePlantnet(await res.json()) });
}
