import type { Metadata } from 'next';
import WorkspaceChrome from '@/components/WorkspaceChrome';
import MatchPage from '@/components/match/MatchPage';

/** Off by default: opens only with /match?try=match (lib/tryFeature.ts). */
export const metadata: Metadata = { title: 'Match', robots: { index: false, follow: false } };

export default function Page() {
  return (
    <WorkspaceChrome pageLabel="Match">
      <MatchPage />
    </WorkspaceChrome>
  );
}
