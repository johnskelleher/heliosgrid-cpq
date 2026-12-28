# HeliosGrid CPQ

Commercial solar quoting starts with a messy email and a roof plan. The sales team needs to know how many panels fit, what the installation will cost and whether a negotiated discount needs a manager’s approval.

HeliosGrid turns those inputs into a reviewable bill of materials, a 3D layout and a PDF proposal. A model can suggest quantities. The TypeScript pricing engine calculates the price, and the API checks the commercial terms before release.

> **Where this comes from.** HeliosGrid is adapted from a quoting system I built for a client, which uses live LLMs to measure drawings and fixed code to calculate every price. I moved the design to commercial solar. The products, prices and customers here are invented, and the repo contains no client data.

[Watch the 32-second walkthrough](docs/walkthrough.mp4) · [Inspect the approval tests](apps/api/test/showcase.test.ts) · [Read the evaluation method](tools/eval-plans/README.md)

![Warehouse A with 186 panels, 102.3 kWp of solar and 215 kWh of storage alongside three commercial pricing tiers](docs/images/roof.png)

## Run locally

Use Node.js 26 and npm from the repository root.

```sh
npm ci --ignore-scripts
npm run dev
```

Open [localhost:5173](http://localhost:5173). It runs offline by default, so you can reproduce every result without an API key. The demo uses synthetic customers, a local SQLite database and a simulated CRM, and the page loads nothing from other sites. Keep it on your machine and use the supplied examples.

### Try to send a below-margin quote

1. Open **HG-0002**. An 18% equipment discount leaves a 17.31% net margin against an 18% floor. Sending, acceptance and proposal export are blocked.
2. Select **Manager** and approve the quote. Download the proposal.
3. Change the customer name and save. The price stays the same, but the previous approval no longer applies. Publishing new pricing rules also requires a fresh calculation.

### Build a quote from a drawing

Choose **New Quote → AI RFQ Intake → Extract Structured BOM**. Review the suggested inverter count and apply the result. Open **AI Site-Plan Takeoff**, select **Warehouse A** and measure it. Check the working before applying the sized system.

The enquiry asks for 220 panels. The roof estimate gives **186 × 550 W = 102.3 kWp**. Open **3D View** to inspect the layout. The estimate and visualisation are for quoting only. Installation requires an engineering survey.

## How decisions are made

| Responsibility | Implementation |
| --- | --- |
| Read a request or plan | [Intake](apps/api/src/intake.ts) and [takeoff](apps/api/src/takeoff.ts) return structured suggestions for review. Offline mode replays the sample email and recognises bundled PDFs by content. |
| Size and price | The [engine](packages/engine/src) applies geometry, product rules, installation charges, discounts and tax. The server recalculates each save from the active rules. |
| Approve and release | [Quote revisions](apps/api/src/quotes.ts) cover the customer, enquiry, notes, visual settings, rules version and computed result. [API checks](apps/api/src/app.ts) guard status changes and PDF generation. |
| Integrate | SQLite stores quotes, rule versions and CRM events. The [agent interface](docs/agent-skill/SKILL.md) requires a bearer token. |

## Verify the claims

```sh
npm run typecheck
npm test
npm run build
npm run eval:takeoff
```

The offline evaluation covers 39 synthetic PDFs. Three use recorded answers and 36 use a narrow PDF text reader. The expected outcome is 27 sizing decisions and 12 referrals for review. These checks measure deterministic behaviour. To compare Anthropic, OpenAI and SpaceXSI models on the same drawings, follow the [live evaluation steps](tools/eval-plans/README.md#optional-paid-comparison).

The [Showcase workflow](.github/workflows/showcase.yml) repeats these checks and runs a Chromium walkthrough against the built application. It also builds and starts the container. The temporary artefact contains the browser recording, proposal, screenshots and per-case results.

For a local container, build and bind the exposed port to loopback.

```sh
docker build -t heliosgrid .
docker run --rm -e DEMO_MODE=true -e CONTAINER_DEMO=true -p 127.0.0.1:8787:8787 heliosgrid
```

Read [security and data boundaries](SECURITY.md) before enabling integrations or changing the network binding. See [contributing](CONTRIBUTING.md) to propose a change.

HeliosGrid, its catalogue, prices and customers are fictional. The code is available under the [MIT licence](LICENSE). The bundled Inter and JetBrains Mono fonts use the SIL Open Font License.
