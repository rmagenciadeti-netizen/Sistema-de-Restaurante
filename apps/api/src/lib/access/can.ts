import type { Request } from 'express';
import type { PermissionKey } from './types';

// Capability check for handlers and libs that shape their answer by what the user may see (costs, other operators' data, financial indicators).
// The route itself is already authorized by the central policy (middleware/auth); this only decides the content.
export const can = (req: Pick<Request, 'auth'>, key: PermissionKey): boolean => Boolean(req.auth?.access?.has(key));
