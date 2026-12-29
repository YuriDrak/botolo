/**
 * The words of the own-server mode's menus and local pages, in the languages it has so far (else English). They live
 * here rather than in chat-core's areas, which upstream keeps changing.
 */
import { getLocale } from '@appubot/chat-core';

const en = {
  useServer: 'Use my own server…',
  open: 'Open',
  reload: 'Reload',
  changeServer: 'Change server…',
  useComputer: 'Use this computer instead',
  atLogin: 'Open at login',
  title: 'Your server',
  body: 'Type the address you open it at in a browser.',
  stops: 'The app restarts on your server’s page. Bots on this computer stop while you use it; nothing of theirs is deleted.',
  field: 'Server address',
  hint: 'bot.your-domain.com',
  connect: 'Connect',
  back: 'Back',
  looking: 'Looking for {host}…',
  opening: 'Opening {host}…',
  retry: 'Try again',
  change: 'Change server',
  sorry: 'Your server doesn’t answer',
  sorryCertificate: 'Your server’s certificate isn’t valid',
  sorryOther: 'This isn’t your server’s page',
  again: 'It is tried again by itself.',
  address: 'That isn’t an address that can be used. It looks like bot.your-domain.com, and needs HTTPS.',
  unreachable: 'Can’t reach {host}. Check that the server is on and this computer is online.',
  certificate: 'The certificate of {host} isn’t valid, so nothing was sent to it.',
  other: 'Something answers at {host}, but it isn’t a server this app can use.',
};
export type TextKey = keyof typeof en;

const it: Record<TextKey, string> = {
  useServer: 'Usa il mio server…',
  open: 'Apri',
  reload: 'Ricarica',
  changeServer: 'Cambia server…',
  useComputer: 'Usa invece questo computer',
  atLogin: 'Apri all’accesso',
  title: 'Il tuo server',
  body: 'Scrivi l’indirizzo a cui lo apri nel browser.',
  stops: 'L’app si riavvia sulla pagina del tuo server. Mentre lo usi i bot di questo computer sono fermi; nulla di loro viene eliminato.',
  field: 'Indirizzo del server',
  hint: 'bot.tuo-dominio.it',
  connect: 'Connetti',
  back: 'Indietro',
  looking: 'Cerco {host}…',
  opening: 'Apro {host}…',
  retry: 'Riprova',
  change: 'Cambia server',
  sorry: 'Il tuo server non risponde',
  sorryCertificate: 'Il certificato del tuo server non è valido',
  sorryOther: 'Questa non è la pagina del tuo server',
  again: 'Il tentativo si ripete da solo.',
  address: 'Questo indirizzo non si può usare. Dev’essere simile a bot.tuo-dominio.it, e serve HTTPS.',
  unreachable: 'Impossibile raggiungere {host}. Controlla che il server sia acceso e questo computer online.',
  certificate: 'Il certificato di {host} non è valido: non è stato inviato nulla.',
  other: 'A {host} risponde qualcosa, ma non è un server che questa app può usare.',
};

const TEXTS: Partial<Record<string, Record<TextKey, string>>> = { en, it };

export function ownText(key: TextKey, params: { host?: string } = {}, locale: string = getLocale()): string {
  return (TEXTS[locale] ?? en)[key].replace('{host}', () => params.host ?? '');
}
