import { useCallback, useState } from 'react';

/**
 * Whether an element fits in the window with `margin` pixels to spare above and below it. A sticky
 * element taller than the window would keep its lower end out of reach.
 */
export function useFitsWindow(margin: number) {
  const [fits, setFits] = useState(false);
  const ref = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return;
      const measure = () => setFits(element.offsetHeight + 2 * margin <= window.innerHeight);
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      window.addEventListener('resize', measure);
      return () => {
        observer.disconnect();
        window.removeEventListener('resize', measure);
      };
    },
    [margin],
  );
  return [ref, fits] as const;
}
