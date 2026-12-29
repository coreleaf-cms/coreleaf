---
title: Theme handbook
description: Building a theme for CoreLeaf, in Liquid.
sidebar:
  order: 0
---

A theme is a folder of files: Liquid templates, a stylesheet, translations and a `theme.json`. Nothing in it runs on the server and the CMS builds nothing: it reads the files, checks them, and renders them with a fixed set of tags and filters ([ADR 0058](/coreleaf/architecture/)). Every value a template prints is escaped, unless the core itself made it safe HTML, such as an entry's rendered body.

- [Your first theme](/coreleaf/themes/first-theme/) builds a small theme step by step: its manifest, the layout, the template hierarchy, a data block, translations and an island.
- [Developing a theme locally](/coreleaf/themes/local-development/) lists it in `cms.config.ts` and sees each change at the next request.
- [Settings and the site's identity](/coreleaf/themes/settings/) declares what an admin changes without touching a template, and reads the site's logo and social links.
- [Packing and uploading your theme](/coreleaf/themes/packing/) says what goes in the zip and how the admin installs, updates and rolls it back.
- [Using Tailwind or another CSS tool](/coreleaf/themes/tailwind/) builds the stylesheet on your machine and ships only what the tool wrote.
- [Theme data](/coreleaf/reference/theme-data/) is the reference of every variable a template reads.

The base theme in `themes/base` is the complete reference: every level of the hierarchy, menus, fields and listings with their filters.
