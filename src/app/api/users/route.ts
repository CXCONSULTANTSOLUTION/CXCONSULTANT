import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { json } from '@/server/http';
import { createUser, listUsers } from '@/server/services/users';

export const GET = api({ roles: ['boss'] }, async () => json({ items: await listUsers(getDb()) }));

/** Returns the temporary password once; the Boss passes it to the person, who must change it at first login. */
export const POST = api({ roles: ['boss'] }, async ({ req, user, requestId }) => {
  const result = await createUser(getDb(), await req.json(), user.id, requestId);
  return json(result, { status: 201 });
});
