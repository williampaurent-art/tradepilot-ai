# Backtest des signaux d'indicateurs externes

Ce module expérimental compare des signaux BUY/SELL déjà calculés par un indicateur. Il ne calcule pas les indicateurs MQL4/MQL5 et ne passe aucun ordre.

## Données requises

### Bougies OHLC (CSV ou JSON converti en objets)
Chaque bougie doit contenir :
- `timestamp` (ISO 8601 ou epoch millisecondes), strictement croissant
- `open`, `high`, `low`, `close` (prix numériques)
- `isOpen: false` si ce champ est fourni

Les bougies doivent être complètes, clôturées, sans doublons et issues du même flux courtier pour un actif donné.

### Signaux
Un tableau JSON de la forme :

```json
[
  { "index": 125, "direction": "BUY", "indicator": "UT Bot" },
  { "index": 142, "direction": "SELL", "indicator": "UT Bot" }
]
```

`index` désigne la bougie dont la clôture rend le signal disponible. L'entrée simulée a lieu à l'ouverture de la bougie suivante. Un seul signal par bougie est accepté; fusionner les doublons avant le test.

## Exemple d'utilisation

```js
import { runSignalBacktest, compareSignalSets } from "../signal-backtest.mjs";

const result = runSignalBacktest(xauusdM1Candles, utBotSignals, {
  initialCapital: 10000,
  riskPerTrade: 1,
  stopDistance: 3,
  targetDistance: 2,
  maxHoldBars: 12,
  spread: 0.30,
  slippage: 0.05,
  commissionPerUnit: 0,
  sameBarPolicy: "stop_first"
});

const ranking = compareSignalSets(xauusdM1Candles, [
  { name: "UT Bot", signals: utBotSignals },
  { name: "SuperTrend", signals: superTrendSignals },
  { name: "SMC", signals: smcSignals }
], { stopDistance: 3, targetDistance: 2 });
```

## Comparaison équitable

- Tester XAUUSD et BTCUSD séparément.
- Ne pas mélanger M1, M5 et M15 dans le même jeu de bougies.
- Utiliser le même fournisseur de données, la même période, les mêmes coûts et les mêmes règles de risque pour chaque indicateur.
- Séparer chronologiquement calibration et validation hors échantillon; ne pas choisir les paramètres sur la période de test.
- Publier nombre de trades, expectancy nette, profit factor, drawdown, intervalle de confiance du taux de réussite et résultats par régime.
- Vérifier le repainting en comparant les signaux exportés en temps réel avec ceux recalculés après coup.

## Limites actuelles

Le moteur suppose une seule position à la fois et ignore les signaux pendant qu'une position est ouverte. Les coûts sont paramétrables mais doivent refléter les conditions réelles du courtier. Les bougies OHLC ne permettent pas de connaître le chemin intrabougie; le mode par défaut considère le stop touché avant le take-profit si les deux sont atteints dans la même bougie.

Les archives Telegram (.ex4/.ex5) sont des binaires compilés : elles ne suffisent pas à auditer le code ni à extraire des buffers de signaux de façon fiable. Il faut le source .mq4/.mq5 ou un export historique des buffers pour chaque actif et timeframe.
