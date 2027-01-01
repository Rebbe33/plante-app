'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CARE_TYPES } from '@/lib/care';
import { db, BUCKET, photoUrl } from '@/lib/supabase';
import { errMsg, loadSpots } from '@/lib/api';
import { POT_DRAINAGES, POT_MATERIALS, spotSummary } from '@/lib/besoins';
import { resizeImage } from '@/lib/image';
import { useAuth } from '@/lib/auth';
import { identifyPlant } from '@/lib/identify';
import type { IdentResult } from '@/lib/identify';
import { CATEGORIES, categorySuggestion, findSuggestion, guessCategory, norm } from '@/lib/species';
import type { Suggestion } from '@/lib/species';
import { searchPlants } from '@/lib/wiki';
import type { WikiResult } from '@/lib/wiki';
import type { Plant, Spot, Task, Wish } from '@/lib/types';

const wishName = (w: Pick<Wish, 'genus' | 'name'>) =>
  w.name.toLowerCase() === w.genus.toLowerCase() ? w.genus : `${w.genus} ${w.name}`;

type CareState = { active: boolean; summer: string; winter: string; last: string };

function initialCares(tasks: Task[] | undefined): Record<string, CareState> {
  const out: Record<string, CareState> = {};
  for (const c of CARE_TYPES) {
    const t = tasks?.find((x) => x.care_type === c.code);
    if (t) {
      out[c.code] = {
        active: t.active,
        summer: String(t.freq_summer),
        winter: t.freq_winter === null ? '' : String(t.freq_winter),
        last: t.last_done ?? '',
      };
    } else {
      out[c.code] = {
        // en édition, un soin sans ligne existante reste décoché ; en création on suit les défauts
        active: tasks ? false : c.defaultActive,
        summer: String(c.freqSummer),
        winter: c.freqWinter === null ? '' : String(c.freqWinter),
        last: '',
      };
    }
  }
  return out;
}

export default function PlantForm({
  plant,
  tasks,
  initial,
  wishId,
}: {
  plant?: Plant;
  tasks?: Task[];
  /** préremplissage (ex. depuis la liste de souhaits) */
  initial?: { name?: string; species?: string };
  /** souhait à marquer comme acquis après la création */
  wishId?: string;
}) {
  const router = useRouter();
  const isNew = !plant;
  const [name, setName] = useState(plant?.name ?? initial?.name ?? '');
  const [species, setSpecies] = useState(plant?.species ?? initial?.species ?? '');
  const [room, setRoom] = useState(plant?.room ?? '');
  const [exposure, setExposure] = useState(plant?.exposure ?? '');
  const [notes, setNotes] = useState(plant?.notes ?? '');
  const [purchase, setPurchase] = useState(plant?.purchase_date ?? '');
  const [spotId, setSpotId] = useState(plant?.spot_id ?? '');
  const [potMaterial, setPotMaterial] = useState(plant?.pot_material ?? '');
  const [potDrainage, setPotDrainage] = useState(plant?.pot_drainage ?? '');
  const { session } = useAuth();
  const [allSpots, setSpots] = useState<Spot[]>([]);
  // seulement les emplacements de celui à qui appartient la plante (moi, pour une nouvelle plante)
  const ownerId = plant?.user_id ?? session?.user.id;
  const spots = useMemo(() => allSpots.filter((s) => !s.user_id || !ownerId || s.user_id === ownerId), [allSpots, ownerId]);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(photoUrl(plant?.photo_path));
  const [cares, setCares] = useState<Record<string, CareState>>(() => initialCares(tasks));
  // --- Rattachement à la liste de souhaits ---
  const [wishes, setWishes] = useState<Wish[]>([]);
  const [linkedWish, setLinkedWish] = useState<string | null>(wishId ?? null);
  const [thumbs, setThumbs] = useState<Record<string, string | null>>({});
  const [photoBusy, setPhotoBusy] = useState(false);

  // --- Reconnaissance par photo ---
  const [identifying, setIdentifying] = useState(false);
  const [identResults, setIdentResults] = useState<IdentResult[] | null>(null);
  const [identError, setIdentError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // --- Programme de soins automatique ---
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [category, setCategory] = useState('');
  // true dès que tu modifies toi-même un soin : on n'écrase plus rien automatiquement
  const touched = useRef(false);
  const exposureTouched = useRef(!!plant?.exposure);

  // Emplacements enregistrés (liste vide tant que supabase/plantes_emplacements.sql n'a pas été lancé)
  useEffect(() => {
    loadSpots()
      .then(setSpots)
      .catch(() => setSpots([]));
  }, []);

  // --- Recherche en ligne (Wikipédia) ---
  const [results, setResults] = useState<WikiResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const [picked, setPicked] = useState<WikiResult | null>(null);

  useEffect(() => {
    const q = species.trim();
    if (!showResults || q.length < 3 || picked?.title === q) {
      setResults([]);
      setSearching(false);
      return;
    }
    const ctrl = new AbortController();
    setSearching(true);
    const timer = setTimeout(() => {
      searchPlants(q, ctrl.signal)
        .then((r) => {
          setResults(r);
          setSearchErr(false);
          setSearching(false);
        })
        .catch((e) => {
          if (e?.name === 'AbortError') return;
          setSearchErr(true);
          setSearching(false);
        });
    }, 350);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [species, showResults, picked]);

  function pick(r: WikiResult) {
    setPicked(r);
    setSpecies(r.title);
    setResults([]);
    setShowResults(false);
    touched.current = false;
    setCategory('');
  }

  function setCare(code: string, patch: Partial<CareState>) {
    touched.current = true;
    setCares((prev) => ({ ...prev, [code]: { ...prev[code], ...patch } }));
  }

  /** Applique un programme conseillé (garde les dates de dernier soin déjà saisies). */
  function applyProfile(s: Suggestion, force = false) {
    setSuggestion(s);
    setCares((prev) => {
      const next: Record<string, CareState> = {};
      for (const c of CARE_TYPES) {
        const rule = s.profile.cares[c.code];
        const cur = prev[c.code];
        if (!rule) {
          next[c.code] = cur;
          continue;
        }
        next[c.code] = {
          active: rule.active,
          summer: rule.active ? String(rule.summer) : cur.summer,
          winter: rule.active ? (rule.winter === null ? '' : String(rule.winter)) : cur.winter,
          last: cur.last,
        };
      }
      return next;
    });
    if (force || !exposureTouched.current) {
      if (!exposureTouched.current || force) setExposure(s.profile.exposure);
    }
    touched.current = false;
  }

  // Détection automatique à la saisie du nom / de l'espèce (création uniquement, tant que rien n'est modifié à la main)
  useEffect(() => {
    if (!isNew || touched.current || category) return;
    // 1) ma base de plantes courantes, 2) à défaut, un type déduit de la description Wikipédia
    let found = findSuggestion(species, name);
    if (!found && picked && picked.title === species.trim()) {
      const g = guessCategory(picked.title, picked.extract);
      if (g) found = { ...g, title: `${picked.title} · ${g.profile.label}` };
    }
    if (found) {
      if (suggestion?.title !== found.title) applyProfile(found);
    } else if (suggestion) {
      setSuggestion(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, species, isNew, category, picked]);

  function onCategory(code: string) {
    setCategory(code);
    const s = categorySuggestion(code);
    if (s) applyProfile(s, true);
  }

  function reapply() {
    const s = (category ? categorySuggestion(category) : null) ?? findSuggestion(species, name);
    if (s) applyProfile(s, true);
  }

  // Souhaits non encore acquis (création uniquement ; vide si la table n'existe pas)
  useEffect(() => {
    if (!isNew) return;
    db()
      .from('plantes_wishlist')
      .select('*')
      .eq('owned', false)
      .limit(5000)
      .then(({ data, error }) => {
        if (!error) setWishes((data ?? []) as Wish[]);
      });
  }, [isNew]);

  /** Souhaits du même genre que ce qui est saisi / reconnu, les plus proches d'abord. */
  const wishCands = useMemo(() => {
    if (!isNew || wishes.length === 0) return [];
    const text = norm(`${species} ${name}`);
    if (text.trim().length < 3) return [];
    const tokens = text.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
    const out: { w: Wish; score: number }[] = [];
    for (const w of wishes) {
      if (!text.includes(norm(w.genus))) continue;
      const rest = w.name.toLowerCase() === w.genus.toLowerCase() ? [] : norm(w.name).split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
      const hits = rest.filter((t) => tokens.includes(t)).length;
      const exact = norm(wishName(w)) === text.trim() || norm(wishName(w)) === norm(species).trim();
      out.push({ w, score: (exact ? 100 : 0) + hits * 10 + (rest.length === 0 ? 1 : 0) });
    }
    return out.sort((a, b) => b.score - a.score || a.w.name.localeCompare(b.w.name, 'fr')).slice(0, 8).map((x) => x.w);
  }, [isNew, wishes, species, name]);

  // Photos d'exemple (Wikipédia) pour reconnaître la bonne variété parmi les candidats
  useEffect(() => {
    const todo = wishCands.filter((w) => !(w.id in thumbs));
    if (todo.length === 0) return;
    const ctrl = new AbortController();
    (async () => {
      for (const w of todo) {
        try {
          const r = await searchPlants(wishName(w), ctrl.signal);
          const t = r.find((x) => x.thumb)?.thumb ?? null;
          if (!ctrl.signal.aborted) setThumbs((prev) => ({ ...prev, [w.id]: t }));
        } catch {
          if (ctrl.signal.aborted) return;
          setThumbs((prev) => ({ ...prev, [w.id]: null }));
        }
      }
    })();
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wishCands]);

  function chooseWish(w: Wish) {
    setLinkedWish(w.id);
    setSpecies(wishName(w)); // l'espèce exacte du souhait remplace l'espèce plus générale reconnue
    if (!name.trim()) setName(wishName(w));
    setPicked(null);
    setShowResults(false);
    setResults([]);
    touched.current = false;
    setCategory('');
  }

  /** Photo → espèces probables (Pl@ntNet). La photo sert aussi de photo de la plante si elle n'en a pas encore. */
  async function onIdentify(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setIdentifying(true);
    setIdentError(null);
    setIdentResults(null);
    try {
      const small = await resizeImage(f, 1280);
      const { data } = await db().auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Session expirée : reconnecte-toi.');
      setIdentResults(await identifyPlant(small, token));
      if (!file && !preview) onFile(new File([small], 'photo.jpg', { type: 'image/jpeg' }));
    } catch (err) {
      setIdentError(errMsg(err));
    } finally {
      setIdentifying(false);
    }
  }

  function chooseIdent(r: IdentResult) {
    setSpecies(r.scientific);
    if (!name.trim()) setName(r.common ? r.common.charAt(0).toUpperCase() + r.common.slice(1) : r.scientific);
    setPicked(null);
    setShowResults(false);
    setResults([]);
    setIdentResults(null);
    touched.current = false; // le programme de soins se recalcule avec la nouvelle espèce
    setCategory('');
  }

  /** Photo choisie : réduite tout de suite (téléphones : évite la saturation mémoire). */
  async function onPhotoPick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setPhotoBusy(true);
    setError(null);
    try {
      const small = await resizeImage(f);
      onFile(new File([small], 'photo.jpg', { type: 'image/jpeg' }));
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setPhotoBusy(false);
    }
  }

  function onFile(f: File | null) {
    setFile(f);
    if (f) setPreview(URL.createObjectURL(f));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError('Donne un nom à ta plante.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // Champs ajoutés par plantes_emplacements.sql : envoyés seulement s'ils servent, pour que le formulaire
      // fonctionne aussi avant que le script soit lancé.
      const extra: Record<string, string | null> = {};
      if (spotId || plant?.spot_id) extra.spot_id = spotId || null;
      if (potMaterial || plant?.pot_material) extra.pot_material = potMaterial || null;
      if (potDrainage || plant?.pot_drainage) extra.pot_drainage = potDrainage || null;

      const fields = {
        name: name.trim(),
        species: species.trim() || null,
        room: room.trim() || null,
        exposure: exposure || null,
        notes: notes.trim() || null,
        purchase_date: purchase || null,
        ...extra,
      };

      let id = plant?.id;
      if (id) {
        const { error } = await db().from('plantes_plants').update(fields).eq('id', id);
        if (error) throw error;
      } else {
        const { data, error } = await db().from('plantes_plants').insert(fields).select('id').single();
        if (error) throw error;
        id = data.id as string;
      }

      if (linkedWish && !plant && id) {
        // lie le souhait à la plante créée ; sans gravité si ça échoue
        await db().from('plantes_wishlist').update({ owned: true, plant_id: id }).eq('id', linkedWish);
      }

      if (file && id) {
        const blob = await resizeImage(file);
        const path = `${id}/${Date.now()}.jpg`;
        const up = await db().storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg' });
        if (up.error) throw up.error;
        const upd = await db().from('plantes_plants').update({ photo_path: path }).eq('id', id);
        if (upd.error) throw upd.error;
        if (plant?.photo_path) await db().storage.from(BUCKET).remove([plant.photo_path]);
      }

      const rows = CARE_TYPES.map((c) => {
        const s = cares[c.code];
        const summer = parseInt(s.summer, 10);
        return {
          plant_id: id,
          care_type: c.code,
          freq_summer: Number.isFinite(summer) && summer >= 0 ? summer : c.freqSummer,
          freq_winter: s.winter.trim() === '' ? null : Math.max(0, parseInt(s.winter, 10) || 0),
          last_done: s.last || null,
          active: s.active,
        };
      });
      const { error: tErr } = await db().from('plantes_tasks').upsert(rows, { onConflict: 'plant_id,care_type' });
      if (tErr) throw tErr;

      router.push(`/plantes/${id}`);
    } catch (err) {
      setError(errMsg(err));
      setSaving(false);
    }
  }

  const canSuggest = !!suggestion || !!category || !!findSuggestion(species, name);

  return (
    <form onSubmit={submit}>
      {error && <div className="error">{error}</div>}

      <div className="card">
        <h2>Infos</h2>
        <div className="identify">
          <label className={`btn sm${identifying ? ' disabled' : ''}`}>
            {identifying ? 'Reconnaissance…' : '📷 Identifier avec une photo'}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              style={{ display: 'none' }}
              disabled={identifying}
              onChange={onIdentify}
            />
          </label>
          <span className="small muted">Une feuille ou la plante entière, bien nette, seule dans le cadre.</span>
          {identError && <div className="error">{identError}</div>}
          {identResults && identResults.length === 0 && (
            <div className="result-msg small">Aucune espèce reconnue : essaie une autre photo, ou saisis l&apos;espèce à la main.</div>
          )}
          {identResults && identResults.length > 0 && (
            <div className="results" style={{ position: 'static' }}>
              {identResults.map((r) => (
                <button type="button" className="result" key={r.scientific} onClick={() => chooseIdent(r)}>
                  <span className="grow">
                    <strong>{r.scientific}</strong>
                    <span className="small muted result-extract">
                      {[r.common, r.family].filter(Boolean).join(' · ') || 'Nom courant inconnu'}
                    </span>
                    {r.images.length > 0 && (
                      <span className="examples">
                        {r.images.map((u) => (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img key={u} src={u} alt={`Exemple : ${r.scientific}`} loading="lazy" />
                        ))}
                      </span>
                    )}
                  </span>
                  <span className={`badge ${r.score >= 0.5 ? '' : 'soon'}`}>{Math.round(r.score * 100)} %</span>
                </button>
              ))}
              <div className="result-msg small">
                Compare avec les photos d&apos;exemple : la reconnaissance donne souvent la bonne espèce mais pas la variété exacte. Un score bas veut dire que l&apos;appli hésite. Reconnaissance : Pl@ntNet ·{' '}
                <button type="button" className="linklike" onClick={() => setIdentResults(null)}>
                  Fermer
                </button>
              </div>
            </div>
          )}
        </div>
        {isNew && wishCands.length > 0 && (
          <div className="wishlink">
            <div className="q-title" style={{ marginTop: 0 }}>
              💚 Dans ta liste de souhaits ?
            </div>
            <p className="small muted" style={{ marginTop: 0 }}>
              {linkedWish
                ? "Rattachée : elle sera retirée de ta liste « à trouver » à l'enregistrement."
                : "Choisis la bonne variété : elle sera rattachée à ton souhait et retirée de la liste « à trouver »."}
            </p>
            {wishCands.map((w) => (
              <div className={`wish-cand${linkedWish === w.id ? ' on' : ''}`} key={w.id}>
                {thumbs[w.id] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={thumbs[w.id] ?? ''} alt={`Exemple : ${wishName(w)}`} />
                ) : (
                  <div className="ph">🌿</div>
                )}
                <div className="grow">
                  <strong>{wishName(w)}</strong>
                  {thumbs[w.id] === undefined && <div className="small muted">Photo d&apos;exemple…</div>}
                </div>
                {linkedWish === w.id ? (
                  <button type="button" className="btn sm" onClick={() => setLinkedWish(null)}>
                    ✓ Retirer le lien
                  </button>
                ) : (
                  <button type="button" className="btn sm primary" onClick={() => chooseWish(w)}>
                    C&apos;est elle
                  </button>
                )}
              </div>
            ))}
            {!linkedWish && <p className="small muted" style={{ marginBottom: 0 }}>Aucune ne correspond ? Ignore cette liste, rien ne sera rattaché.</p>}
          </div>
        )}
        <label className="field">
          Nom *
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ma grosse Monstera" />
        </label>
        <div className="field">
          <label htmlFor="plantes-species-input">Espèce (recherche en ligne)</label>
          <input
            id="plantes-species-input"
            type="text"
            autoComplete="off"
            value={species}
            onChange={(e) => {
              setSpecies(e.target.value);
              setShowResults(true);
            }}
            onFocus={() => setShowResults(true)}
            placeholder="Tape au moins 3 lettres : monstera, pothos…"
          />
          {showResults && species.trim().length >= 3 && (searching || results.length > 0 || searchErr) && (
            <div className="results">
              {searching && <div className="result-msg">Recherche…</div>}
              {searchErr && <div className="result-msg">Recherche indisponible, tu peux saisir l&apos;espèce à la main.</div>}
              {results.map((r) => (
                <button type="button" className="result" key={r.title} onClick={() => pick(r)}>
                  {r.thumb ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={r.thumb} alt="" className="thumb" />
                  ) : (
                    <div className="thumb">🌿</div>
                  )}
                  <span className="grow">
                    <strong>{r.title}</strong>
                    <span className="small muted result-extract">{r.extract}</span>
                  </span>
                </button>
              ))}
              {!searching && (
                <div className="result-msg small">
                  Source : Wikipédia ·{' '}
                  <button type="button" className="linklike" onClick={() => setShowResults(false)}>
                    Fermer
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="grid2">
          <label className="field">
            Pièce
            <input type="text" value={room} onChange={(e) => setRoom(e.target.value)} placeholder="Salon" list="plantes-rooms" />
            <datalist id="plantes-rooms">
              {['Salon', 'Cuisine', 'Chambre', 'Salle de bain', 'Bureau', 'Entrée', 'Terrasse'].map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
          </label>
          <label className="field">
            Exposition
            <select
              value={exposure}
              onChange={(e) => {
                exposureTouched.current = true;
                setExposure(e.target.value);
              }}
            >
              <option value="">—</option>
              <option>Plein soleil</option>
              <option>Lumineux</option>
              <option>Mi-ombre</option>
              <option>Ombre</option>
            </select>
          </label>
        </div>
        <label className="field">
          Date d&apos;achat
          <input type="date" value={purchase} onChange={(e) => setPurchase(e.target.value)} />
        </label>

        <div className="q-title">Emplacement et pot</div>
        <label className="field">
          Emplacement
          <select value={spotId} onChange={(e) => setSpotId(e.target.value)}>
            <option value="">— Aucun —</option>
            {spots.map((sp) => (
              <option key={sp.id} value={sp.id}>
                {sp.name}
              </option>
            ))}
          </select>
        </label>
        <p className="small muted" style={{ marginTop: -4 }}>
          {spots.find((sp) => sp.id === spotId)
            ? spotSummary(spots.find((sp) => sp.id === spotId) as Spot)
            : 'Décris la lumière, la température et l\'air de tes pièces pour que l\'appli juge si la plante est bien placée.'}{' '}
          <Link href="/emplacements" className="linklike">
            Gérer mes emplacements
          </Link>
        </p>
        <div className="grid2">
          <label className="field">
            Pot
            <select value={potMaterial} onChange={(e) => setPotMaterial(e.target.value)}>
              <option value="">—</option>
              {POT_MATERIALS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Drainage
            <select value={potDrainage} onChange={(e) => setPotDrainage(e.target.value)}>
              <option value="">—</option>
              {POT_DRAINAGES.map((d) => (
                <option key={d.value} value={d.value}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="field">
          Notes
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Arrosage par le bas, aime l'humidité…" />
        </label>
        <div className="field">
          Photo
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {preview && <img src={preview} alt="" className="thumb lg" style={{ height: 160, margin: '6px 0 8px', objectFit: 'cover' }} />}
          <div className="btn-row">
            <label className={`btn sm${photoBusy ? ' disabled' : ''}`}>
              📷 Prendre une photo
              <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }} disabled={photoBusy} onChange={onPhotoPick} />
            </label>
            <label className={`btn sm${photoBusy ? ' disabled' : ''}`}>
              🖼️ Choisir dans la galerie
              <input type="file" accept="image/*" style={{ display: 'none' }} disabled={photoBusy} onChange={onPhotoPick} />
            </label>
          </div>
          {photoBusy && <span className="small muted">Préparation de la photo…</span>}
        </div>
      </div>

      <div className="card">
        <h2>Soins</h2>

        {suggestion ? (
          <div className="suggest">
            <div>
              <strong>✨ Programme conseillé : {suggestion.title}</strong>
              <div className="small">{suggestion.profile.tip}</div>
            </div>
            <button type="button" className="btn sm" onClick={reapply}>
              Réappliquer
            </button>
          </div>
        ) : (
          isNew && (
            <p className="sub">
              Tape l&apos;espèce ci-dessus et le programme se remplit tout seul, ou choisis un type de plante :
            </p>
          )
        )}

        <label className="field">
          Type de plante (programme automatique)
          <select value={category} onChange={(e) => onCategory(e.target.value)}>
            <option value="">{suggestion && !category ? 'Détecté automatiquement' : '— Choisir —'}</option>
            {Object.entries(CATEGORIES).map(([code, p]) => (
              <option key={code} value={code}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        {!isNew && canSuggest && !suggestion && (
          <div style={{ marginBottom: 12 }}>
            <button type="button" className="btn sm" onClick={reapply}>
              ✨ Appliquer le programme conseillé
            </button>
          </div>
        )}

        <p className="sub">
          Fréquences en jours. Hiver (nov. à mars) : laisse vide pour garder la fréquence d&apos;été, ou mets 0 pour
          mettre le soin en pause. Tu peux tout ajuster.
        </p>
        {CARE_TYPES.map((c) => {
          const s = cares[c.code];
          return (
            <div key={c.code} className={`care-block ${s.active ? '' : 'off'}`}>
              <label className="care-title">
                <input type="checkbox" checked={s.active} onChange={(e) => setCare(c.code, { active: e.target.checked })} />
                {c.emoji} {c.label}
              </label>
              {s.active && (
                <div className="grid3">
                  <label className="field">
                    Été
                    <input type="number" min={0} inputMode="numeric" value={s.summer} onChange={(e) => setCare(c.code, { summer: e.target.value })} />
                  </label>
                  <label className="field">
                    Hiver
                    <input type="number" min={0} inputMode="numeric" value={s.winter} placeholder="= été" onChange={(e) => setCare(c.code, { winter: e.target.value })} />
                  </label>
                  <label className="field">
                    Dernier soin
                    <input type="date" value={s.last} onChange={(e) => setCare(c.code, { last: e.target.value })} />
                  </label>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="btn-row">
        <button type="submit" className="btn primary" disabled={saving}>
          {saving ? 'Enregistrement…' : plant ? 'Enregistrer' : 'Ajouter la plante'}
        </button>
        <button type="button" className="btn" disabled={saving} onClick={() => router.back()}>
          Annuler
        </button>
      </div>
    </form>
  );
}
