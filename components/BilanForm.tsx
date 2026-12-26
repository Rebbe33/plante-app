'use client';

import { useEffect, useMemo, useState } from 'react';
import AdviceCard from '@/components/AdviceCard';
import { addBilan, applyActions, errMsg, loadSuivi, uploadBilanPhoto } from '@/lib/api';
import { evaluateSpot, needsFor } from '@/lib/besoins';
import { resizeImage } from '@/lib/image';
import { HEALTH } from '@/lib/care';
import { SOILS, SYMPTOM_GROUPS, buildAdvice, plantKind, symptomLabel } from '@/lib/diagnostic';
import type { Advice, Soil } from '@/lib/diagnostic';
import { CATEGORIES } from '@/lib/species';
import { photoUrl } from '@/lib/supabase';
import { EMPTY_SUIVI, POSITIVES, TRENDS, daysSince, mergeAdvice, resolveSymptoms, trackedSymptoms, withPositives } from '@/lib/suivi';
import type { Suivi, Trend } from '@/lib/suivi';
import type { Plant, Spot, Task } from '@/lib/types';

/** Date d'une photo de plante, lue dans son nom de fichier (`<id>/<timestamp>.jpg`). */
function dateFromPath(path: string | null | undefined): string | null {
  const m = path?.match(/(\d{13})\.jpg$/);
  return m ? new Date(Number(m[1])).toISOString().slice(0, 10) : null;
}

function shortDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
}

/**
 * Questionnaire de bilan + conseils qui en découlent.
 * Utilisé sur la fiche plante et sur l'écran « Aujourd'hui ».
 * - suivi des symptômes déjà notés au bilan précédent (disparu / mieux / pareil / pire)
 * - photo facultative pour comparer l'évolution
 * - onChanged : appelé après chaque écriture (bilan enregistré, ajustement appliqué)
 * - onClose   : si fourni, un bouton « Fermer » apparaît (sous le formulaire et sous les conseils)
 */
export default function BilanForm({
  plant,
  tasks,
  spots,
  onChanged,
  onClose,
}: {
  plant: Plant;
  tasks: Task[];
  spots: Spot[];
  onChanged?: () => Promise<void> | void;
  onClose?: () => void;
}) {
  const [health, setHealth] = useState<number | null>(null);
  const [soil, setSoil] = useState<Soil | null>(null);
  const [symptoms, setSymptoms] = useState<string[]>([]);
  const [positives, setPositives] = useState<string[]>([]);
  const [zoom, setZoom] = useState<'ref' | 'new' | null>(null);
  const [note, setNote] = useState('');
  const [advice, setAdvice] = useState<Advice[] | null>(null);
  const [applied, setApplied] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // passé de la plante : dernier bilan, ajustements depuis, photos
  const [suivi, setSuivi] = useState<Suivi>(EMPTY_SUIVI);
  const [tracked, setTracked] = useState<Record<string, Trend>>({});
  // photo du bilan en cours
  const [file, setFile] = useState<Blob | null>(null); // photo déjà réduite
  const [photoBusy, setPhotoBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);

  const kind = useMemo(() => plantKind(plant.species, plant.name), [plant.species, plant.name]);

  useEffect(() => {
    let alive = true;
    loadSuivi(plant.id)
      .then((s) => {
        if (!alive) return;
        setSuivi(s);
        // par défaut : « pareil », pour ne pas avoir à re-noter ce qui n'a pas changé
        setTracked(Object.fromEntries(trackedSymptoms(s).map((c) => [c, 'same' as Trend])));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [plant.id]);

  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const trackedCodes = useMemo(() => trackedSymptoms(suivi), [suivi]);
  const lastAdjust = suivi.adjustments[0] ?? null;
  // photo de référence : la dernière photo de bilan, sinon la photo actuelle de la plante
  const ref = suivi.photos[0]?.photo_path
    ? { path: suivi.photos[0].photo_path, date: suivi.photos[0].done_on }
    : plant.photo_path
      ? { path: plant.photo_path, date: dateFromPath(plant.photo_path) }
      : null;

  const toggle = (code: string) =>
    setSymptoms((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));
  const togglePositive = (code: string) =>
    setPositives((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));

  /** Réduit la photo dès qu'elle est choisie : on ne garde jamais l'originale en mémoire. */
  async function onPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setPhotoBusy(true);
    setError(null);
    try {
      setFile(await resizeImage(f));
    } catch (err) {
      setFile(null);
      setError(errMsg(err));
    } finally {
      setPhotoBusy(false);
    }
  }

  async function save() {
    if (health === null) return;
    setBusy(true);
    setError(null);
    try {
      const spot = spots.find((x) => x.id === plant.spot_id) ?? null;
      const placement = spot
        ? { spotName: spot.name, issues: evaluateSpot(needsFor(plant.species, plant.name), spot).issues }
        : null;
      const r = resolveSymptoms({ ticked: symptoms, tracked, suivi });
      const list = withPositives(
        mergeAdvice(buildAdvice({ health, soil, symptoms: r.forAdvice, kind, tasks, placement }), r.cards),
        positives
      );
      const photoPath = file ? await uploadBilanPhoto(plant.id, file) : null;
      await addBilan(plant.id, health, note, soil, [...r.present, ...positives], photoPath);
      setAdvice(list);
      setApplied([]);
      await onChanged?.();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function apply(a: Advice) {
    setBusy(true);
    setError(null);
    try {
      await applyActions(plant.id, a.actions, a.title, kind, a.cond ? [a.cond] : []);
      setApplied((prev) => [...prev, a.id]);
      await onChanged?.();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  if (advice) {
    return (
      <div style={{ scrollMarginTop: 12 }}>
        {error && <div className="error">{error}</div>}
        <h2>Conseils selon ton bilan</h2>
        <p className="small muted" style={{ marginTop: 0 }}>
          {kind
            ? `Conseils adaptés au type « ${CATEGORIES[kind]?.label ?? kind} », déduit de l'espèce. `
            : "Type de plante non reconnu : conseils généraux (renseigne l'espèce dans « Modifier » pour des conseils plus précis). "}
          Ce sont des suggestions : rien ne change sans ton accord. Après un ajustement, laisse 2 à 4 semaines à la
          plante avant de réajuster : l&apos;appli s&apos;en souvient au prochain bilan.
        </p>
        {advice.map((a) => (
          <AdviceCard
            key={a.id}
            advice={a}
            tasks={tasks}
            kind={kind}
            done={applied.includes(a.id)}
            busy={busy}
            onApply={apply}
          />
        ))}
        <button
          className="btn sm"
          onClick={() => {
            setAdvice(null);
            setHealth(null);
            setSoil(null);
            setSymptoms([]);
            setPositives([]);
            setNote('');
            setFile(null);
            onClose?.();
          }}
        >
          Fermer les conseils
        </button>
      </div>
    );
  }

  return (
    <div className="card">
      {error && <div className="error">{error}</div>}
      <div className="q-title" style={{ marginTop: 0 }}>Comment va-t-elle ?</div>
      <div className="health-btns">
        {HEALTH.map((h) => (
          <button key={h.value} type="button" className={health === h.value ? 'sel' : ''} onClick={() => setHealth(h.value)}>
            <span className="e">{h.emoji}</span>
            {h.label}
          </button>
        ))}
      </div>

      {trackedCodes.length > 0 && suivi.last && (
        <div className="followup">
          <div className="q-title" style={{ marginTop: 0 }}>
            Depuis le dernier bilan <span className="muted">({shortDate(suivi.last.done_on)})</span>
          </div>
          <p className="small muted" style={{ marginTop: 0 }}>
            {lastAdjust
              ? `Le programme a été ajusté le ${shortDate(lastAdjust.done_on)} (il y a ${daysSince(lastAdjust.done_on)} j). `
              : "Le programme n'a pas été modifié depuis. "}
            Pour chaque point déjà noté, dis où il en est : inutile de le re-cocher plus bas.
          </p>
          {trackedCodes.map((code) => (
            <div className="trend-row" key={code}>
              <div className="small">{symptomLabel(code)}</div>
              <div className="trend-btns">
                {TRENDS.map((t) => (
                  <button
                    key={t.value}
                    type="button"
                    className={tracked[code] === t.value ? 'sel' : ''}
                    onClick={() => setTracked((prev) => ({ ...prev, [code]: t.value }))}
                  >
                    {t.emoji} {t.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="q-title">
        Terre au toucher <span className="muted">(enfonce un doigt à 3 cm)</span>
      </div>
      <div className="health-btns">
        {SOILS.map((s) => (
          <button
            key={s.value}
            type="button"
            className={soil === s.value ? 'sel' : ''}
            onClick={() => setSoil(soil === s.value ? null : s.value)}
          >
            <span className="e">{s.emoji}</span>
            {s.label}
          </button>
        ))}
      </div>

      <p className="small muted" style={{ marginBottom: 0 }}>
        {trackedCodes.length > 0 ? 'Coche seulement ce qui est nouveau. ' : 'Coche seulement ce que tu vois vraiment. '}
        Si tout va bien, ne coche rien.
      </p>
      {SYMPTOM_GROUPS.map((g) => {
        const items = g.items.filter((i) => !trackedCodes.includes(i.code));
        if (items.length === 0) return null;
        return (
          <div key={g.title}>
            <div className="q-title">{g.title}</div>
            <div className="chips">
              {items.map((i) => (
                <button
                  key={i.code}
                  type="button"
                  className={`chip ${symptoms.includes(i.code) ? 'active' : ''}`}
                  onClick={() => toggle(i.code)}
                >
                  {i.label}
                </button>
              ))}
            </div>
          </div>
        );
      })}

      <div className="q-title">
        Points positifs 🌱 <span className="muted">(ce qui va bien compte aussi)</span>
      </div>
      <div className="chips">
        {POSITIVES.map((p) => (
          <button
            key={p.code}
            type="button"
            className={`chip ${positives.includes(p.code) ? 'active' : ''}`}
            onClick={() => togglePositive(p.code)}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="q-title">
        Photo <span className="muted">(facultative : elle devient aussi la photo de la plante)</span>
      </div>
      {(ref || preview) && (
        <div className="compare" style={{ marginBottom: 10 }}>
          {ref && (
            <div>
              <div className="small muted">Dernière photo{ref.date ? ` · ${shortDate(ref.date)}` : ''}</div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photoUrl(ref.path) ?? ''} alt="Dernière photo" className="zoomable" onClick={() => setZoom('ref')} />
              <div className="small muted">🔍 Touche pour agrandir</div>
            </div>
          )}
          {preview ? (
            <div>
              <div className="small muted">Aujourd&apos;hui · {shortDate(new Date().toISOString())}</div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={preview} alt="Nouvelle photo" className="zoomable" onClick={() => setZoom('new')} />
              <button type="button" className="btn sm" onClick={() => setFile(null)}>
                Retirer
              </button>
            </div>
          ) : (
            <div className="small muted" style={{ alignSelf: 'center' }}>
              Reprends la photo du même angle et à la même distance pour bien comparer.
            </div>
          )}
        </div>
      )}
      <input type="file" accept="image/*" capture="environment" disabled={photoBusy} onChange={onPhoto} />
      {photoBusy && <p className="small muted">Préparation de la photo…</p>}

      <label className="field" style={{ marginTop: 14 }}>
        Autre observation (nouvelle pousse, fleur…)
        <textarea value={note} onChange={(e) => setNote(e.target.value)} style={{ minHeight: 56 }} />
      </label>
      <div className="btn-row">
        <button className="btn primary" disabled={busy || health === null} onClick={save}>
          {busy ? 'Enregistrement…' : 'Enregistrer le bilan'}
        </button>
        {onClose && (
          <button className="btn" disabled={busy} onClick={onClose}>
            Annuler
          </button>
        )}
      </div>
      {zoom && (
        <div className="lightbox" onClick={() => setZoom(null)}>
          <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
            {ref && (
              <button type="button" className={zoom === 'ref' ? 'sel' : ''} onClick={() => setZoom('ref')}>
                Dernière photo{ref.date ? ` · ${shortDate(ref.date)}` : ''}
              </button>
            )}
            {preview && (
              <button type="button" className={zoom === 'new' ? 'sel' : ''} onClick={() => setZoom('new')}>
                Aujourd&apos;hui
              </button>
            )}
            <button type="button" onClick={() => setZoom(null)} aria-label="Fermer">
              ✕
            </button>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={(zoom === 'new' ? preview : ref ? photoUrl(ref.path) : null) ?? ''}
            alt={zoom === 'new' ? 'Nouvelle photo' : 'Dernière photo'}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
