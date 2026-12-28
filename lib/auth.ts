'use client';

import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { db } from './supabase';

type AuthState = {
  /** undefined = on ne sait pas encore ; null = déconnectée */
  session: Session | null | undefined;
  /** vrai quand on arrive depuis le lien « mot de passe oublié » */
  recovery: boolean;
};

// Mémorisé hors React : évite de « re-clignoter » à chaque changement de page.
let cache: AuthState = { session: undefined, recovery: false };
const listeners = new Set<(s: AuthState) => void>();
let started = false;

function publish(next: AuthState) {
  cache = next;
  listeners.forEach((l) => l(cache));
}

function start() {
  if (started) return;
  started = true;
  db()
    .auth.getSession()
    .then(({ data }) => publish({ ...cache, session: data.session }))
    .catch(() => publish({ ...cache, session: null }));
  db().auth.onAuthStateChange((event, session) => {
    publish({ session, recovery: event === 'PASSWORD_RECOVERY' ? true : session ? cache.recovery : false });
  });
}

export function useAuth(): AuthState & { clearRecovery: () => void } {
  const [state, setState] = useState<AuthState>(cache);
  useEffect(() => {
    listeners.add(setState);
    start();
    setState(cache);
    return () => {
      listeners.delete(setState);
    };
  }, []);
  return { ...state, clearRecovery: () => publish({ ...cache, recovery: false }) };
}

const MESSAGES: [RegExp, string][] = [
  [/invalid login credentials/i, 'E-mail ou mot de passe incorrect.'],
  [/email not confirmed/i, "Ton e-mail n'est pas encore confirmé : clique sur le lien reçu par e-mail."],
  [/already registered|already been registered/i, 'Un compte existe déjà avec cette adresse : connecte-toi.'],
  [/password should be at least/i, 'Mot de passe trop court (8 caractères minimum).'],
  [/rate limit|too many/i, 'Trop de tentatives : attends quelques minutes puis réessaie.'],
  [/invalid email|unable to validate email/i, "Cette adresse e-mail n'a pas l'air valide."],
  [/provider is not enabled|unsupported provider/i, "La connexion Google n'est pas activée sur ce projet Supabase."],
  [/signups? not allowed|signup is disabled/i, "Les inscriptions sont fermées sur ce projet : demande une invitation."],
];

export function authError(e: unknown): string {
  const raw = e instanceof Error ? e.message : e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e);
  return MESSAGES.find(([re]) => re.test(raw))?.[1] ?? raw;
}

export const MIN_PASSWORD = 8;

export async function signIn(email: string, password: string): Promise<void> {
  const { error } = await db().auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw error;
}

/** Renvoie true si le compte est déjà connecté, false s'il faut d'abord confirmer l'e-mail. */
export async function signUp(email: string, password: string): Promise<boolean> {
  const { data, error } = await db().auth.signUp({
    email: email.trim(),
    password,
    options: { emailRedirectTo: window.location.origin },
  });
  if (error) throw error;
  return !!data.session;
}

export async function sendReset(email: string): Promise<void> {
  const { error } = await db().auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin });
  if (error) throw error;
}

export async function setPassword(password: string): Promise<void> {
  const { error } = await db().auth.updateUser({ password });
  if (error) throw error;
}

/** Connexion avec Google : la page est quittée puis on revient ici, déjà connectée. */
export async function signInGoogle(): Promise<void> {
  const { error } = await db().auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin },
  });
  if (error) throw error;
}

export async function signOut(): Promise<void> {
  await db().auth.signOut();
}
