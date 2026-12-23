# Map data

The map draws two data files that this repository ships. Both are built by
scripts in `scripts/map-data/`, are loaded only when a map needs them, and come
from the console's own origin, so the strict CSP holds.

```
node scripts/map-data/build-coastline.mjs
node scripts/map-data/build-submarine-cables.mjs
```

Run them in that order: the coastline decides which cable ends are on a coast.
Each takes `--input` to read a saved download instead of the network.

## Submarine cables

`src/lib/map/data/submarine-cables.json`, 44 KB, 17 KB compressed.

**Source.** OpenStreetMap, read through the Overpass API on 2026-12-23. The
query is in the script, and the day is inside the file.

**License.** Open Database License (ODbL) 1.0. The file is a derivative
database of OpenStreetMap and stays under the ODbL. The code around it keeps
this repository's license: ODbL 4.5 a does not extend share-alike to a
collection that holds the database. Commercial use is allowed (3.1). The ODbL
asks for a notice where the result is shown (4.3), so the map prints
"© OpenStreetMap contributors, ODbL" with a link while the layer is on. Do not
remove it. License text: <https://opendatacommons.org/licenses/odbl/1-0/>.

**Not used.** TeleGeography's map is CC BY-NC-SA, which a public repository
with this license cannot take. NOAA's layer of US waters is in the public
domain in the United States, but its notice says foreign copyrights may apply,
part of it is compiled from an industry association's maps, and it holds buffer
polygons that end at the edge of the US zone.

**What is in it.** 329 cables, 191 of them named, 236,000 km, and 291 landing
points. Power links, umbilicals, plans, crossings under 5 km and 23,700 km that
the source marks as retired are left out. Some retired cables carry no such
mark and are still in it.

**What is missing.** A great deal. The numbers are kilometres in the file:

| Sea | km |
|---|---|
| North Atlantic | 98,800 |
| South Atlantic | 32,900 |
| Mediterranean and Red Sea | 22,400 |
| East and Southeast Asia | 21,900 |
| Indian Ocean | 18,800 |
| North Sea and Baltic | 18,300 |
| Caribbean and Gulf of Mexico | 9,900 |
| Pacific, 150 E to 180 | 4,200 |
| Pacific, east of 180 | 1,700 |

No cable crosses the Pacific in this source, and no landing point lies on the
west coast of the contiguous United States. The panel says so.

**How exact it is.** 71,000 km lie in straight steps longer than 500 km, so in
the open sea a line is often only roughly where the cable is. A landing point is
the end of a cable inside land or within 6 km of a coast; ends within 12 km of
each other are one point. An end farther out is where the source stops and is
not drawn as a landing. Lines are simplified to 0.02 degrees.

**What it does not say.** Which cable any traffic uses. The console has no such
data, and no text on the map may suggest it.

## Coastline

`src/lib/map/data/coastline-50m.json`, 275 KB, 96 KB compressed, loaded once an
operator zooms past 10 px per degree.

Natural Earth 1:50m land and land boundary lines, version 5.1.2, public domain:
"All versions of Natural Earth raster + vector map data found on this website
are in the public domain."
(<https://www.naturalearthdata.com/about/terms-of-use/>). The coarser outline
in `src/lib/map/worldGeo.ts` comes from the 1:110m set of the same source.
