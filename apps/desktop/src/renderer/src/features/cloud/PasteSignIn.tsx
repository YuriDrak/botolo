import { useState } from 'react';
import { CLOUD_SIGNED_IN_LINK } from '@appubot/protocol';
import { Button, Input } from '../../components/ui';
import { errorMessage } from '../../lib/gateway';
import { useT } from '../../lib/i18n';
import { finishCloudSignIn } from './cloudAccount';
import { pastedSignIn } from './signedInLink';

/**
 * The second half of an AppuBot sign-in on the page of the person's own server: the sign-in page ends on a link for an
 * app, which nothing here catches, so it is pasted and the server finishes with it.
 */
export function PasteSignIn() {
  const t = useT();
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const finish = async () => {
    if (busy) return;
    const back = pastedSignIn(link);
    if (!back) { setError(t('cloud.signIn.pasteBad', { start: CLOUD_SIGNED_IN_LINK })); return; }
    setBusy(true);
    setError(null);
    try { await finishCloudSignIn(back); setLink(''); } catch (e) { setError(errorMessage(e)); }
    setBusy(false);
  };
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void finish(); }}>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          className="min-w-0 sm:flex-1" value={link} disabled={busy} aria-label={t('cloud.signIn.pasteField')} placeholder={`${CLOUD_SIGNED_IN_LINK}?…`}
          autoComplete="off" autoCapitalize="none" spellCheck={false} aria-invalid={!!error || undefined}
          onChange={(e) => { setLink(e.target.value); setError(null); }}
        />
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!link.trim()}>{t('cloud.signIn.finish')}</Button>
      </div>
      {error ? <p role="alert" className="selectable text-note text-danger">{error}</p> : null}
    </form>
  );
}
