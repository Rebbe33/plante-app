'use client';

import { useState } from 'react';
import { MIN_PASSWORD, authError, sendReset, setPassword, signIn, signInGoogle, signUp, useAuth } from '@/lib/auth';

type Mode = 'login' | 'signup' | 'forgot';

/** Affiche l'appli seulement quand on est connectée ; sinon l'écran de connexion. */
export default function AuthGate({ children }: { children: React.ReactNode }) {
  const { session, recovery, clearRecovery } = useAuth();

  if (session === undefined) return <p className="muted">Chargement…</p>;
  if (recovery && session) return <NewPassword onDone={clearRecovery} />;
  if (!session) return <Login />;
  return <>{children}</>;
}

function Login() {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPwd] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!email.trim()) return setError('Renseigne ton adresse e-mail.');
    if (mode !== 'forgot' && password.length < MIN_PASSWORD) {
      return setError(`Mot de passe : ${MIN_PASSWORD} caractères minimum.`);
    }
    setBusy(true);
    try {
      if (mode === 'login') {
        await signIn(email, password);
      } else if (mode === 'signup') {
        const connected = await signUp(email, password);
        if (!connected) {
          setInfo('Compte créé ! Clique sur le lien que tu viens de recevoir par e-mail pour le confirmer, puis reviens te connecter.');
          setMode('login');
        }
      } else {
        await sendReset(email);
        setInfo('Si un compte existe avec cette adresse, un e-mail de réinitialisation vient de partir.');
        setMode('login');
      }
    } catch (err) {
      setError(authError(err));
    } finally {
      setBusy(false);
    }
  }

  async function google() {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      await signInGoogle(); // redirige vers Google : la page se recharge au retour
    } catch (err) {
      setError(authError(err));
      setBusy(false);
    }
  }

  const title = mode === 'login' ? 'Connexion' : mode === 'signup' ? 'Créer un compte' : 'Mot de passe oublié';

  return (
    <div className="auth">
      <div className="auth-logo">🪴</div>
      <h1 style={{ textAlign: 'center' }}>Mes plantes</h1>
      <p className="sub" style={{ textAlign: 'center' }}>
        Chacune ses plantes, ses soins et ses photos.
      </p>

      <form className="card" onSubmit={submit}>
        <h2 style={{ marginTop: 0 }}>{title}</h2>
        {error && <div className="error">{error}</div>}
        {info && <div className="banner">{info}</div>}

        {mode !== 'forgot' && (
          <>
            <button type="button" className="btn google" style={{ width: '100%' }} disabled={busy} onClick={google}>
              <span aria-hidden="true">G</span> Continuer avec Google
            </button>
            <div className="or">ou avec une adresse e-mail</div>
          </>
        )}

        <label className="field">
          E-mail
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        {mode !== 'forgot' && (
          <label className="field">
            Mot de passe {mode === 'signup' && <span className="muted">({MIN_PASSWORD} caractères minimum)</span>}
            <input
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPwd(e.target.value)}
            />
          </label>
        )}

        <button className="btn primary" style={{ width: '100%' }} disabled={busy}>
          {busy ? '…' : mode === 'login' ? 'Se connecter' : mode === 'signup' ? 'Créer mon compte' : 'Envoyer le lien'}
        </button>

        <p className="small" style={{ marginBottom: 0, textAlign: 'center' }}>
          {mode === 'login' ? (
            <>
              <button type="button" className="linklike" onClick={() => { setMode('signup'); setError(null); setInfo(null); }}>
                Créer un compte
              </button>
              {' · '}
              <button type="button" className="linklike" onClick={() => { setMode('forgot'); setError(null); setInfo(null); }}>
                Mot de passe oublié
              </button>
            </>
          ) : (
            <button type="button" className="linklike" onClick={() => { setMode('login'); setError(null); setInfo(null); }}>
              ← Retour à la connexion
            </button>
          )}
        </p>
      </form>
    </div>
  );
}

function NewPassword({ onDone }: { onDone: () => void }) {
  const [pwd, setPwd] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pwd.length < MIN_PASSWORD) return setError(`Mot de passe : ${MIN_PASSWORD} caractères minimum.`);
    setBusy(true);
    try {
      await setPassword(pwd);
      onDone();
    } catch (err) {
      setError(authError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-logo">🔑</div>
      <form className="card" onSubmit={submit}>
        <h2 style={{ marginTop: 0 }}>Nouveau mot de passe</h2>
        {error && <div className="error">{error}</div>}
        <label className="field">
          Choisis un nouveau mot de passe
          <input type="password" autoComplete="new-password" value={pwd} onChange={(e) => setPwd(e.target.value)} />
        </label>
        <button className="btn primary" style={{ width: '100%' }} disabled={busy}>
          Enregistrer
        </button>
      </form>
    </div>
  );
}
