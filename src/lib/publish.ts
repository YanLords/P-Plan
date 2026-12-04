/** Publication du plan vers le backend VPS (application de conception -> serveur). */
import type { Plan, RemoteRef } from './elements';
import type { Backend } from './settings-model';

export interface PushResult {
  remote: RemoteRef;
}

/** Identifiant serveur : créé une fois par plan, puis réutilisé (mises à jour, pas de doublons). */
export function planId(plan: Plan): string {
  if (plan.remote?.id) return plan.remote.id;
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Le plan sans son état de publication : sert à détecter un vrai changement avant d'envoyer. */
export function contentOf(plan: Plan): string {
  const { remote: _remote, ...rest } = plan;
  return JSON.stringify(rest);
}

async function call(backend: Backend, path: string, init: RequestInit = {}): Promise<unknown> {
  const res = await fetch(`${backend.url}${path}`, {
    ...init,
    headers: {
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      authorization: `Bearer ${backend.token}`,
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) throw new Error(`serveur ${res.status}`);
  return res.status === 204 ? null : res.json();
}

function remoteFrom(raw: unknown, fallback: RemoteRef): RemoteRef {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<RemoteRef>;
  const stamp = (v: unknown, back: number | null) =>
    v === null ? null : typeof v === 'number' && Number.isFinite(v) ? v : back;
  return {
    id: String(r.id ?? fallback.id),
    share: String(r.share ?? fallback.share ?? ''),
    url: String(r.url ?? fallback.url ?? ''),
    published: r.published === undefined ? fallback.published : r.published === true,
    from: stamp(r.from, fallback.from ?? null),
    to: stamp(r.to, fallback.to ?? null),
  };
}

const emptyRemote = (id: string): RemoteRef => ({
  id,
  share: '',
  url: '',
  published: false,
  from: null,
  to: null,
});

/** Envoie le plan (création ou mise à jour de la copie serveur). */
export async function pushPlan(plan: Plan, backend: Backend): Promise<RemoteRef> {
  const id = planId(plan);
  const raw = await call(backend, `/api/plans/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(plan),
  });
  return remoteFrom(raw, plan.remote ?? emptyRemote(id));
}

/** Plage d'activation demandée pour le lien terrain (null = pas de borne). */
export interface Window {
  from: number | null;
  to: number | null;
}

/** Publie (le jeton du QR est conservé : un PDF déjà imprimé reste valable). */
export async function publishPlan(plan: Plan, backend: Backend, window?: Window): Promise<RemoteRef> {
  const id = planId(plan);
  const raw = await call(backend, `/api/plans/${encodeURIComponent(id)}/publish`, {
    method: 'POST',
    body: JSON.stringify({
      from: window?.from ?? plan.remote?.from ?? null,
      to: window?.to ?? plan.remote?.to ?? null,
    }),
  });
  return remoteFrom(raw, { ...(plan.remote ?? emptyRemote(id)), published: true });
}

export async function unpublishPlan(plan: Plan, backend: Backend): Promise<RemoteRef> {
  const id = planId(plan);
  const raw = await call(backend, `/api/plans/${encodeURIComponent(id)}/unpublish`, { method: 'POST' });
  return remoteFrom(raw, { ...(plan.remote ?? emptyRemote(id)), published: false });
}

/** Nouveau jeton : les QR déjà imprimés cessent de fonctionner. */
export async function rotateShare(plan: Plan, backend: Backend): Promise<RemoteRef> {
  const id = planId(plan);
  const raw = await call(backend, `/api/plans/${encodeURIComponent(id)}/rotate`, { method: 'POST' });
  return remoteFrom(raw, plan.remote ?? emptyRemote(id));
}

/** Vérifie l'URL et le jeton configurés. */
export async function pingBackend(backend: Backend): Promise<boolean> {
  try {
    const res = await fetch(`${backend.url}/healthz`, { cache: 'no-store' });
    return res.ok;
  } catch {
    return false;
  }
}

/** Jeton d'API d'un poste (jamais le secret : seulement son état). */
export interface ApiToken {
  id: string;
  label: string;
  created: number;
  lastUsed: number | null;
  revoked: boolean;
}

export async function listTokens(backend: Backend): Promise<ApiToken[]> {
  return (await call(backend, '/api/tokens')) as ApiToken[];
}

/** Crée un jeton pour un poste ; le secret n'est renvoyé qu'ici, une seule fois. */
export async function createToken(
  backend: Backend,
  label: string
): Promise<ApiToken & { token: string }> {
  return (await call(backend, '/api/tokens', {
    method: 'POST',
    body: JSON.stringify({ label }),
  })) as ApiToken & { token: string };
}

export async function revokeToken(backend: Backend, id: string): Promise<ApiToken> {
  return (await call(backend, `/api/tokens/${encodeURIComponent(id)}`, { method: 'DELETE' })) as ApiToken;
}

/** Envoi silencieux après une modification du plan, une fois la publication active. */
let syncing = false;
let lastSent = '';

export async function syncPlan(plan: Plan, backend: Backend): Promise<RemoteRef | null> {
  if (!plan.remote?.published || syncing) return null;
  const content = contentOf(plan);
  if (content === lastSent) return null;
  syncing = true;
  try {
    const remote = await pushPlan(plan, backend);
    lastSent = content;
    return remote;
  } catch {
    // ponytail: réseau coupé = plan local intact, la prochaine modification réessaie
    return null;
  } finally {
    syncing = false;
  }
}

/** Appel authentifié au serveur de plans (partagé avec les cartes et les salons). */
export { call as apiCall };
