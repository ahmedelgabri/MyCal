/**
 * Fails on a member of an interface that nothing uses: knip checks exports, not members.
 *
 * Checked: a member that is called or run (a method, a function, an Effect), in `src`, outside tests
 * and stories. It counts as used when its name stands anywhere in that code other than where a member
 * is declared or given a value. By name, so it never reports a member that is used; it can miss one
 * that shares its name with something else.
 *
 * A script and not a lint rule: oxlint's rules see one file at a time and cannot count uses. It reads
 * the code with TypeScript's API, which is unstable in TypeScript 7.
 */
import path from 'node:path'

import type { Node, TypeElement } from 'typescript/unstable/ast'
import {
  isFunctionTypeNode,
  isIdentifier,
  isInterfaceDeclaration,
  isMethodDeclaration,
  isMethodSignatureDeclaration,
  isNoSubstitutionTemplateLiteral,
  isPropertyAssignment,
  isPropertySignatureDeclaration,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isTypeReferenceNode,
  isVariableDeclaration,
} from 'typescript/unstable/ast/is'
import { API } from 'typescript/unstable/sync'

const root = path.resolve(import.meta.dirname, '..')
const config = path.join(root, 'tsconfig.json')
const api = new API({ cwd: root })
const program = api.updateSnapshot({ openProjects: [config] }).getProject(config)?.program

/** Where a name declares a member or gives it a value: not a use of it. */
const gives = (node: Node): boolean => {
  const { parent } = node
  const named =
    isPropertySignatureDeclaration(parent) ||
    isMethodSignatureDeclaration(parent) ||
    isPropertyAssignment(parent) ||
    isShorthandPropertyAssignment(parent) ||
    isMethodDeclaration(parent) ||
    isVariableDeclaration(parent)
  return named && parent.name === node
}

/** Something to call or to run. A field of plain data may be read as a whole, where no code names it. */
const isCalled = (member: TypeElement): boolean => {
  if (isMethodSignatureDeclaration(member)) return true
  const type = isPropertySignatureDeclaration(member) ? member.type : undefined
  if (type === undefined) return false
  return isFunctionTypeNode(type) || (isTypeReferenceNode(type) && type.typeName.getText().endsWith('Effect'))
}

const calledName = (member: TypeElement): string | undefined => {
  const signature = isPropertySignatureDeclaration(member) || isMethodSignatureDeclaration(member)
  return signature && isIdentifier(member.name) && isCalled(member) ? member.name.text : undefined
}

const used = new Set<string>()
const members: { file: string; of: string; name: string }[] = []

const visit = (node: Node, file: string): void => {
  const names = isIdentifier(node) || isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)
  if (names && !gives(node)) used.add(node.text)
  if (isInterfaceDeclaration(node)) {
    const called = node.members.flatMap((member) => {
      const name = calledName(member)
      return name === undefined ? [] : [name]
    })
    members.push(...called.map((name) => ({ file, of: node.name.text, name })))
  }
  node.forEachChild((child) => {
    visit(child, file)
  })
}

const ours = (program?.getSourceFileNames() ?? []).filter(
  (name) => name.startsWith(path.join(root, 'src')) && !/\.(?:test|stories)\.tsx?$/u.test(name),
)
for (const name of ours) {
  const file = program?.getSourceFile(name)
  if (file) visit(file, path.relative(root, name))
}
api.close()

const unused = members.filter(({ name }) => !used.has(name))
if (ours.length === 0 || unused.length > 0) {
  const lines = unused.map(({ file, of, name }) => `  ${file}: ${of}.${name}`)
  process.stderr.write(
    ours.length === 0
      ? 'unused-members: found no source files to check.\n'
      : `Members of an interface that nothing uses:\n${lines.join('\n')}\n`,
  )
  process.exitCode = 1
}
