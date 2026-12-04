<script lang="ts">
  import { store } from './store.svelte';
  import { settings } from './settings.svelte';
  import { backendReady } from './settings-model';
  import { planId, pushPlan } from './publish';
  import { addMember, ago, cardSub, listCards, removeMember, type CardEntry, type Role } from './cards';

  let { onClose, onSettings }: { onClose: () => void; onSettings: () => void } = $props();

  const backend = $derived(settings.value.backend);
  const ready = $derived(backendReady(backend));
  const remoteId = $derived(store.plan.remote?.id ?? '');

  let cards = $state<CardEntry[]>([]);
  let busy = $state(false);
  let error = $state('');
  let status = $state('');
  let input = $state('');
  let inputName = $state('');
  let inputRole = $state<Role>('terrain');

  async function refresh() {
    cards = await listCards(backend);
  }

  $effect(() => {
    if (!ready) {
      cards = [];
      return;
    }
    let alive = true;
    listCards(backend)
      .then((list) => alive && (cards = list))
      .catch(() => alive && (cards = []));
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

  function add() {
    const sub = cardSub(input);
    if (!sub) {
      error = 'Collez le lien de la carte CarteV (…/c/…) ou son identifiant.';
      return;
    }
    return run(async () => {
      if (!remoteId) store.setRemote(await pushPlan(store.plan, backend));
      await addMember(backend, planId(store.plan), { sub, name: inputName.trim(), role: inputRole });
      input = '';
      inputName = '';
      await refresh();
      status = 'Carte autorisée : elle peut ouvrir ce plan avec sa carte CarteV.';
    });
  }

  function remove(sub: string, role: Role) {
    return run(async () => {
      await removeMember(backend, planId(store.plan), sub, role);
      await refresh();
      status = 'Carte retirée de ce plan : son accès est coupé immédiatement.';
    });
  }

  const currentPlan = $derived(remoteId || planId(store.plan));
</script>

<div class="backdrop" role="presentation" onclick={(e) => e.target === e.currentTarget && onClose()}>
  <div class="panel" role="dialog" aria-modal="true" aria-label="Cartes autorisées">
    <header>
      <h2>Cartes autorisées</h2>
      <button class="close" onclick={onClose} aria-label="Fermer">×</button>
    </header>

    <div class="body">
      {#if !ready}
        <p class="note">
          Renseignez l’adresse du serveur et votre jeton dans les réglages pour gérer les cartes des
          artificiers.
        </p>
        <button class="primary" onclick={onSettings}>Ouvrir les réglages</button>
      {:else}
        <section>
          <h3>Ajouter un artificier</h3>
          <p class="note">
            Collez le lien de sa carte CarteV (<span class="monospace">…/c/…</span>) — l’identifiant est
            extrait automatiquement. Utile pour inscrire quelqu’un avant le jour du tir, sans passer par
            le salon.
          </p>
          <label class="field">
            <span>Lien de la carte</span>
            <input
              type="text"
              bind:value={input}
              placeholder="https://card.planete-pyro.com/c/…"
              spellcheck="false"
              onkeydown={(e) => e.key === 'Enter' && add()}
            />
          </label>
          <label class="field">
            <span>Nom (facultatif)</span>
            <input type="text" bind:value={inputName} placeholder="Marie Dupont" spellcheck="false" />
          </label>
          <label class="field">
            <span>Rôle sur ce plan</span>
            <select bind:value={inputRole} aria-label="Rôle de la carte sur ce plan">
              <option value="terrain">Terrain — lecture seule + localisation</option>
              <option value="bureau">Bureau — envoi des plans en temps réel</option>
            </select>
          </label>
          <button class="primary" onclick={add} disabled={busy || !input.trim()}>
            {busy ? '…' : 'Autoriser sur ce plan'}
          </button>
        </section>

        <section>
          <h3>Comptes inscrits</h3>
          {#if !remoteId}
            <p class="note">Envoyez d’abord ce plan au serveur : les inscriptions y sont rattachées.</p>
          {/if}
          {#if cards.length}
            <ul class="cards">
              {#each cards as card (card.sub)}
                <li>
                  <div class="who">
                    <strong>{card.name || card.sub.slice(0, 8)}</strong>
                    <span class="monospace">{card.sub.slice(0, 10)}…</span>
                  </div>
                  <div class="plans">
                    {#each card.plans as p (p.id + p.role)}
                      <span class="plan" class:here={p.id === currentPlan}>
                        {p.titre || p.id}
                        <em>{p.role}</em>
                        {#if p.id === currentPlan && remoteId}
                          <button class="link" onclick={() => remove(card.sub, p.role)} disabled={busy}>
                            retirer
                          </button>
                        {/if}
                      </span>
                    {/each}
                  </div>
                  <div class="meta">vu {ago(card.lastSeen)}</div>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="note">Aucune carte inscrite. Ouvrez un salon d’inscription depuis le panneau Terrain.</p>
          {/if}
        </section>
      {/if}

      {#if error}<p class="error">{error}</p>{/if}
      {#if status}<p class="ok">{status}</p>{/if}
    </div>

    <footer>
      <button class="link" onclick={onSettings}>Réglages du serveur</button>
      <span class="spacer"></span>
      <button class="link" onclick={() => run(refresh)} disabled={busy || !ready}>Rafraîchir</button>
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
    width: 400px;
    max-width: 100%;
    max-height: calc(100vh - 24px);
    display: flex;
    flex-direction: column;
    background: var(--panel, #fff);
    border-radius: 14px;
    box-shadow: 0 18px 40px rgba(0, 0, 0, 0.18);
    overflow: hidden;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 16px;
    border-bottom: 1px solid var(--line, #eee);
  }
  h2 {
    font-size: 0.95rem;
    font-weight: 600;
    margin: 0;
  }
  .close {
    border: 0;
    background: transparent;
    font-size: 1.3rem;
    line-height: 1;
    cursor: pointer;
    color: inherit;
  }
  .body {
    padding: 14px 16px;
    overflow-y: auto;
  }
  section + section {
    margin-top: 18px;
    padding-top: 14px;
    border-top: 1px solid var(--line, #f0f0f0);
  }
  h3 {
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #8a8a8a;
    margin: 0 0 8px;
    font-weight: 600;
  }
  .note {
    font-size: 0.78rem;
    line-height: 1.45;
    color: #6d6d6d;
    margin: 6px 0 10px;
  }
  .field {
    display: block;
    margin-bottom: 10px;
  }
  .field > span {
    display: block;
    font-size: 0.75rem;
    color: #8a8a8a;
    margin-bottom: 4px;
  }
  .field input,
  .field select {
    width: 100%;
    padding: 8px 10px;
    border: 1px solid var(--line, #ddd);
    border-radius: 8px;
    font: inherit;
    font-size: 0.82rem;
    background: #fff;
    color: #111;
  }
  .primary {
    padding: 9px 14px;
    border: 0;
    border-radius: 9px;
    background: var(--accent, #111);
    color: #fff;
    font: inherit;
    font-size: 0.82rem;
    cursor: pointer;
  }
  .primary:disabled,
  .link:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .cards {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .cards li {
    border: 1px solid var(--line, #ececec);
    border-radius: 10px;
    padding: 9px 11px;
  }
  .who {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    font-size: 0.83rem;
  }
  .plans {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 6px;
  }
  .plan {
    font-size: 0.72rem;
    background: #f4f2ee;
    border-radius: 6px;
    padding: 3px 7px;
    color: #555;
  }
  .plan.here {
    background: #eef4ff;
    color: #1d4ed8;
  }
  .plan em {
    font-style: normal;
    opacity: 0.65;
    margin-left: 4px;
  }
  .meta {
    font-size: 0.72rem;
    color: #9a9a9a;
    margin-top: 6px;
  }
  .monospace {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.75rem;
    color: #777;
  }
  .link {
    border: 0;
    background: transparent;
    color: inherit;
    text-decoration: underline;
    cursor: pointer;
    font: inherit;
    font-size: 0.72rem;
    padding: 0 2px;
  }
  .error {
    margin-top: 10px;
    font-size: 0.78rem;
    color: #b91c1c;
  }
  .ok {
    margin-top: 10px;
    font-size: 0.78rem;
    color: #15803d;
  }
  footer {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 16px;
    border-top: 1px solid var(--line, #eee);
    font-size: 0.75rem;
  }
  footer .spacer {
    flex: 1;
  }
</style>
