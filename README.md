# ByggNode Office

Installer VSIX-pakken via `Extensions: Install from VSIX...` i kommandopaletten
(Ctrl+Shift+P). Kjør `ByggNode: Åpne AI-kontoret`. La kontoret stå åpent.
Klikk på en medarbeider for å åpne hele prosjektmappen i VS Code med chatten
valgt etter ID. Minimer prosjektvinduet for å se kontoret igjen.
Hver Copilot-agent får et eget `.code-workspace` i Office sitt lokale
utvidelseslager, knyttet til chat-ID og mappe. Åpne fra Office og plasser
vinduet første gang. Faner og vindusplassering håndteres deretter av VS Code.
Eksisterende faner flyttes ikke. Filene og Git-arbeidskopien er fortsatt
felles. **Local**-chatter bruker fortsatt originalvinduet fordi historikken
er knyttet til det opprinnelige arbeidsområdet.
Bare vinduet med samme mappe og arbeidsområde i samme profil reagerer på
fokussignalet. Siste signal (mappe, arbeidsområde, tilfeldig ID og tidspunkt)
lagres lokalt i utvidelseslageret og
utløper etter to sekunder. Windows kan begrense vindusfokus.
Velg **Trenger deg** for å se spørsmål og feil.
Når en Copilot-agent venter på **Implement Plan**, viser Office
**Godkjenner du plan?** på agentkortet og i VS Code-varselet hvis varsler
er slått på. Åpne chatten for å vurdere planen. Office godkjenner ingenting.

**Oversikt** er startvisningen. Hver prosjektmappe har sin egen rad under
servervakten. Agentene beholder rekkefølgen ved statusendringer og omstart.
Nye agenter legges sist i raden. Rekkefølgen lagres per VS Code-profil.
Velg **⋯** ved prosjektnavnet → **Skjul hele prosjektet i kjelleren**.
Hele raden, også nye agenter i samme mappe, skjules i alle visninger.
Velg **Kjelleren → Oversikt → ⋯ → Hent prosjektet tilbake** for å vise
raden igjen. Enkeltvis skjulte og sovende agenter beholder sin arkivstatus.
Dette påvirker ikke andre kopier av prosjektet, terminaler eller servere.
**Detaljer**, **GitHub** og **Terminaler** kan foldes ut ved behov.
På smale skjermer kan raden rulles sidelengs. Velg **2D · Kort** for gruppering
med terminaler ved siden av hvert prosjekt.

I de øvrige visningene kommer kontorer som trenger deg først, deretter kontorer med en agent som
jobber, en kjørende terminal eller en lytteport. Åpne, ledige terminaler og
historiske serverspor alene gir ikke høyere prioritet.

**Etasjeplan** samler prosjektrommene på én flate. Hver agent får en pult,
og rommet vokser når flere agenter kommer til. Klikk på en pult for å åpne
chatten eller på romnavnet for å gå inn i 3D. Terminaldetaljer står under planen.

Velg **3D · Kontorer** for å se alle rom samtidig som standard. **Aktive kontorer**
viser chatter som jobber, venter på deg eller har feil, samt rom med
kjørende terminaler eller lytteporter. Terminaler uten synlig rom vises
under oversikten. **Alle kontorer** inkluderer også ferdige chatter utenfor
kjelleren. Klikk på romnavnet for å gå inn
eller på en medarbeider for å åpne chatten. Et valgt 2D-prosjekt åpnes direkte.
Bytt rom med prosjektknappene. Dra for å rotere og vippe, rull for å zoome,
og hold Shift mens du drar for å flytte kameraet. Hvert rom husker kameravinkelen
mens kontoret er åpent. Pek på en figur for detaljer og klikk på figuren,
navneskiltet eller knappen under rommet for å åpne chatten.
**2D · Kort** viser den opprinnelige oversikten igjen.

## GitHub og arbeidsmapper

I et klarert VS Code-vindu sjekker kontoret lokale arbeidsområder og mapper du
selv velger med **Legg til mappe**. Velg roten til hvert Git-repo. Ekstra mapper
huskes i VS Code-profilen. **Fjern fra oversikt** sletter ikke filer. Mapper fra
chatloggen legges aldri til automatisk. OneDrive og lokale kopier har egne rader.

Ved åpning, hvert femte minutt mens kontoret er åpent og ved **Fetch nå**
henter Git den aktive grenens sporede gren fra GitHub `origin` (ellers grenen
med samme navn). Git må være installert og ha tilgang uten interaktiv pålogging.
Commit-tiden er ikke tidspunktet for Push. **Siste Pull** viser siste
`pull` i arbeidsmappens HEAD-reflog (alle grener). Fetch, kloning og Pull
uten endringer regnes ikke med. Eldre oppføringer kan ha utløpt.
Pull fra Office merkes i Git-loggen fra versjon 0.9.1. **Vis endringer**
viser filstatus og inntil 100 ulike commits. Lokale endringer inkluderer nye
filer som ikke ignoreres av Git.

**Pull** henter og oppdaterer bare ved ren arbeidsmappe og fast-forward.
**Push** sender bare eksisterende commits uten tvang. Ved divergens må du
samordne grenene selv. Kontroller mappe, gren og mulig agentaktivitet før
bekreftelse. Et manglende varsel er ingen garanti for at mappen er ledig.

**Hent GitHub-repoer** bruker VS Codes GitHub-innlogging (tilgangen `repo`
for private repoer). Listen sammenligner tilgjengelige repoer med registrerte
mapper, ikke hele PC-en. **Clone** oppretter en ny undermappe etter bekreftelse
og legger kopien til i oversikten. Git bruker sin egen lokale innlogging.

## Servervakten

**Aktive** viser serverne som lytter nå. **Arkiv** viser stoppede servere
fra siste kalendermåned, nyeste først. Office husker mappe, port, terminalnavn
og siste observasjon for servere knyttet til klarerte prosjektterminaler mens
kontoret er åpent. Systemtjenester og gamle kommandospor brukes ikke.
Tidligere lagrede kort uten måletid vises med «Ukjent dato» i inntil én
måned fra oppgraderingen. Uregistrerte servere kan ikke rekonstrueres.

Servere stoppet siste uke vises også som **▶**-knapper under **Aktive**, for
eksempel etter omstart av PC-en. Ingen av dem starter automatisk.

Velg **▶** i arkivet for å starte igjen. En opptatt port vises som blokkert,
og når serveren lytter igjen vises den under **Aktive**. Utløpte kort fjernes
fra oversikten uten å slette lagrede startkommandoer.

Når siste agentsvar ber om omstart, for eksempel «Kan du restarte backend på
port 3000?», merkes serverkortet **Bør restartes**, og Servervakten viser agent,
prosjekt og valgene **↻ Restart nå**,
**Åpne chat**, **Senere (10 min)** og **Avvis**. For sikker gjenkjenning kan
agenten skrive `Servervakten: restart 3000` på egen linje i sluttsvaret.
Bruk **Kopier agentregler** for å gi agenten dette formatet. Vanlig tekst
tolkes etter mønstre og kan bli feiltolket. Office ser etter siste svar
eller ventende spørsmål i loggutdraget og siste Local-svar i JSONL.

Oppsummeringen fra agenter som avslutter oppgaven selv, leses også. Oppgir
agenten en port som et annet prosjekt bruker, sier Office fra og tilbyr ikke
restart derfra.

Er en nyere Office-versjon installert enn den vinduet kjører, vises en gul
linje øverst med **↻ Last inn vinduet på nytt**. Office åpnes igjen etterpå.

Bare bekreftede servere i samme arbeidsmappe tilbys. Uten port velger du
selv blant disse. En melding kjører aldri en kommando. Vanlig bekreftelse
og kontroll av serveren gjelder fortsatt. Forespørselen forsvinner ved
bekreftet oppstart, avvisning, ny samtaletur, etter 24 timer eller når
serveren er startet på nytt etter at agenten spurte.
Beslutningen gjelder i Office og sender ikke svar i chatten.

Servervakten øverst viser én linje per TCP-lytter som kan knyttes til en
rapportert terminal. Kortet viser prosjekt, port, terminalnavn, server-PID
og terminal-PID. Hold pekeren over kortet for å se hele mappen. Andre lokale
TCP-lyttere, inkludert systemtjenester, vises separat uten antatt eier.
Office leser portene med Windows `netstat` og bruker Windows Script Host
(`cscript.exe`) til å hente prosess-ID, forelder og starttid. Manuell portsjekk trenger
ikke å vente på koblingen mellom serverprosesser og terminaler.
Et tomt svar fra Windows prøves på nytt. Ved feil vises sist kjente data.
Knappene virker i inntil ett minutt, fordi hver handling måler på nytt først.
Uten tidligere måling prøver Office å vise portene under «Uten kjent VS Code-terminal».

**☠ Avslutt server** tvangsavslutter bare valgt server-PID, ikke terminalen.
Alle porter på den prosessen påvirkes. En prosessovervåker kan starte den igjen.
**↻ Restart** bruker en lagret kommando, ellers den opprinnelige
kommandoen når VS Code har bekreftet den i samme terminal. Hvis begge mangler,
ber Office om den før noe stoppes. Kortet viser da **＋ Startkommando**.
Velg et forslag fra `package.json` eller lim inn selv. Velg **Lagre og start på nytt**
eller **Start på nytt bare nå**. Avbryt lar serveren kjøre.

**⚙ Rediger startkommando** lagrer eller endrer kommandoen uten å starte noe.
Tøm feltet for å glemme den. Kommandoer du lagrer, ligger i VS Codes beskyttede
lagring per lokal prosjektmappe og port, ikke i terminalrapporten. Ikke lim
inn passord eller nøkler. Kommandoen vises i bekreftelsen og kjøres i en ny
Office-terminal med prosjektmappen som arbeidsmappe. For en undermappe kan
du skrive `cd backend; npm run dev:nodemon`. Office gjenkjenner også
`Set-Location "C:\Prosjekt\backend"` etterfulgt av en kommando på neste linje,
også Python og `& "...\python.exe"`, og åpner terminalen direkte i undermappen.
Kontroller mappe og kommando før du bekrefter.

**▶ Start server** vises når en lagret eller manuelt stoppet server har ledig
port. Office sjekker porten på nytt før start. Etterpå vises «Starter» til
riktig terminal lytter på porten. Hvis kommandoen avsluttes eller oppstart
ikke er bekreftet innen 60 sekunder, viser Office hvilken terminal du bør
sjekke. Hvis terminalen lytter på en annen port, vises begge portnumrene.
Portkontrollen stopper ikke den andre serveren. Nye Office-terminaler følger
VS Codes innstillinger for vedvarende terminaler ved omlasting.
En åpen port er ikke en helsesjekk av applikasjonen. Ingenting starter automatisk.
Bekreftelsen vises inne i Office. Ubesvart avbrytes den etter knapt to
minutter, og et nytt klikk erstatter den. Office-vinduet må være klarert. Eldre prosjektvinduer trenger
ikke lastes inn på nytt for å bruke en manuelt angitt kommando.

Bruk **Sjekk port før oppstart** og velg riktig arbeidsmappe. Sjekken henter
fersk TCP-status fra Windows. Ved opptatt eller reservert port foreslås først
en ubrukt port i egne reservasjoner, ellers en ureservert høyere port.
**Reserver port eller område** lagrer en avtale for den valgte mappen i
VS Code-profilen, f.eks. `5200-5299`. Lokale kopier og OneDrive er separate.
Servervakten varsler om lyttere utenfor reservasjonens eier og om ulike
prosjekter på samme port. En ukjent eier eller ulik nettverksadresse kan
gi et varsel uten reell konflikt. Mislykkede oppstarter er ikke synlige
i lytterlisten. Oversikten oppdateres omtrent hvert 15. sekund.
Ved feil eller tomt svar fra Windows merkes sist kjente porter som
usikre til en ny måling lykkes. Manuell portsjekk bruker ikke gamle data.

Office låser ikke porter i Windows, endrer ikke konfigurasjon og avskjærer
ikke terminalkommandoer. Ingen registrert TCP-lytter garanterer ikke at
porten kan bindes. Start servere manuelt og ikke stopp andres prosesser.
**Kopier agentregler** kopierer spillereglene og gjeldende reservasjoner
med lokale mappestier. Lim dem inn i ønsket agentchat. Andre prosjekter
blir ikke endret automatisk.

## Chatstatus

I 2D er **Detaljer** lukket som standard. Figuren, chatnavnet og
**Åpne prosjekt og chat** åpner chatten uavhengig av detaljvisningen.

**Terminaler** vises til venstre for medarbeiderne i hvert prosjekt (over
kortene på smale skjermer). Terminaler uten synlig prosjekt vises nederst.
Server-PID tilhører prosessen som lytter på porten, ikke nødvendigvis
terminalskallet. Historiske agentspor får ingen antatt PID.
Oversikten viser integrerte terminaler fra lokale VS Code-vinduer i samme
profil med utvidelsen aktivert. Last inn hvert vindu på nytt etter oppdatering.
Arbeidsmappen fra skallintegrasjonen prioriteres, deretter startmappen eller
eneste prosjektmappe. «Kjører» og «Ledig» bygger på observerte kommandohendelser;
«Åpen» betyr at kommandostatus er ukjent. Overvåking alene endrer ikke serverne.

Utvidelsen deler terminalnavn, mappe, PID og status lokalt i VS Codes
utvidelseslager. Oppføringer eldre enn 15 sekunder ignoreres. Terminaltekst
og kommandoer lagres ikke i denne oversikten. Windows kobler TCP-lyttere til
terminalprosesser og deres underprosesser omtrent hvert 15. sekund.
**Agentspor** viser gjenkjente startforsøk og localhost-adresser i agentloggen,
også for underagenter. Frakoblede servere uten spor kan mangle. En agent
som bruker en vanlig terminal kan ikke alltid skilles fra brukeren.

**Kjelleren · Personalarkiv** samler automatisk chatter uten registrert
aktivitet i én kalendermåned. De tar ikke opp plass i 2D, 3D eller på
etasjeplanen ovenpå. Velg **Til kontoret** for å gå opp igjen.
Dette er bare en visning: VS Codes arkivstatus og historikk endres ikke.
Automatisk arkiverte chatter kommer opp igjen ved ny aktivitet.
Velg **⋯ → Endre navn** på agentkortet for å endre selve chatnavnet i VS Code.
Skriv navnet og trykk Enter, eller avbryt med Esc. Office henter navnet fra
VS Code ved neste oppdatering. For Local-chatter åpnes det opprinnelige
prosjektvinduet, som må ha den oppdaterte utvidelsen aktivert.
Chatter uten katalogtilkobling kan ikke gis nytt navn.

I **Oversikt** og **2D · Kort** kan du velge **⋯ → Skjul i kjelleren**
på en enkelt agent. Den forblir skjult i Office til du velger **⋯ → Hent
tilbake til kontoret** i personalarkivet. Valget lagres per chat i VS
Code-profilen. Henter du opp en sovende agent, får den beholde plassen
til neste periode med inaktivitet. Varsler og terminalovervåking fortsetter.
Kontoret bruker nyeste tidspunkt fra arbeidsloggen og VS Code. Chatter
som jobber eller venter på svar, legges ikke til å sove. **Spark · Slett chat**
er en separat knapp i 2D og 3D. Kontroller tittel, prosjekt og tidspunkt
før du går videre til VS Codes egen slettebekreftelse. Ingen chatter slettes
automatisk. Sletting er deaktivert i nettleserdemoen og uten katalogkobling.

I begge visninger hopper medarbeidere som trenger hjelp på en brennende
skjerm. Når de jobber, flyr tastene og det ryker fra tastaturet. Effektene
følger statusen og vises uten bevegelse ved redusert bevegelse i systemet.

Kontoret sjekker lokale `vscode-agent-host`-økter under
`%USERPROFILE%\.copilot\session-state` omtrent hvert annet sekund. Det leser
metadata og opptil de siste 512 KiB av hver endret hendelseslogg lokalt.
VS Codes lokale SQLite-katalog og øktdatabaser åpnes skrivebeskyttet.
Vanlige **Local**-chatter i enkeltmapper hentes fra `workspaceStorage` når
de har både indeksoppføring og chatfil. Status er et anslag fra lagret
tilstand og kan henge etter. For prishistorikken leses JSONL-loggene lokalt
i bakgrunnen, én om gangen. Local-chatter bruker siste `copilotCredits`
per forespørsel. Meldingstekst lagres ikke av Office.
Modell og forbruk kan mangle. Lokale chatter kan åpnes, men ikke slettes fra kontoret.
Ingen logg sendes ut. Varsler gjelder endringer mens kontoret er åpent.

Prosjektfilteret grupperer etter VS Codes arbeidsmappe, ellers repo.
Hold pekeren over kontornavnet for å se hele banen. Bare samme registrerte
mappe får Git-status, selv om flere kopier bruker samme GitHub-repo.
Klikk på prosjektnavnet for å folde sammen gruppen. Kortet bruker VS Codes
chatnavn, modellvalg og Allow All (chatvalg før standard). Assistert er ikke
Allow All. Ukjente felt og historiske verdier merkes. Interne VS Code-formater
kan endres. Åpnes HTML-filen uten VS Code vises bare eksempeldata.

Servernavn hentes fra gjenkjennelige MCP-kall, SSH-kommandoer og Azure-adresser
i loggutdraget. De beviser ikke en aktiv tilkobling. For localhost-porter i
verktøykall sjekkes Windows' lokale TCP-lyttere omtrent hvert 15. sekund.
Andre programmer kan bruke samme port. Ingen ekstern server kontaktes,
ingen helsetest kjøres og ingen tjenester startes på nytt.

**Forbruk:** Servervakten viser dagens rapporterte USD-verdi for alle
chatter i Office, inkludert kjelleren, uavhengig av visningsfilter.
Klikk på beløpet for totalsummen per dag. **Detaljer → Pris historikk**
viser daglige AI-kreditter og USD for den valgte agenten. Datoene følger
maskinens lokale tid. Manglende rapporter regnes ikke som null.
For agentøkter brukes økningen i kumulative rapporter på rapportdatoen.
En nyere, høyere VS Code-sum bidrar bare med differansen når forespørselens
dato er kjent. Local-chatter bruker forespørselens dato. Tallene kan komme
forsinket, særlig under pågående arbeid. Beløpene er ikke fakturabeløp.
For agentøkter brukes kumulative kredittall fra VS Codes `turn_usage` eller
Copilot-loggen, aldri summen av de to. Underagentaktivitet kan gi «Jobber»
når hovedagenten mangler i loggutdraget. Kortet bruker rapporten
for hele chatten. Inn- og utgående tokens summeres på tvers av modeller uten
å legge til hurtigbuffer eller resonnering en gang til. Prosjekt- og
visningssummer følger filtrene. Manglende tall utelates og dekning oppgis.
Rapporten kan ligge etter aktiviteten eller mangle i loggutdraget.
[GitHub oppgir](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing)
at 1 AI-kreditt tilsvarer 0,01 USD. Verdien er før inkluderte kreditter og
er verken en månedsrapport eller en beregning av faktisk ekstrabetaling.

Status er et anslag. Korte tillatelsesforespørsler vises først etter 2,5 sekunder.
«Svar klart» betyr at agenten har svart, ikke at oppgaven lyktes. Hendelser
utenfor loggutdraget eller andre klienter kan mangle. VS Code må ha tilgang til
økten. Åpning bruker en intern kommando i VS Code 1.143 og kan endres i senere
versjoner. `_files.windowOpen` får arbeidsområde eller mappe og `chatSessionToOpen`.
Chatter uten lokal mappe eller katalogoppføring kan ikke åpnes her.

Nettleserens eksempelknapper bruker `vscode://byggnode.byggnode-office/open`
med prosjektets mappenavn og chattittel. Krever installert utvidelse og en
nettleser som tillater VS Code-lenker. Bare ett eksakt, ikke-arkivert treff
kan åpnes etter bekreftelse. Bruk utvidelsen direkte for ett klikk uten
navneoppslag, også ved like titler.

Utvikling: `npm test` og `npm run package` med Node.js 22 og npm.
