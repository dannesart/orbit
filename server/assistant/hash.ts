import { createHash } from 'node:crypto'

/** How a protocol record's id (a code, token, grant or uid) is stored: never the value itself. */
export const hashId = (value: string) => createHash('sha256').update(value).digest('base64url')
