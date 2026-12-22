// دائرة الاستهلاك: الحلقة الخارجية = الأسبوع، والداخلية = اليوم (نفس اللون بشفافية 60٪).

export function UsageRing({ day, week, color }: { day: number; week: number; color: string }) {
  return (
    <svg className="usage-ring" width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
      <circle cx="18" cy="18" r="15" fill="none" stroke="var(--divider)" strokeWidth="3" />
      <circle
        className="ring"
        cx="18"
        cy="18"
        r="15"
        fill="none"
        stroke={color}
        strokeWidth="3"
        strokeLinecap="round"
        pathLength={100}
        strokeDasharray={`${week} 100`}
      />
      <circle cx="18" cy="18" r="9" fill="none" stroke="var(--divider)" strokeWidth="3" />
      <circle
        className="ring ring-inner"
        cx="18"
        cy="18"
        r="9"
        fill="none"
        stroke={color}
        strokeOpacity="0.6"
        strokeWidth="3"
        strokeLinecap="round"
        pathLength={100}
        strokeDasharray={`${day} 100`}
      />
    </svg>
  )
}
