import type { Server as SocketServer, Socket } from 'socket.io';
import { getAccessibleTenantIds, type AuthTokenPayload } from '../middleware/auth.js';

export const ROOT_ROOM = 'vt:root';

export function tenantRoom(tenantId: string): string {
  return `vt:tenant:${tenantId}`;
}

/** Join an authenticated Socket.IO client to its exact accessible tenant rooms */
export function joinSocketTenantRooms(
  socket: Socket,
  auth: AuthTokenPayload | undefined,
  tenants: { id: string; parentId: string | null }[]
): void {
  if (!auth) return;
  if ((auth.authorities || []).includes('ALL_AUTHORITIES')) {
    void socket.join(ROOT_ROOM);
  }
  const allowed = getAccessibleTenantIds(auth, tenants);
  for (const tenantId of allowed) {
    void socket.join(tenantRoom(tenantId));
  }
}

/** Emit a real-time event strictly to root admins + users allowed to access `tenantId` */
export function emitToTenant(io: SocketServer, tenantId: string | undefined, event: string, payload: unknown): void {
  if (typeof io.to !== 'function') {
    io.emit(event, payload);
    return;
  }
  if (!tenantId) {
    io.to(ROOT_ROOM).emit(event, payload);
    return;
  }
  io.to(ROOT_ROOM).to(tenantRoom(tenantId)).emit(event, payload);
}

/** Emit sensitive system/hardware events strictly to root admins (`ALL_AUTHORITIES`) */
export function emitToRoot(io: SocketServer, event: string, payload: unknown): void {
  if (typeof io.to !== 'function') {
    io.emit(event, payload);
    return;
  }
  io.to(ROOT_ROOM).emit(event, payload);
}
