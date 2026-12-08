'use client';

import { useEffect, useState } from 'react';
import { HEALTH } from '@/lib/care';
import { loadBilanPhotos } from '@/lib/api';
import { photoUrl } from '@/lib/supabase';
import { daysSince } from '@/lib/suivi';
import type { Log } from '@/lib/types';

function label(l: Log): string {
  const [y, m, d] = l.done_on.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Photos des bilans : frise chronologique et comparaison avant / après. */
export default function Evolution({ plantId, refreshKey }: { plantId: string; refreshKey: string }) {
  const [photos, setPhotos] = useState<Log[] | null>(null); // du plus récent au plus ancien
  const [beforeId, setBeforeId] = useState<string | null>(null);
  const [afterId, setAfterId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    loadBilanPhotos(plantId).then((l) => {
      if (!alive) return;
      setPhotos(l);
      // par défaut : la toute première photo contre la plus récente
      setBeforeId((cur) => (cur && l.some((x) => x.id === cur) ? cur : (l[l.length - 1]?.id ?? null)));
      setAfterId((cur) => (cur && l.some((x) => x.id === cur) ? cur : (l[0]?.id ?? null)));
    });
    return () => {
      alive = false;
    };
  }, [plantId, refreshKey]);

  if (!photos) return null;

  if (photos.length === 0) {
    return (
      <>
        <h2>Évolution 📸</h2>
        <div className="card small muted">
          Prends une photo à chaque bilan : au fil des semaines tu pourras comparer avant / après pour voir si les
          changements portent leurs fruits.
        </div>
      </>
    );
  }

  const before = photos.find((p) => p.id === beforeId) ?? null;
  const after = photos.find((p) => p.id === afterId) ?? null;
  const gap = before && after ? Math.abs(daysSince(before.done_on) - daysSince(after.done_on)) : 0;

  const caption = (l: Log) => {
    const h = HEALTH.find((x) => x.value === l.health);
    return `${label(l)}${h ? ` · ${h.emoji}` : ''}`;
  };

  return (
    <>
      <h2>Évolution 📸</h2>
      <div className="card">
        {photos.length >= 2 && before && after ? (
          <>
            <div className="compare">
              {[
                { l: before, title: 'Avant', set: setBeforeId },
                { l: after, title: 'Après', set: setAfterId },
              ].map(({ l, title, set }) => (
                <div key={title}>
                  <div className="small muted">{title}</div>
                  <a href={photoUrl(l.photo_path) ?? '#'} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photoUrl(l.photo_path) ?? ''} alt={`${title} : ${label(l)}`} />
                  </a>
                  <select value={l.id} onChange={(e) => set(e.target.value)}>
                    {photos.map((p) => (
                      <option key={p.id} value={p.id}>
                        {caption(p)}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            <p className="small muted" style={{ marginBottom: 0 }}>
              {gap > 0 ? `${gap} jour${gap > 1 ? 's' : ''} d'écart entre les deux photos.` : 'Même jour.'}
              {before.note ? ` Avant : ${before.note}.` : ''}
              {after.note && after.id !== before.id ? ` Après : ${after.note}.` : ''}
            </p>
          </>
        ) : (
          <p className="small muted" style={{ marginTop: 0 }}>
            Une première photo est enregistrée. Dès la prochaine, tu pourras comparer.
          </p>
        )}

        <div className="strip">
          {photos.map((p) => (
            <a key={p.id} href={photoUrl(p.photo_path) ?? '#'} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photoUrl(p.photo_path) ?? ''} alt={label(p)} loading="lazy" />
              <span className="small muted">{caption(p)}</span>
            </a>
          ))}
        </div>
      </div>
    </>
  );
}
