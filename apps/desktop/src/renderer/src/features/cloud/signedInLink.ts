/**
 * The link the AppuBot sign-in page hands back (`appubot://cloud/signed-in?code&state`), pasted by hand where no app
 * catches it (the page of the person's own server). Only that link is taken: exactly its address, with a plain code
 * and state. Whether the state is the sign-in that is waiting is the core's to check.
 */
import { CLOUD_SIGNED_IN_LINK } from '@appubot/protocol';
import { parseSignedInLink } from '@appubot/client';

const VALUE = /^[\w.~-]{1,512}$/;

export function pastedSignIn(text: string): { code: string; state: string } | null {
  const link = text.trim();
  if (!link.startsWith(`${CLOUD_SIGNED_IN_LINK}?`) || /\s/.test(link)) return null;
  const back = parseSignedInLink(link);
  return back && VALUE.test(back.code) && VALUE.test(back.state) ? back : null;
}
