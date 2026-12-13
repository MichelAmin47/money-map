import { describe, expect, it } from "vitest";
import { parseBedrag } from "./geld";
import type { Periode, Uitgave } from "./overzicht";
import type { PeriodeRegel } from "./termijnen";
import {
  spaarBoekingen,
  spaarRuimte,
  spaarVoorstel,
  verdeelSpaarbedrag,
  type SpaarRuimte,
} from "./sparen";

// Verzonnen, ronde bedragen.
const RUIMTE: SpaarRuimte = { extra: 10000, persoonlijk: 8000, vast: 5000, eindsaldo: 25000 };

describe("spaarVoorstel", () => {
  it("is het volledige eindsaldo, zonder afronden", () => {
    expect(spaarVoorstel(30051)).toBe("300,51");
    expect(spaarVoorstel(1)).toBe("0,01");
    expect(parseBedrag(spaarVoorstel(123456))).toBe(123456);
  });

  it("is leeg bij een negatief eindsaldo (en bij 0)", () => {
    expect(spaarVoorstel(-2500)).toBe("");
    expect(spaarVoorstel(0)).toBe("");
  });
});

describe("verdeelSpaarbedrag", () => {
  it("lager dan wat er in Extra over is: alles uit Extra", () => {
    expect(verdeelSpaarbedrag(6000, RUIMTE)).toEqual({
      extra: 6000,
      persoonlijk: 0,
      vast: 0,
      restExtra: 0,
    });
  });

  it("volgorde: eerst Extra, dan Persoonlijk, dan Vaste lasten", () => {
    expect(verdeelSpaarbedrag(15000, RUIMTE)).toEqual({
      extra: 10000,
      persoonlijk: 5000,
      vast: 0,
      restExtra: 0,
    });
    expect(verdeelSpaarbedrag(20000, RUIMTE)).toEqual({
      extra: 10000,
      persoonlijk: 8000,
      vast: 2000,
      restExtra: 0,
    });
  });

  it("hoger dan alle potten samen: de rest gaat naar Extra", () => {
    expect(verdeelSpaarbedrag(25000, RUIMTE)).toEqual({
      extra: 10000,
      persoonlijk: 8000,
      vast: 5000,
      restExtra: 2000,
    });
  });

  it("slaat potten met een tekort (0 of negatief) over", () => {
    const ruimte = { extra: -3000, persoonlijk: 0, vast: 4000, eindsaldo: 9000 };
    expect(verdeelSpaarbedrag(6000, ruimte)).toEqual({
      extra: 0,
      persoonlijk: 0,
      vast: 4000,
      restExtra: 2000,
    });
  });

  it("0 of minder: er wordt niets geboekt", () => {
    for (const bedrag of [0, -500]) {
      const v = verdeelSpaarbedrag(bedrag, RUIMTE);
      expect(v).toEqual({ extra: 0, persoonlijk: 0, vast: 0, restExtra: 0 });
      expect(spaarBoekingen(v)).toEqual([]);
    }
  });

  it("de delen tellen altijd op tot het spaarbedrag", () => {
    for (const bedrag of [1, 9999, 10001, 18000, 23000, 23001, 100000]) {
      const v = verdeelSpaarbedrag(bedrag, RUIMTE);
      expect(v.extra + v.persoonlijk + v.vast + v.restExtra).toBe(bedrag);
    }
  });
});

describe("spaarBoekingen", () => {
  it("Extra en de rest worden één boeking; alleen delen groter dan 0", () => {
    expect(spaarBoekingen(verdeelSpaarbedrag(25000, RUIMTE))).toEqual([
      { pot: "extra", bedrag: 12000 },
      { pot: "persoonlijk", bedrag: 8000 },
      { pot: "vast", bedrag: 5000 },
    ]);
    expect(spaarBoekingen(verdeelSpaarbedrag(15000, RUIMTE))).toEqual([
      { pot: "extra", bedrag: 10000 },
      { pot: "persoonlijk", bedrag: 5000 },
    ]);
  });
});

describe("spaarRuimte", () => {
  const periode: Periode = {
    id: "p",
    startdatum: "2026-11-02",
    einddatum: "2026-11-29",
    salaris: 300000,
    verdeling: { vast: 60, persoonlijk: 25, extra: 15 },
    weekStartDag: 1,
    startsaldo: 10000,
  };
  const regels: PeriodeRegel[] = [
    {
      id: "r1",
      periodeId: "p",
      vasteLastId: null,
      naam: "Post A",
      pot: "vast",
      bedrag: 100000,
      betaald: true,
      termijnNr: null,
      termijnTotaal: null,
      volgorde: 0,
    },
    {
      id: "r2",
      periodeId: "p",
      vasteLastId: null,
      naam: "Post B",
      pot: "persoonlijk",
      bedrag: 20000,
      betaald: false,
      termijnNr: null,
      termijnTotaal: null,
      volgorde: 1,
    },
  ];
  const uitgave = (id: string, pot: Uitgave["pot"], bedrag: number): Uitgave => ({
    id,
    periodeId: "p",
    datum: "2026-11-10",
    bedrag,
    omschrijving: "Winkel",
    pot,
    aangemaaktOp: `2026-11-10T10:00:0${id}Z`,
  });
  const uitgaven = [
    uitgave("1", "vast", 50000),
    uitgave("2", "persoonlijk", 30000),
    uitgave("3", "extra", 10000),
  ];

  it("per pot wat er over is, en het eindsaldo apart", () => {
    // Vast: 1800 − 1000 − 500 = 300; Persoonlijk: 750 − 200 − 300 = 250;
    // Extra: 450 − 100 = 350; saldo: 100 + 3000 − 1000 − 900 = 1200.
    expect(spaarRuimte(periode, regels, uitgaven)).toEqual({
      extra: 35000,
      persoonlijk: 25000,
      vast: 30000,
      eindsaldo: 120000,
    });
  });

  it("na het boeken staan de potten op nul en is het eindsaldo met het spaarbedrag verlaagd", () => {
    const voor = spaarRuimte(periode, regels, uitgaven);
    const geboekt = spaarBoekingen(verdeelSpaarbedrag(100000, voor)).map((b, i) =>
      uitgave(String(4 + i), b.pot, b.bedrag),
    );
    const na = spaarRuimte(periode, regels, [...uitgaven, ...geboekt]);
    expect(na).toEqual({ extra: -10000, persoonlijk: 0, vast: 0, eindsaldo: 20000 });
  });
});
