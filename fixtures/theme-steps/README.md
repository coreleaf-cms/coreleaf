# Theme steps

The steps of the theme handbook that add to the `blank` starter's theme
(`starters/blank/themes/starter`), each with only the files it adds or changes:

- `island/`: the `copy-link` island ("An island", in "Your first theme").
- `setting/`: the `footer_note` setting ("Settings and the site's identity").

A JSON file is merged into the theme's file of the same path, key by key; any
other file is added, or replaces the theme's. A test applies each step to the
starter's theme, checks it as an upload and renders it, so a guide that reads
these files cannot drift from a theme that works.
