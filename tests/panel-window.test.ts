// @vitest-environment node
// La seconda finestra, quella del pannello delle automazioni (docs/tappa-3-U.md, "Per i collegamenti", punto 1).
import {
  createPanelWindow,
  panelQuery,
  panelTargetOfNotice,
} from "../src/main/panel";

describe("panel:open", () => {
  it("l’indirizzo dice la scheda, l’automazione e l’esecuzione; valori sconosciuti aprono la prima scheda", () => {
    expect(
      panelQuery({ view: "history", automationId: "a", runId: "r" }),
    ).toEqual({ view: "panel", tab: "history", automation: "a", run: "r" });
    expect(panelQuery({ view: "pending" })).toEqual({
      view: "panel",
      tab: "pending",
    });
    expect(panelQuery({ view: "new" })).toEqual({ view: "panel", tab: "new" });
    expect(panelQuery({ view: "panel" })).toEqual({
      view: "panel",
      tab: "automations",
    });
    expect(panelQuery("qualcosa")).toEqual({
      view: "panel",
      tab: "automations",
    });
    expect(
      panelQuery({ view: "history", automationId: 3, runId: "x".repeat(500) }),
    ).toEqual({ view: "panel", tab: "history" });
  });

  it("le notifiche e l’icona: pannello → automazioni, in attesa → coda, cronologia con la voce", () => {
    expect(panelTargetOfNotice({ view: "panel" })).toEqual({
      view: "automations",
    });
    expect(panelTargetOfNotice({ view: "pending" })).toEqual({
      view: "pending",
    });
    expect(
      panelTargetOfNotice({ view: "history", automationId: "a", runId: "r" }),
    ).toEqual({ view: "history", automationId: "a", runId: "r" });
    expect(panelTargetOfNotice({ view: "window" })).toBeNull();
  });

  it("apre una finestra sola: se c’è già, la porta in primo piano e le manda panel:target", () => {
    const opened: Record<string, string>[] = [];
    const sent: unknown[] = [];
    let shown = 0;
    let destroyed = false;
    const win = {
      isDestroyed: () => destroyed,
      show: () => void shown++,
      send: (_c: string, t: unknown) => void sent.push(t),
    };
    const panel = createPanelWindow({
      create: (query) => (opened.push(query), win),
    });
    panel.open({ view: "pending" });
    expect(opened).toEqual([{ view: "panel", tab: "pending" }]);
    panel.open({ view: "history", runId: "r" });
    expect(opened).toHaveLength(1);
    expect(sent).toEqual([{ view: "history", runId: "r" }]);
    expect(shown).toBe(1);
    destroyed = true;
    panel.open({ view: "automations" });
    expect(opened).toHaveLength(2);
  });
});
