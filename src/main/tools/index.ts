import { toolLabel } from '../../shared/rules'
import { askApproval } from '../approvals'
import { UserError } from '../errors'
import { features, folders, imageProfile, videoReady } from '../features'
import { skillTools } from '../claudeLibrary'
import { ownTools } from '../ownPlugins'
import { archiveTools } from './archive'
import { fileTools } from './files'
import { imageTool } from './images'
import { boardTools, vaultPath } from './obsidian'
import { terminalTools } from './terminal'
import { problem, type Input, type Schema, type Tool, type ToolImage } from './types'
import { videoTool } from './video'

// أدوات جسر لكل الحسابات. الحساب يطلب، وجسر يسألك وينفّذ، فنفس القواعد على Claude و ChatGPT.

export interface ToolAnswer {
  text: string
  error: boolean
  images?: ToolImage[]
}

export interface Toolbox {
  specs: { name: string; description: string; schema: Schema }[]
  /** ينفذ أداة ويضيف للرد سطرًا عنها. say: يكتب في الرد نفسه. ما يرمي أخطاء: النموذج يقرأها ويتصرف. */
  call(name: string, input: unknown, say: (block: string) => void): Promise<ToolAnswer>
}

/** فقط اللي يشتغل الآن، عشان ما نصرف رموزًا على أدوات ما تنفع: ما فيه مجلد؟ ما فيه أدوات ملفات. */
function usable(): Tool[] {
  const on = features()
  const ready = folders().length > 0
  return [
    ...(on.files && ready ? fileTools : []),
    ...(on.terminal && ready ? terminalTools : []),
    ...(on.images && imageProfile() ? [imageTool] : []),
    ...(videoReady() ? [videoTool] : []),
    ...(on.obsidian && vaultPath() ? boardTools : []),
    ...skillTools(),
    ...ownTools()
  ]
}

const brief = (s: string): string => {
  const t = s.replace(/[`\s]+/g, ' ').trim()
  return t.length > 80 ? `${t.slice(0, 80)}…` : t
}

/** extra: أدوات هذا الحساب لحاله (تطبيقات ChatGPT). */
export function openToolbox(run: { threadId: string; profileId: string; signal: AbortSignal }, extra: Tool[] = []): Toolbox | undefined {
  // المرفق المضغوط أدواته تشتغل دايمًا: أنت اللي أرفقته.
  const tools = [...archiveTools(run.threadId), ...usable(), ...extra]
  if (tools.length === 0) return undefined
  return {
    specs: tools.map((t) => ({ name: t.name, description: t.description, schema: t.schema })),
    async call(asked, raw, say) {
      const no = (text: string): { text: string; error: boolean } => ({ text, error: true })
      const first = tools.find((t) => t.name === asked)
      if (!first) return no('Unknown tool.')
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return no('The input must be a JSON object.')
      const { tool, input } = first.route?.(raw as Input) ?? { tool: first, input: raw as Input }
      const name = tool.name
      const id = `mcp__jisr__${name}`
      const about = brief(tool.detail?.(input) ?? '')
      say(`*استخدم ${toolLabel(id)}*${about ? ` \`${about}\`` : ''}`)
      const wrong = name.includes('__') ? null : problem(tool.schema, input)
      if (wrong) return no(wrong)
      try {
        const plan = await tool.prepare(input, { ...run, show: say })
        if (plan.consent) {
          const ok = await askApproval({ threadId: run.threadId, profileId: run.profileId, tool: id, input: plan.preview ?? '', once: plan.consent === 'each' }, run.signal)
          if (!ok) return no('The user declined this. Do not retry it; ask what they would like instead.')
        }
        if (run.signal.aborted) return no('Stopped by the user.')
        const out = await plan.run()
        return typeof out === 'string' ? { text: out, error: false } : { ...out, error: false }
      } catch (e) {
        if (e instanceof UserError) return no(e.message)
        console.error(`[tool ${name}]`, e)
        return no('The tool failed unexpectedly.')
      }
    }
  }
}

/** يكتب فقرة مستقلة وسط رد ينكتب كلمة كلمة. */
export const blockWriter =
  (so: () => string, out: (t: string) => void) =>
  (block: string): void => {
    const now = so()
    out(`${!now || now.endsWith('\n\n') ? '' : '\n\n'}${block}\n\n`)
  }
