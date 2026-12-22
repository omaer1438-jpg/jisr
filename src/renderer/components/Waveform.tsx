import { useEffect, useRef } from 'react'

/** عرض العمود والمسافة بعده بالبكسل. كل عمود ٥٠ ملّي ثانية من صوتك. */
const BAR = 2
const STEP = 4
const DRAW_MS = 100

/** موجة صوتك: الجديد يدخل من اليسار ويمشي لليمين، مثل اتجاه الكتابة عندنا. */
export function Waveform({ levels, moving }: { levels: readonly number[]; moving: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const ink = canvas?.getContext('2d')
    if (!canvas || !ink) return
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const style = getComputedStyle(canvas)
    const loud = style.color
    const quiet = style.borderColor
    let seen = levels.length
    let timer = 0

    const draw = (): void => {
      const { clientWidth: w, clientHeight: h } = canvas
      const scale = devicePixelRatio
      if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
        canvas.width = Math.round(w * scale)
        canvas.height = Math.round(h * scale)
      }
      seen = levels.length
      ink.setTransform(scale, 0, 0, scale, 0, 0)
      ink.clearRect(0, 0, w, h)
      for (let i = 0, x = 0; x < w; i++, x += STEP) {
        const level = levels[levels.length - 1 - i] ?? 0
        const tall = Math.max(BAR, level * h)
        ink.fillStyle = level > 0.12 ? loud : quiet
        ink.beginPath()
        ink.roundRect(x, (h - tall) / 2, BAR, tall, BAR / 2)
        ink.fill()
      }
    }
    draw()
    // نرسم مع كل عمود جديد فقط، مو ٦٠ مرة في الثانية: الرسم المستمر كان ياخذ قريب نواة كاملة.
    if (moving) timer = window.setInterval(() => levels.length !== seen && !document.hidden && draw(), still ? 250 : DRAW_MS)
    return () => clearInterval(timer)
  }, [levels, moving])

  return <canvas ref={ref} className="voice-wave" aria-hidden="true" />
}
