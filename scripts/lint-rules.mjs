/**
 * MyCal's own lint rules, as an oxlint JS plugin: what oxlint has no built-in rule for.
 * `.oxlintrc.json` loads it as `mycal`.
 *
 * @typedef {{ type: string, alternate?: Node | null }} Node
 * @typedef {{ report: (problem: { node: Node, message: string }) => void }} Context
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

export default { meta: { name: 'mycal' }, rules: { 'no-else-if': noElseIf } }
