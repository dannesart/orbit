// How a Definition's appearance is drawn: each of Orbit's icons as an outline (16×16 grid, round caps,
// in the same hand as the navigation's: no icon library) and each colour as a tinted tile and a
// swatch. Which icons and colours exist is shared/features/definitionAppearance.ts; this only draws
// them, and `satisfies Record<…>` keeps the two in step. Ported from the approved experiment
// (d166c65, app/dev/definitions/appearance.ts).
//
// A Definition's colour is its identity, nothing else: never success, failure, requiredness or
// selection (those keep Orbit's own pink accent and its usual signals).
import type { Appearance, DefinitionColor, DefinitionIcon } from '#shared/features/definitionAppearance'

export { DEFAULT_APPEARANCE, DEFINITION_COLORS as COLORS, DEFINITION_ICONS as ICON_NAMES, appearanceOf, sameAppearance } from '#shared/features/definitionAppearance'
export type { Appearance, DefinitionColor, DefinitionIcon }

/** Each colour: its name for people, the tinted tile behind an icon, and its swatch. */
export const COLOR_STYLES = {
  pink: { label: 'Pink', tile: 'bg-accent-50 text-accent-600', swatch: 'bg-accent-500' },
  purple: { label: 'Purple', tile: 'bg-purple-50 text-purple-600', swatch: 'bg-purple-500' },
  blue: { label: 'Blue', tile: 'bg-blue-50 text-blue-600', swatch: 'bg-blue-500' },
  cyan: { label: 'Cyan', tile: 'bg-cyan-50 text-cyan-700', swatch: 'bg-cyan-500' },
  green: { label: 'Green', tile: 'bg-emerald-50 text-emerald-700', swatch: 'bg-emerald-500' },
  yellow: { label: 'Yellow', tile: 'bg-amber-50 text-amber-700', swatch: 'bg-amber-400' },
  orange: { label: 'Orange', tile: 'bg-orange-50 text-orange-600', swatch: 'bg-orange-500' },
  slate: { label: 'Slate', tile: 'bg-slate-100 text-slate-600', swatch: 'bg-slate-500' },
} as const satisfies Record<DefinitionColor, { label: string; tile: string; swatch: string }>

const circle = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`
const rect = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}Z`

/** The curated icons, in the order they're offered: each a name for people and its outline. */
export const ICONS = {
  definition: { label: 'Definition', paths: [rect(2.75, 2.75, 10.5, 10.5, 2), 'M5.5 6h5M5.5 8.25h5M5.5 10.5h2.75'] },
  person: { label: 'Person', paths: [circle(8, 5.5, 2.5), 'M3.5 13.5c.6-2.6 2.3-4 4.5-4s3.9 1.4 4.5 4'] },
  group: { label: 'Group', paths: [circle(6, 5.5, 2.25), 'M2 13c.4-2.3 2-3.5 4-3.5s3.6 1.2 4 3.5', 'M10.5 3.6a2.25 2.25 0 0 1 0 3.8M12 9.8c1 .5 1.8 1.6 2 3.2'] },
  building: { label: 'Organisation', paths: ['M3.5 13.5V3.25c0-.28.22-.5.5-.5h5c.28 0 .5.22.5.5V13.5', 'M9.5 6.5H12c.28 0 .5.22.5.5v6.5', 'M2.5 13.5h11M5.5 5.5H7M5.5 8H7M5.5 10.5H7'] },
  receipt: { label: 'Receipt', paths: ['M4 2.75h8v10.5l-1.5-1-1.25 1-1.25-1-1.25 1-1.25-1-1.5 1Z', 'M6 6h4M6 8.5h4'] },
  document: { label: 'Document', paths: ['M4.25 2.75h4.5l3 3v7.25a.25.25 0 0 1-.25.25h-7.25a.25.25 0 0 1-.25-.25v-10a.25.25 0 0 1 .25-.25Z', 'M8.75 2.75v3h3'] },
  folder: { label: 'Folder', paths: ['M2.75 4.25c0-.28.22-.5.5-.5h3l1.25 1.5h5.25c.28 0 .5.22.5.5v6.5c0 .28-.22.5-.5.5h-9.5a.5.5 0 0 1-.5-.5Z'] },
  box: { label: 'Package', paths: ['M2.75 5.25 8 2.75l5.25 2.5v5.5L8 13.25l-5.25-2.5Z', 'M2.75 5.25 8 7.75l5.25-2.5M8 7.75v5.5'] },
  cart: { label: 'Order', paths: ['M2 2.75h1.75l1.5 7.5H12l1.25-5.25H4.5', circle(6, 12.75, 0.75), circle(11, 12.75, 0.75)] },
  tag: { label: 'Product', paths: ['M2.75 3.25v4.1c0 .26.1.52.3.7l5.4 5.4c.4.4 1 .4 1.4 0l3.65-3.65c.4-.4.4-1 0-1.4l-5.4-5.4a1 1 0 0 0-.7-.3H3.25a.5.5 0 0 0-.5.5Z', circle(5.5, 5.5, 0.75)] },
  card: { label: 'Payment', paths: [rect(2.25, 3.75, 11.5, 8.5, 1.5), 'M2.25 6.75h11.5M4.75 9.75h2'] },
  money: { label: 'Money', paths: [rect(1.75, 4.25, 12.5, 7.5, 1.25), circle(8, 8, 1.75), 'M4 6.5v.01M12 9.5v.01'] },
  calendar: { label: 'Date', paths: [rect(2.75, 3.5, 10.5, 9.75, 1.5), 'M2.75 6.75h10.5M5.5 2.25v2.5M10.5 2.25v2.5'] },
  clock: { label: 'Time', paths: [circle(8, 8, 5.75), 'M8 5v3l2 1.5'] },
  mail: { label: 'Message', paths: [rect(2.25, 3.75, 11.5, 8.5, 1.5), 'm2.75 4.5 5.25 4 5.25-4'] },
  phone: { label: 'Phone', paths: [rect(4.5, 1.75, 7, 12.5, 1.5), 'M7.25 12h1.5'] },
  pin: { label: 'Place', paths: ['M8 14s4.25-3.9 4.25-7.25a4.25 4.25 0 0 0-8.5 0C3.75 10.1 8 14 8 14Z', circle(8, 6.75, 1.5)] },
  globe: { label: 'World', paths: [circle(8, 8, 5.75), 'M2.25 8h11.5M8 2.25c1.6 1.6 2.4 3.5 2.4 5.75S9.6 12.15 8 13.75C6.4 12.15 5.6 10.25 5.6 8S6.4 3.85 8 2.25Z'] },
  truck: { label: 'Delivery', paths: ['M1.75 4.25h7.5v6.5h-7.5Z', 'M9.25 6.5h2.6l2.4 2.4v1.85h-5', circle(4.5, 11.75, 1.25), circle(11.5, 11.75, 1.25)] },
  star: { label: 'Favourite', paths: ['m8 2.5 1.7 3.45 3.8.55-2.75 2.68.65 3.8L8 11.2l-3.4 1.78.65-3.8L2.5 6.5l3.8-.55Z'] },
  heart: { label: 'Care', paths: ['M8 13.25S2.25 10 2.25 6.1A2.85 2.85 0 0 1 8 4.9a2.85 2.85 0 0 1 5.75 1.2C13.75 10 8 13.25 8 13.25Z'] },
  flag: { label: 'Milestone', paths: ['M3.5 14V2.75M3.5 3.25h8.25l-1.75 3 1.75 3H3.5'] },
  key: { label: 'Access', paths: [circle(5.25, 10.75, 2.5), 'm7 9 6-6M11 5l1.5 1.5M9.5 6.5 11 8'] },
  chart: { label: 'Report', paths: ['M2.75 2.75v10.5h10.5', 'M5.5 10.5v-3M8.25 10.5V5.5M11 10.5V8'] },
  // #466. Knowledge and meaning
  book: { label: 'Knowledge', paths: ['M8 4.25C6.75 3.25 4.75 2.75 2.25 3v9.25c2.5-.25 4.5.25 5.75 1.25 1.25-1 3.25-1.5 5.75-1.25V3c-2.5-.25-4.5.25-5.75 1.25Z', 'M8 4.25v9.25'] },
  lightbulb: { label: 'Idea', paths: ['M6.25 11.25v-.6c0-1-.45-1.6-1.1-2.35a3.75 3.75 0 1 1 5.7 0c-.65.75-1.1 1.35-1.1 2.35v.6Z', 'M6.5 13.5h3'] },
  brain: { label: 'Thinking', paths: ['M8 3.75v9.5', 'M8 3.75a2.1 2.1 0 0 0-3.9.9 2.3 2.3 0 0 0-1.3 3.65 2.2 2.2 0 0 0 1.45 3.4A2.1 2.1 0 0 0 8 13.25', 'M8 3.75a2.1 2.1 0 0 1 3.9.9 2.3 2.3 0 0 1 1.3 3.65 2.2 2.2 0 0 1-1.45 3.4A2.1 2.1 0 0 1 8 13.25', 'M4.5 7.25c1 .1 1.75.6 2.1 1.5M11.5 7.25c-1 .1-1.75.6-2.1 1.5'] },
  graduation: { label: 'Learning', paths: ['M1.75 6.25 8 3.25l6.25 3L8 9.25Z', 'M4.25 7.5v3.25c0 .9 1.7 2 3.75 2s3.75-1.1 3.75-2V7.5', 'M14.25 6.25v3.5'] },
  quote: { label: 'Quote', paths: [rect(2.75, 7.25, 4, 4, 1), 'M2.75 9.25V7.5c0-2 1.25-3.5 3.25-4.25', rect(9.25, 7.25, 4, 4, 1), 'M9.25 9.25V7.5c0-2 1.25-3.5 3.25-4.25'] },
  bookmark: { label: 'Saved', paths: ['M4.25 3.25c0-.28.22-.5.5-.5h6.5c.28 0 .5.22.5.5v10L8 10.75l-3.75 2.5Z'] },
  sparkles: { label: 'Sparkle', paths: ['M7 2.75c.35 2.4 1.85 3.9 4.25 4.25C8.85 7.35 7.35 8.85 7 11.25 6.65 8.85 5.15 7.35 2.75 7 5.15 6.65 6.65 5.15 7 2.75Z', 'M12 10.25v3M10.5 11.75h3', 'M12.25 2.25v1.5M11.5 3H13'] },
  // Direction
  compass: { label: 'Direction', paths: [circle(8, 8, 5.75), 'M10.4 5.6 9.1 9.1 5.6 10.4 6.9 6.9Z'] },
  target: { label: 'Goal', paths: [circle(8, 8, 5.75), circle(8, 8, 3.25), 'M8 8v.01'] },
  map: { label: 'Map', paths: ['M2.25 4.25 6 2.75l4 1.5 3.75-1.5v9L10 13.25l-4-1.5-3.75 1.5Z', 'M6 2.75v9M10 4.25v9'] },
  signpost: { label: 'Signpost', paths: ['M8 2v1.75M8 6.75v1.5M8 11.25V14', 'M3.5 3.75h7.25l1.75 1.5-1.75 1.5H3.5Z', 'M12.5 8.25H5.25L3.5 9.75l1.75 1.5h7.25Z'] },
  // Communication
  'message-circle': { label: 'Conversation', paths: ['M8 2.75a5.25 5.25 0 0 0-4.6 7.8l-.65 2.7 2.7-.65A5.25 5.25 0 1 0 8 2.75Z'] },
  messages: { label: 'Discussion', paths: ['M2.75 4c0-.7.55-1.25 1.25-1.25h5.5c.7 0 1.25.55 1.25 1.25v3.5c0 .7-.55 1.25-1.25 1.25H5.5l-2.75 2Z', 'M12.5 6.5h.5c.7 0 1.25.55 1.25 1.25v5.5l-2.25-1.75H8c-.7 0-1.25-.55-1.25-1.25v-.5'] },
  megaphone: { label: 'Announcement', paths: ['M2.75 6.5v3c0 .4.35.75.75.75h1.75l6 3V2.75l-6 3H3.5c-.4 0-.75.35-.75.75Z', 'M5.25 10.25 6 13.25h1.5l-.6-2.5', 'M13.25 6.5v3'] },
  // Identity
  fingerprint: { label: 'Identity', paths: ['M3 11.5V8a5 5 0 0 1 10 0v1.25', 'M5.5 13.25V8a2.5 2.5 0 0 1 5 0v2.5c0 1-.2 1.95-.6 2.75', 'M8 8v2.75c0 1-.2 1.9-.55 2.6', 'M13 11.75v.5'] },
  // Architecture
  layers: { label: 'Layers', paths: ['M8 2.5 13.25 5.25 8 8 2.75 5.25Z', 'm2.75 8 5.25 2.75L13.25 8', 'm2.75 10.75 5.25 2.75 5.25-2.75'] },
  boxes: { label: 'Collection', paths: [rect(5.25, 2.25, 5.5, 5.5, 1), rect(2.25, 8.25, 5.5, 5.5, 1), rect(8.25, 8.25, 5.5, 5.5, 1)] },
  puzzle: { label: 'Component', paths: ['M3.25 5.25h2.5a1.5 1.5 0 1 1 3 0h2.5v2.5a1.5 1.5 0 1 1 0 3v2.5h-8Z'] },
  network: { label: 'Network', paths: [circle(8, 3.5, 1.5), circle(3.5, 12.25, 1.5), circle(12.5, 12.25, 1.5), 'M8 5v2.5M8 7.5 4.6 11.1M8 7.5l3.4 3.6'] },
  hierarchy: { label: 'Structure', paths: [rect(6, 2.25, 4, 3, 0.75), rect(2, 10.75, 4, 3, 0.75), rect(10, 10.75, 4, 3, 0.75), 'M8 5.25V8M4 10.75V8h8v2.75'] },
  // Technology
  code: { label: 'Code', paths: ['M5.5 5 2.5 8l3 3M10.5 5l3 3-3 3M9 3.5l-2 9'] },
  terminal: { label: 'Command line', paths: [rect(2.25, 3, 11.5, 10, 1.5), 'm5 6.5 2 1.75-2 1.75M8.5 10.5H11'] },
  database: { label: 'Data', paths: ['M2.75 4.5c0-1 2.35-1.75 5.25-1.75s5.25.75 5.25 1.75S10.9 6.25 8 6.25 2.75 5.5 2.75 4.5Z', 'M2.75 4.5v7c0 1 2.35 1.75 5.25 1.75s5.25-.75 5.25-1.75v-7', 'M2.75 8c0 1 2.35 1.75 5.25 1.75S13.25 9 13.25 8'] },
  server: { label: 'Server', paths: [rect(2.25, 2.75, 11.5, 4.5, 1.25), rect(2.25, 8.75, 11.5, 4.5, 1.25), 'M4.75 5v.01M4.75 11v.01'] },
  cpu: { label: 'Chip', paths: [rect(4, 4, 8, 8, 1.25), rect(6.25, 6.25, 3.5, 3.5, 0.5), 'M6.5 2v2M9.5 2v2M6.5 12v2M9.5 12v2M2 6.5h2M2 9.5h2M12 6.5h2M12 9.5h2'] },
  cloud: { label: 'Cloud', paths: ['M4.75 12.25a2.75 2.75 0 0 1-.4-5.47 3.75 3.75 0 0 1 7.3-.53 3 3 0 0 1-.4 6Z'] },
  plug: { label: 'Integration', paths: ['M5.75 2.25v3M10.25 2.25v3', 'M3.75 5.25h8.5v2.5a4.25 4.25 0 0 1-8.5 0Z', 'M8 12v1.75'] },
  link: { label: 'Link', paths: ['M7 9a2.5 2.5 0 0 0 3.55.05l2-2a2.5 2.5 0 0 0-3.55-3.55l-.75.75', 'M9 7a2.5 2.5 0 0 0-3.55-.05l-2 2a2.5 2.5 0 0 0 3.55 3.55l.75-.75'] },
  // Organisation
  briefcase: { label: 'Work', paths: [rect(2.25, 5, 11.5, 8, 1.5), 'M5.75 5V3.75c0-.55.45-1 1-1h2.5c.55 0 1 .45 1 1V5', 'M2.25 8.75h11.5'] },
  clipboard: { label: 'Checklist', paths: [rect(3.25, 3.25, 9.5, 10.5, 1.5), rect(5.75, 2, 4.5, 2.5, 0.75), 'm5.75 9 1.5 1.5 3-3'] },
  shield: { label: 'Security', paths: ['M8 2.25 3 4.25v3.5c0 3 2.1 5 5 6 2.9-1 5-3 5-6v-3.5Z'] },
  scale: { label: 'Policy', paths: ['M8 2.75v10.5M5 13.25h6M3.25 4.75h9.5', 'M3.25 4.75 1.75 8.5a1.6 1.6 0 0 0 3 0Z', 'M12.75 4.75l-1.5 3.75a1.6 1.6 0 0 0 3 0Z'] },
} as const satisfies Record<DefinitionIcon, { label: string; paths: readonly string[] }>

/**
 * More words people may search the icons by, beyond each one's name (and its identifier). Only for
 * finding one: never shown, never stored.
 */
const ICON_WORDS: Partial<Record<DefinitionIcon, string>> = {
  definition: 'model shape schema',
  person: 'user contact customer employee people',
  group: 'team people members users',
  building: 'company business office organization',
  receipt: 'invoice bill',
  document: 'file page paper',
  folder: 'files directory',
  box: 'package parcel shipment',
  cart: 'order shopping basket',
  tag: 'product label price',
  card: 'payment credit',
  money: 'cash price cost budget',
  calendar: 'date day event schedule',
  clock: 'time hour',
  mail: 'email message letter',
  phone: 'mobile call',
  pin: 'place location address',
  globe: 'world web international',
  truck: 'delivery shipping transport',
  star: 'favourite favorite',
  heart: 'care love health',
  flag: 'milestone goal',
  key: 'access password secret',
  chart: 'report analytics statistics',
  book: 'knowledge reading guide library documentation',
  lightbulb: 'idea insight',
  brain: 'thinking mind intelligence ai',
  graduation: 'learning education training course',
  quote: 'meaning saying citation',
  bookmark: 'saved reference',
  sparkles: 'magic ai new highlight',
  compass: 'direction navigation strategy vision',
  target: 'goal objective',
  map: 'journey route plan',
  signpost: 'direction way guidance',
  'message-circle': 'conversation chat comment talk',
  messages: 'discussion chat conversation',
  megaphone: 'announcement news marketing',
  fingerprint: 'identity unique',
  layers: 'stack levels architecture',
  boxes: 'collection modules inventory',
  puzzle: 'component piece module plugin',
  network: 'connections graph system',
  hierarchy: 'structure organization chart tree',
  code: 'development software programming',
  terminal: 'command line console',
  database: 'data storage records',
  server: 'infrastructure hosting',
  cpu: 'chip hardware technology processor',
  cloud: 'hosting online',
  plug: 'integration connector api',
  link: 'url reference relation',
  briefcase: 'work job business',
  clipboard: 'checklist task todo',
  shield: 'security protection privacy safety',
  scale: 'policy law balance rules compliance legal',
}

/**
 * The icons that match what someone typed, in the order they're offered: every word typed begins one of
 * the icon's words (so "ai" finds the brain, not the mail). Nothing typed: all of them.
 */
export function findIcons(query: string): DefinitionIcon[] {
  const words = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  const all = Object.keys(ICONS) as DefinitionIcon[]
  if (!words.length) return all
  return all.filter((icon) => {
    const known = `${icon} ${ICONS[icon].label} ${ICON_WORDS[icon] ?? ''}`.toLowerCase().split(/[^a-z0-9]+/)
    return words.every((word) => known.some((each) => each.startsWith(word)))
  })
}
