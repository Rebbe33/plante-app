import AuthGate from '@/components/AuthGate';

// Entoure toutes les pages : sans connexion, on ne voit que l'écran de connexion.
export default function Template({ children }: { children: React.ReactNode }) {
  return <AuthGate>{children}</AuthGate>;
}
