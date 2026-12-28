import { useState } from 'react';
import { LogOut } from '../../../components/ui/icons';
import { Button, SettingsCard } from '../../../components/ui';
import { errorMessage } from '../../../lib/gateway';
import { useT } from '../../../lib/i18n';
import { pushToast } from '../../../lib/store';
import { leaveDoor } from '../../../web/doorState';
import { SettingRow } from './shared';

/** On the page of the person's own server: this browser's sign-in to it (the AppuBot account is another thing, above). */
export function PageSessionSection() {
  const t = useT();
  const [busy, setBusy] = useState<'here' | 'everywhere' | null>(null);
  const leave = async (everywhere: boolean) => {
    setBusy(everywhere ? 'everywhere' : 'here');
    try { await leaveDoor(everywhere); } catch (e) {
      pushToast({ title: t('prefs.session.failed'), body: errorMessage(e), level: 'error' });
      setBusy(null);
    }
  };
  return (
    <SettingsCard>
      <SettingRow title={t('prefs.session.here')} description={t('prefs.session.here.desc')}>
        <Button size="sm" variant="secondary" icon={LogOut} loading={busy === 'here'} disabled={!!busy} onClick={() => void leave(false)}>{t('cloud.account.signOut')}</Button>
      </SettingRow>
      <SettingRow title={t('prefs.session.everywhere')} description={t('prefs.session.everywhere.desc')}>
        <Button size="sm" variant="secondary" loading={busy === 'everywhere'} disabled={!!busy} onClick={() => void leave(true)}>{t('prefs.session.everywhere')}</Button>
      </SettingRow>
    </SettingsCard>
  );
}
