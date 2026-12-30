import daytime from '../assets/illustrations/nova-daytime.webp'
import evening from '../assets/illustrations/nova-evening.webp'
import morning from '../assets/illustrations/nova-morning.webp'
import night from '../assets/illustrations/nova-night.webp'
import { type TimeOfDay, timeOfDay } from './greeting'

export interface NovaPose { src: string; width: number; height: number }

// Every drawing is 640 px wide with her feet 12 px above its bottom edge, so whatever its height, she stands
// on the same line when it's placed by its bottom.
const POSES: Record<TimeOfDay, NovaPose> = {
  morning: { src: morning, width: 640, height: 320 }, // stretching
  afternoon: { src: daytime, width: 640, height: 385 }, // sitting, curious
  evening: { src: evening, width: 640, height: 320 }, // resting, awake
  night: { src: night, width: 640, height: 320 }, // asleep
}

/** Nova, the dog on Home, as she is at a local hour (0-23): the same parts of the day as the greeting. */
export const novaAt = (hour: number): NovaPose => POSES[timeOfDay(hour)]
