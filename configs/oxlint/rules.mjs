/**
 * MyCal's own lint rules, as an oxlint JS plugin: what oxlint has no built-in rule for.
 * `.oxlintrc.json` loads it as `mycal`.
 *
 * @typedef {{ type: string, alternate?: Node | null }} Node
 * @typedef {{ type: string, value: string, range: [number, number], loc: unknown }} Comment
 * @typedef {{ text: string, getAllComments: () => Comment[] }} SourceCode
 * @typedef {{ sourceCode: SourceCode, report: (problem: { node?: Node, loc?: unknown, message: string }) => void }} Context
 */
const noElseIf = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Forbid `else if`: branch with a guard and an early return, or with a Match table.' },
    schema: [],
  },
  /** @param {Context} context */
  create: (context) => ({
    /** @param {Node} node */
    IfStatement(node) {
      const { alternate } = node
      if (alternate?.type !== 'IfStatement') return
      context.report({
        node: alternate,
        message: 'No `else if`: use a guard with an early return, or a Match table for a kind.',
      })
    },
  }),
}

/** @param {Comment} comment */
const isDoc = (comment) => comment.type === 'Block' && comment.value.startsWith('*')

/** A doc comment describes what follows it. One with another right under it describes nothing: its code moved away. */
const noOrphanDoc = {
  meta: {
    type: 'problem',
    docs: { description: 'Forbid a doc comment directly above another doc comment.' },
    schema: [],
  },
  /** @param {Context} context */
  create: (context) => ({
    Program() {
      const { sourceCode } = context
      const docs = sourceCode.getAllComments().filter(isDoc)
      for (const [index, comment] of docs.entries()) {
        const next = docs[index + 1]
        const between = next === undefined ? 'x' : sourceCode.text.slice(comment.range[1], next.range[0])
        if (/^[ \t]*\n[ \t]*$/u.test(between)) {
          context.report({
            loc: comment.loc,
            message: 'This doc comment has another one right under it. Move it to what it describes, or merge the two.',
          })
        }
      }
    },
  }),
}

/** The app writes failures with Effect, so that each one has a type and a caller that must place it. */
const noTry = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Forbid `try`: use `Effect.try`, or `Effect.tryPromise` for a Promise.' },
    schema: [],
  },
  /** @param {Context} context */
  create: (context) => ({
    /** @param {Node} node */
    TryStatement(node) {
      context.report({ node, message: 'No `try`: use `Effect.try`, or `Effect.tryPromise` for a Promise.' })
    },
  }),
}

export default {
  meta: { name: 'mycal' },
  rules: { 'no-else-if': noElseIf, 'no-orphan-doc': noOrphanDoc, 'no-try': noTry },
}
