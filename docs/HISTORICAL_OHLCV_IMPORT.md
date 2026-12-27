# Préparation des historiques OHLCV

Le module `src/historical-ohlcv.js` normalise les CSV M1 en mémoire pour les backtests de recherche.

## Formats acceptés

- En-tête : `timestamp,open,high,low,close[,volume]` ou `datetime_utc,open,high,low,close[,volume]`.
- Horodatage : Unix en secondes, Unix en millisecondes ou date ISO UTC.
- Les lignes doivent être chronologiques. Les doublons et les horodatages hors ordre provoquent une erreur.
- Les bougies OHLC invalides sont comptées et ignorées. Les minutes manquantes sont comptabilisées, jamais comblées artificiellement.

## Provenance des interruptions BTC Bitstamp

`parseProvenanceCSV(csv)` lit le sidecar officiel (`start_timestamp`, `end_timestamp`, `duration_minutes`, `flag`) et vérifie les bornes UTC, durées et chevauchements. `excludeProvenanceIntervals(candles, intervals)` écarte les bougies situées dans les intervalles marqués `suspected_outage`, `confirmed_outage` ou `scheduled_maintenance` (configurable via `options.flags`). Les intervalles suivent la convention `[start, end)`.

Une bougie à volume nul hors d'un intervalle signalé est conservée : volume nul ne signifie pas automatiquement panne. Les périodes suspectes sont exclues par défaut du jeu de recherche principal, mais peuvent être réintroduites dans une analyse de sensibilité séparée.

## Agrégation

`resampleOHLCV(candles, 5)` et `resampleOHLCV(candles, 15)` construisent des bougies M5/M15 uniquement à partir de toutes les minutes attendues d'un bucket UTC. Un bucket incomplet est exclu.

## Replay du challenger et comparaison au champion

Le module `src/indicator-challenger-backtest.mjs` rejoue le challenger bougie M1 par bougie M1. Il ne rend une bougie M5/M15 visible qu'après la clôture complète de son intervalle, confirme le signal à la clôture M1 et simule l'entrée à l'ouverture M1 suivante. Les stops et objectifs sont dérivés de l'ATR M1 : stop = ATR(14) × multiplicateur, objectif = stop × ratio rendement/risque.

- `buildChallengerSignals({ m1, m5, m15, instrument, stopAtrMultiple, rewardRisk })` génère les événements horodatés et les diagnostics.
- `runChallengerResearch(input, backtestOptions)` calcule les résultats du challenger.
- `compareChampionToChallenger(input, championSignals, backtestOptions)` compare champion et challenger sur les mêmes bougies et les mêmes coûts.

Fournir les coûts du broker dans les unités de prix de la série : spread, slippage et commission par unité. Les résultats actuels sont exprimés en unités abstraites prix × unités ; ils ne représentent pas des euros, des dollars de compte ni des lots MT5 sans calibrage du contrat, de la taille de tick et de la valeur du point du broker. Les signaux de ce module restent exclusivement recherche.

## Limites de recherche

- Ce parseur ne corrige pas les prix, fuseaux, symboles ou sessions du fournisseur.
- Un CSV OHLC ne contient pas l'ordre intrabar des ticks. Les hypothèses stop/target simultanés restent conservatrices.
- Le spread doit être fourni séparément et adapté à l'instrument, au broker et à la période.
- Pour XAUUSD, utiliser le flux du broker ciblé avant d'envisager une activation en production.
- Ne pas committer les historiques bruts dans le dépôt. Respecter les licences et attributions des fournisseurs.

Tests : `node --test tests/historical-ohlcv.test.mjs`.
