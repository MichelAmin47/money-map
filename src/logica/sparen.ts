import { formatInvoer, type Centen } from "./geld";
import { berekenOverzicht, SPAAR_OMSCHRIJVING, type Periode, type Uitgave } from "./overzicht";
import type { Pot } from "./potten";
import type { PeriodeRegel } from "./termijnen";

/**
 * Omschrijving van de boekingen naar de spaarrekening. Staat in `overzicht.ts`,
 * zodat de snelknoppen (`topWinkels`) dezelfde tekst overslaan.
 */
export { SPAAR_OMSCHRIJVING };

/** Wat er aan het eind van een periode over is, per pot, plus het eindsaldo. */
export interface SpaarRuimte {
  /** Wat er over is in de pot Extra (budget − extra-uitgaven). */
  extra: Centen;
  /** Wat er over is van de weken van Persoonlijk (weekpot − uitgaven). */
  persoonlijk: Centen;
  /** Wat er over is van de weken van Vaste lasten (weekpot − uitgaven). */
  vast: Centen;
  /** Het saldo van de periode; kan afwijken van de som van de potten. */
  eindsaldo: Centen;
}

/**
 * De spaarruimte van een periode met deze uitgaven. Wat er per pot over is,
 * hangt niet af van de weekindeling, dus ook niet van het inkorten.
 */
export function spaarRuimte(
  periode: Periode,
  regels: PeriodeRegel[],
  uitgaven: Uitgave[],
): SpaarRuimte {
  const o = berekenOverzicht(periode, regels, uitgaven, {
    vandaag: periode.einddatum,
  });
  return {
    extra: o.extra.over,
    persoonlijk: o.persoonlijk.over,
    vast: o.vast.over,
    eindsaldo: o.saldo.saldo,
  };
}

/**
 * Vooraf ingevuld spaarbedrag: het volledige eindsaldo, zonder afronden. Is
 * er niets over (0 of negatief), dan blijft het veld leeg.
 */
export const spaarVoorstel = (eindsaldo: Centen): string =>
  eindsaldo > 0 ? formatInvoer(eindsaldo) : "";

/** Hoe het spaarbedrag over de potten verdeeld wordt. */
export interface SpaarVerdeling {
  /** Uit Extra, tot wat er in Extra over is. */
  extra: Centen;
  persoonlijk: Centen;
  vast: Centen;
  /** Wat er daarna nog overblijft; gaat ook uit Extra. */
  restExtra: Centen;
}

/**
 * Verdeelt het spaarbedrag: eerst uit Extra, dan uit de weken van
 * Persoonlijk, dan uit de weken van Vaste lasten, telkens tot wat er in die
 * pot over is. Een pot met een tekort (0 of negatief) wordt overgeslagen. Wat
 * er dan nog overblijft gaat ook uit Extra. Een bedrag van 0 of minder geeft
 * een lege verdeling.
 */
export function verdeelSpaarbedrag(bedrag: Centen, ruimte: SpaarRuimte): SpaarVerdeling {
  let rest = Math.max(0, bedrag);
  const neem = (over: Centen): Centen => {
    const deel = Math.min(rest, Math.max(0, over));
    rest -= deel;
    return deel;
  };
  const extra = neem(ruimte.extra);
  const persoonlijk = neem(ruimte.persoonlijk);
  const vast = neem(ruimte.vast);
  return { extra, persoonlijk, vast, restExtra: rest };
}

/**
 * De boekingen bij een verdeling: per pot één bedrag groter dan 0. Extra en
 * de rest worden samen één boeking in Extra.
 */
export function spaarBoekingen(v: SpaarVerdeling): { pot: Pot; bedrag: Centen }[] {
  const delen: { pot: Pot; bedrag: Centen }[] = [
    { pot: "extra", bedrag: v.extra + v.restExtra },
    { pot: "persoonlijk", bedrag: v.persoonlijk },
    { pot: "vast", bedrag: v.vast },
  ];
  return delen.filter((d) => d.bedrag > 0);
}
