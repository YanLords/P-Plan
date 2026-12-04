/** Modèle des cartes CarteV et des salons : aucune dépendance, testable directement. */
export type Role = 'terrain' | 'bureau';

/** Appartenance d'une carte à un plan. */
export interface PlanMember {
  sub: string;
  name: string;
  role: Role;
  added_at: number;
  last_seen: number | null;
}

/** Une carte CarteV et les plans sur lesquels elle est inscrite. */
export interface CardEntry {
  sub: string;
  name: string;
  roles: Role[];
  plans: { id: string; titre: string; role: Role }[];
  firstSeen: number;
  lastSeen: number | null;
}

export interface Arrival {
  sub: string;
  name: string;
  ts: number;
}

/** Salon d'inscription : ouvert tant que l'organisateur ne le ferme pas. */
export interface Room {
  open: boolean;
  id?: string;
  url?: string;
  exp?: number;
  arrivals?: Arrival[];
}

/** Accepte le `sub` seul ou un lien de carte CarteV (`…/c/<sub>`). */
export function cardSub(value: string): string {
  const raw = value.trim();
  const found = raw.match(/\/c\/([A-Za-z0-9_-]+)\/?$/);
  return found ? found[1] : raw;
}

/** « il y a 2 min » — assez précis pour suivre des arrivées en direct. */
export function ago(ms: number | null | undefined): string {
  if (!ms) return 'jamais';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "à l'instant";
  const min = Math.round(s / 60);
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `il y a ${h} h`;
  return new Date(ms).toLocaleDateString('fr-FR');
}
