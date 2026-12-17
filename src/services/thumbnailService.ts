import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  cloneGltfScene,
  loadGltfWithCache,
  releaseCacheOwner,
} from './assetCache';

const THUMB_WIDTH = 256;
const THUMB_HEIGHT = 192;

interface QueueTask {
  url: string;
  resolve: (dataUrl: string) => void;
  reject: (err: unknown) => void;
}

class ThumbnailGenerator {
  private cache = new Map<string, string>();
  private pending = new Map<string, Promise<string>>();
  private queue: QueueTask[] = [];
  private running = false;
  private pauseHolders = new Set<string>();
  private renderSeq = 0;

  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private envTexture: THREE.Texture | null = null;

  private ensureContext(): void {
    if (this.renderer) return;

    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    let isSoftware = !gl;
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      isSoftware = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(
        gpu,
      );
    }

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftware,
      alpha: false,
      powerPreference: 'high-performance',
    });
    renderer.setSize(THUMB_WIDTH, THUMB_HEIGHT, false);
    renderer.setPixelRatio(1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;

    renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.envTexture?.dispose();
      this.envTexture = null;
      this.renderer = null;
      this.scene = null;
      this.camera = null;
    });

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1f2b37);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    const envTarget = pmrem.fromScene(room, 0.04);
    scene.environment = envTarget.texture;
    this.envTexture = envTarget.texture;
    room.dispose();
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0xeef6ff, 0x3b4436, 0.85);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff5e4, 1.65);
    key.position.set(4, 6.5, 4);
    scene.add(key);

    const fill = new THREE.DirectionalLight(0xc2daff, 0.55);
    fill.position.set(-4, 3, 2);
    scene.add(fill);

    const groundGeo = new THREE.CircleGeometry(6, 32);
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x33414f,
      roughness: 0.92,
      metalness: 0.0,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 0;
    scene.add(ground);

    const camera = new THREE.PerspectiveCamera(
      40,
      THUMB_WIDTH / THUMB_HEIGHT,
      0.05,
      80,
    );

    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
  }

  public getCached(url: string): string | undefined {
    return this.cache.get(url);
  }

  public isPaused(): boolean {
    return this.pauseHolders.size > 0;
  }

  public pause(holderId = 'default'): void {
    this.pauseHolders.add(holderId);
    if (holderId === 'world-view' && !this.running) {
      // Free offscreen GL context & PMREM buffers while the 3D world runs (cached data URLs stay in memory)
      this.dispose();
    }
  }

  public resume(holderId = 'default'): void {
    this.pauseHolders.delete(holderId);
    if (!this.isPaused()) {
      this.drain();
    }
  }

  public setPaused(paused: boolean, holderId = 'default'): void {
    if (paused) {
      this.pause(holderId);
    } else {
      this.resume(holderId);
    }
  }

  public requestThumbnail(url: string): Promise<string> {
    const cached = this.cache.get(url);
    if (cached) return Promise.resolve(cached);

    const inflight = this.pending.get(url);
    if (inflight) return inflight;

    const promise = new Promise<string>((resolve, reject) => {
      this.queue.push({ url, resolve, reject });
      this.drain();
    }).finally(() => {
      this.pending.delete(url);
    });

    this.pending.set(url, promise);
    return promise;
  }

  public cancelQueued(url: string): void {
    const idx = this.queue.findIndex((t) => t.url === url);
    if (idx !== -1) {
      const [removed] = this.queue.splice(idx, 1);
      removed.reject(new Error('Cancelled offscreen thumbnail request'));
      this.pending.delete(url);
    }
  }

  private async drain(): Promise<void> {
    if (this.running || this.isPaused()) return;
    const task = this.queue.shift();
    if (!task) return;

    this.running = true;
    try {
      const result = await this.renderOne(task.url);
      if (result === null) {
        this.queue.unshift(task);
        return;
      }
      this.cache.set(task.url, result);
      task.resolve(result);
    } catch (err) {
      task.reject(err);
    } finally {
      this.running = false;
      if (this.pauseHolders.has('world-view')) {
        this.dispose();
      } else if (this.queue.length > 0 && !this.isPaused()) {
        window.setTimeout(() => this.drain(), 16);
      }
    }
  }

  private async renderOne(url: string): Promise<string | null> {
    const ownerId = `thumbnail-render-${++this.renderSeq}`;
    try {
      const { entry } = await loadGltfWithCache(url, undefined, { ownerId });
      if (this.isPaused()) {
        return null;
      }
      this.ensureContext();

      const renderer = this.renderer!;
      const scene = this.scene!;
      const camera = this.camera!;

      const clone = cloneGltfScene(entry.gltf);
      const box = new THREE.Box3().setFromObject(clone);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());

      clone.position.set(-center.x, -box.min.y, -center.z);
      scene.add(clone);

      const maxDim = Math.max(size.x, size.y, size.z, 0.25);
      const fovRad = (camera.fov * Math.PI) / 180;
      const dist = (maxDim / (2 * Math.tan(fovRad / 2))) * 1.48;
      const targetY = size.y * 0.48;

      camera.position.set(dist * 0.72, targetY + dist * 0.4, dist * 0.84);
      camera.lookAt(0, targetY, 0);
      camera.updateMatrixWorld();

      renderer.render(scene, camera);
      const dataUrl = renderer.domElement.toDataURL('image/webp', 0.85);

      scene.remove(clone);
      return dataUrl;
    } finally {
      releaseCacheOwner(ownerId);
    }
  }

  public dispose(): void {
    this.envTexture?.dispose();
    this.envTexture = null;
    this.renderer?.dispose();
    this.renderer = null;
    this.scene = null;
    this.camera = null;
  }
}

export const thumbnailService = new ThumbnailGenerator();
