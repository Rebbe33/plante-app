import { db, BUCKET } from './supabase';
import { EMPTY_SUIVI } from './suivi';
import type { Suivi } from './suivi';
import { careInfo, today } from './care';
import { describeChange, planChange } from './diagnostic';
import type { Action, Kind } from './diagnostic';
import type { Log, Plant, Spot, Task } from './types';

export async function loadAll(includeArchived = false): Promise<{ plants: Plant[]; tasks: Task[] }> {
  let q = db().from('plantes_plants').select('*').order('name');
  if (!includeArchived) q = q.eq('archived', false);
  const [p, t] = await Promise.all([q, db().from('plantes_tasks').select('*').eq('active', true)]);
  if (p.error) throw p.error;
  if (t.error) throw t.error;
  const plants = (p.data ?? []) as Plant[];
  const ids = new Set(plants.map((x) => x.id));
  const tasks = ((t.data ?? []) as Task[]).filter((x) => ids.has(x.plant_id));
  return { plants, tasks };
}

/** Marque un ou plusieurs soins comme faits aujourd'hui. */
export async function markDone(tasks: Task[]): Promise<void> {
  if (tasks.length === 0) return;
  const day = today();
  const logs = tasks.map((t) => ({ plant_id: t.plant_id, care_type: t.care_type, done_on: day }));
  const ins = await db().from('plantes_logs').insert(logs);
  if (ins.error) throw ins.error;
  const upd = await db()
    .from('plantes_tasks')
    .update({ last_done: day })
    .in('id', tasks.map((t) => t.id));
  if (upd.error) throw upd.error;
}

/** Enregistre un bilan santé (et repousse l'échéance du soin "bilan" si elle existe). */
export async function addBilan(
  plantId: string,
  health: number,
  note: string,
  soil: string | null,
  symptoms: string[],
  photoPath: string | null = null
): Promise<void> {
  const day = today();
  const ins = await db()
    .from('plantes_logs')
    .insert({
      plant_id: plantId,
      care_type: 'bilan',
      done_on: day,
      health,
      note: note.trim() || null,
      soil,
      symptoms: symptoms.length ? symptoms : null,
      ...(photoPath ? { photo_path: photoPath } : {}),
    });
  if (ins.error) {
    if (photoPath) {
      await db().storage.from(BUCKET).remove([photoPath]); // pas de photo orpheline
      if (/photo_path/.test(ins.error.message)) {
        throw new Error(
          "La base n'est pas à jour pour les photos : lance supabase/plantes_suivi.sql dans le SQL Editor de Supabase, puis réessaie."
        );
      }
    }
    if (/symptoms|soil/.test(ins.error.message)) {
      throw new Error(
        "La base n'est pas à jour : lance supabase/plantes_bilan.sql dans le SQL Editor de Supabase, puis réessaie."
      );
    }
    throw ins.error;
  }
  const upd = await db()
    .from('plantes_tasks')
    .update({ last_done: day })
    .eq('plant_id', plantId)
    .eq('care_type', 'bilan');
  if (upd.error) throw upd.error;

  // La photo du bilan devient la photo de la plante. Sans gravité si ça échoue : le bilan est déjà enregistré.
  if (photoPath) {
    try {
      const cur = await db().from('plantes_plants').select('photo_path').eq('id', plantId).single();
      const old = (cur.data?.photo_path as string | null | undefined) ?? null;
      const set = await db().from('plantes_plants').update({ photo_path: photoPath }).eq('id', plantId);
      if (!set.error && old && old !== photoPath) {
        // l'ancienne photo n'est supprimée que si elle n'appartient pas à un bilan (sinon elle sert à la comparaison)
        const used = await db().from('plantes_logs').select('id').eq('photo_path', old).limit(1);
        if (!used.error && (used.data ?? []).length === 0) await db().storage.from(BUCKET).remove([old]);
      }
    } catch {
      /* ignoré */
    }
  }
}

/**
 * Applique les ajustements d'un conseil au programme de la plante.
 * Relit les tâches juste avant (pour partir des fréquences à jour) et garde une trace dans l'historique.
 * `cond` : facteurs de conditions à mémoriser sur la plante (ajustements liés à l'emplacement et au pot).
 */
export async function applyActions(
  plantId: string,
  actions: Action[],
  reason: string,
  kind: Kind | null = null,
  cond: { care: string; value: number }[] = []
): Promise<void> {
  const cur = await db().from('plantes_tasks').select('*').eq('plant_id', plantId);
  if (cur.error) throw cur.error;
  const tasks = (cur.data ?? []) as Task[];

  const rows: Array<{
    plant_id: string;
    care_type: string;
    freq_summer: number;
    freq_winter: number | null;
    last_done: string | null;
    active: boolean;
  }> = [];
  const logs: Array<{ plant_id: string; care_type: string; done_on: string; note: string }> = [];

  for (const act of actions) {
    const task = tasks.find((t) => t.care_type === act.care);
    const ch = planChange(act, task, new Date(), kind);
    if (!ch) continue;
    const def = careInfo(act.care);
    const row = {
      plant_id: plantId,
      care_type: act.care,
      freq_summer: task?.freq_summer ?? def.freqSummer,
      freq_winter: task ? task.freq_winter : def.freqWinter,
      last_done: task?.last_done ?? null,
      active: true,
    };
    if (ch.type === 'freq') {
      row[ch.field] = ch.to;
    } else if (ch.type === 'freq_all') {
      if (ch.summer !== null) row.freq_summer = ch.summer;
      if (ch.winter !== null) row.freq_winter = ch.winter;
    } else {
      row.last_done = null; // à faire dès maintenant
    }
    rows.push(row);
    logs.push({ plant_id: plantId, care_type: 'ajustement', done_on: today(), note: `${describeChange(ch)} — ${reason}` });
  }

  if (rows.length > 0) {
    const up = await db().from('plantes_tasks').upsert(rows, { onConflict: 'plant_id,care_type' });
    if (up.error) throw up.error;
    const ins = await db().from('plantes_logs').insert(logs);
    if (ins.error) throw ins.error;
  }

  // On mémorise les facteurs même si une borne a empêché le changement : le conseil ne reviendra pas en boucle
  if (cond.length > 0) {
    const p = await db().from('plantes_plants').select('cond_factors').eq('id', plantId).single();
    if (p.error) throw p.error;
    const merged: Record<string, number> = { ...((p.data?.cond_factors as Record<string, number> | null) ?? {}) };
    for (const c of cond) merged[c.care] = c.value;
    const upd = await db().from('plantes_plants').update({ cond_factors: merged }).eq('id', plantId);
    if (upd.error) throw upd.error;
  }
}

// ---------- Emplacements ----------

export type SpotValues = Omit<Spot, 'id' | 'created_at' | 'lux' | 'lux_date'> & { lux?: number | null; lux_date?: string | null };

export async function loadSpots(): Promise<Spot[]> {
  const { data, error } = await db().from('plantes_spots').select('*').order('name');
  if (error) throw error;
  return (data ?? []) as Spot[];
}

export async function saveSpot(values: SpotValues, id?: string): Promise<void> {
  const q = id
    ? db().from('plantes_spots').update(values).eq('id', id)
    : db().from('plantes_spots').insert(values);
  const { error } = await q;
  if (error) {
    if (/lux/.test(error.message)) {
      throw new Error("La base n'est pas à jour pour la mesure de lumière : lance supabase/plantes_lux.sql dans le SQL Editor de Supabase, puis réessaie.");
    }
    throw error;
  }
}

export async function deleteSpot(id: string): Promise<void> {
  const { error } = await db().from('plantes_spots').delete().eq('id', id);
  if (error) throw error;
}

/** Déplace une plante vers un emplacement (null = aucun) et garde une trace dans l'historique. */
export async function moveToSpot(plant: Plant, to: Spot | null, spots: Spot[]): Promise<void> {
  const { error } = await db().from('plantes_plants').update({ spot_id: to ? to.id : null }).eq('id', plant.id);
  if (error) throw error;
  if (to) {
    const from = spots.find((s) => s.id === plant.spot_id);
    const ins = await db().from('plantes_logs').insert({
      plant_id: plant.id,
      care_type: 'ajustement',
      done_on: today(),
      note: `📍 Déplacée : ${from ? from.name : 'sans emplacement'} → ${to.name}`,
    });
    if (ins.error) throw ins.error;
  }
}

export function isMissingSpots(e: unknown): boolean {
  return /plantes_spots|spot_id|cond_factors|pot_material|pot_drainage/.test(errMsg(e));
}

export const SPOTS_HINT =
  "Les emplacements ne sont pas encore activés : lance supabase/plantes_emplacements.sql dans le SQL Editor de Supabase.";

/** Envoie la photo d'un bilan (déjà réduite par resizeImage) ; renvoie son chemin dans le bucket. */
export async function uploadBilanPhoto(plantId: string, blob: Blob): Promise<string> {
  const path = `${plantId}/bilan-${Date.now()}.jpg`;
  const up = await db().storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg' });
  if (up.error) throw up.error;
  return path;
}

/**
 * Ce qu'il faut savoir du passé pour faire un bilan : dernier bilan, ajustements depuis, photos.
 * Les erreurs (colonne photo pas encore créée…) sont absorbées : le bilan marche sans ces extras.
 */
export async function loadSuivi(plantId: string): Promise<Suivi> {
  const lastQ = await db()
    .from('plantes_logs')
    .select('*')
    .eq('plant_id', plantId)
    .eq('care_type', 'bilan')
    .not('health', 'is', null)
    .order('done_on', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(1);
  const last = lastQ.error ? null : ((lastQ.data?.[0] as Log | undefined) ?? null);

  let adjustments: Log[] = [];
  if (last) {
    const adjQ = await db()
      .from('plantes_logs')
      .select('*')
      .eq('plant_id', plantId)
      .eq('care_type', 'ajustement')
      .gte('done_on', last.done_on)
      .order('done_on', { ascending: false })
      .order('created_at', { ascending: false });
    if (!adjQ.error) adjustments = (adjQ.data ?? []) as Log[];
  }

  const photos = await loadBilanPhotos(plantId);
  return { ...EMPTY_SUIVI, last, adjustments, photos };
}

/** Bilans avec photo, du plus récent au plus ancien (liste vide si la colonne n'existe pas encore). */
export async function loadBilanPhotos(plantId: string): Promise<Log[]> {
  const q = await db()
    .from('plantes_logs')
    .select('*')
    .eq('plant_id', plantId)
    .eq('care_type', 'bilan')
    .not('photo_path', 'is', null)
    .order('done_on', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(100);
  return q.error ? [] : ((q.data ?? []) as Log[]);
}

export async function loadPlant(id: string): Promise<{ plant: Plant; tasks: Task[]; logs: Log[] }> {
  const [p, t, l] = await Promise.all([
    db().from('plantes_plants').select('*').eq('id', id).single(),
    db().from('plantes_tasks').select('*').eq('plant_id', id),
    db()
      .from('plantes_logs')
      .select('*')
      .eq('plant_id', id)
      .order('done_on', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(30),
  ]);
  if (p.error) throw p.error;
  if (t.error) throw t.error;
  if (l.error) throw l.error;
  return { plant: p.data as Plant, tasks: (t.data ?? []) as Task[], logs: (l.data ?? []) as Log[] };
}

export async function deletePlant(plant: Plant): Promise<void> {
  const set = new Set((await loadBilanPhotos(plant.id)).map((l) => l.photo_path).filter((x): x is string => !!x));
  if (plant.photo_path) set.add(plant.photo_path); // la photo de la plante peut être celle d'un bilan
  if (set.size > 0) await db().storage.from(BUCKET).remove([...set]);
  const { error } = await db().from('plantes_plants').delete().eq('id', plant.id);
  if (error) throw error;
}

export async function setArchived(id: string, archived: boolean): Promise<void> {
  const { error } = await db().from('plantes_plants').update({ archived }).eq('id', id);
  if (error) throw error;
}

export function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
  return String(e);
}
