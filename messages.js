import { isAbsolute, normalize } from 'node:path'

export function workspaceKey(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) return ''
  const key = normalize(path)
  return process.platform === 'win32' ? key.toLowerCase() : key
}

export function textOf(message) {
  const content = message?.content
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content.filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text).join('\n').trim()
}
