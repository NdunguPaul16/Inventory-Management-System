import { Role } from '../src/modules/roles/model.js';
import { DEFAULT_ROLES } from '../src/modules/roles/service.js';

// Only for authorized system administration exercises on the injected disposable DB.
// Custom wildcard roles remain separate negative controls.
export async function fixtureAdminRole() {
  const definition = DEFAULT_ROLES.find((r) => r.name === 'Admin' && r.isSystem);
  if (!definition) throw new Error('Missing system Admin definition');
  return Role.findOneAndUpdate(
    { name: definition.name, isSystem: true, permissions: definition.permissions },
    { $setOnInsert: definition },
    { upsert: true, returnDocument: 'after' },
  ).orFail();
}
