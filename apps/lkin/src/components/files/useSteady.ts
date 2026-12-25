import { useCallback, useLayoutEffect, useRef } from 'react';

/** Обработчик, который не меняется между отрисовками, но всегда вызывает свежий: панели, запомненные React.memo, не перерисовываются на каждое выделение. */
export function useSteady<A extends unknown[], R>(handler: (...args: A) => R): (...args: A) => R {
  const latest = useRef(handler);
  useLayoutEffect(() => { latest.current = handler; });
  return useCallback((...args: A) => latest.current(...args), []);
}
