import words from '../../i18n/en.json'

// البناء يحوّل كل نص عربي إلى ‎__t (شف i18n/plugin.ts). هنا يختار بين النص الأصلي وترجمته.

export type Language = 'ar' | 'en'

const EN = words as Record<string, string | null>
let back: Map<string, string> | null = null

export const translator =
  (language: Language) =>
  (key: string, holes?: unknown[]): string => {
    const text = language === 'en' ? (EN[key] ?? key) : key
    return holes ? text.replace(/\{(\d+)\}/g, (_, i: string) => String(holes[Number(i)])) : text
  }

/** نص محفوظ كتبه جسر نفسه (اسم مجموعة أو دور) باللغة الثانية. كلامك أنت يرجع مثل ما هو. */
export function swapWords(text: string, to: Language): string {
  if (to === 'en') return EN[text] ?? text
  back ??= new Map(Object.entries(EN).flatMap(([ar, en]) => (en === null ? [] : [[en, ar] as const])).reverse())
  return back.get(text) ?? text
}
