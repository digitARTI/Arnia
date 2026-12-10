---
version: 1
slug: "src-renderer-src-app-tsx"
primary_target: "src/renderer/src/App.tsx"
related_targets: []
---

# Surface brief: Arnia editor (src/renderer)

Scope: the whole editor window (five zones, Diagram, dialogs) in two interface templates: "visual" and "essential". Mode: operate. Audience: screen reader users, sighted non-technical people, people with low vision and sighted helpers (PRODUCT.md). Job: build, run and trust an AI agent. Constraints: fast startup, strict CSP, all assets local, WCAG 2.2 AA, reduced motion, forced colors, 200% zoom.

## Direction contract

THESIS: Arnia is a hive frame held up to the light: every module is a cell, and the agent's work visibly fills cells with honey as it passes. It refuses the category default of a dark dotted node canvas with neon wires.

OWN-WORLD: Painted-hive green shell (#1F3B2D), whitewashed sage ground (#EDF1EA) by day and inside-the-hive brown (#17140F) by night, honey amber (#D98E04) only for running, selection and the primary action, propolis brown text, and a six-colour pollen palette that names each module type. Hexagonal cell glyph at every scale; pine-frame border around the Diagram; stamped states in the Log.

STORY: A person sees where everything is in one glance (library, structure, properties, problems, log), adds cells, watches a run travel cell to cell with a plain-language caption, and reads in the Log what was done, stamped, with nothing ever vanishing.

FIRST VIEWPORT: Green header with mark, project name, command button, template switch and the honey Run button at the right. Left column: Library over Structure. Centre: the Telaino stage, frame tilted in depth with cells and a caption strip. Right: Properties. Bottom row: Log under the stage, Problems under Properties.

FORM: assigned direction, list position 4 of 7 (hive frame); seed:1cb37a3109f44492.

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

Signature interaction: during a run the active cell glows backlit amber and a bee travels the connection to the next cell; finished cells are capped with wax; failed or stopped cells keep an open red-brown rim. Motion grammar: 160-240 ms ease-out for state, one orchestrated travel per run step, pointer parallax on the frame only, all disabled by reduced motion and in the essential template.

Raises: nothing disappears (ticket wallet); Structure is the index of the frame (star atlas); one pollen colour and a one-line character per module type (character catalog); the same cell glyph at every scale (bitmap specimen); cells never move between states (botanical folio); template switch is one continuous transition (variable font).
