# Field Notes

The blog starter's theme: a warm paper background, ink-dark text and one olive
accent, with Fraunces for headings and Instrument Sans for text, both served by
the theme (their licenses are in `fonts/`). It is yours: edit it, and CoreLeaf
never updates it.

- **Colors, spacing and fonts** are the tokens of `theme.json`; the stylesheet
  reads only them, so changing one changes every page.
- **The topic** above a title is a post's first category (`parts/topic.liquid`);
  the home page lists every category as a link (`parts/topics.liquid`).
- **Previous and next** at the end of a post are the posts just before and
  after it by date (`templates/single-posts.liquid`).
- **The About band** on the home page shows the page whose slug is `about` or
  `acerca-de`, the sample content's. Another slug, or no such page, and the band
  is not shown: change the slugs in the data block at the top of
  `templates/home.liquid`, or remove the band there.
- **The footer's note** is the theme's setting `footer_note`, in
  **Appearance**.
