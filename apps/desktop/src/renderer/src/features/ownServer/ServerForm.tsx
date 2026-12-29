import { useEffect, useId, useRef, useState } from 'react';
import { Field, Input } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { native } from '../../lib/native';
import { connectOwnServer, type ServerForm } from './connect';

/** The address form's state (setup's step and Settings' dialog): the server used last is filled in, unless something was typed first. */
export function useServerForm(onUsed?: () => void): { address: string; setAddress: (a: string) => void; form: ServerForm; busy: boolean; connect: () => void } {
  const [address, setAddress] = useState('');
  const [form, setForm] = useState<ServerForm>({ kind: 'idle' });
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    void native().ownServer?.last().then((a) => { if (a && live.current) setAddress((now) => now || a); }).catch(() => undefined);
    return () => { live.current = false; };
  }, []);
  const busy = form.kind === 'checking' || form.kind === 'opening';
  const connect = () => {
    const bridge = native().ownServer;
    if (!bridge || busy) return;
    void connectOwnServer(bridge, address, setForm, () => live.current).then((used) => { if (used) onUsed?.(); });
  };
  return { address, busy, form, connect, setAddress: (a) => { setAddress(a); if (form.kind === 'failed') setForm({ kind: 'idle' }); } };
}

/** The address field, what went wrong under it, and what the server needs. Enter connects. */
export function ServerAddress({ address, setAddress, form, busy, connect }: ReturnType<typeof useServerForm>) {
  const t = useT();
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const failed = form.kind === 'failed' ? form : null;
  // back to the address to put it right (its button had the focus)
  useEffect(() => { if (failed) field.current?.focus(); }, [failed]);
  return (
    <form className="flex flex-col gap-3 text-start" onSubmit={(e) => { e.preventDefault(); connect(); }}>
      <Field label={t('onboarding.server.address')}>
        <Input
          ref={field} autoFocus dir="ltr" inputMode="url" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
          placeholder="bot.example.com" value={address} readOnly={busy} onChange={(e) => setAddress(e.target.value)}
          aria-invalid={!!failed} aria-describedby={`${id}-error ${id}-note`}
        />
      </Field>
      {/* there from the start, so a screen reader says what comes into it */}
      <p id={`${id}-error`} role="alert" className="text-ui text-danger empty:hidden">{failed ? t(`onboarding.server.why.${failed.why}`) : null}</p>
      <p id={`${id}-note`} className="text-ui text-muted">{t('onboarding.server.note')}</p>
    </form>
  );
}
