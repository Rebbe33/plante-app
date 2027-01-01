'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from './auth';
import { db } from './supabase';

export type Role = 'view' | 'edit';

export type Share = {
  id: string;
  owner_id: string;
  owner_email: string | null;
  guest_email: string;
  role: Role;
  created_at: string;
};

export const ROLES: { value: Role; label: string; hint: string }[] = [
  { value: 'edit', label: 'Tout faire', hint: 'voir et modifier : cocher les soins, bilans, photos, plantes…' },
  { value: 'view', label: 'Voir seulement', hint: 'consultation uniquement' },
];

const roleLabel = (r: Role) => ROLES.find((x) => x.value === r)?.label ?? r;
export { roleLabel };

// ---------- Accès à la base ----------

/** Tous les partages qui me concernent (ceux que j'ai créés et ceux que j'ai reçus). Vide si le script n'a pas été lancé. */
export async function loadShares(): Promise<{ shares: Share[]; missing: boolean }> {
  const { data, error } = await db().from('plantes_shares').select('*').order('created_at');
  if (error) {
    const missing = /plantes_shares|does not exist|schema cache/i.test(error.message);
    return { shares: [], missing };
  }
  return { shares: (data ?? []) as Share[], missing: false };
}

export async function addShare(email: string, role: Role, myEmail: string | undefined): Promise<void> {
  const mail = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) throw new Error("Cette adresse e-mail n'a pas l'air valide.");
  if (mail === (myEmail ?? '').toLowerCase()) throw new Error("C'est ton adresse : choisis celle de la personne.");
  const { error } = await db().from('plantes_shares').insert({ guest_email: mail, role });
  if (error) {
    if (/duplicate|unique/i.test(error.message)) throw new Error('Tu partages déjà avec cette adresse.');
    throw error;
  }
  invalidateShares();
}

export async function setShareRole(id: string, role: Role): Promise<void> {
  const { error } = await db().from('plantes_shares').update({ role }).eq('id', id);
  if (error) throw error;
  invalidateShares();
}

export async function removeShare(id: string): Promise<void> {
  const { error } = await db().from('plantes_shares').delete().eq('id', id);
  if (error) throw error;
  invalidateShares();
}

// ---------- Cache partagé entre les écrans (évite une requête par étiquette) ----------

type Cache = { loaded: boolean; shares: Share[]; missing: boolean };
let cache: Cache = { loaded: false, shares: [], missing: false };
let inflight: Promise<void> | null = null;
const listeners = new Set<(c: Cache) => void>();

function publish(next: Cache) {
  cache = next;
  listeners.forEach((l) => l(cache));
}

function refresh(): Promise<void> {
  if (!inflight) {
    inflight = loadShares()
      .then((r) => publish({ loaded: true, shares: r.shares, missing: r.missing }))
      .catch(() => publish({ loaded: true, shares: [], missing: false }))
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

export function invalidateShares() {
  void refresh();
}

/** Qui je suis, ce qui est partagé avec moi, et ce que j'ai le droit de faire sur les données de chacun. */
export function useAccess() {
  const { session } = useAuth();
  const me = session?.user.id ?? null;
  const myEmail = session?.user.email;
  const [state, setState] = useState<Cache>(cache);

  useEffect(() => {
    listeners.add(setState);
    setState(cache);
    if (me && !cache.loaded) void refresh();
    return () => {
      listeners.delete(setState);
    };
  }, [me]);

  const received = state.shares.filter((s) => s.owner_id !== me); // espaces que l'on m'a partagés
  const given = state.shares.filter((s) => s.owner_id === me); // personnes avec qui je partage

  /** Étiquette d'un propriétaire autre que moi (null = c'est à moi, rien à afficher). */
  const label = useCallback(
    (userId: string | null | undefined): string | null => {
      if (!userId || userId === me) return null;
      const s = received.find((x) => x.owner_id === userId);
      return s?.owner_email ? s.owner_email.split('@')[0] : 'partagé';
    },
    [me, received]
  );

  /** Puis-je modifier ce qui appartient à ce propriétaire ? (faux tant que le chargement n'est pas fini, par prudence) */
  const canEdit = useCallback(
    (userId: string | null | undefined): boolean => {
      if (!userId || userId === me) return true;
      return received.find((x) => x.owner_id === userId)?.role === 'edit';
    },
    [me, received]
  );

  return { me, myEmail, loaded: state.loaded, missing: state.missing, received, given, label, canEdit };
}
