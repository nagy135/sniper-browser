// Identification photos, lit consistently on the actor bench using each mission's wardrobe.
// With npm run dev running: node tools/portraits.mjs [m01 m02 …]
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { ANGLE, takeSlot } from './slot.mjs';

const wardrobe = {
  m01: ['suit-charcoal', 'sunglasses'],
  m02: ['waistcoat-bald', 'sunglasses'],
  m03: ['man-jacket', 'beanie-black,scarf-#c32e27', '#7f858b'],
  m04: ['suit-charcoal', 'hardhat-white', '#767a86'],
  m05: ['farmer-vest', 'scarf-#7a1f22', '#8a9ab8'],
  m06: ['business-woman-burgundy'],
  m07: ['elder-blazer'],
  m08: ['elder-blazer', 'hat-#e6dcc4', '#6a6467'],
};
const ids = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(wardrobe);
await takeSlot();
const browser = await chromium.launch({ channel: 'chrome', args: [ANGLE, '--enable-gpu', '--mute-audio'] });
try {
  const page = await browser.newPage({ viewport: { width: 720, height: 900 } });
  await page.addInitScript(() => {
    let seed = 78;
    Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  });
  for (const id of ids) {
    const [only, acc = '', tint = ''] = wardrobe[id];
    const query = new URLSearchParams({ only, acc, tint, clip: 'idle-breathe', prop: 'none', still: '', noui: '' });
    await page.goto('http://localhost:5199/dev-actors.html?' + query);
    await page.waitForFunction('window.__ready');
    const photo = await page.evaluate(async (id) => {
      const { CanvasTexture, SRGBColorSpace } = await import('/node_modules/three/build/three.module.js');
      const { camera, system, scene, renderer, cam } = window.dev;
      const actor = system.all()[0];
      const head = actor.zonePosition('head', camera.position.clone());
      const hat = ['m03', 'm04', 'm08'].includes(id);
      const side = ['m01', 'm03', 'm05', 'm08'].includes(id) ? -1 : 1;
      const y = head.y - 0.1 + (hat ? 0.018 : 0);
      cam(head.x + side * 0.47, head.y + 0.025, head.z + 1.65, head.x, y, head.z, hat ? 21 : 18);
      // A continuous backdrop removes the actor bench floor and measurement grid.
      for (const o of scene.children) if (o.isMesh || o.isLine) o.visible = false;
      const paper = document.createElement('canvas');
      paper.width = 720;
      paper.height = 900;
      const c = paper.getContext('2d');
      const light = c.createRadialGradient(330, 350, 60, 320, 400, 570);
      light.addColorStop(0, '#9ba9a5');
      light.addColorStop(1, '#465250');
      c.fillStyle = light;
      c.fillRect(0, 0, paper.width, paper.height);
      const backdrop = new CanvasTexture(paper);
      backdrop.colorSpace = SRGBColorSpace;
      scene.background = backdrop;
      const key = scene.children.find((o) => o.isDirectionalLight);
      key.position.set(-4, 5, 6);
      key.intensity = 4;
      scene.environmentIntensity = 0.35;
      renderer.toneMappingExposure = 1.08;
      const rim = key.clone();
      rim.castShadow = false;
      rim.position.set(1, 2, -3);
      rim.intensity = 2.8;
      scene.add(rim);
      renderer.render(scene, camera);
      return renderer.domElement.toDataURL();
    }, id);
    const file = 'public/assets/ui/portrait-' + id + '.webp';
    await sharp(Buffer.from(photo.split(',')[1], 'base64')).resize(360).webp({ quality: 87 }).toFile(file);
    console.log(file);
  }
} finally {
  await browser.close();
}
