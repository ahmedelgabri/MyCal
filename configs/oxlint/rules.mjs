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

/**
 * A rule that forbids every node of one type.
 *
 * @param {string} type
 * @param {string} message
 */
const forbid = (type, message) => ({
  meta: { type: 'suggestion', docs: { description: message }, schema: [] },
  /** @param {Context} context */
  create: (context) => ({
    /** @param {Node} node */
    [type]: (node) => {
      context.report({ node, message })
    },
  }),
})

/** One form for a branch on a kind: a `Match` table, whose `…Exhaustive` end makes a missing case a type error. */
const noSwitch = forbid(
  'SwitchStatement',
  'No `switch`: use a `Match` table from `effect` (`Match.tagsExhaustive`, `Match.discriminatorsExhaustive`, or `Match.when` with `Match.exhaustive`).',
)

/** The app writes failures with Effect, so that each one has a type and a caller that must place it. */
const noTry = forbid('TryStatement', 'No `try`: use `Effect.try`, or `Effect.tryPromise` for a Promise.')

/**
 * A node of the calls the Effect rules read. oxlint gives each node its `parent`.
 *
 * @typedef {{
 *   type: string,
 *   name?: string,
 *   value?: unknown,
 *   parent?: Ast | null,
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
      /** @type {Ast | null | undefined} */
      let at = node
      while (at && !givesName(at)) at = at.parent
      if (at) return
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
      while (at && !FUNCTIONS.has(at.type)) at = at.parent
      if (at && isWrappedPromise(at)) return
      context.report({
        node,
        message: 'No `await`: write an effect (`Effect.tryPromise` wraps a Promise, `yield*` waits for it).',
      })
    },
  }),
}

/**
 * A type node of the kind `typedFailure` reads.
 *
 * @typedef {{
 *   type: string,
 *   name?: string,
 *   left?: TypeAst,
 *   right?: TypeAst,
 *   typeName?: TypeAst,
 *   typeArguments?: { params: TypeAst[] },
 *   typeParameters?: { params: TypeAst[] },
 * }} TypeAst
 */

/**
 * The name of a type as written, such as `Effect.Effect` or `Effect.fn.Return`.
 *
 * @param {TypeAst | undefined} node
 * @returns {string}
 */
const typeNameText = (node) => {
  if (node?.type === 'Identifier') return node.name ?? ''
  if (node?.type === 'TSQualifiedName') return `${typeNameText(node.left)}.${typeNameText(node.right)}`
  return ''
}

/** The types whose second argument is what the effect fails with. */
const EFFECT_TYPES = new Set(['Effect.Effect', 'Effect.fn.Return'])
const UNTYPED = new Set(['TSUnknownKeyword', 'TSAnyKeyword'])

/** Effect gives each failure a type, so that a caller can tell them apart and a new one shows in the types. */
const typedFailure = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Forbid `unknown` or `any` as the failure type of an effect.' },
    schema: [],
  },
  /** @param {Context} context */
  create: (context) => ({
    /** @param {TypeAst} node */
    TSTypeReference(node) {
      if (!EFFECT_TYPES.has(typeNameText(node.typeName))) return
      const failure = (node.typeArguments ?? node.typeParameters)?.params[1]
      if (failure === undefined || !UNTYPED.has(failure.type)) return
      context.report({
        node,
        message:
          'Name what this effect fails with, such as `StoreFailed | BadAnswer`. A function that takes any effect takes its failure as a type parameter.',
      })
    },
  }),
}

/**
 * Whether `node` is an object literal with a `log` property.
 *
 * @param {Ast & { properties?: (Ast & { key?: Ast })[] }} node
 */
const hasLog = (node) =>
  node.type === 'ObjectExpression' && (node.properties ?? []).some((prop) => prop.key?.name === 'log')

/** A failure that is let go still says so in problems.log, unless a comment says why it need not. */
const loggedIgnore = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Require a `log` option on `Effect.ignore` and `Effect.ignoreCause`, and `orElseLogged` in place of `Effect.orElseSucceed`.',
    },
    schema: [],
  },
  /** @param {Context} context */
  create: (context) => ({
    /** @param {Ast} node */
    MemberExpression(node) {
      if (node.object?.name !== 'Effect') return
      const name = node.property?.name
      if (name === 'orElseSucceed') {
        context.report({
          node,
          message:
            'Say what was let go: `orElseLogged(message, fallback)` from settle.ts puts it in problems.log. Where the failure is expected, disable this rule with the reason.',
        })
        return
      }
      if (name !== 'ignore' && name !== 'ignoreCause') return
      const call = node.parent?.type === 'CallExpression' && node.parent.callee === node ? node.parent : undefined
      if ((call?.arguments ?? []).some(hasLog)) return
      context.report({
        node,
        message: `Say what was let go: \`Effect.${name}({ log: 'Warn' })\` puts it in problems.log. Where nothing should be logged, disable this rule with the reason.`,
      })
    },
  }),
}

/**
 * A rule that forbids `object.property`, called or not.
 *
 * @param {string} object
 * @param {string} property
 * @param {string} message
 */
const forbidMember = (object, property, message) => ({
  meta: { type: 'suggestion', docs: { description: message }, schema: [] },
  /** @param {Context} context */
  create: (context) => ({
    /** @param {Ast} node */
    MemberExpression(node) {
      if (node.object?.name === object && node.property?.name === property) context.report({ node, message })
    },
  }),
})

/** `Effect.promise` turns a rejection into a defect: a failure with no type, that no caller has to place. */
const noEffectPromise = forbidMember(
  'Effect',
  'promise',
  'Use `Effect.tryPromise`: a Promise that rejects then fails with a type. For one that cannot reject, disable this rule with the reason.',
)

/** JSON that `JSON.parse` reads is cast to a type that nothing checked. */
const noJsonParse = forbidMember(
  'JSON',
  'parse',
  'Decode JSON with a schema: `Schema.decodeUnknownEffect(Schema.fromJsonString(schema))`, or `Option` in place of `Effect`.',
)

/** The main process reads the time from Effect's `Clock`, so that a test moves it with `TestClock`. */
const clockTime = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Forbid `new Date()` with no argument and `Date.now`: read the time from `Clock`.' },
    schema: [],
  },
  /** @param {Context} context */
  create: (context) => ({
    /** @param {Ast} node */
    NewExpression(node) {
      if (node.callee?.name !== 'Date' || (node.arguments ?? []).length > 0) return
      context.report({
        node,
        message: 'Read the time with `Clock.currentTimeMillis`, then make the date: `new Date(ms)`.',
      })
    },
    /** @param {Ast} node */
    MemberExpression(node) {
      if (node.object?.name === 'Date' && node.property?.name === 'now')
        context.report({ node, message: 'Read the time with `Clock.currentTimeMillis`.' })
    },
  }),
}

export default {
  meta: { name: 'mycal' },
  rules: {
    'clock-time': clockTime,
    'effect-name': effectName,
    'logged-ignore': loggedIgnore,
    'named-effect': namedEffect,
    'no-await': noAwait,
    'no-effect-promise': noEffectPromise,
    'no-else-if': noElseIf,
    'no-json-parse': noJsonParse,
    'no-orphan-doc': noOrphanDoc,
    'no-switch': noSwitch,
    'no-try': noTry,
    'typed-failure': typedFailure,
  },
}
