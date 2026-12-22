import { useStore } from '../store'

/** قبل أول كلمة من الرد: «يكتب…»، أو اللي يسويه البرنامج الحين. */
export function Writing({ id }: { id: string }) {
  const note = useStore((s) => s.notes[id])
  return <span className="pulse">{note || 'يكتب…'}</span>
}
