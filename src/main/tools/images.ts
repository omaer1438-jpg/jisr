import { UserError } from '../errors'
import { imageProfile } from '../features'
import { keepMedia } from '../media'
import { addUsage } from '../repo'
import { readKey } from '../vault'
import { text, visible, type Tool } from './types'

// توليد الصور بمفتاح OpenAI حقك. الصورة تنحفظ على جهازك.

const SIZES = { square: '1024x1024', landscape: '1536x1024', portrait: '1024x1536' }

export const imageTool: Tool = {
  name: 'generate_image',
  description: 'Generate an image from a description and show it to the user in this conversation. Costs the user money, so call it only when they ask for an image. Write a detailed prompt.',
  schema: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: 'What to draw, in detail.' },
      shape: { type: 'string', enum: Object.keys(SIZES), description: 'Default square.' },
      transparent: { type: 'boolean', description: 'Transparent background, for logos and stickers.' }
    },
    required: ['prompt']
  },
  prepare: (i, ctx) => {
    const p = imageProfile()
    const prompt = text(i['prompt']).trim()
    if (!p) throw new UserError('The user has no OpenAI API key account in Jisr yet.')
    if (!prompt || prompt.length > 30_000) throw new UserError('Write a prompt of up to 30,000 characters.')
    return {
      consent: 'ask',
      preview: `${visible(prompt)}\n\nتنرسم بمفتاح «${p.name}»، وتكلفتها على حسابك في OpenAI.`,
      run: async () => {
        const key = await readKey(p.id)
        if (!key) throw new UserError('The OpenAI key is missing. The user can add it again in settings.')
        const { drawImage } = await import('../providers/openai')
        const r = await drawImage(key, { prompt, size: SIZES[text(i['shape']) as keyof typeof SIZES] ?? SIZES.square, transparent: i['transparent'] === true }, ctx.signal)
        addUsage(p.id, r.tokens)
        ctx.show(await keepMedia(r.data, 'png', prompt))
        return 'The image was generated and is already shown to the user. Do not repeat its link.'
      }
    }
  }
}
