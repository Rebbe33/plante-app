/**
 * Suivi d'un bilan à l'autre : évite de « renoter » un symptôme déjà pris en compte
 * et d'ajuster le programme une deuxième fois pour le même problème.
 *
 * Principe : au bilan, chaque symptôme noté au bilan précédent est reproposé avec 4 réponses
 * (disparu / mieux / pareil / pire). Seuls les symptômes nouveaux ou qui empirent déclenchent
 * de nouveaux conseils. Un symptôme « pareil » alors que le programme a été ajusté depuis moins
 * de 4 semaines est mis en attente : une plante a besoin de temps pour réagir.
 */

import { symptomLabel } from './diagnostic';
import type { Advice } from './diagnostic';
import type { Log } from './types';

export type Trend = 'gone' | 'better' | 'same' | 'worse';

export const TRENDS: { value: Trend; label: string; emoji: string }[] = [
  { value: 'gone', label: 'Disparu', emoji: '✅' },
  { value: 'better', label: 'Mieux', emoji: '📈' },
  { value: 'same', label: 'Pareil', emoji: '➖' },
  { value: 'worse', label: 'Pire', emoji: '📉' },
];

/** Délai pendant lequel on laisse un ajustement agir avant d'en proposer un autre. */
export const GRACE_DAYS = 28;
/** Au-delà, le dernier bilan est trop ancien pour servir de point de comparaison. */
export const STALE_DAYS = 120;

export type Suivi = {
  /** dernier bilan enregistré */
  last: Log | null;
  /** ajustements (et déplacements) faits depuis ce bilan, du plus récent au plus ancien */
  adjustments: Log[];
  /** bilans avec photo, du plus récent au plus ancien */
  photos: Log[];
};

export const EMPTY_SUIVI: Suivi = { last: null, adjustments: [], photos: [] };

export function daysSince(iso: string, now: Date = new Date()): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const a = Date.UTC(y, m - 1, d);
  const b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((b - a) / 86400000);
}

function dayLabel(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
}

// ---------- Points positifs ----------

/** Les bonnes nouvelles sont stockées avec les symptômes, préfixées « pos_ » (aucune migration nécessaire). */
export const POSITIVES: { code: string; label: string; growth: boolean }[] = [
  { code: 'pos_feuille', label: 'Nouvelle feuille', growth: true },
  { code: 'pos_pousse', label: 'Nouvelle pousse ou bourgeon', growth: true },
  { code: 'pos_fleur', label: 'Floraison', growth: true },
  { code: 'pos_racines', label: 'Nouvelles racines visibles', growth: true },
  { code: 'pos_fermes', label: 'Feuillage ferme et brillant', growth: false },
  { code: 'pos_reprise', label: "Reprend après un souci", growth: false },
];

export const isPositive = (code: string) => code.startsWith('pos_');

/** Libellé d'un symptôme OU d'un point positif. */
export function signLabel(code: string): string {
  return POSITIVES.find((p) => p.code === code)?.label ?? symptomLabel(code);
}

/** Carte « bonne nouvelle » + atténuation des conseils quand la plante pousse. */
export function withPositives(advice: Advice[], positives: string[]): Advice[] {
  if (positives.length === 0) return advice;
  const growth = POSITIVES.some((p) => p.growth && positives.includes(p.code));
  const labels = positives.map((c) => signLabel(c).toLowerCase()).join(', ');
  const softened = growth
    ? advice.map((a) =>
        a.level === 'adjust'
          ? {
              ...a,
              why: `${a.why} Comme elle pousse bien, rien ne presse : tu peux aussi attendre le prochain bilan avant de modifier le programme.`,
            }
          : a
      )
    : advice;
  const card: Advice = {
    id: 'positifs',
    level: 'ok',
    title: 'Points positifs 🌱',
    why: growth
      ? `${labels.charAt(0).toUpperCase()}${labels.slice(1)} : c'est le meilleur signe que ses conditions lui conviennent. Les feuilles abîmées sont sans doute d'anciennes feuilles qui ne repousseront pas : tu peux les couper proprement, et évite les gros changements de programme.`
      : `${labels.charAt(0).toUpperCase()}${labels.slice(1)} : bon signe, continue comme ça.`,
    actions: [],
  };
  return [...softened, card];
}

/** Symptômes du dernier bilan à suivre (vide si pas de bilan, ou trop ancien). Les points positifs ne se suivent pas. */
export function trackedSymptoms(suivi: Suivi, now: Date = new Date()): string[] {
  if (!suivi.last || daysSince(suivi.last.done_on, now) > STALE_DAYS) return [];
  return (suivi.last.symptoms ?? []).filter((c) => !isPositive(c));
}

export type Resolved = {
  /** symptômes à donner au moteur de conseils */
  forAdvice: string[];
  /** symptômes réellement présents : ce qu'on enregistre dans le bilan */
  present: string[];
  /** cartes d'information sur ce qui est suivi (en attente, amélioré, disparu) */
  cards: Advice[];
};

export function resolveSymptoms(args: {
  ticked: string[];
  tracked: Record<string, Trend>;
  suivi: Suivi;
  now?: Date;
}): Resolved {
  const { ticked, tracked, suivi, now = new Date() } = args;
  const adjustedOn = suivi.adjustments[0]?.done_on ?? null;
  const adjDays = adjustedOn ? daysSince(adjustedOn, now) : null;
  const grace = adjDays !== null && adjDays < GRACE_DAYS;

  const forAdvice = new Set<string>(ticked);
  const present = new Set<string>(ticked);
  const cards: Advice[] = [];

  for (const [code, trend] of Object.entries(tracked)) {
    const label = symptomLabel(code);
    if (trend !== 'gone') present.add(code);
    if (trend === 'worse') {
      forAdvice.add(code);
    } else if (trend === 'same') {
      if (grace && adjustedOn) {
        cards.push({
          id: `suivi-${code}`,
          level: 'info',
          title: `« ${label} » : on laisse le programme agir`,
          why: `Noté le ${dayLabel(suivi.last!.done_on)}, programme ajusté le ${dayLabel(adjustedOn)} (il y a ${adjDays} j). Une plante met 2 à 4 semaines à réagir : je ne propose pas de nouvel ajustement pour ce symptôme. Si ça empire, réponds « Pire » au prochain bilan.`,
          actions: [],
        });
      } else {
        forAdvice.add(code); // rien n'a été fait, ou trop longtemps : le problème reste entier
      }
    } else if (trend === 'better') {
      cards.push({
        id: `suivi-${code}`,
        level: 'info',
        title: `« ${label} » : ça s'améliore 👏`,
        why: 'Les changements portent leurs fruits : on ne touche à rien et on continue comme ça.',
        actions: [],
      });
    } else {
      cards.push({
        id: `suivi-${code}`,
        level: 'ok',
        title: `« ${label} » a disparu 🎉`,
        why: 'Bravo, le programme actuel fonctionne pour ce point.',
        actions: [],
      });
    }
  }

  return { forAdvice: [...forAdvice], present: [...present], cards };
}

/** Assemble les conseils du moteur et les cartes de suivi (sans « tout va bien » qui contredirait le suivi). */
export function mergeAdvice(built: Advice[], cards: Advice[]): Advice[] {
  if (cards.length === 0) return built;
  const real = built.filter((a) => a.level !== 'ok');
  const rank = (a: Advice) => (a.level === 'ok' ? 1 : 0);
  return [...real, ...[...cards].sort((a, b) => rank(a) - rank(b))];
}
