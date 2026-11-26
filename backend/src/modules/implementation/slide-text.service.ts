import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sharp = require('../../core/storage/sharp');

/** Longest edge of the photo sent for analysis (enough to see the workplace, cheap to send). */
const MAX_INPUT_EDGE = 1024;
const REQUEST_TIMEOUT_MS = 90000;
const MAX_POINTS = 6;

type Provider = 'openai' | 'gemini';

export interface SlideTextInput {
  /** The before photo. */
  image: Buffer;
  areaName: string;
  locationType: string;
  zone: string | null;
  /** The project's sorting criteria and vision, so the points follow the project. */
  sortingCriteria: string | null;
  vision: string | null;
}

export interface SlideTextSuggestion {
  beforeCaption: string;
  afterCaption: string;
  keyImprovements: string[];
  expectedBenefits: string[];
  sustainmentPoints: string[];
}

/** JSON shape the model must return (used as the structured-output schema by both providers). */
const SCHEMA = {
  type: 'object',
  properties: {
    beforeCaption: { type: 'string', description: 'What is wrong in the photo, at most 6 words' },
    afterCaption: { type: 'string', description: 'The improved condition, at most 6 words' },
    keyImprovements: { type: 'array', items: { type: 'string' }, description: '4 to 6 concrete improvements for this workplace' },
    expectedBenefits: { type: 'array', items: { type: 'string' }, description: '4 to 6 benefits of the improvements' },
    sustainmentPoints: { type: 'array', items: { type: 'string' }, description: '4 to 6 ways to standardise and sustain them' },
  },
  required: ['beforeCaption', 'afterCaption', 'keyImprovements', 'expectedBenefits', 'sustainmentPoints'],
  additionalProperties: false,
} as const;

/**
 * Writes the storyboard slide's points from an area's before photo: key improvements (proposed), expected benefits,
 * standardisation & sustainment, and the two photo captions. The result is a draft the user reviews before saving.
 *
 * Configured with environment variables (off without them):
 *   AI_TEXT_PROVIDER = openai | gemini (defaults to AI_IMAGE_PROVIDER), using OPENAI_API_KEY or GEMINI_API_KEY;
 *   optional OPENAI_TEXT_MODEL (default gpt-5-mini) or GEMINI_TEXT_MODEL (default gemini-3.5-flash-lite, which answers
 *   in seconds; the full Flash models can take minutes on the free tier).
 * The before photo is sent to the provider.
 */
@Injectable()
export class SlideTextService {
  private readonly logger = new Logger(SlideTextService.name);

  constructor(private readonly config: ConfigService) {}

  private get provider(): Provider | null {
    const name = (this.config.get<string>('AI_TEXT_PROVIDER') || this.config.get<string>('AI_IMAGE_PROVIDER'))?.trim().toLowerCase();
    if (name === 'openai' && this.config.get<string>('OPENAI_API_KEY')) return 'openai';
    if (name === 'gemini' && this.config.get<string>('GEMINI_API_KEY')) return 'gemini';
    return null;
  }

  get enabled(): boolean {
    return this.provider !== null;
  }

  async suggest(input: SlideTextInput): Promise<SlideTextSuggestion> {
    const provider = this.provider;
    if (!provider) throw new Error('AI writing is not set up on this server.');
    const jpeg = await sharp(input.image).rotate().resize(MAX_INPUT_EDGE, MAX_INPUT_EDGE, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
    const raw = provider === 'openai' ? await this.openai(jpeg, input) : await this.gemini(jpeg, input);
    return this.parse(raw);
  }

  private prompt(input: SlideTextInput): string {
    return [
      'You are a lean manufacturing and 5S consultant preparing a 5S implementation storyboard slide for one workplace area.',
      'Look carefully at the attached BEFORE photo of the area and describe only problems and fixes that fit what is visible.',
      `Area: ${input.areaName} (${input.locationType.toLowerCase().replace(/_/g, ' ')})${input.zone ? `, in ${input.zone}` : ''}.`,
      input.sortingCriteria ? `The project's sorting criteria: ${input.sortingCriteria}` : '',
      input.vision ? `The project's 5S vision: ${input.vision}` : '',
      'Write:',
      '- beforeCaption: a short label for what is wrong in the photo (at most 6 words).',
      '- afterCaption: a short label for the improved condition (at most 6 words).',
      '- keyImprovements: 4 to 6 concrete, achievable improvements across Sort, Set in order, Shine, Standardize and Safety (e.g. shadow boards, labels, floor markings, removing unneeded items, cleaning, signage).',
      '- expectedBenefits: 4 to 6 benefits (safety, time saved, quality, space, appearance).',
      '- sustainmentPoints: 4 to 6 ways to standardise and sustain the improvements (daily checks, standards posted, audits, owners, schedules).',
      `Each point is one plain sentence of at most 12 words, without numbering or trailing full stops. Use British English and write 5S as "5S". Write numbers as digits. Return at most ${MAX_POINTS} points per list.`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  private async openai(jpeg: Buffer, input: SlideTextInput): Promise<string> {
    const res = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.config.get<string>('OPENAI_API_KEY')}` },
      body: JSON.stringify({
        model: this.config.get<string>('OPENAI_TEXT_MODEL') || 'gpt-5-mini',
        input: [
          {
            role: 'user',
            content: [
              { type: 'input_text', text: this.prompt(input) },
              { type: 'input_image', image_url: `data:image/jpeg;base64,${jpeg.toString('base64')}` },
            ],
          },
        ],
        text: { format: { type: 'json_schema', name: 'storyboard_slide', schema: SCHEMA, strict: true } },
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    type Out = { type?: string; content?: Array<{ type?: string; text?: string }> };
    const body = (await res.json().catch(() => null)) as { output_text?: string; output?: Out[]; error?: { message?: string } } | null;
    if (!res.ok) throw this.refused('OpenAI', res.status, body?.error?.message);
    const text = body?.output_text ?? body?.output?.flatMap((o) => o.content ?? []).find((c) => c.type === 'output_text' && c.text)?.text;
    if (!text) throw new Error('The AI service returned no text.');
    return text;
  }

  private async gemini(jpeg: Buffer, input: SlideTextInput): Promise<string> {
    const model = this.config.get<string>('GEMINI_TEXT_MODEL') || 'gemini-3.5-flash-lite';
    // Gemini's schema dialect has no additionalProperties
    const { additionalProperties: _omit, ...schema } = SCHEMA;
    const call = () =>
      fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.config.get<string>('GEMINI_API_KEY') as string },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: this.prompt(input) }, { inlineData: { mimeType: 'image/jpeg', data: jpeg.toString('base64') } }] }],
          generationConfig: { responseMimeType: 'application/json', responseSchema: schema },
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    let res = await call();
    // "High demand" (503) is usually brief: one retry after a short pause
    if (res.status === 503) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      res = await call();
    }
    const body = (await res.json().catch(() => null)) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
      error?: { message?: string };
    } | null;
    if (!res.ok) throw this.refused('Gemini', res.status, body?.error?.message);
    const text = body?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('');
    if (!text) throw new Error(`The AI service returned no text${body?.candidates?.[0]?.finishReason ? ` (${body.candidates[0].finishReason})` : ''}.`);
    return text;
  }

  private parse(raw: string): SlideTextSuggestion {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch {
      throw new Error('The AI service returned text that could not be read. Try again.');
    }
    const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\.$/, '').slice(0, max) : '');
    const list = (v: unknown) =>
      (Array.isArray(v) ? v : [])
        .map((s) => text(s, 200).replace(/^[-•*\d.)\s]+/, ''))
        .filter(Boolean)
        .slice(0, MAX_POINTS);
    const out = {
      beforeCaption: text(data.beforeCaption, 80),
      afterCaption: text(data.afterCaption, 80),
      keyImprovements: list(data.keyImprovements),
      expectedBenefits: list(data.expectedBenefits),
      sustainmentPoints: list(data.sustainmentPoints),
    };
    if (!out.keyImprovements.length && !out.expectedBenefits.length && !out.sustainmentPoints.length) throw new Error('The AI service returned no points. Try again.');
    return out;
  }

  private refused(service: string, status: number, message: string | undefined): Error {
    this.logger.warn(`${service} slide text failed (${status}): ${message ?? 'no details'}`);
    return new Error(message ? `The AI service refused the request: ${message}` : `The AI service returned an error (${status}).`);
  }
}
