# Suggested routes

Expand a future training day on your current saved plan and choose **Show suggested routes** under either workout. Select a route to see its map. Green marks the start, red the finish, and selecting a point shows recorded elevation. For a new combination, select **shared stretch** to highlight the change of route.

Names use roads and trails when available, with compass direction and route shape as the fallback. When two suggestions would have the same name, the preview adds a distinguishing road or the initial direction. Remaining ties get letter suffixes ordered by distance and midpoint.

The private preview considers the 24 closest distances among your last 60 eligible runs across plans (300 m–50 km, stored samples, included in analytics). Manual logs without GPS cannot supply a map. A suggestion must be within 10% of the workout distance and within one mile. Repeated traces are grouped.

The preview shows up to three routes, closest to your planned distance first. All three can be new combinations. Previously run routes come first on an exact tie.

New combinations use a first leg from one run and the finish of another. They must share roughly 100 m in the same direction and finish within 150 m of the start. Distances are estimates based on each leg’s share of its original recorded distance. Nearby paths can be separated by barriers, elevation or traffic. Check access and conditions before running.

Previews leave your plan, activity history and Garmin workouts unchanged. They are unavailable on public shares. Opening the interactive map requests map tiles from OpenStreetMap as it does for logged runs.

## Road names and past paces

**Show suggested routes** includes road names and past paces on the first request. The server requests [OpenFreeMap](https://openfreemap.org) vector tiles (© [OpenMapTiles](https://openmaptiles.org), data from [OpenStreetMap](https://www.openstreetmap.org/copyright)) for rectangular areas rounded outward to groups of four tiles. This reveals the general area. The lookup sends no GPS traces, dates, account details or workout IDs. Matching runs locally on the application server. Up to 72 tiles of public road geometry are cached in memory per server process for 24 hours; restarting clears the cache.

Each preview requests up to 36 zoom-14 tiles, four at a time. GPS suggestions remain available for large or unmapped routes and during provider outages. Choose **Retry road lookup** if no roads were found. With road matching, a combined route must join on the same mapped line. Some combinations may disappear. A road name or connection does not guarantee pedestrian access, grade-level crossings or safety.

The route name uses up to two roads or trails with the most distance, rounded to 100 m for ranking, plus the route shape. The outline shows an approximate starting heading and distance for each stretch. Select one to mark its start on the map. Use it for orientation; it does not provide turn-by-turn navigation.

For named stretches of at least 200 m, the outline shows the latest two matching elapsed paces from the same candidate history. A match requires the same name, distance within 10%, and nine corresponding positions within 35 m in traversal order. Only the first matching effort per activity counts. Estimates use interpolated elapsed time, including stops, and the corresponding fraction of the recorded run distance. Outbound and return legs are compared separately.
