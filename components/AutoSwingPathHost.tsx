'use client';

import { useEffect } from 'react';
import AutoSwingPathCard from '@/components/AutoSwingPathCard';
import { useAutoSwingPath } from '@/hooks/useAutoSwingPath';

type Props = Parameters<typeof useAutoSwingPath>[0] & { onState: (s: { open: boolean; toggle: () => void }) => void };

/** "Auto swing path" as one lazily loaded piece: the page only knows whether the card is open and how to open it. */
export default function AutoSwingPathHost({ onState, ...o }: Props) {
  const auto = useAutoSwingPath(o), { open, toggle } = auto;
  useEffect(() => { onState({ open, toggle }); }, [onState, open, toggle]);
  return <AutoSwingPathCard auto={auto} />;
}
