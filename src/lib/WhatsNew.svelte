<script lang="ts">
  import raw from '../../CHANGELOG.md?raw';
  import { updater } from './updater.svelte';
  import { changelogFor } from './changelog';

  const entry = $derived(updater.freshVersion ? changelogFor(updater.freshVersion, raw) : null);
  // la localisation terrain a sa propre illustration animée (QR scanné -> boussole)
  const showTerrain = $derived(/^0\.5\.[0-5]$/.test(entry?.version ?? ''));
  // 0.5.6 : tracé réparti équidistant + étiquette de distance masquable
  const showSpread = $derived(entry?.version === '0.5.6');

  /** Motif de QR décoratif, déterministe : aucun code n'est encodé ici. */
  const MODULES: [number, number][] = (() => {
    const SIZE = 29;
    const finder = (x: number, y: number) =>
      (x < 7 && y < 7) || (x > 21 && y < 7) || (x < 7 && y > 21);
    const out: [number, number][] = [];
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        if (finder(x, y)) continue;
        if ((x * 7 + y * 13 + ((x * y) % 5)) % 3 === 0) out.push([x, y]);
      }
    }
    return out;
  })();
</script>

{#if updater.freshVersion && entry}
  <div class="news" role="dialog" aria-label={`Nouveautés de la version ${entry.version}`}>
    <header>
      <span class="tag">Nouveautés</span>
      <strong>Version {entry.version}</strong>
      {#if entry.date}<span class="date">{entry.date}</span>{/if}
      <button class="close" aria-label="Fermer" onclick={() => updater.dismissFresh()}>×</button>
    </header>

    <div class="body">
      {#if showSpread}
        <div class="illus" aria-hidden="true">
          <svg class="spread" viewBox="0 0 120 78">
            <path class="trace" d="M8 62 L48 22 L78 48 L112 28" pathLength="100" />
            <g class="pin">
              <circle cx="8" cy="62" r="3.2" style="--i:0" />
              <circle cx="32" cy="38" r="3.2" style="--i:1" />
              <circle cx="56.5" cy="29.5" r="3.2" style="--i:2" />
              <circle cx="83" cy="45" r="3.2" style="--i:3" />
              <circle cx="112" cy="28" r="3.2" style="--i:4" />
            </g>
            <g class="ds">
              <rect x="18" y="14" width="28" height="11" rx="3" />
              <text x="32" y="22">20 m</text>
            </g>
          </svg>
        </div>
      {:else if showTerrain}
        <div class="illus" aria-hidden="true">
          <svg class="qr" viewBox="0 0 29 29">
            <g fill="#fff">
              {#each [[0, 0], [22, 0], [0, 22]] as [fx, fy]}
                <path d={`M${fx} ${fy}h7v7h-7z M${fx + 1} ${fy + 1}v5h5v-5z`} fill-rule="evenodd" />
                <rect x={fx + 2} y={fy + 2} width="3" height="3" />
              {/each}
              {#each MODULES as [x, y]}
                <rect x={x} y={y} width="1" height="1" />
              {/each}
            </g>
            <rect class="scan" x="0" y="0" width="29" height="2" />
          </svg>

          <svg class="compass" viewBox="0 0 100 100">
            <circle class="ring" cx="50" cy="50" r="45" />
            <g class="ptr">
              <circle class="dot" cx="50" cy="4" r="4.2" />
              <path class="arrow" d="M50 64V33M38 45l12-13 12 13" />
            </g>
          </svg>
        </div>
      {/if}

      {#each entry.groups as group}
        <p class="group">{group.title}</p>
        <ul>
          {#each group.items as item}
            <li>{item}</li>
          {/each}
        </ul>
      {/each}
    </div>

    <button class="ok" onclick={() => updater.dismissFresh()}>J’ai lu</button>
  </div>
{/if}

<style>
  .news {
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    z-index: 910;
    width: min(460px, calc(100vw - 48px));
    max-height: 80vh;
    display: flex;
    flex-direction: column;
    padding: 18px 20px 16px;
    border-radius: 16px;
    border: 1px solid var(--border-card, #e4e4e4);
    background: #fff;
    box-shadow: 0 24px 70px rgba(0, 0, 0, 0.28);
  }

  header {
    display: flex;
    align-items: center;
    gap: 7px;
    margin-bottom: 8px;
  }

  .tag {
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    color: #a35c14;
    background: var(--accent-light, #fdeedd);
    border-radius: 999px;
    padding: 3px 9px;
  }

  header strong {
    font-size: 15px;
    color: var(--text-primary);
  }

  .date {
    font-size: 11.5px;
    color: var(--text-muted);
    margin-left: auto;
  }

  .close {
    border: 0;
    background: none;
    cursor: pointer;
    font-size: 20px;
    line-height: 1;
    color: var(--text-muted);
    padding: 0 2px;
  }

  .body {
    overflow-y: auto;
    margin-bottom: 12px;
  }

  /* ---- illustration animée : QR scanné puis boussole ---- */
  .illus {
    position: relative;
    height: 130px;
    margin: 2px 0 12px;
    border-radius: 12px;
    background: radial-gradient(circle at 50% 40%, #1f1f1f, #0b0b0b 72%);
    overflow: hidden;
  }

  .illus svg {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 96px;
    height: 96px;
    transform: translate(-50%, -50%);
  }

  .qr {
    animation: qrCycle 9s ease-in-out infinite;
  }

  .scan {
    fill: #ffb968;
    filter: drop-shadow(0 0 4px #ffb968);
    animation: scanY 9s ease-in-out infinite;
  }

  .compass {
    animation: compassCycle 9s ease-in-out infinite;
  }

  .ring {
    fill: none;
    stroke: #2e2e2e;
    stroke-width: 2.5;
  }

  .ptr {
    transform-box: view-box;
    transform-origin: 50px 50px;
    animation: aim 9s cubic-bezier(0.4, 0, 0.2, 1) infinite;
  }

  .arrow {
    fill: none;
    stroke: #fff;
    stroke-width: 8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .dot {
    fill: #8a8a8a;
    animation: dotLight 9s linear infinite;
  }

  @keyframes compassCycle {
    0%, 44% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
    52%, 84% { opacity: 0; transform: translate(-50%, -50%) scale(0.92); }
    100% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
  }

  @keyframes qrCycle {
    0%, 44% { opacity: 0; transform: translate(-50%, -50%) scale(0.92); }
    52%, 84% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
    100% { opacity: 0; transform: translate(-50%, -50%) scale(0.92); }
  }

  @keyframes scanY {
    0%, 52% { opacity: 0; transform: translateY(1px); }
    56% { opacity: 1; }
    84% { opacity: 1; transform: translateY(26px); }
    88%, 100% { opacity: 0; transform: translateY(1px); }
  }

  @keyframes aim {
    0% { transform: rotate(-108deg); }
    22% { transform: rotate(-96deg); }
    40% { transform: rotate(0deg); }
    52% { transform: rotate(0deg); }
    60% { transform: rotate(-108deg); }
    100% { transform: rotate(-108deg); }
  }

  @keyframes dotLight {
    0%, 34% { fill: #8a8a8a; }
    40%, 48% { fill: #fff; }
    56%, 100% { fill: #8a8a8a; }
  }

  @media (prefers-reduced-motion: reduce) {
    .scan, .ptr, .dot { animation: none; }
    .qr { display: none; }
    .compass { animation: none; opacity: 1; }
  }

  /* ---- illustration animée : tracé puis répartition équidistante ---- */
  .illus .spread {
    width: 130px;
    height: 85px;
    animation: spreadCycle 5s ease-in-out infinite;
  }

  .trace {
    fill: none;
    stroke: #fca04b;
    stroke-width: 3;
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke-dasharray: 100;
    stroke-dashoffset: 100;
    animation: drawTrace 5s cubic-bezier(0.3, 0, 0.4, 1) infinite;
  }

  .pin circle {
    fill: #fff;
    opacity: 0;
    transform-box: fill-box;
    transform-origin: center;
    animation: popPin 5s cubic-bezier(0.34, 1.56, 0.64, 1) infinite;
    animation-delay: calc(1.5s + var(--i) * 0.28s);
  }

  .ds {
    opacity: 0;
    animation: dsFlash 5s ease-in-out infinite;
    animation-delay: 3.1s;
  }

  .ds rect {
    fill: #1f1f1f;
    stroke: #fca04b;
    stroke-width: 1;
  }

  .ds text {
    fill: #fff;
    font-size: 7px;
    font-weight: 600;
    text-anchor: middle;
  }

  @keyframes spreadCycle {
    0% { opacity: 0; }
    3%, 92% { opacity: 1; }
    97%, 100% { opacity: 0; }
  }

  @keyframes drawTrace {
    0% { stroke-dashoffset: 100; }
    28%, 100% { stroke-dashoffset: 0; }
  }

  @keyframes popPin {
    0% { opacity: 0; transform: scale(0); }
    4% { opacity: 1; transform: scale(1.25); }
    7%, 100% { opacity: 1; transform: scale(1); }
  }

  @keyframes dsFlash {
    0%, 5% { opacity: 0; }
    12%, 48% { opacity: 1; }
    60%, 100% { opacity: 0; }
  }

  @media (prefers-reduced-motion: reduce) {
    .spread, .trace, .pin circle, .ds { animation: none; }
    .spread { opacity: 1; }
    .trace { stroke-dashoffset: 0; }
    .pin circle { opacity: 1; }
  }

  .group {
    margin: 10px 0 4px;
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.4px;
    color: var(--text-muted);
  }

  ul {
    margin: 0;
    padding-left: 18px;
  }

  li {
    font-size: 13px;
    line-height: 1.4;
    color: var(--text-secondary);
    margin-bottom: 4px;
  }

  .ok {
    border: 1px solid var(--accent);
    background: var(--accent);
    color: #fff;
    font-weight: 600;
    font-size: 13.5px;
    font-family: inherit;
    border-radius: 9px;
    padding: 9px;
    cursor: pointer;
  }
</style>
