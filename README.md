# Thrift Lens

A mobile web prototype for visual thrift finds. Open the rear camera, center an item, and hold it steady. The top visual match appears above the center guide. Tap it for the complete results and original listing links. Prices are asking prices when the provider supplies them. History keeps completed searches and their listings in the current browser. Camera frames are not stored in history.

## Run locally

Install Node.js 22 or newer. Copy .env.example to .env and set SERPAPI_KEY. Run npm start and open http://localhost:3000. Use an HTTPS deployment to test the camera on a phone. The backend must run on a Node host because the SerpApi key is private.

Set DEMO=1 in .env for sample results without a key. Try demo exercises the match card and results without a camera. Demo prices are fictional.

Use the Auto scan control to switch to Tap to scan. The guide disappears and tapping an item searches a crop around the touch point. The app offers framing hints based on the crop and tap location. In Auto scan, a steady center crop triggers the lookup. Both modes send a cropped JPEG to SerpApi. Before opening a live deployment to the public, restrict access to trusted testers to protect the search quota.

