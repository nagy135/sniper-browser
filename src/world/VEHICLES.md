# Vehicles, boats and port kit

`src/world/vehicles.ts` and `src/world/port.ts`. Metres, +Y up, origin on the ground in the centre, front towards +Z (rotate `part.object.rotation.y`; `Math.PI` faces north).
Everything returned is a `WorldPart` (`object`, `update`, `dispose`) that `updateWorld` / `disposeWorld` drive. All creators are async.
`ctx.addDynamic(part.object)` for things that move, `ctx.addStatic(part.object)` otherwise. Glass is `breakable`, bodies are `metal`; both levels of detail are handled inside. The first round covers a side
window with cracks and the second knocks it out; a windscreen only collects cracks (`panes.ts`).

## Road vehicles
```ts
const car = await createVehicle({ kind: 'sedan', color: '#1b1d20', dirt: 0.3, headlights: true, seed: 4 });
car.object.position.set(4, 0, -210); car.object.rotation.y = Math.PI / 2; ctx.addDynamic(car.object);
```
`kind`: `sedan suv pickup van box-truck tipper-truck`. Options: `color cargoColor dirt headlights taillights interiorLight spot beams snow wet plate seed`.

| Method | Meaning |
|---|---|
| `drive(metres)` | rolls the wheels by a signed distance; move `object` yourself |
| `steer(radians)` | front wheels, positive = left (+X) |
| `lean(pitch, roll)` | body only; pitch > 0 = nose dive |
| `setLights({ head, tail, brake, indicatorLeft, indicatorRight, interior })` | 0–1 each, omitted ones keep their value |
| `setDoor(0–1, 'left' \| 'right')` | front doors; left (+X) is the driver |
| `doorSpot('left')` | local point where a person stands to get in: `car.object.localToWorld(car.doorSpot())` |
| `settle(ground)` | sets height, pitch and roll so that all wheels touch `ground(x, z)`; call after changing x, z or heading (keep the heading yourself and set `object.rotation.set(0, yaw, 0)` first) |
| `size` | overall width, height, length |

Driving along a path, per frame: `object.position.addScaledVector(forward, v * dt); drive(v * dt); steer(curvature * 2.7); lean(-accel * 0.004, latAccel * 0.006)`.
At night use `beams: 0.3–1` for visible shafts in rain or mist and `spot: true` on at most two vehicles (each is a real light).

### Draw calls
Every vehicle is batched when its model loads; the API has no switches for it.

| State | Draws (without lamp glows) |
|---|---|
| parked, or never driven | 3: opaque, glass, plates |
| after the first non-zero `drive`, `steer` or `lean` | 7: + 4 wheels |
| while a door is open (`setDoor` > 0) | up to 11: + 2 doors with their glass; back to 7 or 3 when shut |
| far version | 1 |
| shadow maps | 1 simplified caster per map, + 1 per open door part |

Each visible lamp halo adds one draw, `beams` two. The far version takes over below 220 px (1080p) for the naked eye and 130 px through a scope.
Colours, dirt and lamps are table entries in one shader (`FINISHES`), looked up by the vertex attribute `kit`. Vehicles with the same colour, cargo colour, dirt, snow, wet and lamps share a material; changing lamps later gives that vehicle its own.
Bullets hit separate invisible parts (`body`, `glass`, `door-left`, `wheel_FL` …) that follow doors and wheels, so hits are the same in every state. Boats are 2 draws plus wake and glows.

## Boats (waterline at y = 0, bow +Z)
```ts
const launch = await createLaunch({ color: '#e6e6e0', trim: '#1f3347', lights: false });
launch.object.position.set(-60, 0, -380); launch.object.rotation.y = -Math.PI / 2; launch.setSpeed(7); ctx.addDynamic(launch.object);
launch.deckPoint('helm', v);   // world position for a standing actor, call every frame because the boat bobs ('helm' | 'stern')
const dinghy = await createBoat('rowboat', { color: '#50685f' });   const yacht = await createBoat('yacht');
```
`setSpeed(m/s)` drives wake, bow wave and trim. `setLights(0–1)` navigation and cabin lights. Move `object` yourself; y must be the water level.

## Port
```ts
const box = await createContainer({ length: 40, color: '#7a2f22', rust: 0.4, open: 0, code: 'NVRU 482 113 5' });      // hero container, doors at +Z
box.setOpen(0.9);                                                                                                  // doors 0–1
const yard = await createContainerStack({ rows: 6, bays: 4, tiers: [1, 5], length: 40, gap: 0.45, bayGap: 1.2, rust: 0.35, fill: 0.9, seed: 3 }); // instanced; rows along X, bays along Z
const some = await createContainerStack({ items: [{ x: 0, y: 0, z: 0, yaw: 0, length: 20, color: '#2d4c63' }] });        // or explicit places, y = metres
yard.heightAt(x, z);                                                                                               // local top height at a local x,z
const crane = await createGantryCrane({ height: 52, outreach: 46, backreach: 14, color: '#2f5673', lights: true, boomUp: 0, seed: 1 }); // outreach towards +Z (the ship)
crane.setTrolley(12); crane.setHoist(18); crane.setGantry(3);     // trolley metres from the waterside leg (+Z), spreader height above ground, metres along the rail (X)
crane.setLoad('#7a2f22');                                         // container under the spreader, null = empty
const stacker = await createReachStacker({ color: '#c8871d', load: '#2d4c63', lights: true }); stacker.setBoom(0.5, 0.4); stacker.drive(1); stacker.steer(0.2);
const lift = await createForklift({ color: '#c8871d' }); lift.setForks(1.2); lift.drive(1);
const mast = await createFloodMast({ height: 28, heads: 6, on: 1, spot: true, cone: 0.5, aim: [0, -10] });              // local x,z where the light pool lies
await createBollards({ points: [[0, 0], [12, 0]], type: 'mooring' });                                                // 'mooring' | 'post'
const ship = await createShipHull({ length: 180, beam: 30, freeboard: 11, color: '#1f2c38', deckLoad: 3, lights: true });   // long side along X, quay side faces -Z, waterline y = 0
await createQuayEdge({ length: 200, drop: 3 });                                                                      // coping, fenders, ladders, crane rail; water on +Z
```
All lights accept `setLights(0–1)` on the part. Glows and cones are additive and cheap; `spot: true` is a real SpotLight (no shadow unless `shadow: true`), use up to about four per view.

## Gallery and rebuild
`/dev-vehicles.html?kind=sedan|suv|pickup|van|box-truck|tipper-truck|launch|rowboat|yacht|container|stack|crane|stacker|forklift|mast|ship|yard&night=1&door=1&yaw=35&dist=7&h=1.5&fov=35`
Models: `sh tools/vehicles/build.sh [kind …]` (Blender 5.2, about 30 s for all). Shape parameters: `tools/vehicles/build.py` (cars, van), `trucks.py`, `boats.py`.
Check in a real mission: `node tools/vehicles/mission-check.mjs m01 [skipSeconds] [max]` writes `shots/vm-m01-*.png` and prints the gap between every wheel and the ground.
