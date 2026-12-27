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

## Walk-forward hors échantillon

`runWalkForwardComparison({ m1, m5, m15, championSignals, testBars, warmupBars, backtestOptions })` découpe les bougies M1 en fenêtres de test chronologiques disjointes. Chaque fenêtre conserve un historique antérieur de chauffe ; les signaux du champion et du challenger sont filtrés à la fenêtre test et comparés sur les mêmes bougies et les mêmes coûts. Aucun mélange aléatoire ni optimisation automatique des paramètres n'est effectué.

Les paramètres doivent être fixés avant de consulter les résultats des fenêtres. Il faut rapporter chaque fenêtre, pas seulement la moyenne globale : nombre de trades, expectancy nette, profit factor, drawdown et intervalle de confiance du taux de réussite. Des fenêtres sans transactions ne constituent pas une preuve de performance. Un résultat hors échantillon historique reste une validation passée, pas une garantie future.

## Limites de recherche

- Ce parseur ne corrige pas les prix, fuseaux, symboles ou sessions du fournisseur.
- Un CSV OHLC ne contient pas l'ordre intrabar des ticks. Les hypothèses stop/target simultanés restent conservatrices.
- Le spread doit être fourni séparément et adapté à l'instrument, au broker et à la période.
- Pour XAUUSD, utiliser le flux du broker ciblé avant d'envisager une activation en production.
- Ne pas committer les historiques bruts dans le dépôt. Respecter les licences et attributions des fournisseurs.

Tests : `node --test tests/historical-ohlcv.test.mjs`.


## Import AlgoSpecial (XAUUSD) — horodatage broker explicite

`parseAlgoSpecialOHLCJSON(payload, { serverTimeOffsetMinutes })` accepte la réponse JSON de `/api/ohlc.php` (`Timestamp, Open, High, Low, Close, TickVolume, Spread`). Le fournisseur documente ses horodatages comme heure serveur broker, et non UTC.

- L'offset UTC doit être vérifié indépendamment et fourni explicitement. Le parseur refuse de deviner le fuseau à partir du téléphone, du serveur ou de la localisation.
- Pour les périodes couvrant un changement d'heure, découper les données aux frontières de changement d'offset et parser chaque tranche avec l'offset correspondant. Ne pas appliquer un offset fixe à plusieurs saisons.
- `Spread` est conservé en points fournisseur (`spreadPoints`), pas converti en coût monétaire : la taille du point et le contrat du broker cible doivent être calibrés séparément.
- Les bougies sont triées strictement et les doublons, dates invalides et lignes OHLC incorrectes sont rejetés ou comptés. Aucune bougie n'est synthétisée.
- Cette intégration est un adaptateur de format, pas une approbation de la qualité, de la licence, du fuseau ou de l'équivalence avec le broker d'exécution.

Le site AlgoSpecial affiche des limites contradictoires : sa page d'aperçu annonce 2 000 lignes / 31 jours, alors que ses pages spécialisées annoncent 50 000 lignes / 366 jours. Tant qu'une réponse réelle et ses en-têtes n'ont pas été vérifiés, limiter les essais au plus petit plafond publié (2 000 lignes / 31 jours). Les téléchargements historiques complets CSV/ZIP/Parquet sont payants ; ne pas les demander ni les acheter.


## Éligibilité des sources et licence (revue du 27 décembre 2026)

La disponibilité publique d'un fichier ne vaut pas autorisation de réutilisation commerciale ou de redistribution. Chaque source doit conserver sa provenance et son périmètre d'usage.

| Source | Données utiles | Usage retenu pour cette recherche |
|---|---|---|
| AlgoSpecial API | Aperçu OHLC M1–MN1, XAUUSD inclus | Le fournisseur indique explicitement que l'API est gratuite pour la recherche, le backtesting et les applications commerciales. Attribution appréciée ; revente ou redistribution comme service de données autonome interdite. Respecter les limites d'aperçu : 2 000 lignes et 31 jours par requête. |
| Kraken OHLCVT | BTC/USD, M1/M5/M15 et autres intervalles, volume et nombre de transactions | Les pages officielles documentent les fichiers et leur structure, mais ne constituent pas à elles seules une licence commerciale de réutilisation ou de redistribution. Ne pas intégrer les données à un produit commercial ni les redistribuer avant confirmation écrite des droits applicables. |
| Bitstamp | BTC/USD historique et sidecar de provenance | Ne pas utiliser pour un backtest commercial avant obtention de l'accord de licence requis par le fournisseur. |

### Conséquences pour les tests

- AlgoSpecial peut alimenter les essais de recherche XAUUSD via l'API gratuite, avec attribution et sans redistribution des données brutes.
- La qualité structurelle d'un échantillon XAUUSD ne prouve ni l'équivalence avec le broker cible, ni la représentativité du spread, ni la rentabilité d'une stratégie. Le spread constant observé dans l'échantillon audité reste un motif d'exclusion des calculs de coûts réalistes.
- Les données BTC/USD Kraken ne sont pas déclarées « autorisées commercialement » par simple présomption. Tant que les droits ne sont pas clarifiés, aucun résultat les utilisant ne doit être présenté comme validation commerciale de TradePilot.
- Ne pas acheter de packs de données ni engager de dépense. Si aucune source BTC/USD gratuite avec droits compatibles et qualité suffisante n'est disponible, suspendre le backtest BTC/USD plutôt que contourner la licence ou fabriquer des bougies.
- Les prix spot d'une plateforme crypto ne sont pas interchangeables avec les cotations CFD du broker : les écarts de spread, de liquidité, de sessions et de construction des bougies doivent être mesurés avant toute transposition.


## Garde-fou coûts obligatoires pour les backtests du challenger

Les fonctions `runChallengerResearch`, `compareChampionToChallenger` et `runWalkForwardComparison` refusent désormais de démarrer si les trois champs suivants ne sont pas explicitement fournis dans les options :
- `spread` : coût du spread aller-retour modélisé à l'entrée et à la sortie selon le contrat du moteur ;
- `slippage` : hypothèse de glissement par côté ;
- `commissionPerUnit` : commission aller-retour par unité abstraite.

Une valeur zéro reste autorisée uniquement si elle est renseignée explicitement et justifiée par le modèle du broker. Les valeurs par défaut à zéro ne peuvent plus créer silencieusement un backtest du challenger apparemment rentable sans coûts. Ces valeurs doivent être calibrées dans les unités de prix de la série ; ne pas assimiler les unités abstraites à des lots MT5 ou à une devise de compte.


## Calibrage Ultima Markets — XAUUSD standard STP (27 décembre 2026)

Le module `src/broker-cost-models.mjs` ajoute un adaptateur de coûts de recherche pour le compte Ultima Markets STP standard XAUUSD. Il ne concerne ni XAUUSD247 ni XAUUSD.sc.

- Référence contractuelle : 1 lot standard XAUUSD = 100 onces troy. Vérifier la fiche du symbole réellement coté dans MT5 avant tout calcul en lots.
- Commission STP publiée : 0 USD/lot ; le modèle accepte néanmoins une commission explicite pour les tests de sensibilité ou si le barème du compte change.
- Spread : obligatoire depuis une cotation MT5 observée. Le minimum publicitaire ne remplace jamais le spread historique réellement observé.
- Précision : `priceDigits` doit être lu dans la spécification MT5. Le modèle convertit les points en prix avec `10 ** -priceDigits`.
- Slippage : hypothèse par côté obligatoire, à tester en scénarios de sensibilité ; aucune valeur n'est inventée.
- Les unités abstraites du backtester sont interprétées comme des onces pour convertir une éventuelle commission par lot. Les résultats restent recherche uniquement et ne sont pas une simulation complète du compte (devise, marge, swap, exécution partielle, gaps et latence non modélisés).

Exemple de calibration (illustratif seulement, pas une valeur Ultima observée) : 25 points avec 2 décimales donne un spread de 0,25 en prix XAUUSD. Ne pas utiliser cet exemple comme coût réel.

Tests : `node --test tests/broker-cost-models.test.mjs`.


### Sensibilité aux coûts STP avant réception des cotations MT5

`src/ultima-stp-sensitivity.mjs` exécute les mêmes jeux de signaux et les mêmes folds walk-forward sous plusieurs scénarios de spread/slippage. Chaque scénario exige un spread en points et un slippage par côté explicites ; les libellés et la provenance sont conservés dans le résultat. Le rapport donne la stabilité du classement entre folds/scénarios, mais ne sélectionne ni ne promeut automatiquement de champion.

Tant que les scénarios ne proviennent pas de cotations MT5 Ultima horodatées, ils sont des stress tests hypothétiques uniquement. Ils ne constituent pas un backtest de rentabilité sur le flux Ultima. Les tests vérifient que tous les indicateurs sont comparés avec les mêmes coûts et que les hypothèses restent explicitement étiquetées.

Tests : `node --test tests/ultima-stp-sensitivity.test.mjs`.


## Import direct des exports MetaTrader 5 — Ultima XAUUSD STP

`parseMT5XAUUSDCSV(csv, { serverTimeOffsetMinutes, priceDigits })` accepte les exports M1 MT5 séparés par tabulation, virgule ou point-virgule avec les colonnes DATE, TIME, OPEN, HIGH, LOW, CLOSE et SPREAD. Le champ SPREAD est requis : les exports sans spread historique sont refusés pour ce chemin de validation.

- Le fuseau serveur MT5 et le nombre de décimales du symbole doivent être fournis explicitement. Aucun offset n'est déduit de l'heure française ni du système.
- Chaque bougie conserve `spreadPoints` et calcule `spreadPrice` à partir de `priceDigits`.
- Le backtester utilise le spread de la bougie d'entrée et celui de la bougie de sortie, chacun appliqué à moitié au prix correspondant. Le spread fixe explicite n'est utilisé qu'en fallback si la bougie ne porte pas de spread observé.
- Le rapport qualité indique le nombre de spreads distincts, le minimum, le maximum et si le spread est constant.
- Les changements d'heure nécessitent de découper l'export et d'appliquer l'offset correct à chaque tranche. Vérifier l'historique exporté directement depuis le compte Ultima Markets et le symbole standard XAUUSD, pas XAUUSD247/XAUUSD.sc.

Tests : `node --test tests/historical-ohlcv.test.mjs tests/signal-backtest.test.mjs`.

Ce parseur prépare l'ingestion, mais aucun historique MT5 Ultima n'est encore présent dans le dépôt. Aucun résultat de performance ne doit être calculé à partir de bougies synthétiques ou d'un flux tiers présenté comme équivalent à Ultima.
