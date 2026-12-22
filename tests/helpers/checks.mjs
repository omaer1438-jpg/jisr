// فحوص مشتركة بين ملفات الاختبار.

/** يفحص تباين كل نص ظاهر في الصفحة الآن. */
export const contrastFailures = (page) =>
  page.evaluate(() => {
    const parse = (s) => {
      const p = s.match(/[\d.]+/g).map(Number)
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }
    }
    const lum = ({ r, g, b }) => {
      const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
    }
    const mix = (top, base) => ({
      r: top.r * top.a + base.r * (1 - top.a),
      g: top.g * top.a + base.g * (1 - top.a),
      b: top.b * top.a + base.b * (1 - top.a),
      a: 1
    })
    const bgOf = (el) => {
      const chain = []
      for (let n = el; n; n = n.parentElement) chain.unshift(parse(getComputedStyle(n).backgroundColor))
      return chain.reduce((acc, c) => (c.a > 0 ? mix(c, acc) : acc), { r: 15, g: 17, b: 21, a: 1 })
    }
    const ratio = (a, b) => {
      const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
      return (x + 0.05) / (y + 0.05)
    }
    const out = []
    const check = (el, color, label) => {
      const cs = getComputedStyle(el)
      const size = parseFloat(cs.fontSize)
      const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700)
      const r = ratio(mix(parse(color), bgOf(el)), bgOf(el))
      if (r < (large ? 3 : 4.5)) out.push(`${label}: ${r.toFixed(2)}`)
    }
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('.sr-only') || el instanceof SVGElement || el.closest('option')) continue
      // عنصر معطّل عن قصد (مثل مفاتيح الإضافات «قريبًا») خارج شرط التباين.
      if (el.closest(':disabled')) continue
      const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
      if (!hasText || el.getClientRects().length === 0) continue
      check(el, getComputedStyle(el).color, `«${el.textContent.trim().slice(0, 30)}»`)
    }
    for (const el of document.querySelectorAll('textarea, input')) {
      if (el.getClientRects().length === 0 || !el.placeholder) continue
      check(el, getComputedStyle(el, '::placeholder').color, `النص الباهت في ${el.id || el.className}`)
    }
    return out
  })
