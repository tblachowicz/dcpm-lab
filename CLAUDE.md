# DCPM Lab

The design and its decisions are in [DESIGN.md](DESIGN.md). Read the part you change before changing it.

## Rules

- For Cloudflare use `cf`, never `wrangler`: `npm run dev`, `npm run build`, `npm run deploy`.
- Commit and deploy only when asked.
- Do not run `npm run format` or `vp fmt`: the repository is not formatted with it, and it rewrites the whole tree, including the `digital-credential-payment-method` submodule.

## Commands

- `npm run typecheck` - types.
- `npm test` - unit tests.
- `npm run dev`, then `npm run e2e` - end-to-end in the local Chrome (`PLATFORM=ios npm run e2e` for the emulated iPhone). For production: `npm run e2e -- https://dcpm-lab.loft70.net/`.
