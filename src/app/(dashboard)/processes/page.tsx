import { RoleGuard } from '@/components/auth/RoleGuard';
import { ProcessesView } from '@/features/processes/components/ProcessesView';

export const metadata = {
  title: 'Daily Process Logs | Labco Operations',
};

export default function ProcessesPage() {
  return (
    <RoleGuard allowedRoles={['PROJECT_ADMIN', 'SUPER_ADMIN']}>
      <ProcessesView />
    </RoleGuard>
  );
}
