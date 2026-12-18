import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AsentumProvider, ConnectButton, useAsentum, useBalance, useContract, useWallet, useRpc, ase1ToHex } from '@asentum/connect';
import { AseVaultWalletProvider, WalletChooser, shortAddress, useAseVault } from './aseVault.jsx';
import './aseplay-cyber.css';
import NamesMarketplace from './NamesMarketplace.jsx';
import PlayPresale, { PlayPresalePromo } from './PlayPresale.jsx';

const WormholeCity = lazy(() => import('./WormholeCity.jsx'));

// Wormhole City production frontend is pinned to the current V12 deployment, matching the control center.

// Set VITE_ASEBET_CONTRACT_ADDRESS to the contract you deployed from contracts/ase-flip.js.
const CONTRACT_ADDRESS = String(import.meta.env.VITE_ASEBET_CONTRACT_ADDRESS || '').trim();
const WORMHOLE_CONTRACT_ADDRESS = 'ase1evme33asdn5mmz6v53zug0wvv6vnc7e7sep805';
const NAMES_MARKETPLACE_CONTRACT_ADDRESS = String(import.meta.env.VITE_NAMES_MARKETPLACE_CONTRACT_ADDRESS || 'ase10d2gjp9kyme40ynfsesm9xwpntnjs42m3zzfuk').trim(); // testnet Names Marketplace deployment
const NAME_REGISTRY_CONTRACT_ADDRESS = 'ase1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqty736ey';
const DAILY_REWARD_WINS_URL = String(import.meta.env.VITE_DAILY_REWARD_API_URL || '').trim();
const EXPLORER_BASE = 'https://explorer.asentum.com';
const ASENTUM_RPC_URL = String(import.meta.env.VITE_ASENTUM_RPC_URL || 'https://testnet.asentum.com').trim().replace(/\/+$/, '');
const WEI_PER_ASE = 10n ** 18n;
const PENDING_STORAGE_KEY = 'aseflip:v3:pending-round';
const STATS_STORAGE_KEY = 'aseflip:v3:player-stats';
const ASSUMED_BLOCK_SECONDS = 2; // only used if the contract's getBlock() view is unavailable
const STAKE_CHIPS = ['2.5', '5', '10', '25', '50', '100', '200'];
const MULTIPLIER_CHIPS = [1.5, 2, 2.5, 3, 4, 5, 10, 25];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseAseToWei(input) {
  const text = String(input ?? '').trim();
  if (!/^\d+(?:\.\d{1,18})?$/.test(text)) throw new Error('Enter an ASE amount with up to 18 decimals.');
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole) * WEI_PER_ASE + BigInt((fraction + '0'.repeat(18)).slice(0, 18) || '0');
}

function formatWei(value, decimals = 2) {
  try {
    const wei = BigInt(String(value ?? '0'));
    const negative = wei < 0n;
    const absolute = negative ? -wei : wei;
    const whole = absolute / WEI_PER_ASE;
    const fractional = String(absolute % WEI_PER_ASE).padStart(18, '0').slice(0, decimals);
    return `${negative ? '-' : ''}${whole}${decimals ? `.${fractional.padEnd(decimals, '0')}` : ''}`;
  } catch {
    return decimals ? `0.${'0'.repeat(decimals)}` : '0';
  }
}

function randomHex(bytes) {
  const values = new Uint8Array(bytes);
  window.crypto.getRandomValues(values);
  return Array.from(values, (b) => b.toString(16).padStart(2, '0')).join('');
}

function loadPending() {
  try {
    const raw = window.localStorage.getItem(PENDING_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function savePending(round) {
  try {
    if (round) window.localStorage.setItem(PENDING_STORAGE_KEY, JSON.stringify(round));
    else window.localStorage.removeItem(PENDING_STORAGE_KEY);
  } catch (error) {
    console.warn('Could not persist the pending round locally:', error);
  }
}

// The contract rolls 0-9999 and you win if roll < winChanceBps. This turns the roll into the
// multiplier it "reached", in hundredths. It is exactly equivalent: shown >= target <=> win.
function shownHundredths(roll, chanceBps, multH) {
  return Math.floor((Number(chanceBps) * Number(multH)) / (Number(roll) + 1));
}
const formatX = (hundredths) => (hundredths >= 100000 ? '1000x+' : `${(hundredths / 100).toFixed(2)}x`);

const ROUND_STEPS = ['Stake', 'Wait', 'Reveal', 'Result'];
const PHASE_PROGRESS = { idle: -1, approve: 0, wait: 1, reveal: 2, done: 3 };

function RoundSteps({ phase, outcome }) {
  const progress = PHASE_PROGRESS[phase] ?? -1;
  if (progress < 0) return null;

  return (
    <div className={`aseflip-round-steps ${phase === 'done' ? 'is-finished' : ''}`} role="group" aria-label="Round progress">
      {ROUND_STEPS.map((label, index) => {
        const isResult = phase === 'done' && index === 3;
        const complete = index < progress || isResult;
        const active = index === progress && phase !== 'done';
        const resultClass = isResult ? (outcome === true ? 'is-win' : outcome === false ? 'is-loss' : 'is-neutral') : '';

        return (
          <React.Fragment key={label}>
            <div
              className={`aseflip-round-step ${complete ? 'is-complete' : ''} ${active ? 'is-active' : ''} ${isResult ? 'is-result' : ''} ${resultClass}`}
              aria-current={active ? 'step' : undefined}
            >
              <span className="aseflip-round-step-marker" aria-hidden="true">
                <span>{complete ? '✓' : index + 1}</span>
              </span>
              <span className="aseflip-round-step-label">{label}</span>
            </div>
            {index < ROUND_STEPS.length - 1 && (
              <span className={`aseflip-round-connector ${index < progress ? 'is-complete' : ''}`} aria-hidden="true">
                <span />
              </span>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

function Chip({ active = false, onClick, children, disabled = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold font-mono border transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
        active ? 'bg-indigo-500/20 border-indigo-400/60 text-indigo-200' : 'bg-[#050711] border-slate-800 text-slate-400 hover:border-indigo-500/40 hover:text-slate-200'
      }`}
    >{children}</button>
  );
}

function InfoModal({ onClose }) {
  useEffect(() => {
    const onKeyDown = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm px-4" onClick={onClose} role="dialog" aria-modal="true" aria-label="How results work">
      <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-[#0b0e1d] p-6 shadow-2xl space-y-4" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-black uppercase tracking-widest text-indigo-300">How results work</h2>
          <button onClick={onClose} aria-label="Close" className="text-slate-500 hover:text-white text-lg leading-none cursor-pointer">×</button>
        </div>

        <ol className="space-y-3 text-xs text-slate-300 leading-relaxed list-decimal list-inside marker:text-indigo-400 marker:font-bold">
          <li><span className="font-bold text-white">Choose your stake and target multiplier.</span> The higher the target, the lower your win chance. Your ASE goes straight to the smart contract; the website does not need a game server.</li>
          <li><span className="font-bold text-white">Wait a few blocks.</span> The contract only allows the result to be drawn after a short delay.</li>
          <li><span className="font-bold text-white">Reveal the result.</span> You submit a second transaction to request settlement. Anyone can also call the permissionless settlement method once it is available.</li>
          <li><span className="font-bold text-white">Fee on each completed play.</span> The fee is 10% of your stake on both wins and losses. Unresolved plays that are refunded do not pay a fee.</li>
        </ol>

        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-[11px] text-amber-200/90 leading-relaxed">
          <span className="font-bold">Testnet warning:</span> results use block timestamp/number data. A technical player may predict or grind outcomes, and refunding an unresolved play after the deadline creates an opt-out risk. This is not provably fair and is not safe for real-value play.
        </div>

        <div className="text-[11px] text-slate-400 leading-relaxed">
          You can check the bankroll and every round yourself on the Asentum explorer
          {CONTRACT_ADDRESS && (
            <>
              {': '}
              <a href={`${EXPLORER_BASE}/address/${CONTRACT_ADDRESS}`} target="_blank" rel="noreferrer" className="text-cyan-300 underline hover:text-cyan-200">view the contract</a>
            </>
          )}
          .
        </div>

        <button onClick={onClose} className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-500 py-2.5 text-xs font-black uppercase tracking-wider text-white transition cursor-pointer">Got it</button>
      </div>
    </div>
  );
}



const PLAY_BUY_URL = 'https://asepad.fun/asedex/terminal/asedex/85170';
const PLAY_AURAS_URL = 'https://www.auras.finance/t/ase190dqr38p6mtpv54pv3nnfjgrtlw4m9ur0xk7zp?dex=auras';
const PLAY_LAUNCH_POPUP_KEY = 'aseplay:play-token-claims-live-dismissed';

function PlayLaunchPopup({ onClose, onClaim }) {
  useEffect(() => {
    const handleKeyDown = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[135] flex items-center justify-center overflow-y-auto bg-[#020611]/88 p-4 text-center backdrop-blur-xl sm:p-6"
      role="presentation"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <section
        className="relative my-auto w-full max-w-[35rem] overflow-hidden rounded-[1.8rem] border border-cyan-300/35 bg-[#071426]/[0.98] text-left shadow-[0_30px_110px_rgba(0,0,0,0.75),0_0_75px_rgba(34,211,238,0.16)]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="play-launch-popup-title"
      >
        <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-cyan-300 to-sky-500" />
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_0%,rgba(34,211,238,0.16),transparent_58%)]" />
        <div className="relative p-5 sm:p-8">
          <header className="flex items-center justify-between gap-3 border-b border-white/10 pb-4">
            <div className="flex min-w-0 items-center gap-3">
              <img src="/ase-play-logo-icon.png" alt="" className="h-9 w-auto drop-shadow-[0_0_14px_rgba(34,211,238,0.42)]" />
              <div className="min-w-0">
                <p className="truncate text-[10px] font-black tracking-[0.22em] text-cyan-200">ASE-PLAY</p>
                <p className="truncate text-[9px] font-bold tracking-[0.16em] text-slate-500">TOKEN 001 · ASENTUM</p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/25 bg-emerald-300/10 px-3 py-1.5 text-[9px] font-black tracking-[0.14em] text-emerald-200">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-300 shadow-[0_0_9px_rgba(110,231,183,0.9)]" />
                TOKEN + CLAIMS LIVE
              </span>
              <button type="button" onClick={onClose} aria-label="Close launch announcement" className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-xl leading-none text-slate-400 transition hover:border-cyan-300/40 hover:text-white">×</button>
            </div>
          </header>

          <div className="mx-auto mt-7 flex h-20 w-20 items-center justify-center rounded-[1.5rem] border border-cyan-200/30 bg-gradient-to-br from-cyan-300/15 to-blue-500/10 text-4xl font-black text-cyan-100 shadow-[0_0_40px_rgba(34,211,238,0.14)]">
            P<span className="text-cyan-300">✦</span>
          </div>
          <p className="mt-6 text-center text-[9px] font-black tracking-[0.3em] text-cyan-300">THE LAUNCH IS HERE</p>
          <h2 id="play-launch-popup-title" className="mt-2 text-center text-3xl font-black leading-tight tracking-[-0.055em] text-white sm:text-4xl">
            $PLAY TOKEN AND <span className="text-cyan-300">CLAIM IS LIVE</span>
          </h2>
          <p className="mx-auto mt-3 max-w-md text-center text-sm leading-6 text-slate-400">
            The $PLAY token is live on Asentum, and buyer claims are now open. Trade on AseDex or connect the wallet that holds your allocation to claim.
          </p>

          <div className="mx-auto mt-6 max-w-sm rounded-2xl border border-cyan-300/20 bg-cyan-300/[0.06] px-5 py-4 text-center">
            <p className="text-[9px] font-black tracking-[0.2em] text-cyan-200">MARKET LAUNCH PRICE</p>
            <p className="mt-1 text-3xl font-black tracking-tight text-white">0.007 <span className="text-base font-extrabold text-cyan-300">ASE / PLAY</span></p>
          </div>

          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <a href={PLAY_BUY_URL} target="_blank" rel="noopener noreferrer" onClick={onClose} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-cyan-200/50 bg-gradient-to-r from-cyan-300 to-sky-400 px-4 py-3 text-center text-[10px] font-black tracking-[0.12em] text-[#031321] shadow-[0_8px_28px_rgba(34,211,238,0.18)] transition hover:-translate-y-0.5 hover:brightness-110">
              BUY $PLAY ON ASEDEX <span aria-hidden="true">↗</span>
            </a>
            <button type="button" onClick={onClaim} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-cyan-300/35 bg-[#0c263b] px-4 py-3 text-center text-[10px] font-black tracking-[0.12em] text-cyan-100 transition hover:-translate-y-0.5 hover:border-cyan-200/70 hover:bg-[#12324b]">
              CLAIM YOUR PLAY <span aria-hidden="true">→</span>
            </button>
          </div>
          <p className="mt-4 text-center text-[10px] text-slate-500">
            Also listed on <a href={PLAY_AURAS_URL} target="_blank" rel="noopener noreferrer" className="font-bold text-cyan-300 underline decoration-cyan-300/40 underline-offset-4">Auras Finance ↗</a>
          </p>
          <p className="mt-3 text-center text-[9px] leading-5 text-slate-600">Use the wallet that participated in the presale to view your recorded allocation and available claim releases.</p>
        </div>
      </section>
    </div>
  );
}


function pageFromPath(pathname) {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (path === '/Games' || path === '/casino') return 'casino';
  if (path === '/Games/aseflip' || path === '/group/aseflip' || path === '/game/aseflip' || path === '/casino/group/aseflip') return 'aseflip';
  if (path === '/Games/wormhole-city' || path === '/game/wormhole-city' || path === '/casino/game/wormhole-city') return 'wormhole';
  if (path === '/game/minebet' || path === '/casino/game/minebet') return 'minebet';
  if (path === '/play-presale' || path === '/presale') return 'presale';
  if (path === '/names' || path === '/marketplace/names') return 'names';
  return 'lobby';
}

const PAGE_PATHS = {
  lobby: '/',
  casino: '/Games',
  aseflip: '/Games/aseflip',
  wormhole: '/Games/wormhole-city',
  minebet: '/game/minebet',
  names: '/names',
  presale: '/play-presale',
};

const SUPPORT_LINKS = {
  telegram: 'https://t.me/aseplay_officialchat',
  x: 'https://x.com/Paul_cryptz',
};

function SupportLinks({ compact = false }) {
  return (
    <div className={`asecasino-social-row ${compact ? 'compact' : ''}`}>
      <a className="asecasino-social-link" href={SUPPORT_LINKS.telegram} target="_blank" rel="noopener noreferrer" aria-label="Join the official ASE-PLAY Telegram chat" title="Telegram">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" /></svg>
        <span>Telegram</span>
      </a>
      <a className="asecasino-social-link" href={SUPPORT_LINKS.x} target="_blank" rel="noopener noreferrer" aria-label="Contact the developer on X" title="X">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" /></svg>
        <span>X</span>
      </a>
    </div>
  );
}

function AsePlayLobby({ page, onNavigate, playerStats, pending, connected = false, walletAddress = '', openConnect = () => {}, onOpenClaims = () => {} }) {
  const [search, setSearch] = useState('');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => { try { return window.localStorage.getItem('asecasino:sidebar-collapsed') === 'true'; } catch { return false; } });
  const [utilityPanel, setUtilityPanel] = useState('');
  const [gameCategory, setGameCategory] = useState('all');
  const categoryTabsRef = useRef(null);
  const toastRef = useRef(null);
  const [pageAnimating, setPageAnimating] = useState(false);
  useEffect(() => {
    setPageAnimating(true);
    const timer = window.setTimeout(() => setPageAnimating(false), 420);
    return () => window.clearTimeout(timer);
  }, [page]);

  const triggerSidebarFeedback = (event) => {
    const button = event.currentTarget;
    const icon = button?.querySelector(':scope > span:first-child');
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!reduceMotion && icon?.animate) {
      icon.animate(
        [
          { transform: 'scale(1) rotate(0deg)' },
          { transform: 'scale(.78) rotate(-9deg)' },
          { transform: 'scale(1.16) rotate(5deg)' },
          { transform: 'scale(1) rotate(0deg)' },
        ],
        { duration: 430, easing: 'cubic-bezier(.2,.8,.2,1)' },
      );
    }

    const fx = window.SakugaFX;
    if (!reduceMotion && fx && !fx.calm && typeof fx.ticks === 'function') {
      const bounds = button.getBoundingClientRect();
      const x = bounds.left + Math.min(25, bounds.width * 0.18);
      const y = bounds.top + bounds.height / 2;
      fx.ticks(x, y, { dir: -Math.PI / 2, n: 4, r: 2.2, len: 8, life: 0.24 });
      fx.burst?.(x, y, { r: 18, spikes: 8, life: 0.25 });
    }
  };

  const navigateFromSidebar = (event, nextPage, label) => {
    triggerSidebarFeedback(event);
    toastRef.current?.show(`${label} opened`);
    onNavigate(nextPage);
  };
  useEffect(() => { try { window.localStorage.setItem('asecasino:sidebar-collapsed', String(sidebarCollapsed)); } catch { /* local preference only */ } }, [sidebarCollapsed]);
  useEffect(() => {
    const tabs = categoryTabsRef.current;
    if (!tabs) return undefined;
    const handleCategoryChange = (event) => {
      const nextCategory = String(event.detail?.value || 'all');
      const label = String(event.detail?.label || 'Game category changed');
      setGameCategory(nextCategory);
      toastRef.current?.show(`Showing ${label}`);
    };
    tabs.addEventListener('change', handleCategoryChange);
    return () => tabs.removeEventListener('change', handleCategoryChange);
  }, []);
  const searchRef = useRef(null);
  useEffect(() => {
    const handleSlashShortcut = (event) => {
      const target = event.target;
      const editing = target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if (event.key === '/' && !editing && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleSlashShortcut);
    return () => window.removeEventListener('keydown', handleSlashShortcut);
  }, []);
  const games = [
    {
      id: 'aseflip',
      title: 'ASE Flip',
      preview: '/Ase_flip.png',
      status: 'AVAILABLE',
      type: 'ASE-PLAY ORIGINAL',
      description: 'A quick native-ASE flip game. Choose your stake and target multiplier, then follow the on-chain round flow.',
      action: 'Play now',
      tags: ['Native ASE', 'Testnet'],
    },
    {
      id: 'wormhole',
      title: 'Wormhole City',
      preview: '/worm_hole_city.png',
      status: 'AVAILABLE',
      type: 'ASE-PLAY ORIGINAL',
      description: 'Practice Play is temporarily under maintenance. The live arena lobby remains open for testing: 10 ASE entry, minimum three players. Guide your wormhole, compete, and share your lobby feedback.',
      action: 'Open game',
      tags: ['Cartoon Town', 'Testnet'],
    },
    {
      id: 'minebet',
      title: 'Mine$Bet',
      preview: '/Mineebet.png',
      status: 'AVAILABLE',
      type: 'COMMUNITY GAME',
      description: 'A multiplayer game by the Mine$Bet team. Entry is 5 ASE per round. Supports desktop and mobile controls.',
      action: 'Play multiplayer',
      tags: ['Multiplayer', '5 ASE entry'],
    },
    {
      id: 'chickenroad',
      title: 'ASE Chicken Road',
      preview: '/ase-chicken-road-banner.jpg',
      status: 'PARTNER',
      type: 'PARTNER GAME',
      description: 'Choose Demo, native ASE or ASEPAD mode, cross the road, and cash out before you crash.',
      action: 'Play now',
      externalPath: '/games/asechickenroad',
      tags: ['Demo · ASE · ASEPAD', 'External game'],
    },
  ];
  const query = search.trim().toLowerCase();
  const filteredGames = games.filter((game) => {
    const isOriginal = game.id === 'aseflip' || game.id === 'wormhole';
    const matchesCategory = gameCategory === 'all'
      || (gameCategory === 'originals' && isOriginal)
      || (gameCategory === 'more' && !isOriginal);
    const matchesSearch = `${game.title} ${game.type} ${game.description} ${game.tags.join(' ')}`.toLowerCase().includes(query);
    return matchesCategory && matchesSearch;
  });

  return (
    <div className={`asecasino-shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <aside id="aseplay-sidebar" className={`asecasino-sidebar ${sidebarCollapsed ? 'is-collapsed' : ''}`} aria-label="ASE-PLAY navigation">
        <div className="asecasino-sidebar-top">
          <div className="asecasino-sidebar-caption">PLATFORM</div>
          <button type="button" className="asecasino-sidebar-toggle" onClick={(event) => { triggerSidebarFeedback(event); setSidebarCollapsed((value) => !value); }} aria-controls="aseplay-sidebar" aria-expanded={!sidebarCollapsed} aria-label={sidebarCollapsed ? 'Expand platform sidebar' : 'Collapse platform sidebar'} title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}>{sidebarCollapsed ? '»' : '«'}</button>
        </div>
        <div className="asecasino-nav-group">
          <button type="button" title="Lobby" className={`asecasino-nav-item ${page === 'lobby' ? 'is-active' : ''}`} onClick={(event) => navigateFromSidebar(event, 'lobby', 'Lobby')}>
            <span aria-hidden="true">⌂</span><span>Lobby</span>
          </button>
          <button type="button" title="All games" className={`asecasino-nav-item ${page === 'casino' ? 'is-active' : ''}`} onClick={(event) => navigateFromSidebar(event, 'casino', 'All games')}>
            <span aria-hidden="true">▦</span><span>All games</span>
          </button>
          <button type="button" title="Names Marketplace" className={`asecasino-nav-item ${page === 'names' ? 'is-active' : ''}`} onClick={(event) => navigateFromSidebar(event, 'names', 'Names Marketplace')}>
            <span aria-hidden="true">＠</span><span>Names Marketplace</span>
          </button>
          <button type="button" title="$PLAY Token & Claims" className={`asecasino-nav-item play-presale-nav-item ${page === 'presale' ? 'is-active' : ''}`} onClick={(event) => navigateFromSidebar(event, 'presale', '$PLAY Token & Claims')}>
            <span className="play-presale-nav-flame" aria-hidden="true">
              <svg viewBox="0 0 24 30" focusable="false">
                <path className="play-flame-aura" d="M12 1C10 7 4 10 4 18a8 8 0 0 0 16 0c0-5-3-8-5-11 0 5-2 7-3 8-1-5 1-9 0-14Z" />
                <path className="play-flame-outer" d="M12 3C10 8 6 11 6 18a6 6 0 0 0 12 0c0-4-2-7-4-10 0 4-1 6-2 7-1-4 1-8 0-12Z" />
                <path className="play-flame-tongue play-flame-tongue-left" d="M9 24c-3-3-2-7 1-10 0 4 2 5 1 8-.4 1-1 2-2 2Z" />
                <path className="play-flame-tongue play-flame-tongue-right" d="M15 24c3-3 2-7 0-10 0 4-2 5-1 8 .2 1 1 2 1 2Z" />
                <path className="play-flame-core" d="M12 25c-2-2-1-5 0-7 1 2 3 4 1 7-.3.5-.7.5-1 .5Z" />
              </svg>
            </span><span>$PLAY Token & Claims</span>
          </button>
        </div>
        <div className="asecasino-sidebar-caption">WHITEPAPER / ASE-PLAY PDFs</div>
        <div className="asecasino-nav-group">
          <a
            onClick={triggerSidebarFeedback}
            className="asecasino-nav-item asecasino-whitepaper-link"
            href="/ASE-PLAY-Whitepaper-v1.0.pdf"
            target="_blank"
            rel="noopener noreferrer"
            title="Read the ASE-PLAY official whitepaper (PDF)"
            aria-label="Read the ASE-PLAY official whitepaper (PDF)"
          >
            <span aria-hidden="true">▤</span>
            <span>Whitepaper</span>
          </a>
          <a
            onClick={triggerSidebarFeedback}
            className="asecasino-nav-item asecasino-whitepaper-link"
            href="/ASE-PLAY-Project-Overview-final.pdf"
            target="_blank"
            rel="noopener noreferrer"
            title="Read the $PLAY community project overview (PDF)"
            aria-label="Read the $PLAY community project overview (PDF)"
          >
            <span aria-hidden="true">▤</span>
            <span>$PLAY Project Overview</span>
          </a>
        </div>
        <div className="asecasino-sidebar-caption">ASE-PLAY ORIGINALS</div>
        <div className="asecasino-nav-group">
          <button type="button" title="ASE Flip" className={`asecasino-nav-item ${page === 'aseflip' ? 'is-active' : ''}`} onClick={(event) => navigateFromSidebar(event, 'aseflip', 'ASE Flip')}>
            <span className="asecasino-nav-emoji" aria-hidden="true">🪙</span><span>ASE Flip</span><span className="asecasino-nav-dot" />
          </button>
          <button type="button" title="Wormhole City" className={`asecasino-nav-item ${page === 'wormhole' ? 'is-active' : ''}`} onClick={(event) => navigateFromSidebar(event, 'wormhole', 'Wormhole City')}>
            <span className="asecasino-nav-emoji" aria-hidden="true">🕳️</span><span>Wormhole City</span><span className="asecasino-nav-dot" />
          </button>
        </div>
        <div className="asecasino-sidebar-caption">MARKETPLACE</div>
        <div className="asecasino-nav-group">
          <button type="button" title="Names Marketplace" className={`asecasino-nav-item ${page === 'names' ? 'is-active' : ''}`} onClick={(event) => navigateFromSidebar(event, 'names', 'Names Marketplace')}>
            <span className="asecasino-nav-emoji" aria-hidden="true">◎</span>
            <span>Names Marketplace</span>
          </button>
        </div>
        <div className="asecasino-sidebar-caption asecasino-support-caption">DISCOVER & SUPPORT</div>
        <div className="asecasino-nav-group asecasino-support-nav">
          <button type="button" title="Sponsorships" className={`asecasino-nav-item ${utilityPanel === 'sponsorships' ? 'is-active' : ''}`} onClick={(event) => { triggerSidebarFeedback(event); setUtilityPanel('sponsorships'); }}><span aria-hidden="true">✦</span><span>Sponsorships</span></button>
          <button type="button" title="Responsible Gambling" className={`asecasino-nav-item ${utilityPanel === 'responsible' ? 'is-active' : ''}`} onClick={(event) => { triggerSidebarFeedback(event); setUtilityPanel('responsible'); }}><span aria-hidden="true">🛡</span><span>Responsible Gambling</span></button>
          <button type="button" title="Live Support" className={`asecasino-nav-item ${utilityPanel === 'support' ? 'is-active' : ''}`} onClick={(event) => { triggerSidebarFeedback(event); setUtilityPanel('support'); }}><span aria-hidden="true">◉</span><span>Live Support</span></button>
        </div>
        <div className="asecasino-language-item" title="Current language: English"><span aria-hidden="true">文</span><span>Language: English</span></div>
        <SupportLinks compact />
        <div className="asecasino-sidebar-foot">
          <span className="asecasino-network-dot" />
          <div><strong>Asentum Testnet</strong><small>Development environment</small></div>
        </div>
      </aside>

      <main className={`asecasino-content ${pageAnimating ? 'is-entering' : ''}`}>
        <div className={`asecasino-page-heading ${page === 'presale' ? 'play-presale-heading-hidden' : ''}`}>
          <div>
            <div className="asecasino-eyebrow">THE HOME OF GAMING ON ASENTUM</div>
            <h2>{page === 'presale' ? '$PLAY Token & Claims' : page === 'names' ? 'Asentum Names Marketplace' : page === 'casino' ? 'Explore the Ase-play gaming Ecosystem' : 'Welcome to ASE-PLAY'}</h2>
            <p>{page === 'presale' ? 'Explore the live $PLAY token and connect your buyer wallet to view and claim your recorded allocation.' : page === 'names' ? 'Native Asentum @Names trading is in development. The marketplace will open after testing is complete.' : page === 'casino' ? 'Browse games available now and discover what is coming next.' : 'A gaming home on Asentum, bringing together original titles and an expanding catalogue of player experiences.'}</p>
          </div>
{page !== 'names' && page !== 'presale' && (
          <label className="asecasino-search">
            <span aria-hidden="true">⌕</span>
            <input ref={searchRef} value={search} onChange={(event) => setSearch(event.target.value)} type="search" placeholder="Search games" aria-label="Search games" />
            <kbd>/</kbd>
          </label>
          )}
        </div>

        {pending && (
          <div className="asecasino-pending-banner">
            <span aria-hidden="true">⚠</span>
            <div><strong>You have an unfinished ASE Flip round.</strong><p>Return to the game to continue the round or claim a refund if it is eligible.</p></div>
            <button type="button" onClick={() => onNavigate('aseflip')}>Continue round <span aria-hidden="true">↗</span></button>
          </div>
        )}

        {page === 'lobby' && (
          <>
          <section className="asecasino-hero" aria-label="Featured game">
            <div className="asecasino-hero-glow" aria-hidden="true" />
            <div className="asecasino-hero-copy">
              <div className="asecasino-hero-label"><span /> ASE-PLAY ORIGINALS <span className="asecasino-testnet-pill">TESTNET</span></div>
              <h3>Your next game<br /><em>starts here.</em></h3>
              <p>ASE-PLAY is building the home of gaming on Asentum. We develop original games and are expanding into casino-style experiences, prediction markets and a growing catalogue of games from other developers.</p>
              <div className="asecasino-hero-actions">
                <sakuga-button className="asecasino-sakuga-cta" onClick={() => onNavigate('aseflip')}>Play ASE Flip</sakuga-button>
                <sakuga-button variant="secondary" className="asecasino-sakuga-cta is-secondary" onClick={() => onNavigate('casino')}>Explore games</sakuga-button>
              </div>
            </div>
            <div className="asecasino-hero-art" aria-hidden="true">
              <img className="asecasino-hero-logo" src="/ase-play-logo-full.png" alt="" />
              <div className="asecasino-art-label">NATIVE ASE <span>×</span> ASENTUM</div>
            </div>
          </section>

          <PlayPresalePromo onOpen={onOpenClaims} />

          <section className="asecyber-banner" aria-labelledby="asecyber-banner-title">
            <img
              className="asecyber-banner-image"
              src="/asecyber-guardians-banner.png"
              alt="Five ASECYBER GUARDIANS standing together in a neon futuristic city"
              loading="lazy"
              decoding="async"
            />
            <div className="asecyber-banner-shade" aria-hidden="true" />
            <div className="asecyber-banner-frame" aria-hidden="true" />
            <div className="asecyber-banner-copy">
              <span className="asecyber-banner-kicker">ASE-PLAY / NFT COLLECTION</span>
              <h3 id="asecyber-banner-title">ASECYBER GUARDIANS</h3>
              <p><span>NFTs</span><i aria-hidden="true"> // </i>COMING SOON</p>
            </div>
            <span className="asecyber-banner-index" aria-hidden="true">AG / 001</span>
          </section>

          <section className="asecasino-overview" aria-label="Platform overview">
            <div className="asecasino-overview-item"><span className="asecasino-overview-icon">▦</span><div><small>AVAILABLE NOW</small><strong>04 <span>games</span></strong></div></div>
            <div className="asecasino-overview-item"><span className="asecasino-overview-icon violet">✧</span><div><small>IN DEVELOPMENT</small><strong>00 <span>games</span></strong></div></div>
            <div className="asecasino-overview-item"><span className="asecasino-overview-icon green">⌁</span><div><small>NETWORK</small><strong>Asentum <span>Testnet</span></strong></div></div>
          </section>
          </>
        )}

        {page === 'presale' ? (
          <PlayPresale connected={connected} walletAddress={walletAddress} openConnect={openConnect} onBack={() => onNavigate('lobby')} />
        ) : page === 'names' ? (
          <section className="ase-names-coming-soon" aria-labelledby="ase-names-coming-soon-title">
            <div className="ase-names-soon-orbit ase-names-soon-orbit-one" aria-hidden="true" />
            <div className="ase-names-soon-orbit ase-names-soon-orbit-two" aria-hidden="true" />
            <div className="ase-names-soon-topline">
              <span className="ase-names-soon-status"><i aria-hidden="true" /> NATIVE ASENTUM @NAMES</span>
              <span className="ase-names-soon-code">ASE-PLAY / MARKETPLACE 01</span>
            </div>
            <div className="ase-names-soon-center">
              <div className="ase-names-soon-kicker">THE NEXT IDENTITY LAYER</div>
              <h3 id="ase-names-coming-soon-title">COMING <span>SOON</span></h3>
              <div className="ase-names-soon-rule" aria-hidden="true"><span /></div>
              <p>Discover, collect and trade native Asentum names.<br />A new marketplace experience is being prepared for launch.</p>
            </div>
            <div className="ase-names-soon-bottom">
              <span>REGISTERED NAMES ONLY <b>·</b> POWERED BY ASENTUM</span>
              <button type="button" onClick={() => onNavigate('lobby')}>BACK TO ASE-PLAY <span aria-hidden="true">↗</span></button>
            </div>
            <div className="ase-names-soon-watermark" aria-hidden="true">ASE</div>
          </section>
        ) : (
        <section className="asecasino-games-section" aria-labelledby="asecasino-games-title">
          <div className="asecasino-section-heading"><div><div className="asecasino-eyebrow">{page === 'casino' ? 'GAME CATALOGUE' : 'PICK YOUR GAME'}</div><h3 id="asecasino-games-title">{page === 'casino' ? 'All Games' : 'ASE-PLAY Originals'}</h3></div><span>{filteredGames.length} {filteredGames.length === 1 ? 'game' : 'games'}</span></div>
          <div className="asecasino-game-filters">
            <sakuga-tabs ref={categoryTabsRef} label="Game categories" selected="0">
              <option value="all">ALL GAMES</option>
              <option value="originals">ASE ORIGINALS</option>
              <option value="more">MORE GAMES</option>
            </sakuga-tabs>
          </div>
          <div className="asecasino-game-grid">
            {filteredGames.map((game) => (
              <button key={game.id} type="button" className={`asecasino-game-card ${game.id === 'wormhole' ? 'wormhole-card' : game.id === 'minebet' ? 'minebet-card' : game.id === 'chickenroad' ? 'chickenroad-card' : 'flip-card'}`} onClick={() => game.externalPath ? window.location.assign(game.externalPath) : onNavigate(game.id)}>
                <div className={`asecasino-game-art ${game.id === 'wormhole' ? 'wormhole-art' : game.id === 'minebet' ? 'minebet-art' : game.id === 'chickenroad' ? 'chickenroad-art' : 'flip-art'}`}>
                  <img
                    className="asecasino-game-preview"
                    src={game.preview}
                    alt={`${game.title} gameplay preview`}
                    loading={game.id === 'chickenroad' ? 'eager' : 'lazy'}
                    fetchPriority={game.id === 'chickenroad' ? 'high' : 'auto'}
                    decoding="async"
                  />
                  <span className={`asecasino-status-badge ${game.status === 'AVAILABLE' ? 'badge-live' : game.status === 'PARTNER' ? 'badge-partner' : 'badge-soon'}`}>{game.status}</span>
                </div>
                <div className="asecasino-game-info">
                  <div className="asecasino-game-title-row"><div><small>{game.type}</small><h4>{game.title}</h4></div><span className="asecasino-card-arrow">↗</span></div>
                  <p>{game.description}</p>
                  <div className="asecasino-game-footer"><div className="asecasino-tags">{game.tags.map((tag) => <span key={tag}>{tag}</span>)}</div><strong>{game.action} <span aria-hidden="true">→</span></strong></div>
                </div>
              </button>
            ))}
          </div>
          {filteredGames.length === 0 && <div className="asecasino-empty-search">No games match “{search}”. Try another search.</div>}
        </section>
        )}

        {page === 'lobby' && (
          <>
          <section className="asecasino-player-strip" aria-label="Your local ASE Flip stats">
            <div><div className="asecasino-eyebrow">YOUR PLAYER SNAPSHOT</div><h3>Your journey so far</h3><p>ASE Flip stats saved in this browser — not a live platform-wide leaderboard.</p></div>
            <div className="asecasino-player-stat"><small>WINS</small><strong>{playerStats.wins}</strong></div>
            <div className="asecasino-player-stat"><small>LOSSES</small><strong>{playerStats.losses}</strong></div>
            <div className="asecasino-player-stat"><small>BEST STREAK</small><strong>{playerStats.bestStreak} <span>🔥</span></strong></div>
          </section>

          <div className="asecasino-lobby-note"><span aria-hidden="true">ⓘ</span> ASE-PLAY currently operates in the Asentum testnet environment. Choose a game, connect your wallet, and follow the entry instructions shown before you play.</div> 
          </>
        )}
      </main>
      {utilityPanel && (
        <div className="asecasino-utility-overlay" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setUtilityPanel(''); }}>
          <section className="asecasino-utility-dialog" role="dialog" aria-modal="true" aria-labelledby="asecasino-utility-title">
            <button type="button" className="asecasino-utility-close" onClick={() => setUtilityPanel('')} aria-label="Close panel">×</button>
            {utilityPanel === 'sponsorships' ? <>
              <div className="asecasino-eyebrow">PARTNER WITH ASE-PLAY</div>
              <h3 id="asecasino-utility-title">Sponsorships & game partners</h3>
              <p>We welcome conversations with game studios, ecosystem projects, brands and creators who want to reach the Asentum community.</p>
              <div className="asecasino-utility-callout"><strong>Partner options</strong><span>Featured placement · Sponsored campaigns · Game listings · Referral or revenue-share deals</span></div>
              <a
                className="asecasino-utility-callout asecasino-sponsorship-apply"
                href="https://forms.gle/AN4s2T6m9LDLaaRS7"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Apply to host your game on ASE-PLAY"
              >
                <span className="asecasino-sponsorship-apply-top">
                  <span className="asecasino-sponsorship-apply-kicker">✦ ASE-PLAY PARTNER PROGRAM</span>
                  <span className="asecasino-sponsorship-apply-status"><span aria-hidden="true" /> APPLICATIONS OPEN</span>
                </span>
                <strong>HOST YOUR GAME ON ASE-PLAY</strong>
                <span>Bring your game to our growing gaming platform. Submit it for review and potential listing.</span>
                <span className="asecasino-sponsorship-apply-note">⚠ IFRAME COMPATIBILITY REQUIRED · Your game must allow external embedding. We will test it before approval.</span>
                <span className="asecasino-sponsorship-apply-action">SUBMIT YOUR GAME <span aria-hidden="true">↗</span></span>
              </a>
              <p className="asecasino-utility-small">Before a third-party game goes live, we will confirm the provider's permission, integration method, payout responsibilities, analytics, local availability and commercial terms.</p>
            </> : utilityPanel === 'responsible' ? <>
              <div className="asecasino-eyebrow">PLAY WITH CARE</div>
              <h3 id="asecasino-utility-title">Responsible gambling</h3>
              <p>Games should be entertainment, not a way to make money or recover losses.</p>
              <ul><li>Only play where it is legal and you meet the local age requirement.</li><li>Set a limit before you start, take breaks, and never chase losses.</li><li>Never use money you need for food, school, rent or bills.</li><li>Stop if play stops feeling fun or you feel pressured to continue.</li></ul>
              <p className="asecasino-utility-small">Play for entertainment. Set a limit before you start, take breaks, and never chase losses or spend funds you need for essentials.</p>
            </> : <>
              <div className="asecasino-eyebrow">HELP CENTRE</div>
              <h3 id="asecasino-utility-title">Contact & support</h3>
              <p>Questions, bugs or partnership ideas? Join our official Telegram chat or connect with us on X.</p>
              <SupportLinks />
              <div className="asecasino-utility-callout"><strong>Stay safe</strong><span>Never share your seed phrase or private keys with anyone claiming to be support. Real support never needs them. Only trust the links in this panel.</span></div>
            </>}
            <button type="button" className="asecasino-primary-button asecasino-utility-done" onClick={() => setUtilityPanel('')}>Got it</button>
          </section>
        </div>
      )}
      <sakuga-toast ref={toastRef} className="asecasino-sakuga-toast" duration="2.2" />
    </div>
  );
}

function AsePlayApp() {
  const client = useAsentum();
  const { rpc: activeRpcUrl } = useRpc();
  const clientRef = useRef(client);
  clientRef.current = client;
  const asentumContract = useContract(CONTRACT_ADDRESS);
  const wormholeAsentumContract = useContract(WORMHOLE_CONTRACT_ADDRESS || CONTRACT_ADDRESS);
  const namesMarketplaceAsentumContract = useContract(NAMES_MARKETPLACE_CONTRACT_ADDRESS || CONTRACT_ADDRESS);
  const nameRegistryAsentumContract = useContract(NAME_REGISTRY_CONTRACT_ADDRESS);
  const asentumWallet = useWallet();
  const vault = useAseVault();
  const vaultActive = Boolean(vault.address);
  const connected = vaultActive || asentumWallet.connected;
  const address = vaultActive ? vault.address : asentumWallet.address;
  const marketplaceWalletAddress = useMemo(() => {
    const raw = String(address || '').trim();
    const normalized = raw.toLowerCase().startsWith('ase1') ? ase1ToHex(raw) : raw;
    return String(normalized || '').toLowerCase();
  }, [address]);
  const walletNativeAddress = vaultActive ? vault.address : (asentumWallet.ase1Address || '');
  const [chooserOpen, setChooserOpen] = useState(false);
  const openConnect = () => setChooserOpen(true);
  // Reads always use the public RPC; writes go through whichever wallet is connected.
  const contract = useMemo(
    () => (vaultActive
      ? { view: (...args) => asentumContract.view(...args), call: (method, args, value) => vault.call(CONTRACT_ADDRESS, method, args, value) }
      : asentumContract),
    [vaultActive, asentumContract, vault.call],
  );
  const contractRef = useRef(contract);
  contractRef.current = contract;
  const wormholeContract = useMemo(() => ({
    view: (method, args = []) => wormholeAsentumContract.view(method, args),
    call: (method, args, value) => vaultActive
      ? vault.call(WORMHOLE_CONTRACT_ADDRESS, method, args, value)
      : wormholeAsentumContract.call(method, args, value),
  }), [vaultActive, wormholeAsentumContract, vault.call]);

  const namesMarketplaceContract = useMemo(() => ({
    call: (method, args = [], value = '0') => vaultActive
      ? vault.call(NAMES_MARKETPLACE_CONTRACT_ADDRESS, method, args, value)
      : namesMarketplaceAsentumContract.call(method, args, value),
  }), [vaultActive, namesMarketplaceAsentumContract, vault.call]);

  const nameRegistryContract = useMemo(() => ({
    view: (method, args = []) => nameRegistryAsentumContract.view(method, args),
    call: (method, args = [], value = '0') => vaultActive
      ? vault.call(NAME_REGISTRY_CONTRACT_ADDRESS, method, args, value)
      : nameRegistryAsentumContract.call(method, args, value, { gasLimit: 300000 }),
  }), [vaultActive, nameRegistryAsentumContract, vault.call]);

  const waitForWormholeReceipt = useCallback(async (txHash, timeoutMs = 60000) => {
    const receipt = await clientRef.current.waitReceipt(txHash, timeoutMs);
    if (!receipt) throw new Error(`No receipt yet for ${txHash}.`);
    const raw = receipt.success;
    const success = raw === true || String(raw).toLowerCase() === 'true' || raw === 1 || raw === '1';
    return { ...receipt, success };
  }, []);
  const { balance, refresh } = useBalance(vaultActive ? vault.address : undefined);

  const [flips, setFlips] = useState([]);
  const [customCfg, setCustomCfg] = useState(null);
  const [accounting, setAccounting] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [mode, setMode] = useState('custom');
  const [selectedId, setSelectedId] = useState('');
  const [betAmount, setBetAmount] = useState('2.5');
  const [targetMultiplier, setTargetMultiplier] = useState(2.0);

  const [bigText, setBigText] = useState('—');
  const [multiplierAnimating, setMultiplierAnimating] = useState(false);
  const [multiplierLanded, setMultiplierLanded] = useState(false);
  const [captionText, setCaptionText] = useState('');
  const [statusText, setStatusText] = useState('READY TO FLIP');
  const [statusColor, setStatusColor] = useState('text-slate-400');
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState('idle');
  const [lastResult, setLastResult] = useState(null);
  const [recent, setRecent] = useState([]);
  const [pending, setPending] = useState(loadPending);
  const [pendingPlay, setPendingPlay] = useState(null);
  const [currentBlock, setCurrentBlock] = useState(null);
  const [showInfo, setShowInfo] = useState(false);
  const [activePage, setActivePage] = useState(() => pageFromPath(window.location.pathname));
  const [showPlayLaunchPopup, setShowPlayLaunchPopup] = useState(() => {
    if (pageFromPath(window.location.pathname) !== 'lobby') return false;
    try { return window.localStorage.getItem(PLAY_LAUNCH_POPUP_KEY) !== 'dismissed'; }
    catch { return true; }
  });
  const [activeGame, setActiveGame] = useState(() => pageFromPath(window.location.pathname) === 'wormhole' ? 'wormhole' : 'flip');
  const [neonTheme, setNeonTheme] = useState(() => window.localStorage.getItem('aseflip:neon') === 'true');
  const [muted, setMuted] = useState(() => window.localStorage.getItem('aseflip:muted') === 'true');
  const [playerStats, setPlayerStats] = useState(() => {
    try { return JSON.parse(window.localStorage.getItem(STATS_STORAGE_KEY)) || { wins: 0, losses: 0, streak: 0, bestStreak: 0 }; }
    catch { return { wins: 0, losses: 0, streak: 0, bestStreak: 0 }; }
  });
  const [musicUrl, setMusicUrl] = useState('');
  const [musicName, setMusicName] = useState('');
  const [musicPlaying, setMusicPlaying] = useState(false);
  const [musicVolume, setMusicVolume] = useState(0.35);
  const [showConfetti, setShowConfetti] = useState(false);
  const [dailyRewardQueue, setDailyRewardQueue] = useState([]);
  const [dailyRewardMinimized, setDailyRewardMinimized] = useState(false);
  const [rewardNotifications, setRewardNotifications] = useState([]);
  const [showRewardInbox, setShowRewardInbox] = useState(false);
  const [expandedRewardId, setExpandedRewardId] = useState('');
  const [notificationPosition, setNotificationPosition] = useState(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem('aseplay:notification-button-position:v1') || 'null');
      return Number.isFinite(saved?.x) && Number.isFinite(saved?.y) ? { x: saved.x, y: saved.y } : null;
    } catch { return null; }
  });
  const [isDraggingNotification, setIsDraggingNotification] = useState(false);
  const notificationButtonRef = useRef(null);
  const notificationDragRef = useRef(null);
  const suppressNotificationClickRef = useRef(false);
  const dailyRewardPollBusyRef = useRef(false);
  const [shakeResult, setShakeResult] = useState(false);
  const musicRef = useRef(null);
  const musicObjectUrlRef = useRef(null);

  const navigateTo = (page) => {
    const target = PAGE_PATHS[page] || '/';
    if (window.location.pathname !== target) window.history.pushState({ asecasinoPage: page }, '', target);
    setActivePage(page);
    if (page === 'wormhole') setActiveGame('wormhole');
    if (page === 'aseflip') setActiveGame('flip');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const dismissPlayLaunchPopup = () => {
    setShowPlayLaunchPopup(false);
    try { window.localStorage.setItem(PLAY_LAUNCH_POPUP_KEY, 'dismissed'); } catch { /* local storage is optional */ }
  };
  const openPlayClaims = () => {
    dismissPlayLaunchPopup();
    navigateTo('presale');
    window.setTimeout(() => {
      document.getElementById('play-claims-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 260);
  };

  useEffect(() => {
    const handlePopState = () => {
      const page = pageFromPath(window.location.pathname);
      setActivePage(page);
      setActiveGame(page === 'wormhole' ? 'wormhole' : 'flip');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const handleNotificationPointerDown = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    notificationDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: rect.left,
      originY: rect.top,
      width: rect.width,
      height: rect.height,
      moved: false,
      latestPosition: { x: rect.left, y: rect.top },
    };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* pointer capture is optional */ }
  };

  const handleNotificationPointerMove = (event) => {
    const drag = notificationDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(deltaX, deltaY) < 5) return;
    drag.moved = true;
    event.preventDefault();
    const maxX = Math.max(8, window.innerWidth - drag.width - 8);
    const maxY = Math.max(8, window.innerHeight - drag.height - 8);
    const next = {
      x: Math.min(maxX, Math.max(8, drag.originX + deltaX)),
      y: Math.min(maxY, Math.max(8, drag.originY + deltaY)),
    };
    drag.latestPosition = next;
    setNotificationPosition(next);
    setIsDraggingNotification(true);
  };

  const finishNotificationPointer = (event) => {
    const drag = notificationDragRef.current;
    if (!drag || (event && drag.pointerId !== event.pointerId)) return;
    if (drag.moved && drag.latestPosition) {
      if (event?.type !== 'pointercancel') suppressNotificationClickRef.current = true;
      setNotificationPosition(drag.latestPosition);
      try {
        window.localStorage.setItem('aseplay:notification-button-position:v1', JSON.stringify(drag.latestPosition));
      } catch { /* position persistence is optional */ }
    }
    notificationDragRef.current = null;
    setIsDraggingNotification(false);
  };

  useEffect(() => {
    const keepNotificationButtonVisible = () => {
      setNotificationPosition((current) => {
        if (!current) return current;
        const rect = notificationButtonRef.current?.getBoundingClientRect();
        const width = rect?.width || 160;
        const height = rect?.height || 44;
        const next = {
          x: Math.min(Math.max(8, window.innerWidth - width - 8), Math.max(8, current.x)),
          y: Math.min(Math.max(8, window.innerHeight - height - 8), Math.max(8, current.y)),
        };
        try { window.localStorage.setItem('aseplay:notification-button-position:v1', JSON.stringify(next)); } catch { /* local storage is optional */ }
        return next;
      });
    };
    window.addEventListener('resize', keepNotificationButtonVisible);
    keepNotificationButtonVisible();
    return () => window.removeEventListener('resize', keepNotificationButtonVisible);
  }, []);

  const rewardInboxStorageKey = connected && walletNativeAddress
    ? 'aseplay:reward-notification-inbox:' + String(walletNativeAddress).toLowerCase()
    : '';

  useEffect(() => {
    if (!rewardInboxStorageKey) {
      setRewardNotifications([]);
      setShowRewardInbox(false);
      setExpandedRewardId('');
      return;
    }
    try {
      const saved = JSON.parse(window.localStorage.getItem(rewardInboxStorageKey) || '[]');
      setRewardNotifications(Array.isArray(saved) ? saved : []);
    } catch {
      setRewardNotifications([]);
    }
  }, [rewardInboxStorageKey]);

  const updateRewardInbox = (updater) => {
    setRewardNotifications((current) => {
      const next = typeof updater === 'function' ? updater(current) : updater;
      try {
        if (rewardInboxStorageKey) window.localStorage.setItem(rewardInboxStorageKey, JSON.stringify(next));
      } catch (error) {
        console.debug('Could not persist ASE-PLAY notification history:', error);
      }
      return next;
    });
  };

  useEffect(() => {
    if (!DAILY_REWARD_WINS_URL || !connected || !walletNativeAddress) return undefined;
    let cancelled = false;
    let interval = null;
    const storageKey = 'aseplay:daily-reward-wins-seen:' + String(walletNativeAddress).toLowerCase();
    const inboxKey = 'aseplay:reward-notification-inbox:' + String(walletNativeAddress).toLowerCase();

    const checkRewardWins = async () => {
      if (cancelled || dailyRewardPollBusyRef.current) return;
      dailyRewardPollBusyRef.current = true;
      try {
        const endpoint = new URL(DAILY_REWARD_WINS_URL);
        endpoint.searchParams.set('wallet', walletNativeAddress);
        const response = await fetch(endpoint.toString(), { method: 'GET', cache: 'no-store' });
        if (!response.ok) return;
        const payload = await response.json();
        const wins = Array.isArray(payload?.wins) ? payload.wins : [];
        if (cancelled || !wins.length) return;

        // Save every paid reward to the persistent inbox, including older rewards
        // that were already marked as seen by the previous popup-only version.
        const normalizedWins = wins.filter((win) => win?.id).map((win) => ({
          ...win,
          id: String(win.id),
          amountASE: String(win?.amountASE || win?.amount_ase || win?.amount || '30'),
          playerMessage: String(win?.playerMessage || win?.player_message || '').trim(),
        }));
        let savedInbox = [];
        try {
          const parsed = JSON.parse(window.localStorage.getItem(inboxKey) || '[]');
          savedInbox = Array.isArray(parsed) ? parsed : [];
        } catch { /* local storage is optional */ }
        const inboxById = new Map(savedInbox.map((item) => [String(item.id), item]));
        normalizedWins.forEach((win) => {
          const previous = inboxById.get(win.id);
          inboxById.set(win.id, {
            ...previous,
            ...win,
            read: previous ? previous.read === true : false,
          });
        });
        const mergedInbox = [...inboxById.values()].sort((a, b) => {
          const dateA = Date.parse(a.created_at || a.createdAt || '') || 0;
          const dateB = Date.parse(b.created_at || b.createdAt || '') || 0;
          return dateB - dateA;
        });
        try { window.localStorage.setItem(inboxKey, JSON.stringify(mergedInbox)); } catch { /* in-memory history still works */ }
        if (!cancelled) setRewardNotifications(mergedInbox);

        let seen = [];
        try {
          const saved = JSON.parse(window.localStorage.getItem(storageKey) || '[]');
          seen = Array.isArray(saved) ? saved.map(String) : [];
        } catch { /* local storage is optional */ }
        const seenSet = new Set(seen);
        const fresh = normalizedWins.filter((win) => !seenSet.has(String(win.id)));
        if (!fresh.length || cancelled) return;

        const nextSeen = [...seen, ...fresh.map((win) => String(win.id))];
        try { window.localStorage.setItem(storageKey, JSON.stringify(nextSeen)); } catch { /* in-memory queue still works */ }
        setDailyRewardQueue((current) => [...current, ...fresh]);
      } catch (error) {
        console.debug('Daily ASE reward check unavailable:', error);
      } finally {
        dailyRewardPollBusyRef.current = false;
      }
    };

    void checkRewardWins();
    interval = window.setInterval(checkRewardWins, 15000);
    return () => {
      cancelled = true;
      if (interval !== null) window.clearInterval(interval);
    };
  }, [connected, walletNativeAddress]);

  useEffect(() => () => { if (musicObjectUrlRef.current) URL.revokeObjectURL(musicObjectUrlRef.current); }, []);

  const containerRef = useRef(null);
  const [mousePos, setMousePos] = useState({ x: -1000, y: -1000 });
  const [isHovered, setIsHovered] = useState(false);
  const spinTimerRef = useRef(null);
  const resultAnimationFrameRef = useRef(null);
  const resultLandingTimerRef = useRef(null);
  const spinningMultiplierRef = useRef(1);

  useEffect(() => () => {
    if (spinTimerRef.current) clearInterval(spinTimerRef.current);
    if (resultAnimationFrameRef.current !== null) cancelAnimationFrame(resultAnimationFrameRef.current);
    if (resultLandingTimerRef.current) clearTimeout(resultLandingTimerRef.current);
  }, []);

  const formattedWalletBalance = balance === null ? '—' : formatWei(balance, 2);
  const presetFlips = flips.filter((f) => f.active && !f.custom);
  const customAvailable = Boolean(customCfg && customCfg.active);
  const effectiveMode = customAvailable && (mode === 'custom' || presetFlips.length === 0) ? 'custom'
    : (presetFlips.length > 0 ? 'presets' : 'custom');

  let freeBankroll = null;
  try {
    if (accounting?.availableSurplusWei !== undefined) freeBankroll = BigInt(String(accounting.availableSurplusWei));
  } catch {
    freeBankroll = null;
  }
  let maxGross = null;
  try {
    if (accounting?.maxGrossPayoutWei) maxGross = BigInt(String(accounting.maxGrossPayoutWei));
  } catch {
    maxGross = null;
  }
  // The contract only accepts a play if existing free collateral can cover the
  // additional liability (gross payout minus the stake attached to the play).
  const coversProfit = (stake, gross) => freeBankroll === null || gross - stake <= freeBankroll;

  // ----- plan for CUSTOM mode (stake + multiplier chosen by player) -----
  const minMultH = customCfg ? Number(customCfg.minMultiplierHundredths) : 105;
  const maxMultH = customCfg ? Number(customCfg.maxMultiplierHundredths) : 5000;
  const minStakeWei = customCfg ? BigInt(customCfg.minStakeWei) : 25n * WEI_PER_ASE / 10n;
  const maxStakeWei = customCfg ? BigInt(customCfg.maxStakeWei) : 200n * WEI_PER_ASE;
  const edgeBps = customCfg ? BigInt(customCfg.edgeBps) : 200n;
  const customFeeBps = customCfg ? BigInt(customCfg.feeBps) : 100n;

  const customMultH = BigInt(Math.round(targetMultiplier * 100));
  let stakeParsed = false;
  let customStakeWei = 0n;
  try {
    customStakeWei = parseAseToWei(betAmount);
    stakeParsed = true;
  } catch {
    // the problem is shown inline below the input
  }
  const customChance = customMultH > 0n ? (100n * (10000n - edgeBps)) / customMultH : 0n;
  const customGross = (customStakeWei * customMultH) / 100n;
  const customFee = (customStakeWei * customFeeBps) / 10000n;
  const customNet = customGross - customFee;
  const customMath = {
    stake: customStakeWei,
    fee: customFee,
    gross: customGross,
    net: customNet,
    profit: customNet - customStakeWei,
    winPct: Number(customChance) / 100,
    rtp: (Number(customChance) / 10000) * ((Number(customMultH) / 100) - (Number(customFeeBps) / 10000)) * 100,
  };
  const maxStakeForMultiplier = (() => {
    const byPayout = maxGross !== null && customMultH > 0n ? (maxGross * 100n) / customMultH : maxStakeWei;
    return byPayout < maxStakeWei ? byPayout : maxStakeWei;
  })();

  let customProblem = '';
  if (!stakeParsed) customProblem = 'Enter a valid ASE amount.';
  else if (customStakeWei < minStakeWei) customProblem = `Minimum stake is ${formatWei(minStakeWei, 2)} ASE.`;
  else if (customStakeWei > maxStakeWei) customProblem = `Maximum stake is ${formatWei(maxStakeWei, 0)} ASE.`;
  else if (maxGross !== null && customGross > maxGross) customProblem = `Gross payout cap is ${formatWei(maxGross, 0)} ASE. Lower your stake or multiplier.`;
  else if (!coversProfit(customStakeWei, customGross)) {
    customProblem = `House bankroll can't cover this payout right now (max profit available: ${formatWei(freeBankroll, 2)} ASE).`;
  } else if (customChance < 1n) customProblem = 'Multiplier too high.';

  // ----- plan for PRESETS mode -----
  const selectedPreset = presetFlips.find((f) => f.id === selectedId) || null;
  const presetMath = (flip) => {
    const stake = BigInt(flip.stakeWei);
    const gross = (stake * BigInt(flip.multiplierHundredths)) / 100n;
    const fee = (stake * BigInt(flip.feeBps)) / 10000n;
    return {
      stake, gross, fee, net: gross - fee, profit: gross - fee - stake,
      winPct: Number(flip.winChanceBps) / 100,
      rtp: (Number(flip.winChanceBps) / 10000) * ((Number(flip.multiplierHundredths) / 100) - (Number(flip.feeBps) / 10000)) * 100,
    };
  };
  const presetProblem = selectedPreset
    ? (maxGross !== null && presetMath(selectedPreset).gross > maxGross
      ? 'This preset exceeds the current gross payout cap.'
      : (!coversProfit(presetMath(selectedPreset).stake, presetMath(selectedPreset).gross) ? 'House bankroll too low for this flip right now.' : ''))
    : 'Pick a flip.';

  const activeProblem = effectiveMode === 'custom' ? customProblem : presetProblem;
  const shownMath = effectiveMode === 'custom' ? customMath : (selectedPreset ? presetMath(selectedPreset) : null);
  const idleBig = effectiveMode === 'custom'
    ? `${(Number(customMultH) / 100).toFixed(2)}x`
    : (selectedPreset ? `${(Number(selectedPreset.multiplierHundredths) / 100).toFixed(2)}x` : '—');
  const idleCaption = shownMath ? `Win chance ${shownMath.winPct.toFixed(2)}%` : '';

  const handleMouseMove = (e) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    setMousePos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
  };

  async function loadChain() {
    if (!CONTRACT_ADDRESS) return;
    try {
      const [list, acc] = await Promise.all([
        contractRef.current.view('listFlips'),
        contractRef.current.view('getAccounting'),
      ]);
      const clean = Array.isArray(list) ? list.filter(Boolean) : [];
      setFlips(clean);
      setAccounting(acc);
      setLoadError('');
      try {
        const blockInfo = await contractRef.current.view('getBlock');
        const blockNumber = Number(blockInfo?.blockNumber);
        setCurrentBlock(Number.isFinite(blockNumber) ? blockNumber : null);
      } catch {
        setCurrentBlock(null);
      }
      const localRound = loadPending();
      if (localRound && localRound.contractAddress === CONTRACT_ADDRESS) {
        try {
          setPendingPlay(await contractRef.current.view('getPlay', [localRound.flipId, localRound.playId]));
        } catch {
          setPendingPlay(null);
        }
      } else {
        setPendingPlay(null);
      }
      setSelectedId((current) => {
        if (current && clean.some((f) => f.id === current && f.active && !f.custom)) return current;
        const first = clean.find((f) => f.active && !f.custom);
        return first ? first.id : '';
      });
    } catch (error) {
      setLoadError(error?.message || 'Could not read the contract.');
      return;
    }
    try {
      setCustomCfg(await contractRef.current.view('getCustomConfig'));
    } catch {
      setCustomCfg(null); // older contract without custom play: presets only
    }
  }

  useEffect(() => {
    loadChain();
    const timer = setInterval(loadChain, 20000);
    return () => clearInterval(timer);
    // contractRef always holds the latest contract wrapper.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, address]);

  function startSpin() {
    clearInterval(spinTimerRef.current);
    if (resultAnimationFrameRef.current !== null) {
      cancelAnimationFrame(resultAnimationFrameRef.current);
      resultAnimationFrameRef.current = null;
    }
    if (resultLandingTimerRef.current) {
      clearTimeout(resultLandingTimerRef.current);
      resultLandingTimerRef.current = null;
    }
    setMultiplierAnimating(false);
    setMultiplierLanded(false);
    spinningMultiplierRef.current = 1;
    setBigText('1.00x');

    spinTimerRef.current = setInterval(() => {
      // This is presentation only; the contract remains the sole source of the result.
      const nextValue = 1 + Math.pow(Math.random(), 2.35) * 18;
      spinningMultiplierRef.current = nextValue;
      setBigText(`${nextValue.toFixed(2)}x`);
    }, 48);
  }

  function stopSpin() {
    if (spinTimerRef.current) clearInterval(spinTimerRef.current);
    spinTimerRef.current = null;
  }

  function animateMultiplierResult(targetHundredths) {
    if (resultAnimationFrameRef.current !== null) {
      cancelAnimationFrame(resultAnimationFrameRef.current);
      resultAnimationFrameRef.current = null;
    }
    if (resultLandingTimerRef.current) {
      clearTimeout(resultLandingTimerRef.current);
      resultLandingTimerRef.current = null;
    }

    const target = Math.max(0, Number(targetHundredths) || 0);
    const targetValue = target / 100;
    const startValue = Number.isFinite(spinningMultiplierRef.current)
      ? spinningMultiplierRef.current
      : 1;
    const distance = Math.abs(targetValue - startValue);
    const duration = Math.min(2200, Math.max(1050, 950 + Math.log10(distance + 1) * 420));
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    setMultiplierLanded(false);
    if (reduceMotion) {
      setBigText(formatX(target));
      setMultiplierAnimating(false);
      setMultiplierLanded(true);
      return;
    }

    setMultiplierAnimating(true);
    const startedAt = performance.now();
    let lastText = '';

    const tick = (now) => {
      const progress = Math.min(1, (now - startedAt) / duration);
      // Ease out quintic: fast early movement, with a deliberate, smooth lock-on at the end.
      const eased = 1 - Math.pow(1 - progress, 5);
      const value = startValue + (targetValue - startValue) * eased;
      const interimHundredths = Math.round(value * 100);
      // Keep the capped 1000x+ label for the final landing frame, not during the count.
      const displayHundredths = target >= 100000
        ? Math.min(99999, Math.max(0, interimHundredths))
        : Math.max(0, interimHundredths);
      const nextText = formatX(displayHundredths);

      if (nextText !== lastText) {
        lastText = nextText;
        setBigText(nextText);
      }

      if (progress < 1) {
        resultAnimationFrameRef.current = requestAnimationFrame(tick);
        return;
      }

      resultAnimationFrameRef.current = null;
      setBigText(formatX(target));
      setMultiplierAnimating(false);
      setMultiplierLanded(true);
      resultLandingTimerRef.current = window.setTimeout(() => {
        setMultiplierLanded(false);
        resultLandingTimerRef.current = null;
      }, 720);
    };

    resultAnimationFrameRef.current = requestAnimationFrame(tick);
  }

  function storePending(round) {
    setPending(round);
    savePending(round);
  }

  async function readPlay(round) {
    try {
      return await contractRef.current.view('getPlay', [round.flipId, round.playId]);
    } catch {
      return null;
    }
  }

  async function pollPlay(round, timeoutMs, untilNotPending = false) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const play = await readPlay(round);
      if (play && (!untilNotPending || play.status !== 'pending')) return play;
      await delay(1000);
    }
    return null;
  }

  async function readBlock() {
    try {
      const info = await contractRef.current.view('getBlock');
      const number = Number(info?.blockNumber);
      return Number.isFinite(number) ? number : null;
    } catch {
      return null;
    }
  }

  async function waitForBlock(target, startedAtMs, delayBlocks) {
    const deadline = Date.now() + 240000;
    while (Date.now() < deadline) {
      const current = await readBlock();
      if (current !== null) {
        setCaptionText(`Block ${Math.min(current, target)} of ${target}`);
        if (current >= target) return;
      } else if (Date.now() - startedAtMs > (delayBlocks * ASSUMED_BLOCK_SECONDS + 2) * 1000) {
        return; // getBlock unavailable: fall back to elapsed time
      }
      await delay(1000);
    }
  }

  function playOutcomeSound(won) {
    if (muted) return;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      const ctx = new AudioContextClass();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.type = 'sine';
      osc.frequency.setValueAtTime(won ? 660 : 220, ctx.currentTime);
      if (won) osc.frequency.exponentialRampToValueAtTime(990, ctx.currentTime + 0.18);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.28);
      osc.start(); osc.stop(ctx.currentTime + 0.3);
      osc.onended = () => ctx.close();
    } catch (error) { console.debug('Outcome sound unavailable:', error); }
  }

  function finishRound(round, play) {
    stopSpin();
    const roll = Number(play.roll);
    const won = play.won === true;
    const multH = Number(play.multiplierHundredths);
    const shown = shownHundredths(roll, play.winChanceBps, multH);
    animateMultiplierResult(shown);
    setCaptionText(`Needed ${(multH / 100).toFixed(2)}x or more · Fee ${formatWei(play.feeWei, 3)} ASE`);
    setLastResult({ won, shown, target: multH, payoutWei: play.payoutWei, feeWei: play.feeWei, stakeWei: play.stakeWei });
    setPlayerStats((previous) => {
      const nextStreak = won ? Math.max(0, previous.streak) + 1 : 0;
      const next = { wins: previous.wins + (won ? 1 : 0), losses: previous.losses + (won ? 0 : 1), streak: nextStreak, bestStreak: Math.max(previous.bestStreak, nextStreak) };
      try { window.localStorage.setItem(STATS_STORAGE_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
    playOutcomeSound(won);
    if (won) {
      setShowConfetti(true);
      setTimeout(() => setShowConfetti(false), 2600);
      if (shown >= 1000) {
        setShakeResult(true);
        setTimeout(() => setShakeResult(false), 900);
      }
    }
    setPhase('done');
    if (won) {
      setStatusText(`🎉 YOU WON • PAID ${formatWei(play.payoutWei, 3)} ASE`);
      setStatusColor('text-emerald-400 font-bold');
    } else {
      setStatusText(`ROUND LOST • ${formatWei(play.feeWei, 3)} ASE FEE ACCOUNTED`);
      setStatusColor('text-rose-400 font-bold');
    }
    setRecent((previous) => [{ id: round.playId, label: formatX(shown), won }, ...previous.filter((r) => r.id !== round.playId)].slice(0, 6));
    storePending(null);
    refresh();
    loadChain();
  }

  // Runs (or resumes) a round from wherever it got to. Safe to call again after a refresh.
  async function continueRound(initial) {
    const round = { ...initial };
    if (round.contractAddress !== CONTRACT_ADDRESS) {
      throw new Error('This round belongs to a different contract. Do not stake again until it is recovered.');
    }

    let play = await readPlay(round);
    if (!play) {
      setPhase('wait');
      setStatusText('STAKE SUBMITTED — WAITING FOR CONFIRMATION...');
      setStatusColor('text-amber-400 font-bold');
      try {
        const receipt = await client.waitReceipt(round.stakeTxHash, 120000);
        if (receipt && receipt.success !== true) {
          storePending(null);
          const revert = new Error('The stake transaction reverted. No ASE was taken.');
          revert.reverted = true;
          throw revert;
        }
      } catch (error) {
        if (error.reverted) throw error;
        // receipt timeout: fall through and look for the play directly
      }
      play = await pollPlay(round, 30000);
      if (!play) throw new Error('Your stake is not visible on-chain yet. Press Continue in a moment.');
    }

    if (play.status === 'refunded') {
      storePending(null);
      setPhase('idle');
      throw new Error('This round was refunded. Your full stake went back to your wallet.');
    }
    if (play.status === 'settled') {
      finishRound(round, play);
      return;
    }

    const autoAt = Number(play.autoSettleAtBlock);
    const autoDelay = Math.max(1, autoAt - Number(play.createdBlock));
    setPhase('wait');
    setStatusText('STAKE CONFIRMED — WAITING A FEW BLOCKS...');
    setStatusColor('text-cyan-300 font-bold');
    await waitForBlock(autoAt, round.stakeSubmittedAtMs || Date.now(), autoDelay);

    setPhase('reveal');
    setStatusText('CONFIRM SETTLEMENT IN YOUR WALLET...');
    setStatusColor('text-purple-400 font-bold');
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      try {
        const txHash = await contractRef.current.call('settleAuto', [round.flipId, round.playId]);
        if (txHash) {
          setStatusText('SETTLING THE RESULT ON-CHAIN...');
          setStatusColor('text-amber-400 font-bold');
          await client.waitReceipt(txHash, 90000).catch(() => null);
        }
        break;
      } catch (error) {
        const text = String(error?.message || error);
        if (/only after block/i.test(text) && attempt < 4) { await delay(2500); continue; }
        if (/not pending/i.test(text)) break; // someone else already settled or refunded it
        if (/refunded|unknown play/i.test(text)) break;
        throw error;
      }
    }

    play = await pollPlay(round, 30000, true);
    if (play && play.status === 'settled') {
      finishRound(round, play);
      return;
    }
    if (play && play.status === 'refunded') {
      storePending(null);
      setPhase('idle');
      throw new Error('This round was refunded. Your full stake went back to your wallet.');
    }
    throw new Error('Settlement was sent but the result is not visible yet. Press Continue in a moment.');
  }

  function reportError(error) {
    console.error('AseFlip error:', error);
    stopSpin();
    const text = String(error?.message || error);
    if (/rejected|dismissed|denied|cancel/i.test(text)) {
      if (loadPending()) {
        setStatusText('WALLET REQUEST CANCELLED — YOUR ROUND IS SAFE. PRESS CONTINUE.');
        setStatusColor('text-amber-400 font-bold');
      } else {
        setPhase('idle');
        setStatusText('WALLET REQUEST CANCELLED');
        setStatusColor('text-rose-400 font-bold');
      }
      return;
    }
    if (!loadPending()) setPhase('idle');
    setStatusText(text.toUpperCase().slice(0, 140));
    setStatusColor(loadPending() ? 'text-amber-400 font-bold' : 'text-rose-400 font-bold');
  }

  async function playSelected() {
    if (busy) return;
    if (pending) {
      await resumePending();
      return;
    }
    if (!connected) {
      openConnect();
      return;
    }
    if (!CONTRACT_ADDRESS) return;
    if (activeProblem) {
      setStatusText(activeProblem.toUpperCase().slice(0, 140));
      setStatusColor('text-rose-400 font-bold');
      return;
    }
    if (!window.crypto?.getRandomValues) {
      setStatusText('SECURE RANDOMNESS IS UNAVAILABLE IN THIS BROWSER');
      setStatusColor('text-rose-400 font-bold');
      return;
    }

    let flipId;
    let name;
    let stakeWei;
    let method;
    let args;
    const playId = randomHex(16);
    const playerSeed = randomHex(8);
    if (effectiveMode === 'custom') {
      flipId = String(customCfg?.flipId || '1');
      name = 'Custom';
      stakeWei = String(customStakeWei);
      method = 'playCustom';
      args = [playId, playerSeed, String(customMultH), String(customChance)];
    } else {
      const f = selectedPreset;
      flipId = f.id;
      name = f.name;
      stakeWei = f.stakeWei;
      method = 'playFlip';
      args = [f.id, playId, playerSeed, f.multiplierHundredths, f.winChanceBps, f.feeBps];
    }

    setBusy(true);
    setLastResult(null);
    setPhase('approve');
    startSpin();
    setCaptionText('');
    setStatusText('APPROVE THE STAKE IN YOUR WALLET...');
    setStatusColor('text-purple-400 font-bold');
    try {
      const txHash = await contractRef.current.call(method, args, stakeWei);
      if (!txHash || typeof txHash !== 'string') throw new Error('Wallet did not return a transaction hash. No round was started.');
      const round = {
        contractAddress: CONTRACT_ADDRESS,
        flipId,
        name,
        playId,
        stakeWei,
        stakeTxHash: txHash,
        stakeSubmittedAtMs: Date.now(),
      };
      storePending(round);
      await continueRound(round);
    } catch (error) {
      reportError(error);
      loadChain();
    } finally {
      stopSpin();
      setBusy(false);
      refresh();
    }
  }

  async function resumePending() {
    if (!pending || busy) return;
    if (!connected) {
      openConnect();
      return;
    }
    setBusy(true);
    setLastResult(null);
    startSpin();
    try {
      await continueRound(pending);
    } catch (error) {
      reportError(error);
    } finally {
      stopSpin();
      setBusy(false);
      refresh();
    }
  }

  async function refundPending() {
    if (!pending || busy) return;
    if (!connected) {
      openConnect();
      return;
    }
    if (!pendingPlay || pendingPlay.status !== 'pending') {
      setStatusText('NO REFUNDABLE PENDING PLAY WAS FOUND');
      setStatusColor('text-rose-400 font-bold');
      return;
    }
    const refundAt = Number(pendingPlay.refundAvailableAtBlock);
    if (currentBlock === null || currentBlock < refundAt) {
      setStatusText(`REFUND AVAILABLE AFTER BLOCK ${refundAt}`);
      setStatusColor('text-amber-400 font-bold');
      return;
    }
    setBusy(true);
    setStatusText('CONFIRM REFUND IN YOUR WALLET...');
    setStatusColor('text-purple-400 font-bold');
    try {
      const txHash = await contractRef.current.call('refundFlip', [pending.flipId, pending.playId]);
      if (txHash) await client.waitReceipt(txHash, 90000).catch(() => null);
      const play = await pollPlay(pending, 30000, true);
      if (!play || play.status !== 'refunded') {
        throw new Error('Refund was submitted but is not confirmed yet. Press Continue to check again.');
      }
      storePending(null);
      setPendingPlay(null);
      setPhase('idle');
      setLastResult(null);
      setCaptionText(`Full stake refunded: ${formatWei(play.stakeWei, 3)} ASE`);
      setStatusText('REFUND CONFIRMED • NO FEE CHARGED');
      setStatusColor('text-emerald-400 font-bold');
      setBigText('REFUNDED');
      refresh();
      await loadChain();
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
      refresh();
    }
  }

  const refundReady = Boolean(
    pending && pendingPlay && pendingPlay.status === 'pending' && currentBlock !== null &&
    currentBlock >= Number(pendingPlay.refundAvailableAtBlock)
  );

  const outcome = lastResult ? (lastResult.won ? 'win' : 'loss') : null;
  const shareLastWin = async () => {
    if (!lastResult?.won) return;
    const shareText = `I just hit ${formatX(lastResult.shown)} on AseFlip! 🎉
Stake: ${formatWei(lastResult.stakeWei ?? 0, 2)} ASE
Play on Asentum Testnet: https://aseflipgame.pages.dev/`;
    const shareUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}`;
    try {
      if (navigator.share) await navigator.share({ title: 'AseFlip win', text: shareText, url: 'https://aseflipgame.pages.dev/' });
      else window.open(shareUrl, '_blank', 'noopener,noreferrer');
    } catch (error) { if (error?.name !== 'AbortError') window.open(shareUrl, '_blank', 'noopener,noreferrer'); }
  };
  const onMusicFile = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (musicObjectUrlRef.current) URL.revokeObjectURL(musicObjectUrlRef.current);
    const url = URL.createObjectURL(file);
    musicObjectUrlRef.current = url;
    setMusicUrl(url); setMusicName(file.name); setMusicPlaying(false);
  };
  const numberColor = outcome === 'win' ? 'text-emerald-300' : outcome === 'loss' ? 'text-rose-300' : 'text-white';
  const glowColor = outcome === 'win' ? 'from-emerald-400 to-cyan-400' : outcome === 'loss' ? 'from-rose-500 to-orange-400' : 'from-indigo-500 to-cyan-500';
  const showRound = busy || lastResult;
  const playDisabled = busy || (!pending && (!CONTRACT_ADDRESS || (connected && Boolean(activeProblem))));
  const buttonLabel = busy
    ? (phase === 'reveal' ? 'Settling...' : phase === 'approve' ? 'Confirm in wallet...' : 'Flipping...')
    : pending ? 'Continue Round'
      : !connected ? 'Connect Wallet' : 'Flip & Win';

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      className={`aseflip-app relative ${neonTheme ? 'aseflip-neon' : ''} ${shakeResult ? 'aseflip-shake' : ''} bg-[#05060f] text-slate-100 font-sans min-h-screen flex flex-col ${activePage === 'names' ? 'justify-start' : 'justify-between'} overflow-x-clip selection:bg-indigo-500 selection:text-white`}
    >
      {showPlayLaunchPopup && activePage === 'lobby' && dailyRewardQueue.length === 0 && (
        <PlayLaunchPopup onClose={dismissPlayLaunchPopup} onClaim={openPlayClaims} />
      )}
      {showConfetti && <div className="aseflip-confetti pointer-events-none fixed inset-0 z-50 overflow-hidden" aria-hidden="true">{Array.from({ length: 42 }, (_, i) => <span key={i} style={{ left: `${(i * 37) % 100}%`, animationDelay: `${(i % 9) * 0.08}s`, animationDuration: `${1.6 + (i % 8) * 0.14}s` }}>✦</span>)}</div>}
      {dailyRewardQueue.length > 0 && !dailyRewardMinimized && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-[#020611]/90 p-4 text-center backdrop-blur-xl sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="daily-reward-title"
        >
          <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
            <div className="absolute -left-24 top-1/4 h-72 w-72 rounded-full bg-cyan-400/10 blur-[100px]" />
            <div className="absolute -right-24 bottom-1/4 h-80 w-80 rounded-full bg-violet-500/10 blur-[110px]" />
            <div className="aseflip-confetti absolute inset-0 overflow-hidden">
              {Array.from({ length: 72 }, (_, i) => (
                <span
                  key={i}
                  style={{
                    left: `${(i * 29) % 100}%`,
                    animationDelay: `${(i % 13) * 0.09}s`,
                    animationDuration: `${2.1 + (i % 7) * 0.22}s`,
                  }}
                >✦</span>
              ))}
            </div>
          </div>

          <section className="relative z-10 my-auto w-full max-w-[34rem] overflow-hidden rounded-[1.8rem] border border-cyan-300/35 bg-[#081426]/95 shadow-[0_0_0_1px_rgba(34,211,238,0.08),0_30px_100px_rgba(0,0,0,0.7),0_0_75px_rgba(34,211,238,0.16)]">
            <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-cyan-300 to-violet-400" />
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_0%,rgba(34,211,238,0.14),transparent_55%)]" />

            <div className="relative px-5 pb-6 pt-5 sm:px-9 sm:pb-9 sm:pt-7">
              <header className="flex items-center justify-between gap-3 border-b border-white/10 pb-4">
                <div className="flex min-w-0 items-center gap-2.5 text-left">
                  <img src="/ase-play-logo-icon.png" alt="" className="h-8 w-auto drop-shadow-[0_0_12px_rgba(34,211,238,0.4)]" />
                  <div className="min-w-0">
                    <p className="truncate text-[10px] font-black tracking-[0.2em] text-cyan-200">ASE-PLAY</p>
                    <p className="truncate text-[9px] font-bold tracking-[0.16em] text-slate-500">COMMUNITY REWARD</p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/25 bg-emerald-300/10 px-3 py-1.5 text-[9px] font-black tracking-[0.16em] text-emerald-200">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-300 shadow-[0_0_9px_rgba(110,231,183,0.9)]" />
                    CONFIRMED
                  </span>
                  <button
                    type="button"
                    onClick={() => setDailyRewardMinimized(true)}
                    aria-label="Minimize reward notification"
                    title="Minimize notification"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/[0.06] text-lg font-bold text-slate-300 transition hover:border-cyan-300/50 hover:bg-cyan-300/10 hover:text-cyan-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
                  >−</button>
                </div>
              </header>

              <div className="mx-auto mt-7 flex h-24 w-24 items-center justify-center rounded-[1.7rem] border border-cyan-200/30 bg-gradient-to-br from-cyan-300/15 via-blue-500/15 to-violet-500/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_0_38px_rgba(34,211,238,0.13)]">
                <span className="text-5xl drop-shadow-[0_0_18px_rgba(103,232,249,0.35)]" aria-hidden="true">🏆</span>
              </div>

              <p className="mt-6 text-[10px] font-black tracking-[0.28em] text-cyan-300">REWARD UNLOCKED</p>
              <h2 id="daily-reward-title" className="mt-2 text-3xl font-black italic tracking-[-0.04em] text-white sm:text-4xl">
                CONGRATULATIONS
              </h2>
              <p className="mt-2 text-sm text-slate-400">Your community reward has been confirmed.</p>

              <div className="relative mt-7 overflow-hidden rounded-2xl border border-cyan-300/25 bg-gradient-to-br from-[#102b45] via-[#101c38] to-[#171631] px-4 py-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] sm:px-6 sm:py-7">
                <div className="pointer-events-none absolute -right-8 -top-10 h-36 w-36 rounded-full border border-cyan-200/10" />
                <div className="pointer-events-none absolute -right-2 -top-4 h-24 w-24 rounded-full border border-cyan-200/10" />
                <div className="relative text-[9px] font-black tracking-[0.24em] text-slate-400">YOUR REWARD</div>
                <div className="relative z-10 mt-2 whitespace-nowrap text-5xl font-black tracking-[-0.055em] text-cyan-100 drop-shadow-[0_0_18px_rgba(103,232,249,0.55)] sm:text-6xl" style={{ color: '#dffaff', WebkitTextFillColor: '#dffaff', textShadow: '0 0 18px rgba(103,232,249,0.55), 0 2px 12px rgba(0,0,0,0.9)' }}>
                  {dailyRewardQueue[0].amountASE || '30'} <span className="text-2xl tracking-normal sm:text-3xl">ASE</span>
                </div>
                <div className="relative mx-auto mt-4 inline-flex max-w-full items-center gap-2 rounded-full border border-white/10 bg-black/20 px-3 py-1.5 text-[10px] font-bold tracking-[0.12em] text-slate-200">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-300 shadow-[0_0_8px_rgba(103,232,249,0.9)]" />
                  <span className="truncate">{dailyRewardQueue[0].game === 'aseflip' ? 'ASE FLIP' : dailyRewardQueue[0].game === 'wormhole_city' ? 'WORMHOLE CITY' : 'ASE-PLAY'}</span>
                  <span className="text-slate-500">/</span>
                  <span className="shrink-0 text-cyan-200">COMMUNITY DROP</span>
                </div>
              </div>

              <div className="mx-auto mt-5 max-w-sm rounded-xl border border-cyan-300/15 bg-cyan-300/[0.06] px-4 py-4 text-left">
                <p className="mb-2 text-[9px] font-black tracking-[0.2em] text-cyan-200">A MESSAGE FROM ASE-PLAY</p>
                <p className="whitespace-pre-wrap break-words text-sm leading-6 text-slate-200">
                  {dailyRewardQueue[0].playerMessage || 'Your reward has been recorded for your connected wallet. Thanks for being part of the ASE-PLAY gaming community.'}
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setDailyRewardQueue((current) => current.slice(1));
                  setDailyRewardMinimized(false);
                }}
                className="group mt-7 inline-flex w-full items-center justify-center gap-3 rounded-xl border border-cyan-200/40 bg-gradient-to-r from-cyan-300 via-sky-400 to-blue-500 px-6 py-4 text-xs font-black tracking-[0.17em] text-[#03111f] shadow-[0_8px_30px_rgba(34,211,238,0.2)] transition hover:-translate-y-0.5 hover:brightness-110 hover:shadow-[0_12px_36px_rgba(34,211,238,0.3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200 focus-visible:ring-offset-2 focus-visible:ring-offset-[#081426]"
              >
                CONTINUE TO ASE-PLAY
                <span className="text-base transition-transform group-hover:translate-x-1" aria-hidden="true">→</span>
              </button>

              {dailyRewardQueue.length > 1 && (
                <p className="mt-4 text-[9px] font-bold tracking-[0.16em] text-slate-500">
                  {dailyRewardQueue.length - 1} MORE REWARD{dailyRewardQueue.length === 2 ? '' : 'S'} AFTER THIS
                </p>
              )}
            </div>
          </section>
        </div>
      )}
      {dailyRewardQueue.length > 0 && dailyRewardMinimized && (
        <aside
          className="fixed bottom-[5.25rem] right-4 z-[110] w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-cyan-300/35 bg-[#081426]/95 text-left shadow-[0_18px_55px_rgba(0,0,0,0.65),0_0_32px_rgba(34,211,238,0.16)] backdrop-blur-xl"
          role="status"
          aria-live="polite"
          aria-label="Minimized ASE-PLAY reward notification"
        >
          <div className="h-[2px] bg-gradient-to-r from-cyan-300 via-sky-400 to-violet-400" />
          <div className="flex items-start gap-3 p-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cyan-300/25 bg-cyan-300/10 text-xl">🏆</div>
            <button
              type="button"
              onClick={() => setDailyRewardMinimized(false)}
              className="min-w-0 flex-1 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 rounded-lg"
              aria-label="Reopen congratulations reward"
            >
              <span className="block text-[9px] font-black tracking-[0.18em] text-cyan-200">ASE-PLAY · REWARD UNLOCKED</span>
              <span className="mt-1 block truncate text-sm font-black text-white">Congratulations!</span>
              <span className="mt-0.5 block text-xs font-semibold text-cyan-100">{dailyRewardQueue[0].amountASE || '30'} ASE confirmed</span>
              <span className="mt-1 block text-[10px] text-slate-400">Tap to view your message</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setDailyRewardQueue((current) => current.slice(1));
                setDailyRewardMinimized(false);
              }}
              aria-label="Dismiss reward notification"
              title="Dismiss notification"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 text-sm text-slate-400 transition hover:border-rose-300/40 hover:bg-rose-300/10 hover:text-rose-200"
            >×</button>
          </div>
          {dailyRewardQueue.length > 1 && (
            <div className="border-t border-white/10 px-4 py-2 text-[9px] font-bold tracking-[0.14em] text-slate-400">
              {dailyRewardQueue.length - 1} MORE REWARD NOTIFICATION{dailyRewardQueue.length === 2 ? '' : 'S'}
            </div>
          )}
        </aside>
      )}
      <>
        {showRewardInbox && (
            <section
              className="fixed bottom-[5.2rem] right-4 z-[120] flex max-h-[min(70vh,34rem)] w-[min(25rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-cyan-300/30 bg-[#081426]/[0.98] text-left shadow-[0_20px_70px_rgba(0,0,0,0.72),0_0_35px_rgba(34,211,238,0.13)] backdrop-blur-xl"
              aria-label="ASE-PLAY notification inbox"
            >
              <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-white/[0.03] px-4 py-3">
                <div>
                  <p className="text-[10px] font-black tracking-[0.2em] text-cyan-200">ASE-PLAY</p>
                  <h3 className="mt-0.5 text-sm font-black text-white">Notification inbox</h3>
                  <p className="mt-0.5 text-[10px] text-slate-400">Reward messages stay here until you remove them.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowRewardInbox(false)}
                  aria-label="Close notifications"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 text-lg text-slate-300 hover:border-cyan-300/40 hover:text-white"
                >×</button>
              </div>
              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
                {!connected || !walletNativeAddress ? (
                  <div className="px-4 py-8 text-center">
                    <div className="text-2xl">🔐</div>
                    <p className="mt-2 text-xs font-bold text-slate-200">Connect your wallet</p>
                    <p className="mt-1 text-[10px] leading-5 text-slate-400">Connect your Asentum wallet using the button in the header to load your personal reward notifications.</p>
                  </div>
                ) : rewardNotifications.length ? rewardNotifications.map((item) => {
                  const expanded = expandedRewardId === String(item.id);
                  return (
                    <article key={item.id} className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.035]">
                      <div className="flex items-start gap-2.5 p-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-cyan-300/20 bg-cyan-300/10">🏆</div>
                        <button
                          type="button"
                          onClick={() => {
                            const nextExpanded = expanded ? '' : String(item.id);
                            setExpandedRewardId(nextExpanded);
                            if (!item.read) {
                              updateRewardInbox((current) => current.map((entry) => String(entry.id) === String(item.id) ? { ...entry, read: true } : entry));
                            }
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-black text-white">{item.amountASE || '30'} ASE reward confirmed</span>
                            {!item.read && <span className="rounded-full bg-cyan-300/15 px-1.5 py-0.5 text-[8px] font-black tracking-wider text-cyan-200">NEW</span>}
                          </span>
                          <span className="mt-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-400">{item.game === 'aseflip' ? 'ASE FLIP' : item.game === 'wormhole_city' ? 'WORMHOLE CITY' : 'ASE-PLAY'} · {item.createdAt || item.created_at ? new Date(item.createdAt || item.created_at).toLocaleString() : 'Community reward'}</span>
                          <span className="mt-1 block text-[10px] font-bold text-cyan-200">{expanded ? 'Hide message' : 'Read message'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            updateRewardInbox((current) => current.filter((entry) => String(entry.id) !== String(item.id)));
                            if (expanded) setExpandedRewardId('');
                          }}
                          aria-label="Remove notification"
                          title="Remove notification"
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 text-sm text-slate-400 hover:border-rose-300/40 hover:bg-rose-300/10 hover:text-rose-200"
                        >×</button>
                      </div>
                      {expanded && (
                        <div className="border-t border-cyan-300/15 bg-cyan-300/[0.05] px-3 py-3">
                          <p className="text-[9px] font-black tracking-[0.16em] text-cyan-200">MESSAGE FROM ASE-PLAY</p>
                          <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-slate-200">{item.playerMessage || 'Your reward has been recorded for your connected wallet. Thanks for being part of the ASE-PLAY gaming community.'}</p>
                        </div>
                      )}
                    </article>
                  );
                }) : (
                  <div className="px-4 py-8 text-center">
                    <div className="text-2xl">🔔</div>
                    <p className="mt-2 text-xs font-bold text-slate-200">No notifications yet</p>
                    <p className="mt-1 text-[10px] text-slate-500">Confirmed community rewards will appear here.</p>
                  </div>
                )}
              </div>
              <div className="border-t border-white/10 px-4 py-2 text-[9px] text-slate-500">{connected && walletNativeAddress ? 'Saved on this browser for this connected wallet until removed.' : 'Your reward inbox is private to your connected wallet.'}</div>
            </section>
          )}
          <button
            ref={notificationButtonRef}
            type="button"
            onPointerDown={handleNotificationPointerDown}
            onPointerMove={handleNotificationPointerMove}
            onPointerUp={finishNotificationPointer}
            onPointerCancel={finishNotificationPointer}
            onClick={() => {
              if (suppressNotificationClickRef.current) {
                suppressNotificationClickRef.current = false;
                return;
              }
              setShowRewardInbox((open) => !open);
            }}
            aria-label="Open notification inbox. Drag to move."
            aria-description="Drag this button to reposition it. Its position is saved on this device."
            aria-expanded={showRewardInbox}
            title="Drag to move notifications"
            style={{
              ...(notificationPosition
                ? { left: notificationPosition.x, top: notificationPosition.y, right: 'auto', bottom: 'auto' }
                : {}),
              touchAction: 'none',
              cursor: isDraggingNotification ? 'grabbing' : 'grab',
            }}
            className={`fixed z-[125] inline-flex select-none items-center gap-2 rounded-full border border-cyan-300/35 bg-[#081426]/95 px-4 py-3 text-xs font-black text-cyan-100 shadow-[0_12px_36px_rgba(0,0,0,0.55),0_0_22px_rgba(34,211,238,0.18)] backdrop-blur-xl transition hover:-translate-y-0.5 hover:border-cyan-200/70 hover:bg-[#10233c] ${isDraggingNotification ? 'scale-[1.03] shadow-[0_16px_42px_rgba(34,211,238,0.24)]' : ''} ${notificationPosition ? '' : 'bottom-4 right-4'}`}
          >
            <span className="text-base">🔔</span>
            Notifications
            {rewardNotifications.filter((item) => !item.read).length > 0 && (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-cyan-300 px-1 text-[9px] font-black text-[#061321]">
                {rewardNotifications.filter((item) => !item.read).length}
              </span>
            )}
          </button>
      </>
      <audio ref={musicRef} src={musicUrl || undefined} loop onPlay={() => setMusicPlaying(true)} onPause={() => setMusicPlaying(false)} />
      <div
        className="pointer-events-none absolute -inset-px transition-opacity duration-300 rounded-3xl"
        style={{ opacity: isHovered ? 1 : 0, background: `radial-gradient(600px circle at ${mousePos.x}px ${mousePos.y}px, rgba(99, 102, 241, 0.08), transparent 80%)` }}
      />

      <header className="asecasino-header relative z-30 border-b border-slate-900/80 bg-[#070914] px-4 sm:px-6 py-4 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => navigateTo('lobby')}
          aria-label="Go to ASE-PLAY home"
          className="flex items-center space-x-3 text-left"
        >
          <img src="/ase-play-logo-icon.png" alt="ASE-PLAY logo" width="44" height="47" style={{ height: 44, width: 'auto', flexShrink: 0 }} />
          <span>
            <span className="block font-black tracking-[0.08em] text-lg text-white leading-none">ASE-PLAY</span>
            <span className="block text-[10px] text-indigo-400 font-semibold tracking-widest uppercase mt-1">The Home of Gaming on Asentum</span>
          </span>
        </button>
        <div className="flex items-center space-x-2 sm:space-x-3">
          {(activePage !== 'lobby' && activePage !== 'casino') && <button type="button" onClick={() => navigateTo('lobby')} className="rounded-xl border border-slate-700 px-3 py-2 text-[10px] font-extrabold text-slate-200 transition hover:border-cyan-400 hover:text-cyan-200">← Lobby</button>}
          <div className="bg-[#0e1024] border border-slate-800/80 px-3 sm:px-4 py-2 rounded-xl flex items-center space-x-2 text-xs shadow-inner">
            <span className="text-slate-400 hidden sm:inline">Balance:</span>
            <span className="font-extrabold text-cyan-300 font-mono">{formattedWalletBalance} ASE</span>
          </div>
          {!connected && (
            <button
              type="button"
              onClick={openConnect}
              disabled={vault.connecting}
              className="px-5 py-2.5 rounded-xl font-bold bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 transition-all shadow-lg shadow-indigo-600/30 text-xs text-white cursor-pointer disabled:opacity-60"
            >
              {vault.connecting ? 'Connecting…' : 'Connect Wallet'}
            </button>
          )}
          {/* Always mounted: the Asentum connect modal lives inside this component, so
              openConnect() does nothing if it is not rendered. Visually hidden until an
              Asentum wallet is connected (then it shows the usual address menu). */}
          <ConnectButton
            className={connected && !vaultActive ? 'px-5 py-2.5 rounded-xl font-bold bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 transition-all shadow-lg shadow-indigo-600/30 text-xs text-white cursor-pointer' : undefined}
            style={connected && !vaultActive ? undefined : { position: 'absolute', width: 1, height: 1, padding: 0, overflow: 'hidden', pointerEvents: 'none', color: 'transparent', fontSize: 0 }}
            bg="transparent"
            border="none"
            radius={10}
            text={connected && !vaultActive ? 'Connect Wallet' : '\u200b'}
          />
          {vaultActive && (
            <button
              type="button"
              onClick={() => vault.disconnect()}
              title="AseVault connected — click to disconnect"
              className="px-4 py-2.5 rounded-xl font-bold border border-cyan-500/40 bg-[#0e1024] hover:border-cyan-300 transition-all text-xs text-cyan-200 cursor-pointer"
            >
              AseVault · {shortAddress(vault.address)} · Disconnect
            </button>
          )}
          {!connected && vault.error && <span className="max-w-[220px] text-[10px] text-rose-400">{vault.error}</span>}
        </div>
        {activePage === 'aseflip' && <div className="aseflip-tools flex flex-wrap items-center justify-end gap-2 mt-2 sm:mt-0">
          <button type="button" onClick={() => setNeonTheme((value) => { const next = !value; window.localStorage.setItem('aseflip:neon', String(next)); return next; })} className="rounded-lg border border-slate-700 px-2.5 py-2 text-[10px] font-bold text-slate-300 hover:border-cyan-400" title="Switch theme">{neonTheme ? '🌙 Dark' : '✨ Neon'}</button>
          <button type="button" onClick={() => setMuted((value) => { const next = !value; window.localStorage.setItem('aseflip:muted', String(next)); return next; })} className="rounded-lg border border-slate-700 px-2.5 py-2 text-[10px] font-bold text-slate-300 hover:border-cyan-400" title="Toggle result sounds">{muted ? '🔇 Muted' : '🔊 Sound'}</button>
          <label className="rounded-lg border border-slate-700 px-2.5 py-2 text-[10px] font-bold text-slate-300 hover:border-cyan-400 cursor-pointer">♫ Add music<input type="file" accept="audio/*" className="hidden" onChange={onMusicFile} /></label>
          {musicUrl && <button type="button" onClick={() => { const audio = musicRef.current; if (!audio) return; if (audio.paused) { audio.volume = musicVolume; audio.play().catch(() => {}); } else audio.pause(); }} className="rounded-lg border border-slate-700 px-2.5 py-2 text-[10px] font-bold text-cyan-200">{musicPlaying ? 'Pause music' : 'Play music'}</button>}
        </div>}
      </header>

      {activePage === 'names' ? (
        <NamesMarketplace client={client} marketplaceContract={namesMarketplaceContract} registryContract={nameRegistryContract} connected={connected} walletAddress={marketplaceWalletAddress} walletDisplayAddress={walletNativeAddress || address} rpcUrl={activeRpcUrl} openConnect={openConnect} />
      ) : activePage === 'wormhole' ? (
        <main className="relative z-10 mx-auto flex w-full max-w-[1600px] flex-1 items-stretch justify-center p-2 sm:p-4">
          <Suspense fallback={<div className="flex min-h-[60vh] w-full items-center justify-center rounded-2xl border border-cyan-400/20 bg-[#08131e] text-sm font-bold text-cyan-100">Loading Wormhole City…</div>}>
            <WormholeCity onExit={() => navigateTo('lobby')} contract={wormholeContract} contractAddress={WORMHOLE_CONTRACT_ADDRESS} walletConnected={connected} walletAddress={address} walletNativeAddress={walletNativeAddress} openConnect={openConnect} waitForReceipt={waitForWormholeReceipt} refreshBalance={refresh} />
          </Suspense>
        </main>
      ) : activePage === 'minebet' ? (
        <main className="relative z-10 mx-auto flex w-full max-w-[1600px] flex-1 flex-col p-2 sm:p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-400/20 bg-[#0b1020] px-4 py-3 text-xs text-slate-300">
            <div><strong className="text-white">Mine$Bet</strong><span className="ml-2 text-cyan-300">Multiplayer · 5 ASE per round</span><p className="mt-1 text-slate-400">Connect using the Asentum extension or Telegram wallet. Supports desktop and mobile controls.</p></div>
            <a href="https://t.me/AseBetAndMineBet" target="_blank" rel="noopener noreferrer" className="rounded-lg border border-slate-700 px-3 py-2 font-bold text-cyan-200 hover:border-cyan-400">Mine$Bet Telegram ↗</a>
          </div>
          <div className="min-h-[70vh] flex-1 overflow-hidden rounded-2xl border border-slate-800 bg-black">
            <iframe src="https://minebet.asebet.uk" title="Mine$Bet multiplayer game" className="h-[70vh] min-h-[560px] w-full" allow="fullscreen; pointer-lock; autoplay; microphone" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
          </div>
        </main>
      ) : (activePage === 'lobby' || activePage === 'casino' || activePage === 'names' || activePage === 'presale') ? (
        <AsePlayLobby page={activePage} onNavigate={navigateTo} playerStats={playerStats} pending={pending} connected={connected} walletAddress={walletNativeAddress || address} openConnect={openConnect} onOpenClaims={openPlayClaims} />
      ) : (
      <>
      <nav className="relative z-20 mx-auto mt-4 w-[calc(100%-2rem)] max-w-6xl" aria-label="Choose a game">
        <div role="tablist" aria-label="AseFlip games" className="inline-flex max-w-full flex-wrap gap-2 rounded-2xl border border-slate-800 bg-[#090b18] p-1.5 shadow-lg">
          <button
            id="aseflip-tab-flip"
            type="button"
            role="tab"
            aria-selected={activeGame === 'flip'}
            onClick={() => navigateTo('aseflip')}
            className={`rounded-xl px-4 py-2.5 text-xs font-black uppercase tracking-wider transition ${activeGame === 'flip' ? 'border border-indigo-400/40 bg-gradient-to-r from-indigo-600/30 to-cyan-500/20 text-cyan-100 shadow-md' : 'border border-transparent text-slate-400 hover:border-slate-700 hover:text-white'}`}
          >
            🪙 ASE Flip
          </button>
          <button
            id="aseflip-tab-wormhole"
            type="button"
            role="tab"
            aria-selected={activeGame === 'wormhole'}
            onClick={() => navigateTo('wormhole')}
            className={`rounded-xl px-4 py-2.5 text-xs font-black uppercase tracking-wider transition ${activeGame === 'wormhole' ? 'border border-cyan-400/40 bg-gradient-to-r from-cyan-500/20 to-violet-500/20 text-cyan-100 shadow-md' : 'border border-transparent text-slate-400 hover:border-slate-700 hover:text-white'}`}
          >
            🕳️ Wormhole City <span className="ml-1 rounded-md border border-emerald-400/30 bg-emerald-400/10 px-1.5 py-0.5 text-[9px] text-emerald-200">TESTNET</span>
          </button>
        </div>
      </nav>

      <section className="relative z-10 max-w-6xl w-[calc(100%-2rem)] mx-auto mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2" aria-label="Your local play stats">
        <div className="rounded-xl border border-slate-800 bg-[#0b0e1d]/80 px-3 py-2"><p className="text-[9px] uppercase tracking-widest text-slate-500">Your wins</p><p className="text-lg font-black text-emerald-300">{playerStats.wins}</p></div>
        <div className="rounded-xl border border-slate-800 bg-[#0b0e1d]/80 px-3 py-2"><p className="text-[9px] uppercase tracking-widest text-slate-500">Your losses</p><p className="text-lg font-black text-rose-300">{playerStats.losses}</p></div>
        <div className="rounded-xl border border-slate-800 bg-[#0b0e1d]/80 px-3 py-2"><p className="text-[9px] uppercase tracking-widest text-slate-500">Win streak</p><p className="text-lg font-black text-cyan-300">{playerStats.streak} 🔥</p></div>
        <div className="rounded-xl border border-slate-800 bg-[#0b0e1d]/80 px-3 py-2"><p className="text-[9px] uppercase tracking-widest text-slate-500">Best streak</p><p className="text-lg font-black text-amber-300">{playerStats.bestStreak} 🏆</p></div>
      </section>
      {musicUrl && <div className="relative z-10 max-w-6xl w-[calc(100%-2rem)] mx-auto mt-2 flex flex-wrap items-center gap-3 text-[10px] text-slate-400"><span className="max-w-[220px] truncate">♫ {musicName}</span><label className="flex items-center gap-2">Volume <input type="range" min="0" max="1" step="0.05" value={musicVolume} onChange={(e) => { const value = Number(e.target.value); setMusicVolume(value); if (musicRef.current) musicRef.current.volume = value; }} /></label></div>}

      {!CONTRACT_ADDRESS && (
        <div className="relative z-10 max-w-4xl w-[calc(100%-2rem)] mx-auto mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          Contract address not configured. Set <code>VITE_ASEBET_CONTRACT_ADDRESS</code> to your deployed AseFlip contract.
        </div>
      )}

      {pending && (
        <div className="relative z-10 max-w-4xl w-[calc(100%-2rem)] mx-auto mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <span className="flex-1">You have an unfinished round ({pending.name || 'flip'}, {String(pending.playId).slice(0, 8)}…). Continue to settle it. {refundReady ? 'The refund deadline has passed; you may claim the full stake instead.' : pendingPlay?.refundAvailableAtBlock ? `Refund eligibility starts at block ${pendingPlay.refundAvailableAtBlock}.` : ''}</span>
          <div className="flex items-center gap-3">
            {refundReady && <button onClick={refundPending} disabled={busy} className="underline font-extrabold cursor-pointer hover:text-white disabled:opacity-50 whitespace-nowrap">Refund stake</button>}
            <button onClick={resumePending} disabled={busy} className="underline font-extrabold cursor-pointer hover:text-white disabled:opacity-50 whitespace-nowrap">Continue</button>
          </div>
        </div>
      )}

      {loadError && CONTRACT_ADDRESS && (
        <div className="relative z-10 max-w-4xl w-[calc(100%-2rem)] mx-auto mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          Could not load the contract: {loadError}
        </div>
      )}

      <main className="relative z-10 max-w-4xl mx-auto px-4 py-8 w-full flex-1 flex items-center justify-center">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 w-full items-stretch">

          <div className="md:col-span-5 bg-[#0b0e1d]/90 backdrop-blur-xl border border-slate-800/80 rounded-2xl p-6 flex flex-col justify-between shadow-2xl transition-all duration-300 hover:border-indigo-500/30">
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] font-black uppercase tracking-widest text-indigo-400">{effectiveMode === 'custom' ? 'Your Flip' : 'Quick Flips'}</h2>
                {customAvailable && presetFlips.length > 0 && (
                  <div className="flex rounded-lg border border-slate-800 overflow-hidden text-[10px] font-extrabold uppercase tracking-wider">
                    <button type="button" disabled={busy} onClick={() => setMode('custom')} className={`px-2.5 py-1 cursor-pointer ${effectiveMode === 'custom' ? 'bg-indigo-500/25 text-indigo-200' : 'bg-[#050711] text-slate-500 hover:text-slate-300'}`}>Custom</button>
                    <button type="button" disabled={busy} onClick={() => setMode('presets')} className={`px-2.5 py-1 cursor-pointer ${effectiveMode === 'presets' ? 'bg-indigo-500/25 text-indigo-200' : 'bg-[#050711] text-slate-500 hover:text-slate-300'}`}>Presets</button>
                  </div>
                )}
              </div>

              {effectiveMode === 'custom' ? (
                <>
                  <div className="space-y-2">
                    <div className="flex justify-between items-center text-xs">
                      <span className="text-slate-400 font-medium">Wager Amount</span>
                      <button onClick={() => setBetAmount(formatWei(maxStakeForMultiplier, 4))} disabled={busy} className="text-cyan-400 hover:text-cyan-300 font-extrabold cursor-pointer text-[11px] disabled:opacity-40">MAX</button>
                    </div>
                    <div className="relative">
                      <input
                        type="number"
                        value={betAmount}
                        onChange={(event) => setBetAmount(event.target.value)}
                        min={formatWei(minStakeWei, 1)}
                        max={formatWei(maxStakeWei, 0)}
                        step="0.1"
                        inputMode="decimal"
                        disabled={busy}
                        aria-label="Wager amount in ASE"
                        className="w-full bg-[#050711] border border-slate-800/90 rounded-xl px-4 py-3 text-white font-mono text-sm font-bold focus:outline-none focus:border-indigo-500 transition shadow-inner disabled:opacity-60"
                      />
                      <div className="absolute right-4 top-3.5 text-xs text-indigo-400 font-bold">ASE</div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {STAKE_CHIPS.filter((chip) => {
                        const v = parseAseToWei(chip);
                        return v >= minStakeWei && v <= maxStakeWei;
                      }).map((chip) => (
                        <Chip key={chip} active={Number(betAmount) === Number(chip)} disabled={busy} onClick={() => setBetAmount(chip)}>{chip}</Chip>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex justify-between items-center text-xs">
                      <span className="text-slate-400 font-medium">Target Multiplier</span>
                      <span className="text-cyan-400 font-bold font-mono text-sm">{(Number(customMultH) / 100).toFixed(2)}x</span>
                    </div>
                    <input
                      type="range"
                      min={minMultH / 100}
                      max={maxMultH / 100}
                      step="0.05"
                      value={targetMultiplier}
                      onChange={(event) => setTargetMultiplier(Number.parseFloat(event.target.value))}
                      disabled={busy}
                      aria-label="Target multiplier"
                      className="w-full accent-indigo-500 cursor-pointer bg-[#050711] h-2 rounded-lg disabled:opacity-60"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {MULTIPLIER_CHIPS.filter((c) => c * 100 >= minMultH && c * 100 <= maxMultH).map((chip) => (
                        <Chip key={chip} active={targetMultiplier === chip} disabled={busy} onClick={() => setTargetMultiplier(chip)}>{chip}x</Chip>
                      ))}
                    </div>
                  </div>

                  {customProblem
                    ? <p className="text-[10px] text-rose-400 leading-snug">{customProblem}</p>
                    : <p className="text-[10px] text-slate-500">{formatWei(minStakeWei, 1)}–{formatWei(maxStakeWei, 0)} ASE stake · Gross payout cap {maxGross !== null ? formatWei(maxGross, 0) : '10,000'} ASE</p>}
                </>
              ) : (
                <div className="space-y-2">
                  {presetFlips.map((flip) => {
                    const m = presetMath(flip);
                    const isSelected = flip.id === selectedId;
                    const covered = coversProfit(m.stake, m.gross);
                    return (
                      <button
                        key={flip.id}
                        type="button"
                        disabled={busy}
                        onClick={() => { setSelectedId(flip.id); setLastResult(null); setPhase('idle'); setStatusText('READY TO FLIP'); setStatusColor('text-slate-400'); }}
                        className={`w-full text-left rounded-xl border px-3.5 py-3 transition cursor-pointer disabled:opacity-60 ${isSelected ? 'border-indigo-400/70 bg-indigo-500/10' : 'border-slate-800 bg-[#050711] hover:border-indigo-500/40'}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-white truncate">{flip.name}</span>
                          <span className="text-xs font-black font-mono text-cyan-300">{(Number(flip.multiplierHundredths) / 100).toFixed(2)}x</span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                          <span>Stake {formatWei(m.stake, 2)} ASE</span>
                          <span>Win {m.winPct.toFixed(2)}%</span>
                        </div>
                        {!covered && <div className="mt-1 text-[10px] text-rose-400">House bankroll too low right now</div>}
                      </button>
                    );
                  })}
                  {presetFlips.length === 0 && <p className="text-xs text-slate-500">No preset flips yet.</p>}
                </div>
              )}

              {shownMath && (
                <div className="space-y-2.5 pt-3 border-t border-slate-800/60 text-xs">
                  <div className="space-y-1.5">
                    <div className="flex justify-between items-center">
                      <span className="text-slate-400">Win chance:</span>
                      <span className="font-mono text-white font-bold">{shownMath.winPct.toFixed(2)}%</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#050711] overflow-hidden">
                      <div className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-cyan-400 transition-all duration-300" style={{ width: `${Math.min(100, shownMath.winPct)}%` }} />
                    </div>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400">Fee on every completed play:</span>
                    <span className="font-mono text-amber-300 font-bold">{formatWei(shownMath.fee, 4)} ASE</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400">Paid if you win:</span>
                    <span className="font-mono text-cyan-400 font-bold">{formatWei(shownMath.net, 3)} ASE</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400">Profit if you win:</span>
                    <span className="font-mono text-emerald-400 font-bold">{shownMath.profit >= 0n ? '+' : ''}{formatWei(shownMath.profit, 3)} ASE</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400">Return to player:</span>
                    <span className="font-mono text-slate-200 font-bold">{shownMath.rtp.toFixed(2)}%</span>
                  </div>
                  <p className="text-[10px] text-slate-500">The fee is 10% of your stake on both wins and losses. A full refund has no fee. You confirm two wallet transactions per round: stake, then settlement.</p>
                </div>
              )}
            </div>

            <button
              onClick={playSelected}
              disabled={playDisabled}
              className="mt-6 w-full bg-gradient-to-r from-indigo-600 via-purple-600 to-cyan-500 hover:from-indigo-500 hover:to-cyan-400 text-white py-3.5 rounded-xl font-black tracking-wider text-xs uppercase shadow-lg shadow-indigo-600/30 transition-all transform active:scale-98 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {buttonLabel}
            </button>
          </div>

          <div className="md:col-span-7 bg-[#0b0e1d]/90 backdrop-blur-xl border border-slate-800/80 rounded-2xl p-6 sm:p-8 flex flex-col justify-between shadow-2xl transition-all duration-300 hover:border-indigo-500/30 min-h-[380px]">
            <div className="flex-1 flex flex-col items-center justify-center space-y-4">
              <div className={`relative aseflip-multiplier-stage ${multiplierAnimating ? 'is-counting' : ''} ${multiplierLanded ? 'is-landed' : ''}`}>
                <div className={`aseflip-multiplier-aura absolute -inset-2 rounded-full bg-gradient-to-r ${glowColor} opacity-20 blur-xl animate-pulse transition-all duration-500`}></div>
                <div className={`relative aseflip-multiplier-value text-6xl md:text-8xl font-black font-mono tracking-tighter drop-shadow-2xl transition-colors duration-300 ${numberColor}`}>{showRound ? bigText : idleBig}</div>
              </div>
              {(showRound ? captionText : idleCaption) && <div className="text-[11px] font-mono text-slate-400">{showRound ? captionText : idleCaption}</div>}
              {statusText && <div aria-live="polite" className={`text-[11px] font-extrabold tracking-widest uppercase text-center ${statusColor}`}>{statusText}</div>}
              <RoundSteps phase={phase} outcome={lastResult ? lastResult.won : null} />
            </div>

            {lastResult?.won && <button type="button" onClick={shareLastWin} className="mt-4 self-center rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-[10px] font-black uppercase tracking-widest text-emerald-200 hover:bg-emerald-500/20">Share your win ↗</button>}
            <div className="border-t border-slate-800/60 pt-4 flex items-center justify-between text-xs text-slate-500 gap-2">
              <span className="font-semibold">Recent Flips:</span>
              <div className="flex flex-wrap justify-end gap-2 font-mono">
                {recent.length ? recent.map((r) => (
                  <span key={r.id} className={`px-3 py-1 rounded-lg font-extrabold text-[11px] border shadow-sm ${r.won ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-rose-500/10 border-rose-500/30 text-rose-300'}`}>{r.label}</span>
                )) : <span className="text-slate-600 text-xs">No rounds settled yet</span>}
              </div>
            </div>
          </div>

        </div>
      </main>


      <footer className="relative z-10 text-center px-4 py-4 text-[11px] text-slate-500 border-t border-slate-900/80 bg-[#070914]/80 backdrop-blur-md space-y-1">
        <div>
          ASE-PLAY · The Home of Gaming on Asentum · Testnet environment
          {CONTRACT_ADDRESS && (
            <>
              {' · '}
              <a href={`${EXPLORER_BASE}/address/${CONTRACT_ADDRESS}`} target="_blank" rel="noreferrer" className="text-slate-400 underline hover:text-cyan-300">View ASE Flip contract</a>
            </>
          )}
        </div>
        <div className="text-indigo-400 font-medium">
          ASE Flip and Wormhole City use Asentum testnet ASE
          {' · '}
          <button onClick={() => setShowInfo(true)} className="underline hover:text-indigo-300 cursor-pointer">How results work</button>
        </div>
      </footer>

      {showInfo && <InfoModal onClose={() => setShowInfo(false)} />}
      <span className="sr-only" aria-live="polite">{musicPlaying ? `Music playing: ${musicName}` : 'Music paused'}</span>
        </>
      )}
      <WalletChooser
        open={chooserOpen && !connected}
        busy={vault.connecting}
        onClose={() => setChooserOpen(false)}
        onAsentum={() => { setChooserOpen(false); asentumWallet.openConnect(); }}
        onAseVault={() => { setChooserOpen(false); vault.connect(); }}
      />
    </div>
  );
}

export default function App() {
  return (
    <AsentumProvider
      rpc={ASENTUM_RPC_URL}
      dappName="ASE-PLAY"
      telegramBot="AsentumBot"
      persist={true}
      onConnect={(address) => console.log('Connected:', address)}
      onDisconnect={() => console.log('Disconnected')}
    >
      <AseVaultWalletProvider dappName="ASE-PLAY">
        <AsePlayApp />
      </AseVaultWalletProvider>
    </AsentumProvider>
  );
}