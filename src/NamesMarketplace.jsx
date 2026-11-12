import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ase1ToHex } from '@asentum/connect';
import './NamesMarketplace.css';

const MARKETPLACE_ADDRESS = String(import.meta.env.VITE_NAMES_MARKETPLACE_CONTRACT_ADDRESS || 'ase10d2gjp9kyme40ynfsesm9xwpntnjs42m3zzfuk').trim(); // testnet Names Marketplace deployment
const MARKETPLACE_ADDRESS_HEX = MARKETPLACE_ADDRESS
  ? (MARKETPLACE_ADDRESS.toLowerCase().startsWith('ase1') ? ase1ToHex(MARKETPLACE_ADDRESS) : MARKETPLACE_ADDRESS.toLowerCase())
  : '';
const WEI = 10n ** 18n;

const NAMES_REGISTRY_ADDRESS = 'ase1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqty736ey';
const NAMES_HISTORY_START_BLOCK = 1200000;
function isLogPayload(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length);
}

function parseLogPayloadText(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return isLogPayload(parsed) ? parsed : null;
  } catch { /* Try decoding UTF-8 hex or extracting a JSON object below. */ }

  if (/^0x(?:[0-9a-f]{2})+$/i.test(text)) {
    try {
      const bytes = Uint8Array.from(text.slice(2).match(/.{2}/g), (byte) => parseInt(byte, 16));
      const decoded = new TextDecoder().decode(bytes).replace(/\0/g, '').trim();
      try {
        const parsed = JSON.parse(decoded);
        if (isLogPayload(parsed)) return parsed;
      } catch {
        const start = decoded.indexOf('{');
        const end = decoded.lastIndexOf('}');
        if (start >= 0 && end > start) {
          const parsed = JSON.parse(decoded.slice(start, end + 1));
          if (isLogPayload(parsed)) return parsed;
        }
      }
    } catch { /* Ignore malformed UTF-8 event payloads. */ }
  }
  return null;
}

function decodeLogPayload(log) {
  // Prefer the raw event payload over generic decoded args/return values.
  for (const candidate of [log?.payload, log?.data, log?.args, log?.returnValue]) {
    if (typeof candidate === 'string') {
      const parsed = parseLogPayloadText(candidate);
      if (parsed) return parsed;
    } else if (isLogPayload(candidate)) {
      return candidate;
    }
  }
  return {};
}
function rpcBaseFor(client, rpcUrl) {
  // explorer.asentum.com exposes REST routes under /rpc, but Ethereum JSON-RPC
  // methods (eth_blockNumber / eth_getLogs) are served at POST / on the host.
  const candidate = String(rpcUrl || client?.rpc || client?.defaultRpc || 'https://testnet.asentum.com')
    .trim()
    .replace(/\/+$/, '');
  try {
    const endpoint = new URL(candidate);
    if (endpoint.hostname === 'explorer.asentum.com' && endpoint.pathname.replace(/\/+$/, '') === '/rpc') {
      endpoint.pathname = '';
    }
    return endpoint.toString().replace(/\/+$/, '');
  } catch {
    return candidate;
  }
}
async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('Asentum RPC request timed out after ' + Math.round(timeoutMs / 1000) + ' seconds.');
    if (error instanceof TypeError) throw new Error('Could not reach Asentum JSON-RPC. Check the RPC URL, CORS and network connection.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function retryAfterDelayMs(value, attempt) {
  const raw = String(value || '').trim();
  let delayMs = Number(raw) * 1000;
  if (!Number.isFinite(delayMs) || delayMs <= 0) {
    const date = Date.parse(raw);
    delayMs = Number.isFinite(date) ? date - Date.now() : 1000 * (2 ** attempt);
  }
  return Math.max(250, Math.min(10000, delayMs));
}

async function postJsonRpc(url, payload, timeoutMs = 15000, max429Retries = 2) {
  for (let attempt = 0; ; attempt += 1) {
    let response;
    try {
      response = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        cache: 'no-store',
      }, timeoutMs);
    } catch (error) {
      const wrapped = new Error(error?.message || 'Asentum RPC network request failed.');
      wrapped.kind = 'network';
      throw wrapped;
    }

    const responseText = await response.text();
    if (response.status === 429) {
      if (attempt < max429Retries) {
        await new Promise((resolve) => setTimeout(
          resolve,
          retryAfterDelayMs(response.headers.get('Retry-After'), attempt),
        ));
        continue;
      }
      const limited = new Error('Asentum RPC rate limit reached (HTTP 429). Retry after a short pause.');
      limited.kind = 'rate_limited';
      limited.status = 429;
      throw limited;
    }

    let body;
    try {
      body = JSON.parse(responseText);
    } catch {
      const nonJson = new Error(
        'Asentum RPC returned a non-JSON response (HTTP ' + response.status + '). ' +
        responseText.slice(0, 180).replace(/\s+/g, ' '),
      );
      nonJson.kind = 'non_json';
      nonJson.status = response.status;
      throw nonJson;
    }

    if (!response.ok) {
      const httpError = new Error(
        'Asentum RPC HTTP ' + response.status + ': ' +
        String(body?.message || body?.error?.message || body?.error || 'request failed'),
      );
      httpError.kind = 'http';
      httpError.status = response.status;
      throw httpError;
    }

    if (body?.error) {
      const message = typeof body.error === 'string'
        ? body.error
        : String(body.error.message || 'Asentum JSON-RPC request failed.');
      const rpcError = new Error(message);
      rpcError.kind = 'rpc';
      rpcError.code = Number(body.error.code);
      throw rpcError;
    }

    if (!Object.prototype.hasOwnProperty.call(body || {}, 'result')) {
      const invalid = new Error('Asentum returned no JSON-RPC result.');
      invalid.kind = 'invalid_response';
      throw invalid;
    }
    return body.result;
  }
}

async function readFinalizedHeads(client, rpcUrl) {
  const rpc = rpcBaseFor(client, rpcUrl);
  const result = await postJsonRpc(rpc, {
    jsonrpc: '2.0',
    id: 1,
    method: 'eth_blockNumber',
    params: [],
  }, 10000);
  if (typeof result !== 'string') {
    throw new Error('Finalized block lookup failed: invalid eth_blockNumber result.');
  }
  let finalized = 0;
  try { finalized = Number(BigInt(result)); } catch { finalized = 0; }
  if (!Number.isSafeInteger(finalized) || finalized <= 0) throw new Error('Invalid finalized block height.');
  return { finalized: String(finalized), tip: String(finalized), source: 'eth_blockNumber' };
}

async function readFinalizedLogs(client, address, fromBlock, toBlock, rpcUrl, onChunk, eventTopics = null) {
  const rpc = rpcBaseFor(client, rpcUrl);
  const contract = normalizeAddress(address);
  const logs = [];
  if (!Number.isSafeInteger(fromBlock) || !Number.isSafeInteger(toBlock) || toBlock < fromBlock) return logs;

  const startedAt = Date.now();
  const maxDurationMs = 60000;
  const maxRangeRequests = 80;
  let rangeRequests = 0;

  async function readRange(start, end, depth = 0) {
    if (Date.now() - startedAt >= maxDurationMs) {
      throw new Error('Marketplace history scan stopped after its 60-second safety budget. Refresh to continue.');
    }
    rangeRequests += 1;
    if (rangeRequests > maxRangeRequests) {
      throw new Error('Marketplace history scan stopped after 80 range requests. Reduce the scan range or use a retained-history index.');
    }

    try {
      const remainingMs = Math.max(1000, maxDurationMs - (Date.now() - startedAt));
      const result = await postJsonRpc(rpc, {
        jsonrpc: '2.0',
        id: rangeRequests,
        method: 'eth_getLogs',
        params: [{
          address: contract,
          fromBlock: '0x' + start.toString(16),
          toBlock: '0x' + end.toString(16),
          ...(Array.isArray(eventTopics) && eventTopics.length ? { topics: [eventTopics] } : {}),
        }],
      }, Math.min(15000, remainingMs));

      if (!Array.isArray(result)) {
        throw new Error('Asentum returned an invalid event-log response for blocks ' + start + '–' + end + '.');
      }
      logs.push(...result);
    } catch (error) {
      const isExplicitRangeLimit = error?.kind === 'rpc' &&
        error.code === -32602 &&
        /log scan:\s*requested range\s+\d+\s+exceeds\s+10000-block limit/i.test(String(error.message || ''));
      if (isExplicitRangeLimit && end > start && depth < 8) {
        const middle = Math.floor((start + end) / 2);
        await readRange(start, middle, depth + 1);
        await readRange(middle + 1, end, depth + 1);
        return;
      }
      throw new Error(
        'Asentum event query failed for blocks ' + start + '–' + end + ': ' +
        (error?.message || String(error)),
      );
    }
  }

  // Asentum accepts at most 10,000 blocks per request (inclusive).
  // Use smaller sequential chunks; only an explicit -32602 range-limit response
  // can trigger subdivision. Network/CORS/429/non-JSON failures stop the scan.
  const chunkSize = 9000;
  for (let start = fromBlock; start <= toBlock; start += chunkSize) {
    const end = Math.min(toBlock, start + chunkSize - 1);
    const before = logs.length;
    await readRange(start, end);
    if (typeof onChunk === 'function') await onChunk(logs.slice(before), end);
  }
  return logs;
}

const REGISTRY_OWNERSHIP_TOPICS = Object.freeze({
  Registered: '0x92aeebc3bc792ef367722d5bd4d302afe47f7b61e4b9f3916f92f7cf59391fac',
  Transferred: '0x439987717eb8fa9cc6f7ed22b21badec33d58c5d2cc8caf9038a7fcee0b75620',
  ReservedReleased: '0xf3874559adfaf76be09ed564887c1caf4b412d4ce882023bcdf0fbde1692cb36',
});
const REGISTRY_TOPIC_EVENTS = Object.fromEntries(
  Object.entries(REGISTRY_OWNERSHIP_TOPICS).map(([event, topic]) => [topic, event]),
);
const OWNERSHIP_CACHE_VERSION = 1;

function readOwnershipCache(address) {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem('aseplay:native-name-ownership:v1:' + normalizeAddress(address));
    if (!raw) return null;
    const cache = JSON.parse(raw);
    if (cache?.version !== OWNERSHIP_CACHE_VERSION || !Array.isArray(cache.names)) return null;
    const names = cache.names
      .map((value) => String(value || '').replace(/^@/, '').toLowerCase())
      .filter((value) => /^[a-z0-9][a-z0-9-]{1,22}[a-z0-9]$/.test(value) && !value.includes('--'));
    const lastScannedBlock = Number(cache.lastScannedBlock);
    if (!Number.isSafeInteger(lastScannedBlock) || lastScannedBlock < NAMES_HISTORY_START_BLOCK) return null;
    return { names: [...new Set(names)], lastScannedBlock };
  } catch {
    return null;
  }
}

function writeOwnershipCache(address, names, lastScannedBlock) {
  try {
    if (typeof window === 'undefined' || !Number.isSafeInteger(lastScannedBlock) || lastScannedBlock < NAMES_HISTORY_START_BLOCK) return;
    window.localStorage.setItem(
      'aseplay:native-name-ownership:v1:' + normalizeAddress(address),
      JSON.stringify({ version: OWNERSHIP_CACHE_VERSION, names, lastScannedBlock }),
    );
  } catch {
    // Ownership remains usable when browser storage is disabled or full.
  }
}

function registryEventName(log) {
  const explicit = typeof log?.event === 'string'
    ? log.event
    : typeof log?.eventName === 'string'
      ? log.eventName
      : typeof log?.event?.name === 'string'
        ? log.event.name
        : '';
  if (explicit in REGISTRY_OWNERSHIP_TOPICS) return explicit;
  const topic = String(log?.topics?.[0] || '').toLowerCase();
  return REGISTRY_TOPIC_EVENTS[topic] || '';
}

function applyRegistryOwnershipLogs(previousNames, logs, walletAddress) {
  const wallet = normalizeAddress(walletAddress);
  const owned = new Set(previousNames);
  const ordered = [...logs].sort((a, b) => blockOrder(a) - blockOrder(b));

  for (const log of ordered) {
    const event = registryEventName(log);
    if (!event) continue;
    const payload = decodeLogPayload(log);
    const name = String(payload?.name || '').replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,22}[a-z0-9]$/.test(name) || name.includes('--')) continue;

    if (event === 'Registered') {
      const owner = normalizeAddress(payload?.owner);
      if (owner && owner === wallet) owned.add(name);
      else if (owner) owned.delete(name);
    } else if (event === 'ReservedReleased') {
      const owner = normalizeAddress(payload?.to);
      if (owner && owner === wallet) owned.add(name);
      else if (owner) owned.delete(name);
    } else if (event === 'Transferred') {
      const from = normalizeAddress(payload?.from);
      const to = normalizeAddress(payload?.to);
      if (from === wallet) owned.delete(name);
      if (to === wallet) owned.add(name);
    }
  }

  return [...owned].sort((a, b) => a.localeCompare(b));
}

async function readRegistryOwnershipLogs(client, fromBlock, toBlock, rpcUrl) {
  const rpc = rpcBaseFor(client, rpcUrl);
  const contract = normalizeAddress(NAMES_REGISTRY_ADDRESS);
  const logs = [];
  const topics = Object.values(REGISTRY_OWNERSHIP_TOPICS);

  async function readRange(start, end, depth = 0) {
    let response;
    try {
      response = await fetchWithTimeout(rpc, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'eth_getLogs',
          params: [{
            address: contract,
            fromBlock: '0x' + start.toString(16),
            toBlock: '0x' + end.toString(16),
            topics: [topics],
          }],
        }),
      }, 15000);
    } catch (error) {
      if (end > start && depth < 4 && /timeout|timed out|abort/i.test(String(error?.message || error))) {
        const middle = Math.floor((start + end) / 2);
        await readRange(start, middle, depth + 1);
        await readRange(middle + 1, end, depth + 1);
        return;
      }
      throw new Error('Asentum name-history query failed for blocks ' + start + '–' + end + ': ' + (error?.message || error));
    }

    if (!response.ok) {
      if ((response.status === 502 || response.status === 504) && end > start && depth < 4) {
        const middle = Math.floor((start + end) / 2);
        await readRange(start, middle, depth + 1);
        await readRange(middle + 1, end, depth + 1);
        return;
      }
      throw new Error('Asentum name-history query failed (HTTP ' + response.status + ', blocks ' + start + '–' + end + ').');
    }

    const body = await response.json();
    if (body?.error) {
      const message = String(body.error.message || 'Registry event query failed.');
      if (/timeout|too many results|result limit|block range|range too wide/i.test(message) && end > start && depth < 4) {
        const middle = Math.floor((start + end) / 2);
        await readRange(start, middle, depth + 1);
        await readRange(middle + 1, end, depth + 1);
        return;
      }
      throw new Error(message);
    }
    if (!Array.isArray(body?.result)) throw new Error('Asentum returned an invalid name-history response.');
    logs.push(...body.result);
  }

  // Keep registry-history requests sequential and narrowly filtered to avoid
  // large parallel RPC bursts against public Asentum nodes.
  const chunkSize = 9000;
  for (let start = fromBlock; start <= toBlock; start += chunkSize) {
    await readRange(start, Math.min(toBlock, start + chunkSize - 1));
  }
  return logs.sort((a, b) => blockOrder(a) - blockOrder(b));
}

const SHARED_REGISTRY_HISTORY_KEY = 'aseplay:native-name-ownership:registry:v1';
function readSharedRegistryHistory() {
  try {
    const raw = window.localStorage.getItem(SHARED_REGISTRY_HISTORY_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw);
    const cursor = Number(value?.lastScannedBlock);
    if (value?.version !== 1 || !Array.isArray(value.logs) ||
        !Number.isSafeInteger(cursor) || cursor < NAMES_HISTORY_START_BLOCK - 1) return null;
    return { lastScannedBlock: cursor, logs: value.logs };
  } catch { return null; }
}
function writeSharedRegistryHistory(value) {
  try {
    window.localStorage.setItem(SHARED_REGISTRY_HISTORY_KEY, JSON.stringify({
      version: 1,
      lastScannedBlock: value.lastScannedBlock,
      logs: value.logs,
    }));
  } catch {
    // A storage quota failure only affects caching; the live sync still succeeds.
  }
}
function mergeRegistryHistory(previous, incoming) {
  const byKey = new Map();
  for (const log of [...previous, ...incoming]) {
    const key = String(log?.blockNumber ?? log?.block ?? '') + ':' +
      String(log?.transactionHash || log?.txHash || '') + ':' +
      String(log?.logIndex ?? log?.index ?? '') + ':' + String(log?.topics?.[0] || '');
    byKey.set(key, log);
  }
  return [...byKey.values()].sort((a, b) => blockOrder(a) - blockOrder(b));
}

async function syncOwnedNameCollection(client, registryContract, walletAddress, ownedCount, primaryName, finalizedBlock, rpcUrl) {
  const wallet = normalizeAddress(walletAddress);
  if (!wallet) throw new Error('Connect an Asentum wallet to sync owned names.');

  if (ownedCount === 0) {
    writeOwnershipCache(walletAddress, [], finalizedBlock);
    return [];
  }

  // A one-name wallet can be verified directly without scanning registry history.
  if (ownedCount === 1 && primaryName) {
    const record = await registryContract.view('get', [primaryName]);
    if (!record || normalizeAddress(record.owner) !== wallet) {
      throw new Error('The registry count says this wallet owns one name, but the primary name could not be verified against its owner record.');
    }
    writeOwnershipCache(walletAddress, [primaryName], finalizedBlock);
    return [primaryName];
  }

  // The registry exposes namesOfCount(), but no namesOf() collection view.
  // Build one shared, incremental ownership-event index for every wallet in this browser.
  // This avoids rescanning the entire registry history separately for each connected wallet.
  let history = readSharedRegistryHistory();
  if (!history || history.lastScannedBlock > finalizedBlock) {
    history = { lastScannedBlock: NAMES_HISTORY_START_BLOCK - 1, logs: [] };
  }
  const fromBlock = Math.max(NAMES_HISTORY_START_BLOCK, history.lastScannedBlock + 1);
  const freshLogs = fromBlock <= finalizedBlock
    ? await readRegistryOwnershipLogs(client, fromBlock, finalizedBlock, rpcUrl)
    : [];
  let allLogs = mergeRegistryHistory(history.logs, freshLogs);
  let names = applyRegistryOwnershipLogs([], allLogs, walletAddress);
  const matchesRegistry = (items) => (
    items.length === ownedCount && (!primaryName || items.includes(primaryName))
  );

  // If an existing shared cursor missed any historical event, do one verified
  // rebuild from activation before declaring the collection incomplete.
  if (!matchesRegistry(names) && history.lastScannedBlock >= NAMES_HISTORY_START_BLOCK) {
    const completeHistory = await readRegistryOwnershipLogs(client, NAMES_HISTORY_START_BLOCK, finalizedBlock, rpcUrl);
    allLogs = mergeRegistryHistory([], completeHistory);
    names = applyRegistryOwnershipLogs([], allLogs, walletAddress);
  }

  if (!matchesRegistry(names)) {
    throw new Error(
      'Asentum confirms ' + ownedCount + ' name(s) for this wallet, but the shared registry event index resolved ' +
      names.length + '. No partial collection was displayed. Retry the sync after the registry index refreshes.',
    );
  }

  writeSharedRegistryHistory({ lastScannedBlock: finalizedBlock, logs: allLogs });
  writeOwnershipCache(walletAddress, names, finalizedBlock);
  return names;
}

function normalizeChainLog(log, event) {
  return { ...log, event, payload: decodeLogPayload(log) };
}
function blockOrder(log) {
  return Number(log?.blockNumber ?? log?.block ?? log?.height ?? 0) * 100000 + Number(log?.logIndex ?? log?.index ?? 0);
}

// The marketplace contract was deployed at this block. Starting here avoids
// scanning unrelated registry history and keeps the public RPC workload small.
const MARKETPLACE_HISTORY_START_BLOCK = 1269756;
const MARKETPLACE_POLL_INTERVAL_MS = 30000;

function marketplaceRecordKey(item) {
  // A finalized event is uniquely identified by its transaction and log index.
  if (item?.txHash) {
    return 'tx:' + String(item.txHash).toLowerCase() + ':' + String(item.logIndex ?? item.event ?? '');
  }
  if (item?.event === 'NameSold' || item?.event === 'OfferAccepted') {
    if (item?.listingId) return 'sale-listing:' + String(item.listingId);
    if (item?.offerId) return 'sale-offer:' + String(item.offerId);
  }
  if (item?.offerId) return 'offer:' + String(item.offerId);
  if (item?.listingId) return 'listing-event:' + String(item.listingId) + ':' + String(item.event || '') + ':' + String(item.blockNumber || '');
  return [item?.event, item?.name, item?.seller, item?.buyer, item?.blockNumber, item?.amountWei].join(':');
}

function mergeMarketplaceRecords(previous, incoming) {
  const byKey = new Map();
  for (const item of [...previous, ...incoming]) {
    if (!item) continue;
    const key = marketplaceRecordKey(item);
    const existing = byKey.get(key);
    byKey.set(key, existing
      ? { ...item, ...existing, txHash: existing.txHash || item.txHash || '' }
      : item);
  }
  return [...byKey.values()].sort((a, b) => blockOrder(b) - blockOrder(a));
}

const MARKETPLACE_EVENT_TOPICS = Object.freeze({
  // Asentum event topics are BLAKE3 hashes of the exact event names.
  NameListed: '0x304dbfa0e0cb96fdee9abb76061a4f8cf88c85d4c9640e480172084d37bfd4f0',
  OfferMade: '0xa4e50cd4e97de6118329fafd94df70db3e5c36212e92843a498a1c37f7b74a03',
  NameSold: '0x5ac06b4a31b94837fa3f7f27cd716c81b8eb4181373e1549e1276627de471c0b',
  OfferAccepted: '0xdc7907aa2832d763dca3127b780170a6ac8c8b009799d59206f2df06bdf34631',
});
const MARKETPLACE_TOPIC_EVENTS = Object.fromEntries(
  Object.entries(MARKETPLACE_EVENT_TOPICS).map(([event, topic]) => [topic, event]),
);

function parseMarketplaceLog(log) {
  const topic = String(log?.topics?.[0] || '').toLowerCase();
  const event = MARKETPLACE_TOPIC_EVENTS[topic];
  if (!event) return { sale: null, activity: null };

  const payload = decodeLogPayload(log);
  const name = String(payload?.name || '').replace(/^@/, '').toLowerCase();
  if (!name) return { sale: null, activity: null };

  const seller = payload?.seller || '';
  const buyer = payload?.buyer || '';
  const rawAmount = event === 'NameSold'
    ? payload?.priceWei
    : event === 'OfferAccepted' || event === 'OfferMade'
      ? payload?.amountWei
      : payload?.priceWei;
  let amountWei = '0';
  try {
    const parsedAmount = BigInt(String(rawAmount ?? '0'));
    if (parsedAmount > 0n) amountWei = parsedAmount.toString();
  } catch {
    amountWei = '0';
  }

  const txHash = log?.transactionHash || log?.txHash || '';
  const blockNumber = Number(log?.blockNumber ?? log?.block ?? 0);
  const logIndex = Number(log?.logIndex ?? log?.index ?? 0);
  const base = {
    name,
    seller,
    buyer,
    amountWei,
    txHash,
    blockNumber,
    logIndex,
    listingId: payload?.listingId ? String(payload.listingId) : '',
    offerId: payload?.offerId ? String(payload.offerId) : '',
    event,
  };

  // SalePaid is deliberately not queried: each trade is counted once from
  // NameSold (buy-now) or OfferAccepted (accepted offer).
  const isSale = Boolean(
    (event === 'NameSold' || event === 'OfferAccepted') &&
    seller &&
    buyer &&
    amountWei !== '0'
  );
  const isActivity = ['NameListed', 'OfferMade', 'NameSold', 'OfferAccepted'].includes(event);

  return {
    sale: isSale ? base : null,
    activity: isActivity ? base : null,
  };
}
function sameSnapshot(left, right) {
  try { return JSON.stringify(left) === JSON.stringify(right); } catch { return false; }
}

function toWei(value) {
  const raw = String(value ?? '').trim();
  if (!/^\d+(?:\.\d{1,18})?$/.test(raw)) throw new Error('Enter a valid ASE price.');
  const [whole, fraction = ''] = raw.split('.');
  return (BigInt(whole) * WEI + BigInt((fraction + '0'.repeat(18)).slice(0, 18))).toString();
}
function fromWei(value) {
  try {
    const n = BigInt(String(value || '0'));
    const whole = n / WEI;
    const fraction = String(n % WEI).padStart(18, '0').slice(0, 4).replace(/0+$/, '');
    return fraction ? `${whole}.${fraction}` : String(whole);
  } catch { return '—'; }
}
function cleanName(value) {
  const name = String(value || '').trim().replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,22}[a-z0-9]$/.test(name) || name.includes('--')) {
    throw new Error('Names must be 3–24 characters: letters, numbers and single hyphens.');
  }
  return name;
}

function normalizeAddress(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  return String(raw.toLowerCase().startsWith('ase1') ? (ase1ToHex(raw) || raw) : raw).toLowerCase();
}

export default function NamesMarketplace({ client, marketplaceContract, registryContract, connected, walletAddress, walletDisplayAddress, rpcUrl, openConnect }) {
  const clientRef = useRef(client);
  clientRef.current = client;
  const registryContractRef = useRef(registryContract);
  registryContractRef.current = registryContract;
  const rpcUrlRef = useRef(rpcUrl);
  rpcUrlRef.current = rpcUrl;
  const listingsBusyRef = useRef(false);
  const walletRecordsBusyRef = useRef(false);
  const marketplaceFeedBusyRef = useRef(false);
  const marketplaceHistoryRef = useRef(null);
  const [tab, setTab] = useState('explore');
  const [theme, setTheme] = useState(() => {
    try {
      const saved = window.localStorage.getItem('aseplay-names-theme');
      return saved === 'light' || saved === 'dark' ? saved : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    try { window.localStorage.setItem('aseplay-names-theme', theme); } catch { /* Storage may be unavailable. */ }
  }, [theme]);
  const [search, setSearch] = useState('');
  const [listings, setListings] = useState([]);
  const [listingsVerified, setListingsVerified] = useState(false);
  const [listingsError, setListingsError] = useState('');
  const [myOffers, setMyOffers] = useState([]);
  const [myListings, setMyListings] = useState([]);
  const [chainAnalytics, setChainAnalytics] = useState(() => ({
    loading: true,
    feedLoading: true,
    feedVerified: false,
    error: '',
    feedError: '',
    ownershipVerified: false,
    ownershipCountRead: false,
    ownershipSyncing: false,
    ownershipError: '',
    finalizedBlock: 0,
    namesSyncedBlock: 0,
    sales: [],
    activity: [],
    ownedNames: [],
    primaryName: '',
    ownedCount: 0,
  }));
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [offerPrice, setOfferPrice] = useState({});
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadListings = useCallback(async ({ silent = false } = {}) => {
    const activeClient = clientRef.current;
    if (!MARKETPLACE_ADDRESS || !activeClient?.view || listingsBusyRef.current) return;
    listingsBusyRef.current = true;
    if (!silent) setLoading(true);
    try {
      const result = await activeClient.view(MARKETPLACE_ADDRESS, 'getListings', []);
      if (!Array.isArray(result)) {
        throw new Error('getListings() returned an unexpected response; the active listing count is unverified.');
      }
      const nextListings = result;
      setListings((current) => sameSnapshot(current, nextListings) ? current : nextListings);
      setListingsVerified(true);
      setListingsError('');
      if (!silent) setError('');
    } catch (e) {
      // Keep the last verified inventory on transient RPC failures. Never turn
      // a failed or malformed read into a real-looking zero listing count.
      const message = e?.message || String(e);
      setListingsError(message);
      if (!silent) setError('Marketplace data is not available yet: ' + message);
    } finally {
      if (!silent) setLoading(false);
      listingsBusyRef.current = false;
    }
  }, []);

  const loadChainAnalytics = useCallback(async () => {
    const activeClient = clientRef.current;
    const activeRegistry = registryContractRef.current;
    const activeRpcUrl = rpcUrlRef.current;
    setChainAnalytics((current) => ({
      ...current,
      loading: !current.ownershipCountRead,
      ownershipSyncing: true,
    }));

    let finalizedBlock = 0;
    let countRead = false;
    let ownedCount = 0;
    let primaryName = '';

    // Read the authoritative count and primary name directly from the registry.
    try {
      if (!activeRegistry?.view || !walletAddress) {
        throw new Error('Connect an Asentum wallet to verify registry ownership.');
      }

      const [primaryResult, countResult] = await Promise.all([
        activeRegistry.view('primaryOf', [walletAddress]),
        activeRegistry.view('namesOfCount', [walletAddress]),
      ]);

      primaryName = String(primaryResult || '').replace(/^@/, '').toLowerCase();
      ownedCount = Number(countResult || 0);
      if (!Number.isSafeInteger(ownedCount) || ownedCount < 0) {
        throw new Error('Asentum returned an invalid owned-name count.');
      }
      countRead = true;

      // Show the registry's authoritative count immediately. The history scan
      // below only fills in the actual names and should not hold the number at 0.
      setChainAnalytics((current) => ({
        ...current,
        loading: false,
        ownershipCountRead: true,
        ownershipSyncing: true,
        ownershipError: '',
        primaryName,
        ownedCount,
      }));

      // A full history height is needed only when a multi-name collection
      // must be reconstructed from ownership events.
      if (ownedCount > 1 || (ownedCount === 1 && !primaryName)) {
        try {
          const heads = await readFinalizedHeads(activeClient, activeRpcUrl);
          finalizedBlock = Number(heads?.finalized ?? heads?.finalizedHeight ?? 0);
          if (!Number.isSafeInteger(finalizedBlock) || finalizedBlock < NAMES_HISTORY_START_BLOCK) finalizedBlock = 0;
        } catch {
          finalizedBlock = 0;
        }
      }

      if (ownedCount > 1 && !finalizedBlock) {
        throw new Error('Asentum returned the name count, but its finalized block endpoint is unavailable. The complete collection cannot be synced safely yet.');
      }
      if (ownedCount === 1 && !primaryName && !finalizedBlock) {
        throw new Error('This wallet owns a name but has no primary name set. A finalized block is required to recover the full name list.');
      }

      const ownedNames = await syncOwnedNameCollection(
        activeClient, activeRegistry, walletAddress, ownedCount, primaryName, finalizedBlock, activeRpcUrl,
      );

      setChainAnalytics((current) => ({
        ...current,
        loading: false,
        ownershipVerified: true,
        ownershipCountRead: true,
        ownershipSyncing: false,
        ownershipError: '',
        finalizedBlock,
        namesSyncedBlock: finalizedBlock,
        primaryName,
        ownedCount,
        ownedNames,
      }));
    } catch (e) {
      const message = e?.message || 'Unable to read the native name registry.';
      setChainAnalytics((current) => ({
        ...current,
        loading: false,
        ownershipSyncing: false,
        ownershipVerified: current.ownershipVerified,
        ownershipCountRead: current.ownershipCountRead || countRead,
        ownershipError: current.ownershipVerified
          ? 'Refresh failed; showing your last verified collection. ' + message
          : message,
        finalizedBlock: current.ownershipVerified ? current.finalizedBlock : finalizedBlock,
        primaryName: current.ownershipVerified ? current.primaryName : primaryName,
        ownedCount: current.ownershipCountRead ? current.ownedCount : (countRead ? ownedCount : 0),
      }));
    }

  }, [walletAddress]);

  const loadMarketplaceFeed = useCallback(async () => {
    if (marketplaceFeedBusyRef.current || !MARKETPLACE_ADDRESS) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

    const activeClient = clientRef.current;
    const activeRpcUrl = rpcUrlRef.current;
    if (!activeClient) return;

    marketplaceFeedBusyRef.current = true;
    const previousSnapshot = marketplaceHistoryRef.current;
    setChainAnalytics((current) => ({
      ...current,
      feedLoading: !current.feedVerified,
      feedError: '',
    }));

    try {
      const heads = await readFinalizedHeads(activeClient, activeRpcUrl);
      const finalizedBlock = Number(heads?.finalized ?? heads?.finalizedHeight ?? 0);
      if (!Number.isSafeInteger(finalizedBlock) || finalizedBlock < MARKETPLACE_HISTORY_START_BLOCK) {
        throw new Error('Finalized marketplace history is not available yet.');
      }

      let cache = previousSnapshot;
      if (!cache || cache.lastScannedBlock > finalizedBlock) {
        cache = {
          sales: [],
          activity: [],
          lastScannedBlock: MARKETPLACE_HISTORY_START_BLOCK - 1,
        };
      }

      let sales = cache.sales;
      let activity = cache.activity;
      let cursor = cache.lastScannedBlock;
      const fromBlock = Math.max(MARKETPLACE_HISTORY_START_BLOCK, cursor + 1);

      if (fromBlock <= finalizedBlock) {
        await readFinalizedLogs(
          activeClient,
          MARKETPLACE_ADDRESS,
          fromBlock,
          finalizedBlock,
          activeRpcUrl,
          async (chunkLogs, completedThroughBlock) => {
            const parsed = chunkLogs.map(parseMarketplaceLog);
            sales = mergeMarketplaceRecords(
              sales,
              parsed.map((entry) => entry.sale).filter(Boolean),
            );
            activity = mergeMarketplaceRecords(
              activity,
              parsed.map((entry) => entry.activity).filter(Boolean),
            ).slice(0, 12);
            cursor = completedThroughBlock;
          },
          Object.values(MARKETPLACE_EVENT_TOPICS),
        );
      }

      cache = { sales, activity, lastScannedBlock: cursor };
      marketplaceHistoryRef.current = cache;
      setChainAnalytics((current) => ({
        ...current,
        finalizedBlock,
        sales: sameSnapshot(current.sales, sales) ? current.sales : sales,
        activity: sameSnapshot(current.activity, activity) ? current.activity : activity,
        feedLoading: false,
        feedVerified: true,
        feedError: '',
      }));
    } catch (e) {
      setChainAnalytics((current) => ({
        ...current,
        feedLoading: false,
        feedError: e?.message || 'On-chain marketplace history is temporarily unavailable.',
      }));
    } finally {
      marketplaceFeedBusyRef.current = false;
    }
  }, []);

  useEffect(() => {
    void loadListings();
    void loadMarketplaceFeed();

    const refreshVisibleData = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadListings({ silent: true });
      void loadMarketplaceFeed();
    };
    const timer = window.setInterval(refreshVisibleData, MARKETPLACE_POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', refreshVisibleData);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisibleData);
    };
  }, [loadListings, loadMarketplaceFeed]);

  const totalVolumeWei = useMemo(() => chainAnalytics.sales.reduce(
    (sum, sale) => sum + BigInt(sale.amountWei || '0'), 0n
  ), [chainAnalytics.sales]);
  const averageSaleWei = chainAnalytics.sales.length
    ? (totalVolumeWei / BigInt(chainAnalytics.sales.length)).toString() : '0';
  const walletSales = useMemo(() => {
    const wallet = normalizeAddress(walletAddress);
    if (!wallet) return [];

    const eventSales = chainAnalytics.sales.filter((sale) =>
      normalizeAddress(sale.buyer) === wallet || normalizeAddress(sale.seller) === wallet
    );
    const soldListings = myListings
      .filter((item) => item.status === 'sold' && item.seller && item.buyer && item.saleWei)
      .map((item) => ({
        name: String(item.name || '').replace(/^@/, ''),
        seller: item.seller,
        buyer: item.buyer,
        amountWei: String(item.saleWei),
        blockNumber: Number(item.saleBlock || item.createdBlock || 0),
        listingId: String(item.id || ''),
        offerId: '',
        txHash: '',
        event: 'NameSold',
      }));
    const acceptedOffers = myOffers
      .filter((offer) => offer.direction === 'outgoing' && offer.status === 'accepted')
      .map((offer) => ({
        name: String(offer.name || '').replace(/^@/, ''),
        seller: offer.seller || '',
        buyer: offer.buyer || walletAddress,
        amountWei: String(offer.amountWei || '0'),
        blockNumber: Number(offer.createdBlock || 0),
        listingId: String(offer.listingId || ''),
        offerId: String(offer.id || ''),
        txHash: '',
        event: 'OfferAccepted',
      }));

    const byListing = new Map();
    for (const sale of [...eventSales, ...soldListings, ...acceptedOffers]) {
      const key = sale.listingId
        ? 'listing:' + sale.listingId
        : sale.offerId
          ? 'offer:' + sale.offerId
          : sale.txHash
            ? 'tx:' + sale.txHash
            : [sale.name, sale.seller, sale.buyer, sale.blockNumber].join(':');
      const previous = byListing.get(key);
      byListing.set(key, previous
        ? { ...sale, ...previous, txHash: previous.txHash || sale.txHash || '' }
        : sale);
    }

    return [...byListing.values()].sort((a, b) => blockOrder(b) - blockOrder(a));
  }, [chainAnalytics.sales, myListings, myOffers, walletAddress]);

  const walletVolumeWei = useMemo(() => walletSales.reduce(
    (sum, sale) => sum + BigInt(sale.amountWei || '0'), 0n
  ), [walletSales]);

  const exclusiveSales = useMemo(() => chainAnalytics.sales.filter(
    (sale) => BigInt(sale.amountWei || '0') >= 500n * WEI
  ), [chainAnalytics.sales]);
  const showcaseItems = exclusiveSales.slice(0, 12);

  useEffect(() => {
    if (!['my', 'profile'].includes(tab) || !connected || !MARKETPLACE_ADDRESS || !walletAddress) return;
    let live = true;

    const refreshWalletRecords = async () => {
      if (!live || walletRecordsBusyRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const activeClient = clientRef.current;
      if (!activeClient?.view) return;

      walletRecordsBusyRef.current = true;
      try {
        const [mineResult, ownResult] = await Promise.all([
          activeClient.view(MARKETPLACE_ADDRESS, 'getMyOffers', [walletAddress]),
          activeClient.view(MARKETPLACE_ADDRESS, 'getMyListings', [walletAddress]),
        ]);
        const mine = Array.isArray(mineResult) ? mineResult : [];
        const own = Array.isArray(ownResult) ? ownResult : [];
        const activeOwnListings = own.filter((item) => item.status === 'active');
        const incomingSets = await Promise.all(activeOwnListings.map((item) =>
          activeClient.view(MARKETPLACE_ADDRESS, 'getOffers', [String(item.id)]),
        ));
        if (live) {
          const nextOffers = [
            ...mine.map((offer) => ({ ...offer, direction: 'outgoing' })),
            ...incomingSets.flatMap((items) => Array.isArray(items)
              ? items.map((offer) => ({ ...offer, direction: 'incoming' }))
              : []),
          ];
          setMyListings((current) => sameSnapshot(current, own) ? current : own);
          setMyOffers((current) => sameSnapshot(current, nextOffers) ? current : nextOffers);
        }
      } catch {
        // Preserve the last successful wallet data if one read temporarily fails.
      } finally {
        walletRecordsBusyRef.current = false;
      }
    };

    void refreshWalletRecords();
    const timer = window.setInterval(refreshWalletRecords, 12000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refreshWalletRecords();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [tab, connected, walletAddress]);


  const visibleListings = useMemo(() => listings.filter((item) => {
    const n = String(item.name || '').toLowerCase();
    return !search.trim() || n.includes(search.trim().replace(/^@/, '').toLowerCase());
  }), [listings, search]);

  async function waitFor(txHash) {
    if (!txHash) throw new Error('Wallet did not return a transaction hash.');
    const receipt = await client.waitReceipt(txHash, 90000);
    if (!receipt?.success) throw new Error(receipt?.error || 'Transaction failed on chain.');
    return receipt;
  }

  async function createListing(event) {
    event.preventDefault();
    setError(''); setNotice('');
    if (!connected) { openConnect(); return; }
    if (!MARKETPLACE_ADDRESS) { setError('Marketplace contract is not deployed yet. Listing is not enabled.'); return; }
    let normalized;
    let amount;
    try {
      normalized = cleanName(name);
      amount = toWei(price);
      if (BigInt(amount) <= 0n) throw new Error('Price must be greater than zero.');
    } catch (e) { setError(e.message); return; }

    setBusy(true);
    try {
      const record = await registryContract.view('get', [normalized]);
      const owner = normalizeAddress(record?.owner);
      const connectedAddress = normalizeAddress(walletAddress);
      if (!record || !owner) throw new Error(`@${normalized} is not registered.`);

      if (owner === connectedAddress) {
        // Prepare first, then the connected wallet signs the native registry transfer.
        const intentTx = await marketplaceContract.call('createListingIntent', [normalized, amount], '0');
        await waitFor(intentTx);
        const transferTx = await registryContract.call('transfer', [normalized, MARKETPLACE_ADDRESS], '0');
        await waitFor(transferTx);
      } else if (owner === String(MARKETPLACE_ADDRESS_HEX).toLowerCase()) {
        // The previous attempt deposited the name but did not finish activation.
        // Only the seller who prepared the intent can resume it.
        const intent = await client.view(MARKETPLACE_ADDRESS, 'getListingIntent', [normalized]);
        if (!intent || normalizeAddress(intent.seller) !== connectedAddress) {
          throw new Error('This name is already in marketplace escrow under a different listing intent.');
        }
        if (String(intent.priceWei) !== amount) {
          throw new Error(`A pending escrow listing already exists for ${fromWei(intent.priceWei)} ASE. Enter that exact price to finish listing it, or cancel the pending listing to recover the name.`);
        }
      } else {
        throw new Error(`@${normalized} is not owned by this connected wallet.`);
      }

      const finalizeTx = await marketplaceContract.call('finalizeListing', [normalized], '0');
      await waitFor(finalizeTx);
      setNotice(`@${normalized} is now listed for ${price} ASE.`);
      setName(''); setPrice('');
      await loadListings();
      void loadMarketplaceFeed();
    } catch (e) {
      setError(e?.message || String(e));
    } finally { setBusy(false); }
  }

  async function cancelPendingIntent() {
    if (!connected) { openConnect(); return; }
    let normalized;
    try { normalized = cleanName(name); }
    catch (e) { setError(e.message); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const tx = await marketplaceContract.call('cancelListingIntent', [normalized], '0');
      await waitFor(tx);
      setNotice(`Pending listing for @${normalized} was cleared. If the name was already deposited, it has been returned to your wallet.`);
      await loadListings();
      void loadMarketplaceFeed();
    } catch (e) { setError(e?.message || String(e)); }
    finally { setBusy(false); }
  }

  async function buyNow(item) {
    if (!connected) { openConnect(); return; }
    if (!MARKETPLACE_ADDRESS) return setError('Marketplace contract is not deployed yet.');
    setBusy(true); setError(''); setNotice('');
    try {
      const tx = await marketplaceContract.call('buyNow', [String(item.id)], String(item.priceWei || '0'));
      await waitFor(tx);
      setNotice(`Purchase of @${item.name} confirmed.`);
      await loadListings();
      void loadMarketplaceFeed();
    } catch (e) { setError(e?.message || String(e)); }
    finally { setBusy(false); }
  }

  async function cancelListing(item) {
    if (!connected) { openConnect(); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const tx = await marketplaceContract.call('cancelListing', [String(item.id)], '0');
      await waitFor(tx);
      setNotice(`@ ${item.name} has been returned to your wallet.`);
      await loadListings();
      void loadMarketplaceFeed();
    } catch (e) { setError(e?.message || String(e)); }
    finally { setBusy(false); }
  }

  async function offerAction(method, offer) {
    if (!connected) { openConnect(); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const tx = await marketplaceContract.call(method, [String(offer.id)], '0');
      await waitFor(tx);
      setNotice(method === 'acceptOffer' ? `Offer accepted for @${offer.name}.` : method === 'rejectOffer' ? 'Offer rejected.' : 'Offer cancelled and ASE returned.');
      await loadListings();
      void loadMarketplaceFeed();
      if (tab === 'my' || tab === 'profile') {
        const activeClient = clientRef.current;
        const [mineResult, ownResult] = await Promise.all([
          activeClient.view(MARKETPLACE_ADDRESS, 'getMyOffers', [walletAddress]),
          activeClient.view(MARKETPLACE_ADDRESS, 'getMyListings', [walletAddress]),
        ]);
        const mine = Array.isArray(mineResult) ? mineResult : [];
        const own = Array.isArray(ownResult) ? ownResult : [];
        const activeOwnListings = own.filter((item) => item.status === 'active');
        const incomingSets = await Promise.all(activeOwnListings.map((item) =>
          activeClient.view(MARKETPLACE_ADDRESS, 'getOffers', [String(item.id)]),
        ));
        setMyListings(own);
        setMyOffers([
          ...mine.map((item) => ({ ...item, direction: 'outgoing' })),
          ...incomingSets.flatMap((items) => Array.isArray(items)
            ? items.map((item) => ({ ...item, direction: 'incoming' }))
            : []),
        ]);
      }
    } catch (e) { setError(e?.message || String(e)); }
    finally { setBusy(false); }
  }

  async function makeOffer(item) {
    if (!connected) { openConnect(); return; }
    if (!MARKETPLACE_ADDRESS) return setError('Marketplace contract is not deployed yet.');
    let amount;
    try { amount = toWei(offerPrice[item.id]); if (BigInt(amount) <= 0n) throw new Error('Offer must be greater than zero.'); }
    catch (e) { setError(e.message); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const tx = await marketplaceContract.call('makeOffer', [String(item.id)], amount);
      await waitFor(tx);
      setNotice(`Offer sent to the owner of @${item.name}.`);
      void loadMarketplaceFeed();
    } catch (e) { setError(e?.message || String(e)); }
    finally { setBusy(false); }
  }

  const tabs = [
    { id: 'explore', label: 'Explore' },
    { id: 'sell', label: 'Sell a name' },
    { id: 'my', label: 'My activity' },
    { id: 'profile', label: 'Profile' },
  ];

  return (
    <main className="nm-app" data-theme={theme}>
      <div className="nm-shell">
        <header className="nm-header">
          <div className="nm-heading">
            <div className="nm-eyebrow"><img className="nm-eyebrow-mark nm-brand-emblem" src="/ase-play-names-emblem.jpg" alt="ASE-PLAY emblem" /> ASE-PLAY <span className="nm-eyebrow-divider">/</span> NATIVE ASENTUM @NAMES</div>
            <h1>Names <span>Marketplace</span></h1>
            <p>Discover, trade and collect registered Asentum names. Every name remains on the native registry, with secure escrow settlement powered by ASE-PLAY.</p>
            <div className="nm-header-badges">
              <span className="nm-network-badge"><i /> ASENTUM TESTNET</span>
              <span className="nm-assurance">Native registry · On-chain escrow</span>
            </div>
          </div>

          <div className="nm-header-tools">
            <button type="button" className="nm-theme-toggle" onClick={() => setTheme((value) => value === 'dark' ? 'light' : 'dark')} aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>
              <span className="nm-theme-icon" aria-hidden="true">{theme === 'dark' ? '☼' : '☾'}</span>
              <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
            </button>
            <div className="nm-fee-card">
              <span className="nm-fee-icon" aria-hidden="true">↗</span>
              <div><small>SUCCESSFUL SALE FEE</small><strong>5<span>%</span></strong><em>Only when a sale completes</em></div>
            </div>
          </div>
        </header>

        <section className="nm-trust-row" aria-label="Marketplace features">
          <div className="nm-trust-item"><span className="nm-trust-icon">◎</span><div><strong>Native names only</strong><small>Already registered on Asentum</small></div></div>
          <div className="nm-trust-item"><span className="nm-trust-icon">◇</span><div><strong>Escrow protected</strong><small>Names held by the marketplace contract</small></div></div>
          <div className="nm-trust-item"><span className="nm-trust-icon">₳</span><div><strong>No listing charge</strong><small>5% fee on completed sales only</small></div></div>
        </section>

        <section className="nm-market-overview" aria-label="Marketplace trading statistics">
          <article className="nm-market-stat"><span className="nm-market-stat-icon">₳</span><div><small>TOTAL TRADED VOLUME</small><strong>{chainAnalytics.feedVerified ? <>{fromWei(totalVolumeWei.toString())} <em>ASE</em></> : chainAnalytics.feedLoading ? 'Verifying…' : 'Unavailable'}</strong><span>{chainAnalytics.feedVerified ? 'Completed sales only' : chainAnalytics.feedLoading ? 'Reading finalized on-chain sales' : 'Could not verify on-chain sales'}</span></div></article>
          <article className="nm-market-stat"><span className="nm-market-stat-icon nm-market-violet">↗</span><div><small>COMPLETED TRADES</small><strong>{chainAnalytics.feedVerified ? chainAnalytics.sales.length : chainAnalytics.feedLoading ? '…' : '—'}</strong><span>{chainAnalytics.feedVerified ? 'Finalized on-chain sales' : chainAnalytics.feedLoading ? 'Verifying finalized events' : 'Could not verify on-chain sales'}</span></div></article>
          <article className="nm-market-stat"><span className="nm-market-stat-icon nm-market-green">◈</span><div><small>AVERAGE SALE</small><strong>{chainAnalytics.feedVerified ? <>{fromWei(averageSaleWei)} <em>ASE</em></> : chainAnalytics.feedLoading ? 'Verifying…' : 'Unavailable'}</strong><span>{chainAnalytics.feedVerified ? 'Across completed trades' : chainAnalytics.feedLoading ? 'Reading finalized on-chain sales' : 'Could not verify on-chain sales'}</span></div></article>
          <article className="nm-market-stat"><span className="nm-market-stat-icon nm-market-blue">◎</span><div><small>ACTIVE LISTINGS</small><strong>{listingsVerified ? listings.length : loading ? '…' : 'Unavailable'}</strong><span>{listingsVerified ? 'Currently available' : listingsError || 'Reading current contract listings'}</span></div></article>
        </section>

        <nav className="nm-tabs" aria-label="Marketplace sections">
          <div className="nm-tab-list">
            {tabs.map((item) => (
              <button key={item.id} type="button" onClick={() => { setTab(item.id); setError(''); setNotice(''); }} className={'nm-tab ' + (tab === item.id ? 'is-active' : '')} aria-current={tab === item.id ? 'page' : undefined}>
                <span className="nm-tab-indicator" />{item.label}
              </button>
            ))}
          </div>
          <div className={'nm-wallet-state ' + (connected ? 'is-connected' : '')}>
            <span className="nm-wallet-dot" />
            {connected ? 'Wallet connected' : 'Connect wallet to trade'}
          </div>
        </nav>

        {notice && <div role="status" className="nm-message nm-message-success"><span aria-hidden="true">✓</span><div>{notice}</div></div>}
        {error && <div role="alert" className="nm-message nm-message-error"><span aria-hidden="true">!</span><div>{error}</div></div>}

        {tab === 'explore' && <>
          <section className="nm-section-head">
            <div><div className="nm-kicker">THE NAME EXCHANGE</div><h2>Explore names</h2><p>Find your next identity on the Asentum network.</p></div>
            <div className="nm-result-count"><strong>{listingsVerified ? visibleListings.length : loading ? '…' : 'Unavailable'}</strong><span>{listingsVerified ? visibleListings.length === 1 ? 'LISTING' : 'LISTINGS' : 'NOT VERIFIED'}</span></div>
          </section>

          <section className="nm-exclusive-section">
            <div className="nm-exclusive-heading">
              <div><div className="nm-kicker">THE 500+ CLUB</div><h3>Exclusive name sales</h3><p>Confirmed marketplace trades of 500 ASE or more.</p></div>
              <span className="nm-exclusive-count">{chainAnalytics.feedVerified ? `${exclusiveSales.length} VERIFIED SALES` : chainAnalytics.feedLoading ? 'VERIFYING…' : 'UNAVAILABLE'}</span>
            </div>
            {showcaseItems.length ? <div className="nm-marquee-window">
              <div className="nm-marquee-track">
                {showcaseItems.map((sale) => (
                  <article className={'nm-exclusive-card' + (sale.preview ? ' is-preview' : '')} key={sale.txHash ? sale.txHash.toLowerCase() + '-' + sale.logIndex : [sale.event, sale.listingId || sale.offerId || sale.name, sale.blockNumber].join('-')}>
                    <span className="nm-exclusive-crown">✦ EXCLUSIVE</span>
                    <strong>@{sale.name}</strong>
                    <span className="nm-exclusive-price">{fromWei(sale.amountWei)} <small>ASE</small></span>
                    <small className="nm-exclusive-proof">{sale.preview ? 'Preview sample · not a real sale' : sale.event === 'OfferAccepted' ? 'Accepted bid · confirmed' : 'Buy now · confirmed'}</small>
                  </article>
                ))}
              </div>
            </div> : <div className="nm-exclusive-empty">{!chainAnalytics.feedVerified ? chainAnalytics.feedLoading ? 'Verifying finalized on-chain sales…' : 'Unable to verify completed sales right now. The showcase will return when chain data is available.' : 'No confirmed 500+ ASE marketplace trades yet. This showcase fills when a qualifying sale is detected on-chain.'}</div>}
          </section>

          <section className="nm-recent-trades">
            <div className="nm-panel-heading"><div><div className="nm-kicker">ON-CHAIN FEED</div><h3>Recent marketplace activity</h3></div><button type="button" className="nm-feed-refresh" onClick={loadMarketplaceFeed} disabled={chainAnalytics.feedLoading}>{chainAnalytics.feedLoading ? 'Syncing…' : 'Refresh feed'}</button></div>
            {chainAnalytics.activity.length ? <div className="nm-trade-feed">{chainAnalytics.activity.slice(0, 5).map((item, index) => (
              <div className="nm-trade-feed-row" key={(item.txHash || item.name + item.blockNumber + item.event) + index}>
                <span className={'nm-feed-mark ' + (item.event === 'NameSold' || item.event === 'OfferAccepted' ? 'is-sale' : '')}>{item.event === 'NameSold' || item.event === 'OfferAccepted' ? '↗' : item.event === 'OfferMade' ? '◇' : '＋'}</span>
                <div className="nm-feed-main"><strong>@{item.name}</strong><small>{item.event === 'NameSold' ? 'Name purchased' : item.event === 'OfferAccepted' ? 'Bid accepted' : item.event === 'OfferMade' ? 'New bid placed' : 'New listing'} · Block {item.blockNumber || '—'}</small></div>
                <strong className="nm-feed-amount">{fromWei(item.amountWei)} <small>ASE</small></strong>
                {item.txHash && <a className="nm-feed-link" href={'https://explorer.asentum.com/tx/' + encodeURIComponent(item.txHash)} target="_blank" rel="noreferrer">View</a>}
              </div>
            ))}</div> : <div className="nm-inline-empty">{chainAnalytics.feedLoading ? 'Loading recent marketplace events…' : chainAnalytics.feedError ? 'Activity feed is temporarily unavailable.' : 'No marketplace activity has been indexed yet.'}</div>}
            {chainAnalytics.feedError && <div className="nm-analytics-warning">{chainAnalytics.feedError}</div>}
          </section>

          <div className="nm-search-bar">
            <label className="nm-search-field">
              <span className="nm-search-icon" aria-hidden="true">⌕</span>
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name…" aria-label="Search marketplace listings" />
              {search && <button type="button" className="nm-clear-search" onClick={() => setSearch('')} aria-label="Clear search">×</button>}
            </label>
            <button type="button" onClick={loadListings} disabled={loading} className="nm-refresh-button"><span className={loading ? 'nm-spin' : ''} aria-hidden="true">↻</span>{loading ? 'Refreshing' : 'Refresh'}</button>
          </div>

          {!MARKETPLACE_ADDRESS ? (
            <section className="nm-empty-state">
              <div className="nm-empty-art"><span>＠</span><i /><b /></div>
              <div className="nm-kicker">COMING ONLINE</div><h3>The marketplace is being prepared</h3>
              <p>Registered names will appear here once the ASE-PLAY holding contract is deployed and configured. Unregistered names cannot be listed or reserved.</p>
              <button type="button" onClick={() => setTab('sell')} className="nm-primary-button">Prepare a name listing <span>→</span></button>
            </section>
          ) : visibleListings.length === 0 ? (
            <section className="nm-empty-state">
              <div className="nm-empty-art"><span>{search ? '⌕' : '＠'}</span><i /><b /></div>
              <div className="nm-kicker">{search ? 'NO MATCHES FOUND' : loading ? 'SYNCING MARKETPLACE' : 'FRESH INVENTORY'}</div>
              <h3>{loading ? 'Loading listings…' : search ? 'No names match that search' : 'No names listed just yet'}</h3>
              <p>{search ? 'Try another name or clear your search to browse every available listing.' : 'Be the first to list a registered Asentum name and make it available to the community.'}</p>
              {search ? <button type="button" onClick={() => setSearch('')} className="nm-secondary-button">Clear search</button> : <button type="button" onClick={() => setTab('sell')} className="nm-primary-button">List your name <span>→</span></button>}
            </section>
          ) : (
            <div className="nm-listing-grid">
              {visibleListings.map((item) => (
                <article className="nm-listing-card" key={item.id}>
                  <div className="nm-card-topline">
                    <span className="nm-verified-label"><i>✓</i> VERIFIED REGISTRATION</span>
                    <span className="nm-listing-id">#{item.id}</span>
                  </div>
                  <div className={`nm-name-art nm-name-art-v${[...String(item.name || '')].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 4}`}>
                    <div className="nm-name-orbit nm-orbit-one" /><div className="nm-name-orbit nm-orbit-two" />
                    <img src="/ase-play-names-emblem.jpg" alt="" />
                    <span className="nm-name-at">@</span>
                    <strong>{item.name}</strong>
                    <small>ASENTUM NATIVE NAME</small>
                  </div>
                  <div className="nm-card-price-row">
                    <div><span className="nm-field-caption">BUY NOW PRICE</span><strong className="nm-price">{fromWei(item.priceWei)} <small>ASE</small></strong></div>
                    <button type="button" disabled={busy} onClick={() => buyNow(item)} className="nm-buy-button">{busy ? 'Please wait…' : 'Buy now'} <span>↗</span></button>
                  </div>
                  <div className="nm-offer-row">
                    <label className="nm-offer-input"><span>₳</span><input value={offerPrice[item.id] || ''} onChange={(e) => setOfferPrice((v) => ({ ...v, [item.id]: e.target.value }))} inputMode="decimal" placeholder="Your offer in ASE" aria-label={'Offer amount for ' + item.name} /></label>
                    <button type="button" disabled={busy || !offerPrice[item.id]} onClick={() => makeOffer(item)} className="nm-offer-button">Make offer</button>
                  </div>
                  <div className="nm-card-footnote"><span>◇</span> Secure on-chain transaction</div>
                </article>
              ))}
            </div>
          )}
        </>}

        {tab === 'sell' && <div className="nm-sell-layout">
          <section className="nm-sell-panel">
            <div className="nm-kicker">CREATE A LISTING</div>
            <h2>Give your name a new home.</h2>
            <p className="nm-panel-intro">List a name you already own on Asentum. We verify ownership first, then transfer the name into marketplace escrow before the listing goes live.</p>
            <form onSubmit={createListing} className="nm-form">
              <label className="nm-form-label"><span>REGISTERED NAME</span><div className="nm-input-wrap"><b>@</b><input value={name} onChange={(e) => setName(e.target.value)} placeholder="yourname" maxLength={24} autoComplete="off" /><small>.ASENTUM</small></div><em>Use a name already registered to your connected wallet.</em></label>
              <label className="nm-form-label"><span>ASKING PRICE</span><div className="nm-input-wrap"><input value={price} onChange={(e) => setPrice(e.target.value)} placeholder="100" inputMode="decimal" /><b>ASE</b></div></label>
              <div className="nm-fee-explainer"><span>↗</span><div><strong>Only pay when you sell.</strong><p>There is no listing fee. A 5% marketplace fee is deducted only after a successful sale, so you receive 95% of the sale price.</p></div></div>
              <button type="submit" disabled={busy || !name || !price} className="nm-primary-button nm-wide-button">{busy ? 'Processing securely…' : connected ? 'Verify ownership & list' : 'Connect wallet to list'} <span>→</span></button>
              <button type="button" onClick={cancelPendingIntent} disabled={busy || !name || !connected} className="nm-cancel-pending">Cancel pending listing / return escrowed name</button>
            </form>
          </section>

          <aside className="nm-sell-aside">
            <div className="nm-aside-glow" />
            <div className="nm-kicker">BUILT AROUND THE NATIVE REGISTRY</div>
            <h3>From your wallet to the marketplace.</h3>
            <p className="nm-aside-intro">A transparent four-step process. You approve every on-chain action from your connected wallet.</p>
            <ol className="nm-steps">
              <li><span>01</span><div><strong>Verify ownership</strong><p>We confirm the name is registered to your connected wallet.</p></div></li>
              <li><span>02</span><div><strong>Transfer to escrow</strong><p>Your wallet requests approval for the native registry transfer.</p></div></li>
              <li><span>03</span><div><strong>Listing goes live</strong><p>The marketplace contract records the name and asking price.</p></div></li>
              <li><span>04</span><div><strong>Sale settles</strong><p>The buyer pays ASE; the contract splits proceeds 95% / 5%.</p></div></li>
            </ol>
            <div className="nm-aside-note"><span>◎</span> Your wallet remains in control. The marketplace never asks for your seed phrase.</div>
          </aside>
        </div>}

        {tab === 'my' && <div className="nm-activity">
          <section className="nm-activity-header">
            <div><div className="nm-kicker">YOUR DASHBOARD</div><h2>My marketplace</h2><p>Manage your listings and keep track of offers.</p></div>
            <span className="nm-private-badge">PRIVATE TO YOUR WALLET</span>
          </section>
          {!connected ? (
            <section className="nm-connect-panel"><div className="nm-connect-symbol">⌑</div><h3>Your marketplace, in one place.</h3><p>Connect your Asentum wallet to view your active listings, incoming offers and offer activity.</p><button type="button" onClick={openConnect} className="nm-primary-button">Connect wallet <span>→</span></button></section>
          ) : <>
            <section className="nm-wallet-card">
              <div className="nm-wallet-card-main"><img className="nm-wallet-avatar nm-brand-emblem" src="/ase-play-names-emblem.jpg" alt="ASE-PLAY emblem" /><div><small>CONNECTED ASENTUM WALLET</small><strong>{walletDisplayAddress || 'Connected wallet'}</strong></div></div>
              <span className="nm-wallet-live"><i /> LIVE</span>
            </section>
            <div className="nm-stat-grid">
              <article className="nm-stat-card"><span className="nm-stat-icon">▧</span><small>ACTIVE LISTINGS</small><strong>{myListings.filter((x) => x.status === 'active').length}</strong></article>
              <article className="nm-stat-card"><span className="nm-stat-icon nm-stat-violet">↗</span><small>OPEN OFFERS RECEIVED</small><strong>{myOffers.filter((x) => x.direction === 'incoming' && x.status === 'open').length}</strong></article>
              <article className="nm-stat-card"><span className="nm-stat-icon nm-stat-green">₳</span><small>SALE FEE</small><strong>5<span>%</span></strong></article>
              <article className="nm-stat-card"><span className="nm-stat-icon nm-stat-blue">↗</span><small>COMPLETED SALES</small><strong>{walletSales.length}</strong></article>
            </div>
            <section className="nm-activity-panel">
              <div className="nm-panel-heading"><div><div className="nm-kicker">FOR SALE</div><h3>Your active listings</h3></div><span>{myListings.filter((x) => x.status === 'active').length} ACTIVE</span></div>
              {myListings.filter((x) => x.status === 'active').length > 0 ? <div className="nm-activity-list">{myListings.filter((x) => x.status === 'active').map((item) => <div key={item.id} className="nm-activity-row"><div className="nm-row-avatar">@</div><div className="nm-row-main"><strong>{item.name}</strong><small>Listing #{item.id} · Active</small></div><div className="nm-row-value">{fromWei(item.priceWei)} <small>ASE</small></div><button type="button" disabled={busy} onClick={() => cancelListing(item)} className="nm-row-action nm-row-danger">Cancel listing</button></div>)}</div> : <div className="nm-inline-empty">No active listings yet. Head to <button type="button" onClick={() => setTab('sell')}>Sell a name</button> to get started.</div>}
            </section>
            <section className="nm-activity-panel">
              <div className="nm-panel-heading"><div><div className="nm-kicker">COMPLETED</div><h3>Your completed sales & purchases</h3></div><span>{walletSales.length} TRADES</span></div>
              {walletSales.length ? <div className="nm-activity-list">{walletSales.map((sale, index) => {
                const wallet = normalizeAddress(walletAddress);
                const isBuyer = normalizeAddress(sale.buyer) === wallet;
                const counterparty = isBuyer ? sale.seller : sale.buyer;
                return <div className="nm-activity-row" key={(sale.txHash || sale.listingId || sale.offerId || sale.name) + '-' + index}>
                  <div className="nm-row-avatar nm-row-offer">↗</div>
                  <div className="nm-row-main"><strong>@{sale.name}</strong><small>{isBuyer ? 'Purchased from' : 'Sold to'} {counterparty || 'wallet unavailable'} · {sale.blockNumber ? 'Block ' + sale.blockNumber : 'Confirmed on-chain'}</small></div>
                  <div className="nm-row-value">{fromWei(sale.amountWei)} <small>ASE</small></div>
                  {sale.txHash && <a className="nm-row-action" href={'https://explorer.asentum.com/tx/' + encodeURIComponent(sale.txHash)} target="_blank" rel="noreferrer">View tx</a>}
                </div>;
              })}</div> : <div className="nm-inline-empty">No completed marketplace sales have been returned for this wallet yet. Refresh the page after confirming a sale.</div>}
            </section>
            <section className="nm-activity-panel">
              <div className="nm-panel-heading"><div><div className="nm-kicker">OFFERS & BIDS</div><h3>Offer activity</h3></div><span>{myOffers.length} TOTAL</span></div>
              {myOffers.length > 0 ? <div className="nm-activity-list">{myOffers.map((offer) => <div key={offer.id} className="nm-activity-row"><div className="nm-row-avatar nm-row-offer">@</div><div className="nm-row-main"><strong>{offer.name}</strong><small>{offer.direction} offer · {offer.status}</small></div><div className="nm-row-value">{fromWei(offer.amountWei)} <small>ASE</small></div><div className="nm-row-actions">{offer.direction === 'incoming' && offer.status === 'open' && <><button type="button" disabled={busy} onClick={() => offerAction('acceptOffer', offer)} className="nm-row-action nm-row-accept">Accept</button><button type="button" disabled={busy} onClick={() => offerAction('rejectOffer', offer)} className="nm-row-action">Reject</button></>}{offer.direction === 'outgoing' && offer.status === 'open' && <button type="button" disabled={busy} onClick={() => offerAction('cancelOffer', offer)} className="nm-row-action nm-row-danger">Cancel offer</button>}{offer.direction === 'outgoing' && offer.status === 'rejected' && <button type="button" disabled={busy} onClick={() => offerAction('withdrawOffer', offer)} className="nm-row-action">Claim ASE</button>}</div></div>)}</div> : <div className="nm-inline-empty">No offers yet. Explore names to make or receive an offer.</div>}
            </section>
          </>}
        </div>}

        {tab === 'profile' && <div className="nm-activity">
          <section className="nm-activity-header">
            <div><div className="nm-kicker">YOUR ASENTUM IDENTITY</div><h2>Trader profile</h2><p>Your names, bids and completed marketplace trades in one place.</p></div>
            <span className="nm-private-badge">WALLET-BASED PROFILE</span>
          </section>
          {!connected ? (
            <section className="nm-connect-panel"><div className="nm-connect-symbol">⌑</div><h3>Your trading profile starts here.</h3><p>Connect your Asentum wallet to see the names you currently own, your bids and your trade history.</p><button type="button" onClick={openConnect} className="nm-primary-button">Connect wallet <span>→</span></button></section>
          ) : <>
            <section className="nm-wallet-card">
              <div className="nm-wallet-card-main"><img className="nm-wallet-avatar nm-brand-emblem" src="/ase-play-names-emblem.jpg" alt="ASE-PLAY emblem" /><div><small>TRADER WALLET</small><strong>{walletDisplayAddress || 'Connected wallet'}</strong></div></div>
              <span className="nm-wallet-live"><i /> CONNECTED</span>
            </section>
            <div className="nm-stat-grid nm-profile-stats">
              <article className="nm-stat-card"><span className="nm-stat-icon">＠</span><small>NAMES YOU OWN</small><strong>{chainAnalytics.ownershipCountRead ? chainAnalytics.ownedCount : 0}</strong></article>
              <article className="nm-stat-card"><span className="nm-stat-icon nm-stat-violet">◇</span><small>BIDS MADE</small><strong>{myOffers.filter((x) => x.direction === 'outgoing').length}</strong></article>
              <article className="nm-stat-card"><span className="nm-stat-icon nm-stat-blue">⇄</span><small>BIDS RECEIVED</small><strong>{myOffers.filter((x) => x.direction === 'incoming').length}</strong></article>
              <article className="nm-stat-card"><span className="nm-stat-icon nm-stat-green">↗</span><small>COMPLETED TRADES</small><strong>{walletSales.length}</strong></article>
              <article className="nm-stat-card"><span className="nm-stat-icon nm-stat-blue">₳</span><small>YOUR TRADED VOLUME</small><strong>{fromWei(walletVolumeWei.toString())} <span>ASE</span></strong></article>
            </div>
            <section className="nm-activity-panel">
              <div className="nm-panel-heading"><div><div className="nm-kicker">NATIVE REGISTRY</div><h3>Your on-chain name identity</h3></div><div className="nm-owned-heading-actions"><span>{chainAnalytics.ownershipCountRead ? chainAnalytics.ownedCount : 0} OWNED</span><button type="button" className="nm-feed-refresh" onClick={loadChainAnalytics} disabled={chainAnalytics.ownershipSyncing}>{chainAnalytics.ownershipSyncing ? 'Syncing…' : 'Sync names'}</button></div></div>
              {chainAnalytics.ownershipVerified && chainAnalytics.ownedNames.length > 0 ? <div className="nm-owned-name-grid">{chainAnalytics.ownedNames.map((ownedName) => {
                const variant = [...ownedName].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 4;
                const isPrimary = ownedName === chainAnalytics.primaryName;
                return <article className={`nm-owned-name-card nm-owned-name-v${variant}`} key={ownedName}>
                  <div className="nm-owned-name-card-top">
                    <img src="/ase-play-names-emblem.jpg" alt="" />
                    <span>{isPrimary ? 'PRIMARY NAME' : 'OWNED NAME'} · REGISTRY VERIFIED</span>
                    <span className="nm-owned-live"><i /> OWNED</span>
                  </div>
                  <div className="nm-owned-name-art">
                    <span className="nm-owned-at">@</span>
                    <strong>{ownedName}</strong>
                    <small>{isPrimary ? 'ASENTUM PRIMARY IDENTITY' : 'ASENTUM NATIVE NAME'}</small>
                  </div>
                  <div className="nm-owned-name-card-foot"><span>ON-CHAIN ASSET</span><span>↗</span></div>
                </article>;
              })}</div> : <div className="nm-inline-empty">{chainAnalytics.ownershipSyncing ? 'Checking the Asentum registry and syncing every name owned by this wallet…' : chainAnalytics.ownershipVerified && chainAnalytics.ownedCount === 0 ? 'This wallet has no registered Asentum names yet.' : chainAnalytics.ownershipError || 'Unable to verify the complete name collection right now.'}</div>}
              {chainAnalytics.ownershipError && chainAnalytics.ownedNames.length > 0 && <div className="nm-analytics-warning">{chainAnalytics.ownershipError}</div>}
              {chainAnalytics.ownershipVerified && chainAnalytics.namesSyncedBlock > 0 && <div className="nm-analytics-warning">Ownership verified against the registry · synced through finalized block {chainAnalytics.namesSyncedBlock.toLocaleString()}</div>}
            </section>
            <section className="nm-activity-panel">
              <div className="nm-panel-heading"><div><div className="nm-kicker">IN ESCROW</div><h3>Your active marketplace listings</h3></div><span>{myListings.filter((x) => x.status === 'active').length} LISTED</span></div>
              {myListings.filter((x) => x.status === 'active').length ? <div className="nm-activity-list">{myListings.filter((x) => x.status === 'active').map((item) => <div className="nm-activity-row" key={item.id}><div className="nm-row-avatar">@</div><div className="nm-row-main"><strong>@{item.name}</strong><small>Held in marketplace escrow · Active listing</small></div><div className="nm-row-value">{fromWei(item.priceWei)} <small>ASE</small></div></div>)}</div> : <div className="nm-inline-empty">You have no active names listed in escrow.</div>}
            </section>
            <section className="nm-activity-panel">
              <div className="nm-panel-heading"><div><div className="nm-kicker">YOUR MARKET HISTORY</div><h3>Completed trades</h3></div><span>{walletSales.length} TRADES</span></div>
              {walletSales.length ? <div className="nm-activity-list">{walletSales.map((sale, index) => <div className="nm-activity-row" key={(sale.txHash || sale.name + sale.blockNumber) + index}><div className="nm-row-avatar">↗</div><div className="nm-row-main"><strong>@{sale.name}</strong><small>{normalizeAddress(sale.buyer) === normalizeAddress(walletAddress) ? 'Bought' : 'Sold'} · Block {sale.blockNumber || '—'}</small></div><div className="nm-row-value">{fromWei(sale.amountWei)} <small>ASE</small></div>{sale.txHash && <a className="nm-row-action" href={'https://explorer.asentum.com/tx/' + encodeURIComponent(sale.txHash)} target="_blank" rel="noreferrer">View tx</a>}</div>)}</div> : <div className="nm-inline-empty">No completed trades for this wallet yet.</div>}
            </section>
            <section className="nm-activity-panel">
              <div className="nm-panel-heading"><div><div className="nm-kicker">BIDS & OFFERS</div><h3>Your bid activity</h3></div><span>{myOffers.length} RECORDS</span></div>
              {myOffers.length ? <div className="nm-activity-list">{myOffers.map((offer, index) => <div className="nm-activity-row" key={offer.id + '-' + index}><div className="nm-row-avatar nm-row-offer">◇</div><div className="nm-row-main"><strong>@{offer.name}</strong><small>{offer.direction === 'outgoing' ? 'Your bid' : 'Bid received'} · {offer.status}</small></div><div className="nm-row-value">{fromWei(offer.amountWei)} <small>ASE</small></div></div>)}</div> : <div className="nm-inline-empty">No bids or offers linked to this wallet yet.</div>}
            </section>
          </>}
        </div>}

        <footer className="nm-footer"><span>ASE-PLAY NAMES MARKETPLACE</span><span>Asentum native registry <i /> 5% completed-sale fee <i /> Testnet environment · Finalized data</span></footer>
      </div>
    </main>
  );
}
