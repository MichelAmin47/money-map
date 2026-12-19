import { plusDagen, type ISODatum } from "../logica/datum";
import { naarEuro, type Centen } from "../logica/geld";
import { berekenSaldo, uitgavenVanaf, type Periode, type RecenteUitgave, type Uitgave } from "../logica/overzicht";
import { STANDAARD_VERDELING, type Pot, type WeekPot } from "../logica/potten";
import {
  SPAAR_OMSCHRIJVING,
  spaarBoekingen,
  spaarRuimte,
  verdeelSpaarbedrag,
  type SpaarRuimte,
} from "../logica/sparen";
import { importSleutel, type Startdata } from "../logica/startdata";
import {
  bouwNieuwePeriode,
  eersteTermijnOmschrijving,
  zoekVolgendeTermijnen,
  type PeriodeRegel,
  type VasteLast,
} from "../logica/termijnen";
import { WEEKDAGEN } from "../logica/datum";
import type { Backend, Basis, Instellingen, PeriodeData } from "./backend";
import { bewaarMomentopname, leesMomentopname, type Opslag } from "./momentopname";
import { isStoring, metTijdslimiet, TIJDSLIMIET_MS } from "./tijdslimiet";
import { Wachtrij, type OpslagStatus } from "./wachtrij";

export interface Staat {
  fase: "laden" | "klaar" | "fout";
  laadFout: string | null;
  /** De fout bij het laden was een storing (geen antwoord of geen verbinding). */
  laadStoring: boolean;
  /**
   * Gezet als het laden niet lukte en de app de momentopname toont. Alles is
   * dan alleen lezen en er gaat niets naar de server.
   */
  alleenLezen: { bewaardOp: string } | null;
  /** Een nieuwe poging om te laden loopt (op de achtergrond of na een tik). */
  opnieuwBezig: boolean;
  instellingen: Instellingen;
  vasteLasten: VasteLast[];
  /** Oplopend op startdatum; de laatste is de lopende periode. */
  periodes: Periode[];
  /** De periode die nu in beeld is. */
  periodeId: string | null;
  data: Record<string, PeriodeData>;
  periodeLaden: boolean;
  recent: RecenteUitgave[];
  /** Oude periodes die na bevestiging bewerkbaar zijn gemaakt. */
  ontgrendeld: string[];
  opslag: OpslagStatus;
}

export interface VasteLastInvoer {
  naam: string;
  standaardBedrag: Centen;
  pot: WeekPot;
  termijnHuidig: number | null;
  termijnTotaal: number | null;
}

export interface UitgaveInvoer {
  datum: ISODatum;
  bedrag: Centen;
  omschrijving: string;
  pot: Pot;
}

export const STANDAARD_INSTELLINGEN: Instellingen = {
  salaris: 0,
  verdeling: STANDAARD_VERDELING,
  weekStartDag: 6,
  winkels: [],
};

export interface BoekOpties {
  /** De user_id; de momentopname hoort bij deze gebruiker. */
  gebruiker?: string;
  /** Waar de momentopname staat (localStorage). Zonder opslag geen momentopname. */
  opslag?: Opslag | null;
  /** Hoe lang laden mag duren voordat het als storing telt. */
  tijdslimiet?: number;
}

const nieuwId = (): string => crypto.randomUUID();

const LEEG: PeriodeData = { regels: [], uitgaven: [] };

/**
 * De toestand van de app plus alle acties. Elke actie past de toestand meteen
 * aan (optimistisch) en zet het opslaan in de wachtrij.
 */
export class Boek {
  private staat: Staat = {
    fase: "laden",
    laadFout: null,
    laadStoring: false,
    alleenLezen: null,
    opnieuwBezig: false,
    instellingen: STANDAARD_INSTELLINGEN,
    vasteLasten: [],
    periodes: [],
    periodeId: null,
    data: {},
    periodeLaden: false,
    recent: [],
    ontgrendeld: [],
    opslag: { wachtend: 0, fout: null },
  };
  private luisteraars = new Set<() => void>();
  private wachtrij = new Wachtrij((opslag) => {
    this.zet({ opslag });
    // Alles is opgeslagen: de toestand is gelijk aan die op de server.
    if (opslag.wachtend === 0 && !opslag.fout) this.bewaarMomentopname();
  });
  private laadPoging = 0;
  private gebruiker: string | null;
  private opslag: Opslag | null;
  private tijdslimiet: number;

  constructor(
    private backend: Backend,
    opties: BoekOpties = {},
  ) {
    this.gebruiker = opties.gebruiker ?? null;
    this.opslag = opties.opslag ?? null;
    this.tijdslimiet = opties.tijdslimiet ?? TIJDSLIMIET_MS;
  }

  // --- koppeling met React (useSyncExternalStore) --------------------------

  abonneer = (fn: () => void): (() => void) => {
    this.luisteraars.add(fn);
    return () => this.luisteraars.delete(fn);
  };

  staatNu = (): Staat => this.staat;

  private zet(deel: Partial<Staat>): void {
    this.staat = { ...this.staat, ...deel };
    this.luisteraars.forEach((fn) => fn());
  }

  private zetData(periodeId: string, wijzig: (d: PeriodeData) => PeriodeData): void {
    const huidig = this.staat.data[periodeId] ?? LEEG;
    this.zet({ data: { ...this.staat.data, [periodeId]: wijzig(huidig) } });
  }

  private bewaar(taak: (b: Backend) => Promise<void>): void {
    // Vangnet: in de alleen-lezen-weergave komt er niets in de wachtrij.
    if (!this.magSchrijven) return;
    this.wachtrij.voegToe(() => taak(this.backend));
  }

  /** Wijzigen mag alleen met verse gegevens, niet in de alleen-lezen-weergave. */
  get magSchrijven(): boolean {
    return this.staat.fase === "klaar" && !this.staat.alleenLezen;
  }

  /**
   * Bewaart de huidige gegevens als momentopname, maar alleen als ze gelijk
   * zijn aan die op de server: geladen, niet uit de momentopname zelf, en
   * zonder wachtende wijzigingen.
   */
  private bewaarMomentopname(): void {
    const s = this.staat;
    if (!this.gebruiker || !this.opslag) return;
    if (!this.magSchrijven || this.wachtrij.status.wachtend > 0) return;
    bewaarMomentopname(this.opslag, {
      versie: 1,
      gebruiker: this.gebruiker,
      bewaardOp: new Date().toISOString(),
      instellingen: s.instellingen,
      vasteLasten: s.vasteLasten,
      periodes: s.periodes,
      data: s.data,
    });
  }

  // --- afgeleiden ----------------------------------------------------------

  get lopende(): Periode | null {
    return this.staat.periodes.at(-1) ?? null;
  }

  // --- laden ---------------------------------------------------------------

  /**
   * Haalt de basis en de lopende periode op, met een tijdslimiet. Lukt dat
   * niet door een storing en is er een momentopname van deze gebruiker, dan
   * toont de app die alleen-lezen. Met `stil` blijft het huidige scherm staan
   * tijdens de poging (opnieuw proberen, ook op de achtergrond).
   */
  async laad({ stil = false }: { stil?: boolean } = {}): Promise<void> {
    // Wachtende wijzigingen gaan nooit verloren door opnieuw te laden.
    if (this.wachtrij.status.wachtend > 0) return;
    if (stil && this.staat.opnieuwBezig) return;
    const poging = ++this.laadPoging;
    const vorigePeriode = this.staat.periodeId;
    if (stil) this.zet({ opnieuwBezig: true });
    else this.zet({ fase: "laden", laadFout: null, laadStoring: false });
    try {
      const { basis, data } = await metTijdslimiet(this.haalOp(), this.tijdslimiet);
      if (poging !== this.laadPoging) return;
      const lopende = basis.periodes.at(-1) ?? null;
      this.zet({
        fase: "klaar",
        laadFout: null,
        laadStoring: false,
        alleenLezen: null,
        opnieuwBezig: false,
        instellingen: basis.instellingen ?? STANDAARD_INSTELLINGEN,
        vasteLasten: basis.vasteLasten,
        periodes: basis.periodes,
        periodeId: lopende?.id ?? null,
        data,
        recent: basis.recent,
        ontgrendeld: [],
      });
      this.bewaarMomentopname();
      // Na herstel verder in de periode die in beeld was.
      if (vorigePeriode && vorigePeriode !== lopende?.id) {
        if (basis.periodes.some((p) => p.id === vorigePeriode)) void this.kiesPeriode(vorigePeriode);
      }
    } catch (e) {
      if (poging !== this.laadPoging) return;
      const storing = isStoring(e);
      if (this.staat.alleenLezen) {
        // Nog steeds geen verbinding: de momentopname blijft in beeld.
        this.zet({ opnieuwBezig: false });
        return;
      }
      const kopie =
        storing && this.gebruiker ? leesMomentopname(this.opslag, this.gebruiker) : null;
      if (kopie) {
        this.zet({
          fase: "klaar",
          laadFout: null,
          laadStoring: false,
          alleenLezen: { bewaardOp: kopie.bewaardOp },
          opnieuwBezig: false,
          instellingen: kopie.instellingen,
          vasteLasten: kopie.vasteLasten,
          periodes: kopie.periodes,
          periodeId: kopie.periodes.at(-1)?.id ?? null,
          data: kopie.data,
          recent: [],
          ontgrendeld: [],
        });
        return;
      }
      this.zet({
        fase: "fout",
        laadFout: e instanceof Error ? e.message : String(e),
        laadStoring: storing,
        opnieuwBezig: false,
      });
    }
  }

  private async haalOp(): Promise<{ basis: Basis; data: Record<string, PeriodeData> }> {
    const basis = await this.backend.laadBasis();
    const lopende = basis.periodes.at(-1) ?? null;
    const data: Record<string, PeriodeData> = {};
    if (lopende) data[lopende.id] = await this.backend.laadPeriode(lopende.id);
    return { basis, data };
  }

  async kiesPeriode(id: string): Promise<void> {
    // Alleen lezen: alleen periodes die in de momentopname zitten.
    if (this.staat.alleenLezen && !this.staat.data[id]) return;
    this.zet({ periodeId: id });
    if (this.staat.data[id]) return;
    this.zet({ periodeLaden: true });
    try {
      const d = await this.backend.laadPeriode(id);
      this.zet({ data: { ...this.staat.data, [id]: d }, periodeLaden: false });
      this.bewaarMomentopname();
    } catch (e) {
      this.zet({
        periodeLaden: false,
        periodeId: this.lopende?.id ?? null,
        opslag: {
          ...this.staat.opslag,
          fout: `Periode ophalen lukte niet: ${e instanceof Error ? e.message : String(e)}`,
        },
      });
    }
  }

  ontgrendel(periodeId: string): void {
    if (!this.magSchrijven) return;
    this.zet({ ontgrendeld: [...this.staat.ontgrendeld, periodeId] });
  }

  opnieuwOpslaan = (): void => this.wachtrij.opnieuw();

  // --- instellingen --------------------------------------------------------

  /** Bewaart de instellingen; ze gelden ook meteen voor de lopende periode. */
  bewaarInstellingen(nieuw: Omit<Instellingen, "winkels">): void {
    if (!this.magSchrijven) return;
    const instellingen: Instellingen = { ...nieuw, winkels: this.staat.instellingen.winkels };
    this.zet({ instellingen });
    this.bewaar((b) => b.bewaarInstellingen(instellingen));
    this.werkLopendeBij(instellingen);
  }

  private werkLopendeBij(i: Instellingen): void {
    const lopende = this.lopende;
    if (!lopende) return;
    const periode: Periode = {
      ...lopende,
      salaris: i.salaris,
      verdeling: i.verdeling,
      weekStartDag: i.weekStartDag,
    };
    this.zet({ periodes: this.staat.periodes.map((p) => (p.id === periode.id ? periode : p)) });
    this.bewaar((b) => b.bewaarPeriode(periode));
  }

  // --- periodes ------------------------------------------------------------

  /**
   * Het saldo van de lopende periode op dit moment: het voorstel voor het
   * startsaldo van de volgende periode. Zonder periode is het 0.
   *
   * Met `zonderVanaf` tellen de uitgaven met een datum op of na die datum niet
   * mee: die gaan naar de nieuwe periode en zouden anders dubbel van het saldo
   * afgaan.
   */
  eindsaldoLopende(zonderVanaf?: ISODatum): Centen {
    const lopende = this.lopende;
    if (!lopende) return 0;
    const d = this.staat.data[lopende.id] ?? LEEG;
    const uitgaven =
      zonderVanaf === undefined ? d.uitgaven : d.uitgaven.filter((u) => u.datum < zonderVanaf);
    return berekenSaldo(lopende, d.regels, uitgaven).saldo;
  }

  /**
   * Wat er in de lopende periode over is per pot, plus het eindsaldo: de
   * ruimte voor de stap Sparen. Met `zonderVanaf` tellen de uitgaven op of na
   * die datum niet mee (ze gaan naar de nieuwe periode). Null zonder periode.
   */
  spaarRuimteLopende(zonderVanaf?: ISODatum): SpaarRuimte | null {
    const lopende = this.lopende;
    if (!lopende) return null;
    const d = this.staat.data[lopende.id] ?? LEEG;
    const uitgaven =
      zonderVanaf === undefined ? d.uitgaven : d.uitgaven.filter((u) => u.datum < zonderVanaf);
    return spaarRuimte(lopende, d.regels, uitgaven);
  }

  /**
   * De uitgaven van de lopende periode met een datum op of na `startdatum`:
   * bij een nieuwe periode met die startdatum de vraag of ze mee moeten.
   */
  uitgavenNaStart(startdatum: ISODatum): Uitgave[] {
    const lopende = this.lopende;
    if (!lopende) return [];
    return uitgavenVanaf(this.staat.data[lopende.id]?.uitgaven ?? [], startdatum);
  }

  /** Past het startsaldo van een periode aan (het saldo in de kop rekent ermee). */
  wijzigStartsaldo(periodeId: string, startsaldo: Centen): void {
    if (!this.magSchrijven) return;
    const oud = this.staat.periodes.find((p) => p.id === periodeId);
    if (!oud || oud.startsaldo === startsaldo) return;
    const periode: Periode = { ...oud, startsaldo };
    this.zet({ periodes: this.staat.periodes.map((p) => (p.id === periodeId ? periode : p)) });
    this.bewaar((b) => b.bewaarPeriode(periode));
  }

  /**
   * Start een nieuwe periode. Zonder `startsaldo` begint hij op het eindsaldo
   * van de vorige periode (of op 0 als die er niet is). Geeft een foutmelding
   * terug, of null als het gelukt is.
   *
   * Uitgaven in de vorige periode met een datum op of na de startdatum blijven
   * standaard daar (de gebruiker zet ze er soms bewust in); ze tellen dan in
   * de laatste week. Met `verplaatsUitgaven` gaan ze naar de nieuwe periode,
   * en telt het voorgestelde startsaldo ze niet mee.
   *
   * Met `spaarbedrag` gaat dat bedrag naar de spaarrekening: het wordt over
   * de potten van de vorige periode verdeeld (`verdeelSpaarbedrag`) en per pot
   * als uitgave "Naar spaarrekening" op de (ingekorte) einddatum geboekt. Het
   * voorgestelde startsaldo is dan het eindsaldo min het spaarbedrag.
   */
  startPeriode(
    startdatum: ISODatum,
    volgendeSalarisdatum: ISODatum,
    startsaldo?: Centen,
    {
      verplaatsUitgaven = false,
      spaarbedrag = 0,
    }: { verplaatsUitgaven?: boolean; spaarbedrag?: Centen } = {},
  ): string | null {
    if (!this.magSchrijven) return "Geen verbinding: je kunt nu alleen kijken.";
    const vorige = this.lopende;
    if (volgendeSalarisdatum <= startdatum) {
      return "De volgende salarisdatum moet na de startdatum liggen.";
    }
    if (vorige && startdatum <= vorige.startdatum) {
      return "De startdatum moet na de start van de lopende periode liggen.";
    }

    // Kwam het salaris eerder dan verwacht, dan eindigt de vorige periode de
    // dag ervoor, zodat geen week in twee periodes meetelt.
    const ingekort =
      vorige && vorige.einddatum >= startdatum
        ? { ...vorige, einddatum: plusDagen(startdatum, -1) }
        : null;

    // Sparen: per pot één uitgave in de vorige periode, in de laatste week.
    const ruimte = this.spaarRuimteLopende(verplaatsUitgaven ? startdatum : undefined);
    const nu = new Date().toISOString();
    const gespaard: Uitgave[] =
      vorige && ruimte && spaarbedrag > 0
        ? spaarBoekingen(verdeelSpaarbedrag(spaarbedrag, ruimte)).map((b) => ({
            id: nieuwId(),
            periodeId: vorige.id,
            datum: (ingekort ?? vorige).einddatum,
            bedrag: b.bedrag,
            omschrijving: SPAAR_OMSCHRIJVING,
            pot: b.pot,
            aangemaaktOp: nu,
          }))
        : [];
    const gespaardTotaal = gespaard.reduce((t, u) => t + u.bedrag, 0);

    const i = this.staat.instellingen;
    const periode: Periode = {
      id: nieuwId(),
      startdatum,
      einddatum: plusDagen(volgendeSalarisdatum, -1),
      salaris: i.salaris,
      verdeling: i.verdeling,
      weekStartDag: i.weekStartDag,
      startsaldo:
        startsaldo ??
        this.eindsaldoLopende(verplaatsUitgaven ? startdatum : undefined) - gespaardTotaal,
    };
    const verplaatst: Uitgave[] =
      vorige && verplaatsUitgaven
        ? this.uitgavenNaStart(startdatum).map((u) => ({ ...u, periodeId: periode.id }))
        : [];
    const verplaatstIds = new Set(verplaatst.map((u) => u.id));
    const vorigeData = vorige ? this.staat.data[vorige.id] : undefined;
    const vorigeRegels = vorige ? (this.staat.data[vorige.id]?.regels ?? []) : [];
    const { regels, gewijzigd } = bouwNieuwePeriode(
      this.staat.vasteLasten,
      vorigeRegels,
      periode.id,
      nieuwId,
    );

    this.zet({
      periodes: [
        ...this.staat.periodes.map((p) => (ingekort && p.id === ingekort.id ? ingekort : p)),
        periode,
      ],
      periodeId: periode.id,
      vasteLasten: this.staat.vasteLasten.map((v) => gewijzigd.find((g) => g.id === v.id) ?? v),
      data: {
        ...this.staat.data,
        ...(vorige && vorigeData && (verplaatst.length > 0 || gespaard.length > 0)
          ? {
              [vorige.id]: {
                ...vorigeData,
                uitgaven: [
                  ...vorigeData.uitgaven.filter((u) => !verplaatstIds.has(u.id)),
                  ...gespaard,
                ],
              },
            }
          : {}),
        [periode.id]: { regels, uitgaven: verplaatst },
      },
    });
    this.bewaar(async (b) => {
      // Eerst de spaarboekingen in de vorige periode, dan het inkorten, dan
      // de nieuwe periode.
      for (const u of gespaard) await b.bewaarUitgave(u);
      if (ingekort) await b.bewaarPeriode(ingekort);
      await b.bewaarPeriode(periode);
      await b.bewaarRegels(regels);
      await b.bewaarVasteLasten(gewijzigd);
      // Pas na de nieuwe periode: de uitgave verwijst naar zijn periode_id.
      for (const u of verplaatst) await b.bewaarUitgave(u);
    });
    return null;
  }

  // --- uitgaven ------------------------------------------------------------

  voegUitgaveToe(periodeId: string, invoer: UitgaveInvoer): void {
    if (!this.magSchrijven) return;
    const uitgave: Uitgave = {
      ...invoer,
      id: nieuwId(),
      periodeId,
      aangemaaktOp: new Date().toISOString(),
    };
    this.zetData(periodeId, (d) => ({ ...d, uitgaven: [...d.uitgaven, uitgave] }));
    this.zet({
      recent: [
        { omschrijving: uitgave.omschrijving, pot: uitgave.pot, datum: uitgave.datum },
        ...this.staat.recent,
      ],
    });
    this.bewaar((b) => b.bewaarUitgave(uitgave));
  }

  wijzigUitgave(uitgave: Uitgave): void {
    if (!this.magSchrijven) return;
    this.zetData(uitgave.periodeId, (d) => ({
      ...d,
      uitgaven: d.uitgaven.map((u) => (u.id === uitgave.id ? uitgave : u)),
    }));
    this.bewaar((b) => b.bewaarUitgave(uitgave));
  }

  /**
   * Verwijdert een uitgave. Met `ookVolgendeTermijnen` gaat bij de eerste
   * termijn van een aankoop in termijnen ook de vaste last met de volgende
   * termijnen weg, maar alleen zolang die nog in geen periode heeft gestaan
   * (zie `volgendeTermijnenVan`).
   */
  verwijderUitgave(uitgave: Uitgave, { ookVolgendeTermijnen = false } = {}): void {
    if (!this.magSchrijven) return;
    const last = ookVolgendeTermijnen ? this.volgendeTermijnenVan(uitgave) : null;
    this.zetData(uitgave.periodeId, (d) => ({
      ...d,
      uitgaven: d.uitgaven.filter((u) => u.id !== uitgave.id),
    }));
    if (last) this.zet({ vasteLasten: this.staat.vasteLasten.filter((v) => v.id !== last.id) });
    this.bewaar(async (b) => {
      await b.verwijderUitgave(uitgave.id);
      if (last) await b.verwijderVasteLasten([last.id]);
    });
  }

  /**
   * De vaste last met de volgende termijnen bij de eerste termijn van een
   * aankoop in termijnen, zolang die nog in geen periode heeft gestaan; anders
   * null. De koppeling gaat op naam, pot, bedrag en termijn 2 (er is geen
   * kolom voor).
   */
  volgendeTermijnenVan(uitgave: Uitgave): VasteLast | null {
    const lopende = this.lopende;
    const regels = lopende ? (this.staat.data[lopende.id]?.regels ?? []) : [];
    return zoekVolgendeTermijnen(uitgave, this.staat.vasteLasten, regels);
  }

  /**
   * Aankoop in termijnen. De eerste termijn is een gewone uitgave
   * ("Naam · 1/n") in de gekozen pot en week. De volgende termijnen worden een
   * vaste last op termijn 2/n, zonder regel in de lopende periode (anders telt
   * hij dubbel); `bouwNieuwePeriode` neemt hem in de volgende periode op als
   * 2/n.
   */
  voegTermijnAankoopToe(
    periodeId: string,
    invoer: { datum: ISODatum; bedragPerTermijn: Centen; naam: string; pot: WeekPot },
    aantal: number,
  ): void {
    if (!this.magSchrijven) return;
    if (!(aantal >= 2) || invoer.bedragPerTermijn <= 0) return;
    const naam = invoer.naam.trim();
    const last: VasteLast = {
      id: nieuwId(),
      naam,
      standaardBedrag: invoer.bedragPerTermijn,
      pot: invoer.pot,
      termijnHuidig: 2,
      termijnTotaal: aantal,
      actief: true,
      volgorde: this.volgendeVolgorde(),
    };
    this.zet({ vasteLasten: [...this.staat.vasteLasten, last] });
    this.bewaar((b) => b.bewaarVasteLasten([last]));
    this.voegUitgaveToe(periodeId, {
      datum: invoer.datum,
      bedrag: invoer.bedragPerTermijn,
      omschrijving: eersteTermijnOmschrijving(naam, aantal),
      pot: invoer.pot,
    });
  }

  // --- vaste lasten --------------------------------------------------------

  private volgendeVolgorde(): number {
    return this.staat.vasteLasten.reduce((m, v) => Math.max(m, v.volgorde), -1) + 1;
  }

  private regelVoor(v: VasteLast, periodeId: string, betaald = false): PeriodeRegel {
    return {
      id: nieuwId(),
      periodeId,
      vasteLastId: v.id,
      naam: v.naam,
      pot: v.pot,
      bedrag: v.standaardBedrag,
      betaald,
      termijnNr: v.termijnHuidig,
      termijnTotaal: v.termijnTotaal,
      volgorde: v.volgorde,
    };
  }

  /** Nieuwe vaste last; komt ook meteen in de lopende periode te staan. */
  voegVasteLastToe(invoer: VasteLastInvoer, betaald = false): void {
    if (!this.magSchrijven) return;
    const last: VasteLast = {
      ...invoer,
      id: nieuwId(),
      actief: true,
      volgorde: this.volgendeVolgorde(),
    };
    this.zet({ vasteLasten: [...this.staat.vasteLasten, last] });
    const lopende = this.lopende;
    const regel = lopende ? this.regelVoor(last, lopende.id, betaald) : null;
    if (regel) this.zetData(regel.periodeId, (d) => ({ ...d, regels: [...d.regels, regel] }));
    this.bewaar(async (b) => {
      await b.bewaarVasteLasten([last]);
      if (regel) await b.bewaarRegels([regel]);
    });
  }

  /** Past de standaardpost aan, en de regel in de lopende periode. */
  wijzigVasteLast(id: string, invoer: VasteLastInvoer): void {
    if (!this.magSchrijven) return;
    const oud = this.staat.vasteLasten.find((v) => v.id === id);
    if (!oud) return;
    const last: VasteLast = { ...oud, ...invoer };
    this.zet({ vasteLasten: this.staat.vasteLasten.map((v) => (v.id === id ? last : v)) });

    const lopende = this.lopende;
    const oudeRegel = lopende
      ? this.staat.data[lopende.id]?.regels.find((r) => r.vasteLastId === id)
      : undefined;
    const regel: PeriodeRegel | null = oudeRegel
      ? {
          ...oudeRegel,
          naam: last.naam,
          pot: last.pot,
          termijnNr: last.termijnHuidig,
          termijnTotaal: last.termijnTotaal,
          // Een bedrag dat deze periode al afweek, blijft afwijken.
          bedrag:
            oudeRegel.bedrag === oud.standaardBedrag ? last.standaardBedrag : oudeRegel.bedrag,
        }
      : null;
    if (regel) {
      this.zetData(regel.periodeId, (d) => ({
        ...d,
        regels: d.regels.map((r) => (r.id === regel.id ? regel : r)),
      }));
    }
    this.bewaar(async (b) => {
      await b.bewaarVasteLasten([last]);
      if (regel) await b.bewaarRegels([regel]);
    });
  }

  /** Verwijdert de standaardpost en de regel in de lopende periode. Oudere periodes blijven staan. */
  verwijderVasteLast(id: string): void {
    if (!this.magSchrijven) return;
    this.zet({ vasteLasten: this.staat.vasteLasten.filter((v) => v.id !== id) });
    const lopende = this.lopende;
    const regel = lopende
      ? this.staat.data[lopende.id]?.regels.find((r) => r.vasteLastId === id)
      : undefined;
    if (regel) {
      this.zetData(regel.periodeId, (d) => ({
        ...d,
        regels: d.regels.filter((r) => r.id !== regel.id),
      }));
    }
    this.bewaar(async (b) => {
      if (regel) await b.verwijderRegels([regel.id]);
      await b.verwijderVasteLasten([id]);
    });
  }

  /** Vinkje of bedrag van één regel in één periode. */
  wijzigRegel(regel: PeriodeRegel): void {
    if (!this.magSchrijven) return;
    this.zetData(regel.periodeId, (d) => ({
      ...d,
      regels: d.regels.map((r) => (r.id === regel.id ? regel : r)),
    }));
    this.bewaar((b) => b.bewaarRegels([regel]));
  }

  // --- import en export ----------------------------------------------------

  /**
   * Importeert startdata. Zonder `vervangen` is de import idempotent: vaste
   * lasten met dezelfde naam en pot worden bijgewerkt, nieuwe toegevoegd, en
   * de rest blijft staan. Met `vervangen` gaan eerst alle bestaande vaste
   * lasten weg (ook uit de lopende periode; oudere periodes blijven staan).
   */
  importeer(start: Startdata, vervangen: boolean): void {
    if (!this.magSchrijven) return;
    const lopende = this.lopende;
    const oudeRegels = lopende ? (this.staat.data[lopende.id]?.regels ?? []) : [];
    const oudeLasten = this.staat.vasteLasten;

    const instellingen: Instellingen = {
      ...start.instellingen,
      winkels: vervangen
        ? start.winkels
        : [...new Set([...this.staat.instellingen.winkels, ...start.winkels])],
    };

    const bestaand = new Map(
      vervangen ? [] : oudeLasten.filter((v) => v.actief).map((v) => [importSleutel(v), v]),
    );
    let volgorde = vervangen ? 0 : this.volgendeVolgorde();
    const lasten: VasteLast[] = [];
    const regels: PeriodeRegel[] = [];
    const gezien = new Set<string>();

    for (const s of start.vasteLasten) {
      const sleutel = importSleutel(s);
      if (gezien.has(sleutel)) continue;
      gezien.add(sleutel);
      const oud = bestaand.get(sleutel);
      const last: VasteLast = {
        id: oud?.id ?? nieuwId(),
        naam: s.naam,
        standaardBedrag: s.bedrag,
        pot: s.pot,
        termijnHuidig: s.termijn?.huidig ?? null,
        termijnTotaal: s.termijn?.totaal ?? null,
        actief: true,
        volgorde: oud?.volgorde ?? volgorde++,
      };
      lasten.push(last);
      if (!lopende) continue;
      const oudeRegel = oud && oudeRegels.find((r) => r.vasteLastId === oud.id);
      regels.push(
        oudeRegel
          ? {
              ...oudeRegel,
              naam: last.naam,
              termijnNr: last.termijnHuidig,
              termijnTotaal: last.termijnTotaal,
              bedrag:
                oudeRegel.bedrag === oud.standaardBedrag ? last.standaardBedrag : oudeRegel.bedrag,
            }
          : this.regelVoor(last, lopende.id),
      );
    }

    const wegLasten = vervangen ? oudeLasten.map((v) => v.id) : [];
    const wegRegels = vervangen ? oudeRegels.map((r) => r.id) : [];
    const nieuweIds = new Set(lasten.map((l) => l.id));
    const regelIds = new Set(regels.map((r) => r.id));

    this.zet({
      instellingen,
      vasteLasten: [
        ...(vervangen ? [] : oudeLasten.filter((v) => !nieuweIds.has(v.id))),
        ...lasten,
      ].sort((a, b) => a.volgorde - b.volgorde),
    });
    if (lopende) {
      this.zetData(lopende.id, (d) => ({
        ...d,
        regels: [
          ...(vervangen ? [] : d.regels.filter((r) => !regelIds.has(r.id))),
          ...regels,
        ].sort((a, b) => a.volgorde - b.volgorde),
      }));
    }
    this.bewaar(async (b) => {
      await b.bewaarInstellingen(instellingen);
      await b.verwijderRegels(wegRegels);
      await b.verwijderVasteLasten(wegLasten);
      await b.bewaarVasteLasten(lasten);
      await b.bewaarRegels(regels);
    });
    this.werkLopendeBij(instellingen);
  }

  /** Alles als JSON: het importformaat, aangevuld met de periodes als back-up. */
  async exporteer(): Promise<unknown> {
    if (this.staat.alleenLezen) throw new Error("Geen verbinding");
    const s = this.staat;
    const periodes = [];
    for (const p of s.periodes) {
      const d = s.data[p.id] ?? (await this.backend.laadPeriode(p.id));
      periodes.push({
        startdatum: p.startdatum,
        einddatum: p.einddatum,
        startsaldo: naarEuro(p.startsaldo),
        salaris: naarEuro(p.salaris),
        verdeling: p.verdeling,
        weekStartDag: WEEKDAGEN[p.weekStartDag],
        vasteLasten: d.regels.map((r) => ({
          naam: r.naam,
          bedrag: naarEuro(r.bedrag),
          pot: r.pot,
          betaald: r.betaald,
          ...(r.termijnNr != null && r.termijnTotaal != null
            ? { termijn: { huidig: r.termijnNr, totaal: r.termijnTotaal } }
            : {}),
        })),
        uitgaven: d.uitgaven.map((u) => ({
          datum: u.datum,
          bedrag: naarEuro(u.bedrag),
          omschrijving: u.omschrijving,
          pot: u.pot,
        })),
      });
    }
    return {
      versie: 1,
      geexporteerdOp: new Date().toISOString(),
      instellingen: {
        salaris: naarEuro(s.instellingen.salaris),
        verdeling: s.instellingen.verdeling,
        weekStartDag: WEEKDAGEN[s.instellingen.weekStartDag],
      },
      vasteLasten: s.vasteLasten
        .filter((v) => v.actief)
        .map((v) => ({
          naam: v.naam,
          bedrag: naarEuro(v.standaardBedrag),
          pot: v.pot,
          ...(v.termijnHuidig != null && v.termijnTotaal != null
            ? { termijn: { huidig: v.termijnHuidig, totaal: v.termijnTotaal } }
            : {}),
        })),
      winkels: s.instellingen.winkels,
      periodes,
    };
  }
}
