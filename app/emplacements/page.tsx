'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import OwnerTag from '@/components/OwnerTag';
import { useAccess } from '@/lib/partage';
import { SPOTS_HINT, deleteSpot, errMsg, isMissingSpots, loadAll, loadSpots, saveSpot } from '@/lib/api';
import type { SpotValues } from '@/lib/api';
import {
  AIR_OPTIONS,
  DISTANCE_OPTIONS,
  ORIENTATION_OPTIONS,
  TEMP_OPTIONS,
  LUX_GUIDE,
  lightEstimate,
  lightLabel,
  lightScore,
  spotSummary,
} from '@/lib/besoins';
import type { Plant, Spot } from '@/lib/types';

const EMPTY: SpotValues = {
  name: '',
  orientation: null,
  distance: 'proche',
  sheer: false,
  temp_winter: null,
  humidity: null,
  draft: false,
  radiator: false,
  notes: null,
  lux: null,
  lux_date: null,
};

export default function SpotsPage() {
  const { canEdit } = useAccess();
  const [spots, setSpots] = useState<Spot[] | null>(null);
  const [plants, setPlants] = useState<Plant[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<'new' | string | null>(null);
  const [form, setForm] = useState<SpotValues>(EMPTY);
  const [busy, setBusy] = useState(false);
  /** l'emplacement édité avait déjà une mesure : on doit pouvoir l'effacer même si la colonne est vide ensuite */
  const [hadLux, setHadLux] = useState(false);

  const load = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([loadSpots(), loadAll()]);
      setSpots(s);
      setPlants(p.plants);
      setError(null);
    } catch (e) {
      setError(isMissingSpots(e) ? SPOTS_HINT : errMsg(e));
      setSpots((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const plantsBySpot = useMemo(() => {
    const m = new Map<string, Plant[]>();
    for (const p of plants) {
      if (!p.spot_id) continue;
      m.set(p.spot_id, [...(m.get(p.spot_id) ?? []), p]);
    }
    return m;
  }, [plants]);

  function startNew() {
    setHadLux(false);
    setForm(EMPTY);
    setEditing('new');
  }

  function startEdit(s: Spot) {
    setForm({
      name: s.name,
      orientation: s.orientation,
      distance: s.distance,
      sheer: s.sheer,
      temp_winter: s.temp_winter,
      humidity: s.humidity,
      draft: s.draft,
      radiator: s.radiator,
      notes: s.notes,
      lux: s.lux ?? null,
      lux_date: s.lux_date ?? null,
    });
    setHadLux(s.lux != null);
    setEditing(s.id);
  }

  const set = <K extends keyof SpotValues>(k: K, v: SpotValues[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) {
      setError('Donne un nom à cet emplacement.');
      return;
    }
    setBusy(true);
    try {
      // Les champs de mesure ne sont envoyés que s'ils servent : le formulaire marche aussi avant plantes_lux.sql
      const { lux, lux_date, ...base } = form;
      const luxFields = lux != null || hadLux ? { lux: lux ?? null, lux_date: lux != null ? lux_date : null } : {};
      await saveSpot(
        {
          ...base,
          ...luxFields,
          name: form.name.trim(),
          notes: form.notes?.trim() || null,
          distance: form.orientation === 'aucune' ? null : form.distance,
        },
        editing && editing !== 'new' ? editing : undefined
      );
      setEditing(null);
      await load();
    } catch (err) {
      setError(isMissingSpots(err) ? SPOTS_HINT : errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(s: Spot) {
    const n = plantsBySpot.get(s.id)?.length ?? 0;
    const msg = n
      ? `Supprimer « ${s.name} » ? Les ${n} plante(s) qui y sont resteront, mais sans emplacement.`
      : `Supprimer « ${s.name} » ?`;
    if (!confirm(msg)) return;
    setBusy(true);
    try {
      await deleteSpot(s.id);
      await load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  const liveLight = lightScore(form);
  const liveEstimate = lightEstimate(form);
  const luxMonth = form.lux_date ? Number(form.lux_date.slice(5, 7)) : null;
  const measuredInWinter = luxMonth !== null && (luxMonth >= 11 || luxMonth <= 3);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Mes emplacements 📍</h1>
          <p className="sub">Décris tes pièces une fois : l&apos;appli juge où chaque plante est le mieux.</p>
        </div>
        {editing === null && (
          <button className="btn primary sm" onClick={startNew}>
            + Ajouter
          </button>
        )}
      </div>

      {error && <div className="error">{error}</div>}

      {editing !== null && (
        <form className="card" onSubmit={submit}>
          <h2>{editing === 'new' ? 'Nouvel emplacement' : "Modifier l'emplacement"}</h2>
          <label className="field">
            Nom *
            <input
              type="text"
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="Salon, fenêtre sud"
            />
          </label>

          <div className="q-title">Lumière</div>
          <label className="field">
            Orientation de la fenêtre
            <select value={form.orientation ?? ''} onChange={(e) => set('orientation', e.target.value || null)}>
              <option value="">— Je ne sais pas —</option>
              {ORIENTATION_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          {form.orientation && form.orientation !== 'aucune' && (
            <>
              <label className="field">
                Distance de la fenêtre
                <select value={form.distance ?? 'proche'} onChange={(e) => set('distance', e.target.value)}>
                  {DISTANCE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="check-line">
                <input type="checkbox" checked={form.sheer} onChange={(e) => set('sheer', e.target.checked)} />
                Voilage ou rideau fin devant la fenêtre
              </label>
            </>
          )}
          <p className="small muted" style={{ marginTop: 6 }}>
            {form.lux != null && liveLight !== null ? (
              <>
                Lumière retenue : <strong>{lightLabel(liveLight)}</strong> (ta mesure
                {liveEstimate !== null ? `, l'estimation par les paramètres donnait « ${lightLabel(liveEstimate)} »` : ''}).
              </>
            ) : liveLight !== null ? (
              <>
                Lumière estimée : <strong>{lightLabel(liveLight)}</strong>.
              </>
            ) : (
              "Place-toi face à la fenêtre pour trouver l'orientation : en France, le soleil de midi est plein sud."
            )}
          </p>

          <label className="field">
            Mesure au luxmètre <span className="muted">(facultatif, en lux)</span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              step={50}
              value={form.lux ?? ''}
              placeholder="ex. 1200"
              onChange={(e) => {
                const v = e.target.value === '' ? null : Math.max(0, Math.round(Number(e.target.value)));
                setForm((f) => ({
                  ...f,
                  lux: v !== null && Number.isFinite(v) ? v : null,
                  lux_date: v !== null ? new Date().toLocaleDateString('sv-SE') : null,
                }));
              }}
            />
          </label>
          {form.lux != null && form.lux_date && (
            <p className="small muted" style={{ marginTop: 0 }}>
              Mesure du {new Date(form.lux_date + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}.
              {measuredInWinter && ' Faite en hiver : la lumière sera plus forte au printemps et en été, pense à la refaire.'}{' '}
              <button type="button" className="linklike" onClick={() => setForm((f) => ({ ...f, lux: null, lux_date: null }))}>
                Effacer la mesure
              </button>
            </p>
          )}
          <details className="small">
            <summary className="muted" style={{ cursor: 'pointer' }}>Comment mesurer ?</summary>
            <ul style={{ margin: '6px 0', paddingLeft: 18 }}>
              <li>Installe une application de luxmètre (gratuite sur téléphone).</li>
              <li>Pose le téléphone à l&apos;endroit exact de la plante, écran vers le haut ou face à la fenêtre (le capteur est près de la caméra avant).</li>
              <li>Mesure vers midi, par une journée ordinaire, et note la valeur une fois qu'elle se stabilise.</li>
              <li>Sur iPhone, ces applis passent par l&apos;appareil photo : c&apos;est moins précis que sur Android, qui a un vrai capteur.</li>
            </ul>
            <div className="muted">Repères :</div>
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              {LUX_GUIDE.map((g) => (
                <li key={g.label}>
                  <strong>{g.label}</strong> : {g.range}
                </li>
              ))}
            </ul>
          </details>

          <div className="q-title">Climat</div>
          <div className="grid2">
            <label className="field">
              Température en hiver
              <select value={form.temp_winter ?? ''} onChange={(e) => set('temp_winter', e.target.value || null)}>
                <option value="">—</option>
                {TEMP_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Air
              <select value={form.humidity ?? ''} onChange={(e) => set('humidity', e.target.value || null)}>
                <option value="">—</option>
                {AIR_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="check-line">
            <input type="checkbox" checked={form.radiator} onChange={(e) => set('radiator', e.target.checked)} />
            Près d&apos;un radiateur ou d&apos;une source de chaleur
          </label>
          <label className="check-line">
            <input type="checkbox" checked={form.draft} onChange={(e) => set('draft', e.target.checked)} />
            Courants d&apos;air (porte ou fenêtre souvent ouverte)
          </label>

          <label className="field" style={{ marginTop: 12 }}>
            Notes
            <textarea
              value={form.notes ?? ''}
              onChange={(e) => set('notes', e.target.value)}
              style={{ minHeight: 56 }}
              placeholder="Étagère haute, rebord de fenêtre…"
            />
          </label>

          <div className="btn-row">
            <button className="btn primary" disabled={busy}>
              Enregistrer
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => setEditing(null)}>
              Annuler
            </button>
          </div>
        </form>
      )}

      {!spots && !error && <p className="muted">Chargement…</p>}

      {spots && spots.length === 0 && editing === null && !error && (
        <div className="empty">
          <span className="big">📍</span>
          Aucun emplacement pour l&apos;instant.
          <div style={{ marginTop: 12 }}>
            <button className="btn primary" onClick={startNew}>
              Créer mon premier emplacement
            </button>
          </div>
        </div>
      )}

      {spots?.map((s) => {
        const list = plantsBySpot.get(s.id) ?? [];
        return (
          <div className="card" key={s.id}>
            <div className="page-head" style={{ marginBottom: 4 }}>
              <div>
                <h2 style={{ marginBottom: 2 }}>{s.name} <OwnerTag userId={s.user_id} /></h2>
                <div className="small muted">{spotSummary(s)}</div>
              </div>
              {canEdit(s.user_id) && (
              <div className="btn-row">
                <button className="btn sm" disabled={busy} onClick={() => startEdit(s)}>
                  Modifier
                </button>
                <button className="btn sm danger" disabled={busy} onClick={() => remove(s)}>
                  Supprimer
                </button>
              </div>
              )}
            </div>
            {s.notes && <div className="small">{s.notes}</div>}
            <div className="small" style={{ marginTop: 8 }}>
              {list.length === 0 ? (
                <span className="muted">Aucune plante ici.</span>
              ) : (
                <>
                  <span className="muted">{list.length} plante{list.length > 1 ? 's' : ''} :</span>{' '}
                  {list.map((p, i) => (
                    <span key={p.id}>
                      <Link href={`/plantes/${p.id}`} className="linklike">
                        {p.name}
                      </Link>
                      {i < list.length - 1 ? ', ' : ''}
                    </span>
                  ))}
                </>
              )}
            </div>
          </div>
        );
      })}
    </>
  );
}
