# Mine$Bet wallet bridge v1 (preview)

This bridge lets the Mine$Bet iframe request the connected **Asentum account identity** from its ASE-PLAY parent. It is intentionally read-only: it does not pass private keys, a signer object, or arbitrary transaction authority into the iframe.

## What ASE-PLAY implements

Parent origin: `https://ase-play.fun` (preview: `https://feature-minebet-wallet-bridge-preview.aseflipgame.pages.dev`)

Iframe origin: `https://minebet.asebet.uk`

ASE-PLAY accepts messages only when both conditions match:
- `event.origin === "https://minebet.asebet.uk"`
- `event.source === minebetIframe.contentWindow`

The parent sends `wallet:state` containing:
- `connected`: whether the Asentum wallet in ASE-PLAY is connected
- `address`: the public `ase1...` account address, or an empty string
- `name`: primary @name, when available
- `network`, `chainId` (1423), and the read RPC URL
- `capabilities`: explicitly states that transaction signing is not available through this bridge

Supported iframe-to-parent messages:
- `bridge:ready`: Mine$Bet finished registering its listener
- `wallet:get-state`: request the latest account snapshot
- `wallet:request-connect`: ask ASE-PLAY to open its Asentum connect modal
- `wallet:request-transaction`: currently rejected with `TRANSACTIONS_NOT_BRIDGED`

All messages use channel `aseplay:minebet-wallet`, version `1`.

## Required Mine$Bet-side receiver

The following receiver needs to be added to the Mine$Bet frontend. It is not possible to add this receiver from the ASE-PLAY repository because `minebet.asebet.uk` is a separate application and origin.

```js
const CHANNEL = 'aseplay:minebet-wallet';
const VERSION = 1;

const ALLOWED_PARENT_ORIGINS = new Set([
  'https://ase-play.fun',
  'https://www.ase-play.fun',
  'https://feature-minebet-wallet-bridge-preview.aseflipgame.pages.dev',
]);

let parentOrigin = '';
try {
  parentOrigin = new URL(document.referrer).origin;
} catch {
  parentOrigin = '';
}

let asentumAccount = null;

function postToAsePlay(type, payload = {}) {
  if (!parentOrigin || !ALLOWED_PARENT_ORIGINS.has(parentOrigin)) return;
  window.parent.postMessage(
    { channel: CHANNEL, version: VERSION, type, payload },
    parentOrigin,
  );
}

if (window.parent !== window && ALLOWED_PARENT_ORIGINS.has(parentOrigin)) {
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || event.origin !== parentOrigin) return;

    const message = event.data;
    if (!message || message.channel !== CHANNEL || message.version !== VERSION) return;

    if (message.type === 'bridge:ping') {
      postToAsePlay('bridge:ready');
      return;
    }

    if (message.type === 'wallet:state') {
      asentumAccount = message.payload?.connected
        ? {
            address: message.payload.address,
            name: message.payload.name || null,
            network: message.payload.network,
            chainId: message.payload.chainId,
          }
        : null;

      // Update Mine$Bet's connect button/account display from asentumAccount here.
      window.dispatchEvent(new CustomEvent('aseplay-wallet-state', {
        detail: { account: asentumAccount },
      }));
    }

    if (message.type === 'wallet:error') {
      console.warn('ASE-PLAY wallet bridge:', message.payload);
    }
  });

  postToAsePlay('bridge:ready');
  postToAsePlay('wallet:get-state');
}

// Call this only from Mine$Bet's own Connect button click handler.
function requestAsePlayWalletConnect() {
  postToAsePlay('wallet:request-connect');
}
```

## Transaction signing

The bridge does **not** sign transactions yet. Do not try to forward extension objects, private keys, or arbitrary contract calls through `postMessage`.

Before enabling gameplay transactions through the parent, the Mine$Bet team must provide the testnet contract address(es), exact methods and argument schemas, value/fee rules, and expected transaction sequence. ASE-PLAY can then review a narrow allowlist and add an explicit user-confirmation step. Alternatively, Mine$Bet can use `@asentum/connect` directly in its own application, which is the simpler standalone route.

## Preview test

1. Open the ASE-PLAY preview and navigate to Mine$Bet.
2. The bridge badge should remain **WAITING FOR PARTNER** until the receiver above is deployed by the Mine$Bet team.
3. Once their receiver is deployed, the badge should change to **BRIDGE DETECTED**.
4. Connect an Asentum wallet in ASE-PLAY. The Mine$Bet frontend should receive the public account address and show the same account.
5. Test transaction signing separately only after the contract interface has been reviewed.

This parent-side preview alone cannot make the external Mine$Bet application consume wallet state. It establishes the secure channel and displays whether the partner-side handshake is present.
