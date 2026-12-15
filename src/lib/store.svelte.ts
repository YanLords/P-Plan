import type { BaseKey, Kind, PElement, Plan, Tool } from './elements';
import { KIND_META, canSpread, cloneElement, insertRingVertex, isKindTool, isShape, isZone, sanitizePlan } from './elements';
import { History } from './history';
import { evenPoints, repeatPoints, ringCentroid, snapDistance } from './geo';
import { settings } from './settings.svelte';

export const LS_KEY = 'plan-de-feu:autosave';

export function emptyPlan(): Plan {
  return {
    version: 1,
    titre: 'Schéma de mise en oeuvre',
    site: '',
    date: new Date().toISOString().slice(0, 10),
    center: [46.6, 2.4],
    zoom: 5,
    base: settings.value.defaultBase,
    elements: [],
  };
}

function loadLocal(): Plan {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Plan;
      if (p?.version === 1 && Array.isArray(p.elements)) return sanitizePlan(p);
    }
  } catch {
    /* autosave illisible : on repart d'un plan vide */
  }
  return emptyPlan();
}

/** Le tracé a changé : l'icône d'une zone reste à son centre, celle d'un tracé
 *  (voie de sortie, barriérage) colle son premier point. */
function syncAnchor(el: PElement) {
  if (!el.ring?.length) return;
  if (isZone(el.kind)) {
    const [lat, lng] = ringCentroid(el.ring);
    el.lat = lat;
    el.lng = lng;
  } else {
    [el.lat, el.lng] = el.ring[0];
  }
}

class PlanStore {
  plan = $state<Plan>(loadLocal());
  tool = $state<Tool>('select');
  selection = $state<string | null>(null);
  /** sommets en cours de tracé (barriérage / zone public) */
  draft = $state<[number, number][]>([]);
  hasUndo = $state(false);
  hasRedo = $state(false);
  /** compteur de révision : force le redessin après une mutation profonde */
  rev = $state(0);
  /** presse-papier interne (⌘C / ⌘V) : un élément copié, prêt à être collé */
  clipboard = $state<PElement | null>(null);
  /** élément dont on reprend le tracé (id) : les clics prolongent sa suite de sommets */
  continuing = $state<string | null>(null);

  #hist = new History(JSON.stringify(loadLocal()));

  /** Signale une mutation invisible (couleur, mode d'affichage) au plan affiché. */
  touch() {
    this.rev++;
  }

  /** Point de retour : à appeler après stabilisation (debounce) d'une modification. */
  snapshot() {
    if (this.#hist.record(JSON.stringify(this.plan))) this.#syncFlags();
  }

  undo(): boolean {
    const prev = this.#hist.undo(JSON.stringify(this.plan));
    if (prev === null) return false;
    this.#apply(prev);
    return true;
  }

  redo(): boolean {
    const next = this.#hist.redo(JSON.stringify(this.plan));
    if (next === null) return false;
    this.#apply(next);
    return true;
  }

  #apply(json: string) {
    this.plan = JSON.parse(json) as Plan;
    this.selection = null;
    this.draft = [];
    this.continuing = null;
    this.#syncFlags();
  }

  #syncFlags() {
    this.hasUndo = this.#hist.canUndo;
    this.hasRedo = this.#hist.canRedo;
  }

  #resetHistory() {
    this.#hist = new History(JSON.stringify(this.plan));
    this.#syncFlags();
  }

  get selected(): PElement | undefined {
    return this.plan.elements.find((e) => e.id === this.selection);
  }

  get artifices(): PElement[] {
    return this.plan.elements.filter((e) => e.kind === 'artifice');
  }

  get maxDs(): number {
    return this.artifices.reduce((m, e) => Math.max(m, e.ds ?? 0), 0);
  }

  setTool(t: Tool) {
    this.tool = t;
    this.draft = [];
    this.continuing = null;
    if (t !== 'select') this.selection = null;
  }

  /** Zone public placée en icône (un clic) au lieu d'une zone tracée (Tab pour alterner). */
  publicIcon = $state(false);

  /** Artifice placé en tracé (réparti tous les X m le long) au lieu d'un point (Tab pour alterner). */
  spreadTrace = $state(false);
  /** pas (m) de la répartition en mode tracé artifice */
  spreadSpacing = $state(50);
  /** répartition en N engins équidistants plutôt qu'en pas métrique */
  spreadEven = $state(false);
  /** nombre d'engins de la répartition équidistante */
  spreadCount = $state(10);
  /** distance de sécurité (m) portée par les artifices répartis (défaut 20 si vide/0) */
  spreadDs = $state(20);
  /** couleur des artifices répartis ('' = défaut du type) */
  spreadColor = $state('');

  setSpreadTrace(on: boolean) {
    this.spreadTrace = on;
    this.draft = [];
  }

  setPublicIcon(on: boolean) {
    this.publicIcon = on;
    this.draft = [];
  }

  /** Vrai quand le clic ajoute un sommet (tracé) plutôt qu'un point. */
  get drawsShape(): boolean {
    return (
      isKindTool(this.tool) &&
      (isShape(this.tool) || (canSpread(this.tool) && this.spreadTrace)) &&
      !(this.tool === 'zone_public' && this.publicIcon)
    );
  }

  /** Inverse le sens d'un tracé (voie de sortie) : la pointe de flèche suit. */
  reverseLine(id: string): boolean {
    const el = this.plan.elements.find((e) => e.id === id);
    if (!el?.ring || isZone(el.kind)) return false;
    el.ring = [...el.ring].reverse();
    [el.lat, el.lng] = el.ring[0];
    this.touch();
    return true;
  }

  setBase(base: BaseKey) {
    this.plan.base = base;
  }

  setSite(label: string) {
    const site = label.trim();
    if (site && site !== this.plan.site) this.plan.site = site;
  }

  select(id: string | null) {
    this.selection = id;
  }

  addPoint(kind: Kind, at: [number, number], extra: Partial<PElement> = {}) {
    const el: PElement = {
      id: crypto.randomUUID(),
      kind,
      label: KIND_META[kind].label,
      lat: at[0],
      lng: at[1],
      ...extra,
      // lat/lng/id/kind jamais écrasés par extra
      ...{},
    };
    el.lat = at[0];
    el.lng = at[1];
    el.kind = kind;
    // artifice générique : périmètre de sécurité par défaut, réglable à la poignée
    if (kind === 'artifice' && el.ds == null) el.ds = 20;
    this.plan.elements.push(el);
    this.selection = el.id;
    return el;
  }

  /** Copie l'élément sélectionné dans le presse-papier interne. */
  copy(id: string | null = this.selection): boolean {
    const el = this.plan.elements.find((e) => e.id === id);
    if (!el) return false;
    this.clipboard = cloneElement(el, el.id, 0);
    return true;
  }

  /** Colle le presse-papier, décalé de ~8 m ou centré sur `at` si fourni. */
  paste(at?: [number, number]): PElement | null {
    const src = this.clipboard;
    if (!src) return null;
    const copy = cloneElement(src, crypto.randomUUID(), at ? 0 : 8);
    if (at) {
      const [dLat, dLng] = [at[0] - src.lat, at[1] - src.lng];
      copy.lat = at[0];
      copy.lng = at[1];
      if (copy.ring) copy.ring = copy.ring.map(([la, ln]) => [la + dLat, ln + dLng] as [number, number]);
    }
    this.plan.elements.push(copy);
    this.selection = copy.id;
    this.rev++;
    return copy;
  }

  /** Duplique un élément (⌘D) sans passer par le presse-papier. */
  duplicate(id: string | null = this.selection): PElement | null {
    const el = this.plan.elements.find((e) => e.id === id);
    if (!el) return null;
    const copy = cloneElement(el, crypto.randomUUID(), 8);
    this.plan.elements.push(copy);
    this.selection = copy.id;
    this.rev++;
    return copy;
  }

  /** Ajoute un sommet au tracé en cours. */
  addVertex(at: [number, number]) {
    this.draft = [...this.draft, at];
  }

  /** Reprend un tracé terminé : ses sommets deviennent le tracé en cours, les clics
   *  sur la carte l'allongent, Entrée / double-clic l'enregistre. */
  continueShape(id: string): boolean {
    const el = this.plan.elements.find((e) => e.id === id);
    if (!el?.ring?.length || el.pointMode || !isShape(el.kind)) return false;
    this.continuing = id;
    this.draft = el.ring.map((p) => [...p] as [number, number]);
    this.publicIcon = false;
    this.tool = el.kind;
    this.selection = id;
    return true;
  }

  /** Déplace un sommet du tracé en cours, sans terminer le tracé. */
  updateDraftVertex(index: number, at: [number, number]) {
    if (!this.draft[index]) return;
    this.draft = this.draft.map((p, i) => (i === index ? at : p));
  }

  /** Retire le dernier sommet du tracé en cours (⟲ / ⌫) : on peut éditer sans terminer. */
  removeLastDraftPoint(): boolean {
    if (!this.draft.length) return false;
    this.draft = this.draft.slice(0, -1);
    return true;
  }

  /** Termine le tracé en cours : crée le barriérage (≥2 pts) ou la zone (≥3 pts). */
  finishDraft(): boolean {
    const ring = this.draft;
    // reprise d'un tracé terminé : on remplace ses sommets au lieu d'en créer un autre
    if (this.continuing) {
      const el = this.plan.elements.find((e) => e.id === this.continuing);
      if (!el?.ring) {
        this.cancelDraft();
        return false;
      }
      if (ring.length < (isZone(el.kind) ? 3 : 2)) return false;
      this.continuing = null;
      this.draft = [];
      this.tool = 'select';
      el.ring = ring.map((p) => [...p] as [number, number]);
      syncAnchor(el);
      this.selection = el.id;
      this.touch();
      return true;
    }
    const kind: Kind | null =
      isKindTool(this.tool) && (isShape(this.tool) || (canSpread(this.tool) && this.spreadTrace))
        ? this.tool
        : null;
    if (!kind) return false;

    // mode tracé (Tab) : on répartit le long du tracé, la ligne elle-même n'est pas gardée
    if (canSpread(kind) && this.spreadTrace) {
      const min = 1;
      if (ring.length < min) return false;
      const points = ring.map((p) => [...p] as [number, number]);
      const placed = this.spreadEven
        ? evenPoints(points, this.spreadCount)
        : repeatPoints(points, this.spreadSpacing);
      // ds 0/vide → défaut 20 m posé par addPoint ; couleur vide → défaut du type
      const extra: Partial<PElement> = {
        ...(kind === 'artifice' ? { ds: this.spreadDs > 0 ? this.spreadDs : undefined } : {}),
        color: this.spreadColor || undefined,
      };
      for (const at of placed) this.addPoint(kind, at, extra);
      // tracé plus court que le pas : un seul élément au premier sommet
      if (!placed.length) this.addPoint(kind, points[0], extra);
      this.draft = [];
      this.tool = 'select';
      return true;
    }

    const min = isZone(kind) ? 3 : 2;
    if (ring.length < min) return false;
    const points = ring.map((p) => [...p] as [number, number]);
    // une zone porte son icône en son centre (comme l'outil Zone public)
    const [lat, lng] = isZone(kind) ? ringCentroid(points) : points[0];
    const el: PElement = {
      id: crypto.randomUUID(),
      kind,
      label: KIND_META[kind].label,
      lat,
      lng,
      ring: points,
      ...(kind === 'zone_perso' ? { color: KIND_META[kind].color } : {}),
    };
    this.plan.elements.push(el);
    this.draft = [];
    this.selection = el.id;
    this.tool = 'select';
    return true;
  }

  cancelDraft() {
    this.draft = [];
    // sortie de la reprise : retour à la sélection, le tracé d'origine est intact
    if (this.continuing) {
      this.continuing = null;
      this.tool = 'select';
    }
  }

  moveTo(id: string, at: [number, number]) {
    const el = this.plan.elements.find((e) => e.id === id);
    if (!el) return;
    el.lat = at[0];
    el.lng = at[1];
  }

  /** Déplace un élément entier de (dLat, dLng) : une zone suit sommet par sommet. */
  moveBy(id: string, dLat: number, dLng: number) {
    const el = this.plan.elements.find((e) => e.id === id);
    if (!el) return;
    el.lat += dLat;
    el.lng += dLng;
    if (el.ring) el.ring = el.ring.map(([la, ln]) => [la + dLat, ln + dLng] as [number, number]);
  }

  moveVertex(id: string, index: number, at: [number, number]) {
    const el = this.plan.elements.find((e) => e.id === id);
    if (!el?.ring?.[index]) return;
    el.ring[index] = at;
    syncAnchor(el);
  }

  /** Insère un sommet dans un tracé terminé (prolonge une voie, découpe une zone). */
  insertVertex(id: string, index: number, at: [number, number]) {
    const el = this.plan.elements.find((e) => e.id === id);
    if (!el?.ring) return;
    el.ring = insertRingVertex(el.ring, index, at);
    syncAnchor(el);
    this.touch();
  }

  /** Rayon de sécurité (m) réglé à la souris : 1 m près < 25 m, pas de 5 m ensuite. */
  setRadius(id: string, meters: number) {
    const el = this.plan.elements.find((e) => e.id === id);
    if (!el) return;
    el.ds = snapDistance(meters);
  }

  update(id: string, patch: Partial<PElement>) {
    const el = this.plan.elements.find((e) => e.id === id);
    if (!el) return;
    Object.assign(el, patch);
    this.touch();
  }

  remove(id: string) {
    const el = this.plan.elements.find((e) => e.id === id);
    this.plan.elements = this.plan.elements.filter((e) => e.id !== id);
    if (this.selection === id) this.selection = null;
    if (this.continuing === id) this.cancelDraft();
  }

  newPlan() {
    this.plan = emptyPlan();
    this.selection = null;
    this.draft = [];
    this.tool = 'select';
    this.#resetHistory();
  }

  loadPlan(raw: Plan) {
    this.plan = sanitizePlan(raw);
    this.selection = null;
    this.draft = [];
    this.tool = 'select';
    this.#resetHistory();
  }

  /** État de publication renvoyé par le serveur (identifiant, jeton du QR, URL). */
  setRemote(remote: Plan['remote']) {
    this.plan.remote = remote;
    this.rev++;
  }

  toJson(): string {
    return JSON.stringify(this.plan, null, 2);
  }

  saveLocal() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(this.plan));
    } catch {
      /* quota plein : l'export fichier reste la sortie de secours */
    }
  }
}

export const store = new PlanStore();
