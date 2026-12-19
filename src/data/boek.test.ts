import { describe, expect, it } from "vitest";
import { berekenOverzicht, berekenSaldo, type Periode, type Uitgave } from "../logica/overzicht";
import { spaarBoekingen, spaarVoorstel, verdeelSpaarbedrag } from "../logica/sparen";
import type { Startdata } from "../logica/startdata";
import type { PeriodeRegel, VasteLast } from "../logica/termijnen";
import type { Backend, Instellingen } from "./backend";
import { Boek } from "./boek";
import { leesMomentopname, MOMENTOPNAME_SLEUTEL, type Opslag } from "./momentopname";

/** Backend in het geheugen, met een schakelaar om opslaan te laten mislukken. */
function nepBackend() {
  const db = {
    instellingen: null as Instellingen | null,
    lasten: new Map<string, VasteLast>(),
    periodes: new Map<string, Periode>(),
    regels: new Map<string, PeriodeRegel>(),
    uitgaven: new Map<string, Uitgave>(),
  };
  const stand = { kapot: false, storing: "uit" as "uit" | "hangen" | "fout" | "kapot" };
  const verbinding = async () => {
    await Promise.resolve();
    if (stand.storing === "hangen") await new Promise(() => {});
    if (stand.storing === "fout") throw new TypeError("Failed to fetch");
    if (stand.storing === "kapot") throw new Error("permission denied for table hb_periodes");
  };
  const geschreven = { aantal: 0 };
  const schrijf = async (fn: () => void) => {
    await Promise.resolve();
    geschreven.aantal++;
    if (stand.kapot) throw new Error("geen verbinding");
    fn();
  };
  const backend: Backend = {
    laadBasis: async () => {
      await verbinding();
      return {
        instellingen: db.instellingen,
        vasteLasten: [...db.lasten.values()],
        periodes: [...db.periodes.values()].sort((a, b) =>
          a.startdatum.localeCompare(b.startdatum),
        ),
        recent: [],
      };
    },
    laadPeriode: async (id) => {
      await verbinding();
      return {
        regels: [...db.regels.values()].filter((r) => r.periodeId === id),
        uitgaven: [...db.uitgaven.values()].filter((u) => u.periodeId === id),
      };
    },
    bewaarInstellingen: (i) => schrijf(() => void (db.instellingen = i)),
    bewaarVasteLasten: (l) => schrijf(() => l.forEach((v) => db.lasten.set(v.id, v))),
    verwijderVasteLasten: (ids) => schrijf(() => ids.forEach((id) => db.lasten.delete(id))),
    bewaarPeriode: (p) => schrijf(() => void db.periodes.set(p.id, p)),
    bewaarRegels: (r) => schrijf(() => r.forEach((x) => db.regels.set(x.id, x))),
    verwijderRegels: (ids) => schrijf(() => ids.forEach((id) => db.regels.delete(id))),
    bewaarUitgave: (u) => schrijf(() => void db.uitgaven.set(u.id, u)),
    verwijderUitgave: (id) => schrijf(() => void db.uitgaven.delete(id)),
  };
  return { backend, db, stand, geschreven };
}

const rust = () => new Promise((r) => setTimeout(r, 5));

const START: Startdata = {
  instellingen: { salaris: 472049, verdeling: { vast: 62, persoonlijk: 25, extra: 13 }, weekStartDag: 6 },
  vasteLasten: [
    { naam: "Huur", bedrag: 200000, pot: "vast", termijn: null },
    { naam: "Waterschap", bedrag: 48800, pot: "vast", termijn: { huidig: 3, totaal: 8 } },
    { naam: "Shorts", bedrag: 2000, pot: "persoonlijk", termijn: { huidig: 3, totaal: 3 } },
  ],
  winkels: ["Jumbo"],
};

async function nieuwBoek() {
  const nep = nepBackend();
  const boek = new Boek(nep.backend);
  await boek.laad();
  return { boek, ...nep };
}

const regelsVan = (boek: Boek) => {
  const s = boek.staatNu();
  return s.data[s.periodeId!]!.regels;
};

describe("Boek", () => {
  it("import is idempotent: twee keer importeren geeft geen dubbelen", async () => {
    const { boek, db } = await nieuwBoek();
    boek.importeer(START, false);
    boek.importeer(START, false);
    await rust();
    expect(boek.staatNu().vasteLasten).toHaveLength(3);
    expect(db.lasten.size).toBe(3);
    expect(db.instellingen?.salaris).toBe(472049);
    expect(db.instellingen?.winkels).toEqual(["Jumbo"]);
  });

  it("eerste periode neemt de termijnen over zoals ingevuld, de tweede schuift ze op", async () => {
    const { boek, db } = await nieuwBoek();
    boek.importeer(START, false);
    expect(boek.startPeriode("2026-10-24", "2026-11-24")).toBeNull();
    expect(regelsVan(boek).map((r) => [r.naam, r.termijnNr])).toEqual([
      ["Huur", null],
      ["Waterschap", 3],
      ["Shorts", 3],
    ]);

    const huur = regelsVan(boek)[0]!;
    boek.wijzigRegel({ ...huur, betaald: true, bedrag: 210000 });

    expect(boek.startPeriode("2026-11-24", "2026-12-24")).toBeNull();
    expect(regelsVan(boek).map((r) => [r.naam, r.termijnNr, r.betaald, r.bedrag])).toEqual([
      ["Huur", null, false, 200000],
      ["Waterschap", 4, false, 48800],
    ]);
    await rust();
    expect(db.periodes.size).toBe(2);
    expect([...db.lasten.values()].find((v) => v.naam === "Shorts")?.actief).toBe(false);
    expect([...db.lasten.values()].find((v) => v.naam === "Waterschap")?.termijnHuidig).toBe(4);
    // De vorige periode blijft bewaard, met het afwijkende bedrag en het vinkje.
    expect(db.regels.get(huur.id)).toMatchObject({ betaald: true, bedrag: 210000 });
  });

  it("kort de vorige periode in als het salaris eerder komt", async () => {
    const { boek } = await nieuwBoek();
    boek.startPeriode("2026-10-24", "2026-11-24");
    boek.startPeriode("2026-11-20", "2026-12-20");
    expect(boek.staatNu().periodes.map((p) => [p.startdatum, p.einddatum])).toEqual([
      ["2026-10-24", "2026-11-19"],
      ["2026-11-20", "2026-12-19"],
    ]);
  });

  it("weigert een periode die niet na de lopende begint", async () => {
    const { boek } = await nieuwBoek();
    boek.startPeriode("2026-10-24", "2026-11-24");
    expect(boek.startPeriode("2026-10-24", "2026-11-24")).toMatch(/na de start/);
    expect(boek.startPeriode("2026-12-01", "2026-12-01")).toMatch(/salarisdatum/);
  });

  it("aankoop in termijnen: eerste termijn als uitgave in de week, de rest als vaste last vanaf de volgende periode", async () => {
    const { boek, db } = await nieuwBoek();
    boek.startPeriode("2026-10-24", "2026-11-24");
    const p1 = boek.staatNu().periodeId!;
    boek.voegTermijnAankoopToe(
      p1,
      { datum: "2026-11-02", bedragPerTermijn: 2000, naam: " Zalando jas ", pot: "vast" },
      3,
    );
    const s = boek.staatNu();
    expect(s.data[p1]!.uitgaven).toEqual([
      expect.objectContaining({
        datum: "2026-11-02",
        bedrag: 2000,
        omschrijving: "Zalando jas · 1/3",
        pot: "vast",
      }),
    ]);
    // Geen regel in de lopende periode: anders telt de aankoop dubbel.
    expect(regelsVan(boek)).toEqual([]);
    expect(s.vasteLasten).toEqual([
      expect.objectContaining({
        naam: "Zalando jas",
        standaardBedrag: 2000,
        pot: "vast",
        termijnHuidig: 2,
        termijnTotaal: 3,
        actief: true,
      }),
    ]);
    await rust();
    expect(db.uitgaven.size).toBe(1);
    expect(db.lasten.size).toBe(1);
    expect(db.regels.size).toBe(0);

    // Volgende periode: 2/3, daarna 3/3, daarna weg.
    boek.startPeriode("2026-11-24", "2026-12-24");
    expect(regelsVan(boek)).toEqual([
      expect.objectContaining({ naam: "Zalando jas", termijnNr: 2, termijnTotaal: 3, pot: "vast", bedrag: 2000, betaald: false }),
    ]);
    boek.startPeriode("2026-12-24", "2027-01-24");
    expect(regelsVan(boek)).toEqual([expect.objectContaining({ termijnNr: 3, termijnTotaal: 3 })]);
    boek.startPeriode("2027-01-24", "2027-02-24");
    expect(regelsVan(boek)).toEqual([]);
    expect(boek.staatNu().vasteLasten[0]!.actief).toBe(false);
  });

  it("aankoop in 2 termijnen: 1/2 als uitgave, volgende periode 2/2, daarna weg", async () => {
    const { boek } = await nieuwBoek();
    boek.startPeriode("2026-10-24", "2026-11-24");
    const p1 = boek.staatNu().periodeId!;
    boek.voegTermijnAankoopToe(
      p1,
      { datum: "2026-10-30", bedragPerTermijn: 5000, naam: "Fiets", pot: "persoonlijk" },
      2,
    );
    expect(boek.staatNu().data[p1]!.uitgaven[0]!.omschrijving).toBe("Fiets · 1/2");
    expect(regelsVan(boek)).toEqual([]);
    boek.startPeriode("2026-11-24", "2026-12-24");
    expect(regelsVan(boek)).toEqual([
      expect.objectContaining({ naam: "Fiets", termijnNr: 2, termijnTotaal: 2, pot: "persoonlijk" }),
    ]);
    boek.startPeriode("2026-12-24", "2027-01-24");
    expect(regelsVan(boek)).toEqual([]);
    expect(boek.staatNu().vasteLasten[0]!.actief).toBe(false);
  });

  it("eerste termijn verwijderen: met of zonder de volgende termijnen", async () => {
    const { boek, db } = await nieuwBoek();
    boek.startPeriode("2026-10-24", "2026-11-24");
    const p1 = boek.staatNu().periodeId!;
    const koop = (naam: string) =>
      boek.voegTermijnAankoopToe(
        p1,
        { datum: "2026-11-02", bedragPerTermijn: 2000, naam, pot: "persoonlijk" },
        3,
      );
    koop("Jas");
    koop("Bank");
    const [jas, bank] = boek.staatNu().data[p1]!.uitgaven;
    expect(boek.volgendeTermijnenVan(jas!)?.naam).toBe("Jas");

    boek.verwijderUitgave(jas!, { ookVolgendeTermijnen: true });
    boek.verwijderUitgave(bank!);
    await rust();
    expect(boek.staatNu().vasteLasten.map((v) => v.naam)).toEqual(["Bank"]);
    expect([...db.lasten.values()].map((v) => v.naam)).toEqual(["Bank"]);
    expect(db.uitgaven.size).toBe(0);
  });

  it("vraagt niet meer naar de volgende termijnen als de post al in een periode staat", async () => {
    const { boek } = await nieuwBoek();
    boek.startPeriode("2026-10-24", "2026-11-24");
    const p1 = boek.staatNu().periodeId!;
    boek.voegTermijnAankoopToe(
      p1,
      { datum: "2026-11-02", bedragPerTermijn: 2000, naam: "Jas", pot: "persoonlijk" },
      3,
    );
    const eerste = boek.staatNu().data[p1]!.uitgaven[0]!;
    boek.startPeriode("2026-11-24", "2026-12-24");
    expect(boek.volgendeTermijnenVan(eerste)).toBeNull();
    // Ook met de vraag om alles: de vaste last blijft staan.
    boek.ontgrendel(p1);
    boek.verwijderUitgave(eerste, { ookVolgendeTermijnen: true });
    expect(boek.staatNu().vasteLasten).toHaveLength(1);
  });

  it("de vaste last los verwijderen laat de eerste termijn in de week staan", async () => {
    const { boek } = await nieuwBoek();
    boek.startPeriode("2026-10-24", "2026-11-24");
    const p1 = boek.staatNu().periodeId!;
    boek.voegTermijnAankoopToe(
      p1,
      { datum: "2026-11-02", bedragPerTermijn: 2000, naam: "Jas", pot: "vast" },
      3,
    );
    boek.verwijderVasteLast(boek.staatNu().vasteLasten[0]!.id);
    expect(boek.staatNu().data[p1]!.uitgaven.map((u) => u.omschrijving)).toEqual(["Jas · 1/3"]);
  });

  it("de eerste termijn bewerken verandert alleen die uitgave", async () => {
    const { boek } = await nieuwBoek();
    boek.startPeriode("2026-10-24", "2026-11-24");
    const p1 = boek.staatNu().periodeId!;
    boek.voegTermijnAankoopToe(
      p1,
      { datum: "2026-11-02", bedragPerTermijn: 2000, naam: "Jas", pot: "vast" },
      3,
    );
    const eerste = boek.staatNu().data[p1]!.uitgaven[0]!;
    boek.wijzigUitgave({ ...eerste, bedrag: 2500, datum: "2026-11-05" });
    expect(boek.staatNu().data[p1]!.uitgaven[0]).toMatchObject({ bedrag: 2500, datum: "2026-11-05" });
    expect(boek.staatNu().vasteLasten[0]).toMatchObject({ standaardBedrag: 2000, termijnHuidig: 2 });
  });

  it("standaardbedrag wijzigen laat een afwijkend periodebedrag staan", async () => {
    const { boek } = await nieuwBoek();
    boek.importeer(START, false);
    boek.startPeriode("2026-10-24", "2026-11-24");
    const [huur, water] = regelsVan(boek);
    boek.wijzigRegel({ ...water!, bedrag: 51000 });
    const lasten = boek.staatNu().vasteLasten;
    const basis = { pot: "vast" as const, termijnHuidig: null, termijnTotaal: null };
    boek.wijzigVasteLast(huur!.vasteLastId!, { ...basis, naam: "Huur", standaardBedrag: 205000 });
    boek.wijzigVasteLast(water!.vasteLastId!, {
      ...lasten[1]!,
      standaardBedrag: 49000,
    });
    expect(regelsVan(boek).map((r) => r.bedrag)).toEqual([205000, 51000, 2000]);
  });

  it("optimistisch: mislukt opslaan blijft zichtbaar en lukt na opnieuw proberen", async () => {
    const { boek, db, stand } = await nieuwBoek();
    boek.startPeriode("2026-10-24", "2026-11-24");
    await rust();
    const pid = boek.staatNu().periodeId!;

    stand.kapot = true;
    const invoer = { datum: "2026-10-25", bedrag: 1250, pot: "vast" as const };
    boek.voegUitgaveToe(pid, { ...invoer, omschrijving: "Jumbo" });
    boek.voegUitgaveToe(pid, { ...invoer, omschrijving: "Slager" });
    await rust();
    expect(boek.staatNu().data[pid]!.uitgaven).toHaveLength(2);
    expect(boek.staatNu().opslag).toEqual({ wachtend: 2, fout: "geen verbinding" });
    expect(db.uitgaven.size).toBe(0);

    stand.kapot = false;
    boek.opnieuwOpslaan();
    await rust();
    expect(boek.staatNu().opslag).toEqual({ wachtend: 0, fout: null });
    expect([...db.uitgaven.values()].map((u) => u.omschrijving)).toEqual(["Jumbo", "Slager"]);
  });

  it("een nieuwe uitgave komt met datum vooraan in de recente omschrijvingen", async () => {
    const { boek } = await nieuwBoek();
    boek.startPeriode("2026-10-24", "2026-11-24");
    await rust();
    boek.voegUitgaveToe(boek.staatNu().periodeId!, {
      datum: "2026-10-25",
      bedrag: 1250,
      pot: "vast",
      omschrijving: "Bakker",
    });
    expect(boek.staatNu().recent[0]).toEqual({
      omschrijving: "Bakker",
      pot: "vast",
      datum: "2026-10-25",
    });
  });

  it("eerste periode begint op startsaldo 0", async () => {
    const { boek, db } = await nieuwBoek();
    boek.startPeriode("2026-10-24", "2026-11-24");
    await rust();
    expect(boek.staatNu().periodes[0]!.startsaldo).toBe(0);
    expect([...db.periodes.values()][0]!.startsaldo).toBe(0);
  });

  it("nieuwe periode neemt standaard het eindsaldo van de vorige over", async () => {
    const { boek, db } = await nieuwBoek();
    boek.importeer(START, false);
    boek.startPeriode("2026-10-24", "2026-11-24");
    const pid = boek.staatNu().periodeId!;
    boek.wijzigStartsaldo(pid, 1900);
    const [huur, water] = regelsVan(boek);
    boek.wijzigRegel({ ...huur!, betaald: true });
    const basis = { datum: "2026-10-25", omschrijving: "Jumbo" };
    boek.voegUitgaveToe(pid, { ...basis, bedrag: 20000, pot: "vast" });
    boek.voegUitgaveToe(pid, { ...basis, bedrag: 4700, pot: "extra" });
    boek.voegUitgaveToe(pid, { ...basis, bedrag: -1000, pot: "persoonlijk" });

    // startsaldo + salaris − (vaste lasten met een V + alle uitgaven)
    const eindsaldo = 1900 + 472049 - (200000 + 20000 + 4700 - 1000);
    expect(boek.eindsaldoLopende()).toBe(eindsaldo);
    // Een vaste last zonder V telt nog niet mee; met een V wel.
    boek.wijzigRegel({ ...water!, betaald: true });
    expect(boek.eindsaldoLopende()).toBe(eindsaldo - 48800);

    expect(boek.startPeriode("2026-11-24", "2026-12-24")).toBeNull();
    const nieuw = boek.staatNu().periodes.at(-1)!;
    expect(nieuw.startsaldo).toBe(eindsaldo - 48800);
    await rust();
    expect(db.periodes.get(nieuw.id)!.startsaldo).toBe(eindsaldo - 48800);
    // De vorige periode houdt zijn eigen startsaldo.
    expect(db.periodes.get(pid)!.startsaldo).toBe(1900);
  });

  it("het startsaldo is bij het starten aan te passen en later te wijzigen", async () => {
    const { boek, db } = await nieuwBoek();
    boek.importeer(START, false);
    boek.startPeriode("2026-10-24", "2026-11-24");
    boek.startPeriode("2026-11-24", "2026-12-24", -2500);
    const p = boek.staatNu().periodes.at(-1)!;
    expect(p.startsaldo).toBe(-2500);
    boek.wijzigStartsaldo(p.id, 1234);
    expect(boek.staatNu().periodes.at(-1)!.startsaldo).toBe(1234);
    await rust();
    expect(db.periodes.get(p.id)!.startsaldo).toBe(1234);
    // Instellingen bewaren werkt de lopende periode bij, maar laat het startsaldo staan.
    boek.bewaarInstellingen({ ...START.instellingen, salaris: 500000 });
    await rust();
    expect(db.periodes.get(p.id)).toMatchObject({ salaris: 500000, startsaldo: 1234 });
  });

  it("export bevat het startsaldo van elke periode", async () => {
    const { boek } = await nieuwBoek();
    boek.startPeriode("2026-10-24", "2026-11-24", 1900);
    boek.startPeriode("2026-11-24", "2026-12-24", -250);
    const json = (await boek.exporteer()) as { periodes: { startdatum: string; startsaldo: number }[] };
    expect(json.periodes.map((p) => [p.startdatum, p.startsaldo])).toEqual([
      ["2026-10-24", 19],
      ["2026-11-24", -2.5],
    ]);
  });

  it("vervangen bij import haalt de oude vaste lasten weg, ook uit de lopende periode", async () => {
    const { boek, db } = await nieuwBoek();
    boek.importeer(START, false);
    boek.startPeriode("2026-10-24", "2026-11-24");
    boek.importeer(
      { ...START, vasteLasten: [{ naam: "Gas", bedrag: 9000, pot: "vast", termijn: null }] },
      true,
    );
    await rust();
    expect(boek.staatNu().vasteLasten.map((v) => v.naam)).toEqual(["Gas"]);
    expect(regelsVan(boek).map((r) => r.naam)).toEqual(["Gas"]);
    expect([...db.lasten.values()].map((v) => v.naam)).toEqual(["Gas"]);
    expect([...db.regels.values()].map((r) => r.naam)).toEqual(["Gas"]);
  });
});

/** localStorage in het geheugen. */
function nepOpslag(): Opslag & { m: Map<string, string> } {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

const UITGAVE = { datum: "2026-11-14", bedrag: 1000, omschrijving: "Bakker", pot: "vast" as const };

describe("Boek bij een storing", () => {
  /** Een boek met een gestarte periode en één uitgave, met momentopname. */
  async function boekMetKopie(gebruiker = "gebruiker-a") {
    const nep = nepBackend();
    const opslag = nepOpslag();
    const boek = new Boek(nep.backend, { gebruiker, opslag, tijdslimiet: 30 });
    await boek.laad();
    boek.importeer(START, false);
    boek.startPeriode("2026-11-13", "2026-12-18", 0);
    boek.voegUitgaveToe(boek.staatNu().periodeId!, UITGAVE);
    await rust();
    return { boek, opslag, ...nep };
  }

  it("bewaart een momentopname na laden en na elke geslaagde schrijfactie", async () => {
    const { opslag, boek } = await boekMetKopie();
    const kopie = leesMomentopname(opslag, "gebruiker-a")!;
    expect(kopie.periodes).toHaveLength(1);
    expect(kopie.data[kopie.periodes[0]!.id]!.uitgaven.map((u) => u.omschrijving)).toEqual([
      "Bakker",
    ]);
    expect(kopie.vasteLasten).toHaveLength(3);
    expect(boek.staatNu().alleenLezen).toBeNull();
  });

  it("ververst de momentopname niet zolang een wijziging nog niet is opgeslagen", async () => {
    const { opslag, boek, stand } = await boekMetKopie();
    stand.kapot = true;
    boek.voegUitgaveToe(boek.staatNu().periodeId!, { ...UITGAVE, omschrijving: "Markt" });
    await rust();
    const kopie = leesMomentopname(opslag, "gebruiker-a")!;
    expect(kopie.data[kopie.periodes[0]!.id]!.uitgaven).toHaveLength(1);
    stand.kapot = false;
    boek.opnieuwOpslaan();
    await rust();
    const daarna = leesMomentopname(opslag, "gebruiker-a")!;
    expect(daarna.data[daarna.periodes[0]!.id]!.uitgaven).toHaveLength(2);
  });

  it("toont bij een time-out de momentopname, alleen lezen", async () => {
    const { backend, opslag, stand, geschreven } = await boekMetKopie();
    stand.storing = "hangen";
    const boek = new Boek(backend, { gebruiker: "gebruiker-a", opslag, tijdslimiet: 30 });
    await boek.laad();
    const s = boek.staatNu();
    expect(s.fase).toBe("klaar");
    expect(s.alleenLezen?.bewaardOp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(s.data[s.periodeId!]!.uitgaven.map((u) => u.omschrijving)).toEqual(["Bakker"]);
    expect(boek.magSchrijven).toBe(false);

    // Niets wijzigt en er gaat niets in de wachtrij.
    const voor = geschreven.aantal;
    boek.voegUitgaveToe(s.periodeId!, UITGAVE);
    boek.wijzigRegel({ ...s.data[s.periodeId!]!.regels[0]!, betaald: true });
    boek.bewaarInstellingen({ salaris: 1, verdeling: s.instellingen.verdeling, weekStartDag: 0 });
    boek.wijzigStartsaldo(s.periodeId!, 500);
    boek.importeer(START, true);
    expect(boek.startPeriode("2026-12-18", "2027-01-18")).toMatch(/Geen verbinding/);
    await rust();
    expect(boek.staatNu()).toBe(s);
    expect(geschreven.aantal).toBe(voor);
    await expect(boek.exporteer()).rejects.toThrow();
  });

  it("toont de momentopname ook bij een netwerkfout", async () => {
    const { backend, opslag, stand } = await boekMetKopie();
    stand.storing = "fout";
    const boek = new Boek(backend, { gebruiker: "gebruiker-a", opslag, tijdslimiet: 30 });
    await boek.laad();
    expect(boek.staatNu().alleenLezen).not.toBeNull();
  });

  it("geeft zonder momentopname de storing als fout", async () => {
    const nep = nepBackend();
    nep.stand.storing = "hangen";
    const boek = new Boek(nep.backend, { gebruiker: "a", opslag: nepOpslag(), tijdslimiet: 30 });
    await boek.laad();
    expect(boek.staatNu()).toMatchObject({ fase: "fout", laadStoring: true, alleenLezen: null });
  });

  it("gebruikt de momentopname niet bij een fout die geen storing is", async () => {
    const { backend, opslag, stand } = await boekMetKopie();
    stand.storing = "kapot";
    const boek = new Boek(backend, { gebruiker: "gebruiker-a", opslag, tijdslimiet: 30 });
    await boek.laad();
    expect(boek.staatNu()).toMatchObject({ fase: "fout", laadStoring: false, alleenLezen: null });
  });

  it("gebruikt de momentopname van een ander account niet, en wist hem", async () => {
    const { backend, opslag, stand } = await boekMetKopie("gebruiker-a");
    stand.storing = "hangen";
    const boek = new Boek(backend, { gebruiker: "gebruiker-b", opslag, tijdslimiet: 30 });
    await boek.laad();
    expect(boek.staatNu()).toMatchObject({ fase: "fout", alleenLezen: null });
    expect(opslag.m.has(MOMENTOPNAME_SLEUTEL)).toBe(false);
  });

  it("laadt na herstel de verse gegevens en kan dan weer schrijven", async () => {
    const { backend, opslag, stand, db } = await boekMetKopie();
    stand.storing = "hangen";
    const boek = new Boek(backend, { gebruiker: "gebruiker-a", opslag, tijdslimiet: 30 });
    await boek.laad();
    const kopie = boek.staatNu();

    // Nog steeds storing: de momentopname blijft staan.
    await boek.laad({ stil: true });
    expect(boek.staatNu().alleenLezen).not.toBeNull();
    expect(boek.staatNu().data).toBe(kopie.data);

    // Intussen is er op een ander toestel iets bijgekomen.
    const pid = kopie.periodeId!;
    db.uitgaven.set("u2", {
      ...UITGAVE,
      id: "u2",
      periodeId: pid,
      omschrijving: "Markt",
      aangemaaktOp: "2026-11-15T10:00:00Z",
    });
    stand.storing = "uit";
    const bezig = boek.laad({ stil: true });
    expect(boek.staatNu()).toMatchObject({ opnieuwBezig: true, fase: "klaar" });
    await bezig;
    const s = boek.staatNu();
    expect(s).toMatchObject({ alleenLezen: null, opnieuwBezig: false, fase: "klaar" });
    expect(s.data[pid]!.uitgaven).toHaveLength(2);
    expect(boek.magSchrijven).toBe(true);
    boek.voegUitgaveToe(pid, UITGAVE);
    await rust();
    expect(db.uitgaven.size).toBe(3);
  });

  it("bladert alleen lezen alleen naar periodes in de momentopname", async () => {
    const { backend, opslag, stand, boek: eerste } = await boekMetKopie();
    eerste.startPeriode("2026-12-18", "2027-01-18", 0);
    await rust();
    const oud = eerste.staatNu().periodes[0]!.id;
    // Een vers geladen boek heeft alleen de lopende periode in de momentopname.
    const vers = new Boek(backend, { gebruiker: "gebruiker-a", opslag, tijdslimiet: 30 });
    await vers.laad();
    stand.storing = "hangen";
    const boek = new Boek(backend, { gebruiker: "gebruiker-a", opslag, tijdslimiet: 30 });
    await boek.laad();
    const lopende = boek.staatNu().periodeId;
    await boek.kiesPeriode(oud);
    expect(boek.staatNu().periodeId).toBe(lopende);
    expect(boek.staatNu().periodeLaden).toBe(false);
  });
});

describe("Boek: uitgaven na de nieuwe startdatum", () => {
  /**
   * De controlesom uit de echte situatie, zonder namen: startsaldo 19,37,
   * salaris 4.720,49, betaalde vaste lasten 2.864,67 en 1.574,68 aan
   * uitgaven, waarvan 222,23 op de dag van het nieuwe salaris.
   */
  async function situatie() {
    const nep = await nieuwBoek();
    const { boek } = nep;
    boek.importeer(
      {
        instellingen: { salaris: 472049, verdeling: { vast: 62, persoonlijk: 25, extra: 13 }, weekStartDag: 1 },
        vasteLasten: [{ naam: "Post A", bedrag: 286467, pot: "vast", termijn: null }],
        winkels: [],
      },
      false,
    );
    expect(boek.startPeriode("2026-11-13", "2026-12-18", 1937)).toBeNull();
    const vorige = boek.staatNu().periodeId!;
    boek.wijzigRegel({ ...regelsVan(boek)[0]!, betaald: true });
    const invoer = (datum: string, bedrag: number, omschrijving: string) =>
      boek.voegUitgaveToe(vorige, { datum, bedrag, omschrijving, pot: "vast" });
    invoer("2026-11-20", 100000, "Winkel A");
    invoer("2026-12-01", 35245, "Winkel B");
    invoer("2026-12-14", 20000, "Winkel C");
    invoer("2026-12-14", 2223, "Winkel D");
    return { ...nep, vorige };
  }

  it("controlesom: eindsaldo 300,51 bij houden, voorstel 522,74 bij verplaatsen", async () => {
    const { boek } = await situatie();
    expect(boek.eindsaldoLopende()).toBe(30051);
    expect(boek.eindsaldoLopende("2026-12-14")).toBe(52274);
    const na = boek.uitgavenNaStart("2026-12-14");
    expect(na.map((u) => u.omschrijving)).toEqual(["Winkel C", "Winkel D"]);
    expect(na.reduce((s, u) => s + u.bedrag, 0)).toBe(22223);
    expect(boek.uitgavenNaStart("2026-12-15")).toEqual([]);
  });

  it("houden: de uitgaven blijven in de vorige periode, in de laatste week", async () => {
    const { boek, db, vorige } = await situatie();
    expect(boek.startPeriode("2026-12-14", "2027-01-18")).toBeNull();
    const s = boek.staatNu();
    const nieuw = s.periodeId!;
    expect(s.periodes.find((p) => p.id === vorige)?.einddatum).toBe("2026-12-13");
    expect(s.data[vorige]!.uitgaven).toHaveLength(4);
    expect(s.data[nieuw]!.uitgaven).toEqual([]);
    // Het startsaldo is het eindsaldo met deze uitgaven erbij.
    expect(s.periodes.find((p) => p.id === nieuw)?.startsaldo).toBe(30051);
    await rust();
    expect([...db.uitgaven.values()].every((u) => u.periodeId === vorige)).toBe(true);
    // Het eindsaldo van de vorige periode is niet veranderd.
    const p = s.periodes.find((x) => x.id === vorige)!;
    const o = berekenOverzicht(p, s.data[vorige]!.regels, s.data[vorige]!.uitgaven, {
      vandaag: "2026-12-14",
      afgesloten: true,
    });
    expect(o.saldo.saldo).toBe(30051);
    expect(o.weken.at(-1)!.uitgaven.map((u) => u.omschrijving)).toEqual(["Winkel C", "Winkel D"]);
  });

  it("verplaatsen: de uitgaven gaan naar de nieuwe periode en tellen niet dubbel", async () => {
    const { boek, db, backend, vorige } = await situatie();
    expect(
      boek.startPeriode("2026-12-14", "2027-01-18", undefined, { verplaatsUitgaven: true }),
    ).toBeNull();
    const s = boek.staatNu();
    const nieuw = s.periodeId!;
    expect(s.data[vorige]!.uitgaven.map((u) => u.omschrijving)).toEqual(["Winkel A", "Winkel B"]);
    expect(s.data[nieuw]!.uitgaven.map((u) => [u.omschrijving, u.periodeId, u.datum])).toEqual([
      ["Winkel C", nieuw, "2026-12-14"],
      ["Winkel D", nieuw, "2026-12-14"],
    ]);
    const nieuwePeriode = s.periodes.find((p) => p.id === nieuw)!;
    expect(nieuwePeriode.startsaldo).toBe(52274);

    // Saldo van de nieuwe periode: 522,74 + salaris − 222,23, geen vaste last afgevinkt.
    const d = s.data[nieuw]!;
    expect(berekenSaldo(nieuwePeriode, d.regels, d.uitgaven).saldo).toBe(52274 + 472049 - 22223);
    // Samen met de vorige periode gaan ze er precies één keer af.
    const vorigePeriode = s.periodes.find((p) => p.id === vorige)!;
    const dv = s.data[vorige]!;
    expect(berekenSaldo(vorigePeriode, dv.regels, dv.uitgaven).saldo).toBe(52274);

    await rust();
    const opgeslagen = [...db.uitgaven.values()];
    expect(opgeslagen.filter((u) => u.periodeId === nieuw)).toHaveLength(2);
    expect(opgeslagen.filter((u) => u.periodeId === vorige)).toHaveLength(2);
    // Na opnieuw laden staan ze nog steeds in de nieuwe periode.
    const opnieuw = new Boek(backend);
    await opnieuw.laad();
    expect(opnieuw.staatNu().data[nieuw]!.uitgaven).toHaveLength(2);
  });

  it("een zelf ingevuld startsaldo blijft staan, ook bij verplaatsen", async () => {
    const { boek } = await situatie();
    boek.startPeriode("2026-12-14", "2027-01-18", 40000, { verplaatsUitgaven: true });
    expect(boek.staatNu().periodes.at(-1)!.startsaldo).toBe(40000);
  });

  // --- sparen --------------------------------------------------------------

  const spaarUitgaven = (boek: Boek, periodeId: string) =>
    boek.staatNu().data[periodeId]!.uitgaven.filter((u) => u.omschrijving === "Naar spaarrekening");

  it("controlesom sparen: voorstel 300,51; 300,00 sparen geeft startsaldo 0,51", async () => {
    const { boek, vorige } = await situatie();
    const ruimte = boek.spaarRuimteLopende()!;
    expect(ruimte.eindsaldo).toBe(30051);
    expect(spaarVoorstel(ruimte.eindsaldo)).toBe("300,51");
    expect(
      boek.startPeriode("2026-12-14", "2027-01-18", undefined, { spaarbedrag: 30000 }),
    ).toBeNull();
    expect(boek.staatNu().periodes.at(-1)!.startsaldo).toBe(51);
    // Alles uit Extra, op de ingekorte einddatum.
    expect(spaarUitgaven(boek, vorige).map((u) => [u.pot, u.bedrag, u.datum])).toEqual([
      ["extra", 30000, "2026-12-13"],
    ]);
  });

  it("met het vooraf ingevulde bedrag begint de nieuwe periode op 0,00", async () => {
    const { boek } = await situatie();
    boek.startPeriode("2026-12-14", "2027-01-18", undefined, { spaarbedrag: 30051 });
    expect(boek.staatNu().periodes.at(-1)!.startsaldo).toBe(0);
  });

  it("houden: boekt per pot in de laatste week; eindsaldo en potten gaan omlaag", async () => {
    const { boek, db, vorige } = await situatie();
    // Persoonlijk een kleine uitgave, zodat de verdeling over twee potten loopt.
    boek.voegUitgaveToe(vorige, {
      datum: "2026-11-25",
      bedrag: 2000,
      omschrijving: "Winkel E",
      pot: "persoonlijk",
    });
    const voor = boek.spaarRuimteLopende()!;
    const spaar = voor.extra + 5000;
    boek.startPeriode("2026-12-14", "2027-01-18", undefined, { spaarbedrag: spaar });
    const s = boek.staatNu();
    expect(spaarUitgaven(boek, vorige).map((u) => [u.pot, u.bedrag])).toEqual([
      ["extra", voor.extra],
      ["persoonlijk", 5000],
    ]);
    expect(s.periodes.at(-1)!.startsaldo).toBe(voor.eindsaldo - spaar);
    // De vorige periode: eindsaldo met het spaarbedrag verlaagd, Extra op nul.
    const p = s.periodes.find((x) => x.id === vorige)!;
    const d = s.data[vorige]!;
    const o = berekenOverzicht(p, d.regels, d.uitgaven, {
      vandaag: "2026-12-14",
      afgesloten: true,
    });
    expect(o.saldo.saldo).toBe(voor.eindsaldo - spaar);
    expect(o.extra.over).toBe(0);
    expect(o.persoonlijk.over).toBe(voor.persoonlijk - 5000);
    // In de laatste week, naast de uitgaven die er bewust staan.
    expect(o.weken.at(-1)!.uitgaven.map((u) => u.omschrijving)).toEqual([
      "Naar spaarrekening",
      "Naar spaarrekening",
      "Winkel C",
      "Winkel D",
    ]);
    await rust();
    const opgeslagen = [...db.uitgaven.values()];
    expect(opgeslagen.filter((u) => u.omschrijving === "Naar spaarrekening")).toHaveLength(2);
  });

  it("verplaatsen: de verplaatste uitgaven tellen niet mee in de spaarruimte", async () => {
    const { boek, vorige } = await situatie();
    const houden = boek.spaarRuimteLopende()!;
    const verplaatsen = boek.spaarRuimteLopende("2026-12-14")!;
    expect(verplaatsen.eindsaldo).toBe(52274);
    expect(verplaatsen.vast).toBe(houden.vast + 22223);
    expect(verplaatsen.extra).toBe(houden.extra);
    boek.startPeriode("2026-12-14", "2027-01-18", undefined, {
      verplaatsUitgaven: true,
      spaarbedrag: 50000,
    });
    const s = boek.staatNu();
    expect(s.periodes.at(-1)!.startsaldo).toBe(2274);
    const v = verdeelSpaarbedrag(50000, verplaatsen);
    expect(spaarUitgaven(boek, vorige).map((u) => [u.pot, u.bedrag])).toEqual(
      spaarBoekingen(v).map((b) => [b.pot, b.bedrag]),
    );
    // Niets ervan in de nieuwe periode; de verplaatste uitgaven wel.
    expect(s.data[s.periodeId!]!.uitgaven.map((u) => u.omschrijving)).toEqual([
      "Winkel C",
      "Winkel D",
    ]);
    const p = s.periodes.find((x) => x.id === vorige)!;
    const d = s.data[vorige]!;
    expect(berekenSaldo(p, d.regels, d.uitgaven).saldo).toBe(52274 - 50000);
  });

  it("spaarbedrag 0 of niet opgegeven: er wordt niets geboekt", async () => {
    for (const opties of [{}, { spaarbedrag: 0 }]) {
      const { boek, vorige } = await situatie();
      boek.startPeriode("2026-12-14", "2027-01-18", undefined, opties);
      expect(spaarUitgaven(boek, vorige)).toEqual([]);
      expect(boek.staatNu().periodes.at(-1)!.startsaldo).toBe(30051);
    }
  });

  it("een zelf ingevuld startsaldo blijft staan, ook bij sparen", async () => {
    const { boek } = await situatie();
    boek.startPeriode("2026-12-14", "2027-01-18", -1500, { spaarbedrag: 30000 });
    expect(boek.staatNu().periodes.at(-1)!.startsaldo).toBe(-1500);
  });

  it("slaat op in volgorde: spaarboekingen, inkorten, nieuwe periode", async () => {
    const { boek, backend } = await situatie();
    await rust();
    const volgorde: string[] = [];
    const bewaarUitgave = backend.bewaarUitgave.bind(backend);
    const bewaarPeriode = backend.bewaarPeriode.bind(backend);
    backend.bewaarUitgave = async (u) => {
      volgorde.push(`uitgave ${u.omschrijving}`);
      return bewaarUitgave(u);
    };
    backend.bewaarPeriode = async (p) => {
      volgorde.push(`periode ${p.startdatum} t/m ${p.einddatum}`);
      return bewaarPeriode(p);
    };
    boek.startPeriode("2026-12-14", "2027-01-18", undefined, { spaarbedrag: 30051 });
    await rust();
    expect(volgorde).toEqual([
      "uitgave Naar spaarrekening",
      "periode 2026-11-13 t/m 2026-12-13",
      "periode 2026-12-14 t/m 2027-01-17",
    ]);
  });
});
