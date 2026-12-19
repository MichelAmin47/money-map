# CLAUDE.md

Leidend document voor wie aan deze repo werkt. Het beschrijft wat er nu staat.
`BRIEF.md` is de oorspronkelijke opdracht en is op punten verouderd; bij
verschil geldt dit bestand. `README.md` is de installatiehandleiding voor de
gebruiker (Supabase, GitHub, telefoon).

## Wat de app is

Huishoudboek (repo `money-map`) is een persoonlijk huishoudboek voor **één
gebruiker**. Het vervangt een Google Sheet die hij elke maand met de hand
bijhield.

- De gebruiker voert alles zelf in. Er is **geen bankkoppeling en geen
  CSV-import, en dat blijft zo**. Stel het niet voor en bouw het niet.
- Het belangrijkste gebruik is **snel een uitgave invoeren op een iPhone**, met
  de app op het beginscherm (PWA, standalone). Elke wijziging moet daar goed
  werken: numeriek toetsenbord, grote tikvlakken, weinig tikken.
- De app draait in productie en wordt dagelijks gebruikt. Wijzigingen mogen
  bestaande gegevens niet breken.

## Regels

1. **Geen persoonlijke data in de repo.** De repo is publiek. Geen salaris,
   geen saldo, geen namen of bedragen van vaste lasten: niet in code, niet in
   migraties, niet in seed-data en niet in tests. Tests gebruiken verzonnen
   namen en ronde bedragen; de enige uitzonderingen zijn de controlegetallen
   uit de sheet die de gebruiker zelf als test heeft opgegeven (zie "Tests").
   Echte gegevens komen binnen via *Instellingen → Importeer startdata* en via
   invoer in de app. `startdata.json` staat in `.gitignore`.
2. **Alles in het Nederlands**: teksten in de app, namen in de code
   (`weekblokken`, `bewaarPeriode`), commentaar, commits en documentatie.
   Bedragen in `nl-NL`-notatie (`€ 1.234,56`); invoer met een komma moet
   werken (`parseBedrag` in `src/logica/geld.ts`).
3. **Eerst mobiel, vanaf 360px breed.** Tikvlakken minimaal 44px (`--tik`),
   invoervelden 16px lettergrootte (anders zoomt iOS in), zichtbare focus,
   `prefers-reduced-motion` wordt gerespecteerd. Controleer schermen in
   demo-modus op 360px.
4. **Tests voor rekenlogica en datalaag.** Elke wijziging in `src/logica` of
   `src/data` krijgt Vitest-tests. `npm test`, `npm run typecheck` en
   `npm run build` moeten slagen.
5. **Migraties voer je niet uit.** Zie "Supabase".
6. **Bedragen in centen** in alle TypeScript-code (zie "Architectuur").

## Commando's

```bash
npm install
npm run dev                  # http://localhost:5173/money-map/ (heeft .env.local nodig)
VITE_DEMO=true npm run dev   # demo-modus: geen Supabase, geen login, data in localStorage
npm test                     # Vitest, eenmalig
npm run typecheck            # tsc --noEmit
npm run build                # typecheck + productie-build in dist/
```

Demo-modus bewaart alles in `localStorage` onder de sleutel `hb-demo`. In de
console zet `hbDemoMislukken(true)` het opslaan op "mislukt", om de foutmelding
en "Opnieuw proberen" te zien.

**Storingsmodus in demo:** `?storing=1` in de url (bijvoorbeeld
`http://localhost:5173/money-map/?storing=1`) laat elk verzoek van de
demo-backend hangen, zodat na 10 seconden de time-out volgt; `?storing=fout`
geeft meteen een netwerkfout. In de console zet `hbDemoStoring(false)` de
storing uit (en `hbDemoStoring(true)` weer aan); daarna herstelt "Opnieuw
proberen" de app. Zonder momentopname (`localStorage.removeItem("hb-momentopname")`)
zie je het storingsscherm, met momentopname de alleen-lezen-weergave. Zonder `.env.local` en zonder demo-modus toont
de app een scherm "nog niet gekoppeld".

## Domeinbegrippen en rekenregels

Alle rekenlogica staat in `src/logica/` en is puur (geen React, geen opslag).

### Periode

Een periode loopt **van salaris tot salaris**, niet per kalendermaand.

- `Periode` (`overzicht.ts`): `startdatum`, `einddatum` (de laatste dag, dus de
  dag vóór het volgende salaris), en een **snapshot** van `salaris`,
  `verdeling`, `weekStartDag`, plus `startsaldo`.
- Starten gaat met "Nieuwe periode starten" (`ui/NieuwePeriode.tsx` →
  `Boek.startPeriode`). De knop staat **alleen in Instellingen**; Vandaag
  verwijst er alleen met een link naar (welkomstscherm en "periode voorbij"). De gebruiker kiest de startdatum (standaard vandaag),
  de verwachte volgende salarisdatum (standaard één maand later, `plusMaand`)
  en het startsaldo.
- Komt het salaris eerder dan verwacht, dan wordt de vorige periode ingekort
  tot de dag vóór de nieuwe startdatum.
- **Uitgaven na de nieuwe startdatum.** De gebruiker zet uitgaven soms bewust
  in de laatste week van de oude periode, met een datum ná het volgende
  salaris, zodat ze niet op de lopende week drukken. Staan er in de vorige
  periode uitgaven met een datum op of na de gekozen startdatum
  (`Boek.uitgavenNaStart`), dan vraagt "Nieuwe periode starten": "Er staan 7
  uitgaven (€ 222,23) na 13 december in de vorige periode.", met de keuze
  **"Bij de vorige periode houden"** (standaard) of **"Naar de nieuwe periode
  verplaatsen"**, en een uitklapbare lijst (naam, datum, bedrag).
  - Houden: er verandert niets; ze tellen in de laatste week van de vorige
    periode (zie de regel bij Weekblokken) en in het saldo daarvan.
  - Verplaatsen (`startPeriode(…, { verplaatsUitgaven: true })`): hun
    `periodeId` wordt de nieuwe periode, via de gewone `bewaarUitgave` (upsert
    op id), ná het bewaren van de nieuwe periode. De datum blijft gelijk.
  - Het voorgestelde startsaldo is bij verplaatsen het eindsaldo **zonder**
    deze uitgaven (`eindsaldoLopende(startdatum)`), anders gaan ze dubbel van
    het saldo af. Bij wisselen van keuze volgt het voorstel; een startsaldo dat
    de gebruiker zelf heeft ingevuld blijft staan.
- **Sparen** (stap "Hoeveel zet je naar je spaarrekening?", ná de vraag over
  de uitgaven na de startdatum en vóór het startsaldo). Aan het eind van een
  periode zet de gebruiker geld naar zijn spaarrekening; de app boekt dat in
  de vorige periode, zodat de potten daar op (bijna) nul eindigen.
  - Erboven, klein: "Over in Extra", "Over weken Persoonlijk", "Over weken
    Vaste lasten" (`overzicht.<pot>.over`) en apart het "Eindsaldo"
    (`spaarRuimte` in `logica/sparen.ts`, `Boek.spaarRuimteLopende`). De keuze
    houden/verplaatsen zit er al in: bij verplaatsen tellen die uitgaven niet
    mee.
  - Het veld is vooraf ingevuld met het **volledige eindsaldo**, zonder
    afronden (`spaarVoorstel`); bij een eindsaldo van 0 of lager is het leeg.
    De gebruiker past het zelf aan. Leeg of €0 boekt niets.
  - Verdeling (`verdeelSpaarbedrag`), live onder het veld: eerst uit Extra,
    dan uit de weken van Persoonlijk, dan uit de weken van Vaste lasten, elk
    tot wat er in die pot over is; een pot met 0 of een tekort wordt
    overgeslagen. Wat dan nog overblijft (bijvoorbeeld door het startsaldo)
    gaat ook uit Extra ("rest Extra").
  - Boeken (`startPeriode(…, { spaarbedrag })`, `spaarBoekingen`): per pot een
    uitgave "Naar spaarrekening" (`SPAAR_OMSCHRIJVING`, gedefinieerd in
    `overzicht.ts` en doorgegeven door `sparen.ts`) in de **vorige**
    periode, met een positief bedrag, op de (ingekorte) einddatum, dus in de
    laatste week. Extra en de rest zijn samen één uitgave in Extra. Opslaan in
    één taak van de wachtrij: eerst de spaarboekingen, dan het inkorten, dan
    de nieuwe periode.
  - Het voorgestelde startsaldo is het eindsaldo (met de keuze
    houden/verplaatsen) **min** het spaarbedrag; bij het vooraf ingevulde
    bedrag dus €0,00. Het volgt het veld tijdens het typen; een zelf ingevuld
    startsaldo blijft staan. Een negatief startsaldo mag en staat rood.
- De **lopende periode** is altijd de laatst gestarte (`periodes.at(-1)`).
  Eerdere periodes zijn alleen-lezen; na "Toch bewerken" (met bevestiging) zijn
  ze voor die sessie bewerkbaar (`Staat.ontgrendeld`).
- Instellingen bewaren werkt ook de snapshot van de lopende periode bij
  (`Boek.werkLopendeBij`). Eerdere periodes houden hun eigen snapshot.
- Een uitgave hoort bij een periode via `periodeId`, niet via zijn datum.

### Weekblokken (`weken.ts`)

`weekblokken(start, eind, weekStartDag)` deelt een periode op.

- De **startdag van de week is instelbaar** (0 = zondag … 6 = zaterdag). De
  standaard in de code en de database is zaterdag (zoals de sheet); de
  gebruiker heeft hem nu op **maandag** staan.
- Een blok begint op elke startdag die binnen de periode valt. Een periode van
  een maand heeft daardoor altijd 4 of 5 blokken, en geen week telt in twee
  periodes mee.
- **Eerste blok:** begint op de startdatum van de periode. Dagen vóór de eerste
  startdag horen bij blok 1, dat daardoor langer dan 7 dagen kan zijn.
- **Laatste blok:** eindigt op de einddatum van de periode en is dus meestal
  korter dan 7 dagen. De dagen erna horen bij de volgende periode.
- Voorbeeld (in de tests): 13 nov t/m 17 dec met startdag maandag geeft
  "13 t/m 22", "23 t/m 29", "30 t/m 6", "7 t/m 13", "14 t/m 17".
- Valt er geen startdag in de periode, dan is er één blok voor de hele periode.
- `weekIndexVoorDatum(blokken, datum)`: het laatste blok waarvan de start op of
  vóór de datum ligt. **Algemene regel:** een uitgave met een datum vóór de
  startdatum van zijn periode telt in het eerste blok, een uitgave met een
  datum ná de einddatum in het laatste blok. Zo raakt een uitgave nooit buiten
  beeld (Vandaag, Weken, Overzicht) en tellen de weken samen altijd alle
  uitgaven van de periode.
- `huidigeWeekIndex(blokken, vandaag)`: het blok waarin vandaag valt; −1 als
  vandaag vóór de periode ligt, het aantal blokken als vandaag erna ligt.
- De weekindeling wordt nergens opgeslagen; hij wordt steeds uit de datums
  berekend.

### De drie potten (`potten.ts`)

Het salaris wordt verdeeld over drie potten; standaard **62 / 25 / 13**, per
periode instelbaar (de som moet 100 zijn, `verdelingKlopt`).

| Pot (`Pot`) | In de app | Gebruik |
| --- | --- | --- |
| `vast` | Vaste lasten | vaste lasten, daarna de weekpot voor boodschappen e.d. |
| `persoonlijk` | Persoonlijk | abonnementen en termijnen, daarna de weekpot voor hobby, uit eten, kleding |
| `extra` | Extra | eenmalige grotere uitgaven en ontvangen geld; wat overblijft is wat echt gespaard wordt |

`verdeelPotten` rondt elke pot afzonderlijk af op hele centen, net als de
sheet. `WeekPot` is `vast | persoonlijk`: alleen die twee hebben een weekpot en
vaste lasten.

### Weekpot en doorschuiven (`potten.ts`, `overzicht.ts`)

- **Weekpot** = pot − vaste lasten in die pot (alle regels van de periode, met
  of zonder V). `weekpot()`.
- De weekpot wordt gelijk over de blokken verdeeld (`verdeelOverWeken`); centen
  die niet te delen zijn gaan naar de eerste weken, zodat de som exact klopt.
- **Fase van een week** (`WeekFase`, ten opzichte van vandaag):
  - **voorbij**: de einddatum ligt vóór vandaag;
  - **huidig**: vandaag valt in de week;
  - **komend**: de startdatum ligt na vandaag.

  Bekijk je een eerdere (afgesloten) periode, dan zijn alle weken voorbij
  (`berekenOverzicht(…, { vandaag, afgesloten: true })`). In de lopende periode
  na de einddatum zijn ook alle weken voorbij; vóór de startdatum zijn ze
  allemaal komend.
- **Doorschuiven** (`schuifDoor(basis, uitgegeven, huidige)`) gebeurt **alleen
  vanuit voorbije weken naar de huidige week**, niet van week tot week door de
  toekomst heen. Een voorbije week schuift zijn eigen resultaat door
  (weekbedrag − uitgaven van die week, een tekort is negatief); de huidige
  week krijgt de som daarvan. Per week en per pot levert dat een `WeekStand`:
  `fase`, `basis` (weekbedrag), `doorgeschoven` (alleen in de huidige week,
  anders 0), `beschikbaar` (basis + doorgeschoven), `uitgegeven`, `over` en
  `eigenOver` (basis − uitgegeven).
- De **kop van een week** toont per kolom groot `over`, rood als het negatief
  is; ingeklapt alleen die regel:
  - voorbije week: het eigen resultaat (weekbedrag − uitgaven van die week),
    zonder doorgeschoven bedrag. Dit is ook wat die week doorschuift;
  - huidige week: het eigen resultaat + de som van de eigen resultaten van
    alle voorbije weken in de periode;
  - komende week: het eigen resultaat (weekbedrag − de uitgaven die er al in
    staan), zonder doorgeschoven bedrag.

  Dat geldt overal: Vandaag, Weken en Overzicht. Een **opengeklapte week**
  heeft de kolomnamen boven die bedragen en daaronder kleine, grijze regels
  (`Opbouw` in `WeekBlok.tsx`): "weekbedrag" (`eigenOver`) en, alleen in de
  huidige week en alleen als er in een van de kolommen iets is doorgeschoven,
  "doorgeschoven" (`formatMetTeken`, rood als het negatief is); een kolom met
  €0 blijft dan leeg. Daaronder staan de uitgaven. De kolomkop boven de lijst
  op Weken heet "Over".
- De markering "deze week" en de rand op Overzicht volgen uit `fase === "huidig"`.
- Uitgaven uit de pot **Extra tellen niet mee** in de weekbedragen.
  Extra = salaris × percentage − alle extra-uitgaven van de periode.
- `berekenOverzicht(periode, regels, uitgaven, { vandaag, afgesloten })` in
  `overzicht.ts` leidt alle cijfers van één periode af: potten, weken (met hun
  fase), status van de vaste lasten en het saldo. De UI rekent zelf niets uit;
  `useBeeld()` geeft `vandaagISO()` mee en `afgesloten` voor elke periode die
  niet de lopende is.
- Wat er **per pot** over is (`overzicht.vast.over`, de potten op Vandaag en
  Overzicht) is altijd weekpot − alle uitgaven van de periode, los van de
  fases.

### Vaste lasten, de V en termijnen (`termijnen.ts`)

- `VasteLast` is de **standaardlijst**. `PeriodeRegel` is de **snapshot** van
  een vaste last in één periode: eigen `bedrag`, `betaald` en `termijnNr`.
- **De V (betaald):** tik op het vakje bij een vaste last en er verschijnt een
  schuine V-stempel; de regel wordt grijs. Hoeveel er nog openstaat, staat op
  Overzicht ("Nog te betalen").
- Het bedrag van een regel is per periode aan te passen; het standaardbedrag
  blijft staan. Op het scherm Vaste lasten is het bedrag gewone tekst: een tik
  op de rij (niet op het vakje) opent het bewerkvenster (`PostFormulier`) met
  bovenaan "Bedrag deze periode" en, in de lopende periode, daaronder de post
  zelf (naam, standaardbedrag, pot, termijnen, verwijderen). In een ontgrendelde
  eerdere periode staat er alleen het periodebedrag. Wijzig je het standaardbedrag, dan volgt de lopende periode
  alleen als het bedrag daar niet al afweek (`Boek.wijzigVasteLast`).
- **Termijnen:** `termijnHuidig` / `termijnTotaal`, getoond als
  "Naam · 3/8" (`termijnLabel`). Bij een nieuwe periode (`bouwNieuwePeriode`)
  gaat een post die al in de vorige periode stond één termijn verder; stond hij
  daar nog niet, dan begint hij op de ingevulde termijn. Na de laatste termijn
  doet de post niet meer mee en wordt hij `actief: false`.
- **Eenmalige post = termijn 1/1.** Hij telt één periode mee en verdwijnt
  daarna vanzelf. Aanmaken via *Vaste lasten → Post toevoegen*.
- **Aankoop in termijnen** (`Boek.voegTermijnAankoopToe`): de schakelaar "In
  termijnen" in het uitgaveformulier (alleen in de lopende periode, minimaal 2
  termijnen) maakt twee dingen aan:
  - de **eerste termijn als gewone uitgave** op de gekozen datum en in de
    gekozen pot (Vaste lasten of Persoonlijk), met de omschrijving
    "Naam · 1/n" (`eersteTermijnOmschrijving`). Hij telt dus mee in het
    weekbedrag van die week en staat in de lijst van die week; bij het
    samenvoegen is "Naam · 1/3" een eigen naam. Hij wordt geen snelknop
    (`topWinkels` slaat hem over);
  - een **vaste last** "Naam" (zonder "· 1/n") met het bedrag per termijn,
    dezelfde pot en **termijn 2/n**, **zonder regel in de lopende periode**
    (anders telt hij dubbel). `bouwNieuwePeriode` neemt hem in de volgende
    periode op als 2/n, want hij stond niet in de vorige periode; daarna schuift
    hij door tot n/n en wordt hij inactief.
- **Formulier bij "In termijnen":** de potkeuze blijft staan, maar alleen met
  Vaste lasten en Persoonlijk; stond de pot op Extra, dan springt hij naar
  Persoonlijk. "Ontvangen / terugbetaling" en "In termijnen" sluiten elkaar uit
  (de een zet de ander uit).
- **Koppeling tussen eerste termijn en vaste last** (`zoekVolgendeTermijnen`,
  `Boek.volgendeTermijnenVan`): er is geen kolom voor. De koppeling gaat op
  naam (zonder verschil in hoofdletters), pot, bedrag, `termijnHuidig = 2` met
  hetzelfde totaal, actief, en geen regel in de lopende periode. Een post die
  in een periode heeft gestaan, staat in de lopende periode of is al verder
  dan termijn 2, en koppelt dus niet meer. Is het bedrag van de eerste termijn
  achteraf gewijzigd, dan koppelt hij ook niet meer.
- **Verwijderen van een eerste termijn:** is er een gekoppelde vaste last, dan
  vraagt het bewerkvenster "Ook de volgende termijnen verwijderen?" met "Ja,
  alles" (ook de vaste last weg) en "Alleen deze". Zonder koppeling gaat alleen
  de uitgave weg. Een vaste last die los wordt verwijderd op Vaste lasten laat
  de uitgave in de week staan.
- **Bewerken van een eerste termijn** verandert alleen die uitgave; het
  bewerkvenster zegt dat met een hint. De vaste last pas je aan op Vaste
  lasten.
- Termijnposten die met de oude werkwijze zijn aangemaakt (vaste last 1/n met
  een regel in de periode waarin hij is gekocht) blijven gewoon werken.
- Een nieuwe periode neemt alle actieve vaste lasten mee met het
  standaardbedrag en zonder V.

### Uitgaven en ontvangen geld

- `Uitgave`: `datum`, `bedrag`, `omschrijving`, `pot`, `aangemaaktOp`.
- **Ontvangen geld of een terugbetaling is een negatief bedrag.** De schakelaar
  "Ontvangen / terugbetaling" in het formulier draait het teken om. Een
  negatief bedrag maakt de week ruimer, vult Extra aan en verhoogt het saldo;
  er is nergens aparte logica voor.
- In een opengeklapte week (`groepen.ts`, `groepeerUitgaven`) worden uitgaven
  met dezelfde naam in dezelfde pot één regel ("Naam (2×)" met het totaal).
  Namen worden vergeleken zonder verschil in hoofdletters en zonder spaties aan
  begin of eind. Dezelfde naam in een andere pot blijft een aparte regel. De
  volgorde is die van de eerste uitgave. Extra staat niet in de week.
- **Invoeren** gaat met `ui/UitgaveInvoer.tsx`, op Vandaag, in een open week
  op Weken en op Extra. Het formulier is **standaard ingeklapt** achter de knop
  "+ Uitgave" over de volle breedte: geen veld krijgt vanzelf focus, dus het
  toetsenbord komt niet omhoog bij het openen van de app. Een tik op de knop
  klapt het formulier open met de focus op het bedrag en schuift het boven het
  toetsenbord. Na "Zet erbij" blijft het open en leeg, met de focus weer op
  het bedrag. "Klaar" in de kop klapt het in; dat gebeurt ook vanzelf bij een
  andere tab, week of periode (het onderdeel wordt dan opnieuw opgebouwd), en
  wat half was ingevuld is dan weg. Het bewerkvenster van een bestaande uitgave
  gebruikt `UitgaveFormulier` rechtstreeks en is altijd open.
- **Snelknoppen** (`topWinkels` in `overzicht.ts`): 6 knoppen boven het
  formulier, uit de laatste 400 opgehaalde uitgaven (`Basis.recent`, nieuwste
  eerst op `aangemaakt_op`, met omschrijving, pot en datum).
  - Eerst de omschrijvingen met een **datum in de laatste 21 dagen**
    (`SNELKNOP_DAGEN`; vandaag en de 20 dagen ervoor) of **in de toekomst**.
    Alleen die uitgaven tellen; volgorde: aantal keer, bij gelijk aantal het
    meest recent gebruikt eerst.
  - Zijn dat er minder dan 6, dan aanvullen met de oudere omschrijvingen uit
    de opgehaalde uitgaven (op aantal en recentheid), daarna met de winkellijst
    uit de instellingen. Geen dubbele namen (zonder verschil in hoofdletters).
  - Nooit een knop: de eerste termijn van een aankoop ("Jas · 1/3") en de
    spaarboeking (`isSpaarOmschrijving`: begint met `SPAAR_OMSCHRIJVING`,
    ongeacht hoofdletters en spaties).
  - Een tik vult de naam in en zet de pot op die van het laatste gebruik.
  - Het scherm Extra heeft een eigen lijst (alleen Extra-uitgaven, zonder
    winkellijst), met dezelfde regels.

### Saldo (`overzicht.ts`, `berekenSaldo`)

```
saldo = startsaldo + salaris − (vaste lasten met een V + alle uitgaven in de periode)
```

- Uitgaven tellen uit alle drie de potten. Ontvangen geld is negatief en telt
  dus vanzelf op.
- Vaste lasten **zonder V tellen nog niet mee**: het saldo is wat er nu op de
  rekening hoort te staan.
- Het salaris komt uit de snapshot van de periode.
- **Startsaldo** staat per periode in `hb_periodes.startsaldo` en kan negatief
  zijn. Bij een nieuwe periode is het voorstel het saldo van de vorige periode
  op dat moment (`Boek.eindsaldoLopende`); zonder vorige periode 0. Het is in
  het scherm "Nieuwe periode starten" aan te passen, en later via een tik op
  het saldo in de kop of via *Instellingen → Saldo en startsaldo*
  (`ui/SaldoBlad.tsx`, `Boek.wijzigStartsaldo`).
- Bij "Naar de nieuwe periode verplaatsen" (zie Periode) telt het voorstel de
  verplaatste uitgaven niet mee, en het spaarbedrag (stap Sparen) gaat er
  nog af.
- Het startsaldo wordt bij het starten vastgelegd. Wijzigt de vorige periode
  daarna nog, dan schuift het niet mee.
- Het numerieke toetsenbord van iOS heeft geen minteken; daarom heeft het
  saldoveld een schakelaar "Onder nul" (`ui/SaldoVeld.tsx`, `parseSaldo`).

### Kerncijfers (`overzicht.ts`, `berekenKerncijfers`)

De cijfers bovenaan de tab Overzicht, met de namen uit de sheet. Ze zitten ook
in `berekenOverzicht` (`overzicht.kern`).

| Label | Formule |
| --- | --- |
| Salaris | salaris uit de snapshot van de periode |
| Saldo | het saldo hierboven (`overzicht.saldo.saldo`) |
| Total | alle vaste lasten van de periode (met of zonder V) + alle uitgaven |
| Uitgave | vaste lasten met een V + alle uitgaven |
| Rest | salaris − Total |
| Wrk rest | salaris − Uitgave |

Uitgaven tellen uit alle drie de potten; ontvangen geld is negatief en telt
vanzelf mee. Het startsaldo doet niet mee: Saldo = Wrk rest + startsaldo.

### Tab Overzicht (`ui/schermen/Overzicht.tsx`)

Het hele plaatje van de periode in beeld, **alleen-lezen**; bladeren tussen
periodes werkt zoals overal. Vier delen: de kerncijfers; per pot het
percentage, het budget (salaris × percentage) en wat er over is (dezelfde
bedragen als de potten op Vandaag); alle kosten ("Nog te betalen: € X (n
posten)", de lijsten Vaste lasten en Abonnementen & termijnen met een kleine V
bij afgevinkte posten, en Extra met de datum en in de kop, rechts, wat er nog
over is in de pot Extra: `overzicht.extra.over`, hetzelfde bedrag als bij
"Per pot", rood als het negatief is; de andere twee koppen hebben geen
bedrag); en alle weken opengeklapt
(`WeekBlok` met `alleenLezen`: geen knoppen, geen formulier, samengevoegde
regels klappen niet uit). Elke week is daar een eigen kaart met een donkere
kop (`--papier-kop`) en witruimte ertussen; de huidige week heeft een rand in
de stempelkleur (`hb-week-nu`). Op een telefoon staan de twee lijsten naast elkaar
met Extra eronder; vanaf 900px staan ze alle drie naast elkaar en is de pagina
breder (`hb-root-breed`, alleen op deze tab).

## Architectuur

Vite + React 19 + TypeScript (strict, `noUncheckedIndexedAccess`), als PWA
(`vite-plugin-pwa`, service worker met `autoUpdate`). Geen router-bibliotheek,
geen state-bibliotheek, geen CSS-framework.

```
src/
  logica/   pure rekenlogica + tests
    geld.ts        centen, formatEuro, formatMetTeken, formatInvoer, parseBedrag, parseSaldo
    datum.ts       ISO-datums ("2026-11-13"), rekenen in UTC, formatKort/formatMetDag/formatDagMaand/formatMoment
    potten.ts      verdeling, weekpot, verdeelOverWeken, schuifDoor
    weken.ts       weekblokken, weekIndexVoorDatum, huidigeWeekIndex
    sparen.ts      spaarRuimte, spaarVoorstel, verdeelSpaarbedrag, spaarBoekingen
    termijnen.ts   VasteLast, PeriodeRegel, bouwNieuwePeriode, termijnLabel,
                   eersteTermijnOmschrijving, zoekVolgendeTermijnen
    overzicht.ts   Periode, Uitgave, berekenOverzicht, berekenSaldo,
                   berekenKerncijfers, uitgavenVanaf, topWinkels,
                   SNELKNOP_DAGEN, SPAAR_OMSCHRIJVING
    groepen.ts     groepeerUitgaven (samenvoegen in een week)
    startdata.ts   import-/exportformaat, leesStartdata (validatie)
  data/     opslag en toestand
    backend.ts          de interface Backend
    supabaseBackend.ts  rijen ↔ domeinobjecten, euro ↔ centen
    geheugenBackend.ts  demo-backend (localStorage), met storingsmodus
    supabase.ts         client, DEMO-vlag
    boek.ts             de store: toestand + alle acties
    wachtrij.ts         opslag-wachtrij
    tijdslimiet.ts      time-outs, isStoring, fetch die Auth-verzoeken afbreekt
    momentopname.ts     laatst geladen gegevens in localStorage (bij een storing)
  ui/       schermen en onderdelen
    context.ts          useBoek, useStaat, useBeeld, useWinkels
    WeekBlok.tsx        weekblok, uitgaven in kolommen; UitgavenLijst (scherm Extra)
    UitgaveInvoer.tsx   knop "+ Uitgave" met het inklapbare formulier
    UitgaveFormulier.tsx, Potten.tsx, Blad.tsx (dialoog), Inloggen.tsx
    NieuwePeriode.tsx, SaldoBlad.tsx, SaldoVeld.tsx
    schermen/           Vandaag, Weken, Overzicht, VasteLasten, Extra, Instellingen
  App.tsx   schil: sessie, kop met periode en saldo, tabs, meldingen
  stijl.css alle stijl, klassen met voorvoegsel hb-
```

- **Bedragen in centen.** In alle TypeScript-code is een bedrag een heel aantal
  centen (`Centen`), zodat er geen afrondingsfouten ontstaan. Alleen aan de
  randen wordt omgerekend: de database (numeric in euro's, in
  `supabaseBackend.ts`), de import/export (euro's, `startdata.ts` en
  `Boek.exporteer`) en het scherm (`formatEuro`, `parseBedrag`).
- **Datums** zijn ISO-strings zonder tijd; rekenen gebeurt in UTC zodat
  zomertijd geen dag verschuift. `vandaagISO()` gebruikt de lokale datum.
- **Backend-interface** (`backend.ts`): `laadBasis`, `laadPeriode` en
  schrijfacties die allemaal **idempotent** zijn (upsert op id, verwijderen op
  id), zodat een mislukte actie veilig opnieuw kan. Twee implementaties:
  `maakSupabaseBackend` (productie) en `maakGeheugenBackend` (demo). Een nieuw
  veld moet in beide, en in de nep-backend van `boek.test.ts` als die het raakt.
- **De store** (`Boek` in `boek.ts`): één object met de toestand (`Staat`) en
  alle acties, gekoppeld aan React via `useSyncExternalStore`. Elke actie past
  de toestand **meteen** aan (optimistisch) en zet het opslaan in de wachtrij.
  Ids worden in de client gemaakt (`crypto.randomUUID()`).
- **De opslag-wachtrij** (`Wachtrij`): slaat wijzigingen één voor één en in
  volgorde op. Mislukt er één, dan stopt de rij en wachten latere wijzigingen,
  zodat nooit een oudere versie over een nieuwere heen wordt geschreven.
  Bovenaan verschijnt "Opslaan lukte niet" met "Opnieuw proberen"; bij het
  `online`-event wordt het vanzelf opnieuw geprobeerd. De rij staat alleen in
  het geheugen; bij sluiten met wachtende wijzigingen waarschuwt de browser.
- **Laden:** `laad()` haalt de basis en de lopende periode op. Eerdere periodes
  worden pas geladen als je ernaartoe bladert (`kiesPeriode`). Zie
  "Storing bij Supabase" voor de time-out en de momentopname.
- **`useBeeld()`** geeft de periode in beeld met `berekenOverzicht` erover, plus
  `isLopende` en `bewerkbaar`. Schermen lezen daaruit en roepen acties op
  `useBoek()` aan.
- **Tabs via de hash** (`#/weken`), zodat verversen op GitHub Pages geen 404
  geeft. Er zijn zes tabs: Vandaag, Weken, Vaste lasten, Extra, Overzicht en
  Instellingen. Die laatste heet in de tabbalk "Instellen" (met het volledige
  woord als `aria-label`), zodat alle zes op 360px passen.
- **Invoervelden voor bedragen** houden een string bij en parsen pas bij
  opslaan of blur, zodat "12," te typen is.

## Storing bij Supabase

Als Supabase (vooral Auth) niet antwoordt, blijft de app bruikbaar om te kijken
en blijft de login bewaard.

**Time-outs** (`data/tijdslimiet.ts`, `TIJDSLIMIET_MS` = 10 seconden):

- `metTijdslimiet(belofte, ms)`: wacht hooguit `ms`; daarna een
  `TijdslimietFout`. Het verzoek zelf loopt door, de uitkomst wordt genegeerd.
- `maakFetchMetTijdslimiet` zit als `global.fetch` in `createClient`
  (`data/supabase.ts`) en breekt **alleen verzoeken naar `/auth/v1/`** na 10
  seconden af (token verlengen, inloggen). Supabase ziet een afgebroken
  verzoek als netwerkfout (`AuthRetryableFetchError`) en **houdt de login dan
  vast**. Verzoeken naar de database (ook de import en de wachtrij) hebben
  geen tijdslimiet.
- `isStoring(e)`: time-out of netwerkfout ("Failed to fetch", "Load failed",
  status 0), geen inhoudelijke fout zoals een fout wachtwoord.

**Opstarten** (`App.tsx`, `MetSessie`): de app leest de user_id uit de login
die Supabase in `localStorage` (`hb-sessie`) bewaart, zonder netwerk
(`leesBewaardeGebruiker`). Is die er, dan start het `Boek` meteen; elk
databaseverzoek wacht intern op het verlengen van het token, dus de
tijdslimiet van `Boek.laad()` dekt sessie én basisdata. Is er geen leesbare
login, dan vraagt de app `getSession()` met tijdslimiet. Alleen de gebeurtenis
`SIGNED_OUT` logt uit; een lege `INITIAL_SESSION` (die Supabase bij een
storing stuurt) wordt genegeerd. Een time-out of netwerkfout leidt nooit tot
`signOut()`.

**`Boek.laad()`** heeft een tijdslimiet. Gaat het mis door een storing, dan:

- met een momentopname van deze gebruiker: de app toont die, **alleen lezen**
  (`Staat.alleenLezen = { bewaardOp }`);
- zonder momentopname: het storingsscherm "Supabase reageert niet. Je gegevens
  zijn veilig; probeer het zo opnieuw." (`Staat.laadStoring`);
- een andere fout (geen storing) geeft het gewone foutscherm.

`laad({ stil: true })` probeert opnieuw zonder het scherm te wisselen
(`opnieuwBezig`). Dat gebeurt na een tik op "Opnieuw proberen", **elke 30
seconden** (`OPNIEUW_MS`), bij `visibilitychange` (de app komt weer in beeld)
en bij `online`. Lukt het, dan komen de verse gegevens in beeld, verdwijnt de
melding en kan er weer ingevoerd worden; de periode die in beeld was blijft in
beeld. `laad()` doet niets zolang er wijzigingen in de wachtrij staan.

**Momentopname** (`data/momentopname.ts`, sleutel `hb-momentopname`):
`{ versie, gebruiker, bewaardOp, instellingen, vasteLasten, periodes, data }`,
met alleen de periodes die geladen waren (altijd de lopende). Het `Boek`
bewaart hem na elk geslaagd laden (ook van een eerdere periode) en elke keer
dat de wachtrij leeg en zonder fout is, dus alleen als de toestand gelijk is
aan die op de server. Een ander versienummer, een ander account of een
beschadigde inhoud wordt gewist en niet gebruikt. Bij "Uitloggen" en bij
`SIGNED_OUT` wordt hij gewist. Lukt `localStorage` niet, dan werkt de app
zonder momentopname. Hij staat alleen op het toestel.

**Alleen lezen:** bovenaan staat "Geen verbinding · gegevens van za 21 nov
11:12" met "Opnieuw proberen". `useBeeld().bewerkbaar` is false en
`useBeeld().alleenLezen` true: "+ Uitgave" staat zichtbaar uit met de reden
eronder, de V en het bewerken van uitgaven en vaste lasten staan uit, "Post
toevoegen" en "Toch bewerken" zijn weg, en in Instellingen staan de velden,
"Nieuwe periode starten", import en export uit (het saldo bekijken en
uitloggen werken). Daarnaast weigert elke actie van het `Boek`
(`magSchrijven`), zodat er niets in de wachtrij komt. Bladeren kan alleen naar
periodes die in de momentopname zitten.

**Tijdens gebruik** verandert er niets: valt de verbinding weg terwijl de app
open is, dan geeft de wachtrij "Opslaan lukte niet" met "Opnieuw proberen".

**Inloggen** (`ui/Inloggen.tsx`): na 10 seconden, of bij een netwerkfout,
staat er "Supabase reageert niet, probeer het zo opnieuw." en kan er meteen
opnieuw getikt worden. Een fout wachtwoord geeft "E-mailadres of wachtwoord
klopt niet."

**Uitloggen** wist eerst de momentopname en roept dan
`signOut({ scope: "local" })` aan: alleen dit toestel, en dat lukt ook zonder
verbinding.

### Runbook: Supabase Auth hangt

- **Symptomen:** de app blijft hangen bij het opstarten (sinds de vijfde ronde:
  na 10 seconden het storingsscherm of de alleen-lezen-weergave), of inloggen
  eindigt met "Failed to fetch" (nu: "Supabase reageert niet, probeer het zo
  opnieuw").
- **Controleren:** Supabase-dashboard → Logs → Edge logs (API gateway). Kijk
  naar `OPTIONS` en `POST` op `/auth/v1/token`: een **400 na ongeveer 43
  seconden**, zonder CORS-headers, wijst op een hangende Auth. De database kan
  intussen gewoon werken.
- **Oplossing:** Project Settings → General → **Restart project**. Een reboot
  van alleen de database helpt niet.
- **Niet de cache of de websitegegevens wissen.** Daarmee gaat de bewaarde
  login weg en moet je opnieuw inloggen, wat tijdens de storing niet lukt.
- **Voorbeeld:** op 20 november hing Auth urenlang. De app bleef hangen op
  "Even kijken of je nog ingelogd bent…" en na het wissen van de cache gaf
  inloggen "Failed to fetch". Een herstart van het project loste het op; de
  login bleef al die tijd bewaard.

## Datamodel

Vijf tabellen in het schema `public`, allemaal met voorvoegsel `hb_`.
Migraties staan in `supabase/migrations/`:

- `20261113120000_hb_huishoudboek.sql`: tabellen, indexen, RLS, rechten.
- `20261113180000_hb_periodes_startsaldo.sql`: kolom `startsaldo`.

Bedragen zijn `numeric(12, 2)` in euro's. Elke tabel heeft
`user_id uuid default auth.uid()` met een verwijzing naar `auth.users`
(`on delete cascade`).

**`hb_instellingen`** (één rij per gebruiker, `user_id` is de primary key)

| Kolom | Type | Opmerking |
| --- | --- | --- |
| `salaris` | numeric | ≥ 0 |
| `perc_vast`, `perc_persoonlijk`, `perc_extra` | smallint | samen 100 (check) |
| `week_startdag` | smallint | 0 = zondag … 6 = zaterdag, standaard 6 |
| `winkels` | text[] | aanvulling voor de snelknoppen |
| `bijgewerkt_op` | timestamptz | |

**`hb_vaste_lasten`** (de standaardlijst)

| Kolom | Type | Opmerking |
| --- | --- | --- |
| `id` | uuid | |
| `naam` | text | niet leeg |
| `standaard_bedrag` | numeric | |
| `pot` | text | `vast` of `persoonlijk` |
| `termijn_huidig`, `termijn_totaal` | smallint null | beide null, of 1 ≤ huidig ≤ totaal |
| `actief` | boolean | false na de laatste termijn |
| `volgorde` | integer | |
| `aangemaakt_op` | timestamptz | |

**`hb_periodes`** (met snapshot van salaris en verdeling)

| Kolom | Type | Opmerking |
| --- | --- | --- |
| `id` | uuid | |
| `startdatum`, `einddatum` | date | einddatum ≥ startdatum; uniek op (`user_id`, `startdatum`) |
| `salaris` | numeric | snapshot |
| `perc_vast`, `perc_persoonlijk`, `perc_extra` | smallint | snapshot, samen 100 |
| `week_startdag` | smallint | snapshot |
| `startsaldo` | numeric | standaard 0, mag negatief |
| `aangemaakt_op` | timestamptz | |

**`hb_periode_vaste_lasten`** (snapshot van de vaste lasten per periode)

| Kolom | Type | Opmerking |
| --- | --- | --- |
| `id` | uuid | |
| `periode_id` | uuid | FK (`periode_id`, `user_id`) → `hb_periodes`, cascade |
| `vaste_last_id` | uuid null | wordt null als de standaardpost verdwijnt; uniek per periode |
| `naam`, `pot`, `bedrag` | | kopie, per periode aan te passen |
| `betaald` | boolean | de V |
| `termijn_nr`, `termijn_totaal` | smallint null | |
| `volgorde` | integer | |

**`hb_uitgaven`**

| Kolom | Type | Opmerking |
| --- | --- | --- |
| `id` | uuid | |
| `periode_id` | uuid | FK (`periode_id`, `user_id`) → `hb_periodes`, cascade |
| `datum` | date | bepaalt het weekblok |
| `bedrag` | numeric | negatief = ontvangen |
| `omschrijving` | text | |
| `pot` | text | `vast`, `persoonlijk` of `extra` |
| `aangemaakt_op` | timestamptz | |

**Afscherming (RLS).** Het project heeft ook gebruikers van een andere app, dus
"ingelogd" is niet genoeg.

- RLS staat aan op elke tabel.
- Policies bestaan alleen voor de rol `authenticated`, voor select, insert,
  update en delete, steeds met `user_id = (select auth.uid())`.
- De rol `anon` heeft geen policies en ook geen tabelrechten (`revoke all`,
  daarna alleen `grant … to authenticated`).
- Geen `SECURITY DEFINER`, en ook verder geen functies of triggers.
- De samengestelde foreign keys op (`periode_id`, `user_id`) zorgen dat een
  regel of uitgave nooit aan de periode van een ander kan hangen.
- De client stuurt `user_id` nooit mee; de default vult hem in.

**Snapshots.** Een periode legt zijn salaris, verdeling, startdag en startsaldo
vast, en krijgt eigen regels voor de vaste lasten. Zo blijven oude periodes
kloppen als de instellingen of de standaardlijst later veranderen.

## Supabase

- De app draait in het **bestaande Supabase-project "filmavond"**, dat ook door
  een andere app wordt gebruikt, met eigen tabellen en gebruikers.
- **Maak of wijzig alleen `hb_`-objecten.** Raak geen andere tabellen,
  functies, policies of instellingen aan.
- **Migraties voert Claude Code niet uit**, ook niet als er Supabase-tools
  beschikbaar zijn. Zet een nieuw bestand in `supabase/migrations/`; de
  gebruiker laat het uitvoeren.
- Migraties zijn **additief en idempotent**: `add column if not exists`,
  bestaande data blijft ongemoeid. Geen persoonlijke data in een migratie.
- De backend leest een nog ontbrekende kolom als standaardwaarde
  (`startsaldo ?? 0`), zodat de app blijft laden als de deploy vóór de
  migratie komt. Schrijven naar de kolom lukt dan nog niet.
- **Inloggen gaat met e-mail en wachtwoord** (`signInWithPassword`, in
  `ui/Inloggen.tsx`). Niet met een magic link of e-mailcode: de e-mailtemplates
  aanpassen kan niet zonder eigen SMTP, en op iOS opent een link uit de mail in
  Safari en niet in de app op het beginscherm, die een eigen opslag heeft.
- **Aanmelden is dicht.** De app heeft geen registratie en geen "wachtwoord
  vergeten"; het account wordt in het Supabase-dashboard beheerd. Het is
  hetzelfde account als in de andere app.
- De sessie staat in `localStorage` (`storageKey: "hb-sessie"`) en wordt vanzelf
  ververst; `detectSessionInUrl` staat uit.
- De client gebruikt `VITE_SUPABASE_URL` en `VITE_SUPABASE_PUBLISHABLE_KEY`
  (`sb_publishable_…`). De publishable key mag in de browser staan; de
  afscherming zit in RLS.

## Deploy

- **GitHub Pages** via `.github/workflows/deploy.yml` ("Test en deploy"). Bij
  een push naar `main`: `npm ci`, tests, build, upload, deploy. Bij een pull
  request draaien alleen de tests en de build.
- Secrets in GitHub Actions: `VITE_SUPABASE_URL` en
  `VITE_SUPABASE_PUBLISHABLE_KEY`. Ontbreken ze op `main`, dan stopt de
  workflow met een duidelijke fout.
- **`base` in Vite**: de workflow zet `VITE_BASE` op `/<repo-naam>/`; lokaal is
  de standaard `/money-map/` (`vite.config.ts`). Het PWA-manifest gebruikt
  dezelfde `base` voor `start_url` en `scope`.
- Een merge naar `main` staat dus binnen een paar minuten live. Hoort er een
  migratie bij, laat die dan eerst uitvoeren.

## Vormgeving

Papier en inkt: een rustig kasboek, geen dashboard. Alle stijl staat in
`src/stijl.css`.

| Token | Waarde | Gebruik |
| --- | --- | --- |
| `--papier` | `#e9ede4` | achtergrond (groengrijs papier) |
| `--papier-op` | `#f6f8f2` | kaarten, open weekblok, dialoog |
| `--papier-kop` | `#dce3d4` | kop van een weekkaart op Overzicht |
| `--inkt` | `#1b2a24` | tekst, dikke lijnen |
| `--inkt-zacht` | `#56655c` | labels, bijschriften |
| `--lijn` | `#c6d0be` | dunne lijnen, randen |
| `--stempel` | `#8c2f39` | de V, hoofdknop, actieve tab, links |
| `--rood` | `#a8322a` | negatieve bedragen, fouten |
| `--groen` | `#2f6b4a` | ontvangen geld, "gelukt" |
| `--wit` | `#fff` | invoervelden |

- **Lettertypes** (lokaal via `@fontsource`, geen externe verzoeken):
  **Instrument Serif** voor koppen (`--serif`), **IBM Plex Sans** voor tekst
  (`--sans`), **IBM Plex Mono** voor bedragen (`--mono`, met
  `tabular-nums`).
- **De V-stempel** is de signatuur: een schuine (−9°) serif-V in stempelrood,
  bij betaalde vaste lasten, op het inlogscherm en in de iconen.
- Rechte hoeken, geen schaduwen. Labels klein, in hoofdletters met
  letterafstand.
- `--kolom` is de breedte van de kolommen Vaste lasten en Persoonlijk in een
  weekblok (88px, 80px onder de 400px). De ingeklapte rij, de tabel en de
  uitgavenlijst gebruiken hem alle drie, zodat de bedragen recht onder elkaar
  staan.
- Negatief is rood (`hb-rood`), ontvangen is groen (`hb-groen`).
- **Negatieve bedragen** hebben overal een los minteken vooraan: "− € 10,88"
  (`formatEuro`; Intl zou "€ -10,88" geven).
- **Vaste lasten:** een rij is 44px hoog (`hb-post`). Het vakje is 22px, in een
  tikvlak van 44×44px (`hb-stempel`).
- **Overzicht** (`hb-ov-…`) is een leesscherm: tekst van 11–13px, namen worden
  afgekort met "…", bedragen blijven heel en rechts uitgelijnd.

## Tests

- `src/logica/logica.test.ts`: bedragen, potten, weekpot, doorschuiven
  (voorbije, huidige en komende weken; overschrijding en overschot in het
  verleden; afgesloten periode), weekindeling, termijnen, overzicht, import, en
  de snelknoppen (alleen de laatste 21 dagen, toekomst telt mee, geen
  spaarboeking, aanvullen tot 6 zonder dubbele).
- `src/logica/saldo.test.ts`, `src/logica/groepen.test.ts`,
  `src/logica/kerncijfers.test.ts`.
- `src/logica/termijnaankoop.test.ts`: aankoop in termijnen (omschrijving
  "Naam · 1/n", de vaste last 2/3 → 3/3 → weg en 2/2 → weg, de koppeling,
  het weekbedrag, samenvoegen, snelknoppen).
- `src/data/boek.test.ts`: de store met een nep-backend (import, periodes,
  termijnen, aankoop in termijnen met verwijderen en bewerken, optimistisch
  opslaan, startsaldo, export, uitgaven na de nieuwe startdatum houden of
  verplaatsen).
- `src/logica/sparen.test.ts`: het vooraf ingevulde spaarbedrag, de volgorde
  van verdelen (Extra, Persoonlijk, Vaste lasten, rest naar Extra), potten
  met een tekort, 0 of leeg, de boekingen en de potten na het boeken. In
  `boek.test.ts` ook sparen bij een nieuwe periode: houden en verplaatsen,
  startsaldo, de volgorde van opslaan.
- `src/logica/buitenperiode.test.ts`: uitgaven vóór of na de periode in het
  eerste of laatste blok, `uitgavenVanaf`, `formatDagMaand`.
- `src/data/backends.test.ts`: het omzetten van periodes in beide backends.
- `src/data/momentopname.test.ts`: bewaren en teruglezen, versie, `user_id`,
  wissen, ander account, beschadigde inhoud, volle of geblokkeerde opslag.
- `src/data/tijdslimiet.test.ts`: `metTijdslimiet`, `isStoring` en de fetch
  die alleen Auth-verzoeken afbreekt.
- In `boek.test.ts` ook het `Boek` bij een storing: momentopname bewaren,
  alleen lezen, niets in de wachtrij, herstel.
- Controlegetallen uit de sheet die als test vastliggen: de weekpot bij een
  bekend salaris en bedrag aan vaste lasten, wat er van Extra over is, het
  saldo en de kerncijfers (Total, Uitgave, Rest, Wrk rest), en het eindsaldo
  bij een nieuwe periode met uitgaven na de startdatum (300,51 bij houden,
  522,74 voorgesteld bij verplaatsen), en bij sparen: vooraf ingevuld 300,51,
  met 300,00 gespaard een startsaldo van 0,51. Laat deze tests staan; voeg geen andere echte bedragen toe.
- Er zijn geen component- of end-to-end-tests. Schermen controleer je met de
  hand in demo-modus op 360px. Voor een storing: zie "Storingsmodus in demo"
  bij Commando's (storingsscherm, alleen lezen, alle invoer uit, herstel na
  `hbDemoStoring(false)` en "Opnieuw proberen"). Voor de invoer: Vandaag openen (geen veld heeft
  focus, geen bedragveld in beeld) → tik op "+ Uitgave" → de focus staat op het
  bedrag; na "Zet erbij" weer; "Klaar" of een andere tab klapt het in.

## Geschiedenis van keuzes

### Eerste PR (de app zelf)

- **Bedragen in centen**, per pot afgerond: zo komt de app op de cent overeen
  met de sheet.
- **Weekblokken op basis van de startdag binnen de periode**: een maand heeft
  dan altijd 4 of 5 blokken en geen week telt dubbel. In het prototype telde
  een week over de maandgrens in twee maanden mee.
- **Snapshots per periode** (salaris, verdeling, startdag, vaste lasten): oude
  periodes blijven kloppen.
- **Weekindeling en doorschuiven worden berekend, niet opgeslagen**: er kan
  niets uit de pas lopen.
- **Optimistische store met een wachtrij die stopt bij een fout**: invoeren
  voelt direct, en de volgorde van opslaan blijft gegarandeerd.
- **Idempotente schrijfacties en ids uit de client**: opnieuw proberen is
  altijd veilig.
- **Tabs via de hash**: geen 404 bij verversen op GitHub Pages.
- **Knoppen voor de vaakst gebruikte winkels in plaats van `<datalist>`**: dat
  werkt slecht op iOS.
- **Demo-modus**: de app is uit te proberen zonder Supabase en zonder echte
  gegevens.
- **Import is idempotent** (zelfde naam en pot = bijwerken), met een optie om
  eerst alles te vervangen.
- **Inloggen met wachtwoord in plaats van een e-mailcode** (zie "Supabase").
  De brief vroeg om een code; dat bleek niet werkbaar.
- **Eigen lettertypes via `@fontsource`**: werkt offline en zonder verzoeken
  naar derden.

### Tweede ronde (na het eerste dagelijkse gebruik)

- **Ingeklapte weekrij toont het eigen weekbedrag min de uitgaven**, niet
  "beschikbaar" (teruggedraaid in de vijfde ronde, zie ook de zesde ronde). Met het doorgeschoven bedrag erbij was niet te zien hoe een
  week zelf was gegaan. Het doorschuiven is niet veranderd; `eigenOver` is een
  extra veld naast de bestaande.
- **Eerste en laatste blok lopen tot de grenzen van de periode**, in
  `weekblokken()` zelf (`start`/`eind`), niet alleen in het label. Het label
  volgt daardoor uit de data en de blokken dekken de periode precies. De
  toewijzing van datums is gelijk gebleven; een test vergelijkt hem met de oude
  indeling.
- **Uitgaven in een week in twee kolommen**, onder de koppen Vaste lasten en
  Persoonlijk. De potnaam en het gekleurde bolletje zijn daar vervallen omdat
  de kolom het al zegt. Extra staat alleen nog op het scherm Extra.
- **Uitgaven met dezelfde naam in dezelfde pot zijn één regel**, uit te klappen
  naar de losse uitgaven. Het samenvoegen is alleen weergave; in de database
  blijven het losse uitgaven.
- **Saldo in de kop**, het eerste getal dat je ziet: dit hield de gebruiker in
  de sheet bij. Vaste lasten tellen pas mee met een V, zodat het saldo te
  vergelijken is met de bankrekening.
- **Startsaldo per periode** in plaats van een doorlopend berekend saldo: de
  gebruiker kan het gelijkzetten met de werkelijkheid, en een fout in een oude
  periode werkt niet door.
- **Startsaldo aanpassen via een tik op het saldo**, met dezelfde ingang in
  Instellingen. Het blad toont ook de opbouw, zodat te zien is waar het getal
  vandaan komt.
- **Schakelaar "Onder nul"** bij het saldoveld, omdat het numerieke toetsenbord
  van iOS geen minteken heeft.

### Derde ronde (rustiger schermen en de tab Overzicht)

- **"Nieuwe periode starten" alleen nog in Instellingen**: op Vandaag werd de
  knop per ongeluk aangetikt. Het welkomstscherm en de melding "periode
  voorbij" verwijzen met een link naar Instellingen.
- **Het blok met vijf regels is uit de opengeklapte week**: de kop toont al wat
  er over is. Wat overblijft is de doorgeschoven-regel, alleen als die niet €0
  is. Per kolom past "+ € 45,00 doorgeschoven · samen € 112,34 over" niet in
  80px; daarom staan de woorden één keer links en de twee bedragen per kolom
  onder elkaar.
- **Kolomnamen boven de bedragen in de kop van een open week**; de lijst op
  Weken houdt daarnaast zijn ene kopregel voor de ingeklapte weken.
- **Bedrag van een vaste last is tekst, bewerken gaat in een venster**: geen
  dubbele lijn meer en geen bedrag dat per ongeluk wijzigt. Eén venster voor
  het periodebedrag én de post zelf, in plaats van een tik op de naam voor het
  een en een invoerveld voor het ander. `wijzigVasteLast` wordt alleen
  aangeroepen als er aan de post iets veranderd is, zodat een afwijkend
  periodebedrag blijft afwijken.
- **Namen van vaste lasten op één regel** (afgekort met "…"), zodat elke rij
  44px blijft.
- **Kerncijfers in `src/logica`** (`berekenKerncijfers`), met de
  controlegetallen uit de sheet als test.
- **Overzicht tussen Extra en Instellen in de tabbalk** (de invoertabs staan
  bij elkaar, het leesscherm erna), en "Instellen" als kort label:
  zes tabs van 60px op 360px, zonder scrollen of verborgen tabs.
- **Overzicht hergebruikt `WeekBlok`** met `alleenLezen`, zodat de weken er
  hetzelfde uitzien als op Weken.
- **Alleen het Overzicht wordt breed op een groot scherm**; de invoerschermen
  blijven een smalle kolom.

### Vierde ronde (invoer inklapbaar, rustiger kop)

- **Invoerformulier standaard ingeklapt achter "+ Uitgave"**: Vandaag opende
  met de focus op het bedrag, waardoor op de telefoon meteen het toetsenbord
  omhoog kwam, ook als de gebruiker alleen wilde kijken. Eén onderdeel
  (`UitgaveInvoer`) voor Vandaag, Weken en Extra.
- **Openen met `flushSync`**: het formulier staat er dan nog binnen de tik,
  zodat iOS de focus toestaat en het toetsenbord toont.
- **Inklappen bij tab-, week- of periodewissel volgt uit het opnieuw opbouwen
  van het scherm**; de open/dicht-stand staat bewust niet in de store.
- **"Klaar" als tekstknop in plaats van "×"**: een "×" leest als weggooien.
- **Bedrag in de kop van Extra op Overzicht**: wat er in Extra over is, is wat
  de gebruiker spaart. Alleen daar; bij de andere twee lijsten past het niet
  en zegt het minder.
- **Regel "X van Y betaald · nog € Z te gaan" uit de kop**: de kop is nu
  alleen de periode en het saldo. `overzicht.status` blijft bestaan voor "Nog
  te betalen" op Overzicht.

### Vijfde ronde (robuust bij een storing bij Supabase)

Aanleiding: op 20 november hing Supabase Auth urenlang (zie het runbook). De
app bleef eindeloos hangen bij het opstarten.

- **Time-outs van 10 seconden** voor opstarten en inloggen, met een rustige
  melding en "Opnieuw proberen" zonder herladen of uitloggen.
- **Alleen de Auth-verzoeken afbreken** in de eigen `fetch`, niet die naar de
  database: zo kan een grote import nooit door een tijdslimiet stranden.
  Opstarten krijgt daarnaast een tijdslimiet rond het hele laden.
- **Login lezen uit `localStorage` in plaats van te wachten op `getSession()`**:
  die wacht op het verlengen van het token, en dat hing.
- **Alleen lezen bij een storing, niet offline invoeren met synchronisatie.**
  Eenvoud: er is geen wachtrij die het sluiten van de app moet overleven en
  geen samenvoegen van wijzigingen. Er kan dus niets uit sync raken. Storingen
  zijn zeldzaam en kort; kijken is dan genoeg.
- **Momentopname alleen bewaren als de wachtrij leeg is**: dan is hij gelijk
  aan de server, en toont hij nooit een wijziging die niet is opgeslagen.
- **Opnieuw proberen elke 30 seconden**, en meteen bij terugkeren in de app
  (`visibilitychange`) of bij `online`: vaak genoeg om snel te herstellen,
  zonder Supabase tijdens een storing te bestoken.
- **Uitloggen alleen op dit toestel** (`scope: "local"`): dat lukt ook zonder
  verbinding, en logt de gebruiker niet uit op andere toestellen of in de
  andere app op hetzelfde account.
- **Storingsmodus in demo** (`?storing=1`): het gedrag is zonder echte storing
  na te lopen.
- **"Samen over" is het grote getal in de kop van een week**, ingeklapt en
  opengeklapt. Dit draait de keuze uit ronde 2 terug (ingeklapt het bedrag
  zonder doorschuiven). Reden: "samen over" is wat de gebruiker echt nog kan
  uitgeven. Met een negatief doorgeschoven bedrag stond er groot € 68,94
  terwijl er maar € 58,06 over was. Het eigen weekbedrag en het doorgeschoven
  bedrag staan opengeklapt klein en grijs eronder. De kolomkop op Weken heet
  daarom "samen over". (Bijgesteld in de zesde ronde.)
- **Weken op Overzicht als losse kaarten**, met een donkere kop en de huidige
  week omrand in stempelrood: ze liepen in elkaar over, gescheiden door
  dezelfde dunne lijn als tussen de uitgaven.
- **Eén notatie voor negatieve bedragen**: "− € 10,88" overal, ook in
  `formatEuro`, gelijk aan `formatMetTeken`.

### Zesde ronde (doorschuiven alleen naar de huidige week)

Hoe het grote getal in de kop van een week is gegroeid:

1. **Ronde 2: zonder doorschuiven.** De ingeklapte rij toonde het eigen
   weekbedrag min de uitgaven, zodat te zien was hoe een week zelf ging.
2. **Ronde 5: met doorschuiven** ("samen over"), omdat dat is wat er echt nog
   uit te geven valt. Het doorschuiven liep van week tot week door, ook door de
   weken die nog moesten komen.
3. **Nu: doorschuiven alleen vanuit voorbije weken naar de huidige week.** In
   de praktijk stapelde het doorschuiven zich op bij de komende weken: week 3
   toonde € 145,81 (€ 87,75 eigen + € 58,06 uit de lopende week 2), week 4 en 5
   nog meer. Dat klopt niet, want de lopende week is nog niet af; wat daar nu
   over is, kan deze week nog worden uitgegeven. Daarom:
   - een voorbije week toont zijn eigen resultaat, en dat is ook wat hij
     doorschuift;
   - de huidige week toont "samen over": eigen resultaat + alle voorbije weken;
   - een komende week toont alleen zijn eigen weekbedrag min wat er al in staat.

   De regel "doorgeschoven" staat daardoor alleen nog in de huidige week, en de
   kolomkop op Weken heet "Over" in plaats van "samen over". In een afgesloten
   periode zijn alle weken voorbij en wordt er niets doorgeschoven.
- **De fase in de rekenlogica, niet in de UI**: `schuifDoor` krijgt de index
  van de huidige week, `berekenOverzicht` krijgt de datum van vandaag. Zo
  rekenen Vandaag, Weken en Overzicht hetzelfde, en is het met tests vast te
  leggen. Vandaag zit in de memo van `useBeeld()`, zodat na middernacht de
  volgende week de huidige wordt.

### Zevende ronde (aankoop in termijnen in de week)

- **Oud:** "In termijnen" maakte een vaste last 1/n in Persoonlijk, met een
  regel in de lopende periode die meteen op betaald stond. De aankoop ging
  daardoor van de weekpot van de hele periode af en stond niet in de week
  waarin hij was gedaan; de potkeuze verdween uit het formulier.
- **Nieuw:** de eerste termijn is een gewone uitgave "Naam · 1/n" in de
  gekozen week en pot (Vaste lasten of Persoonlijk); de volgende termijnen
  zijn een vaste last op 2/n zonder regel in de lopende periode, die vanaf de
  volgende periode meedoet.
- **Waarom:** de gebruiker wil dat een aankoop in de week blijft waarin hij hem
  doet, net als elke andere uitgave.
- **Geen migratie:** de koppeling tussen de eerste termijn en de vaste last
  gaat op naam, pot, bedrag en termijn 2 zonder periode-regel. Dat is alleen
  nodig om bij het verwijderen te vragen of de volgende termijnen ook weg
  moeten; mist hij een keer (bijvoorbeeld na het wijzigen van het bedrag), dan
  verwijder je de vaste last los op Vaste lasten. De backends zijn daarom niet
  veranderd: alles gaat via de bestaande schrijfacties.
- **Vraag in het formulier, niet `window.confirm`:** een bevestiging heeft maar
  OK en Annuleren, en er zijn hier twee echte keuzes.

### Achtste ronde (uitgaven na het nieuwe salaris)

- **Aanleiding:** de vorige periode wordt bij een nieuwe periode ingekort, en
  uitgaven met een datum na het nieuwe salaris bleven daar staan. De
  gebruiker start een nieuwe periode terwijl er zulke uitgaven in de oude
  staan.
- **Standaard houden, niet automatisch verplaatsen:** de gebruiker zet ze er
  bewust in, om ze niet op de lopende week te laten drukken. Verplaatsen
  zonder te vragen zou die keuze ongedaan maken. Daarom een vraag in het
  scherm, met houden als standaard.
- **Eerste en laatste week vangen alles op**, als algemene regel in
  `weekIndexVoorDatum`: wat buiten de periode valt, staat in de eerste of
  laatste week, nooit nergens.
- **Geen migratie:** verplaatsen is een upsert van de uitgave met een andere
  `periode_id`, via de bestaande `bewaarUitgave`.
- **Voorstel zonder de verplaatste uitgaven:** anders gaan ze zowel in de oude
  periode (via het startsaldo) als in de nieuwe van het saldo af.

### Negende ronde (sparen bij een nieuwe periode)

- **Aanleiding:** aan het eind van een periode zet de gebruiker wat hij
  overhoudt op zijn spaarrekening, elke keer een ander bedrag. Met de hand
  verdeelde hij dat over de potten.
- **Echte uitgaven in de vorige periode:** het geld gaat echt van de rekening
  af. Als uitgaven "Naar spaarrekening" klopt het saldo van de vorige periode
  daarna met de bank, en het startsaldo van de nieuwe periode volgt vanzelf.
- **Uit Extra en de weekbudgetten, in die volgorde:** zo zou de gebruiker het
  met de hand doen. Extra is wat hij spaart; daarna wat er van de weken van
  Persoonlijk en Vaste lasten over is. In de laatste week, zodat die potten
  op (bijna) nul eindigen en het op Overzicht te zien is.
- **Vooraf het volledige eindsaldo, geen afgerond voorstel:** de gebruiker
  kiest zelf het bedrag (bijvoorbeeld een heel bedrag); de app rondt niet af
  en raadt niets.
- **Geen migratie:** het zijn gewone uitgaven via `bewaarUitgave`.

### Tiende ronde (snelknoppen alleen uit de laatste weken)

- **Aanleiding:** `topWinkels` telde alle 400 opgehaalde uitgaven, ongeacht
  hun leeftijd. Een eenmalige reeks bleef daardoor hangen: een vakantiepark dat
  in november 8 keer werd gebruikt, stond op 19 december nog op plek 3, en zou
  pas zakken als een andere winkel ook 8 keer gebruikt was. Daarnaast telde de
  spaarboeking "Naar spaarrekening" mee, die de app zelf maakt bij "Nieuwe
  periode starten".
- **Tellen op datum, niet op aantal uitgaven:** alleen uitgaven met een datum
  in de laatste 21 dagen (3 weken) tellen, plus die met een datum in de
  toekomst, want de gebruiker reserveert soms vooruit. 21 dagen is een
  constante (`SNELKNOP_DAGEN`), zodat hij makkelijk aan te passen is.
- **Altijd 6 knoppen:** na een rustige tijd vullen oudere omschrijvingen en
  daarna de winkellijst aan, zodat de rij niet leeg wordt.
- **Spaarboeking nooit als knop**, via dezelfde constante als de boeking
  (`SPAAR_OMSCHRIJVING`), zodat de tekst niet uit elkaar kan lopen. Hij staat
  in `overzicht.ts` om een kringverwijzing met `sparen.ts` te vermijden.
- **Geen migratie:** `datum` wordt alleen extra opgehaald in `laadBasis`.

## Bekende beperkingen

- **Geen offline invoer.** De app-schil werkt offline, en bij een storing
  toont de app de momentopname alleen-lezen, maar invoeren vraagt verbinding
  en wachtende wijzigingen staan alleen in het geheugen. Sluit je de app
  terwijl opslaan mislukt, dan zijn ze weg.
- **De momentopname bevat alleen de periodes die geladen waren**: meestal
  alleen de lopende. Bij een storing kun je niet naar andere periodes
  bladeren.
- **Een hangend databaseverzoek tijdens gebruik** heeft geen tijdslimiet: de
  wachtrij wacht dan tot het terugkomt.
- **Geen synchronisatie tussen toestellen.** Een wijziging op een ander
  toestel zie je pas na opnieuw laden.
- **Een periode is niet te verwijderen** en zijn datums zijn niet aan te
  passen, behalve het automatisch inkorten bij een nieuwe periode.
- **De export is een back-up, geen herstel.** De import leest alleen
  instellingen, vaste lasten en winkels, niet de periodes.
- **Het startsaldo van een nieuwe periode is een momentopname.** Latere
  wijzigingen in de vorige periode werken niet door.
- **Een uitgave met een datum buiten de periode** blijft bij de periode waarin
  hij is ingevoerd en telt in het eerste of laatste blok. Alleen bij het
  starten van een nieuwe periode kun je uitgaven na de startdatum in één keer
  verplaatsen; daarna gaat dat niet meer.
- **Een Extra-uitgave die je op Vandaag invoert** verschijnt niet in de week,
  alleen op het scherm Extra.
- **De startdag van de week wijzigen** verandert de blokken van de lopende
  periode, en daarmee de weekbedragen.
- **Het doorschuiven hangt af van de datum op het toestel.** Een week wordt
  "voorbij" op de dag na zijn einddatum; pas dan schuift hij door. Zolang de
  app open blijft over middernacht, gebeurt dat bij de volgende wijziging of
  bij opnieuw laden.
- **"In termijnen" in het uitgaveformulier** begint bij 2 termijnen, kan niet
  in Extra en niet in een eerdere periode. Een eenmalige post (1/1) maak je op
  het scherm Vaste lasten.
- **De koppeling tussen eerste termijn en vaste last** is afgeleid (naam, pot,
  bedrag, termijn 2). Na het wijzigen van naam of bedrag van een van beide
  vraagt verwijderen niet meer naar de volgende termijnen.
- **De snelknoppen** kijken naar de laatste 400 ingevoerde uitgaven; daarvan
  tellen eerst die van de laatste 21 dagen. Een tijd zonder invoer, of 400
  uitgaven in 21 dagen, verschuift dat.
- **Geen component- of end-to-end-tests.**

- **Sparen kan alleen bij het starten van een nieuwe periode.** Daarna pas je
  de uitgaven "Naar spaarrekening" in de vorige periode met de hand aan (na
  "Toch bewerken"). Het startsaldo van de nieuwe periode schuift dan niet mee.

## Bewust niet gebouwd

- **Bankkoppeling en CSV-import**: de gebruiker wil zelf invoeren. Dit is een
  besluit, geen achterstand.
- Meerdere gebruikers of gedeelde huishoudens.
- Grafieken of overzichten over meerdere periodes.
- Registreren en "wachtwoord vergeten" in de app.
- Herstellen vanuit een export.
- Wachtende wijzigingen bewaren na het sluiten van de app (offline-wachtrij).
- Categorieën of labels naast de drie potten.
