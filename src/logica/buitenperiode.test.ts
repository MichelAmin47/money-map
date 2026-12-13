import { describe, expect, it } from "vitest";
import { formatDagMaand } from "./datum";
import { berekenOverzicht, uitgavenVanaf, type Periode, type Uitgave } from "./overzicht";
import { weekblokken, weekIndexVoorDatum } from "./weken";

const MAANDAG = 1;

const periode: Periode = {
  id: "p1",
  startdatum: "2026-11-13",
  // Ingekort: het salaris kwam op 14 december.
  einddatum: "2026-12-13",
  salaris: 300000,
  verdeling: { vast: 62, persoonlijk: 25, extra: 13 },
  weekStartDag: MAANDAG,
  startsaldo: 0,
};

const uitgave = (id: string, datum: string, bedrag: number, pot: Uitgave["pot"] = "vast"): Uitgave => ({
  id,
  periodeId: "p1",
  datum,
  bedrag,
  omschrijving: `Winkel ${id}`,
  pot,
  aangemaaktOp: `2026-11-13T10:00:0${id.length}Z`,
});

describe("uitgaven buiten de periode", () => {
  it("een datum na de einddatum telt in het laatste blok, een datum ervóór in het eerste", () => {
    const b = weekblokken(periode.startdatum, periode.einddatum, MAANDAG);
    expect(b.at(-1)).toMatchObject({ start: "2026-12-07", eind: "2026-12-13" });
    expect(weekIndexVoorDatum(b, "2026-12-14")).toBe(b.length - 1);
    expect(weekIndexVoorDatum(b, "2027-01-20")).toBe(b.length - 1);
    expect(weekIndexVoorDatum(b, "2026-11-12")).toBe(0);
    expect(weekIndexVoorDatum(b, "2026-10-01")).toBe(0);
  });

  it("berekenOverzicht zet ze in de eerste en laatste week, en ze tellen mee", () => {
    const uitgaven = [
      uitgave("a", "2026-12-14", 1000),
      uitgave("b", "2026-12-14", 2000, "persoonlijk"),
      uitgave("c", "2026-11-10", 500),
      uitgave("d", "2026-11-20", 100),
    ];
    const o = berekenOverzicht(periode, [], uitgaven, { vandaag: "2026-12-14", afgesloten: true });
    const laatste = o.weken.at(-1)!;
    expect(laatste.uitgaven.map((u) => u.id)).toEqual(["a", "b"]);
    expect(laatste.vast.uitgegeven).toBe(1000);
    expect(laatste.persoonlijk.uitgegeven).toBe(2000);
    expect(o.weken[0]!.uitgaven.map((u) => u.id)).toEqual(["c", "d"]);
    // Geen uitgave raakt buiten beeld.
    expect(o.weken.flatMap((w) => w.uitgaven)).toHaveLength(uitgaven.length);
    expect(o.saldo.uitgaven).toBe(3600);
  });

  it("uitgavenVanaf geeft de uitgaven op of na een datum, op datum gesorteerd", () => {
    const lijst = [
      uitgave("b", "2026-12-15", 1),
      uitgave("a", "2026-12-14", 1),
      uitgave("c", "2026-12-13", 1),
    ];
    expect(uitgavenVanaf(lijst, "2026-12-14").map((u) => u.id)).toEqual(["a", "b"]);
    expect(uitgavenVanaf(lijst, "2026-12-16")).toEqual([]);
  });

  it("formatDagMaand schrijft de maand voluit", () => {
    expect(formatDagMaand("2026-12-13")).toBe("13 december");
    expect(formatDagMaand("2027-03-01")).toBe("1 maart");
  });
});
