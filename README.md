# ByggNode Office

Installer VSIX-pakken via `Extensions: Install from VSIX...` i kommandopaletten
(Ctrl+Shift+P). Kjør `ByggNode: Åpne AI-kontoret`. La kontoret stå åpent.
Klikk på en medarbeider for å åpne hele prosjektmappen i VS Code med chatten
valgt etter ID. Minimer prosjektvinduet for å se kontoret igjen.
Velg **Trenger deg** for å se spørsmål og feil.

Velg **3D · Kontorer** for å se alle rom samtidig som standard. **Aktive kontorer**
viser chatter som jobber, venter på deg eller har feil. **Alle kontorer**
inkluderer også ferdige og inaktive chatter. Klikk på romnavnet for å gå inn
eller på en medarbeider for å åpne chatten. Et valgt 2D-prosjekt åpnes direkte.
Bytt rom med prosjektknappene. Dra for å rotere og vippe, rull for å zoome,
og hold Shift mens du drar for å flytte kameraet. Hvert rom husker kameravinkelen
mens kontoret er åpent. Pek på en figur for detaljer og klikk på figuren,
navneskiltet eller knappen under rommet for å åpne chatten.
**2D · Kort** viser den opprinnelige oversikten igjen.

**Sover** viser chatter uten registrert aktivitet i én kalendermåned.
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
Ingen logg sendes ut. Varsler gjelder endringer mens kontoret er åpent.

Prosjektfilteret grupperer hovedchatter etter repo, ellers lokal mappe.
Klikk på prosjektnavnet for å folde sammen gruppen. Kortet bruker VS Codes
chatnavn, modellvalg og Allow All (chatvalg før standard). Assistert er ikke
Allow All. Ukjente felt og historiske verdier merkes. Interne VS Code-formater
kan endres. Åpnes HTML-filen uten VS Code vises bare eksempeldata.

Servernavn hentes fra gjenkjennelige MCP-kall, SSH-kommandoer og Azure-adresser
i loggutdraget. De beviser ikke en aktiv tilkobling. For localhost-porter i
verktøykall sjekkes Windows' lokale TCP-lyttere omtrent hvert 15. sekund.
Andre programmer kan bruke samme port. Ingen ekstern server kontaktes,
ingen helsetest kjøres og ingen tjenester startes på nytt.

**Forbruk:** Kortet bruker siste tilgjengelige kumulative rapport fra Copilot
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
versjoner. `_files.windowOpen` får både lokal prosjektmappe og `chatSessionToOpen`.
Chatter uten lokal mappe eller katalogoppføring kan ikke åpnes her.

Nettleserens eksempelknapper bruker `vscode://byggnode.byggnode-office/open`
med prosjektets mappenavn og chattittel. Krever installert utvidelse og en
nettleser som tillater VS Code-lenker. Bare ett eksakt, ikke-arkivert treff
kan åpnes etter bekreftelse. Bruk utvidelsen direkte for ett klikk uten
navneoppslag, også ved like titler.

Utvikling: `npm test` og `npm run package` med Node.js 22 og npm.
