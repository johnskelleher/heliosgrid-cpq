import { z } from 'zod';
import type { PricingConfig } from '@helios/engine';

/*
 * Multimodal RFQ Intake.
 * Converts an unstructured email, site photo, or transcribed voice note into
 * confidence-tagged equipment suggestions with exact sourceText citations.
 * Probabilistic extraction ONLY—staff confirm lines, then @helios/engine prices.
 */

export const IntakeResult = z.object({
  customer: z
    .object({
      name: z.string().optional(),
      company: z.string().optional(),
      email: z.string().optional(),
      phone: z.string().optional(),
    })
    .default({}),
  segmentId: z.string().optional(),
  zipCode: z.string().optional(),
  roofType: z.enum(['flat_ballast', 'pitched_metal', 'pitched_tile']).optional(),
  site: z
    .object({
      craneAccess: z.boolean().optional(),
      gridUpgrade: z.boolean().optional(),
      cableRunM: z.number().optional(),
    })
    .default({}),
  lines: z
    .array(
      z.object({
        sku: z.string(),
        qty: z.number().positive(),
        sourceText: z.string().default(''),
        confidence: z.enum(['clear', 'check']).default('check'),
        note: z.string().optional(),
      }),
    )
    .default([]),
  unmatched: z.array(z.object({ text: z.string(), reason: z.string() })).default([]),
});
export type IntakeResult = z.infer<typeof IntakeResult>;

export class IntakeNotConfigured extends Error {}

export const intakeConfigured = (env: NodeJS.ProcessEnv): boolean =>
  Boolean(env.ENABLE_LIVE_AI === 'true' && env.INTAKE_API_KEY && env.INTAKE_MODEL);

export interface IntakeMedia {
  images?: { mediaType: 'image/png' | 'image/jpeg' | 'image/webp'; data: string }[];
  audio?: { mediaType: string; data: string; name?: string };
}

export const IntakeRequest = z
  .object({
    text: z.string().trim().max(20000).default(''),
    images: z
      .array(z.object({ mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp']), data: z.string().min(10) }))
      .max(6)
      .default([]),
    audio: z
      .object({ mediaType: z.string().max(60), data: z.string().min(10), name: z.string().max(120).optional() })
      .optional(),
  })
  .refine(r => r.text.length >= 10 || r.images.length > 0 || Boolean(r.audio), 'Provide an RFQ email, photo, or voice note.');

async function transcribeAudio(
  audio: NonNullable<IntakeMedia['audio']>,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const key = env.TRANSCRIBE_API_KEY ?? env.OPENAI_API_KEY;
  if (!key) throw new IntakeNotConfigured('Set TRANSCRIBE_API_KEY (or OPENAI_API_KEY) to transcribe voice notes.');
  const form = new FormData();
  const ext = audio.name?.split('.').pop() ?? 'm4a';
  form.append('file', new Blob([Buffer.from(audio.data, 'base64')], { type: audio.mediaType }), `voice-note.${ext}`);
  form.append('model', env.TRANSCRIBE_MODEL ?? 'gpt-transcribe');
  form.append('language', 'en');
  form.append('prompt', 'Commercial solar PV and battery storage RFQ: panel wattage, inverters, kWh BESS, flat ballast or metal roof, ZIP code, crane hoist.');
  const res = await fetch(`${(env.TRANSCRIBE_API_BASE ?? 'https://api.openai.com/v1').replace(/\/$/, '')}/audio/transcriptions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}` },
    body: form,
    signal: AbortSignal.timeout(90_000),
  });
  const body = (await res.json().catch(() => ({}))) as { text?: string; error?: { message?: string } };
  if (!res.ok) throw new Error(`Audio transcription returned HTTP ${res.status}: ${body.error?.message ?? 'error'}`);
  return (body.text ?? '').trim();
}

export async function parseRfq(
  text: string,
  config: PricingConfig,
  env: NodeJS.ProcessEnv,
  media: IntakeMedia = {},
): Promise<IntakeResult & { transcript?: string; mode: 'live' | 'demo' }> {
  if (!intakeConfigured(env)) {
    throw new IntakeNotConfigured('Live intake requires INTAKE_API_KEY and INTAKE_MODEL.');
  }

  const catalog = config.products
    .filter(p => p.active)
    .map(p => `${p.sku} | ${p.name} | ${p.category} | ${p.spec} | unit: ${p.unit}`)
    .join('\n');
  const segments = config.segments.map(s => `${s.id}=${s.label}`).join(', ');

  const system = [
    'Extract commercial solar & battery storage RFQ details into JSON only.',
    'Match each requested product to one SKU from the catalog. Set confidence="check" with a concise note if ambiguous. Put items with no clear SKU or missing quantity in "unmatched".',
    'Never invent quantities or prices. Include exact phrase in sourceText.',
    `segmentId must be one of: ${segments}. roofType is flat_ballast | pitched_metal | pitched_tile.`,
    'Return JSON matching: {"customer":{"name","company","email","phone"},"segmentId","zipCode","roofType","site":{"craneAccess","gridUpgrade","cableRunM"},"lines":[{"sku","qty","sourceText","confidence","note"}],"unmatched":[{"text","reason"}]}',
    `Catalog:\n${catalog}`,
  ].join('\n\n');

  const transcript = media.audio ? await transcribeAudio(media.audio, env) : undefined;
  const combined = [
    text.trim(),
    transcript ? `Transcribed voice note:\n${transcript}` : '',
    media.images?.length ? 'Attached site/spec photos included—extract any quantities or switchgear notes visible.' : '',
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 20000);

  const userContent = media.images?.length
    ? [
        { type: 'text', text: combined },
        ...media.images.map(img => ({ type: 'image_url', image_url: { url: `data:${img.mediaType};base64,${img.data}` } })),
      ]
    : combined;

  const res = await fetch(`${(env.INTAKE_API_BASE ?? 'https://api.openai.com/v1').replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${env.INTAKE_API_KEY}` },
    body: JSON.stringify({
      model: env.INTAKE_MODEL,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userContent },
      ],
    }),
    signal: AbortSignal.timeout(media.images?.length ? 90_000 : 45_000),
  });
  if (!res.ok) throw new Error(`Intake model returned HTTP ${res.status}.`);
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const parsed = IntakeResult.parse(JSON.parse(body.choices?.[0]?.message?.content ?? '{}'));

  // Enforce catalog integrity: reject hallucinated SKUs and move them to unmatched.
  const known = new Set(config.products.filter(p => p.active).map(p => p.sku));
  const lines = parsed.lines.filter(l => known.has(l.sku));
  const unmatched = [
    ...parsed.unmatched,
    ...parsed.lines.filter(l => !known.has(l.sku)).map(l => ({ text: l.sourceText || l.sku, reason: 'SKU not in active catalog' })),
  ];
  const segmentId = config.segments.some(s => s.id === parsed.segmentId) ? parsed.segmentId : undefined;

  return { ...parsed, segmentId, lines, unmatched, transcript, mode: 'live' };
}
