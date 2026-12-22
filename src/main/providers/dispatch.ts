import type { Profile } from '../../shared/types'
import { isAcp, streamAcp } from '../acp'
import { streamPlan as streamClaude, type PlanStreamOptions } from '../claudeCode'
import { streamCodex } from '../codex'
import { providerOf } from './index'
import type { StreamOptions, StreamResult } from './types'

/** الاشتراك: Claude عبر Claude Code، و ChatGPT عبر Codex، و Gemini و Muse عبر برنامجيهما الرسميين. */
export const streamPlan = (profile: Profile, o: PlanStreamOptions): Promise<StreamResult> =>
  isAcp(profile.provider) ? streamAcp(profile.provider, o) : profile.provider === 'openai' ? streamCodex(o) : streamClaude(o)

/** المفتاح يذهب لمكتبة المزوّد، والاشتراك يذهب لبرنامجه الرسمي. */
export async function streamFor(profile: Profile, o: StreamOptions): Promise<StreamResult> {
  return profile.kind === 'plan' ? streamPlan(profile, o) : (await providerOf(profile.provider)).stream(o)
}
