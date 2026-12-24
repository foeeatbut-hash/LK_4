/**
 * Имена cookie сеанса. Браузер не различает cookie по портам, а на одном компьютере
 * могут работать две копии LK-in (рабочая и переносная): с общим именем вход в одной
 * выбрасывал бы из другой. Поэтому на своём компьютере в имени стоит порт.
 *
 * По сети имя прежнее: за прокси сервер может видеть не тот порт, что в адресной
 * строке, и страница не нашла бы свою подпись.
 */
function suffix(host: unknown): string {
  const found = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]):(\d{1,5})$/i.exec(String(host ?? '').trim());
  return found ? `_${found[1]}` : '';
}
/** host — как в адресной строке: заголовок Host на сервере, location.host в окне */
export const sessionCookieName = (host: unknown) => `flux_session${suffix(host)}`;
export const csrfCookieName = (host: unknown) => `flux_csrf${suffix(host)}`;
