import type { Editor, Range } from '@tiptap/core'
import type { EditorState } from '@tiptap/pm/state'

/** Whether the cursor or selection is in a code block or inline code, where links and mentions are only text. */
export const inCode = (editor: Editor) => editor.isActive('codeBlock') || editor.isActive('code')

/** For a suggestion's `allow`: its trigger character is not in a code block or inline code. */
export const triggerOutsideCode = ({ state, range }: { state: EditorState, range: Range }) =>
  !state.doc.resolve(range.from).parent.type.spec.code
  && !state.doc.rangeHasMark(range.from, range.from + 1, state.schema.marks.code!)
