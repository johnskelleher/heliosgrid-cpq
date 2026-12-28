import { readFileSync } from 'node:fs';
import { computeSiteAreas, defaultConfig, sizeSystemFromAreas, type SitePlanExtraction } from '@helios/engine';
import { runTakeoff, takeoffModels, providerConfigured } from '../../apps/api/src/takeoff';
import { drawCases, readLabels, type Answer } from './corpus';

const panel = defaultConfig.products.find(p => p.sku === 'PV-550M')!;
const inverter = defaultConfig.products.find(p => p.sku === 'INV-100K')!;
const fixtures: Answer[] = JSON.parse(readFileSync(new URL('ground-truth.json', import.meta.url), 'utf8'));

function check(key: Answer, extraction: SitePlanExtraction | null) {
  if (!extraction || extraction.confidence === 'low' || !extraction.roofZones.length) {
    return { decision: 'review', pass: !!key.hold };
  }
  const a = computeSiteAreas(extraction);
  const sized = sizeSystemFromAreas(a, { panel, inverter });
  const errorPct = Math.abs(a.usableM2 / key.expectedUsableM2 - 1) * 100;
  const pass = !key.hold && errorPct <= 5 && sized.dcKwp > 0 &&
    Math.abs(a.totalGrossM2 - key.expectedGrossM2) <= 0.05 * key.expectedGrossM2 &&
    Math.abs(a.totalObstructionsM2 - key.expectedObstructionsM2) <= 0.1 * key.expectedObstructionsM2 &&
    a.zones.filter(z => !z.optional).length === key.expectedZones &&
    a.dominantRoofType === key.expectedDominantRoof &&
    Math.abs(a.estimatedCableRunM - key.expectedCableRunM) <= 3;
  return { decision:'size', pass, errorPct: +errorPct.toFixed(3), kWp:sized.dcKwp };
}

async function main() {
  const args = process.argv.slice(2);
  const keys = (args.find(x => x.startsWith('--models='))?.slice(9) ?? 'demo').split(',');
  const env = { ...process.env, ENABLE_LIVE_AI: args.includes('--live') ? 'true' : 'false' };
  if (args.some(x => x !== '--live' && x !== '--json' && !x.startsWith('--models='))) throw Error('Invalid argument');
  for (const key of keys) {
    const spec = takeoffModels(env).find(m => m.key === key);
    if (!spec?.pdf || !providerConfigured(env, spec.provider) || (key === 'demo') !== (spec.provider === 'demo')) {
      throw Error('Select a configured PDF model with --live --models=KEY or use the offline default.');
    }
  }
  const samples = fixtures.map(answer => ({ answer, pdf: readFileSync(new URL('../../apps/web/public/sample-plans/' + answer.file, import.meta.url)) }));
  const cases = [...samples, ...await drawCases()];
  const rows = [];
  for (const key of keys) {
    for (const [i, { answer, pdf }] of cases.entries()) {
      const labels = key === 'demo' && i >= samples.length;
      const method = labels ? 'text-layer' : key === 'demo' ? 'replay' : key;
      const start = performance.now();
      try {
        const run = labels ? null : await runTakeoff({model:key,files:[{
          name:'plan.pdf',mediaType:'application/pdf',data:Buffer.from(pdf).toString('base64'),
        }]},env);
        const measured = run ? run.extraction : await readLabels(pdf);
        rows.push({ file:answer.file, method, model: run?.model.apiId ?? 'labels-v1',
          ...check(answer,measured), ms:Math.round(performance.now()-start), estimatedUsd:run?.usage.costUsd ?? 0 });
      } catch {
        rows.push({ file:answer.file, method, decision:'error', pass:false, ms:Math.round(performance.now()-start) });
      }
    }
  }
  const failed = rows.filter(r => !r.pass).length;
  if (args.includes('--json')) console.log(JSON.stringify({ failed, rows }, null, 2));
  else {
    console.table(rows);
    console.log(rows.length - failed + '/' + rows.length + ' checks passed. Replay and text-layer checks do not measure model accuracy.');
  }
  if (failed || cases.length !== 39) process.exitCode = 1;
}
main().catch(err => { console.error(err.message); process.exitCode = 1; });
