import { describe, expect, it } from "vitest";
import { groepeerUitgaven } from "./groepen";
import { berekenOverzicht, topWinkels, type Periode, type Uitgave } from "./overzicht";
import {
  bouwNieuwePeriode,
  eersteTermijnOmschrijving,
  leesEersteTermijn,
  termijnLabel,
  zoekVolgendeTermijnen,
  type PeriodeRegel,
  type VasteLast,
} from "./termijnen";

let teller = 0;
const nieuwId = () => `id${++teller}`;

const vl = (o: Partial<VasteLast> & { id: string }): VasteLast => ({
  naam: o.id,
  standaardBedrag: 2000,
  pot: "persoonlijk",
  termijnHuidig: null,
  termijnTotaal: null,
  actief: true,
  volgorde: 0,
  ...o,
});

const uit = (o: Partial<Uitgave>): Uitgave => ({
  id: nieuwId(),
  periodeId: "p1",
  datum: "2026-11-02",
  bedrag: 2000,
  omschrijving: "Jas · 1/3",
  pot: "persoonlijk",
  aangemaaktOp: `2026-11-02T10:00:${String(teller).padStart(2, "0")}Z`,
  ...o,
});

describe("omschrijving van de eerste termijn", () => {
  it("bouwt en leest 'Naam · 1/n'", () => {
    expect(eersteTermijnOmschrijving(" Zalando jas ", 3)).toBe("Zalando jas · 1/3");
    expect(leesEersteTermijn("Zalando jas · 1/3")).toEqual({ naam: "Zalando jas", totaal: 3 });
    expect(leesEersteTermijn("Fiets · 1/12")).toEqual({ naam: "Fiets", totaal: 12 });
  });

  it("herkent alleen een eerste termijn van 2 of meer", () => {
    expect(leesEersteTermijn("Zalando jas")).toBeNull();
    expect(leesEersteTermijn("Jas · 2/3")).toBeNull();
    expect(leesEersteTermijn("Jas · 1/1")).toBeNull();
    expect(leesEersteTermijn("· 1/3")).toBeNull();
  });
});

describe("volgende termijnen van een aankoop", () => {
  it("komen pas in de volgende periode binnen als 2/3, dan 3/3, dan weg", () => {
    // De vaste last zoals voegTermijnAankoopToe hem maakt: 2/3, geen regel in de lopende periode.
    let lasten = [vl({ id: "jas", termijnHuidig: 2, termijnTotaal: 3 })];
    let vorige: PeriodeRegel[] = [];
    const gezien: (string | null)[] = [];
    for (let p = 2; p <= 4; p++) {
      const { regels, gewijzigd } = bouwNieuwePeriode(lasten, vorige, `p${p}`, nieuwId);
      lasten = lasten.map((l) => gewijzigd.find((g) => g.id === l.id) ?? l);
      gezien.push(regels[0] ? termijnLabel(regels[0]) : null);
      vorige = regels;
    }
    expect(gezien).toEqual(["jas · 2/3", "jas · 3/3", null]);
    expect(lasten[0]!.actief).toBe(false);
  });

  it("bij 2 termijnen: volgende periode 2/2, daarna weg", () => {
    let lasten = [vl({ id: "fiets", termijnHuidig: 2, termijnTotaal: 2 })];
    const eerste = bouwNieuwePeriode(lasten, [], "p2", nieuwId);
    expect(eerste.regels.map(termijnLabel)).toEqual(["fiets · 2/2"]);
    lasten = lasten.map((l) => eerste.gewijzigd.find((g) => g.id === l.id) ?? l);
    const tweede = bouwNieuwePeriode(lasten, eerste.regels, "p3", nieuwId);
    expect(tweede.regels).toEqual([]);
    expect(tweede.gewijzigd).toEqual([{ ...lasten[0], actief: false }]);
  });
});

describe("de vaste last bij een eerste termijn zoeken", () => {
  const jas = vl({ id: "a", naam: "Jas", termijnHuidig: 2, termijnTotaal: 3 });

  it("vindt hem op naam, pot, bedrag en termijn 2 van hetzelfde totaal", () => {
    expect(zoekVolgendeTermijnen(uit({}), [jas], [])).toBe(jas);
    expect(zoekVolgendeTermijnen(uit({ omschrijving: "jas · 1/3" }), [jas], [])).toBe(jas);
  });

  it("vindt niets als een van die kenmerken verschilt", () => {
    expect(zoekVolgendeTermijnen(uit({ pot: "vast" }), [jas], [])).toBeNull();
    expect(zoekVolgendeTermijnen(uit({ bedrag: 2500 }), [jas], [])).toBeNull();
    expect(zoekVolgendeTermijnen(uit({ omschrijving: "Jas · 1/4" }), [jas], [])).toBeNull();
    expect(zoekVolgendeTermijnen(uit({ omschrijving: "Jas" }), [jas], [])).toBeNull();
    expect(zoekVolgendeTermijnen(uit({}), [{ ...jas, termijnHuidig: 3 }], [])).toBeNull();
    expect(zoekVolgendeTermijnen(uit({}), [{ ...jas, actief: false }], [])).toBeNull();
  });

  it("vindt niets als de post al in de lopende periode staat (ook oude termijnposten)", () => {
    expect(zoekVolgendeTermijnen(uit({}), [jas], [{ vasteLastId: "a" }])).toBeNull();
  });
});

describe("de eerste termijn in de week", () => {
  const periode: Periode = {
    id: "p1",
    startdatum: "2026-10-24",
    einddatum: "2026-11-23",
    salaris: 400000,
    verdeling: { vast: 50, persoonlijk: 25, extra: 25 },
    weekStartDag: 1,
    startsaldo: 0,
  };

  it("telt mee in het weekbedrag van de week van zijn datum", () => {
    const zonder = berekenOverzicht(periode, [], [], { vandaag: "2026-11-03" });
    const met = berekenOverzicht(periode, [], [uit({ datum: "2026-11-03" })], {
      vandaag: "2026-11-03",
    });
    const i = met.weken.findIndex((w) => w.fase === "huidig");
    expect(met.weken[i]!.persoonlijk.uitgegeven).toBe(2000);
    expect(met.weken[i]!.persoonlijk.over).toBe(zonder.weken[i]!.persoonlijk.over - 2000);
    // De andere weken merken er niets van.
    met.weken.forEach((w, j) => {
      if (j !== i) expect(w.persoonlijk.uitgegeven).toBe(0);
    });
  });

  it("is een eigen regel bij het samenvoegen", () => {
    const g = groepeerUitgaven([
      uit({ omschrijving: "Zalando jas · 1/3" }),
      uit({ omschrijving: "Zalando jas", bedrag: 1000 }),
      uit({ omschrijving: "Zalando jas", bedrag: 500 }),
    ]);
    expect(g.map((x) => [x.naam, x.uitgaven.length, x.totaal])).toEqual([
      ["Zalando jas · 1/3", 1, 2000],
      ["Zalando jas", 2, 1500],
    ]);
  });

  it("wordt geen snelknop", () => {
    const top = topWinkels(
      [
        { omschrijving: "Jas · 1/3", pot: "persoonlijk", datum: "2026-11-20" },
        { omschrijving: "Jas · 1/3", pot: "persoonlijk", datum: "2026-11-20" },
        { omschrijving: "Jumbo", pot: "vast", datum: "2026-11-20" },
      ],
      [],
      "2026-11-21",
    );
    expect(top).toEqual([{ naam: "Jumbo", pot: "vast" }]);
  });
});
