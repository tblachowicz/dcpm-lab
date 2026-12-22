# DCPM Lab design

DCPM Lab (`dcpm-lab` in code and hostnames) is an interactive mock of the W3C [Digital Credential Payment Method](digital-credential-payment-method/) (DCPM) for card payments, and for bank account payments in scenario 5. Its purpose is to make the user experience of a DCPM payment inside a Payment Request API invocation tangible, for an internal Mastercard team and for discussion in EMVCo and FIDO working groups.

Spec sources: `digital-credential-payment-method/explainers/explainer.md` and `digital-credential-payment-method/index.html`.

## Scope

In scope:

- The Payment Request flow for `digital-credential-payment`: sheet, instrument selection (`paymentmethodchange`), Pay (`paymentauthorize`), the wallet's approval screen, and the `PaymentResponse`.
- The trust boundaries between merchant page, browser, wallet and merchant server, and what data crosses each one.
- Real cryptography on the wire (signed request, key-bound presentation, encrypted response).
- A mobile phone, emulated in a desktop browser: an Android phone running Chrome, or an iPhone running Safari (see "Phone emulation").

Out of scope for now:

- Desktop browsers (dropped on 2026-12-15 in favour of the phone emulation) and cross-device (phone wallet via QR) flows.
- Real credential issuance (the demo issuer signs any lab card on request) and issuer trust beyond one pinned demo issuer key; card status and revocation.
- Payment provider and card issuer authorization.
- The `org-iso-mdoc` protocol; only `openid4vp-v1-signed` with `dc+sd-jwt` is used.

Standards the lab follows besides DCPM (decided 2026-12-21): cards are EMVCo DPC card credentials (schema 1.8, as in the `pda-dpc-poc` project), and `transaction_data` carries the FIDO DPC Transaction Context (`dpc-tx-ctx.md`, profile `urn:fido:dpc:payment:1`) beside the DCPM draft's own entry.
- Fallbacks other than 4a (see Scenarios).

## Parties and origins

Each party is a separate origin under `dcpm-lab.loft70.dev`, so the browser enforces the isolation the spec describes. All hostnames are subdomains of one site (`loft70.dev`), which keeps embedded frames from getting partitioned storage.

| Origin | Role | Contents |
|---|---|---|
| `dcpm-lab.loft70.dev` | Lab stage | The emulated phone, platform choice, scenario picker, explainer per scenario, inspector |
| `shop.dcpm-lab.loft70.dev` | Merchant | Mobile store page in the emulated browser's tab, using the spec's merchant code unchanged; signing and completion endpoints |
| `browser.dcpm-lab.loft70.dev` | Browser (user agent) stand-in | The phone's screen: system bars, browser toolbar, the tab, the payment sheet, DCPM state machine, instrument matching, `instrumentHandle`, signed-request checks, timeout |
| `yellow-wallet.dcpm-lab.loft70.dev` | Credential manager | Instrument records, card credentials, device key, approval screen |
| `orange-wallet.dcpm-lab.loft70.dev` | Credential manager | Same as Yellow Wallet |
| `blue-bank.dcpm-lab.loft70.dev` | Credential manager | The Blue Bank app: holds the bank account (scenario 5), with the same screens as a wallet |
| `purple-bank.dcpm-lab.loft70.dev` | Credential manager | The Purple Bank app: holds the Purple Bank card (scenario 3b) |

How they connect:

- The lab stage (top-level page) draws the phone's hardware and embeds the browser stand-in as the phone's screen. The browser stand-in draws the system status bar, the browser toolbar and the navigation bar, and shows the shop in a "tab" iframe.
- The shop page loads a thin `PaymentRequest` polyfill. For the `digital-credential-payment` method it does nothing but exchange messages with its parent frame, the browser stand-in, which draws the payment sheet over the tab. The sheet is a sibling of the tab, not part of it, so the merchant's script can neither read nor cover it, as with real browser chrome. The browser accepts a sheet request only from its tab's frame, and takes the merchant origin from the message's origin.
- The browser stand-in opens the selected wallet in a frame on that wallet's own origin, covering the whole screen like an operating-system prompt. Wallet keys are non-extractable WebCrypto keys stored on the wallet's origin.
- Instrument records are pre-synchronized, as the spec expects, and `show()` reads the browser's cache without calling a wallet. Choosing a scenario on the lab stage (or opening it with `?scenario=N`) sets up each wallet through a hidden sync page on the wallet's origin (`/sync/`, accepting messages only from the lab origin): the wallet stores its cards, provisions their credentials, and pushes its instrument records to the browser's sync page (`/sync/` on the browser origin). The browser files records under the sender's origin and rejects any record naming another wallet, so a wallet can only replace its own cards. The stage then reloads the phone so checkout starts fresh. The stage runs this set-up on every load, for the remembered scenario.
- Framing: the lab embeds the browser, which embeds the shop and the wallets. `frame-ancestors` checks every ancestor, so the browser allows the lab, and the shop and the wallets allow the browser and the lab. For set-up, the lab embeds each wallet's sync page, which embeds the browser's sync page; that one page of the browser also allows the wallet origins. Opening the shop directly redirects to the lab stage.
- Mock limitation: the status bar and navigation bar belong to the operating system, not the browser, but the browser stand-in draws them to keep the phone in one frame.

## Phone emulation

- The stage shows a phone at a fixed CSS viewport per platform (412 x 915 for Android, 402 x 874 for iOS), scaled down to fit the window. On a narrow screen, such as a real phone, the hardware frame and emulated system bars are dropped and the screen fills the window. A thin bar of the lab above it names the phone and scenario and opens a menu to change them (added 2026-12-22); the lab controls, party links and inspector stay on wider screens only.
- Android: a generic Android phone with a punch-hole camera, a Material 3 look and a gesture navigation bar. The browser looks like Chrome on Android: toolbar with the site's host and connection icon, tab switcher and menu, but no product logos. The payment sheet is a bottom sheet. The wallet appears as a system bottom sheet in the wallet's own colours, followed by a fingerprint prompt (the simulated "Verify it's you" step).
- Platforms are a parameter (`platform=android|ios`) passed from the stage to the browser stand-in and on to the wallet. They share the sheet's and the wallet's logic and differ in looks and in the biometric.
- iOS (added 2026-12-21): a generic iPhone with a Dynamic Island, a Safari-style toolbar with the address at the bottom, and sheets in the iOS style. After Confirm in the credential manager, Face ID starts by itself and takes the place of the button; Android asks for a touch on the fingerprint sensor. This is a mock: it says nothing about what real Safari supports.

## Hosting

- One Cloudflare Worker serving static assets and a few endpoints, routing by `Host` header.
- Each hostname is attached as a Workers Custom Domain. `loft70.dev` is a full-setup Cloudflare zone. Universal SSL covers only one subdomain level, but per the Workers Custom Domains docs, each Custom Domain gets its own generated certificate, including multi-level hostnames such as `shop.dcpm-lab.loft70.dev`, with no Advanced Certificate Manager subscription needed. Plain Workers Routes would not get this, so Custom Domains are required. Confirmed on 2026-12-22: each hostname serves a valid certificate; the certificates took about three minutes to be issued.
- The lab is also served on `workers.dev` (added 2026-12-22), because a corporate web filter blocked `loft70.dev`. There is only one level under the account, so the lab is `dcpm-lab.loft70.workers.dev` and every other site is `dcpm-lab-<site>.loft70.workers.dev`, for example `dcpm-lab-shop`. The first is the lab's own Worker; each of the others is a small Worker in `proxy/` that passes requests to it through a service binding with the URL unchanged, so routing, assets, the Durable Object and the secrets stay in one place and each site keeps its own origin. `workers.dev` is on the Public Suffix List, so these hosts are one site and embedded frames keep their storage. The credential identifiers (`iss`, `vct`) stay on `loft70.dev` on both. The lab also calls itself by its `loft70.dev` names there (`publicOrigin`), since `workers.dev` is only a way around the filter: in `client_id`, `expected_origins`, the payee's `website`, the key binding's `aud` and the emulated browser's toolbar. The merchant's server and the browser stand-in translate the real origin; frames, `postMessage` and `frame-ancestors` use the real one.
- A Durable Object stores orders and single-use nonces.
- Worker secrets: merchant request-signing key, demo issuer key.
- Stack: TypeScript, Vite multi-page build, Hono for routing, `jose` for JWS and JWE in both Worker and browser.

## Flow

```mermaid
sequenceDiagram
    participant M as Shop page
    participant B as Browser stand-in
    participant W as Wallet
    participant S as Shop server
    M->>B: new PaymentRequest(digital-credential-payment, credentialQuery)
    M->>B: show()
    Note over B: Read cached instrument records, match against credentialQuery
    Note over B: User selects a card, new instrumentHandle (UUID v4)
    B->>M: paymentmethodchange(type "card", fundingType, instrumentHandle)
    M->>B: updateWith(total)
    Note over B: User clicks Pay
    B->>M: paymentauthorize(total)
    M->>S: sign(orderId, total)
    S-->>M: openid4vp-v1-signed request (JWS)
    M->>B: respondWith(signedRequest, instrumentHandle)
    Note over B: Check handle, amount in transaction_data, dcql_query
    B->>W: request + origin + total, constrained to the selected card
    Note over W: Verify signature, expected_origins, amount; show approval; authenticate
    W-->>B: encrypted presentation (JWE)
    B->>M: PaymentResponse { protocol, data }
    M->>S: complete(data)
    Note over S: Decrypt, check nonce and transaction_data hash
```

## Cryptography

- Merchant request: ES256 JWS request object (`typ: oauth-authz-req+jwt`) signed by the shop server, with `client_id` `x509_san_dns:shop.dcpm-lab.loft70.dev` and an `x5c` chain from a lab CA. Payload: `expected_origins`, fresh `nonce`, `dcql_query` equal to the page's `credentialQuery`, one `transaction_data` entry, `response_mode: dc_api.jwt`, and an ephemeral P-256 response-encryption key in `client_metadata`.
- Transaction data: two entries for the same payment, in this order (decided 2026-12-21, without aligning the two specs). The DCPM draft's `digital-credential-payment` entry (`credential_ids`, `amount`), which the browser's signed request checks read. The FIDO DPC Transaction Context single payment profile (`type` `urn:fido:dpc:payment:1`, `credential_ids`, a new `transaction_id` for every request, `amount`, and `payee` with `name` "DCPM Lab Shop" and `website`), from which the wallet takes the merchant name. The wallet requires one of each, with the same amount and `credential_ids`, rejects any other type, and checks the FIDO element against the profile's schema. The key binding JWT carries one hash per entry, in order.
- Card credential: an EMVCo DPC card credential, schema 1.8, as SD-JWT VC (`typ` `dc+sd-jwt`, ES256): `vct` `urn:emvco:dpc:card:1` with `vct#integrity`, `iss` `https://credentials.dcpm-lab.loft70.dev`, `iat`, `exp` (365 days), `cnf` bound to the wallet's device key, and the selectively disclosable claims `credential_id` and `card_id` (fixed UUIDs per lab card) and `network` (the placeholder `demonet`, since the lab has no card networks). Art, last four digits, type and issuer name are not claims: the provisioning endpoint returns them as `urn:emvco:dpc:card:meta:1` metadata beside the credential (the wallet of the lab draws the same art from its own instrument list). The `pda-dpc-poc` project issues a type per bank that extends this one; the lab uses the EMVCo type itself. The device key is a non-extractable WebCrypto P-256 key in IndexedDB on the wallet's origin. The provisioning endpoint `POST /api/provision` on each wallet origin signs a credential for one of the lab's instruments with the demo issuer key (Worker secret `DEMO_ISSUER_KEY`). There is no enrolment: any wallet may get any lab card.
- Bank account credential (scenario 5): SD-JWT VC like the card, `vct` `https://credentials.dcpm-lab.loft70.dev/bank-account`, with selectively disclosable claims `bank`, `account_type`, `last4` and `art`. EMVCo DPC covers cards only, so this type is the lab's own. The `art` of an account is its bank's square logo (the app icons of `pda-dpc-poc`) on a transparent image with a card's proportions. The spec's example uses `mso_mdoc` for the bank account; the lab uses SD-JWT VC for both kinds (decided 2026-12-15), since the spec lets the merchant name any format and the lab implements only SD-JWT VC.
- Presentation: the issuer JWT, only the disclosures for the claims in the DCQL query (`card_id` and `network` for a card; `credential_id` stays in the wallet), and a KB-JWT (`typ` `kb+jwt`) signed with the device key, carrying `iat`, `nonce`, `aud` `origin:https://shop.dcpm-lab.loft70.dev` (OpenID4VP Appendix A.4: the origin even for signed requests), `sd_hash` and `transaction_data_hashes` (SHA-256 over each `transaction_data` string as received; no `transaction_data_hashes_alg`, since the request names none, per Appendix B.3.3.1). For a bank account the claims are `bank` and `last4`; `account_type` and `art` stay in the wallet. It goes in `vp_token.card[0]` or `vp_token.bank[0]`, keyed by the Credential Query it answers, encrypted to the merchant as a JWE (`ECDH-ES`, `A128GCM`).
- Shop server on completion: decrypt with the attempt's key, take the single presentation, which must answer a Credential Query listed in the attempt's `credential_ids`, then check the issuer signature against the pinned demo issuer public key (`src/shared/demo-issuer.ts`, standing in for issuer trust), `vct`, each disclosure against the signed `_sd` digests, the KB-JWT signature against `cnf.jwk`, `nonce`, `aud`, `iat` (at most 5 minutes old), `sd_hash`, the `transaction_data` hash, and that every requested claim was disclosed; then mark the nonce used. The merchant console shows each check and the disclosed claims.

## Card data visibility

| Data | Payment sheet (browser) | Merchant page during checkout | Merchant after payment |
|---|---|---|---|
| Wallet name and icon, art, bank, card or account type, last four | Yes, from the instrument record | No | Card: `card_id`, `network`. Bank account: `bank`, `last4` |
| `type` (merchant's own query id, `card`) | n/a | Yes | n/a |
| `type` (`bank`, scenario 5) | n/a | Yes | n/a |
| `fundingType` metadata (`debit`, `credit`), `instrumentType` `card` | n/a | Yes | n/a |
| `accountType` metadata (`checking`), `instrumentType` `bank-transfer` (scenario 5) | n/a | Yes | n/a |
| `instrumentHandle` (UUID v4, new per selection) | Issued here | Yes | No |

Branding is generic: card art is generated, showing the issuing bank's name ("Blue Bank", "Purple Bank") as text, the card type (Debit Card, Credit Card) and the last four digits; a bank account shows the fictional bank's logo alone. Wallets have the app icons of the `pda-dpc-poc` wallet apps. No real network, issuer or wallet logos.

## Payment sheet and wallet screens

Asked for on 2026-12-21:

- The sheet names the merchant by its page title ("DCPM Lab Shop"), not its origin; the browser toolbar still shows the host. The title is chosen by the page, so a real browser would likely keep showing the origin.
- With one matching instrument the sheet shows it without a radio button, and the browser selects it when the sheet opens, so the merchant gets `paymentmethodchange` and an `instrumentHandle` as usual. The cost: that merchant learns, without any action of the user, that there is a matching instrument and its metadata.
- Cancel is a round X button at the top right of the sheet and of the wallet's screens. The wallet's fingerprint prompt has it too.
- The wallet shows the merchant name, the amount and the instrument, with a Confirm button, and no list of the claims it shares. The DCPM draft asks for the requested claims to be shown before presentation, so this is a departure from it.

## Known issues

Accepted for this proof of concept (2026-12-21), to come back to before it is taken further:

- One instrument, privacy: because the browser selects a single instrument itself, the merchant gets `paymentmethodchange` with its metadata as soon as the sheet opens, and so can tell "has a matching instrument and cancelled" from "has none", which the DCPM spec means to prevent.
- Two transaction data types: the FIDO Transaction Context (section 2.5) rejects any `transaction_data` type it does not recognize, so a wallet that knows only FIDO would refuse these requests because of the DCPM entry. The lab's wallets recognize both.
- The DCPM draft asks for the requested claims to be shown before presentation, and the lab's sheets show none. The sheet shows the merchant's page title instead of its origin.

## Scenarios

| # | Yellow Wallet | Orange Wallet | Blue Bank | Purple Bank | What it shows |
|---|---|---|---|---|---|
| 1 | Blue Bank Debit Card ...4444 | none | none | none | Baseline flow end to end |
| 2 | Blue Bank Debit Card ...4444, Purple Bank Credit Card ...1111 | none | none | none | Choosing between two cards in one wallet; new `instrumentHandle` per selection; the price stays fixed whichever card is chosen |
| 3a | Blue Bank Debit Card ...4444 | Purple Bank Credit Card ...1111 | none | none | One sheet listing cards from two wallets, each labelled with its wallet; the request goes only to the chosen wallet, whose own approval screen appears |
| 3b | Blue Bank Debit Card ...4444 | none | none | Purple Bank Credit Card ...1111 | A wallet and a bank app: the request opens whichever holds the chosen card |
| 4 | none | none | none | none | No matching card, fallback 4a (exactly as the spec defines it) |
| 5a | Blue Bank Debit Card ...4444 | none | Blue Bank checking ...6789 | none | Card and bank account, one Buy now button: one `credentialQuery` with a `card` and a `bank` query; the sheet lists both, and `paymentmethodchange` tells the shop which query matched. Cards are $2.00 cheaper |
| 5b | Blue Bank Debit Card ...4444 | none | Blue Bank checking ...6789 | none | Card and bank account, two buttons (Buy with card, Buy with account): each button's `credentialQuery` holds only its own query, so the sheet lists only that instrument. Cards are $2.00 cheaper |

Fallback 4a follows the spec's "No matching instrument behavior" literally, and adds nothing to it. DCPM is the only method in the `PaymentRequest`, so the method still appears and its sheet is still presented, showing no available instruments. The user can only cancel: the sheet has no Pay button, and Cancel rejects `show()` with an `AbortError`, exactly as for a user who had several matching instruments and cancelled without choosing (with a single one the merchant has already had `paymentmethodchange`). The sheet uses the opportunity the spec's note describes, explaining why no instrument is available (the merchant accepts payment cards the user doesn't hold yet) and how to add one to a wallet; the spec gives no wording, so the text follows the note. How cards are added is out of scope, so the sheet offers no way to do it. The shop shows "Checkout cancelled." as for any cancellation.

Scenario 5 follows the spec's and explainer's example: a `credentialQuery` with one Credential Query per kind of instrument, `card` (`dc+sd-jwt`) and `bank`, and a price that depends on `methodDetails.type`, applied with `updateWith()`. The example gives a bank transfer discount; at the user's request (2026-12-15) the lab does the opposite: a "Card Discount" of $2.00, so the total is $20.50 with the card and $22.50 with the bank account. The shop page says "Pay by card and save $2.00." The shop takes the variant (`?lab-checkout=one-button` or `two-buttons`) from the stage; each button sends its offer (`card`, `bank` or `card-or-bank`) and pricing when it creates the order, and the server signs from that order.

- One credential per payment, in DCQL terms: the spec's example query has no `credential_sets`, and in OpenID4VP's DCQL a query without `credential_sets` asks for every listed credential, while the spec presents exactly one credential per payment. The lab's one-button query adds `credential_sets: [{ options: [["card"], ["bank"]] }]`, meaning card or bank (decided 2026-12-15). The spec allows it: the browser ignores `credential_sets`, and the wallet applies them. Worth raising with the spec authors.
- The price is bound to the kind of instrument: the server sets the payment entry's `credential_ids` to the queries its amount is the price for (`["card"]` for $20.50, `["bank"]` for $22.50). The wallet refuses a request whose amount does not apply to its credential's query, and the server accepts only a presentation for a query in `credential_ids`, so a bank account cannot pay the card price even if the page asked for it.
- The spec's metadata rules apply per kind: `fundingType` for cards (the lab sets no `network`), `accountType` for bank transfer instruments, and `instrumentType` (`card` or `bank-transfer`) for both.

Spec gap: the spec defines `canMakePayment()` behaviour but not `hasEnrolledInstrument()`, which could reveal that the user has no matching card. The stand-in answers it the same way as `canMakePayment()`. The lab shop calls neither, so the inspector does not show them.

## Lab controls

On the lab stage's panel, below the scenario. Changing a control sets up the wallets again and reloads the phone, as a scenario change does. Each party gets only the setting it acts on: the shop its fault (`?lab-fault=` on the shop's URL), the wallets how they report a cancel (in the set-up message). Definitions are in `src/shared/lab-controls.ts`.

The wallet always verifies the user itself: its approval sheet, then its fingerprint prompt (Android) or Face ID (iOS). A second mode, "Browser verifies at Pay" (the DCPM draft's user-agent authentication attestation), was built and removed on 2026-12-21 because it confused more than it explained; the FIDO Transaction Context (section 5.1.4) also forbids relying on an authentication made before the wallet got the request.

What goes wrong (one at a time):

- Nothing (default). The user can still cancel in the sheet or in the wallet; a cancel in the wallet is the spec's "cancelled ceremony", and the sheet returns to ready (the platform convention this browser follows).
- Merchant declines: the shop's `paymentauthorize` handler calls `decline()`, written as in the spec's own example (`fraudDetected`, reason "Unable to process payment. Please try again."). The sheet shows the reason and returns to ready.
- Signing times out: the shop's call to its signing endpoint never settles, so the `respondWith()` promise neither resolves nor rejects. After the browser's authorization timeout (30 seconds, the spec's upper bound) the sheet shows a timeout message and returns to ready.
- Signed amount differs: the shop's server signs `transaction_data` for one dollar more than the total (a merchant bug). The browser's signed request validation fails, and `show()` rejects with a `SecurityError`; no wallet is called.
- Wallet answers `access_denied`: when the user taps the X in the wallet, it answers with an OpenID4VP `access_denied` error response instead of cancelling its ceremony. The browser handles both as a cancelled ceremony, so the merchant cannot tell them apart; `npm run e2e` checks that the merchant console is the same for both.

## Inspector

A panel on the lab stage, to the right of the phone, labelled as lab tooling, not part of the merchant. It shows:

- a live four-lane sequence diagram, lanes left to right: shop server, shop page, browser, wallet (the wallet lane takes the name and colour of the wallet that reported);
- decoded payloads (request JWS, `transaction_data`, issuer-signed JWT, disclosures, KB-JWT, JWE header), decoded from the actual messages;
- for each step, what the merchant learns, what stays in the browser, and what stays in the wallet, with the spec section the step follows.

How it gets its data:

- Each party reports its own steps (`src/shared/trace.ts`, `src/client/trace.ts`) with `postMessage` to the top frame, the lab origin. Reporting is lab tooling and never affects the payment.
- The inspector files a step only under a lane the sender's origin owns: the browser origin for the browser lane, a wallet origin for the wallet lane, the shop origin for the shop page lane and the shop server lane. A page cannot report for another party; `npm run e2e` checks that steps the shop posts for the wallet or browser lanes are ignored.
- The shop server's lane is relayed by the shop page, its only channel to the browser (`src/client/shop/lab-trace.ts`). For the server's verification step, `/api/complete` adds a `lab` field with the decrypted presentation, which the merchant holds anyway; the merchant console hides that field.
- Each new checkout (`show()`) starts a fresh trace; so does choosing a scenario or platform.

## Build plan

1. Repo scaffolding, Worker with host routing, Custom Domains deployed with placeholder pages (proves the certificates). Done.
2. Polyfill, sheet and state machine; Yellow Wallet; scenario 1 end to end. Done, with real request signing (ES256 with `x5c`) and an encrypted response (ECDH-ES JWE). `npm run e2e` checks it in Chrome.
3. Replace the wallet's placeholder presentation with an SD-JWT VC and key binding JWT, and have the shop server verify them. Done; `npm run e2e` also asserts every verification check and the disclosed claims.
4. Phone emulation: lab stage with the phone, Chrome-on-Android browser stand-in with the sheet as a bottom sheet beside the tab, wallet as a system prompt, mobile shop page, iOS placeholder.
5. Scenarios 2 and 3 (now 3a), Orange Wallet, scenario picker and pre-sync. Done; `npm run e2e` runs all four scenarios, checking the cards listed, a new `instrumentHandle` per selection, an unchanged total, which wallet receives the request, and (scenario 4) the empty sheet and `AbortError`.
6. Scenario 4 with fallback 4a. Done, as the spec defines it; `npm run e2e` checks the empty sheet (no instruments, no Pay), the `AbortError`, and that the merchant console shows exactly the same events as for a user who has two cards and cancels (case `2c`).
7. Inspector. Done; `npm run e2e` checks the exact sequence of steps for every case, the wallet lane's name, the server's decoded presentation and the claim kept back, and that the inspector ignores steps a page reports for another party.
8. Lab controls (authentication mode, error toggles). Done; `npm run e2e` runs one case per control, checking what the user sees, how `show()` settles and the inspector's steps.
9. Scenario 5, card and bank account, in two variants (5a one button, 5b two buttons). Done; `npm run e2e` pays with each instrument in each variant, checking the instruments listed, `type` and metadata per selection, the total ($20.50 card, $22.50 bank, including a card-then-bank change), the claims disclosed and kept back, and which query the server says was paid with.

## Deferred

- Cross-device wallet flow, fallbacks 4b and 4c.
- `mso_mdoc` credentials (the spec's example format for the bank account).
- A merchant "Pay another way" offer after a cancelled checkout. Not in the spec; built once on 2026-12-15 and removed so that scenario 4 shows only spec behaviour. May be reconsidered later.
