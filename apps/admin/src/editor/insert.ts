import type { Editor, JSONContent } from "@tiptap/core";

/**
 * Inserts a block without ever replacing what is selected: on an empty line it
 * takes the line, otherwise it goes after the current block. With an image or
 * a video selected, `insertContent` would replace it.
 */
export function insertBlock(editor: Editor, node: JSONContent): void {
  const { selection } = editor.state;
  const { $to } = selection;
  const emptyLine =
    selection.empty && $to.parent.type.name === "paragraph" && $to.parent.content.size === 0;
  const chain = editor.chain().focus();
  if (emptyLine) chain.insertContent(node).run();
  else chain.insertContentAt($to.depth === 0 ? selection.to : $to.after(1), node).run();
}
