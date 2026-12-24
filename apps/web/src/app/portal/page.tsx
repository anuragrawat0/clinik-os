import type { Viewport } from 'next';
import { Portal } from '@/features/portal/portal';

// Lets the bottom tab bar reach the screen edge and pad itself with the safe-area insets.
export const viewport: Viewport = { viewportFit: 'cover' };

export default function Page() {
  return <Portal />;
}
