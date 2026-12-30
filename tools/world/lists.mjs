// Asset selection for the world kit. Everything listed here is CC0 (polyhaven.com).
// MODELS: surface → "id:targetTris:textureSize" ; flags t = tree (LOD chain + impostor), p = small plant
const group = (surface, flag, text) => text.trim().split(/\s+/).map((s) => { const [id, tris, size] = s.split(':'); return { id, tris: +tris, size: +(size ?? 1024), surface, tree: flag === 't', plant: flag === 'p' }; });
export const MODELS = [
  ...group('foliage', 't', `island_tree_01:40000 island_tree_02:36000 quiver_tree_01:14000 searsia_lucida:16000 searsia_burchellii:26000 shrub_01:8000 shrub_02:8000 shrub_03:8000 shrub_04:8000 wild_rooibos_bush:8000`),
  ...group('foliage', 'p', `grass_medium_01:6000 grass_medium_02:6000 grass_bermuda_01:5000 fern_02:6000 nettle_plant:7000 weed_plant_02:5000 dandelion_01:4000
    shrub_sorrel_01:5000 potted_plant_01:8000 potted_plant_02:8000 potted_plant_04:8000`),
  ...group('wood', '', `dry_branches_medium_01:4000 dead_tree_trunk:6000 dead_tree_trunk_02:6000 tree_stump_01:3000 tree_stump_02:3000
    modular_electricity_poles:20000 modular_wooden_pier:24000 wooden_barrels_01:5000 wooden_crate_01:3000 wooden_crate_02:3000 wooden_military_crate:3000
    wooden_picnic_table:3000 planter_box_01:4000 planter_box_02:4000 wooden_ladder:2500:512 wooden_bucket_01:2500:512 painted_wooden_bench:3000 modular_street_seating:9000
    round_wooden_table_01:3000 plastic_crate_01:3000:512 plastic_monobloc_chair_01:3000:512`),
  ...group('rock', '', `boulder_01:6000:2048 rock_07:4000 rock_09:4000 rock_face_01:12000:2048 rock_face_02:12000:2048 rock_moss_set_01:8000 rock_moss_set_02:8000
    namaqualand_boulder_02:5000 namaqualand_boulder_03:5000 namaqualand_boulder_05:5000 namaqualand_boulders_01:9000 namaqualand_cliff_01:14000:2048 namaqualand_cliff_02:14000:2048
    namaqualand_rocks_01:8000 namaqualand_stones_01:6000 coast_rocks_01:9000 coast_rocks_05:8000 coastal_cliff_01:14000:2048 mountainside:30000:2048
    sand_rocks_small_01:6000 stone_01:2000 modular_fort_01:40000 stone_fire_pit:5000`),
  ...group('plaster', '', `modular_urban_apartments_facade:60000`), ...group('brick', '', `modular_factory_facade:60000`),
  ...group('concrete', '', `concrete_road_barrier:2500 concrete_road_barrier_02:2500`),
  ...group('fabric', '', `cardboard_box_01:1500 covered_car:14000 cement_bag:3000 old_tyre:3000 trashbag:2500:512 lifebuoy:2500:512 modern_arm_chair_01:5000`),
  ...group('metal', '', `modular_fire_escape:30000 modular_chainlink_fence:14000 modular_industrial_pipes_01:30000 modular_airduct_rectangular_01:14000 modular_airduct_circular_01:14000
    overhead_crane:24000 large_iron_gate:14000 Barrel_01:3000 Barrel_02:3000 barrel_03:1500 old_military_crate:4000 street_lamp_01:6000 street_lamp_02:6000 flood_lights:8000
    security_light:3000:512 security_camera_01:3000:512 industrial_wall_lamp:3000:512 exterior_aircon_unit:5000 rollershutter_door:5000 rollershutter_window_01:5000 rollershutter_window_02:5000
    utility_box_01:3000 utility_box_02:3000 power_box_01:3000 portable_generator:9000 outdoor_table_chair_set_01:9000 rusted_wheel_rim_01:2500:512 metal_trash_can:4000
    metal_jerrycan_green:3000:512 propane_tank:3000:512 fire_hydrant:4000:512 water_manhole_cover:1500:512 hand_truck:4000:512 ocean_buoy:6000 metal_office_desk:4000 steel_frame_shelves_01:4000`),
];
// key:polyHavenId:size:metresPerTile[:brightness,saturation,hueShift] grouped by surface
const tex = (surface, text) => text.trim().split(/\s+/).map((s) => { const [key, id, size, metres, grade] = s.split(':'); return { key, id, size: +size, metres: +metres, surface, grade: grade?.split(',').map(Number) }; });
// Sources for the branch cards and bark of the kit's own trees (tools/world/cards.py)
export const CARD_SOURCES = ['fir_sapling', 'pine_sapling_small', 'fir_tree_01', 'pine_tree_01'];
export const TEXTURES = [
  ...tex('grass', `grass:leafy_grass:2048:2:0.8,1.35,8 grass_dry:withered_grass:2048:2 grass_sparse:sparse_grass:2048:2.5 grass_rock:aerial_grass_rock:2048:8`),
  ...tex('dirt', `forest_floor:forrest_ground_01:2048:2.5:0.72,1.0,0 forest_leaves:forest_leaves_02:1024:2 dirt:brown_mud_leaves_01:2048:2.5 mud:brown_mud_03:1024:2.5 dry_ground:dry_ground_01:2048:2.5
    farm_soil:farm_soil:1024:3 tracks:muddy_tracks:1024:3 gravel:gravel_floor:2048:2 gravel_road:gravel_road:1024:3 cracked_earth:mud_cracked_dry_03:1024:2.5`),
  ...tex('rock', `rocky_terrain:rocky_terrain_02:2048:3 pebbles:ganges_river_pebbles:1024:2 rock:rock_face_03:2048:4 rock_dark:dark_rock:1024:4 cliff:cliff_side:2048:6:0.85,0.5,0 quarry:quarry_wall:2048:6
    sandstone:large_sandstone_blocks:1024:3 fort_wall:coral_fort_wall_02:2048:3 stone_wall:old_stone_wall:1024:2.5 cobble:cobblestone_floor_04:1024:2.5 roof_slate:roof_slates_02:1024:2.5`),
  ...tex('snow', `snow:snow_02:2048:3 snow_wind:snow_field_aerial:2048:12 snow_dirty:snow_03:1024:2.5 asphalt_snow:asphalt_snow:1024:3`),
  ...tex('sand', `sand:sand_01:2048:2 sand_ripple:aerial_beach_01:2048:8 sand_gravel:sandy_gravel_02:2048:2.5 red_sand:red_sand:1024:2`),
  ...tex('concrete', `asphalt:asphalt_02:2048:3 asphalt_worn:worn_asphalt:2048:4 concrete:concrete_wall_008:1024:3 concrete_floor:concrete_floor_worn_001:2048:3 concrete_dirty:dirty_concrete:1024:3
    concrete_panels:concrete_panels:1024:3 concrete_pavers:concrete_pavers:1024:2 roof_gravel:tarred_gravel:1024:2 bitumen:bitumen:1024:2 tiles:floor_tiles_06:1024:2`),
  ...tex('brick', `brick_red:red_brick:1024:2 brick_factory:factory_brick:1024:2 brick_white:whitewashed_brick:1024:2 roof_tiles:clay_roof_tiles_02:1024:2.5:0.82,0.72,0 roof_grey:grey_roof_tiles_02:1024:2.5`),
  ...tex('plaster', `plaster_white:white_plaster_02:1024:3 plaster_beige:beige_wall_001:1024:3 plaster_yellow:yellow_plaster:1024:3 plaster_grey:grey_plaster_02:1024:3 plaster_worn:worn_plaster_wall:1024:3 mud_brick:clay_plaster:1024:3`),
  ...tex('metal', `corrugated:corrugated_iron_02:1024:2.5 corrugated_rusty:rusty_corrugated_iron:1024:2.5 metal_painted:rusty_painted_metal:1024:2 metal_rust:rusty_metal_02:1024:2 metal_plate:metal_plate:1024:1.5 metal_blue:blue_metal_plate:1024:2`),
  ...tex('wood', `wood_planks:weathered_planks:1024:2 wood_barn:weathered_brown_planks:1024:2 wood_deck:wood_planks_grey:1024:2 wood_floor:wood_floor_deck:1024:2`),
  ...tex('fabric', `fabric:rough_linen:1024:0.5 burlap:hessian_230:1024:0.4 hay:reed_roof_03:1024:1.5`),
];
// key polyHavenId backgroundWidth
export const SKIES = [
  ['dawn_clear', 'qwantani_dawn_puresky', 8192], ['dusk_city', 'belfast_sunset_puresky', 8192], ['overcast_snow', 'snow_field_puresky', 4096], ['night_clouds', 'qwantani_night_puresky', 8192],
  ['golden_hour', 'qwantani_late_afternoon_puresky', 8192], ['overcast_blue', 'kloppenheim_06_puresky', 8192], ['lake_morning', 'kloofendal_misty_morning_puresky', 8192], ['desert_noon', 'qwantani_noon_puresky', 8192],
  ['partly_cloudy', 'kloofendal_48d_partly_cloudy_puresky', 4096], ['moonrise', 'qwantani_moonrise_puresky', 4096], ['sunset_warm', 'qwantani_sunset_puresky', 4096], ['overcast', 'kloofendal_overcast_puresky', 4096],
].map(([key, id, width]) => ({ key, id, width }));
