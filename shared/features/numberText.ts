// How Orbit reads a number someone typed: one rule, shared by everything that authors numbers as
// text (the Definition Preview's example and a Workflow's Example data). It restricts how a number
// may be *written*, never what a Number property holds: any finite number is still a number.
//
// Ordinary decimal notation only:
//   accepted   42, -7, 0, -0 (read as 0), 3.5, -0.25, 007 (read as 7)
//   refused    1e3 (scientific), 0x10 / 0b1 / 0o7 (other bases), Infinity, NaN, 1,5 and 1 000
//              (separators), +5 (an explicit plus: a positive number is written without a sign),
//              .5 and 5. (a decimal point needs a digit on both sides), and empty text.
// Surrounding whitespace (spaces, tabs, line breaks around the number, e.g. from pasting) is ignored
// when reading; whitespace inside it is refused. Text so long it can't be a finite number is refused.
// What's refused stays the text that was typed, exactly: it's never tidied, so validation can say
// it isn't a number.
const DECIMAL = /^-?\d+(?:\.\d+)?$/

/** The number this text is written as, in ordinary decimal notation, or null when it isn't one. */
export function numberFromText(text: string): number | null {
  const trimmed = text.trim()
  if (!DECIMAL.test(trimmed)) return null
  const value = Number(trimmed)
  if (!Number.isFinite(value)) return null
  return value === 0 ? 0 : value // never -0
}
