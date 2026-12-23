# Map data

The map draws three data files that this repository ships. They are loaded only
when a map needs them and come from the console's own origin, so the strict CSP
holds. Two are built by scripts in `scripts/map-data/`; the third, the cables
across the Pacific, is entered by hand.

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
remove it, and keep cards and lists off it. License text:
<https://opendatacommons.org/licenses/odbl/1-0/>.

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
west coast of the contiguous United States. The next section fills part of that
gap, and the panel says which part comes from where.

**How exact it is.** 71,000 km lie in straight steps longer than 500 km, so in
the open sea a line is often only roughly where the cable is. A landing point is
the end of a cable inside land or within 6 km of a coast; ends within 12 km of
each other are one point. An end farther out is where the source stops and is
not drawn as a landing. Lines are simplified to 0.02 degrees.

**What it does not say.** Which cable any traffic uses. The console has no such
data, and no text on the map may suggest it.

## Pacific cables, by their landing points

`src/lib/map/data/pacific-cables.json`, 8 KB, entered by hand on 2026-12-24.

**What is in it.** 14 cables that cross the Pacific or join it to Hawaii, Guam,
Australia or New Zealand: name, landing places, a year, and the pages it was
read from. Nobody publishes the routes under terms this repository can take, so
only the landing places are known. The map joins them with dashed great
circles, and the card and the legend say: "Only the landing points are known.
The dashed line is not the route." Which place is joined to which is a drawing
choice; a cable with branches meets them at sea, not on a beach.

**The rule for an entry.** Its landing places and its being in service were both
read on a page that was opened: a notice or order of the FCC, or the page of the
cable's owner or builder. Facts only, no copied text. TeleGeography and
Wikipedia are not sources for this file, and a test rejects their addresses.

| Cable | Year | Landing places from | In service from |
|---|---|---|---|
| Australia-Japan Cable | 2001 | ajcable.com | ajcable.com |
| Curie | 2019 | Google Cloud, FCC list of licenses | Google Cloud |
| FASTER | 2016 | FCC SCL-00183 | NEC |
| Hawaiki | 2018 | FCC SCL-00207 | BW Digital |
| JGA North | 2020* | FCC DA 20-789 | FCC capacity data |
| JGA South | 2020* | FCC DA 20-798 | FCC capacity data |
| JUPITER | 2020* | FCC DA 20-707 | FCC capacity data |
| New Cross Pacific | 2018* | FCC SCL-00193 | FCC capacity data |
| Pacific Crossing-1 | 1999 | pc1.com | pc1.com |
| Pacific Light Cable Network | 2021* | FCC DA 22-141 | FCC capacity data |
| SEA-US | 2017* | FCC SCL-00194 | FCC capacity data |
| Southern Cross, North and South | 2000 | southerncrosscables.com | southerncrosscables.com |
| Southern Cross NEXT | 2022 | southerncrosscables.com, FCC DA 20-744 | southerncrosscables.com |
| Trans-Pacific Express | 2008* | the consortium's site, archived 2012 | FCC capacity data |

A year with a star is the first one the FCC's yearly capacity figures list the
cable for (DA 23-1085, data to the end of 2022), and the card says that instead
of "in service since". Those figures end in 2022: a cable retired later would
still be here. Four FCC notices and two lists were read from the Internet
Archive, because the FCC's licensing site refuses scripts; the file has the
exact addresses.

**Coordinates** are the named town or beach in OpenStreetMap (Nominatim), to a
hundredth of a degree. They are not the position of a station.

**Left out**, because no page that could be opened names both ends or says the
cable is in service: Unity (NEC names Chikura, but only network sites in
California), Asia-America Gateway (countries only), Japan-US, TGN-Pacific,
Topaz, JUNO, PPC-1, Endeavour and Honotua. Echo has a license with its landing
places; whether it was in service could not be read anywhere. The branch of
Southern Cross NEXT to Apia is licensed, but its owner's page does not list it.

## Coastline

`src/lib/map/data/coastline-50m.json`, 275 KB, 96 KB compressed, loaded once an
operator zooms past 10 px per degree.

The flat map does not draw what lies wholly south of 58 S. In Mercator
Antarctica would fill a fifth of a desktop's map; the globe draws it.

Natural Earth 1:50m land and land boundary lines, version 5.1.2, public domain:
"All versions of Natural Earth raster + vector map data found on this website
are in the public domain."
(<https://www.naturalearthdata.com/about/terms-of-use/>). The coarser outline
in `src/lib/map/worldGeo.ts` comes from the 1:110m set of the same source.
