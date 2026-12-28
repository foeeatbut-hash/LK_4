/**
 * Постоянный номер позиции (SHA-1 от проекта и ключа, в виде uuid).
 *
 * Номер не выдаётся, а вычисляется, поэтому убранная и возвращённая позиция — та
 * же самая: к ней возвращаются её тег и связи. Считается сразу, без похода в базу.
 */
export function posId(projectId: string, key: string): string {
  const b = new TextEncoder().encode(`${projectId}\n${key}`);
  const n = ((b.length + 8) >> 6) + 1, w = new Uint32Array(n * 16), x = new Uint32Array(80);
  for (let i = 0; i < b.length; i++) w[i >> 2] |= b[i] << (24 - (i % 4) * 8);
  w[b.length >> 2] |= 0x80 << (24 - (b.length % 4) * 8);
  w[n * 16 - 1] = b.length * 8;
  let [h0, h1, h2, h3, h4] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const rol = (v: number, k: number) => (v << k) | (v >>> (32 - k));
  for (let o = 0; o < w.length; o += 16) {
    let [p, q, r, s, t] = [h0, h1, h2, h3, h4];
    for (let i = 0; i < 80; i++) {
      x[i] = i < 16 ? w[o + i] : rol(x[i - 3] ^ x[i - 8] ^ x[i - 14] ^ x[i - 16], 1);
      const f = i < 20 ? ((q & r) | (~q & s)) + 0x5a827999 : i < 40 ? (q ^ r ^ s) + 0x6ed9eba1 : i < 60 ? ((q & r) | (q & s) | (r & s)) + 0x8f1bbcdc : (q ^ r ^ s) + 0xca62c1d6;
      const v = (rol(p, 5) + f + t + x[i]) | 0;
      t = s; s = r; r = rol(q, 30); q = p; p = v;
    }
    h0 = (h0 + p) | 0; h1 = (h1 + q) | 0; h2 = (h2 + r) | 0; h3 = (h3 + s) | 0; h4 = (h4 + t) | 0;
  }
  const s = [h0, h1, h2, h3].map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-5${s.slice(13, 16)}-${((parseInt(s[16], 16) & 3) | 8).toString(16)}${s.slice(17, 20)}-${s.slice(20, 32)}`;
}
