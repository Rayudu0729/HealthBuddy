import { Accessibility, Backpack, HeartHandshake, Motorbike, type LucideIcon } from 'lucide-react'
import biker from '../../assets/people/biker.webp'
import cane from '../../assets/people/cane.webp'
import elder from '../../assets/people/elder.webp'
import school from '../../assets/people/school.webp'

export type PersonId = 'elder' | 'blind' | 'child' | 'biker'

/** Who wears Bindu. Photos from Pexels (sources in docs/brand.md); `focus` keeps the person in view when the photo is cropped. */
export const PEOPLE: { id: PersonId; icon: LucideIcon; photo: string; focus: string }[] = [
  { id: 'elder', icon: HeartHandshake, photo: elder, focus: '54% 22%' },
  { id: 'blind', icon: Accessibility, photo: cane, focus: '62% 50%' },
  { id: 'child', icon: Backpack, photo: school, focus: '34% 40%' },
  { id: 'biker', icon: Motorbike, photo: biker, focus: '50% 60%' },
]

/** The four photos side by side: decoration for the signed-in home and the sign-in page. */
export function PeopleStrip({ className = '' }: { className?: string }) {
  return (
    <div className={`flex gap-1.5 sm:gap-2 ${className}`} aria-hidden="true">
      {PEOPLE.map((p) => (
        <img key={p.id} src={p.photo} alt="" className="h-full min-w-0 flex-1 rounded-2xl object-cover" style={{ objectPosition: p.focus }} />
      ))}
    </div>
  )
}
