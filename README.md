# SwarMap

SwarMap turns spoken last-mile directions into a private, reusable landmark address. The prototype focuses on Basavanagudi in Bengaluru and supports Kannada, Hindi and English.

## Run the key-free prototype

Use Node.js 22 or later. From this directory, run:

```sh
npm ci
npm run build
npm start
```

Open **http://localhost:4174**. The Node process serves both the compiled frontend and sharing API. Use localhost for a desktop microphone test. For phones and cross-device navigation, serve the same Node application at a reachable **HTTPS** origin. Generate the QR on that origin. A QR containing localhost points back at the scanning phone.

For development, start `npm start` in one terminal and `npm run dev` in another. Vite proxies API traffic to port 4174. The Node process can serve API requests before the first frontend build.

## Walk through one address

1. Choose **Create an Address** and a language. Tap the microphone and allow access after reading the microphone notice. A browser-supported recognizer provides interim and final text. A typed input and a labelled neighbourhood example are available for browsers with limited speech support.
2. Say “From the temple, take the second left near the banyan tree. My house is opposite the water tank.” Answer the temple clarification with “Bull Temple”. Read the extracted landmarks and edges.
3. Correct a turn by saying “second left should be second right”. Review the resulting steps and say “confirm”. A resident's confirmation records their account of the way. The schematic depicts landmark order. It does not establish road geometry, access or safety.
4. Save the address. Use **Find an Address** on the same browser and speak its eight digits individually. English, Hindi and Kannada digit words are recognized. A local address code is private.
5. Enable sharing to generate a link and QR. Open it in a second browser on the same reachable Node or Supabase-backed site. Step through the landmark instructions. Revoke the link and reload it in the second browser to verify access was removed.

## Runtime modes

| Capability | No keys, Node server | Static frontend alone | Optional configured services |
| --- | --- | --- | --- |
| Speech recognition | Browser Web Speech API when supported | Same | Same-origin recording/transcription provider |
| Speech output | Browser speech synthesis and installed voices | Same | Device language/voice support applies |
| Extraction and corrections | Local multilingual rules | Same | Server-side LLM extraction with local recovery |
| Private address storage | Browser local storage | Browser local storage | Supabase anonymous authentication and row-level security |
| Sharing | Opaque, revocable links served by Node | Same-browser preview links | Revocable cross-device Supabase links |
| Map | Labelled schematic plus optional Leaflet/OSM map | Same | Node can look up user-requested public landmarks in OSM |
| Landmarks | Consented GPS observations submitted to a private operator review queue | Private device observations | Supabase persists submitted observations for review |

Keep the browser profile that owns an address. Clearing site storage removes the local index and the credentials used to revoke its links. The Node server stores explicitly shared route snapshots, hashed management credentials, and consented public-landmark submissions in `.swarmap/`. Operators can inspect pending submissions in its private `observations/` directory. Set `SWARMAP_DATA_DIR` to a persistent directory when deploying. Revocation blocks subsequent reads; recipients may retain what they already viewed. Share links omit raw transcripts. The navigation steps can still reveal a residence.

## Optional Supabase storage

1. Create a Supabase project, enable anonymous sign-ins under Authentication, and run `supabase/schema.sql` once in its SQL editor.
2. Before building, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` using the project URL and **publishable or anon** key. Never use a service-role or secret key in frontend configuration.
3. Rebuild. The client signs in anonymously on first persistence, refreshes the session, saves owner-scoped route records and mints revocable share capabilities. The `sw_nodes` and `sw_edges` views expose named nodes, extraction confidence, GPS observations and reported relationships under owner RLS. Public landmark observations await review.

The app maintains a local index of the addresses created in the browser. An anonymous session is tied to that browser. See [Supabase anonymous sign-ins](https://supabase.com/docs/guides/auth/auth-anonymous).

## Optional reasoning and speech provider

Set `OPENAI_API_KEY` in the environment of **the Node process**. Restart it. For a local environment file on Node 22+, use `node --env-file=.env server.mjs`. Keep this file out of source control. The raw key is never needed by the browser.

- `POST /api/extract` accepts the transcript and language. The default `OPENAI_MODEL` is `gpt-4o-mini`. It requests a constrained JSON object with ordered landmarks, steps and an optional clarification. The model receives no GPS coordinates. The local engine can continue when this call fails.
- `POST /api/transcribe` accepts multipart audio and a language hint. The default `OPENAI_TRANSCRIBE_MODEL` is `whisper-1`. The server forwards the submitted recording and does not write it to disk. A custom same-origin endpoint can be set at build time with `VITE_SPEECH_ENDPOINT`. It should accept multipart `file` and `language`, returning `{"text":"…","confidence":0.88}`; confidence is optional.
- Browser speech services may process audio remotely. Network quality, installed language packs and platform support affect recognition. Native browser speech permissions and behaviour cannot be simulated by a sample transcript.

## GPS and maps

GPS sampling requires permission and a secure context. A local GPS observation is evidence of the observer's position and accuracy when they identify a landmark. To contribute a public landmark, the user must consent and provide a reading with accuracy within 100 metres. OSM search results are candidates for the user to disambiguate. Matching a landmark does not verify a path between two landmarks.

The optional Node lookup uses the [Nominatim public usage policy](https://operations.osmfoundation.org/policies/nominatim/) and [OpenStreetMap attribution](https://www.openstreetmap.org/copyright). Use it only for deliberate public-landmark queries. Never send a resident's complete transcript to this geocoder. The proxy limits upstream starts to one per 1.1 seconds, caches identical area/name searches for 24 hours in memory, restricts results to Bengaluru, and disables autocomplete. Before scaling or running multiple instances, configure a suitable upstream using `NOMINATIM_BASE_URL` (full search endpoint) and set an identifying `NOMINATIM_USER_AGENT` with an operator contact. The map and geocoder need connectivity; the local schematic remains usable without a map response.

## Architecture

- React, TypeScript and Tailwind CSS implement the interface. Leaflet displays real map tiles and known coordinates.
- `src/engine.ts` manages multilingual dialogue, nodes, ordered steps, relations and confidence. `src/speech.ts` manages browser speech events, audio capture and provider recovery.
- `src/services.ts` handles GPS, explicit public-landmark queries, private local persistence, optional Supabase sessions and link management.
- `server.mjs` uses Node built-ins and fetch. API calls have same-origin checks, size limits and no-store responses. Provider keys remain on the server. File-backed shares suit a single-process pilot with persistent disk.
- `supabase/schema.sql` defines owner-scoped address storage, graph projections, consented observations and a narrow token-read RPC.
