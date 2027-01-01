'use client';

import { useAccess } from '@/lib/partage';

/** Petite étiquette « 👥 prénom » sur ce qui appartient à quelqu'un qui partage son espace avec toi. */
export default function OwnerTag({ userId }: { userId: string | null | undefined }) {
  const { label, canEdit } = useAccess();
  const l = label(userId);
  if (!l) return null;
  return (
    <span className="badge owner" title={canEdit(userId) ? `Chez ${l} · tu peux modifier` : `Chez ${l} · consultation seulement`}>
      👥 {l}
      {!canEdit(userId) ? ' 👁' : ''}
    </span>
  );
}
