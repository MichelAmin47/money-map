import { useState } from "react";
import {
  formatDagMaand,
  formatKort,
  formatMetDag,
  isISODatum,
  plusDagen,
  plusMaand,
  vandaagISO,
} from "../logica/datum";
import { formatEuro, parseBedrag, parseSaldo } from "../logica/geld";
import { som } from "../logica/potten";
import { spaarVoorstel, verdeelSpaarbedrag } from "../logica/sparen";
import { heeftTermijnen } from "../logica/termijnen";
import { weekblokken } from "../logica/weken";
import { Blad } from "./Blad";
import { useBoek, useStaat } from "./context";
import { SaldoVeld, saldoInvoer, type SaldoInvoer } from "./SaldoVeld";

export function NieuwePeriode({ onSluit }: { onSluit: () => void }) {
  const boek = useBoek();
  const s = useStaat();
  const [start, setStart] = useState(vandaagISO());
  const [volgende, setVolgende] = useState(plusMaand(vandaagISO()));
  const [volgendeAangepast, setVolgendeAangepast] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  // Uitgaven in de vorige periode op of na de nieuwe startdatum: houden of meenemen.
  const [verplaats, setVerplaats] = useState(false);
  // Een startsaldo dat de gebruiker zelf invult, blijft staan; anders volgt
  // het veld het voorstel.
  const [eigenSaldo, setEigenSaldo] = useState<SaldoInvoer | null>(null);
  // Het spaarbedrag volgt het eindsaldo tot de gebruiker het zelf aanpast.
  const [eigenSpaar, setEigenSpaar] = useState<string | null>(null);

  const lopende = s.periodes.at(-1);
  const geldig = isISODatum(start) && isISODatum(volgende) && volgende > start;
  const naStart = isISODatum(start) ? boek.uitgavenNaStart(start) : [];
  const meenemen = verplaats && naStart.length > 0;
  // Voorstel: het saldo van de lopende periode zoals het nu is (of 0), zonder
  // de uitgaven die meegaan naar de nieuwe periode.
  const eindsaldo = boek.eindsaldoLopende();
  const zonderSparen = meenemen ? boek.eindsaldoLopende(start) : eindsaldo;
  // Sparen: wat er over is in de vorige periode, met de keuze hierboven erin.
  const ruimte = boek.spaarRuimteLopende(meenemen ? start : undefined);
  const spaarTekst = eigenSpaar ?? (ruimte ? spaarVoorstel(ruimte.eindsaldo) : "");
  const spaarGelezen = spaarTekst.trim() === "" ? 0 : parseBedrag(spaarTekst);
  const spaarGeldig = spaarGelezen != null && spaarGelezen >= 0;
  const spaarbedrag = ruimte && spaarGeldig ? spaarGelezen : 0;
  const verdeling = ruimte ? verdeelSpaarbedrag(spaarbedrag, ruimte) : null;
  const voorstel = zonderSparen - spaarbedrag;
  // De (ingekorte) einddatum van de vorige periode: daar komen de boekingen.
  const laatsteDag =
    lopende && isISODatum(start)
      ? lopende.einddatum >= start
        ? plusDagen(start, -1)
        : lopende.einddatum
      : null;
  const saldo = eigenSaldo ?? saldoInvoer(voorstel);
  const blokken = geldig
    ? weekblokken(start, plusDagen(volgende, -1), s.instellingen.weekStartDag)
    : [];
  const actief = s.vasteLasten.filter((v) => v.actief);
  const vorigeIds = new Set(
    lopende ? (s.data[lopende.id]?.regels ?? []).map((r) => r.vasteLastId) : [],
  );
  const lopenAf = actief.filter(
    (v) => heeftTermijnen(v) && vorigeIds.has(v.id) && v.termijnHuidig! >= v.termijnTotaal!,
  );

  const begin = () => {
    if (!geldig) {
      setFout("De volgende salarisdatum moet na de startdatum liggen.");
      return;
    }
    if (ruimte && !spaarGeldig) {
      setFout("Vul bij het spaarbedrag een bedrag in, bijvoorbeeld 300,00, of laat het leeg.");
      return;
    }
    const startsaldo = parseSaldo(saldo.tekst, saldo.negatief);
    if (startsaldo == null) {
      setFout("Vul bij het startsaldo een bedrag in, bijvoorbeeld 12,50.");
      return;
    }
    const melding = boek.startPeriode(start, volgende, startsaldo, {
      verplaatsUitgaven: meenemen,
      spaarbedrag,
    });
    if (melding) setFout(melding);
    else onSluit();
  };

  return (
    <Blad titel="Nieuwe periode starten" onSluit={onSluit}>
      <div className="hb-formulier">
        <label className="hb-veldlabel">
          <span>Startdatum (salaris binnen)</span>
          <input
            type="date"
            className="hb-veld"
            value={start}
            onChange={(e) => {
              setStart(e.target.value);
              if (!volgendeAangepast && isISODatum(e.target.value)) {
                setVolgende(plusMaand(e.target.value));
              }
            }}
          />
        </label>
        <label className="hb-veldlabel">
          <span>Verwachte volgende salarisdatum</span>
          <input
            type="date"
            className="hb-veld"
            value={volgende}
            onChange={(e) => {
              setVolgende(e.target.value);
              setVolgendeAangepast(true);
            }}
          />
        </label>

        {naStart.length > 0 && (
          <fieldset className="hb-na-start">
            <legend>
              Er {naStart.length === 1 ? "staat 1 uitgave" : `staan ${naStart.length} uitgaven`} (
              {formatEuro(som(naStart.map((u) => u.bedrag)))}) na{" "}
              {formatDagMaand(plusDagen(start, -1))} in de vorige periode.
            </legend>
            <label className="hb-optie">
              <input
                type="radio"
                name="na-start"
                checked={!verplaats}
                onChange={() => setVerplaats(false)}
              />
              <span>Bij de vorige periode houden</span>
            </label>
            <label className="hb-optie">
              <input
                type="radio"
                name="na-start"
                checked={verplaats}
                onChange={() => setVerplaats(true)}
              />
              <span>Naar de nieuwe periode verplaatsen</span>
            </label>
            <details className="hb-na-start-lijst">
              <summary>Bekijk de uitgaven</summary>
              <ul>
                {naStart.map((u) => (
                  <li key={u.id}>
                    <span className="hb-na-start-naam">{u.omschrijving || "Zonder naam"}</span>
                    <span className="hb-na-start-datum">{formatMetDag(u.datum)}</span>
                    <span className={`hb-bedrag${u.bedrag < 0 ? " hb-groen" : ""}`}>
                      {formatEuro(u.bedrag)}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
            <p className="hb-hint">
              {verplaats
                ? "Ze tellen dan in de eerste week van de nieuwe periode en niet meer in het saldo van de vorige."
                : "Ze tellen dan in de laatste week van de vorige periode."}
            </p>
          </fieldset>
        )}

        {ruimte && verdeling && (
          <fieldset className="hb-na-start hb-sparen">
            <legend>Hoeveel zet je naar je spaarrekening?</legend>
            <dl className="hb-sparen-opbouw">
              {(
                [
                  ["Over in Extra", ruimte.extra],
                  ["Over weken Persoonlijk", ruimte.persoonlijk],
                  ["Over weken Vaste lasten", ruimte.vast],
                  ["Eindsaldo", ruimte.eindsaldo],
                ] as const
              ).map(([label, bedrag]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd className={bedrag < 0 ? "hb-rood" : undefined}>{formatEuro(bedrag)}</dd>
                </div>
              ))}
            </dl>
            <label className="hb-veldlabel">
              <span>Naar spaarrekening</span>
              <input
                className="hb-veld hb-veld-bedrag"
                inputMode="decimal"
                autoComplete="off"
                enterKeyHint="done"
                placeholder="0,00"
                value={spaarTekst}
                onFocus={(e) => e.target.select()}
                onChange={(e) => setEigenSpaar(e.target.value)}
              />
            </label>
            <p className="hb-hint" aria-live="polite">
              {!spaarGeldig
                ? "Dat is geen bedrag."
                : spaarbedrag === 0
                  ? "Er wordt niets geboekt."
                  : [
                      verdeling.extra > 0 && `Uit Extra ${formatEuro(verdeling.extra)}`,
                      verdeling.persoonlijk > 0 &&
                        `Persoonlijk ${formatEuro(verdeling.persoonlijk)}`,
                      verdeling.vast > 0 && `Vaste lasten ${formatEuro(verdeling.vast)}`,
                      verdeling.restExtra > 0 && `rest Extra ${formatEuro(verdeling.restExtra)}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
            </p>
            <p className="hb-hint">
              Als uitgave &ldquo;Naar spaarrekening&rdquo;
              {laatsteDag && ` op ${formatDagMaand(laatsteDag)}`}, in de laatste week van de vorige
              periode.
            </p>
          </fieldset>
        )}

        <SaldoVeld label="Startsaldo (vóór dit salaris)" waarde={saldo} onWijzig={setEigenSaldo} />
        <p className="hb-hint">
          {lopende
            ? `Het saldo van de vorige periode staat nu op ${formatEuro(eindsaldo)}${
                meenemen ? `; zonder de uitgaven die meegaan ${formatEuro(zonderSparen)}` : ""
              }${
                spaarbedrag > 0
                  ? `; na ${formatEuro(spaarbedrag)} naar je spaarrekening ${formatEuro(voorstel)}`
                  : ""
              }. Pas het aan als er iets anders op je rekening stond.`
            : "Wat er op je rekening stond voordat dit salaris binnenkwam."}
        </p>

        {geldig && (
          <ul className="hb-opsomming">
            <li>
              {formatKort(start)} t/m {formatKort(plusDagen(volgende, -1))}:{" "}
              <strong>{blokken.length} weken</strong> ({blokken.map((b) => b.label).join(" · ")})
            </li>
            <li>
              {actief.length - lopenAf.length} vaste lasten gaan mee, vinkjes leeg, termijnen één
              verder.
            </li>
            {lopenAf.length > 0 && (
              <li>Afgelopen en niet meer mee: {lopenAf.map((v) => v.naam).join(", ")}.</li>
            )}
            <li>
              {meenemen
                ? `Weekuitgaven en extra's beginnen met de ${naStart.length === 1 ? "verplaatste uitgave" : `${naStart.length} verplaatste uitgaven`}.`
                : "Weekuitgaven en extra's beginnen leeg."}{" "}
              De vorige periode blijft bewaard.
            </li>
          </ul>
        )}
        {s.instellingen.salaris === 0 && (
          <p className="hb-hint">
            Let op: er is nog geen salaris ingevuld. Dat kan ook later, bij Instellingen.
          </p>
        )}
        {fout && (
          <p className="hb-veldfout" role="alert">
            {fout}
          </p>
        )}
        <button className="hb-knop hb-knop-hoofd" onClick={begin}>
          Start periode
        </button>
      </div>
    </Blad>
  );
}
