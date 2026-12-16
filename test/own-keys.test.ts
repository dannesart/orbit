// Names that are also names of every object's built-ins (__proto__, constructor, toString) are ordinary
// names to Orbit: refused where a name isn't Orbit's to accept, kept exactly where it is, never lost.
import { describe, expect, it } from 'vitest'
import { parseVersionFields } from '../server/utils/definitions'
import { build } from '../server/execution/evaluate'
import { TRANSFORM_V1_BEHAVIOUR } from '../server/execution/operations'
import { parseExampleConfig, valueOf } from '../shared/features/exampleData'

const BUILT_IN = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']
const DEFINITION = { id: '00000000-0000-4000-8000-000000000001', version: 1 }

describe('names shared with every object’s built-ins', () => {
  it('are not property types: refused with a reason, never an error', () => {
    for (const type of BUILT_IN) {
      const parsed = parseVersionFields([{ name: 'x', type }])
      expect(parsed, type).toHaveProperty('problems')
    }
  })

  it('are kept as an example’s own keys, exactly, never as its prototype', () => {
    const parsed = parseExampleConfig(JSON.parse('{"definition":' + JSON.stringify(DEFINITION) + ',"values":{"__proto__":"x","inner":{"__proto__":{"a":"b"}}}}'), 'Step 1')
    if (!('config' in parsed)) throw new Error(JSON.stringify(parsed))
    const values = parsed.config.values as Record<string, unknown>
    expect(Object.keys(values)).toEqual(['__proto__', 'inner'])
    expect(Object.getPrototypeOf(values)).toBe(Object.prototype)
    expect(Object.getOwnPropertyDescriptor(values, '__proto__')?.value).toBe('x')
    expect(Object.keys(values.inner as object)).toEqual(['__proto__'])
    expect(JSON.stringify(values)).toBe('{"__proto__":"x","inner":{"__proto__":{"a":"b"}}}')
  })

  it('are kept as a Value’s own keys when a Definition names them', () => {
    const data = valueOf([{ name: '__proto__', type: 'string' }, { name: 'constructor', type: 'number' }], JSON.parse('{"__proto__":"x","constructor":"7"}'), () => undefined)
    expect(Object.keys(data)).toEqual(['__proto__', 'constructor'])
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype)
    expect(JSON.stringify(data)).toBe('{"__proto__":"x","constructor":7}')
  })

  it('are kept as properties a Mapping builds', () => {
    const made = build([{ name: '__proto__', source: { kind: 'literal', value: 'x' } }, { name: 'toString', source: { kind: 'literal', value: 1 } }], {}, TRANSFORM_V1_BEHAVIOUR)
    expect(Object.keys(made)).toEqual(['__proto__', 'toString'])
    expect(Object.getPrototypeOf(made)).toBe(Object.prototype)
    expect(JSON.stringify(made)).toBe('{"__proto__":"x","toString":1}')
    expect(({} as Record<string, unknown>).x).toBeUndefined() // and nothing else changed
  })
})
