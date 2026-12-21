import * as THREE from 'three';
import { getTerrainHeight } from './terrain';

/**
 * Articulated side awning (車邊帳) mounted along the upper right (+X, sliding-door)
 * roofline of the retro sage-green campervan.
 * Smoothly unrolls a striped canvas canopy, extends side rafters, plants two
 * telescoping support legs onto the terrain, and glows with warm fairy lights at night.
 */
export class SideAwningSystem {
  public extended = false;
  public progress = 0; // 0 = rolled up in casing, 1 = fully deployed

  private vanRoot: THREE.Group;
  private awningRoot = new THREE.Group();

  // Mounting anchor in van-local space (matches RolledAwning in campervan.glb)
  private readonly mountX = 0.99;
  private readonly mountY = 2.26;
  private readonly mountZ = 0.65;
  private readonly awningLength = 2.66;
  private readonly maxExtension = 2.52;
  private readonly dropY = 0.24; // Gentle outward slope for rain runoff

  private canopyPivot = new THREE.Group();
  private canopyMesh: THREE.Mesh;
  private leadBarGroup = new THREE.Group();
  private valanceMesh: THREE.Mesh;
  private rafterFront: THREE.Mesh;
  private rafterRear: THREE.Mesh;
  private legPivotFront = new THREE.Group();
  private legPivotRear = new THREE.Group();
  private legPoleFront: THREE.Mesh;
  private legPoleRear: THREE.Mesh;
  private footFront: THREE.Mesh;
  private footRear: THREE.Mesh;

  // Under-awning cozy string lights
  private fairyBulbs: THREE.Mesh[] = [];
  private fairyMat: THREE.MeshStandardMaterial;
  private underLight: THREE.PointLight;
  private lightColor = new THREE.Color('#ffdca0');
  private lightBrightness = 0.85;
  private lightEnabled = true;

  private tmpWorld = new THREE.Vector3();

  constructor(vanRoot: THREE.Group, vanBaseModel: THREE.Group) {
    this.vanRoot = vanRoot;

    // Hide static RolledAwning mesh in campervan.glb so our articulated casing takes its place cleanly
    vanBaseModel.traverse((obj) => {
      if (obj.name === 'RolledAwning') {
        obj.visible = false;
      }
    });

    this.awningRoot.position.set(this.mountX, this.mountY, this.mountZ);
    vanRoot.add(this.awningRoot);

    const casingMat = new THREE.MeshStandardMaterial({
      color: '#d8d4ca',
      roughness: 0.36,
      metalness: 0.55,
    });
    const darkMetalMat = new THREE.MeshStandardMaterial({
      color: '#2b2e30',
      roughness: 0.42,
      metalness: 0.72,
    });
    const poleMat = new THREE.MeshStandardMaterial({
      color: '#bfc4c8',
      roughness: 0.32,
      metalness: 0.78,
    });

    // 1. Sleek aluminum awning casing bolted along the upper right roofline
    const casingGeo = new THREE.BoxGeometry(0.11, 0.12, this.awningLength);
    const casing = new THREE.Mesh(casingGeo, casingMat);
    casing.castShadow = true;
    casing.receiveShadow = true;
    this.awningRoot.add(casing);

    // End caps & mounting brackets
    const capGeo = new THREE.BoxGeometry(0.125, 0.132, 0.05);
    const capF = new THREE.Mesh(capGeo, darkMetalMat);
    capF.position.set(0, 0, -this.awningLength * 0.5);
    const capR = new THREE.Mesh(capGeo, darkMetalMat);
    capR.position.set(0, 0, this.awningLength * 0.5);
    this.awningRoot.add(capF, capR);

    for (const bz of [-1.05, 0, 1.05]) {
      const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, 0.08), darkMetalMat);
      bracket.position.set(-0.06, -0.04, bz);
      this.awningRoot.add(bracket);
    }

    // 2. Striped retro camping canvas texture
    const canvasTex = this.createAwningStripeTexture();
    const canopyMat = new THREE.MeshStandardMaterial({
      map: canvasTex,
      roughness: 0.78,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });

    // Canopy plane pivoted at the casing edge (X = 0.04), extending along +X
    this.canopyPivot.position.set(0.04, 0.01, 0);
    // Tilt downward slightly for natural rain-shedding pitch
    const slopeAngle = Math.atan2(this.dropY, this.maxExtension);
    this.canopyPivot.rotation.z = -slopeAngle;
    this.awningRoot.add(this.canopyPivot);

    const canopyLen = Math.hypot(this.maxExtension, this.dropY);
    const canopyGeo = new THREE.PlaneGeometry(canopyLen, this.awningLength - 0.10);
    canopyGeo.rotateX(-Math.PI / 2);
    // Shift geometry so X=0 is attached to the casing and X=+canopyLen is outer edge
    canopyGeo.translate(canopyLen * 0.5, 0, 0);
    this.canopyMesh = new THREE.Mesh(canopyGeo, canopyMat);
    this.canopyMesh.castShadow = true;
    this.canopyMesh.receiveShadow = true;
    this.canopyMesh.scale.x = 0.001;
    this.canopyMesh.visible = false;
    this.canopyPivot.add(this.canopyMesh);

    // 3. Telescoping side rafters (front & rear)
    const rafterGeo = new THREE.CylinderGeometry(0.014, 0.014, canopyLen, 8);
    rafterGeo.rotateZ(-Math.PI / 2);
    rafterGeo.translate(canopyLen * 0.5, -0.02, 0);
    this.rafterFront = new THREE.Mesh(rafterGeo, poleMat);
    this.rafterFront.position.set(0, 0, -(this.awningLength * 0.5 - 0.08));
    this.rafterFront.castShadow = true;
    this.rafterFront.visible = false;

    this.rafterRear = new THREE.Mesh(rafterGeo, poleMat);
    this.rafterRear.position.set(0, 0, this.awningLength * 0.5 - 0.08);
    this.rafterRear.castShadow = true;
    this.rafterRear.visible = false;
    this.canopyPivot.add(this.rafterFront, this.rafterRear);

    // 4. Outer aluminum lead bar & hanging decorative valance
    this.leadBarGroup.position.set(0.055, 0, 0);
    this.awningRoot.add(this.leadBarGroup);

    const leadBar = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.075, this.awningLength - 0.02), casingMat);
    leadBar.castShadow = true;
    this.leadBarGroup.add(leadBar);

    const valanceGeo = new THREE.PlaneGeometry(this.awningLength - 0.10, 0.17);
    valanceGeo.rotateY(Math.PI / 2);
    valanceGeo.translate(0.02, -0.09, 0);
    this.valanceMesh = new THREE.Mesh(valanceGeo, canopyMat);
    this.valanceMesh.castShadow = true;
    this.valanceMesh.visible = false;
    this.leadBarGroup.add(this.valanceMesh);

    // 5. Two telescoping vertical support legs mounted at ends of lead bar
    const makeLeg = (zOffset: number): { pivot: THREE.Group; pole: THREE.Mesh; foot: THREE.Mesh } => {
      const pivot = new THREE.Group();
      pivot.position.set(0, -0.02, zOffset);
      this.leadBarGroup.add(pivot);

      const poleGeo = new THREE.CylinderGeometry(0.016, 0.014, 1.0, 10);
      // Unit cylinder extending downward from 0 to -1
      poleGeo.translate(0, -0.5, 0);
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.castShadow = true;
      pivot.add(pole);

      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.024, 10), darkMetalMat);
      foot.position.set(0, -1.0, 0);
      foot.receiveShadow = true;
      pivot.add(foot);

      pivot.visible = false;
      return { pivot, pole, foot };
    };

    const legF = makeLeg(-(this.awningLength * 0.5 - 0.10));
    this.legPivotFront = legF.pivot;
    this.legPoleFront = legF.pole;
    this.footFront = legF.foot;

    const legR = makeLeg(this.awningLength * 0.5 - 0.10);
    this.legPivotRear = legR.pivot;
    this.legPoleRear = legR.pole;
    this.footRear = legR.foot;

    // 6. Warm under-awning fairy string lights (glow softly at twilight & night)
    this.fairyMat = new THREE.MeshStandardMaterial({
      color: '#fff4d2',
      emissive: '#ffbe62',
      emissiveIntensity: 0,
      roughness: 0.2,
    });
    const bulbGeo = new THREE.SphereGeometry(0.028, 8, 8);
    const bulbCount = 9;
    for (let i = 0; i < bulbCount; i++) {
      const t = i / (bulbCount - 1);
      const bz = (t - 0.5) * (this.awningLength - 0.34);
      const sag = Math.sin(t * Math.PI) * 0.05;
      const bulb = new THREE.Mesh(bulbGeo, this.fairyMat);
      bulb.position.set(-0.04, -0.07 - sag, bz);
      bulb.visible = false;
      this.leadBarGroup.add(bulb);
      this.fairyBulbs.push(bulb);
    }

    this.underLight = new THREE.PointLight('#ffca7a', 0, 9.5, 1.6);
    this.underLight.position.set(this.maxExtension * 0.55, -0.35, 0);
    this.awningRoot.add(this.underLight);
  }

  private createAwningStripeTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d');
    if (ctx) {
      // Warm woven canvas base
      ctx.fillStyle = '#efe6d2';
      ctx.fillRect(0, 0, 512, 512);

      // Retro sage-green & warm sand camping stripes running outward
      const stripes = 8;
      const bandH = 512 / stripes;
      for (let i = 0; i < stripes; i++) {
        const y = i * bandH;
        if (i % 2 === 0) {
          ctx.fillStyle = '#4e7762'; // Cohesive sage green matching campervan
          ctx.fillRect(0, y, 512, bandH * 0.62);
          ctx.fillStyle = '#c88b4b'; // Subtle warm ochre pinstripe
          ctx.fillRect(0, y + bandH * 0.62, 512, bandH * 0.08);
        }
      }

      // Subtle canvas weave grain
      ctx.fillStyle = 'rgba(40, 32, 22, 0.045)';
      for (let x = 0; x < 512; x += 6) {
        ctx.fillRect(x, 0, 2, 512);
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 2;
    return tex;
  }

  public toggle(): boolean {
    this.extended = !this.extended;
    return this.extended;
  }

  public setExtended(state: boolean): void {
    this.extended = state;
  }

  public isDeployed(): boolean {
    return this.extended || this.progress > 0.12;
  }

  /**
   * Returns world-space center of the shaded awning patio beside the campervan's right side.
   */
  public getPatioCenterWorld(): THREE.Vector3 {
    this.vanRoot.updateMatrixWorld(true);
    return new THREE.Vector3(this.mountX + 1.55, 0, this.mountZ).applyMatrix4(this.vanRoot.matrixWorld);
  }

  public distanceToAwningSide(px: number, pz: number): number {
    const center = this.getPatioCenterWorld();
    return Math.hypot(px - center.x, pz - center.z);
  }

  public setLightStyle(hexColor: string, brightness: number, on: boolean): void {
    this.lightColor.set(hexColor);
    this.lightBrightness = THREE.MathUtils.clamp(brightness, 0.05, 1.0);
    this.lightEnabled = on;
  }

  public update(dt: number, elapsed: number, nightFactor: number): void {
    const target = this.extended ? 1 : 0;
    const speed = 0.85;
    if (this.progress < target) {
      this.progress = Math.min(target, this.progress + dt * speed);
    } else if (this.progress > target) {
      this.progress = Math.max(target, this.progress - dt * speed);
    }

    // Smooth ease-in-out curve
    const p = this.progress * this.progress * (3 - 2 * this.progress);
    const active = p > 0.01;

    // 1. Extend canopy canvas & rafters
    this.canopyMesh.visible = active;
    this.rafterFront.visible = active;
    this.rafterRear.visible = active;
    if (active) {
      const sX = Math.max(0.01, p);
      this.canopyMesh.scale.set(sX, 1, 1);
      this.rafterFront.scale.set(sX, 1, 1);
      this.rafterRear.scale.set(sX, 1, 1);
    }

    // 2. Move outer lead bar along sloped trajectory
    const extX = 0.055 + p * this.maxExtension;
    const extY = -p * this.dropY;
    this.leadBarGroup.position.set(extX, extY, 0);

    // 3. Hanging valance with subtle sea-breeze flutter
    this.valanceMesh.visible = p > 0.12;
    if (this.valanceMesh.visible) {
      this.valanceMesh.scale.y = Math.min(1, (p - 0.12) / 0.35);
      this.valanceMesh.rotation.z = Math.sin(elapsed * 2.3) * 0.045;
    }

    // 4. Support legs unfold and plant cleanly onto terrain height
    const legAlpha = THREE.MathUtils.clamp((p - 0.25) / 0.75, 0, 1);
    const showLegs = legAlpha > 0.02;
    this.legPivotFront.visible = showLegs;
    this.legPivotRear.visible = showLegs;

    if (showLegs) {
      // Swing legs down from tucked position (-PI/2) to vertical (0)
      const swing = (1 - Math.min(1, legAlpha * 1.6)) * (Math.PI * 0.48);
      this.legPivotFront.rotation.x = swing;
      this.legPivotRear.rotation.x = -swing;

      this.vanRoot.updateMatrixWorld(true);
      const updateLegLength = (pivot: THREE.Group, pole: THREE.Mesh, foot: THREE.Mesh) => {
        pivot.getWorldPosition(this.tmpWorld);
        const groundY = getTerrainHeight(this.tmpWorld.x, this.tmpWorld.z);
        const fullHeight = THREE.MathUtils.clamp(this.tmpWorld.y - groundY, 1.0, 2.75);
        const curLen = Math.max(0.35, fullHeight * legAlpha);
        pole.scale.set(1, curLen, 1);
        foot.position.y = -curLen + 0.012;
      };

      updateLegLength(this.legPivotFront, this.legPoleFront, this.footFront);
      updateLegLength(this.legPivotRear, this.legPoleRear, this.footRear);
    }

    // 5. Cozy under-awning fairy lights synced with campervan light color & brightness
    const showLights = p > 0.6;
    const glowFactor = showLights ? Math.max(0.08, nightFactor) : 0;
    const brightScale = this.lightEnabled ? 0.25 + this.lightBrightness * 0.95 : 0;
    for (let i = 0; i < this.fairyBulbs.length; i++) {
      this.fairyBulbs[i].visible = showLights;
    }
    this.fairyMat.emissive.copy(this.lightColor);
    this.fairyMat.emissiveIntensity = showLights && this.lightEnabled
      ? (0.35 + nightFactor * 2.4) * brightScale
      : 0.04;
    this.underLight.color.copy(this.lightColor);
    this.underLight.intensity = showLights && this.lightEnabled && nightFactor > 0.14
      ? (8.5 + Math.sin(elapsed * 3.1) * 0.5) * glowFactor * brightScale * Math.min(1, (p - 0.6) / 0.4)
      : 0;
  }
}
