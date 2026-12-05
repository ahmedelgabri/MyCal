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

/** One form for a branch on a kind: a `Match` table, whose `…Exhaustive` end makes a missing case a type error. */
const noSwitch = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Forbid `switch`: branch on a kind with a `Match` table from `effect`.' },
    schema: [],
  },
  /** @param {Context} context */
  create: (context) => ({
    /** @param {Node} node */
    SwitchStatement(node) {
      context.report({
        node,
        message:
          'No `switch`: use a `Match` table from `effect` (`Match.tagsExhaustive`, `Match.discriminatorsExhaustive`, or `Match.when` with `Match.exhaustive`).',
      })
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

/**
 * A node of the calls the Effect rules read. oxlint gives each node its `parent`.
 *
 * @typedef {{
 *   type: string,
 *   name?: string,
 *   value?: unknown,
 *   parent?: Ast,
 *   callee?: Ast,
 *   object?: Ast,
 *   property?: Ast,
 *   arguments?: Ast[],
 *   quasis?: { value: { cooked: string } }[],
 * }} Ast
 */

/**
 * Whether `node` is the call `Effect.<method>(…)`.
 *
 * @param {Ast | undefined} node
 * @param {string} method
 */
const isEffectCall = (node, method) =>
  node?.type === 'CallExpression' &&
  node.callee?.type === 'MemberExpression' &&
  node.callee.object?.name === 'Effect' &&
  node.callee.property?.name === method

const NAME = /^[a-z][A-Za-z]*\.[\w.<>-]+$/u

/**
 * A name given as a string, or as a template with each `${…}` as `x`; none for any other expression.
 *
 * @param {Ast | undefined} node
 */
function nameText(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node?.type === 'TemplateLiteral') return (node.quasis ?? []).map((part) => part.value.cooked).join('x')
  return null
}

/** `problems.log` lists the names a failure came through, so each one says its area and what it does. */
const effectName = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Require `area.name` as the name in `Effect.fn` and `Effect.withSpan`.' },
    schema: [],
  },
  /** @param {Context} context */
  create: (context) => ({
    /** @param {Ast} node */
    CallExpression(node) {
      if (!isEffectCall(node, 'fn') && !isEffectCall(node, 'withSpan')) return
      const name = nameText(node.arguments?.[0])
      if (name !== null && NAME.test(name)) return
      context.report({ node, message: 'Name the effect as `area.name`, such as `engine.verify`.' })
    },
  }),
}

/**
 * Whether `node` gives what is inside it a name: `x.pipe(…, Effect.withSpan(…))`, or `Effect.fn('name')(…)`.
 *
 * @param {Ast} node
 */
const givesName = (node) =>
  node.type === 'CallExpression' &&
  (isEffectCall(node.callee, 'fn') ||
    (node.callee?.property?.name === 'pipe' && (node.arguments ?? []).some((arg) => isEffectCall(arg, 'withSpan'))))

/** In the main process a failure is found by the names it came through, so no generator runs without one. */
const namedEffect = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Require a name around each `Effect.gen`: `Effect.fn`, or `withSpan` in a pipe.' },
    schema: [],
  },
  /** @param {Context} context */
  create: (context) => ({
    /** @param {Ast} node */
    CallExpression(node) {
      if (!isEffectCall(node, 'gen')) return
      /** @type {Ast | undefined} */
      let at = node
      while (at !== undefined && !givesName(at)) at = at.parent
      if (at !== undefined) return
      context.report({
        node,
        message:
          "Give this effect a name: `Effect.fn('area.name')(function* …)`, or `.pipe(Effect.withSpan('area.name'))`.",
      })
    },
  }),
}

/**
 * Whether `node` is a function that `Effect.tryPromise` or `Effect.promise` runs: its argument, or the
 * `try` of its argument.
 *
 * @param {Ast} node
 */
function isWrappedPromise(node) {
  const holder = node.parent?.type === 'Property' ? node.parent.parent?.parent : node.parent
  return isEffectCall(holder, 'tryPromise') || isEffectCall(holder, 'promise')
}

const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'])

/**
 * Async work is an effect, so that it has a typed failure and can be interrupted. A function that only
 * hands a Promise over is `async` with no `await` (typescript/promise-function-async asks for the word).
 */
const noAwait = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Forbid `await`, except in the function `Effect.tryPromise` or `Effect.promise` runs.' },
    schema: [],
  },
  /** @param {Context} context */
  create: (context) => ({
    /** @param {Ast} node */
    AwaitExpression(node) {
      let at = node.parent
      while (at !== undefined && !FUNCTIONS.has(at.type)) at = at.parent
      if (at !== undefined && isWrappedPromise(at)) return
      context.report({
        node,
        message: 'No `await`: write an effect (`Effect.tryPromise` wraps a Promise, `yield*` waits for it).',
      })
    },
  }),
}

export default {
  meta: { name: 'mycal' },
  rules: {
    'effect-name': effectName,
    'named-effect': namedEffect,
    'no-await': noAwait,
    'no-else-if': noElseIf,
    'no-orphan-doc': noOrphanDoc,
    'no-switch': noSwitch,
    'no-try': noTry,
  },
}
