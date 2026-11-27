# Thrift Lens

A mobile web prototype for visual thrift finds. Open the rear camera, center an item, and hold it steady. The top visual match appears above the center guide. Tap it for the complete results and original listing links. The camera card shows recent sold comps when available, with used asking prices as a fallback. The comparison sheet lists used and resale offers first and can optionally include Amazon. History keeps completed searches and their listings in the current browser. Camera frames are not stored in history.

## Run locally

Install Node.js 22 or newer. Copy .env.example to .env and set SERPAPI_KEY. Run npm start and open http://localhost:3000. Use an HTTPS deployment to test the camera on a phone. The backend must run on a Node host because the SerpApi key is private.

Set DEMO=1 in .env for sample results without a key. Try demo exercises the match card and results without a camera. Demo prices are fictional.

Use the Auto scan control to switch to Tap to scan. The guide disappears and tapping an item outlines a detected region and searches its crop. The on-device segmentation model highlights the visible shape and supplies the crop. If segmentation cannot resolve a shape, the tap marker remains while a wider crop is searched. The app offers framing hints based on the crop and tap location. In Auto scan, a steady center crop triggers the lookup. Both modes send a cropped JPEG to SerpApi. Before opening a live deployment to the public, restrict access to trusted testers to protect the search quota.


## Shared index

The protected preview uses private Vercel Blob storage for recent U.S. matches. History includes an opt-in control for contributing new matches. The app stores a visual fingerprint, listing metadata, and the original lookup time. Shared entries are eligible for reuse for 24 hours and the index keeps up to 60 recent entries within a 512 KB limit. It works best with nearly identical views. Uncertain matches and storage errors fall back to SerpApi. Local runs continue to work without Blob credentials.




## eBay Browse

Thrift Lens uses Google Lens through SerpApi and can also send the same visual crop to eBay Browse. Once eBay approves the application's Browse access for this use case, configure the following server-side variables in the Vercel Preview environment and redeploy:

- EBAY_APP_ID is the eBay App ID (Client ID).
- EBAY_CERT_ID is the eBay Cert ID (Client Secret).
- EBAY_ENV defaults to production. Use sandbox with a Sandbox keyset for development tests.

Browse uses application OAuth and searches the U.S. marketplace for used, fixed-price offers that ship to the U.S. The app displays the seller, condition, price, and original listing link. Sandbox offers are labeled and excluded from the camera price range. Direct eBay offers are fetched live and kept out of the shared index and saved search history. If eBay is unavailable, Thrift Lens continues to use Lens.

The Recently sold section opens an eBay Sold Items search for the identified item and links to eBay Product Research. The viewfinder labels sold prices and asking prices separately. The app does not receive completed transaction prices from Browse.

To show sold comps in the comparison sheet, set COMPSAPI_KEY in the Vercel Preview environment and redeploy. The app requests U.S. used sales after identifying a visual match, and shows the range, median, and count of comparable single-unit sales in the last 90 days. It uses the transaction price, including accepted Best Offers where identified by CompsAPI. The camera card shows the median, range, and sale count as soon as they are available.
