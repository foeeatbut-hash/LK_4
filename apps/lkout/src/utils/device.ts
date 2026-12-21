// Подпись устройства для списка «Устройства и сессии»: «Chrome · Windows».
// Берётся из userAgent; точность до семейства браузера и системы, остальное в строке не нужно.

export function describeDevice(userAgent: string): string {
  const ua = userAgent || '';
  const browser = /YaBrowser/i.test(ua)
    ? 'Яндекс Браузер'
    : /Edg\//i.test(ua)
      ? 'Edge'
      : /OPR\/|Opera/i.test(ua)
        ? 'Opera'
        : /Firefox\//i.test(ua)
          ? 'Firefox'
          : /Chrome\/|CriOS/i.test(ua)
            ? 'Chrome'
            : /Safari\//i.test(ua)
              ? 'Safari'
              : 'Браузер';
  const os = /Windows/i.test(ua)
    ? 'Windows'
    : /Android/i.test(ua)
      ? 'Android'
      : /iPhone|iPad|iPod/i.test(ua)
        ? 'iOS'
        : /Mac OS X|Macintosh/i.test(ua)
          ? 'macOS'
          : /Linux|X11/i.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} · ${os}` : browser;
}

export function describeThisDevice(): string {
  if (typeof navigator === 'undefined') return 'Браузер';
  return describeDevice(navigator.userAgent);
}
