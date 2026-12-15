import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createVrmSession, type VrmSession, type VrmSessionRuntime } from './vrm-session';

const h = vi.hoisted(() => ({
  loadAsync: vi.fn(),
  loadMotionPool: vi.fn(),
  loadRotationConfig: vi.fn(),
  deepDispose: vi.fn(),
  removeProbe: vi.fn(),
  installProbe: vi.fn(() => ({})),
  controllers: [] as Array<Record<string, ReturnType<typeof vi.fn>>>,
  scene: { add: vi.fn(), remove: vi.fn() },
  fit: { reset: vi.fn(), refit: vi.fn(), resize: vi.fn(), dispose: vi.fn() },
  disposeScene: vi.fn(),
}));

vi.mock('three/examples/jsm/loaders/GLTFLoader.js', () => ({
  GLTFLoader: class {
    loadAsync = h.loadAsync;
    register() {}
  },
}));
vi.mock('@pixiv/three-vrm', () => ({
  VRMLoaderPlugin: class {},
  VRMUtils: {
    deepDispose: h.deepDispose,
    removeUnnecessaryVertices: vi.fn(),
    combineSkeletons: vi.fn(),
    removeUnnecessaryJoints: vi.fn(),
    rotateVRM0: vi.fn(),
  },
}));
vi.mock('@pixiv/three-vrm-animation', () => ({ VRMAnimationLoaderPlugin: class {} }));
vi.mock('@/lib/api/client', () => ({ getManagedToken: () => null }));
vi.mock('../vrm-motion-loader', () => ({
  loadMotionPool: h.loadMotionPool,
  loadRotationConfig: h.loadRotationConfig,
}));
vi.mock('../vrm-fit', () => ({ createCanvasFit: () => h.fit }));
vi.mock('../../performance/pointer-gaze', () => ({ attachGazePointer: () => vi.fn() }));
vi.mock('../vrm-texture-budget', () => ({ capVrmTextures: () => ({ capped: 0, total: 0 }) }));
vi.mock('../vrm-debug', () => ({
  installVrmDebugProbe: h.installProbe,
  removeVrmDebugProbe: h.removeProbe,
}));
vi.mock('../props/scene/behavior-scene', () => ({ BehaviorSceneBinding: class {} }));
vi.mock('../vrm-controller', () => ({
  VrmController: class {
    constructor() {
      const controller = {
        dispose: vi.fn(),
        setSleeping: vi.fn(), setFaceAway: vi.fn(), setStageFacing: vi.fn(),
        setExpression: vi.fn(), setChibi: vi.fn(), setScriptBusy: vi.fn(),
        setStageStance: vi.fn(),
      };
      h.controllers.push(controller);
      return controller;
    }
  },
}));
vi.mock('./vrm-session-scene', () => ({
  createVrmSceneRig: () => ({
    scene: h.scene,
    camera: {},
    renderer: { info: { memory: { geometries: 0, textures: 0 }, programs: [] } },
    lighting: { setRig: vi.fn(), dispose: vi.fn() },
    outfit: { apply: vi.fn(), set: vi.fn(), dispose: vi.fn() },
    dispose: h.disposeScene,
  }),
}));

interface GltfFixture {
  scene: { id: string; traverse: (fn: (object: unknown) => void) => void };
  userData: { vrm: { scene: unknown; meta: { metaVersion: '0' | '1' } } };
  animations: [];
}

function gltf(id: string): GltfFixture {
  const scene = { id, traverse: vi.fn() };
  return { scene, userData: { vrm: { scene, meta: { metaVersion: '1' } } }, animations: [] };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const sessions: VrmSession[] = [];
function makeSession() {
  const onController = vi.fn();
  const onReady = vi.fn();
  const onError = vi.fn();
  const runtime = { builtinIdleOnly: false } as VrmSessionRuntime;
  const session = createVrmSession({
    host: {} as HTMLElement,
    getPetSize: () => 'md',
    getRuntime: () => runtime,
    onController,
    onReady,
    onError,
    onModelRect: vi.fn(),
  });
  sessions.push(session);
  return { session, onController, onReady, onError };
}

beforeEach(() => {
  h.controllers.length = 0;
  h.loadRotationConfig.mockResolvedValue({ enabled: false, seconds: 30 });
  h.loadMotionPool.mockResolvedValue([]);
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
});

afterEach(() => {
  for (const session of sessions.splice(0)) session.dispose();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('createVrmSession 加载代际', () => {
  it('新模型先提交后，旧 gltf 晚到只释放自己，不释放新 controller', async () => {
    const first = deferred<GltfFixture>();
    const second = deferred<GltfFixture>();
    h.loadAsync.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
    const { session, onController } = makeSession();
    const oldGltf = gltf('old');
    const newGltf = gltf('new');
    const oldLoad = session.loadModel('old');
    const newLoad = session.loadModel('new');

    second.resolve(newGltf);
    await newLoad;
    expect(onController).toHaveBeenCalledTimes(1);
    const current = h.controllers[0]!;
    first.resolve(oldGltf);
    await oldLoad;

    expect(h.deepDispose).toHaveBeenCalledWith(oldGltf.scene);
    expect(h.scene.add).toHaveBeenCalledTimes(1);
    expect(current.dispose).not.toHaveBeenCalled();
    expect(onController).toHaveBeenCalledTimes(1);
    expect(h.controllers).toHaveLength(1);
  });

  it('卸载后加载才完成：旧 gltf 被清理，不创建 controller、不发 ready', async () => {
    const pending = deferred<GltfFixture>();
    h.loadAsync.mockReturnValueOnce(pending.promise);
    const { session, onReady } = makeSession();
    const load = session.loadModel('old');
    session.dispose();
    const asset = gltf('old');
    pending.resolve(asset);
    await load;

    expect(h.deepDispose).toHaveBeenCalledWith(asset.scene);
    expect(h.controllers).toHaveLength(0);
    expect(onReady).not.toHaveBeenCalledWith(true);
    expect(h.scene.add).not.toHaveBeenCalled();
  });

  it('动作池阶段旧加载晚到：不得提交旧模型或释放已就绪的新模型', async () => {
    const oldPool = deferred<[]>();
    h.loadAsync.mockResolvedValueOnce(gltf('old')).mockResolvedValueOnce(gltf('new'));
    h.loadMotionPool.mockImplementation((_loader, vrm: { scene: { id: string } }) =>
      vrm.scene.id === 'old' ? oldPool.promise : Promise.resolve([]));
    const { session } = makeSession();
    const oldLoad = session.loadModel('old');
    await vi.waitFor(() => expect(h.loadMotionPool).toHaveBeenCalledTimes(1));
    const newLoad = session.loadModel('new');
    await newLoad;
    const current = h.controllers[0]!;

    oldPool.resolve([]);
    await oldLoad;
    expect(h.controllers).toHaveLength(1);
    expect(current.dispose).not.toHaveBeenCalled();
    expect(h.scene.add).toHaveBeenCalledTimes(1);
    expect(h.deepDispose).toHaveBeenCalledTimes(1);
  });
});
