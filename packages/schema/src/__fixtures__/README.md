# Content fixtures

Pages expressed in the content document and the collection contract. Each one follows the structure of a common kind of page (an agency's landing, a long post, a shop, a festival's Gutenberg page); their texts, names, addresses and links are invented. They are test data only: the build excludes this folder. Other packages' tests import them from `@coreleaf/schema/fixtures`, an export with only the `development` condition.

| Fixture                  | Kind of page                    | What it exercises                                                           |
| ------------------------ | ------------------------------- | --------------------------------------------------------------------------- |
| `landing-home.ts`        | An agency's home page           | Landing composed of sections: hero carousel, media + text, cards, logos     |
| `blog-post.ts`           | A long blog post                | Long rich text: linked headings with anchors, nested lists, linked images   |
| `shop-contact.ts`        | A shop's contact page           | Simple page with a form block and a map embed                               |
| `shop-products.ts`       | A simple and a variable product | Structured fields (exact price, stock, gallery, variants) next to rich text |
| `event-hotels.ts`        | A festival's page in Gutenberg  | Gutenberg layout: groups, columns, buttons, aligned text, theme blocks      |
| `synthetic-rich-text.ts` | Synthetic                       | YouTube embed, code block, ordered list, quote with citation, captions      |

Media are referenced by placeholder IDs.
