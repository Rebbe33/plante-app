'use client';

import { useState } from 'react';
import Link from 'next/link';
import Sharing from '@/components/Sharing';
import { MIN_PASSWORD, authError, setPassword, signOut, useAuth } from '@/lib/auth';

export default function AccountPage() {
  const { session } = useAuth();
  const [pwd, setPwd] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setOk(false);
    if (pwd.length < MIN_PASSWORD) return setError(`Mot de passe : ${MIN_PASSWORD} caractères minimum.`);
    setBusy(true);
    setError(null);
    try {
      await setPassword(pwd);
      setPwd('');
      setOk(true);
    } catch (err) {
      setError(authError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p className="small">
        <Link href="/" className="muted">← Aujourd&apos;hui</Link>
      </p>
      <h1>Mon compte 👤</h1>
      <p className="sub">{session?.user.email}</p>

      <Sharing />

      <form className="card" onSubmit={changePassword}>
        <h2 style={{ marginTop: 0 }}>Changer de mot de passe</h2>
        {error && <div className="error">{error}</div>}
        {ok && <div className="banner">Mot de passe modifié ✓</div>}
        <label className="field">
          Nouveau mot de passe <span className="muted">({MIN_PASSWORD} caractères minimum)</span>
          <input type="password" autoComplete="new-password" value={pwd} onChange={(e) => setPwd(e.target.value)} />
        </label>
        <button className="btn primary" disabled={busy}>
          Enregistrer
        </button>
      </form>

      <button className="btn danger" onClick={() => signOut()}>
        Se déconnecter
      </button>
    </>
  );
}
