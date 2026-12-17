# Source de données XAU/USD sans clé API

TradePilot expose `GET /api/market-reference?symbol=XAUUSD` comme voie de lecture indépendante de BiQuote.

## Fournisseur

- XAUS `GET https://xaus.com/api/v1/spot?compact=1` : référence spot XAU/USD, avec `data_state`, `price_as_of`, `updated_at` et état stale/fresh.
- XAUS `GET /api/v1/chart` : chandeliers historiques, sans clé API.
- Les timeframes M15 et M30 sont agrégés à partir des bougies M5 ; H4 est agrégé à partir des bougies H1.

## Garde-fous

- Les cotations XAUS sont des prix indicatifs mid-market, pas des Bid/Ask de broker.
- L'adaptateur renvoie `bid: null`, `ask: null`, `spread: null`, `tradable: false`.
- Les données XAUS ne sont pas injectées dans le moteur de signaux existant et ne peuvent pas confirmer une entrée.
- Un prix spot trop ancien, sans horodatage exploitable ou dont la réponse est périmée est rejeté.
- Chaque timeframe conserve son état et son erreur indépendamment : une panne partielle ne masque pas les autres périodes.
- `liveTrading` reste toujours `false`.

## Exemple

```text
GET /api/market-reference?symbol=XAUUSD
```

Cette route est destinée au diagnostic, à l'affichage d'une référence de marché et à l'alimentation future d'un moteur de comparaison multi-sources. Elle ne remplace pas un flux broker avec Bid/Ask et spread réel.
