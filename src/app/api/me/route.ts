import { api } from '@/server/auth/api';
import { json } from '@/server/http';

export const GET = api({ allowMustChange: true }, async ({ user }) =>
  json({ id: user.id, name: user.name, username: user.username, role: user.role, staffName: user.staffName, mustChangePassword: user.mustChangePassword }),
);
