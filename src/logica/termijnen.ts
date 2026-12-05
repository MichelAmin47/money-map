import type { Centen } from "./geld";
import type { WeekPot } from "./potten";

export interface VasteLast {
  id: string;
  naam: string;
  standaardBedrag: Centen;
  pot: WeekPot;
  /** Termijn die in de lopende (laatst gestarte) periode valt. */
  termijnHuidig: number | null;
  termijnTotaal: number | null;
  actief: boolean;
  volgorde: number;
}

/** Een vaste last zoals hij in één periode staat (snapshot). */
export interface PeriodeRegel {
  id: string;
  periodeId: string;
  vasteLastId: string | null;
  naam: string;
  pot: WeekPot;
  bedrag: Centen;
  betaald: boolean;
  termijnNr: number | null;
  termijnTotaal: number | null;
  volgorde: number;
}

export const heeftTermijnen = (v: {
  termijnHuidig: number | null;
  termijnTotaal: number | null;
}): boolean => v.termijnHuidig != null && v.termijnTotaal != null;

/** "Waterschap · 3/8" */
export function termijnLabel(r: {
  naam: string;
  termijnNr: number | null;
  termijnTotaal: number | null;
}): string {
  return r.termijnNr != null && r.termijnTotaal != null
    ? `${r.naam} · ${r.termijnNr}/${r.termijnTotaal}`
    : r.naam;
}

export interface NieuwePeriodeResultaat {
  /** De vaste lasten voor de nieuwe periode: vinkjes leeg, standaardbedrag. */
  regels: PeriodeRegel[];
  /** Vaste lasten waarvan de termijn is opgeschoven of die afgelopen zijn. */
  gewijzigd: VasteLast[];
}

/**
 * Bouwt de vaste lasten voor een nieuwe periode.
 *
 * - Elke actieve vaste last gaat mee met zijn standaardbedrag en zonder vinkje.
 * - Een termijnpost die al in de vorige periode stond gaat één termijn verder.
 *   Stond hij daar nog niet in (allereerste periode, of net geïmporteerd), dan
 *   begint hij op de termijn die is ingevuld.
 * - Na de laatste termijn doet de post niet meer mee en wordt hij inactief.
 */
export function bouwNieuwePeriode(
  vasteLasten: VasteLast[],
  vorigeRegels: Pick<PeriodeRegel, "vasteLastId">[],
  periodeId: string,
  nieuwId: () => string,
): NieuwePeriodeResultaat {
  const stondErAl = new Set(vorigeRegels.map((r) => r.vasteLastId));
  const regels: PeriodeRegel[] = [];
  const gewijzigd: VasteLast[] = [];

  const gesorteerd = [...vasteLasten]
    .filter((v) => v.actief)
    .sort((a, b) => a.volgorde - b.volgorde);

  for (const v of gesorteerd) {
    let termijnNr: number | null = null;
    if (heeftTermijnen(v)) {
      termijnNr = stondErAl.has(v.id) ? v.termijnHuidig! + 1 : v.termijnHuidig!;
      if (termijnNr > v.termijnTotaal!) {
        gewijzigd.push({ ...v, actief: false });
        continue;
      }
      if (termijnNr !== v.termijnHuidig) {
        gewijzigd.push({ ...v, termijnHuidig: termijnNr });
      }
    }
    regels.push({
      id: nieuwId(),
      periodeId,
      vasteLastId: v.id,
      naam: v.naam,
      pot: v.pot,
      bedrag: v.standaardBedrag,
      betaald: false,
      termijnNr,
      termijnTotaal: heeftTermijnen(v) ? v.termijnTotaal : null,
      volgorde: v.volgorde,
    });
  }
  return { regels, gewijzigd };
}

// --- aankoop in termijnen --------------------------------------------------

const EERSTE_TERMIJN = /^(.*\S)\s*·\s*1\/(\d+)$/;

/** De omschrijving van de eerste termijn als uitgave: "Zalando jas · 1/3". */
export function eersteTermijnOmschrijving(naam: string, totaal: number): string {
  return `${naam.trim()} · 1/${totaal}`;
}

/**
 * Leest de naam en het aantal termijnen uit de omschrijving van een eerste
 * termijn ("Zalando jas · 1/3" → { naam: "Zalando jas", totaal: 3 }). Geeft
 * null als de omschrijving niet zo is opgebouwd of als het aantal kleiner is
 * dan 2.
 */
export function leesEersteTermijn(omschrijving: string): { naam: string; totaal: number } | null {
  const m = EERSTE_TERMIJN.exec(omschrijving.trim());
  if (!m) return null;
  const totaal = Number.parseInt(m[2]!, 10);
  if (!(totaal >= 2)) return null;
  return { naam: m[1]!.trim(), totaal };
}

/**
 * Zoekt bij de uitgave van een eerste termijn de vaste last met de volgende
 * termijnen, zoals `Boek.voegTermijnAankoopToe` hem aanmaakt: zelfde naam
 * (zonder verschil in hoofdletters), pot en bedrag, termijn 2 van hetzelfde
 * totaal, actief, en nog in geen enkele periode gebruikt. Dat laatste is te
 * zien aan de lopende periode: een post die in een periode heeft gestaan,
 * staat daar nog (met termijn 2) of is al verder geschoven (termijn 3 of
 * meer). Geeft null als er geen (of geen zekere) koppeling is.
 */
export function zoekVolgendeTermijnen(
  uitgave: { omschrijving: string; pot: string; bedrag: Centen },
  vasteLasten: VasteLast[],
  lopendeRegels: Pick<PeriodeRegel, "vasteLastId">[],
): VasteLast | null {
  const eerste = leesEersteTermijn(uitgave.omschrijving);
  if (!eerste || uitgave.bedrag <= 0) return null;
  const gebruikt = new Set(lopendeRegels.map((r) => r.vasteLastId));
  const naam = eerste.naam.toLowerCase();
  return (
    vasteLasten.find(
      (v) =>
        v.actief &&
        v.naam.trim().toLowerCase() === naam &&
        v.pot === uitgave.pot &&
        v.standaardBedrag === uitgave.bedrag &&
        v.termijnHuidig === 2 &&
        v.termijnTotaal === eerste.totaal &&
        !gebruikt.has(v.id),
    ) ?? null
  );
}
