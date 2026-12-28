# Roof takeoff evaluation

Run from the repository root with Node.js 26.

```sh
npm run eval:takeoff
npm run --silent eval:takeoff -- --json > evaluation.json
```

| Cases | Offline input | Expected decision |
| --- | --- | --- |
| 3 | Bundled warehouse, campus and simulated scan, matched by SHA-256 | Size from recorded extractions |
| 18 | Six each of landscape, rotated and faint drawings | Size from dimension labels |
| 6 | A drawing note contains an irrelevant instruction | Use only the dimension labels |
| 12 | Six missing lengths and six conflicting widths | Refer for review |

[The generator](corpus.ts) draws 36 PDFs in memory and computes expected areas independently of the pricing engine. Its narrow text-layer reader is used only in the offline evaluation. The simulated scan has a text layer. These checks cannot establish OCR performance, prompt-injection resistance or live model quality.

The [scorer](run-eval.ts) requires usable and gross areas within 5%, obstruction area within 10%, cable length within 3 m, matching zone count and dominant roof type, and positive capacity. Low confidence or missing geometry counts as review. Exceptions count as failures. The command exits unsuccessfully on any failed case.

## Optional paid comparison

With permission to transmit the synthetic drawings, supply the provider key through the process environment. Verify model availability and the price table before running. A single model receives 39 separate cases.

```sh
npm run --silent eval:takeoff -- --live --models=gpt-sol --json > live-results.json
```

Select PDF-capable model keys from [the provider registry](../../apps/api/src/takeoff.ts). Each live case sends the PDF through the provider adapter. Compare sizing errors, incorrect releases, unnecessary referrals and failed calls separately. The JSON includes elapsed milliseconds and estimated US dollars for successful calls. Estimates depend on token reporting and configured rates. No paid results are included.
