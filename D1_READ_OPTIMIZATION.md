# Riduzione letture D1 — Ilèa Poké

## Intervento
- Il Control Center continua a interrogare gli ID dei nuovi ordini ogni 12 secondi, senza ricaricare il contenuto o lo storico degli ordini. La risposta contiene solo gli ID pendenti e il totale esatto, anche oltre 50.
- Gli ordini di oggi e il filtro pendenti continuano ad aggiornarsi ogni 12 secondi quando visibili. Le altre viste archivio si ricaricano al massimo ogni 60 secondi nei cicli invariati; aggiornamento immediato su nuovi pendenti, azioni, filtri, ritorno alla scheda o refresh manuale. Gli avvisi operativi mantengono il proprio controllo.
- L'archivio seleziona la pagina prima di interrogare la cronologia; l'avviso sulle modifiche cerca gli eventi soltanto per ordini attivi. Gli stati, i filtri, le conferme WhatsApp, le stampe e i pagamenti restano invariati.
- Quattro indici additivi in `update-d1-read-optimization.sql`; non vengono eseguiti durante il deploy. Le nuove query sono compatibili anche prima della migrazione.

## Collaudo locale
```sh
npm run check
node --test tests/*.mjs
python tests/d1-sqlite-benchmark.py
```
Il benchmark riproducibile usa SQLite in memoria con 2.000 ordini fittizi, 12 pendenti, 10 accettati e 6.000 eventi. Confronta il numero di istruzioni della macchina virtuale SQLite (non le righe lette contabilizzate da Cloudflare):

| Operazione | Prima | Dopo | Riduzione |
|---|---:|---:|---:|
| Controllo pendenti | 15.525 | 58 | 99,6% |
| Avviso modifiche | 68.886 | 1.131 | 98,4% |
| Pagina archivio | 50.595 | 7.271 | 85,6% |

Verifica aggiuntiva con **D1 locale (Miniflare)** e identico scenario sintetico, misurando `meta.rows_read` (archivio: conteggio e pagina, non solo pagina):

```sh
npm install --no-audit --no-fund
node benchmarks/d1-local.mjs
```

| Operazione | Prima (righe) | Dopo (righe) | Riduzione |
|---|---:|---:|---:|
| Controllo pendenti | 4.060 | 12 | 99,7% |
| Avviso modifiche | 10.036 | 143 | 98,6% |
| Conteggio e pagina archivio | 6.900 | 2.390 | 65,4% |

I numeri dipendono da versione del motore, dati e indici. Non costituiscono una previsione di fatturazione D1. I test confrontano i risultati effettivi delle query e il flusso di polling (incluse nuove notifiche e ritorno alla scheda).

## Prima della pubblicazione (solo con autorizzazione)
1. Verificare che il backup D1 sia disponibile; controllare binding Preview/Production separati. Eseguire i test di un eventuale ambiente Preview soltanto con un D1 di prova, mai scrivendo dati fittizi sul DB di produzione.
2. In una finestra di basso traffico, verificare gli indici già presenti e applicare `update-d1-read-optimization.sql` al D1 corretto. La creazione degli indici può consumare righe lette/scritte una volta; evitare quando si è prossimi ai limiti giornalieri. Gli indici non riscrivono i dati degli ordini.
3. Pubblicare la branch dopo approvazione e verificare accesso, inserimento/conferma/consegna/incasso, coda stampa, avviso e filtro storico da dispositivo di prova, d'accordo con il ristorante.
4. Comparare in Cloudflare D1 il database `ilea-poke` per giornate UTC comparabili, numero di richieste e righe lette/restituite delle query prima/dopo. Confermare il risparmio reale dopo almeno un giorno di uso normale; evitare confronti con giornate di chiusura.

Non è stata applicata alcuna migrazione né pubblicato alcun aggiornamento Production durante questo intervento.
