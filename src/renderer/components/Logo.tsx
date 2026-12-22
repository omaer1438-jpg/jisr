// شعار جسر: كلمة «جسر» بخط Reem Kufi 700 (محوّلة لمسارات من ملفات الهوية)
// وفوقها قوس بعرض الكلمة. القوس ارتفاعه 26٪ من حجم الخط ويُرسم من المنتصف للأطراف.

const ARC = 'M17.4 234.0 Q872.5 -104.0 1727.5 234.0 Q872.5 52.0 17.4 234.0 Z'
const LETTERS =
  'M174 0V-140H320V0ZM-85 150Q-41 162 -12.5 159.0Q16 156 32.0 142.0Q48 128 54.0 106.5Q60 85 60 60V-309L200 -340V60Q200 113 177.5 146.5Q155 180 119.0 195.5Q83 211 43.5 210.0Q4 209 -30.5 193.5Q-65 178 -85 150ZM280 0V-140H360V-309L500 -340V-140H560V-359L700 -390V-140H760V-409L900 -440V-140H1020V0ZM1240 208Q1216 208 1199.0 191.0Q1182 174 1182 150Q1182 126 1199.0 109.0Q1216 92 1240 92Q1264 92 1281.0 109.0Q1298 126 1298 150Q1298 174 1281.0 191.0Q1264 208 1240 208ZM980 0V-140H1128Q1115 -153 1102.5 -171.5Q1090 -190 1076 -214L1142 -342Q1179 -286 1224.0 -240.0Q1269 -194 1312.0 -167.0Q1355 -140 1386 -140H1660L1600 0Z'

// وحدات الخط: 1000 = حجم الخط. القوس من 0 إلى 260، والحروف من 260 إلى 1012.
const W = 1745
const ARC_H = 260
const WORD_H = 752

type Tone = 'dark' | 'light'

const tones: Record<Tone, { word: string; arc: string; bg: string; edge: string }> = {
  dark: { word: 'var(--text)', arc: 'var(--chatgpt)', bg: 'var(--sidebar)', edge: 'var(--border)' },
  light: { word: 'var(--text-on-light)', arc: 'var(--primary-on-light)', bg: 'var(--light-bg)', edge: 'transparent' }
}

export function Wordmark({ width, tone = 'dark', label }: { width: number; tone?: Tone; label?: string }) {
  const t = tones[tone]
  return (
    <span
      className="wordmark"
      style={{ width }}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <svg className="wordmark-arc" viewBox={`0 0 ${W} ${ARC_H}`} width={width} height={(width * ARC_H) / W}>
        <path d={ARC} fill={t.arc} />
      </svg>
      <svg viewBox={`0 ${ARC_H} ${W} ${WORD_H}`} width={width} height={(width * WORD_H) / W}>
        <path d={LETTERS} transform="translate(85 800)" fill={t.word} />
      </svg>
    </span>
  )
}

/** أيقونة التطبيق: مربع زواياه 25٪، والشعار في وسطه بعرض 62٪. */
export function AppIcon({ size, tone = 'dark' }: { size: number; tone?: Tone }) {
  const t = tones[tone]
  return (
    <span
      className="app-icon"
      role="img"
      aria-label="جسر"
      style={{ width: size, height: size, borderRadius: size * 0.25, background: t.bg, boxShadow: `inset 0 0 0 1px ${t.edge}` }}
    >
      <Wordmark width={size * 0.62} tone={tone} />
    </span>
  )
}
