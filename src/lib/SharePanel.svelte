<script lang="ts">
  import QRCode from 'qrcode';
  import { store } from './store.svelte';
  import { settings } from './settings.svelte';
  import { backendReady } from './settings-model';
  import { planId, publishPlan, pushPlan, rotateShare, unpublishPlan } from './publish';
  import { ago, closeRoom, getRoom, openRoom, type Room } from './cards';

  let { onClose, onSettings }: { onClose: () => void; onSettings: () => void } = $props();

  const backend = $derived(settings.value.backend);
  const ready = $derived(backendReady(backend));
  const remote = $derived(store.plan.remote);

  let busy = $state(false);
  let status = $state('');
  let error = $state('');
  let qr = $state('');
  let roomQr = $state('');
  let room = $state<Room | null>(null);
  let fromInput = $state('');
  let toInput = $state('');

  /** datetime-local <-> horodatage (heure locale de l'ordinateur). */
  const pad = (n: number) => String(n).padStart(2, '0');
  const formatForInput = (ms: number | null) =>
    ms === null
      ? ''
      : (() => {
          const d = new Date(ms);
          return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
        })();
  const msFromInput = (value: string) => {
    if (!value) return null;
    const t = new Date(value).getTime();
    return Number.isFinite(t) ? t : null;
  };

  // les champs suivent l'état enregistré sur le serveur
  $effect(() => {
    fromInput = formatForInput(remote?.from ?? null);
    toInput = formatForInput(remote?.to ?? null);
  });

  function windowOf(): { from: number | null; to: number | null } {
    const from = msFromInput(fromInput);
    const to = msFromInput(toInput);
    return { from, to };
  }

  const windowLabel = $derived(
    remote?.from || remote?.to
      ? `${remote.from ? new Date(remote.from).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : 'dès maintenant'} → ${remote.to ? new Date(remote.to).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : 'sans fin'}`
      : 'sans limite'
  );

  // aperçu du QR du lien terrain
  $effect(() => {
    const url = remote?.url ?? '';
    if (!url) {
      qr = '';
      return;
    }
    let alive = true;
    QRCode.toDataURL(url, { margin: 1, width: 480, errorCorrectionLevel: 'M' })
      .then((d) => alive && (qr = d))
      .catch(() => alive && (qr = ''));
    return () => {
      alive = false;
    };
  });

  async function run(task: () => Promise<void>) {
    if (busy) return;
    busy = true;
    error = '';
    status = '';
    try {
      await task();
    } catch (e) {
      error = e instanceof Error ? `Échec : ${e.message}` : 'Échec de la communication avec le serveur';
    } finally {
      busy = false;
    }
  }

  function send() {
    return run(async () => {
      const next = await pushPlan(store.plan, backend);
      store.setRemote(next);
      status = 'Plan envoyé au serveur';
    });
  }

  function toggleShare(on: boolean) {
    return run(async () => {
      // le contenu part avant l'ouverture du lien : la page terrain voit toujours la dernière version
      if (on) store.setRemote(await pushPlan(store.plan, backend));
      const next = on
        ? await publishPlan(store.plan, backend, windowOf())
        : await unpublishPlan(store.plan, backend);
      store.setRemote(next);
      status = on ? 'Lien terrain activé' : 'Lien terrain désactivé';
    });
  }

  /** Le plan doit exister sur le serveur : c'est là que vivent les inscriptions. */
  const remoteId = $derived(remote?.id ?? '');

  // état du salon : chargé à l'ouverture du panneau, puis suivi tant qu'il est ouvert
  $effect(() => {
    if (!ready || !remoteId) {
      room = null;
      return;
    }
    let alive = true;
    getRoom(backend, remoteId)
      .then((r) => alive && (room = r))
      .catch(() => alive && (room = null));
    return () => {
      alive = false;
    };
  });

  $effect(() => {
    if (!ready || !remoteId || !room?.open) return;
    let alive = true;
    const timer = setInterval(() => {
      getRoom(backend, remoteId)
        .then((r) => alive && (room = r))
        .catch(() => {});
    }, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  });

  // QR du salon (différent de celui du PDF : il ne sert qu'à s'inscrire)
  $effect(() => {
    const url = room?.open ? (room.url ?? '') : '';
    if (!url) {
      roomQr = '';
      return;
    }
    let alive = true;
    QRCode.toDataURL(url, { margin: 1, width: 480, errorCorrectionLevel: 'M' })
      .then((d) => alive && (roomQr = d))
      .catch(() => alive && (roomQr = ''));
    return () => {
      alive = false;
    };
  });

  function toggleRoom(on: boolean) {
    return run(async () => {
      // le plan part avant l'ouverture : un salon sans plan sur le serveur ne mène à rien
      if (on) store.setRemote(await pushPlan(store.plan, backend));
      room = on ? await openRoom(backend, planId(store.plan)) : await closeRoom(backend, planId(store.plan));
      status = on ? 'Salon d’inscription ouvert' : 'Salon d’inscription fermé';
    });
  }

  function copyRoomUrl() {
    if (room?.url) navigator.clipboard?.writeText(room.url).then(() => (status = 'Lien du salon copié'), () => {});
  }

  function applyWindow() {
    const { from, to } = windowOf();
    if (from !== null && to !== null && from >= to) {
      error = 'La fin doit être après le début.';
      return;
    }
    if (!remote?.published) {
      status = 'Plage enregistrée : elle s’appliquera à l’activation du partage';
      return;
    }
    return run(async () => {
      store.setRemote(await publishPlan(store.plan, backend, { from, to }));
      status = 'Plage d’activation enregistrée';
    });
  }

  function rotate() {
    if (!confirm('Créer un nouveau lien ? Les QR codes déjà imprimés ne fonctionneront plus.')) return;
    return run(async () => {
      store.setRemote(await rotateShare(store.plan, backend));
      status = 'Nouveau lien créé, réimprimez le PDF';
    });
  }

  async function copyUrl() {
    if (!remote?.url) return;
    try {
      await navigator.clipboard.writeText(remote.url);
      status = 'Lien copié';
    } catch {
      error = 'Copie impossible';
    }
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') onClose();
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div
  class="backdrop"
  role="presentation"
  onclick={(e) => e.target === e.currentTarget && onClose()}
>
  <div class="panel" role="dialog" aria-modal="true" aria-label="Localisation terrain">
    <header>
      <h2>Localisation terrain</h2>
      <button class="close" onclick={onClose} aria-label="Fermer">×</button>
    </header>

    <div class="body">
      {#if !ready}
        <p class="note">
          Renseignez l’adresse du serveur et votre jeton d’API dans les réglages : le plan pourra alors être
          publié et consulté sur le téléphone des artificiers.
        </p>
        <button class="primary" onclick={onSettings}>Ouvrir les réglages</button>
      {:else}
        <section>
          <h3>Serveur</h3>
          <p class="note monospace">{backend.url}</p>
          <button class="secondary" onclick={send} disabled={busy}>
            {busy ? 'Communication…' : remote ? 'Renvoyer le plan' : 'Envoyer le plan'}
          </button>
          {#if remote}
            <p class="note">Identifiant serveur : <span class="monospace">{remote.id.slice(0, 12)}…</span></p>
          {/if}
        </section>

        <section>
          <h3>Partage</h3>
          <div class="row">
            <span>Lien terrain actif</span>
            <button
              class="switch"
              role="switch"
              aria-label="Activer le lien terrain"
              aria-checked={remote?.published ?? false}
              class:on={remote?.published ?? false}
              disabled={busy}
              onclick={() => toggleShare(!remote?.published)}
            >
              <span></span>
            </button>
          </div>

          {#if remote?.published && remote.url}
            <div class="qr">
              {#if qr}
                <img src={qr} alt="QR code du plan terrain" width="160" height="160" />
              {/if}
              <div class="qr-side">
                <p class="note">
                  Ce lien donne une copie en lecture seule du plan. L’artificier scanne le QR imprimé en
                  deuxième page du PDF.
                </p>
                <p class="url monospace">{remote.url}</p>
                <div class="inline">
                  <button class="link" onclick={copyUrl}>Copier</button>
                  <a class="link" href={remote.url} target="_blank" rel="noreferrer">Ouvrir</a>
                  <button class="link" onclick={rotate} disabled={busy}>Nouveau lien</button>
                </div>
              </div>
            </div>
          {:else}
            <p class="note">
              Tant que le partage est désactivé, le QR du PDF n’ouvre rien : le plan reste sur votre ordinateur.
            </p>
          {/if}
        </section>

        <section>
          <h3>Inscription des cartes</h3>
          <p class="note">
            Ouvrez un salon : l’artificier scanne le QR, s’authentifie avec sa carte CarteV, et son compte
            est inscrit sur ce plan. Le salon ne donne aucun autre droit.
          </p>

          {#if !remoteId}
            <p class="note">Envoyez d’abord le plan au serveur : les inscriptions y sont rattachées.</p>
          {:else}
            <div class="row">
              <span>Salon d’inscription</span>
              <button
                class="switch"
                role="switch"
                aria-label="Ouvrir ou fermer le salon d’inscription"
                aria-checked={room?.open ?? false}
                class:on={room?.open ?? false}
                disabled={busy}
                onclick={() => toggleRoom(!room?.open)}
              >
                <span></span>
              </button>
            </div>

            {#if room?.open && room.url}
              <div class="qr">
                {#if roomQr}
                  <img src={roomQr} alt="QR code du salon d’inscription" width="160" height="160" />
                {/if}
                <div class="qr-side">
                  <p class="note">
                    À scanner par les artificiers avant le tir. L’inscription se ferme toute seule après
                    12 h, ou dès que vous coupez ce bouton.
                  </p>
                  <p class="url monospace">{room.url}</p>
                  <div class="inline">
                    <button class="link" onclick={copyRoomUrl}>Copier</button>
                    <a class="link" href={room.url} target="_blank" rel="noreferrer">Ouvrir</a>
                  </div>
                  <p class="note mono-small">
                    {#if room.arrivals?.length}
                      {room.arrivals.length} carte{room.arrivals.length > 1 ? 's' : ''} inscrite{room.arrivals.length > 1 ? 's' : ''} ·
                      dernière : {room.arrivals[0].name || room.arrivals[0].sub.slice(0, 8)} ({ago(room.arrivals[0].ts)})
                    {:else}
                      Aucune carte inscrite pour l’instant.
                    {/if}
                  </p>
                </div>
              </div>
            {:else}
              <p class="note">Fermé : le QR du salon, s’il a été partagé, ne permet plus de s’inscrire.</p>
            {/if}
          {/if}
        </section>

        <section>
          <h3>Plage d’activation</h3>
          <p class="note">Le lien ne répond qu’entre ces deux instants : utile pour n’exposer le plan que le jour du tir. Vide = sans limite.</p>
          <label class="field">
            <span>Début</span>
            <input
              type="datetime-local"
              bind:value={fromInput}
              onchange={applyWindow}
              aria-label="Début de la plage d’activation"
            />
          </label>
          <label class="field">
            <span>Fin</span>
            <input
              type="datetime-local"
              bind:value={toInput}
              onchange={applyWindow}
              aria-label="Fin de la plage d’activation"
            />
          </label>
          <p class="note mono-small">Actif : {windowLabel}</p>
        </section>

        <section>
          <h3>Sur le terrain</h3>
          <ol class="steps">
            <li>Le plan est publié : les modifications sont envoyées automatiquement au serveur.</li>
            <li>Exportez le PDF : la deuxième page porte le QR code du plan.</li>
            <li>L’artificier scanne le QR, touche un point, la boussole indique la direction et la distance.</li>
          </ol>
          <p class="note">
            Désactiver le partage coupe l’accès immédiatement ; les QR déjà imprimés ne fonctionnent plus.
          </p>
        </section>
      {/if}

      {#if error}<p class="error">{error}</p>{/if}
      {#if status}<p class="ok">{status}</p>{/if}
    </div>

    <footer>
      <button class="link" onclick={onSettings}>Réglages du serveur</button>
      <span class="spacer"></span>
    </footer>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 800;
    background: rgba(0, 0, 0, 0.22);
    display: flex;
    align-items: flex-start;
    justify-content: flex-end;
    padding: 12px;
  }

  .panel {
    width: 380px;
    max-width: 100%;
    max-height: calc(100vh - 24px);
    display: flex;
    flex-direction: column;
    background: #fff;
    border-radius: 14px;
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.22);
    overflow: hidden;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border-card);
  }

  h2 {
    margin: 0;
    font-size: 14px;
    font-weight: 700;
  }

  .close {
    background: none;
    border: none;
    font-size: 20px;
    line-height: 1;
    color: var(--text-muted);
    cursor: pointer;
    padding: 0 2px;
  }

  .body {
    padding: 14px 16px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  h3 {
    margin: 0 0 6px;
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.6px;
    color: var(--text-muted);
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-size: 12.5px;
  }

  .note {
    margin: 0 0 8px;
    font-size: 11.5px;
    line-height: 1.45;
    color: var(--text-muted);
  }

  .url {
    font-size: 11px;
    word-break: break-all;
    background: var(--bg-surface, #f6f5f3);
    border-radius: 8px;
    padding: 6px 8px;
    margin: 0 0 6px;
    color: var(--text-primary);
  }

  .monospace {
    font-family: var(--font-mono);
  }

  .mono-small {
    font-variant-numeric: tabular-nums;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin-bottom: 8px;
    font-size: 11.5px;
    color: var(--text-secondary);
  }

  .field input {
    font: inherit;
    font-size: 12px;
    padding: 6px 8px;
    border: 1px solid var(--border-card);
    border-radius: 8px;
    background: #fff;
    color: var(--text-primary);
  }

  .qr {
    display: flex;
    gap: 12px;
    align-items: flex-start;
    margin-top: 10px;
  }

  .qr img {
    border-radius: 8px;
    border: 1px solid var(--border-card);
    flex: none;
  }

  .qr-side {
    min-width: 0;
  }

  .inline {
    display: flex;
    gap: 12px;
  }

  .steps {
    margin: 0 0 8px;
    padding-left: 18px;
    font-size: 11.5px;
    line-height: 1.5;
    color: var(--text-secondary);
  }

  .primary,
  .secondary {
    width: 100%;
    padding: 8px 12px;
    border-radius: 9px;
    border: none;
    font: inherit;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }

  .primary {
    background: var(--accent);
    color: #fff;
  }

  .secondary {
    background: var(--bg-surface, #f2f1ef);
    color: var(--text-primary);
  }

  .secondary:disabled {
    opacity: 0.6;
  }

  .link {
    background: none;
    border: none;
    padding: 0;
    font: inherit;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--accent);
    cursor: pointer;
    text-decoration: none;
  }

  .switch {
    width: 38px;
    height: 22px;
    border-radius: 11px;
    border: none;
    background: #d8d6d2;
    padding: 2px;
    cursor: pointer;
    flex: none;
  }

  .switch span {
    display: block;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: #fff;
    transition: transform 0.15s ease;
  }

  .switch.on {
    background: var(--accent);
  }

  .switch.on span {
    transform: translateX(16px);
  }

  .error,
  .ok {
    margin: 0;
    font-size: 11.5px;
    border-radius: 8px;
    padding: 7px 10px;
  }

  .error {
    background: #fdecea;
    color: #a3231a;
  }

  .ok {
    background: #eaf6ec;
    color: #1f6b2e;
  }

  footer {
    display: flex;
    align-items: center;
    padding: 10px 16px;
    border-top: 1px solid var(--border-card);
  }

  .spacer {
    flex: 1;
  }
</style>
