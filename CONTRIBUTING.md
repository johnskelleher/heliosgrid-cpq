# Contributing

Use Node.js 26. From the repository root, run these checks before opening a pull request.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
npm run generate:plans && git diff --exit-code -- apps/web/public/sample-plans
npm run eval:takeoff
```

Keep tests offline. Use invented customers, reserved `.example` domains and synthetic drawings. Do not submit real plans, quotes, credentials or operational logs, even with details obscured.

Prices belong in the [engine](packages/engine/src). A model may suggest measurements or quantities, never a price. For a change to pricing, approval or redaction, include a test that shows the expected figure or refusal. Explain any changed evaluation result. Follow the [security guidance](SECURITY.md) for sensitive reports.
