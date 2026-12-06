# Ça souffle ?

Web app de wingfoil pour les spots autour de Cannes : vent en direct, prévisions sur 10 jours avec quatre modèles météo, webcams, règles de navigation, calendrier des courses, carnet de sessions.

- **L'app** : `index.html`, publiée avec GitHub Pages. Sur iPhone, ouvre-la dans Safari puis Partager, « Sur l'écran d'accueil ».
- **Les alertes** : `scripts/alertes.mjs` tourne toutes les 30 minutes (`.github/workflows/alertes.yml`) et envoie les notifications par [ntfy](https://ntfy.sh). Le nom du sujet ntfy est dans le secret `NTFY_TOPIC` du dépôt.
- **Les réglages des alertes** : `alertes.json` (spot, vent minimum, rafales maximum, poids).

Prévisions : [Open-Meteo](https://open-meteo.com). L'app aide à décider, elle ne remplace ni un bulletin marine ni le jugement sur place.

Le site est servi depuis la branche `gh-pages` : après une modification sur `main`, pousser aussi `main` vers `gh-pages`.
