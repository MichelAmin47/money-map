import { describe, expect, it } from "vitest";
import { dagVanWeek, formatMoment, plusDagen, plusMaand } from "./datum";
import { formatEuro, formatInvoer, naarCenten, parseBedrag } from "./geld";
import {
  berekenOverzicht,
  isSpaarOmschrijving,
  SNELKNOP_DAGEN,
  SPAAR_OMSCHRIJVING,
  topWinkels,
  type Periode,
  type RecenteUitgave,
  type Uitgave,
} from "./overzicht";
import {
  schuifDoor,
  som,
  STANDAARD_VERDELING,
  verdeelOverWeken,
  verdeelPotten,
  verdelingKlopt,
  weekpot,
  type Pot,
} from "./potten";
import { ImportFout, leesStartdata } from "./startdata";
import { bouwNieuwePeriode, termijnLabel, type PeriodeRegel, type VasteLast } from "./termijnen";
import { huidigeWeekIndex, weekblokken, weekIndexVoorDatum } from "./weken";

const ZATERDAG = 6;
const MAANDAG = 1;
const ZONDAG = 0;

describe("bedragen invoeren en tonen", () => {
  it("leest nl-NL-notatie met komma", () => {
    expect(parseBedrag("12,50")).toBe(1250);
    expect(parseBedrag("12,5")).toBe(1250);
    expect(parseBedrag("12,")).toBe(1200);
    expect(parseBedrag("12")).toBe(1200);
    expect(parseBedrag(",5")).toBe(50);
    expect(parseBedrag("1.234,56")).toBe(123456);
    expect(parseBedrag("€ 4.720,49")).toBe(472049);
    expect(parseBedrag("-20")).toBe(-2000);
  });
  it("accepteert ook een punt als decimaalteken", () => {
    expect(parseBedrag("12.50")).toBe(1250);
    expect(parseBedrag("1.234")).toBe(123400);
  });
  it("geeft null bij onzin", () => {
    expect(parseBedrag("")).toBeNull();
    expect(parseBedrag("abc")).toBeNull();
    expect(parseBedrag("1,2,3")).toBeNull();
    expect(parseBedrag(",")).toBeNull();
  });
  it("toont euro's in nl-NL", () => {
    expect(formatEuro(43870).replace(/\s/g, " ")).toBe("€ 438,70");
    expect(formatEuro(472049).replace(/\s/g, " ")).toBe("€ 4.720,49");
    expect(formatInvoer(1250)).toBe("12,50");
  });
  it("zet bij een negatief bedrag het minteken vooraan", () => {
    expect(formatEuro(-1088).replace(/\s/g, " ")).toBe("− € 10,88");
    expect(formatEuro(-123456).replace(/\s/g, " ")).toBe("− € 1.234,56");
    expect(formatEuro(-0).replace(/\s/g, " ")).toBe("€ 0,00");
  });
});

describe("verdeling over de potten", () => {
  it("verdeelt 62 / 25 / 13", () => {
    expect(verdeelPotten(100000, STANDAARD_VERDELING)).toEqual({
      vast: 62000,
      persoonlijk: 25000,
      extra: 13000,
    });
  });
  it("rondt elke pot af op hele centen (controle tegen de sheet)", () => {
    const potten = verdeelPotten(naarCenten(4720.49), STANDAARD_VERDELING);
    expect(potten.vast).toBe(292670);
    expect(potten.persoonlijk).toBe(118012);
    expect(potten.extra).toBe(61366);
  });
  it("keurt alleen verdelingen goed die samen 100 zijn", () => {
    expect(verdelingKlopt({ vast: 62, persoonlijk: 25, extra: 13 })).toBe(true);
    expect(verdelingKlopt({ vast: 60, persoonlijk: 25, extra: 13 })).toBe(false);
    expect(verdelingKlopt({ vast: 110, persoonlijk: -10, extra: 0 })).toBe(false);
  });
});

describe("weekpot", () => {
  it("sheet: salaris 4720,49 met 2488 aan vaste lasten → weekpot vast 438,70", () => {
    const potten = verdeelPotten(naarCenten(4720.49), STANDAARD_VERDELING);
    expect(weekpot(potten.vast, naarCenten(2488))).toBe(43870);
  });
  it("sheet: pot extra 613,66 met 327 aan posten → 286,66 over", () => {
    const potten = verdeelPotten(naarCenten(4720.49), STANDAARD_VERDELING);
    expect(potten.extra - naarCenten(327)).toBe(28666);
  });
  it("verdeelt gelijk over de weken en de som klopt altijd", () => {
    expect(verdeelOverWeken(40000, 4)).toEqual([10000, 10000, 10000, 10000]);
    const vijf = verdeelOverWeken(43870, 5);
    expect(vijf).toEqual([8774, 8774, 8774, 8774, 8774]);
    const scheef = verdeelOverWeken(10001, 4);
    expect(scheef).toEqual([2501, 2500, 2500, 2500]);
    expect(som(scheef)).toBe(10001);
  });
  it("kan ook een negatieve weekpot verdelen", () => {
    const w = verdeelOverWeken(-1001, 4);
    expect(som(w)).toBe(-1001);
    expect(w).toEqual([-251, -250, -250, -250]);
  });
});

describe("doorschuiven per week", () => {
  it("schuift wat de voorbije weken overhielden door naar de huidige week", () => {
    // Week 1 en 2 zijn voorbij, week 3 is de huidige.
    const s = schuifDoor([10000, 10000, 10000, 10000], [6000, 13000, 2000, 500], 2);
    expect(s.map((w) => w.fase)).toEqual(["voorbij", "voorbij", "huidig", "komend"]);
    expect(s.map((w) => w.eigenOver)).toEqual([4000, -3000, 8000, 9500]);
    // De huidige week krijgt de som van de eigen resultaten van de voorbije weken.
    expect(s[2]).toMatchObject({ doorgeschoven: 1000, beschikbaar: 11000, over: 9000 });
  });
  it("voorbije en komende weken tonen alleen hun eigen resultaat", () => {
    const s = schuifDoor([10000, 10000, 10000, 10000], [6000, 13000, 2000, 500], 2);
    for (const i of [0, 1, 3]) {
      expect(s[i]!.doorgeschoven).toBe(0);
      expect(s[i]!.beschikbaar).toBe(10000);
      expect(s[i]!.over).toBe(s[i]!.eigenOver);
    }
  });
  it("trekt een overschrijding in het verleden af van de huidige week", () => {
    const s = schuifDoor([10000, 10000, 10000], [13000, 2000, 0], 1);
    expect(s[0]!.over).toBe(-3000);
    expect(s[1]).toMatchObject({ doorgeschoven: -3000, beschikbaar: 7000, over: 5000 });
    expect(s[2]).toMatchObject({ doorgeschoven: 0, beschikbaar: 10000, over: 10000 });
  });
  it("ontvangen geld (negatief) in een voorbije week maakt de huidige week ruimer", () => {
    const s = schuifDoor([10000, 10000], [-2500, 0], 1);
    expect(s[0]!.over).toBe(12500);
    expect(s[1]!.beschikbaar).toBe(22500);
  });
  it("in de eerste week schuift er niets door", () => {
    const s = schuifDoor([10000, 10000], [3000, 0], 0);
    expect(s[0]).toMatchObject({ fase: "huidig", doorgeschoven: 0, over: 7000 });
    expect(s[1]).toMatchObject({ fase: "komend", doorgeschoven: 0, over: 10000 });
  });
  it("afgesloten periode: alle weken voorbij, niets doorgeschoven", () => {
    const s = schuifDoor([10000, 10000, 10000], [9000, 12000, 0], 3);
    expect(s.every((w) => w.fase === "voorbij" && w.doorgeschoven === 0)).toBe(true);
    expect(s.map((w) => w.over)).toEqual([1000, -2000, 10000]);
  });
  it("periode die nog moet beginnen: alle weken komend", () => {
    const s = schuifDoor([10000, 10000], [1000, 0], -1);
    expect(s.map((w) => w.fase)).toEqual(["komend", "komend"]);
    expect(s.map((w) => w.over)).toEqual([9000, 10000]);
  });
  it("de huidige week in de laatste week: 'over' is de weekpot min alle uitgaven", () => {
    const basis = verdeelOverWeken(43870, 5);
    const uit = [9000, 1234, 0, 15000, 50];
    expect(schuifDoor(basis, uit, 4).at(-1)!.over).toBe(43870 - som(uit));
  });
});

describe("weekindeling", () => {
  it("startdag zaterdag: blokken beginnen op zaterdag", () => {
    // 24 okt 2026 is een zaterdag.
    const b = weekblokken("2026-10-24", "2026-11-23", ZATERDAG);
    expect(b.map((x) => x.label)).toEqual([
      "24 t/m 30",
      "31 t/m 6",
      "7 t/m 13",
      "14 t/m 20",
      // Het laatste blok eindigt op de einddatum van de periode.
      "21 t/m 23",
    ]);
    expect(b.map((x) => x.nr)).toEqual([1, 2, 3, 4, 5]);
  });
  it("periode die midden in de week begint: de dagen vóór de eerste startdag horen bij blok 1", () => {
    // 23 sep 2026 is een woensdag; de eerste zaterdag is 26 sep.
    const b = weekblokken("2026-09-23", "2026-10-22", ZATERDAG);
    expect(b[0]).toMatchObject({ start: "2026-09-23", eind: "2026-10-02" });
    expect(b[1]!.start).toBe("2026-10-03");
    expect(b.map((x) => x.label)).toEqual(["23 t/m 2", "3 t/m 9", "10 t/m 16", "17 t/m 22"]);
  });
  it("labels: het eerste blok begint op de startdatum, het laatste eindigt op de einddatum", () => {
    // 13 nov 2026 is een vrijdag; de periode loopt t/m donderdag 17 dec.
    const b = weekblokken("2026-11-13", "2026-12-17", MAANDAG);
    expect(b.map((x) => x.label)).toEqual([
      "13 t/m 22",
      "23 t/m 29",
      "30 t/m 6",
      "7 t/m 13",
      "14 t/m 17",
    ]);
    expect(b[0]).toMatchObject({ start: "2026-11-13", eind: "2026-11-22" });
    expect(b.at(-1)).toMatchObject({ start: "2026-12-14", eind: "2026-12-17" });
    // 13 t/m 15 november tellen bij blok 1.
    for (const d of ["2026-11-13", "2026-11-14", "2026-11-15", "2026-11-16", "2026-11-22"]) {
      expect(weekIndexVoorDatum(b, d)).toBe(0);
    }
    expect(weekIndexVoorDatum(b, "2026-11-23")).toBe(1);
    expect(weekIndexVoorDatum(b, "2026-12-17")).toBe(4);
    // 18 t/m 20 december vallen in de volgende periode: daar is het blok 1.
    const volgende = weekblokken("2026-12-18", "2027-01-17", MAANDAG);
    expect(volgende[0]).toMatchObject({ start: "2026-12-18", eind: "2026-12-27", label: "18 t/m 27" });
    expect(weekIndexVoorDatum(volgende, "2026-12-20")).toBe(0);
  });
  it("de blokken dekken de periode precies, zonder gaten of overlap", () => {
    for (let dag = 1; dag <= 28; dag++) {
      for (let startdag = 0; startdag < 7; startdag++) {
        const start = `2026-03-${String(dag).padStart(2, "0")}`;
        const eind = plusDagen(plusMaand(start), -1);
        const b = weekblokken(start, eind, startdag);
        expect(b[0]!.start).toBe(start);
        expect(b.at(-1)!.eind).toBe(eind);
        for (let i = 1; i < b.length; i++) {
          expect(b[i]!.start).toBe(plusDagen(b[i - 1]!.eind, 1));
          expect(dagVanWeek(b[i]!.start)).toBe(startdag);
        }
      }
    }
  });
  it("de toewijzing van datums aan blokken is dezelfde als vóór de nieuwe labels", () => {
    // De oude indeling: blokken van precies 7 dagen vanaf de eerste startdag,
    // met dagen ervoor in het eerste en dagen erna in het laatste blok.
    const oud = (start: string, eind: string, startdag: number, datum: string): number => {
      let cursor = plusDagen(start, (startdag - dagVanWeek(start) + 7) % 7);
      if (cursor > eind) cursor = start;
      const starts: string[] = [];
      for (; cursor <= eind; cursor = plusDagen(cursor, 7)) starts.push(cursor);
      for (let i = starts.length - 1; i >= 0; i--) if (datum >= starts[i]!) return i;
      return 0;
    };
    for (const start of ["2026-11-13", "2026-09-23", "2026-10-24", "2026-01-31", "2026-03-02"]) {
      for (const lengte of [3, 27, 30, 35]) {
        for (let startdag = 0; startdag < 7; startdag++) {
          const eind = plusDagen(start, lengte);
          const b = weekblokken(start, eind, startdag);
          // Ook een week vóór en na de periode: die tellen in het eerste/laatste blok.
          for (let d = -7; d <= lengte + 7; d++) {
            const datum = plusDagen(start, d);
            expect(weekIndexVoorDatum(b, datum)).toBe(oud(start, eind, startdag, datum));
          }
        }
      }
    }
  });
  it("andere startdagen geven andere blokken", () => {
    const ma = weekblokken("2026-09-23", "2026-10-22", MAANDAG);
    // Blok 1 loopt vanaf de startdatum tot de dag vóór de tweede startdag.
    expect(ma[0]!.eind).toBe("2026-10-04");
    expect(ma[1]!.start).toBe("2026-10-05");
    expect(ma).toHaveLength(4);
    const zo = weekblokken("2026-09-23", "2026-10-22", ZONDAG);
    expect(zo[1]!.start).toBe("2026-10-04");
    expect(zo).toHaveLength(4);
    const wo = weekblokken("2026-09-23", "2026-10-22", 3);
    expect(wo[0]).toMatchObject({ start: "2026-09-23", eind: "2026-09-29" });
    expect(wo).toHaveLength(5);
  });
  it("een periode van een maand heeft altijd 4 of 5 blokken", () => {
    for (let dag = 1; dag <= 28; dag++) {
      for (let startdag = 0; startdag < 7; startdag++) {
        const start = `2026-03-${String(dag).padStart(2, "0")}`;
        const eind = plusDagen(plusMaand(start), -1);
        const n = weekblokken(start, eind, startdag).length;
        expect(n === 4 || n === 5).toBe(true);
      }
    }
  });
  it("opeenvolgende periodes delen geen blok", () => {
    const a = weekblokken("2026-09-23", "2026-10-22", ZATERDAG);
    const b = weekblokken("2026-10-23", "2026-11-22", ZATERDAG);
    expect(a.at(-1)!.eind).toBe("2026-10-22");
    expect(b[0]!.start).toBe("2026-10-23");
    // De eerste zaterdag (24 okt) hoort bij de tweede periode, niet bij de eerste.
    expect(weekIndexVoorDatum(b, "2026-10-24")).toBe(0);
  });
  it("heel korte periode zonder startdag erin: één blok vanaf de start", () => {
    const b = weekblokken("2026-09-21", "2026-09-23", ZATERDAG);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ start: "2026-09-21", eind: "2026-09-23", label: "21 t/m 23" });
  });
  it("zet een datum in het juiste blok", () => {
    const b = weekblokken("2026-09-23", "2026-10-22", ZATERDAG);
    expect(weekIndexVoorDatum(b, "2026-09-26")).toBe(0);
    expect(weekIndexVoorDatum(b, "2026-10-02")).toBe(0);
    expect(weekIndexVoorDatum(b, "2026-10-03")).toBe(1);
    expect(weekIndexVoorDatum(b, "2026-10-22")).toBe(3);
  });
  it("dagen vóór het eerste blok en na het laatste tellen in het dichtstbijzijnde blok", () => {
    const b = weekblokken("2026-09-23", "2026-10-22", ZATERDAG);
    expect(weekIndexVoorDatum(b, "2026-09-23")).toBe(0);
    expect(weekIndexVoorDatum(b, "2026-11-30")).toBe(3);
  });
  it("plusMaand klemt op het einde van de maand", () => {
    expect(plusMaand("2026-01-31")).toBe("2026-02-28");
    expect(plusMaand("2026-10-24")).toBe("2026-11-24");
    expect(plusMaand("2026-12-15")).toBe("2027-01-15");
  });
});

const vl = (o: Partial<VasteLast> & { id: string }): VasteLast => ({
  naam: o.id,
  standaardBedrag: 1000,
  pot: "vast",
  termijnHuidig: null,
  termijnTotaal: null,
  actief: true,
  volgorde: 0,
  ...o,
});

describe("termijnen bij een nieuwe periode", () => {
  let teller = 0;
  const nieuwId = () => `r${++teller}`;

  it("neemt alle vaste lasten mee met lege vinkjes en het standaardbedrag", () => {
    const lasten = [vl({ id: "huur", standaardBedrag: 90000 }), vl({ id: "gas", volgorde: 1 })];
    const { regels, gewijzigd } = bouwNieuwePeriode(lasten, [{ vasteLastId: "huur" }], "p2", nieuwId);
    expect(regels).toHaveLength(2);
    expect(regels.every((r) => !r.betaald && r.periodeId === "p2")).toBe(true);
    expect(regels[0]).toMatchObject({ naam: "huur", bedrag: 90000, termijnNr: null });
    expect(gewijzigd).toEqual([]);
  });

  it("schuift een termijn één verder als de post al in de vorige periode stond", () => {
    const water = vl({ id: "water", termijnHuidig: 3, termijnTotaal: 8 });
    const { regels, gewijzigd } = bouwNieuwePeriode([water], [{ vasteLastId: "water" }], "p2", nieuwId);
    expect(regels[0]).toMatchObject({ termijnNr: 4, termijnTotaal: 8 });
    expect(termijnLabel(regels[0]!)).toBe("water · 4/8");
    expect(gewijzigd).toEqual([{ ...water, termijnHuidig: 4 }]);
  });

  it("begint in de allereerste periode op de ingevulde termijn", () => {
    const water = vl({ id: "water", termijnHuidig: 3, termijnTotaal: 8 });
    const { regels, gewijzigd } = bouwNieuwePeriode([water], [], "p1", nieuwId);
    expect(regels[0]!.termijnNr).toBe(3);
    expect(gewijzigd).toEqual([]);
  });

  it("laat de post verdwijnen na de laatste termijn", () => {
    const shorts = vl({ id: "shorts", pot: "persoonlijk", termijnHuidig: 3, termijnTotaal: 3 });
    const { regels, gewijzigd } = bouwNieuwePeriode(
      [shorts, vl({ id: "huur", volgorde: 1 })],
      [{ vasteLastId: "shorts" }, { vasteLastId: "huur" }],
      "p2",
      nieuwId,
    );
    expect(regels.map((r) => r.naam)).toEqual(["huur"]);
    expect(gewijzigd).toEqual([{ ...shorts, actief: false }]);
  });

  it("loopt over meerdere periodes van 1/3 naar 3/3 en stopt dan", () => {
    let lasten = [vl({ id: "shorts", pot: "persoonlijk", termijnHuidig: 1, termijnTotaal: 3 })];
    let vorige: PeriodeRegel[] = [];
    const gezien: (number | null)[] = [];
    for (let p = 1; p <= 5; p++) {
      const { regels, gewijzigd } = bouwNieuwePeriode(lasten, vorige, `p${p}`, nieuwId);
      lasten = lasten.map((l) => gewijzigd.find((g) => g.id === l.id) ?? l);
      gezien.push(regels[0]?.termijnNr ?? null);
      vorige = regels;
    }
    expect(gezien).toEqual([1, 2, 3, null, null]);
    expect(lasten[0]!.actief).toBe(false);
  });

  it("een eenmalige post is een termijn 1/1: telt één periode mee en verdwijnt daarna", () => {
    const eenmalig = vl({ id: "e", termijnHuidig: 1, termijnTotaal: 1 });
    const eerste = bouwNieuwePeriode([eenmalig], [], "p1", nieuwId);
    expect(eerste.regels[0]).toMatchObject({ termijnNr: 1, termijnTotaal: 1 });
    expect(termijnLabel(eerste.regels[0]!)).toBe("e · 1/1");
    const tweede = bouwNieuwePeriode([eenmalig], eerste.regels, "p2", nieuwId);
    expect(tweede.regels).toEqual([]);
    expect(tweede.gewijzigd).toEqual([{ ...eenmalig, actief: false }]);
  });
  it("slaat inactieve posten over", () => {
    const { regels } = bouwNieuwePeriode([vl({ id: "oud", actief: false })], [], "p1", nieuwId);
    expect(regels).toEqual([]);
  });
});

describe("overzicht van een periode", () => {
  const periode: Periode = {
    id: "p1",
    startdatum: "2026-10-24",
    einddatum: "2026-11-23",
    salaris: naarCenten(4720.49),
    verdeling: STANDAARD_VERDELING,
    weekStartDag: ZATERDAG,
    startsaldo: 0,
  };
  const regel = (o: Partial<PeriodeRegel>): PeriodeRegel => ({
    id: Math.random().toString(),
    periodeId: "p1",
    vasteLastId: null,
    naam: "x",
    pot: "vast",
    bedrag: 0,
    betaald: false,
    termijnNr: null,
    termijnTotaal: null,
    volgorde: 0,
    ...o,
  });
  const uit = (o: Partial<Uitgave>): Uitgave => ({
    id: Math.random().toString(),
    periodeId: "p1",
    datum: "2026-10-24",
    bedrag: 0,
    omschrijving: "x",
    pot: "vast",
    aangemaaktOp: "2026-10-24T10:00:00Z",
    ...o,
  });

  it("rekent de sheet na", () => {
    const o = berekenOverzicht(
      periode,
      [
        regel({ bedrag: naarCenten(2000), betaald: true }),
        regel({ bedrag: naarCenten(488) }),
        regel({ pot: "persoonlijk", bedrag: naarCenten(180.12) }),
      ],
      [
        uit({ pot: "extra", bedrag: naarCenten(400), omschrijving: "Reis" }),
        uit({ pot: "extra", bedrag: naarCenten(-73), omschrijving: "Terug van vriend" }),
      ],
      { vandaag: "2026-11-24", afgesloten: true },
    );
    expect(o.vast.weekpot).toBe(43870);
    expect(o.persoonlijk.weekpot).toBe(100000);
    expect(o.extra).toEqual({ budget: 61366, uitgegeven: 32700, over: 28666 });
    expect(o.status).toEqual({ betaald: 1, totaal: 3, openstaand: naarCenten(488 + 180.12) });
    expect(o.weken).toHaveLength(5);
    expect(o.weken[0]!.vast.beschikbaar).toBe(8774);
    expect(o.weken[0]!.persoonlijk.beschikbaar).toBe(20000);
  });

  it("zet uitgaven in de juiste week en schuift door", () => {
    const o = berekenOverzicht(
      periode,
      [],
      [
        uit({ datum: "2026-10-25", bedrag: 10000, pot: "persoonlijk" }),
        uit({ datum: "2026-11-01", bedrag: 5000, pot: "persoonlijk" }),
        uit({ datum: "2026-11-01", bedrag: 99900, pot: "extra" }),
      ],
      // Week 2 (31 okt t/m 6 nov) is de huidige week.
      { vandaag: "2026-11-01" },
    );
    const basis = verdeelOverWeken(118012, 5);
    expect(o.weken[0]!.persoonlijk.over).toBe(basis[0]! - 10000);
    expect(o.weken[1]!.persoonlijk.beschikbaar).toBe(basis[1]! + basis[0]! - 10000);
    expect(o.weken[1]!.uitgaven).toHaveLength(2);
    expect(o.persoonlijk.over).toBe(118012 - 15000);
    // Extra telt niet mee in de weekpotten.
    expect(o.weken[1]!.vast.uitgegeven).toBe(0);
  });

  it("eigenOver is het eigen weekbedrag min de uitgaven van die week", () => {
    const o = berekenOverzicht(
      periode,
      [],
      [
        uit({ datum: "2026-10-25", bedrag: 2200, pot: "vast" }),
        uit({ datum: "2026-11-01", bedrag: 1000, pot: "vast" }),
      ],
      { vandaag: "2026-11-01" },
    );
    const basis = verdeelOverWeken(o.vast.weekpot, 5);
    expect(o.weken[1]!.vast.beschikbaar).toBe(basis[1]! + basis[0]! - 2200);
    expect(o.weken[1]!.vast.eigenOver).toBe(basis[1]! - 1000);
    expect(o.weken[2]!.vast.eigenOver).toBe(basis[2]!);
  });

  it("uitgaven uit de pot Extra tellen niet mee in de weekbedragen", () => {
    const peil = { vandaag: "2026-11-10" };
    const zonder = berekenOverzicht(periode, [], [], peil);
    const met = berekenOverzicht(
      periode,
      [],
      [
        uit({ datum: "2026-10-25", bedrag: 50000, pot: "extra" }),
        uit({ datum: "2026-11-02", bedrag: -7300, pot: "extra" }),
      ],
      peil,
    );
    expect(met.weken.map((w) => [w.vast, w.persoonlijk])).toEqual(
      zonder.weken.map((w) => [w.vast, w.persoonlijk]),
    );
    expect(met.vast.over).toBe(zonder.vast.over);
    expect(met.persoonlijk.over).toBe(zonder.persoonlijk.over);
    expect(met.extra.uitgegeven).toBe(42700);
  });
});

describe("doorschuiven alleen vanuit voorbije weken naar de huidige week", () => {
  // Vier weken van maandag t/m zondag: 2–8, 9–15, 16–22 en 23–29 nov 2026.
  // Verzonnen, ronde bedragen: € 4.000 salaris, 62 / 25 / 13.
  // Vaste lasten: weekpot € 2.480 − € 480 = € 2.000, dus € 500 per week.
  // Persoonlijk: weekpot € 1.000 − € 200 = € 800, dus € 200 per week.
  const periode: Periode = {
    id: "p1",
    startdatum: "2026-11-02",
    einddatum: "2026-11-29",
    salaris: 400000,
    verdeling: STANDAARD_VERDELING,
    weekStartDag: MAANDAG,
    startsaldo: 0,
  };
  const regel = (id: string, pot: PeriodeRegel["pot"], bedrag: number): PeriodeRegel => ({
    id,
    periodeId: "p1",
    vasteLastId: null,
    naam: id,
    pot,
    bedrag,
    betaald: false,
    termijnNr: null,
    termijnTotaal: null,
    volgorde: 0,
  });
  const regels = [regel("Huur", "vast", 48000), regel("Abonnement", "persoonlijk", 20000)];
  const uit = (datum: string, bedrag: number, pot: Uitgave["pot"]): Uitgave => ({
    id: `${datum}-${bedrag}-${pot}`,
    periodeId: "p1",
    datum,
    bedrag,
    omschrijving: "x",
    pot,
    aangemaaktOp: `${datum}T10:00:00Z`,
  });
  const uitgaven = [
    // Week 1 (voorbij): Vaste lasten € 100 overschreden, Persoonlijk € 150 over.
    uit("2026-11-03", 60000, "vast"),
    uit("2026-11-05", 5000, "persoonlijk"),
    // Week 2 (huidig).
    uit("2026-11-10", 10000, "vast"),
    uit("2026-11-11", 2000, "persoonlijk"),
    // Week 3 (komend): al een uitgave ingevoerd.
    uit("2026-11-18", 7000, "vast"),
    // Extra telt niet mee in de weken.
    uit("2026-11-04", 30000, "extra"),
  ];
  const vandaag = "2026-11-12";

  it("bepaalt per week of hij voorbij, huidig of komend is", () => {
    const o = berekenOverzicht(periode, regels, uitgaven, { vandaag });
    expect(o.weken.map((w) => w.fase)).toEqual(["voorbij", "huidig", "komend", "komend"]);
  });

  it("een voorbije week toont zijn eigen resultaat, zonder doorgeschoven bedrag", () => {
    const w = berekenOverzicht(periode, regels, uitgaven, { vandaag }).weken[0]!;
    expect(w.vast).toMatchObject({ basis: 50000, doorgeschoven: 0, over: -10000, eigenOver: -10000 });
    expect(w.persoonlijk).toMatchObject({ basis: 20000, doorgeschoven: 0, over: 15000 });
  });

  it("de huidige week: eigen resultaat plus de voorbije weken", () => {
    const w = berekenOverzicht(periode, regels, uitgaven, { vandaag }).weken[1]!;
    // Vaste lasten: € 500 − € 100 = € 400 eigen, − € 100 uit week 1 = € 300.
    expect(w.vast).toMatchObject({ eigenOver: 40000, doorgeschoven: -10000, over: 30000 });
    // Persoonlijk: € 200 − € 20 = € 180 eigen, + € 150 uit week 1 = € 330.
    expect(w.persoonlijk).toMatchObject({ eigenOver: 18000, doorgeschoven: 15000, over: 33000 });
  });

  it("komende weken tonen alleen hun eigen bedrag, zonder opstapelen", () => {
    const o = berekenOverzicht(periode, regels, uitgaven, { vandaag });
    const [, , week3, week4] = o.weken;
    // Week 3: € 500 − € 70 al ingevoerd; niets van week 1 of 2 erbij.
    expect(week3!.vast).toMatchObject({ doorgeschoven: 0, beschikbaar: 50000, over: 43000 });
    expect(week3!.persoonlijk).toMatchObject({ doorgeschoven: 0, beschikbaar: 20000, over: 20000 });
    // Week 4: precies het weekbedrag.
    expect(week4!.vast).toMatchObject({ doorgeschoven: 0, over: 50000 });
    expect(week4!.persoonlijk).toMatchObject({ doorgeschoven: 0, over: 20000 });
    for (const w of [week3!, week4!]) {
      expect(w.vast.over).toBe(w.vast.eigenOver);
      expect(w.persoonlijk.over).toBe(w.persoonlijk.eigenOver);
    }
  });

  it("wat er per pot over is, verandert niet", () => {
    const o = berekenOverzicht(periode, regels, uitgaven, { vandaag });
    expect(o.vast.over).toBe(200000 - 77000);
    expect(o.persoonlijk.over).toBe(80000 - 7000);
  });

  it("een week later schuift ook de vorige huidige week door", () => {
    const o = berekenOverzicht(periode, regels, uitgaven, { vandaag: "2026-11-16" });
    expect(o.weken.map((w) => w.fase)).toEqual(["voorbij", "voorbij", "huidig", "komend"]);
    // Week 2 is nu voorbij en toont alleen zijn eigen resultaat.
    expect(o.weken[1]!.vast.over).toBe(40000);
    // Week 3: € 430 eigen − € 100 (week 1) + € 400 (week 2) = € 730.
    expect(o.weken[2]!.vast).toMatchObject({ doorgeschoven: 30000, over: 73000 });
    expect(o.weken[3]!.vast.over).toBe(50000);
  });

  it("een afgesloten periode: alle weken voorbij, niets doorgeschoven", () => {
    const o = berekenOverzicht(periode, regels, uitgaven, { vandaag, afgesloten: true });
    expect(o.weken.every((w) => w.fase === "voorbij")).toBe(true);
    expect(o.weken.map((w) => w.vast.over)).toEqual([-10000, 40000, 43000, 50000]);
    expect(o.weken.every((w) => w.vast.doorgeschoven === 0)).toBe(true);
  });

  it("de lopende periode na de einddatum: alle weken voorbij", () => {
    const o = berekenOverzicht(periode, regels, uitgaven, { vandaag: "2026-12-01" });
    expect(o.weken.every((w) => w.fase === "voorbij")).toBe(true);
  });

  it("huidigeWeekIndex: −1 vóór de periode, het aantal blokken erna", () => {
    const blokken = weekblokken("2026-11-02", "2026-11-29", MAANDAG);
    expect(huidigeWeekIndex(blokken, "2026-11-01")).toBe(-1);
    expect(huidigeWeekIndex(blokken, "2026-11-02")).toBe(0);
    expect(huidigeWeekIndex(blokken, "2026-11-15")).toBe(1);
    expect(huidigeWeekIndex(blokken, "2026-11-29")).toBe(3);
    expect(huidigeWeekIndex(blokken, "2026-11-30")).toBe(4);
    expect(huidigeWeekIndex([], "2026-11-30")).toBe(-1);
  });
});

describe("snelknoppen voor winkels", () => {
  const vandaag = "2026-12-19";
  const r = (omschrijving: string, datum: string, pot: Pot = "vast"): RecenteUitgave => ({
    omschrijving,
    pot,
    datum,
  });

  it("kiest de vaakst gebruikte en vult aan met de geïmporteerde lijst", () => {
    const recent = [
      r("Jumbo", "2026-12-18"),
      r("Slager", "2026-12-17"),
      r("jumbo", "2026-12-16", "persoonlijk"),
      r("Jumbo", "2026-12-15"),
    ];
    const top = topWinkels(recent, ["AH", "Jumbo", "Etos"], vandaag, 3);
    expect(top).toEqual([
      { naam: "Jumbo", pot: "vast" },
      { naam: "Slager", pot: "vast" },
      { naam: "AH", pot: null },
    ]);
  });

  it("telt alleen de laatste 21 dagen: 8× oud komt niet boven 2× recent", () => {
    expect(SNELKNOP_DAGEN).toBe(21);
    const recent = [
      r("Bakker", "2026-12-18"),
      r("Bakker", "2026-11-29"), // precies 21 dagen tot en met vandaag
      ...Array.from({ length: 8 }, () => r("Vakantiepark", "2026-11-28")),
      r("Slager", "2026-12-01"),
    ];
    const top = topWinkels(recent, [], vandaag);
    expect(top.map((t) => t.naam)).toEqual(["Bakker", "Slager", "Vakantiepark"]);
  });

  it("telt in het venster alleen de recente keren, ook als er oude bij zijn", () => {
    const recent = [
      r("Slager", "2026-12-18"),
      r("Bakker", "2026-12-17"),
      r("Slager", "2026-12-10"),
      ...Array.from({ length: 5 }, () => r("Bakker", "2026-10-01")),
    ];
    // Slager 2× recent, Bakker 1× recent (+5 oud): Slager eerst.
    expect(topWinkels(recent, [], vandaag).map((t) => t.naam)).toEqual(["Slager", "Bakker"]);
  });

  it("bij een gelijk aantal staat de meest recent gebruikte eerst", () => {
    const recent = [r("Bakker", "2026-12-18"), r("Slager", "2026-12-17")];
    expect(topWinkels(recent, [], vandaag).map((t) => t.naam)).toEqual(["Bakker", "Slager"]);
  });

  it("telt uitgaven met een datum in de toekomst mee", () => {
    const recent = [
      r("Bakker", "2026-12-18"),
      r("Garage", "2027-01-05"),
      r("Garage", "2026-12-28"),
      ...Array.from({ length: 4 }, () => r("Vakantiepark", "2026-11-01")),
    ];
    expect(topWinkels(recent, [], vandaag).map((t) => t.naam)).toEqual([
      "Garage",
      "Bakker",
      "Vakantiepark",
    ]);
  });

  it("toont de spaarboeking nooit, ook niet als hij het vaakst voorkomt", () => {
    const recent = [
      r(SPAAR_OMSCHRIJVING, "2026-12-18", "extra"),
      r("naar spaarrekening", "2026-12-18", "persoonlijk"),
      r("  NAAR  Spaarrekening ", "2026-12-18"),
      r("Naar spaarrekening extra", "2026-12-17"),
      r("Naarspaarrekening", "2026-12-17"),
      r(SPAAR_OMSCHRIJVING, "2026-10-01"),
      r("Bakker", "2026-12-16"),
    ];
    const top = topWinkels(recent, [SPAAR_OMSCHRIJVING, "AH"], vandaag);
    expect(top).toEqual([
      { naam: "Bakker", pot: "vast" },
      { naam: "AH", pot: null },
    ]);
    expect(isSpaarOmschrijving("Naar spaar")).toBe(false);
  });

  it("vult aan tot 6: eerst oudere omschrijvingen, dan de winkellijst, zonder dubbele", () => {
    const recent = [
      r("Bakker", "2026-12-18"),
      r("Slager", "2026-12-15"),
      r("Garage", "2026-10-02", "persoonlijk"),
      r("Bloemist", "2026-10-01"),
      r("garage", "2026-09-01"),
      r("bakker", "2026-09-01"),
    ];
    const top = topWinkels(recent, ["Bloemist", "AH", "slager", "Jumbo", "Etos"], vandaag);
    expect(top).toEqual([
      { naam: "Bakker", pot: "vast" },
      { naam: "Slager", pot: "vast" },
      { naam: "Garage", pot: "persoonlijk" },
      { naam: "Bloemist", pot: "vast" },
      { naam: "AH", pot: null },
      { naam: "Jumbo", pot: null },
    ]);
  });

  it("geeft de pot waarin de naam het laatst gebruikt is", () => {
    const recent = [r("Bakker", "2026-12-10", "persoonlijk"), r("Bakker", "2026-12-18", "vast")];
    expect(topWinkels(recent, [], vandaag)).toEqual([{ naam: "Bakker", pot: "persoonlijk" }]);
  });
});

describe("startdata importeren", () => {
  const geldig = {
    versie: 1,
    instellingen: {
      salaris: 1000.5,
      verdeling: { vast: 62, persoonlijk: 25, extra: 13 },
      weekStartDag: "zaterdag",
    },
    vasteLasten: [
      { naam: "Huur", bedrag: 0, pot: "vast" },
      { naam: "Waterschap", bedrag: 12.34, pot: "vast", termijn: { huidig: 3, totaal: 8 } },
    ],
    winkels: ["Jumbo", "AH", "Jumbo"],
  };
  it("leest het formaat uit de brief", () => {
    const d = leesStartdata(geldig);
    expect(d.instellingen).toEqual({
      salaris: 100050,
      verdeling: { vast: 62, persoonlijk: 25, extra: 13 },
      weekStartDag: 6,
    });
    expect(d.vasteLasten[1]).toEqual({
      naam: "Waterschap",
      bedrag: 1234,
      pot: "vast",
      termijn: { huidig: 3, totaal: 8 },
    });
    expect(d.winkels).toEqual(["Jumbo", "AH"]);
  });
  it("weigert ongeldige bestanden met een duidelijke melding", () => {
    expect(() => leesStartdata({ ...geldig, versie: 2 })).toThrow(ImportFout);
    expect(() =>
      leesStartdata({
        ...geldig,
        instellingen: { ...geldig.instellingen, verdeling: { vast: 50, persoonlijk: 25, extra: 13 } },
      }),
    ).toThrow(/samen 100/);
    expect(() =>
      leesStartdata({ ...geldig, vasteLasten: [{ naam: "X", bedrag: 1, pot: "extra" }] }),
    ).toThrow(/pot/);
    expect(() =>
      leesStartdata({
        ...geldig,
        vasteLasten: [{ naam: "X", bedrag: 1, pot: "vast", termijn: { huidig: 9, totaal: 8 } }],
      }),
    ).toThrow(/termijn/);
  });
});

describe("formatMoment", () => {
  it("toont dag, datum en tijd in de lokale tijd", () => {
    expect(formatMoment(new Date(2026, 10, 21, 11, 12))).toBe("za 21 nov 11:12");
    expect(formatMoment(new Date(2026, 0, 5, 9, 3))).toBe("ma 5 jan 09:03");
  });
});
