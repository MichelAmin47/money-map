import { plusDagen, type ISODatum } from "./datum";
import type { Centen } from "./geld";
import {
  schuifDoor,
  som,
  verdeelOverWeken,
  verdeelPotten,
  weekpot,
  type Pot,
  type Verdeling,
  type WeekFase,
  type WeekPot,
  type WeekStand,
} from "./potten";
import { leesEersteTermijn, type PeriodeRegel } from "./termijnen";
import { huidigeWeekIndex, weekblokken, weekIndexVoorDatum, type Weekblok } from "./weken";

export interface Periode {
  id: string;
  startdatum: ISODatum;
  /** Laatste dag van de periode (de dag vóór het volgende salaris). */
  einddatum: ISODatum;
  salaris: Centen;
  verdeling: Verdeling;
  weekStartDag: number;
  /** Wat er op de rekening stond vóór het salaris van deze periode. Kan negatief zijn. */
  startsaldo: Centen;
}

export interface Uitgave {
  id: string;
  periodeId: string;
  datum: ISODatum;
  /** Negatief = ontvangen geld of een terugbetaling. */
  bedrag: Centen;
  omschrijving: string;
  pot: Pot;
  aangemaaktOp: string;
}

export interface WeekOverzicht {
  blok: Weekblok;
  /** Voorbij, huidig of komend, ten opzichte van vandaag. */
  fase: WeekFase;
  vast: WeekStand;
  persoonlijk: WeekStand;
  /** Alle uitgaven met een datum in dit blok, ook die uit de pot Extra. */
  uitgaven: Uitgave[];
}

export interface PotOverzicht {
  /** Salaris × percentage. */
  budget: Centen;
  vasteLasten: Centen;
  /** budget − vaste lasten: wat er over de weken verdeeld wordt. */
  weekpot: Centen;
  uitgegeven: Centen;
  over: Centen;
}

export interface SaldoOverzicht {
  startsaldo: Centen;
  salaris: Centen;
  /** Som van de vaste lasten met een V, in beide potten. */
  betaald: Centen;
  /** Som van alle uitgaven in de periode, in alle drie de potten. */
  uitgaven: Centen;
  /** startsaldo + salaris − (betaald + uitgaven) */
  saldo: Centen;
}

/**
 * Het saldo zoals het in de sheet stond: wat er nu op de rekening hoort te
 * staan. Vaste lasten tellen pas mee als ze een V hebben; ontvangen geld is
 * een negatief bedrag en telt dus vanzelf op.
 */
export function berekenSaldo(
  periode: Pick<Periode, "startsaldo" | "salaris">,
  regels: Pick<PeriodeRegel, "bedrag" | "betaald">[],
  uitgaven: Pick<Uitgave, "bedrag">[],
): SaldoOverzicht {
  const betaald = som(regels.filter((r) => r.betaald).map((r) => r.bedrag));
  const uit = som(uitgaven.map((u) => u.bedrag));
  return {
    startsaldo: periode.startsaldo,
    salaris: periode.salaris,
    betaald,
    uitgaven: uit,
    saldo: periode.startsaldo + periode.salaris - (betaald + uit),
  };
}

/**
 * De uitgaven met een datum op of na `datum`, op datum gesorteerd. Bij een
 * nieuwe periode: wat er in de vorige periode al na het nieuwe salaris staat.
 */
export function uitgavenVanaf(uitgaven: Uitgave[], datum: ISODatum): Uitgave[] {
  return uitgaven
    .filter((u) => u.datum >= datum)
    .sort((a, b) => a.datum.localeCompare(b.datum) || a.aangemaaktOp.localeCompare(b.aangemaaktOp));
}

/** De kerncijfers van het scherm Overzicht, met de namen uit de sheet. */
export interface Kerncijfers {
  salaris: Centen;
  /** Alle vaste lasten van de periode (met of zonder V) + alle uitgaven. */
  total: Centen;
  /** Vaste lasten met een V + alle uitgaven: wat er echt van de rekening is. */
  uitgave: Centen;
  /** salaris − total: wat er overblijft als alles betaald is. */
  rest: Centen;
  /** salaris − uitgave: de "werkelijke rest" op dit moment. */
  wrkRest: Centen;
}

/**
 * De kerncijfers zoals ze in de sheet stonden. Uitgaven tellen uit alle drie
 * de potten; ontvangen geld is een negatief bedrag en telt dus vanzelf mee.
 * Het startsaldo doet hier niet mee (dat zit alleen in het saldo).
 */
export function berekenKerncijfers(
  periode: Pick<Periode, "salaris">,
  regels: Pick<PeriodeRegel, "bedrag" | "betaald">[],
  uitgaven: Pick<Uitgave, "bedrag">[],
): Kerncijfers {
  const uit = som(uitgaven.map((u) => u.bedrag));
  const total = som(regels.map((r) => r.bedrag)) + uit;
  const uitgave = som(regels.filter((r) => r.betaald).map((r) => r.bedrag)) + uit;
  return {
    salaris: periode.salaris,
    total,
    uitgave,
    rest: periode.salaris - total,
    wrkRest: periode.salaris - uitgave,
  };
}

export interface Overzicht {
  vast: PotOverzicht;
  persoonlijk: PotOverzicht;
  extra: { budget: Centen; uitgegeven: Centen; over: Centen };
  weken: WeekOverzicht[];
  status: { betaald: number; totaal: number; openstaand: Centen };
  saldo: SaldoOverzicht;
  kern: Kerncijfers;
}

export interface Peildatum {
  /** De datum van vandaag (lokaal), voor voorbij / huidig / komend. */
  vandaag: ISODatum;
  /** Een eerdere (afgesloten) periode: alle weken zijn voorbij. */
  afgesloten?: boolean;
}

/** Alle cijfers van één periode, afgeleid uit de ruwe gegevens. */
export function berekenOverzicht(
  periode: Periode,
  regels: PeriodeRegel[],
  uitgaven: Uitgave[],
  peil: Peildatum,
): Overzicht {
  const potten = verdeelPotten(periode.salaris, periode.verdeling);
  const blokken = weekblokken(periode.startdatum, periode.einddatum, periode.weekStartDag);
  const huidige = peil.afgesloten ? blokken.length : huidigeWeekIndex(blokken, peil.vandaag);

  const perWeek: Uitgave[][] = blokken.map(() => []);
  for (const u of uitgaven) {
    const i = weekIndexVoorDatum(blokken, u.datum);
    if (i >= 0) perWeek[i]!.push(u);
  }

  const voorPot = (pot: WeekPot) => {
    const vasteLasten = som(regels.filter((r) => r.pot === pot).map((r) => r.bedrag));
    const wp = weekpot(potten[pot], vasteLasten);
    const uitgegevenPerWeek = perWeek.map((lijst) =>
      som(lijst.filter((u) => u.pot === pot).map((u) => u.bedrag)),
    );
    const uitgegeven = som(uitgegevenPerWeek);
    const standen = schuifDoor(verdeelOverWeken(wp, blokken.length), uitgegevenPerWeek, huidige);
    const overzicht: PotOverzicht = {
      budget: potten[pot],
      vasteLasten,
      weekpot: wp,
      uitgegeven,
      over: wp - uitgegeven,
    };
    return { overzicht, standen };
  };

  const vast = voorPot("vast");
  const persoonlijk = voorPot("persoonlijk");
  const extraUit = som(uitgaven.filter((u) => u.pot === "extra").map((u) => u.bedrag));

  const sorteer = (lijst: Uitgave[]) =>
    [...lijst].sort(
      (a, b) => a.datum.localeCompare(b.datum) || a.aangemaaktOp.localeCompare(b.aangemaaktOp),
    );

  return {
    vast: vast.overzicht,
    persoonlijk: persoonlijk.overzicht,
    extra: { budget: potten.extra, uitgegeven: extraUit, over: potten.extra - extraUit },
    weken: blokken.map((blok, i) => ({
      blok,
      fase: vast.standen[i]!.fase,
      vast: vast.standen[i]!,
      persoonlijk: persoonlijk.standen[i]!,
      uitgaven: sorteer(perWeek[i]!),
    })),
    status: {
      betaald: regels.filter((r) => r.betaald).length,
      totaal: regels.length,
      openstaand: som(regels.filter((r) => !r.betaald).map((r) => r.bedrag)),
    },
    saldo: berekenSaldo(periode, regels, uitgaven),
    kern: berekenKerncijfers(periode, regels, uitgaven),
  };
}

/** Omschrijving van de boekingen naar de spaarrekening (zie `logica/sparen.ts`). */
export const SPAAR_OMSCHRIJVING = "Naar spaarrekening";

/** Snelknoppen tellen alleen uitgaven met een datum in zoveel dagen tot vandaag. */
export const SNELKNOP_DAGEN = 21;

/** Een uitgave zoals de snelknoppen hem zien. */
export interface RecenteUitgave {
  omschrijving: string;
  pot: Pot;
  datum: ISODatum;
}

/** Een spaarboeking, ongeacht hoofdletters en spaties ("naar  Spaarrekening"). */
export function isSpaarOmschrijving(omschrijving: string): boolean {
  const zonderSpaties = (t: string) => t.replace(/\s+/g, "").toLowerCase();
  return zonderSpaties(omschrijving).startsWith(zonderSpaties(SPAAR_OMSCHRIJVING));
}

/**
 * De snelknoppen: de vaakst gebruikte omschrijvingen.
 *
 * - Eerst de omschrijvingen met een datum in de laatste `SNELKNOP_DAGEN` dagen
 *   (vandaag meegeteld) of in de toekomst, op aantal en daarna het meest
 *   recent gebruikt; alleen die uitgaven tellen.
 * - Daarna de oudere omschrijvingen uit `recent`, ook op aantal en recentheid.
 * - Daarna de winkellijst (`aanvulling`), zonder dubbele namen.
 *
 * De eerste termijn van een aankoop ("Jas · 1/3") en de spaarboeking tellen
 * nooit mee. `recent` staat op nieuwste eerst (aangemaakt); de eerste treffer
 * bepaalt de naam en de pot.
 */
export function topWinkels(
  recent: RecenteUitgave[],
  aanvulling: string[],
  vandaag: ISODatum,
  aantal = 6,
): { naam: string; pot: Pot | null }[] {
  const grens = plusDagen(vandaag, -(SNELKNOP_DAGEN - 1));
  const telling = new Map<
    string,
    { naam: string; pot: Pot; eerst: number; nRecent: number; nTotaal: number }
  >();
  recent.forEach((u, i) => {
    const naam = u.omschrijving.trim();
    if (!naam || leesEersteTermijn(naam) || isSpaarOmschrijving(naam)) return;
    const sleutel = naam.toLowerCase();
    const t = telling.get(sleutel) ?? { naam, pot: u.pot, eerst: i, nRecent: 0, nTotaal: 0 };
    t.nTotaal += 1;
    if (u.datum >= grens) t.nRecent += 1;
    telling.set(sleutel, t);
  });
  const alle = [...telling.values()];
  const recentst = alle
    .filter((t) => t.nRecent > 0)
    .sort((a, b) => b.nRecent - a.nRecent || a.eerst - b.eerst);
  const ouder = alle
    .filter((t) => t.nRecent === 0)
    .sort((a, b) => b.nTotaal - a.nTotaal || a.eerst - b.eerst);
  const top: { naam: string; pot: Pot | null }[] = [...recentst, ...ouder]
    .slice(0, aantal)
    .map(({ naam, pot }) => ({ naam, pot }));
  for (const w of aanvulling) {
    if (top.length >= aantal) break;
    const naam = w.trim();
    if (
      naam &&
      !isSpaarOmschrijving(naam) &&
      !top.some((t) => t.naam.toLowerCase() === naam.toLowerCase())
    ) {
      top.push({ naam, pot: null });
    }
  }
  return top;
}
