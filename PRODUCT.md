# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Three groups use the same app, often side by side:

- People who use a screen reader (NVDA, JAWS, Narrator, VoiceOver, Grillo) and the keyboard only. For them Arnia must be fast, predictable and quiet.
- Sighted people who are not technical and have never built an AI agent. They need to understand, by looking, how work flows from one module to the next.
- People with low vision, and sighted colleagues, trainers or relatives who follow on screen what a screen reader user is doing.

The job: build an AI agent (from a template, from a plain-language description, or by connecting modules), try it, and trust what it will and will not do.

## Product Purpose

Arnia is a desktop app (Mac and Windows) for creating AI agents without writing code, designed first for people who are blind. Success means a non-technical person, with or without sight, builds and runs a working agent in minutes and knows what data leaves the computer.

## Positioning

The only agent builder whose primary interface is the screen reader and the keyboard. The visual interface is an equal citizen, not the original: every visual effect has a text equivalent, and the structure tree is the source of truth.

## Operating Context

Long working sessions at a desk, with a screen reader running, sometimes with screen magnification at 200% or Windows high contrast. Models run locally (Ollama, LM Studio) or through OpenAI-compatible services. Projects are `.arnia.json` files.

## Capabilities and Constraints

- Five zones (Module library, Structure, Properties, Problems, Log) plus an optional read-only Diagram; F6 moves between them; command palette; editable shortcuts; three announcement levels; Italian and English.
- Modules: Input, Model, Agent, Knowledge, MCP servers, conditions, loops, sub-projects, approval steps, Output. Run, step-by-step run, resume, test cases, conversation.
- Electron with contextIsolation and sandbox; strict CSP: no remote code, no remote fonts. Everything ships locally.
- Must start fast and stay light on older computers (user commitment).
- Two interface templates, switchable without restart: a visual experience (motion, depth, 3D) and an essential screen-reader experience (no motion).

## Brand Commitments

- Name: Arnia (Italian for beehive). Modules are like cells of a hive; the agent's work is like bees carrying pollen between them.
- Voice: warm, clear, brief, for non-technical people, never vague. Italian first, English equal.
- Fast startup is non-negotiable.

## Evidence on Hand

Example projects in `examples/` (assistente, agente-documenti, domande-in-serie, riassunto, solo-domande, traduzione). No testimonials, no metrics, no logos: do not invent any.

## Product Principles

1. The structure is the truth; pictures and motion explain it, they never replace it.
2. Every effect must help someone understand what is happening; decoration that does not explain is cut.
3. The person always knows what leaves the computer and what needs their approval.
4. Nothing moves that the person did not ask to move, unless it reports real work in progress.
5. One app, a 360-degree experience: the same agent feels complete whether heard, seen or magnified.

## Accessibility & Inclusion

WCAG 2.2 AA at minimum. Full keyboard operation; screen readers on Windows and Mac; `prefers-reduced-motion`; Windows forced colors; light and dark themes; text zoom to 200%. 3D scenes and parallax are `aria-hidden` with a text equivalent.
