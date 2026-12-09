# Custom Trip quotation route snapshot

Supports duskysabs/ROAMIGO-frontend#61. Customer and staff face-to-face Custom Trip quotation responses now add `route` with the backend-resolved geometry, ordered stops (placeId, locationName, formattedAddress, latitude and longitude), totalDistanceKm and estimatedDurationMinutes.

Geometry and resolved stops come from the same route calculation recorded in the quote's existing routeEvidence snapshot. Metrics match the returned quotation and the routing inputs sent to pricing. No client coordinates, geometry, distance or price are accepted as authoritative. Provider credentials and raw provider responses are not returned. Tour Package quote responses are unchanged.

The frontend uses this snapshot to replace the preliminary review map after quotation. No schema migration, new route endpoint or pricing-policy change is required. Deploy BE before the related FE feature. Existing pnpm-workspace.yaml local settings are unrelated.

Route preview responses preserve each requested place ID as the stop identity. Geoapify may canonicalize an ID during resolution; the normalized response keeps the selected ID for matching the form's ordered key while coordinates, addresses and road geometry still come from server-side resolution. The routing gateway receives the resolved locations unchanged. A focused unit case covers canonicalized IDs.

## Cebu service area

Autocomplete uses a Philippine country filter and Cebu search envelope, then checks provider country and administrative fields. Place-ID resolution repeats the administrative check before a route can be calculated. A rectangle alone is not accepted because it also contains parts of neighboring provinces. Cebu province and the independently administered cities of Cebu, Mandaue and Lapu-Lapu are supported. Missing or outside-area administrative evidence fails closed. Country, administration and coordinate checks use server-fetched data, never client-supplied address text.

Normalized eligible locations and quote route stops include `serviceArea: CEBU_PH`. The server-owned route evidence carries the same marker. Submission of a Custom Trip quote created before these checks returns `LOCATION_SERVICE_AREA_REQUOTE` and requires a fresh quote, without changing existing bookings. Outside-area resolution returns HTTP 400 with `LOCATION_OUTSIDE_CEBU`. No schema migration or new key is required. Approved Tour Package routes are unchanged.

The existing Custom Trip quote unit test asserts response geometry, ordered resolved stops and metrics. Adapter and HTTP cases cover outside-area rejection before routing, administrative metadata filtering and independent-city acceptance. Tests, lint and build have not been run for these changes. A read-only provider metadata diagnostic was performed without logging addresses, coordinates, IDs or credentials.
