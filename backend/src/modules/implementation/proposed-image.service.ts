import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sharp = require('../../core/storage/sharp');

/** Longest edge sent to the image model (keeps uploads quick; the result is the model's own size). */
const MAX_INPUT_EDGE = 1536;
const REQUEST_TIMEOUT_MS = 180000;

type Provider = 'openai' | 'gemini';

export interface ProposedImageInput {
  image: Buffer;
  areaName: string;
  locationType: string;
  improvements: string[];
}

/**
 * Generates the proposed "after 5S" picture of an area from its "before" photo with an image-editing model.
 *
 * Configured with environment variables; without them the feature is off and the UI offers upload only:
 *   AI_IMAGE_PROVIDER=openai, OPENAI_API_KEY=..., optional OPENAI_IMAGE_MODEL (default gpt-image-2.6-sunburst)
 *     and OPENAI_IMAGE_QUALITY (low | medium | high, default medium)
 *   AI_IMAGE_PROVIDER=gemini, GEMINI_API_KEY=..., optional GEMINI_IMAGE_MODEL (default gemini-3.1-flash-image)
 * The before photo is sent to the provider, so enable it only where the organization accepts that.
 */
@Injectable()
export class ProposedImageService {
  private readonly logger = new Logger(ProposedImageService.name);

  constructor(private readonly config: ConfigService) {}

  private get provider(): Provider | null {
    const name = this.config.get<string>('AI_IMAGE_PROVIDER')?.trim().toLowerCase();
    if (name === 'openai' && this.config.get<string>('OPENAI_API_KEY')) return 'openai';
    if (name === 'gemini' && this.config.get<string>('GEMINI_API_KEY')) return 'gemini';
    return null;
  }

  get enabled(): boolean {
    return this.provider !== null;
  }

  async generate(input: ProposedImageInput): Promise<Buffer> {
    const provider = this.provider;
    if (!provider) throw new Error('AI image generation is not set up on this server.');
    const png = await sharp(input.image).rotate().resize(MAX_INPUT_EDGE, MAX_INPUT_EDGE, { fit: 'inside', withoutEnlargement: true }).png().toBuffer({ resolveWithObject: true });
    const image = provider === 'openai' ? await this.openai(png.data, input) : await this.gemini(png.data, png.info.width, png.info.height, input);
    // Stored as JPEG like other photos (smaller than the PNG the models return)
    return sharp(image).jpeg({ quality: 86 }).toBuffer();
  }

  private async openai(png: Buffer, input: ProposedImageInput): Promise<Buffer> {
    const form = new FormData();
    form.append('model', this.config.get<string>('OPENAI_IMAGE_MODEL') || 'gpt-image-2.6-sunburst');
    form.append('image', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'before.png');
    form.append('prompt', this.prompt(input));
    // auto: the result follows the before photo's shape
    form.append('size', 'auto');
    form.append('quality', this.config.get<string>('OPENAI_IMAGE_QUALITY') || 'medium');
    form.append('n', '1');

    const res = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.config.get<string>('OPENAI_API_KEY')}` },
      body: form,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => null)) as { data?: Array<{ b64_json?: string }>; error?: { message?: string } } | null;
    if (!res.ok) throw this.refused('OpenAI', res.status, body?.error?.message);
    const b64 = body?.data?.[0]?.b64_json;
    if (!b64) throw new Error('The image service returned no image.');
    return Buffer.from(b64, 'base64');
  }

  private async gemini(png: Buffer, width: number, height: number, input: ProposedImageInput): Promise<Buffer> {
    const model = this.config.get<string>('GEMINI_IMAGE_MODEL') || 'gemini-3.1-flash-image';
    const ratio = width / height;
    // Closest supported shape, so the proposal lines up with the before photo
    const aspectRatio = ratio > 1.6 ? '16:9' : ratio > 1.25 ? '4:3' : ratio < 0.65 ? '9:16' : ratio < 0.8 ? '3:4' : '1:1';
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.config.get<string>('GEMINI_API_KEY') as string },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: this.prompt(input) }, { inlineData: { mimeType: 'image/png', data: png.toString('base64') } }] }],
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio } },
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    type Part = { text?: string; inlineData?: { mimeType?: string; data?: string } };
    const body = (await res.json().catch(() => null)) as {
      candidates?: Array<{ content?: { parts?: Part[] }; finishReason?: string }>;
      promptFeedback?: { blockReason?: string };
      error?: { message?: string };
    } | null;
    if (!res.ok) throw this.refused('Gemini', res.status, body?.error?.message);
    const parts = body?.candidates?.[0]?.content?.parts ?? [];
    const b64 = parts.find((p) => p.inlineData?.data)?.inlineData?.data;
    if (!b64) {
      const reason = body?.promptFeedback?.blockReason ?? body?.candidates?.[0]?.finishReason;
      const text = parts.find((p) => p.text)?.text;
      throw new Error(`The image service returned no image${reason ? ` (${reason})` : ''}${text ? `: ${text.slice(0, 200)}` : '.'}`);
    }
    return Buffer.from(b64, 'base64');
  }

  private refused(service: string, status: number, message: string | undefined): Error {
    this.logger.warn(`${service} image generation failed (${status}): ${message ?? 'no details'}`);
    return new Error(message ? `The image service refused the request: ${message}` : `The image service returned an error (${status}).`);
  }

  private prompt(input: ProposedImageInput): string {
    const planned = input.improvements.filter((s) => s.trim()).slice(0, 6);
    return [
      'Edit this photo of a real factory workplace to show how the same place looks after a 5S improvement.',
      'Keep the same camera angle, room, walls, machines and fixed equipment so the two photos can be compared side by side.',
      'Remove clutter and items that are not needed. Put tools on labelled shadow boards and materials in labelled bins or shelves.',
      'Clean the floor, machines and work surfaces. Add yellow floor lines marking walkways and places for carts and bins, and clear signs and labels.',
      'Keep it photorealistic and achievable with ordinary shop-floor means. Do not add people, logos or text other than simple labels.',
      `Area: ${input.areaName} (${input.locationType.toLowerCase().replace(/_/g, ' ')}).`,
      planned.length ? `Planned improvements: ${planned.join('; ')}.` : '',
    ]
      .filter(Boolean)
      .join(' ');
  }
}
