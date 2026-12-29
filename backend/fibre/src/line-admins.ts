export const LINE_USER_ID = /^U[a-f0-9]{32}$/u;

type Identity = { id: string; displayName?: string };
export type AdminApplication = Identity & { requestedAt: number; approvedAt?: number };

export function applyForAdmin(current: AdminApplication | undefined, identity: Identity, now: number): AdminApplication {
  return current ?? { ...identity, requestedAt: now };
}

export function approveAdmin(current: AdminApplication | undefined, now: number): AdminApplication | null {
  return !current ? null : current.approvedAt === undefined ? { ...current, approvedAt: now } : current;
}
