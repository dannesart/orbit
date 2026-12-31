// Rendering a Knowledge revision's Markdown, safely, the same way on the server and in the browser.
//
//   - No HTML from the text, ever: markdown-it with `html: false` escapes every tag and attribute, so
//     nothing written can add a script, a style, an event handler or an iframe.
//   - Links only to the web and email (http, https, mailto) and to places in the same document (#):
//     anything else (javascript:, data:, file:, vbscript:, protocol-relative //host) is never made a
//     link, and stays as the text that was written. Links open in a new tab, without a referrer.
//   - Nothing is fetched by reading: an image is shown as a link to it ("Image: its description"),
//     never loaded, so no external content arrives and no one is told the page was read.
//   - No automatic linking of bare addresses, no typographic rewriting: what's written is what's shown.
import MarkdownIt from 'markdown-it'

const SAFE_URL = /^(?:https?:|mailto:)/i

/** Whether `url` may be a link: the web, email, or a place in the same document. */
export function safeUrl(url: string): boolean {
  const u = url.trim()
  return u.startsWith('#') ? !u.startsWith('#/') : SAFE_URL.test(u)
}

const EXTERNAL = ' target="_blank" rel="noopener noreferrer nofollow" referrerpolicy="no-referrer"'

/** Knowledge's Markdown, as above: one to render with, or to build on (comparing revisions marks words in it). */
export function createKnowledgeMarkdown() {
  const md = new MarkdownIt('default', { html: false, linkify: false, typographer: false, breaks: false })
  md.validateLink = safeUrl
  const escape = md.utils.escapeHtml

  md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
    const href = String(tokens[idx]!.attrGet('href') ?? '')
    return href.startsWith('#') ? self.renderToken(tokens, idx, options) : `<a href="${escape(href)}"${EXTERNAL}>`
  }

  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx]!
    const src = String(token.attrGet('src') ?? '')
    const alt = self.renderInlineAsText(token.children ?? [], options, env).trim()
    const label = `Image: ${alt || src}`
    return `<a href="${escape(src)}"${EXTERNAL} class="knowledge-image-link">${escape(label)}</a>`
  }
  return md
}

const md = createKnowledgeMarkdown()

/** HTML for a revision's Markdown: safe to place in the page as it is. */
export function renderMarkdown(source: string): string {
  return md.render(source)
}
