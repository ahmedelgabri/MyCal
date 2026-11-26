/* The options of a List, apart from it so that plain modules can build them. */

export interface ListOption<Value extends string> {
  value: Value
  label: string
  /** Fainter text after the label, such as the account of a calendar. */
  hint?: string
  /** A calendar's color, shown as a dot. */
  color?: string
  /** Options that follow each other with the same group ID are shown under its name. */
  group?: ListGroup
}

export interface ListGroup {
  id: string
  name: string
  /** Fainter text at the end of its name, such as where an account is from. */
  detail?: string
}
