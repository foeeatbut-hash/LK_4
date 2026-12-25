/** Значения выражений для позиции-примера. Спрашиваются пачкой, прежние остаются, пока считаются новые */
import React from 'react';
import type { BlankTried } from '../../../../office/blank/types';
import type { BlanksApi } from '../api';
import type { Place } from './exprs';

export function useTried(api: BlanksApi, keys: string[], place: Place, exprs: string[]): Map<string, BlankTried> {
  const [got, setGot] = React.useState<{ at: string; map: Map<string, BlankTried> }>({ at: '', map: new Map() });
  const at = `${keys.join('|')}\n${place.mode}\n${place.rowMark}`;
  const lack = exprs.filter((x) => x && !(got.at === at && got.map.has(x))).join('\u0000');
  React.useEffect(() => {
    if (!lack || !keys.length) return;
    let on = true;
    const timer = setTimeout(() => {
      const ask = lack.split('\u0000').slice(0, 300);
      api.tryExprs({ keys, exprs: ask, rowMark: place.rowMark, mode: place.mode }).then((r) => {
        if (on) setGot((was) => { const map = new Map(was.at === at ? was.map : []); ask.forEach((x, i) => map.set(x, r[i])); return { at, map }; });
      }, () => undefined);
    }, 200);
    return () => { on = false; clearTimeout(timer); };
    // keys и place целиком входят в at
  }, [api, at, lack]);
  return got.at === at ? got.map : EMPTY;
}
const EMPTY = new Map<string, BlankTried>();
