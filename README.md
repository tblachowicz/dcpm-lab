# DCPM Lab

An interactive mock of the W3C [Digital Credential Payment Method](https://github.com/w3c/digital-credential-payment-method) (DCPM): paying on the web with a digital payment credential from a wallet, inside a Payment Request API call. It shows what the user sees and what data crosses each trust boundary, for discussion in payment teams and in EMVCo and FIDO working groups.

Live: <https://dcpm-lab.loft70.dev>

Also live, for networks that block `loft70.dev`: <https://dcpm-lab.loft70.workers.dev>. There the other sites are `dcpm-lab-<site>.loft70.workers.dev`, served through the Workers in `proxy/`. Before the first deploy from a fresh clone, run `npm install` in `proxy/` too.

Everything is a demo: fictional banks, wallets and merchant, a demo issuer, no real payment. The cryptography on the wire is real (signed request, key-bound presentation, encrypted response).

## What you can try

The lab page shows an emulated phone (Android with a Chrome-style browser, or an iPhone with a Safari-style one), a scenario picker, lab controls and an inspector that draws each step between the parties.

| Scenario | What it shows |
|---|---|
| 1 | One wallet, one card |
| 2 | One wallet, two cards |
| 3a | Two wallets, one card each |
| 3b | A wallet and a bank app, one card each |
| 4 | No matching card |
| 5a | Card and bank account, one button |
| 5b | Card and bank account, two buttons |

A lab control makes one thing go wrong (the merchant declines, signing times out, the signed amount differs, the wallet answers `access_denied`).

## How it fits together

One Cloudflare Worker serves every party. Each party is a separate origin, so the browser enforces the isolation between them.

| Origin | Role |
|---|---|
| `dcpm-lab.loft70.dev` | Lab page: the phone, scenarios, inspector |
| `shop.dcpm-lab.loft70.dev` | Merchant: DCPM Lab Shop, its page and its server endpoints |
| `browser.dcpm-lab.loft70.dev` | Browser stand-in: toolbar, payment sheet, DCPM state machine |
| `yellow-wallet.dcpm-lab.loft70.dev` | Wallet |
| `orange-wallet.dcpm-lab.loft70.dev` | Wallet |
| `blue-bank.dcpm-lab.loft70.dev` | Blue Bank app: the credential manager of the bank account |
| `purple-bank.dcpm-lab.loft70.dev` | Purple Bank app: the credential manager of the Purple Bank card in scenario 3b |

```mermaid
flowchart LR
    shop["Shop page"] -- "PaymentRequest" --> browser["Browser stand-in<br/>payment sheet"]
    browser -- "signed request (OpenID4VP)" --> wallet["Wallet"]
    wallet -- "encrypted presentation" --> browser
    browser -- "PaymentResponse" --> shop
    shop -- "sign, complete" --> server["Shop server"]
```

## Standards

- W3C Digital Credential Payment Method, included as a git submodule.
- OpenID for Verifiable Presentations with DCQL, `openid4vp-v1-signed`, SD-JWT VC.
- Cards: EMVCo DPC card credential, schema 1.8 (`urn:emvco:dpc:card:1`). The bank account type is the lab's own.
- `transaction_data`: two entries, the `digital-credential-payment` type of the DCPM draft and the FIDO Alliance DPC Transaction Context, single payment (`urn:fido:dpc:payment:1`).

Where the lab departs from a specification, or finds two of them at odds, [DESIGN.md](DESIGN.md) says so.

## What is where

| Path | What |
|---|---|
| `DESIGN.md` | Scope, parties, flow, cryptography, scenarios and decisions |
| `CLAUDE.md` | Working rules for this repository |
| `digital-credential-payment-method/` | The DCPM specification (submodule) |
| `sites/` | The HTML pages of each origin |
| `src/client/` | Browser code: `browser`, `lab`, `shop`, `wallet` |
| `src/shared/` | Code and data used by several parties |
| `src/worker/` | The Worker: host routing, shop endpoints, demo issuer, verification |
| `test/` | Unit tests |
| `scripts/e2e.mjs` | End-to-end test in a real Chrome |
| `certs/` | Public certificates; private keys go in `certs/private/`, which git ignores |
| `cloudflare.config.ts` | Worker name, hostnames and bindings |

## Running it

You need Node (the version is in `.nvmrc`) and, for the end-to-end test, Google Chrome.

```
git clone --recurse-submodules git@github.com:tblachowicz/dcpm-lab.git
cd dcpm-lab
npm install
```

The Worker needs two secrets, both ES256 private keys as PKCS#8 PEM. For local development put them in `.dev.vars`, which git ignores.

| Secret | Signs | Public half |
|---|---|---|
| `MERCHANT_SIGNING_KEY` | The merchant's requests | `certs/merchant.pem` and `src/shared/merchant-cert.ts` |
| `DEMO_ISSUER_KEY` | The demo credentials | `src/shared/demo-issuer.ts` |

The private keys are not in the repository. With your own keys, replace the public halves too.

```
npm run dev
```

Then open <http://dcpm-lab.localhost:5173/>.

## Tests

```
npm run typecheck
npm test
npm run e2e                                      # needs npm run dev
npm run e2e -- https://dcpm-lab.loft70.dev/      # against production
```

## Deploying

```
npm run deploy
```

This runs `cf deploy`. Use `cf`, not `wrangler`. The hostnames are Workers Custom Domains, listed in `cloudflare.config.ts`.
