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

## Limites de recherche

- Ce parseur ne corrige pas les prix, fuseaux, symboles ou sessions du fournisseur.
- Un CSV OHLC ne contient pas l'ordre intrabar des ticks. Les hypothèses stop/target simultanés restent conservatrices.
- Le spread doit être fourni séparément et adapté à l'instrument, au broker et à la période.
- Pour XAUUSD, utiliser le flux du broker ciblé avant d'envisager une activation en production.
- Ne pas committer les historiques bruts dans le dépôt. Respecter les licences et attributions des fournisseurs.

Tests : `node --test tests/historical-ohlcv.test.mjs`.
