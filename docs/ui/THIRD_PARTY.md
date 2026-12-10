# Third-party UI snippets

Pattern reference for this redesign: [shadcn-admin](https://github.com/satnaing/shadcn-admin) (MIT licence),
consulted read-only for layout ideas — sidebar/header structure, page-header conventions, table/toolbar
shape, card spacing. No shadcn/ui, Radix, TanStack Router or Clerk was added, and no file or code snippet
from that repository was copied into this one at any point across chunks 1A–1C.

This repo's existing primitives (`apps/web/src/components/ui/*`, built before this redesign) already cover
the same ground — `AppShell`/`PortalLayout`/`Navbar` for the shell, `Card`/`CardHeader`/`PageHeader`/
`StatCard`/`DataTable` for layout — so the redesign restyled them onto shared design tokens
(`docs/ui/DESIGN_TOKENS.md`) rather than reimplementing shadcn-admin's version of the same ideas.

If a later chunk ever does copy a concrete snippet (markup shape, a specific CSS trick), record it here:
what was copied, from where, and the MIT notice. Nothing has been, so there is nothing to list yet.
