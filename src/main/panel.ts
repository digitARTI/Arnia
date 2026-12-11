// La seconda finestra: il pannello delle automazioni (decisione 11.1, docs/tappa-3-U.md "Per i collegamenti").
// Stesso preload e stessa pagina della finestra del progetto, con `?view=panel&tab=…`. Una sola: se è già aperta,
// la si porta in primo piano e le si manda `panel:target`.
import type { NoticeTarget } from "./notify";

export type PanelTab = "automations" | "history" | "pending" | "new";
export interface PanelTarget {
  view: PanelTab;
  automationId?: string;
  runId?: string;
}

const TABS: readonly string[] = ["automations", "history", "pending", "new"];
const code = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 200;

/** Un destino che arriva dall'interfaccia: si tiene solo ciò che si riconosce. */
export function readPanelTarget(value: unknown): PanelTarget {
  const v = (value ?? {}) as Record<string, unknown>;
  const view =
    typeof v.view === "string" && TABS.includes(v.view)
      ? (v.view as PanelTab)
      : "automations";
  if (view !== "history") return { view };
  return {
    view,
    ...(code(v.automationId) ? { automationId: v.automationId } : {}),
    ...(code(v.runId) ? { runId: v.runId } : {}),
  };
}

/** La query della pagina del pannello (src/renderer/src/panel/target.ts la legge). */
export function panelQuery(value: unknown): Record<string, string> {
  const target = readPanelTarget(value);
  return {
    view: "panel",
    tab: target.view,
    ...(target.automationId ? { automation: target.automationId } : {}),
    ...(target.runId ? { run: target.runId } : {}),
  };
}

/** Dove porta il clic su una notifica o su una voce dell'icona; null = la finestra del progetto. */
export function panelTargetOfNotice(target: NoticeTarget): PanelTarget | null {
  switch (target.view) {
    case "panel":
      return { view: "automations" };
    case "pending":
      return { view: "pending" };
    case "history":
      return readPanelTarget(target);
    default:
      return null;
  }
}

export interface PanelWindow {
  isDestroyed(): boolean;
  show(): void;
  send(channel: "panel:target", target: PanelTarget): void;
}

export function createPanelWindow(deps: {
  create(query: Record<string, string>): PanelWindow;
}) {
  let win: PanelWindow | null = null;
  return {
    open(value: unknown): void {
      const target = readPanelTarget(value);
      if (win && !win.isDestroyed()) {
        win.show();
        win.send("panel:target", target);
        return;
      }
      win = deps.create(panelQuery(target));
    },
  };
}
