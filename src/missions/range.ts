/** Development firing range, not listed in the menu. `/?mission=range` */
import * as THREE from 'three';
import type { MissionDef } from '../core/types';

export const range: MissionDef = {
  id: 'range', index: 0, codename: 'Range', location: 'Test range', localTime: '09:00', rangeLabel: '100–1000 m', weatherLabel: 'Clear', pitch: '', twist: '',
  brief: { situation: [], target: { name: 'Plate', description: '', tells: [] }, intel: [], objectives: ['Hit the target'], hints: [] },
  env: {
    hdri: 'partly_cloudy', hdriRotationDeg: 0, environmentIntensity: 0.6, backgroundIntensity: 1, sun: { azimuthDeg: 120, elevationDeg: 38, color: '#fff0dc', intensity: 3.6 },
    fog: { color: '#aebccb', sunColor: '#ffe6c4', density: 0.00035, heightFalloff: 0.01, baseHeight: 0, skyBlend: 0.7 }, exposure: 0.9,
    grade: { contrast: 1, saturation: 1, temperature: 0.05, shadowsTint: '#808080', highlightsTint: '#808080', vignette: 0.3, grain: 0.3 },
    bloom: { strength: 0.35, threshold: 1.1, radius: 0.7 }, mirage: 0.2, weather: {}, air: { temperatureC: 15, pressureHpa: 1013, humidity: 0.4 },
  },
  wind: { bearingDeg: 90, speed: 3, gust: 2, gustPeriod: 9 },
  aim: [],
  shooter: { position: [0, 0, 0], yawDeg: 0, stance: 'prone', area: [[-4, -4], [4, -4], [4, 4], [-4, 4]], zeroRange: 100, magazine: 5, reserve: 10, minMagnification: 5, maxMagnification: 25 },
  async build(ctx) {
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#6c6a4c', roughness: 1 }));
    ground.receiveShadow = true;
    ground.userData.surface = 'dirt';
    ctx.addStatic(ground);
    for (let d = 100; d <= 1000; d += 100) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(4, 2.2, 0.3), new THREE.MeshStandardMaterial({ color: '#9b948a', roughness: 0.9 }));
      wall.position.set(d * (d / 100 - 5) * 0.03, 1.1, -d - 2);
      wall.castShadow = wall.receiveShadow = true;
      ctx.addStatic(wall);
      await ctx.actors.spawn({ id: `p${d}`, model: d === 400 ? 'suit-navy' : 'guard-tactical', role: d === 400 ? 'target' : 'guard', position: [d * (d / 100 - 5) * 0.03, 0, -d], face: 180, script: [{ do: 'play', clip: 'idle-1', seconds: 10 }] });
    }
    return { targetId: 'p400', update() {} };
  },
};
