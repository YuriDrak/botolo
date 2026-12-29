import { useState } from 'react';
import { Button, Dialog } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { native } from '../../lib/native';
import { SettingRow } from '../settings/sections/shared';
import { ServerAddress, useServerForm } from './ServerForm';

/** Settings › Account, with the computers: the person's own server in place of this one, as setup offers it. The desktop app only. */
export function OwnServerRow() {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!native().ownServer) return null;
  return (
    <>
      <SettingRow title={t('onboarding.server.use')} description={t('onboarding.computer.serverLine')}>
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>{t('onboarding.server.connect')}</Button>
      </SettingRow>
      {open ? <OwnServerDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function OwnServerDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const server = useServerForm();
  const opening = server.form.kind === 'opening' ? server.form : null;
  return (
    <Dialog
      open
      onClose={opening ? () => undefined : onClose}
      size="md"
      title={opening ? t('onboarding.server.opening', { name: opening.name }) : t('onboarding.server.title')}
      description={t(opening ? 'onboarding.server.openingBody' : 'onboarding.server.body')}
      footer={(
        <>
          <Button variant="ghost" disabled={!!opening} onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" loading={server.busy} onClick={server.connect}>{t('onboarding.server.connect')}</Button>
        </>
      )}
    >
      <ServerAddress {...server} />
    </Dialog>
  );
}
