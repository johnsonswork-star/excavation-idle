# Excavation Idle Art Style Guide

Job 01: Oak Creek House Pad. All Level 1 art follows this guide.

## Look

Gritty North Texas realistic illustrated dirtwork. Equipment, ground, and crew read as working machines and people on a dry residential lot: real proportions, painted shading, dust, wear, and sun. Readable on a 390 px phone and on iPad.

Rules:

- Prefer realistic illustrated forms with volume, weathering, and material detail over flat cartoon vectors.
- Painted shading, dust, and wear are expected on sprites, textures, and portraits. Keep silhouettes bold so cards stay readable small.
- Consistent light from the top-left. Lit faces sit upper-left. Shade sits lower-right.
- No cheap flat cartoon primitives, no clip-art collage, no emoji-style faces.
- Remaining pad stage SVGs and HUD icons stay illustrated vectors until those files are upgraded.

## No emoji

Strictly no emojis, emoji-style icons, emoji fonts, or Unicode pictographs in any asset, file name, manifest field, or related text.

Every graphic is a bespoke illustration. Do not substitute a smiley, warning glyph, or system emoji for a character, badge, or event marker.

Do not use:

- Emoji characters or emoji presentation sequences
- Fonts named or styled as emoji fonts
- Icon fonts
- Raster screenshots of emoji

## Palette

Use these hex codes for remaining SVG pad stages and HUD icons. Do not introduce pure black (`#000000`) for outlines or fills on those vectors.

PNG sprites, textures, and portraits are painted illustrations. They follow the same earth, safety-orange, hi-vis, and warm metal family, and they are not limited to flat token fills.

### Earth and lot

| Token | Hex | Use |
| --- | --- | --- |
| `dirt.light` | `#C4A06A` | Lit dirt, stake wood highlight |
| `dirt.mid` | `#A67C4E` | Dirt body, driveway |
| `dirt.dark` | `#7A5632` | Dirt shade |
| `dirt.shadow` | `#5C3E24` | Deep dirt shadow |
| `cut.light` | `#6B4A32` | Fresh-cut lip |
| `cut.mid` | `#4A3324` | Fresh-cut earth |
| `cut.dark` | `#2F2118` | Cut shadow |
| `lime.light` | `#E8D4B0` | Limestone highlight |
| `lime.mid` | `#D4BC90` | Limestone body |
| `lime.dark` | `#B89A6C` | Limestone shade |
| `lime.sheen` | `#F3E6CC` | Compaction sheen |
| `grass.light` | `#8FBF5A` | Lit grass |
| `grass.mid` | `#6B9A3E` | Grass body |
| `grass.dark` | `#4A732C` | Grass shade |
| `grass.tuft` | `#3E6424` | Wild tufts and brush |

### Equipment, crew, and safety

| Token | Hex | Use |
| --- | --- | --- |
| `orange.light` | `#FF9A3C` | Skid steer highlight |
| `orange.mid` | `#F07818` | Safety orange body, flagging |
| `orange.dark` | `#C45A0C` | Skid steer shade |
| `orange.shadow` | `#8E3E08` | Deep orange shadow |
| `hivis.light` | `#E8F05A` | Vest highlight |
| `hivis.mid` | `#D4E03A` | Hi-vis yellow-green vest |
| `hivis.dark` | `#A8B428` | Vest shade |
| `hat` | `#F0C84A` | Hard hat |
| `hat.dark` | `#C9A032` | Hard hat shade |
| `shirt` | `#4A6A8A` | Work shirt |
| `shirt.dark` | `#34506A` | Work shirt shade |
| `skin` | `#E0B088` | Operator skin |
| `skin.shade` | `#C4926C` | Skin shade |
| `hair` | `#5A3D28` | Hair |

### Structure, UI, and line

| Token | Hex | Use |
| --- | --- | --- |
| `outline` | `#5A3D28` | Primary warm brown outline |
| `outline.soft` | `#7A5A40` | Secondary outline, lot boundary |
| `wood` | `#C4A06A` | Survey stakes, trailer deck |
| `wood.dark` | `#8A6840` | Stake shade, trailer frame |
| `fence` | `#4A463C` | Silt fence mesh (warm charcoal) |
| `trailer` | `#8A8478` | Utility trailer body |
| `trailer.dark` | `#5E5A52` | Trailer shade |
| `tire` | `#3F3A34` | Tires (warm near-black) |
| `tire.tread` | `#5A534A` | Tire highlight |
| `street` | `#8B8174` | Street |
| `sky.top` | `#E7F0DC` | Upper sky wash |
| `sky.horizon` | `#F3E6C8` | Warm horizon |
| `cream` | `#F6EFE2` | Icon plate, paper, highlight |
| `cash` | `#3E8A4A` | Cash bills |
| `cash.dark` | `#2C6436` | Cash shade |
| `ok` | `#4A732C` | Permitted / approved |
| `warn` | `#C45A0C` | Unpermitted / warning |
| `water` | `#4A7A9A` | Utility water line |
| `power` | `#C45A0C` | Utility power line |

## Line weight

Stroke color on remaining SVG pad stages and HUD icons is always `outline` (`#5A3D28`) unless a token above names a softer edge.

| Context | Stroke |
| --- | --- |
| Pad stage lot and pad edges | 2.5 |
| Pad stage props (stakes, fence, trailer) | 1.75 to 2 |
| UI icons on a 48 grid | 1.75 |
| Fine interior detail | 1.25 to 1.5 |

Round caps and joins. Keep corners slightly softened. Do not mix hairline and heavy strokes in one icon.

## Equipment sprites

Equipment sprites are RGBA PNG files with transparent backgrounds. Each machine is a 3/4 side-profile view facing right so the canvas can mirror the sprite left or right without turning it upside down.

| Key | Path | Size |
| --- | --- | --- |
| `sprite.skidLoud` | `art/sprites/skid-loud.png` | 528 x 344 |
| `sprite.skidStandard` | `art/sprites/skid-standard.png` | 528 x 337 |
| `sprite.skidElectric` | `art/sprites/skid-electric.png` | 528 x 302 |
| `sprite.dumpTruck` | `art/sprites/dump-truck.png` | 656 x 309 |
| `sprite.miniExcavator` | `art/sprites/mini-excavator.png` | 576 x 375 |
| `sprite.compactDozer` | `art/sprites/compact-dozer.png` | 592 x 398 |

- Loud diesel: weathered older machine with rust, dirt, and a cab cage.
- Standard diesel: cleaner yellow commercial machine with cab, lift arms, and tracks.
- Electric: modern white and charcoal machine with teal accents.
- Dump truck: weathered tandem-axle truck with dusty cab and steel bed.
- Mini excavator: yellow and charcoal 3.5T machine with cab, boom, bucket, blade, and tracks.
- Compact dozer: yellow machine with enclosed cab, front blade, and tracks.

`machine.skidSteer` aliases `sprite.skidStandard` so current cards keep a stable key.

## Ground textures

Site textures are seamless tileable top-down 512 x 512 RGB PNG files. The jobsite canvas can tile and mask them as grass is stripped, topsoil is cut, caliche is spread, and the pad is compacted.

| Key | Path | Surface |
| --- | --- | --- |
| `texture.groundGrass` | `art/textures/ground-grass.png` | Dry North Texas grass and turf |
| `texture.groundTopsoil` | `art/textures/ground-topsoil.png` | Dark freshly cut topsoil |
| `texture.groundCaliche` | `art/textures/ground-caliche.png` | Crushed caliche and limestone gravel |
| `texture.groundCompacted` | `art/textures/ground-compacted.png` | Smooth compacted light-tan pad |

## Operator portraits

Crew card portraits are 384 x 384 RGB PNG files. Each tier is a distinct realistic illustrated person in hard hat and hi-vis, framed for polaroid and crew cards.

| Key | Path | Tier |
| --- | --- | --- |
| `portrait.operatorBeginner` | `art/portraits/operator-beginner.png` | Beginner |
| `portrait.operatorIntermediate` | `art/portraits/operator-intermediate.png` | Intermediate |
| `portrait.operatorExperienced` | `art/portraits/operator-experienced.png` | Experienced |

`crew.operator` aliases `portrait.operatorIntermediate` so current cards keep a stable key. The live UI still uses that one key for every candidate until wiring selects the beginner, intermediate, and experienced portraits by tier.

## Perspective and pad framing

All five pad stages share one camera and one lot footprint so swapping stages reads as a clean progression. These stage files remain SVG until a later upgrade.

- View: three-quarter elevated, looking slightly down onto the residential lot.
- Canvas: `viewBox="0 0 640 400"` (16:10). Width and height attributes match.
- Lot trapezoid (must stay identical on every stage):
  - Back-left `(150, 96)`, back-right `(490, 96)`
  - Front-right `(612, 332)`, front-left `(28, 332)`
- House pad footprint (must stay identical on every stage):
  - Back-left `(236, 150)`, back-right `(412, 150)`
  - Front-right `(478, 276)`, front-left `(168, 276)`
- Driveway enters from the street at the left front of the lot.
- Low edge is the front (street) side. Silt fence sits along that low edge from Stage 1 onward.
- Street band occupies the bottom of the frame.
- Light remains top-left on every stage.

Stage content:

0. Raw Lot: grass, wild tufts, small brush, subtle lot boundary, driveway edge. No equipment.
1. Mobilized: survey stakes with orange flagging on the pad corners and mid-edges, silt fence on the low edge, utility trailer by the lot edge, safety-orange skid steer on site. Grass still in place.
2. Excavated: topsoil stripped from the staked footprint, dark fresh-cut earth, crisp beveled cut edges, mounded topsoil spoil pile to the side. Stakes, silt fence, trailer, and skid steer stay.
3. Base Hauled: crushed limestone / select fill piles dumped and partly spread, light aggregate accents, skid steer spreading fill, spoil pile tucked aside.
4. Compacted Pad: smooth level light-tan limestone pad, clean finished edges, subtle compaction sheen, tidy site, ready for concrete.

## Icon sizing and grid

UI icons use `viewBox="0 0 48 48"` with width and height `48`.

- Safe padding: 4 px. Keep artwork inside `4,4` to `44,44`.
- Optical center on the 48 grid.
- Design for 24 px, 32 px, and 48 px display sizes on a 390 px phone.
- One clear subject per icon. No tiny unreadable labels.
- Optional cream plate (`cream`) behind badges so they sit cleanly on the HUD.
- Button icons stay simple enough to read inside a 44 px tap target.

Machine card art now uses the PNG sprite aliased by `machine.skidSteer`. Operator card art now uses the PNG portrait aliased by `crew.operator`. Both must stay readable at small card sizes on a 390 px phone.

## File rules

- Equipment sprites, ground textures, and operator portraits are PNG. Pad stages and HUD icons remain SVG.
- SVG files use no external fonts, no raster embeds, and no linked images.
- Keep SVG files lightweight. Prefer simple paths and a small number of shapes.
- Do not recompress, resize, or rewrite the finished PNG bytes after they land in `art/`.
- Manifest keys are stable. UI loads art through `art/manifest.json`.
- File names, comments, JSON, and docs stay free of em-dashes. Use commas, colons, periods, or parentheses.
