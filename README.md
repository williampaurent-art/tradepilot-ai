# TradePilot AI

**Tableau de bord d'intelligence de marché XAUUSD + moteur de signaux autonomes.**

Hébergé sur Cloudflare Workers. Analyse technique multi-timeframe, alertes Telegram filtrées, suivi de performance (Edge), Bot Builder personnalisé et assistant conversationnel.

> **Sécurité** : `liveTrading` est **toujours désactivé**. Aucun ordre n'est jamais envoyé à un broker.

---

## Fonctionnalités

### Market Intelligence
- Cotation Bid/Ask live (BiQuote) avec contrôle de fraîcheur strict
- Analyse M1 · M5 · M15 · H1 · H4 · D1
- Oracle Future Engine : scénarios révisables sur 24 h, avec confirmation scalping M1/M5/M15 et contexte H1/H4/D1
- Oracle Future Radar : enveloppes ATR indicatives 15 min / 1 h / 4 h / 24 h, détection de compression/expansion, cassures M5 clôturées et niveaux de liquidité proches
- Mémoire prédictive évaluée à 15 min, 1 h, 4 h et 24 h ; le résultat 24 h est mesuré sur clôture H1
- Indicateurs : EMA 20/50/200, RSI 14, MACD, ADX/DMI, Bollinger, ATR, Stochastique
- Régime de marché (tendance / range / transition)
- Structure (pivots, BOS/CHOCH), supports/résistances, divergences
- Calendrier économique + contexte macro (lorsque les clés sont configurées)

### Moteur autonome (Cron toutes les 3 minutes)
- Analyse principale du marché et gestion des alertes globales selon les filtres de confirmation.
- Évaluation des bots clients actifs par rotation, avec un maximum de 20 bots par cycle ; le délai réel par bot dépend du nombre de bots actifs et de la disponibilité des données.
- Les données XAUUSD sont contrôlées avant chaque analyse ; un flux insuffisant entraîne un report, pas un signal.
- Les signaux directionnels qui passent le seuil configuré sont enregistrés dans l'historique D1 de l'espace client.
- Anti-doublon par bot, bougie clôturée et direction.
- Aucun ordre réel n'est envoyé. Le moteur des bots ne diffuse pas de notification Telegram individuelle.

### Bot Builder
- Création et modification de stratégies personnalisées (indicateurs, style, risque) après authentification.
- Enregistrement cloud dans Cloudflare D1, isolé par espace client ; aucune sauvegarde locale présentée comme stockage SaaS.
- La création exige un flux XAUUSD valide au moment de la validation.
- Un bot nouvellement créé reste en brouillon ; l'utilisateur doit l'activer pour qu'il entre dans la rotation automatique.
- Seul XAUUSD est activé pour les bots ; BTC/USD reste consultable dans le cockpit mais n'est pas activé dans le Bot Builder.
- Historique cloud des signaux confirmés par bot.

### Assistant conversationnel
- Powered by Cloudflare Workers AI (Llama 3.1)
- Contexte du tableau de bord injecté
- Rate-limit IP

---

## Architecture

```
src/index.js          → Worker principal (Cron + API + Assets)
public/               → Interface (dashboard, builder, bots)
migrations/           → Schéma D1 (SaaS + bots + portail client)
docs/                 → Documentation technique
```

### Endpoints principaux

| Route | Description |
|-------|-------------|
| `GET /health` | Santé + confirmation `liveTrading: false` |
| `GET /status` | État du Cron et dernière analyse |
| `GET /dashboard-data` | Données agrégées pour l'interface |
| `GET /analyze` | Analyse technique on-demand |
| `GET /edge-stats` | Performance observée des alertes |
| `GET /api/portal` | Synthèse de l’espace client (auth) |
| `GET /api/portal/promotions` | Offres broker publiées, valides et filtrées par pays (auth) |
| `POST /api/portal/profile` | Mise à jour du profil client (auth) |
| `POST /api/portal/partner-click` | Attribution des clics partenaires (auth, retourne un click ID) |
| `POST /api/partner/webhook` | Réception de conversions VT Markets signées HMAC (secret serveur) |
| `GET /api/partner/dashboard` | Funnel, clics, campagnes et conversions (clé serveur, 7 à 365 jours) |
| `POST /api/portal/academy-progress` | Progression Academy (auth) |
| `POST /api/portal/broker-request` | Demande de parcours broker (auth + consentement) |
| `POST /api/bot-analyze` | Analyse d'une config bot |
| `GET/POST /api/bots` | Liste / création de bots (auth) |
| `POST /api/bots/:id` | Modifier un bot (auth + espace propriétaire) |
| `POST /api/bots/:id/status` | Activer / mettre en pause (auth) |
| `POST /api/bots/:id/analyze` | Analyse à la demande et sauvegarde du signal confirmé |
| `POST /api/bots/:id/delete` | Supprimer un bot (auth) |
| `GET /api/bots/:id/signals` | Historique cloud du bot (auth) |
| `POST /assistant-chat` | Assistant IA |

---

## Présentation publique

- `/` redirige vers la page marketing française `/welcome.html`.
- `/index.html` conserve le cockpit Market Intelligence.
- `/auth.html?mode=signup` ouvre directement la création de compte.
- La page marketing présente les capacités du produit sans promettre de rendement ni de précision prédictive garantie.

## Déploiement

```bash
# Prérequis
npm i -g wrangler
wrangler login

# Configuration Supabase (clé publishable requise pour connexion/inscription)
wrangler secret put SUPABASE_PUBLISHABLE_KEY

# Secrets nécessaires
wrangler secret put TELEGRAM_BOT_TOKEN
wrangler secret put TELEGRAM_GROUP_CHAT_ID
# (optionnel) wrangler secret put FINANCE_CALENDAR_API_KEY

# Déployer
wrangler deploy
```

Le Cron `*/3 * * * *` est déjà déclaré dans `wrangler.toml`.

---

## Activation du SaaS

Avant d'ouvrir les inscriptions :
1. Le Worker de production est déployé via **Cloudflare Workers Builds**, relié au dépôt GitHub et à la branche `main`. Les changements fusionnés sur `main` déclenchent ce mécanisme intégré.
2. Les workflows GitHub Actions du dépôt servent aux contrôles de syntaxe et aux tests ; ils ne pilotent pas le déploiement Cloudflare.
3. Aucun `CLOUDFLARE_API_TOKEN` ni `CLOUDFLARE_ACCOUNT_ID` n'est requis dans les secrets GitHub Actions pour ce mécanisme token-free.
4. Conserver `keep_vars = true` dans `wrangler.toml` afin de préserver les variables configurées dans le tableau de bord Cloudflare.
5. Vérifier `GET /health`, `GET /status` et `GET /api/public-config`, puis tester inscription, connexion, création, activation, analyse, historique et suppression avec deux comptes distincts.
6. Vérifier que chaque compte ne voit que les bots de son propre espace et garder les ordres réels désactivés.

Le Cron se déclenche toutes les trois minutes. À chaque cycle, jusqu'à 20 bots actifs sont sélectionnés selon leur dernière date d'évaluation. Il s'agit d'une rotation, pas d'une garantie d'analyse individuelle toutes les trois minutes : la fréquence par bot dépend du nombre de bots actifs et des erreurs ou indisponibilités de données. Les signaux confirmés sont enregistrés dans D1, par espace. Le moteur des bots ne les envoie pas au canal Telegram global.

### Portail client (migration 0004)
- Profil personnel lié au workspace authentifié
- Synthèse bots, signaux, plan et suivi broker
- Attribution des clics vers VT Markets et suivi de campagne
- Progression Academy stockée par utilisateur/espace
- Demandes de connexion broker enregistrées en attente, avec consentement
- Aucune donnée d’identification MT5 n’est collectée ; aucune connexion broker réelle n’est simulée

## Philosophie & limites

- Tout score est **heuristique**, jamais une probabilité de gain.
- Les résultats Edge n'incluent pas spread, slippage ni commissions.
- Les bots n'exécutent **aucun ordre réel**.
- Les données OHLC dépendent de la source BiQuote ; les timeframes non fournis sont affichés comme indisponibles.
- L'authentification Supabase, la création du compte et l'isolation par workspace sont implémentées dans le Worker. Leur activation commerciale reste conditionnée à la vérification des migrations D1 0001–0011, à des tests réels avec deux comptes distincts et à la validation des paramètres d'inscription en production.
- La facturation récurrente (checkout, webhooks, portail de gestion et contrôle des droits Pro/Elite) n'est pas encore intégrée : les comptes provisionnés reçoivent actuellement le plan Free.
- Le lancement public en France doit faire l'objet d'une validation juridique préalable, notamment concernant les communications commerciales liées au Forex et aux CFD.

---

## Roadmap (prochaines étapes recommandées)

1. Modularisation complète de `src/index.js`
2. Backtest historique côté serveur pour les bots
3. Intégration de la facturation récurrente et des droits d'accès par plan
4. Fallback data source
5. Tests unitaires automatisés sur les indicateurs

---

**TradePilot AI** — analyse, discipline, transparence.


### Catalogue des promotions broker (migration 0005)
- Catalogue VT Markets structuré avec pays inclus/exclus, entité, types de compte, seuils, plafonds, dates, sources et date de vérification.
- L’API authentifiée GET /api/portal/promotions expose les catégories en revue comme pistes à confirmer ; seules les offres publiées, vérifiées depuis moins de 30 jours, non expirées et explicitement éligibles au pays, à l’entité et au type de compte sont présentées comme validées.
- Les catégories repérées publiquement sont préchargées en statut review : elles ne sont donc jamais présentées comme actives ou garanties.
- La page client renvoie vers les pages officielles et rappelle que l’éligibilité finale se confirme dans le Client Portal VT Markets.


### Attribution et conversions broker (migration 0006)
- Chaque clic VT Markets authentifié génère un `clickId` pseudonyme ; `utm_source` et `utm_campaign` sont conservés pour l'analyse par campagne. Le paramètre sub-ID sortant reste à confirmer par le broker.
- `POST /api/partner/webhook` accepte uniquement les événements signés HMAC-SHA256 via l’en-tête `x-vt-signature` (`sha256=<hex>`), avec déduplication par identifiant d’événement.
- Événements acceptés : `registration`, `account_approved`, `first_deposit`, `first_trade`, `active_trader`, `commission`.
- `GET /api/partner/dashboard` expose le funnel, les clics uniques par workspace, les séries quotidiennes, les campagnes, les conversions attribuées et les commissions séparées par devise. Paramètre `days` : 7 à 365 (défaut 30). Protégé par `PARTNER_DASHBOARD_KEY` dans l’en-tête `x-partner-dashboard-key`.
- Secrets Cloudflare à configurer avant activation : `VT_PARTNER_WEBHOOK_SECRET` et `PARTNER_DASHBOARD_KEY`. Le broker doit accepter/configurer le postback HMAC et transmettre le click ID ; tant que ce n’est pas fait, aucune conversion broker ne sera disponible.
- Aucune donnée personnelle du client n’est stockée dans le journal de postbacks.

- Contrat technique de postback VT Markets : [docs/partner-postbacks.md](docs/partner-postbacks.md).

- Le dashboard partenaire fournit désormais un funnel et des ventilations par campagne/source, avec des taux bruts explicitement signalés comme non-cohortes et des commissions regroupées par devise.

### Dashboard partenaire privé
- Interface `public/partner-dashboard.html` pour visualiser les clics, inscriptions, premiers trades, traders actifs, campagnes, conversions quotidiennes et commissions par devise.
- Accès aux données protégé par la clé `PARTNER_DASHBOARD_KEY`, saisie manuellement à chaque session et non stockée dans le navigateur.
- Ouvrir `/partner-dashboard.html` ; les données restent indisponibles tant que les postbacks broker et les secrets Cloudflare ne sont pas configurés.

