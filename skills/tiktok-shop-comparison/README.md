# TikTok Shop Product Comparison

Compare two to five US product pages before matching another seller’s price. The report links to each listing and shows the price gap, advertised discounts, availability, lifetime units sold and share of one- and two-star reviews. Missing listings stay visible. Hidden prices stay blank in the CSV.

[See the sample and copy a prompt](https://www.nickautomations.com/tiktok-shop-comparison)

## Install

```sh
npx skills add nickautomations/skills --skill tiktok-shop-comparison
```

Requires Node.js 18+ and access to Apify. Each run has a $0.03 ceiling. The Actor charges $0.005 per GB to start (4 GB by default) plus $0.002 per product. See [the runtime](references/apify-runtime.md) for authentication and spend limits.

## Example requests

- Compare TikTok Shop IDs 1731194857673101831 and 1729587769570529799. Which listing has the deeper discount and which has fewer low ratings as a percentage?
- Here are three US storefront product links. Flag pack sizes that would make a price comparison misleading.
- Check these two listings again in a fresh folder. Compare with last week’s CSV and flag changes in availability.

## Run the scripts

From the installed skill directory, preview the pinned Actor input without starting a paid run.

```sh
node scripts/fetch.js 1731194857673101831 1729587769570529799 --print-input
```

To collect data and build the report, omit `--print-input` and then run `node scripts/process.js` with the same IDs in the same order. Both scripts also accept full product page URLs. Look under `tiktok-shop-comparison/<ids joined by hyphens>/` for `comparison.html`, `products.csv` and the local raw data in `work/`. Repeating the command reuses saved data. For a fresh snapshot, use a new working directory and absolute script paths.

Run the offline tests with `node --test tests/*.test.js`.
