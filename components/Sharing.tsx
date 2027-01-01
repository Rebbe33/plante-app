'use client';

import { useState } from 'react';
import { errMsg } from '@/lib/api';
import { ROLES, addShare, removeShare, roleLabel, setShareRole, useAccess } from '@/lib/partage';
import type { Role } from '@/lib/partage';

/** Partage de ton espace (plantes, emplacements, souhaits) avec d'autres comptes, et espaces reçus. */
export default function Sharing() {
  const { myEmail, loaded, missing, given, received } = useAccess();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('edit');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  if (!loaded) return null;

  if (missing) {
    return (
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Partage</h2>
        <div className="banner">
          Le partage n&apos;est pas encore activé : lance <code>supabase/plantes_partage.sql</code> dans le SQL Editor de Supabase, puis
          recharge la page.
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Partager mon espace</h2>
        <p className="small muted" style={{ marginTop: 0 }}>
          La personne verra tes plantes, emplacements et souhaits à côté des siens, dès qu&apos;elle se connecte avec cette adresse (même si elle
          n&apos;a pas encore de compte). Tu peux retirer le partage quand tu veux.
        </p>
        {error && <div className="error">{error}</div>}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!email.trim()) return;
            void run(async () => {
              await addShare(email, role, myEmail);
              setEmail('');
            });
          }}
        >
          <label className="field">
            Adresse e-mail de la personne
            <input type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="prenom@exemple.fr" />
          </label>
          <label className="field">
            Ce qu&apos;elle peut faire
            <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {ROLES.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label} : {r.hint}
                </option>
              ))}
            </select>
          </label>
          <button className="btn primary" disabled={busy || !email.trim()}>
            Partager
          </button>
        </form>

        {given.length > 0 && (
          <>
            <div className="q-title">Je partage avec</div>
            {given.map((s) => (
              <div className="row bare" key={s.id}>
                <div className="grow">
                  <div className="name">{s.guest_email}</div>
                </div>
                <select
                  value={s.role}
                  disabled={busy}
                  onChange={(e) => void run(() => setShareRole(s.id, e.target.value as Role))}
                  aria-label={`Droits de ${s.guest_email}`}
                >
                  {ROLES.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
                <button
                  className="btn sm danger"
                  disabled={busy}
                  onClick={() => {
                    if (confirm(`Arrêter de partager avec ${s.guest_email} ?`)) void run(() => removeShare(s.id));
                  }}
                >
                  Retirer
                </button>
              </div>
            ))}
            <p className="small muted" style={{ marginBottom: 0 }}>
              Avec « Tout faire », la personne peut aussi supprimer des plantes et des photos de ton espace : choisis quelqu&apos;un de confiance.
            </p>
          </>
        )}
      </div>

      {received.length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>Espaces partagés avec moi</h2>
          {received.map((s) => (
            <div className="row bare" key={s.id}>
              <div className="grow">
                <div className="name">{s.owner_email ?? 'Un autre compte'}</div>
                <div className="small muted">{roleLabel(s.role)}</div>
              </div>
              <button
                className="btn sm danger"
                disabled={busy}
                onClick={() => {
                  if (confirm(`Quitter l'espace de ${s.owner_email ?? 'cette personne'} ? Tu ne verras plus ses plantes.`)) void run(() => removeShare(s.id));
                }}
              >
                Quitter
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
