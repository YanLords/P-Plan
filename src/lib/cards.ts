/** Cartes CarteV autorisées et salons d'inscription (studio -> serveur de plans). */
import type { Backend } from './settings-model';
import { apiCall } from './publish';
import type { CardEntry, PlanMember, Role, Room } from './cards-model';

export * from './cards-model';

const planPath = (planId: string) => `/api/plans/${encodeURIComponent(planId)}`;

export const listCards = (backend: Backend): Promise<CardEntry[]> =>
  apiCall(backend, '/api/cards') as Promise<CardEntry[]>;

export const listMembers = (backend: Backend, planId: string): Promise<PlanMember[]> =>
  apiCall(backend, `${planPath(planId)}/members`) as Promise<PlanMember[]>;

export const addMember = (
  backend: Backend,
  planId: string,
  body: { sub: string; name?: string; role: Role }
): Promise<PlanMember> =>
  apiCall(backend, `${planPath(planId)}/members`, {
    method: 'POST',
    body: JSON.stringify(body),
  }) as Promise<PlanMember>;

export const removeMember = (
  backend: Backend,
  planId: string,
  sub: string,
  role?: Role
): Promise<unknown> =>
  apiCall(
    backend,
    `${planPath(planId)}/members/${encodeURIComponent(sub)}${role ? `?role=${role}` : ''}`,
    { method: 'DELETE' }
  );

export const getRoom = (backend: Backend, planId: string): Promise<Room> =>
  apiCall(backend, `${planPath(planId)}/room`) as Promise<Room>;

export const openRoom = (backend: Backend, planId: string): Promise<Room> =>
  apiCall(backend, `${planPath(planId)}/room`, { method: 'POST' }) as Promise<Room>;

export const closeRoom = (backend: Backend, planId: string): Promise<Room> =>
  apiCall(backend, `${planPath(planId)}/room`, { method: 'DELETE' }) as Promise<Room>;
