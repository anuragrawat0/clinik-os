import type { ComponentProps } from 'react';

const router = {
  push: (url: string) => window.history.pushState(null, '', url),
  replace: (url: string) => window.history.replaceState(null, '', url),
};

export const useRouter = () => router;
export const usePathname = () => window.location.pathname;

export default function Link(props: ComponentProps<'a'> & { prefetch?: boolean }) {
  const anchor = { ...props };
  delete anchor.prefetch;
  return <a {...anchor} />;
}
