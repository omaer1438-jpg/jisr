import type { Profile } from '../../shared/types'
import { endAcpSession, isAcp, streamAcp } from '../acp'
import { endClaudeSession, streamPlan as streamClaude, type PlanStreamOptions } from '../claudeCode'
import { endCodexSession, streamCodex } from '../codex'
import { providerOf } from './index'
import type { StreamOptions, StreamResult } from './types'

/** الاشتراك: Claude عبر Claude Code، و ChatGPT عبر Codex، و Gemini و Muse عبر برنامجيهما الرسميين. */
export const streamPlan = (profile: Profile, o: PlanStreamOptions): Promise<StreamResult> =>
  isAcp(profile.provider) ? streamAcp(profile.provider, o) : profile.provider === 'openai' ? streamCodex(o) : streamClaude(o)

/** يقفل جلسة ما عاد نحتاجها، بدل ما تبقى في الذاكرة لين تنتهي مدتها. */
export function endPlanSession(profile: Pick<Profile, 'id' | 'provider'>, session: string): void {
  if (profile.provider === 'anthropic') return endClaudeSession(session)
  void (isAcp(profile.provider) ? endAcpSession(profile.id, session) : endCodexSession(profile.id, session)).catch(() => undefined)
}

/** المفتاح يذهب لمكتبة المزوّد، والاشتراك يذهب لبرنامجه الرسمي. */
export async function streamFor(profile: Profile, o: StreamOptions): Promise<StreamResult> {
  return profile.kind === 'plan' ? streamPlan(profile, o) : (await providerOf(profile.provider)).stream(o)
}
