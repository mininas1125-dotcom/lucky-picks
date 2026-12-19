# Lucky Picks

Lottery results, statistics and number picks for 14 lotteries in 8 countries:
Hong Kong, Taiwan, Singapore, the United States, the United Kingdom, Germany, Canada and Australia.
English and Traditional Chinese.

- `index.html` – the whole app (one file; full draw history built in).
- `data/latest.json` – recent draws for every game, refreshed every 3 hours by
  `.github/workflows/update-results.yml` running `scripts/update_data.py`.
- `icons/`, `manifest.json` – home-screen icon and web-app settings.

The app reads `data/latest.json` first and falls back to the public datasets it lists.
Not affiliated with any lottery operator. Picks are for entertainment only; 18+.
