import { Icon, StatusOrb } from '../../components/ui';
import { Server } from '../../components/ui/icons';
import { useT } from '../../lib/i18n';
import { ServerAddress, useServerForm } from '../ownServer/ServerForm';
import { StepShell } from './StepShell';

/**
 * The person's own server in place of this computer: its address, checked as it is taken. The app then starts again on
 * that server's page, which has its own sign-in, so setup here ends with it. `onUsed`: just before that.
 */
export function ServerStep({ onUsed, onBack }: { onUsed: () => void; onBack: () => void }) {
  const t = useT();
  const server = useServerForm(onUsed);
  const opening = server.form.kind === 'opening' ? server.form : null;
  return (
    <StepShell
      hero={(
        <span className="ab-pill flex size-20 items-center justify-center rounded-[24px] bg-accent-soft text-accent">
          {opening ? <StatusOrb loading state="working" size={40} /> : <Icon icon={Server} size={34} />}
        </span>
      )}
      title={<span role="status">{opening ? t('onboarding.server.opening', { name: opening.name }) : t('onboarding.server.title')}</span>}
      body={t(opening ? 'onboarding.server.openingBody' : 'onboarding.server.body')}
      width="sm"
      onBack={opening ? undefined : onBack}
      primary={opening ? undefined : { title: t('onboarding.server.connect'), loading: server.busy, onClick: server.connect }}
    >
      {opening ? null : <ServerAddress {...server} />}
    </StepShell>
  );
}
