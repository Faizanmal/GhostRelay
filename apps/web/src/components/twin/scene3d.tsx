"use client";

/**
 * TwinForge 3D view (React Three Fiber). One InstancedMesh per (model, primitive) so the whole warehouse is a
 * few dozen draw calls; selection uses instance ids from raycasts. Renders on demand (no continuous loop)
 * unless the performance probe asks for continuous frames.
 */
import { Html, OrbitControls, TransformControls, useGLTF } from "@react-three/drei";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import {
  Component,
  memo,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import * as THREE from "three";
import { STATE_COLORS, type TwinEntity } from "@ghostrelay/twinforge";
import { CAMERA_PRESETS, type Manifest, type ModelInfo, toMeters, topOf } from "@/lib/twin/layout";
import type { TwinView } from "@/lib/twin/runtime";

export const KIT_URL = "/twin/models/warehouse-kit.glb";

export interface Layers {
  status: boolean;
  heatmap: boolean;
  dependencies: boolean;
  labels: boolean;
  zones: boolean;
}

export interface SceneProps {
  /** False while the 2D plan is shown: the scene stays mounted but skips updates. */
  active: boolean;
  view: TwinView;
  manifest: Manifest;
  selected: string | null;
  onSelect: (id: string | null) => void;
  layers: Layers;
  heat: { rgba: Uint8Array; w: number; h: number } | null;
  dependencies: { upstream: string[]; downstream: string[] };
  preset: string;
  edit: {
    enabled: boolean;
    mode: "translate" | "rotate";
    onPlace: (
      id: string,
      position: { x: number; y: number; z: number },
      rotationDeg: number,
    ) => void;
  };
  continuous: boolean;
  onContextLost: () => void;
}

export function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl2") ?? c.getContext("webgl"));
  } catch {
    return false;
  }
}

interface Part {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  local: THREE.Matrix4;
}

function useKit(): Map<string, Part[]> {
  // drei's useGLTF decodes EXT_meshopt_compression with the bundled decoder (no network beyond the GLB).
  const gltf = useGLTF(KIT_URL, false, true);
  return useMemo(() => {
    const out = new Map<string, Part[]>();
    gltf.scene.updateMatrixWorld(true);
    for (const node of gltf.scene.children) {
      // Kit nodes sit at the scene origin (packages/twin-assets creates them without a transform), so any
      // node transform present here is the KHR_mesh_quantization dequantization (scale + offset) added by
      // the meshopt step. It must be kept: cancelling it renders every model normalized to a unit box.
      const parts: Part[] = [];
      node.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          const material = (
            Array.isArray(o.material) ? o.material[0] : o.material
          ) as THREE.Material;
          parts.push({
            geometry: o.geometry as THREE.BufferGeometry,
            material,
            local: o.matrixWorld.clone(),
          });
        }
      });
      out.set(node.name, parts);
    }
    return out;
  }, [gltf]);
}

function entityMatrix(
  e: TwinEntity,
  override?: { position: THREE.Vector3; rotationDeg: number },
): THREE.Matrix4 {
  const p =
    override?.position ??
    new THREE.Vector3(toMeters(e.position.x), toMeters(e.position.y), toMeters(e.position.z));
  const q = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    ((override?.rotationDeg ?? e.rotationDeg) * Math.PI) / 180,
  );
  return new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1));
}

function ModelInstances({
  parts,
  entities,
  onSelect,
  hidden,
}: {
  parts: Part[];
  entities: TwinEntity[];
  onSelect: (id: string) => void;
  hidden: string | null;
}) {
  const refs = useRef<(THREE.InstancedMesh | null)[]>([]);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const m = new THREE.Matrix4();
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    parts.forEach((part, pi) => {
      const mesh = refs.current[pi];
      if (!mesh) return;
      entities.forEach((e, i) => {
        // The entity being dragged in the editor is drawn by the gizmo preview instead.
        mesh.setMatrixAt(
          i,
          e.id === hidden ? zero : m.multiplyMatrices(entityMatrix(e), part.local),
        );
      });
      mesh.count = entities.length;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.computeBoundingBox();
    });
    invalidate();
  }, [parts, entities, hidden, invalidate]);
  return (
    <>
      {parts.map((part, pi) => (
        <instancedMesh
          key={pi}
          ref={(r) => {
            refs.current[pi] = r;
          }}
          args={[part.geometry, part.material, Math.max(1, entities.length)]}
          onClick={(ev: ThreeEvent<MouseEvent>) => {
            ev.stopPropagation();
            const e = ev.instanceId === undefined ? undefined : entities[ev.instanceId];
            if (e) onSelect(e.id);
          }}
        />
      ))}
    </>
  );
}

const ZONE_COLORS: Record<string, string> = {
  receiving: "#60a5fa",
  storage: "#a78bfa",
  picking: "#34d399",
  shipping: "#f472b6",
  maintenance: "#fbbf24",
  electrical: "#f87171",
};

function Zones({
  zones,
  labels,
  onSelect,
}: {
  zones: TwinEntity[];
  labels: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <>
      {zones.map((z) => {
        const w = toMeters(Number(z.props["width"] ?? 10_000));
        const d = toMeters(Number(z.props["depth"] ?? 10_000));
        const color = ZONE_COLORS[String(z.props["purpose"])] ?? "#94a3b8";
        return (
          <group key={z.id} position={[toMeters(z.position.x), 0.02, toMeters(z.position.z)]}>
            <mesh
              rotation-x={-Math.PI / 2}
              onClick={(ev) => {
                ev.stopPropagation();
                onSelect(z.id);
              }}
            >
              <planeGeometry args={[w - 0.2, d - 0.2]} />
              <meshBasicMaterial color={color} transparent opacity={0.08} depthWrite={false} />
            </mesh>
            <lineSegments rotation-x={-Math.PI / 2}>
              <edgesGeometry args={[new THREE.PlaneGeometry(w - 0.2, d - 0.2)]} />
              <lineBasicMaterial color={color} transparent opacity={0.6} />
            </lineSegments>
            {labels && (
              <Html
                position={[-w / 2 + 1, 0.1, -d / 2 + 1]}
                zIndexRange={[10, 0]}
                style={{ pointerEvents: "none" }}
              >
                <span className="whitespace-nowrap rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white">
                  {z.name}
                </span>
              </Html>
            )}
          </group>
        );
      })}
    </>
  );
}

function Beacons({
  view,
  models,
  onSelect,
}: {
  view: TwinView;
  models: ReadonlyMap<string, ModelInfo>;
  onSelect: (id: string) => void;
}) {
  const list = useMemo(
    () => [...view.model.entities.values()].filter((e) => e.kind !== "zone"),
    [view.model],
  );
  const ref = useRef<THREE.InstancedMesh>(null);
  const ringRef = useRef<THREE.InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const mesh = ref.current;
    const ring = ringRef.current;
    if (!mesh || !ring) return;
    const m = new THREE.Matrix4();
    const color = new THREE.Color();
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    list.forEach((e, i) => {
      const st = view.states.get(e.id);
      const y = topOf(e, models) + 0.6;
      const scale = st?.state === "unmonitored" ? 0.5 : 1;
      m.compose(
        new THREE.Vector3(toMeters(e.position.x), y, toMeters(e.position.z)),
        new THREE.Quaternion(),
        new THREE.Vector3(scale, scale, scale),
      );
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, color.set(STATE_COLORS[st?.state ?? "unknown"]));
      ring.setMatrixAt(
        i,
        st?.impactedBy ? m.clone().multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)) : zero,
      );
    });
    mesh.count = ring.count = list.length;
    mesh.instanceMatrix.needsUpdate = true;
    ring.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [list, view.states, models, invalidate]);
  return (
    <>
      <instancedMesh
        ref={ref}
        args={[undefined, undefined, Math.max(1, list.length)]}
        onClick={(ev: ThreeEvent<MouseEvent>) => {
          ev.stopPropagation();
          const e = ev.instanceId === undefined ? undefined : list[ev.instanceId];
          if (e) onSelect(e.id);
        }}
      >
        <octahedronGeometry args={[0.32, 0]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      <instancedMesh
        ref={ringRef}
        args={[undefined, undefined, Math.max(1, list.length)]}
        raycast={() => null}
      >
        <torusGeometry args={[0.6, 0.07, 6, 24]} />
        <meshBasicMaterial color={STATE_COLORS.impacted} toneMapped={false} />
      </instancedMesh>
    </>
  );
}

function Heatmap({ heat }: { heat: { rgba: Uint8Array; w: number; h: number } }) {
  const texture = useMemo(() => {
    // Grid row 0 is z = −25 m (north). After rotating the plane −90° about X, texture row 0 (v = 0) lies at
    // z = +25 m, so rows are reversed here.
    const flipped = new Uint8Array(heat.rgba.length);
    const stride = heat.w * 4;
    for (let j = 0; j < heat.h; j++)
      flipped.set(heat.rgba.subarray(j * stride, (j + 1) * stride), (heat.h - 1 - j) * stride);
    const t = new THREE.DataTexture(flipped, heat.w, heat.h, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearFilter;
    t.flipY = false;
    t.needsUpdate = true;
    return t;
  }, [heat]);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <mesh rotation-x={-Math.PI / 2} position={[0, 0.05, 0]} raycast={() => null}>
      <planeGeometry args={[80, 50]} />
      <meshBasicMaterial
        map={texture}
        transparent
        depthWrite={false}
        opacity={0.75}
        toneMapped={false}
      />
    </mesh>
  );
}

function DependencyLines({
  view,
  models,
  selected,
  dependencies,
}: {
  view: TwinView;
  models: ReadonlyMap<string, ModelInfo>;
  selected: string;
  dependencies: SceneProps["dependencies"];
}) {
  const geometry = useMemo(() => {
    const src = view.model.entities.get(selected);
    const pos: number[] = [];
    const col: number[] = [];
    if (src) {
      const a = [toMeters(src.position.x), topOf(src, models) + 0.6, toMeters(src.position.z)];
      const add = (ids: string[], color: THREE.Color) => {
        for (const id of ids) {
          const e = view.model.entities.get(id);
          if (!e) continue;
          pos.push(
            a[0] ?? 0,
            a[1] ?? 0,
            a[2] ?? 0,
            toMeters(e.position.x),
            topOf(e, models) + 0.6,
            toMeters(e.position.z),
          );
          col.push(color.r, color.g, color.b, color.r, color.g, color.b);
        }
      };
      add(dependencies.upstream, new THREE.Color("#60a5fa"));
      add(dependencies.downstream, new THREE.Color(STATE_COLORS.impacted));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    return g;
  }, [view.model, models, selected, dependencies]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <lineSegments geometry={geometry} raycast={() => null}>
      <lineBasicMaterial vertexColors transparent opacity={0.9} depthTest={false} />
    </lineSegments>
  );
}

function Selection({
  entity,
  models,
  view,
}: {
  entity: TwinEntity;
  models: ReadonlyMap<string, ModelInfo>;
  view: TwinView;
}) {
  const info = models.get(entity.model);
  const b = info?.bounds ?? { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] };
  const size: [number, number, number] =
    entity.kind === "zone"
      ? [
          toMeters(Number(entity.props["width"] ?? 1000)),
          0.2,
          toMeters(Number(entity.props["depth"] ?? 1000)),
        ]
      : [b.max[0] - b.min[0] + 0.3, b.max[1] - b.min[1] + 0.3, b.max[2] - b.min[2] + 0.3];
  const center: [number, number, number] =
    entity.kind === "zone"
      ? [0, 0.1, 0]
      : [(b.max[0] + b.min[0]) / 2, (b.max[1] + b.min[1]) / 2, (b.max[2] + b.min[2]) / 2];
  const st = view.states.get(entity.id);
  return (
    <group
      position={[
        toMeters(entity.position.x),
        toMeters(entity.position.y),
        toMeters(entity.position.z),
      ]}
      rotation-y={(entity.rotationDeg * Math.PI) / 180}
    >
      <lineSegments position={center} raycast={() => null}>
        <edgesGeometry args={[new THREE.BoxGeometry(...size)]} />
        <lineBasicMaterial color="#e9d5ff" depthTest={false} transparent />
      </lineSegments>
      <Html
        position={[0, size[1] + 1.2, 0]}
        center
        zIndexRange={[20, 10]}
        style={{ pointerEvents: "none" }}
      >
        <div
          className="whitespace-nowrap rounded border border-accent bg-black/80 px-2 py-1 text-xs text-white"
          data-testid="scene-selection-label"
        >
          <strong>{entity.tag}</strong> {entity.name} · {st?.state ?? "unknown"}
          {st?.simulated ? (
            <span className="ml-1 rounded border border-warn px-1 text-[10px] text-warn">
              SIMULATED
            </span>
          ) : null}
          {st?.staleStreams.length ? (
            <span className="ml-1 rounded border border-muted px-1 text-[10px] text-muted">
              STALE
            </span>
          ) : null}
        </div>
      </Html>
    </group>
  );
}

function StaleBadges({ view, models }: { view: TwinView; models: ReadonlyMap<string, ModelInfo> }) {
  const stale = [...view.model.entities.values()]
    .filter((e) => (view.states.get(e.id)?.staleStreams.length ?? 0) > 0)
    .slice(0, 30);
  return (
    <>
      {stale.map((e) => (
        <Html
          key={e.id}
          position={[toMeters(e.position.x), topOf(e, models) + 1.3, toMeters(e.position.z)]}
          center
          zIndexRange={[5, 0]}
          style={{ pointerEvents: "none" }}
        >
          <span className="rounded border border-muted bg-black/70 px-1 text-[10px] text-muted">
            STALE
          </span>
        </Html>
      ))}
    </>
  );
}

function Editor({
  entity,
  mode,
  onPlace,
  models,
  parts,
}: {
  entity: TwinEntity;
  mode: "translate" | "rotate";
  onPlace: SceneProps["edit"]["onPlace"];
  models: ReadonlyMap<string, ModelInfo>;
  parts: Part[];
}) {
  const [obj, setObj] = useState<THREE.Group | null>(null);
  const invalidate = useThree((s) => s.invalidate);
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    if (!obj || mode !== "translate") return undefined;
    // Test hook: screen position of the gizmo's XZ (floor-plane) handle. Mirrors three.js 0.187
    // TransformControls: picker at (0.15, 0, 0.15) in handle units, handle scale
    // distance × min(1.9·tan(fov/2)/zoom, 7) × size/4 (size 1), X/Z offset flipped when that axis faces away.
    window.__twinGizmoXZ = () => {
      if (!(camera instanceof THREE.PerspectiveCamera)) return null;
      camera.updateMatrixWorld();
      const at = obj.getWorldPosition(new THREE.Vector3());
      const eye = camera.position.clone().sub(at).normalize();
      const factor =
        at.distanceTo(camera.position) *
        Math.min((1.9 * Math.tan((Math.PI * camera.fov) / 360)) / camera.zoom, 7);
      const s = factor / 4;
      const p = at
        .clone()
        .add(new THREE.Vector3(0.15 * s * (eye.x < 0 ? -1 : 1), 0, 0.15 * s * (eye.z < 0 ? -1 : 1)))
        .project(camera);
      const r = gl.domElement.getBoundingClientRect();
      return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
    };
    return () => {
      delete window.__twinGizmoXZ;
    };
  }, [obj, mode, camera, gl]);
  useEffect(() => {
    if (!obj) return;
    obj.position.set(
      toMeters(entity.position.x),
      toMeters(entity.position.y),
      toMeters(entity.position.z),
    );
    obj.rotation.set(0, (entity.rotationDeg * Math.PI) / 180, 0);
    invalidate();
  }, [obj, entity, invalidate]);
  void models;
  return (
    <>
      <group ref={setObj}>
        {parts.map((p, i) => (
          <mesh
            key={i}
            geometry={p.geometry}
            material={p.material}
            matrixAutoUpdate={false}
            matrix={p.local}
            raycast={() => null}
          />
        ))}
      </group>
      {obj && (
        <TransformControls
          object={obj}
          mode={mode}
          showY={mode === "rotate"}
          showX={mode === "translate"}
          showZ={mode === "translate"}
          translationSnap={0.1}
          rotationSnap={Math.PI / 12}
          onMouseUp={() => {
            const deg = Math.round(((((obj.rotation.y * 180) / Math.PI) % 360) + 360) % 360) % 360;
            onPlace(
              entity.id,
              {
                x: Math.round(obj.position.x * 1000),
                y: Math.round(obj.position.y * 1000),
                z: Math.round(obj.position.z * 1000),
              },
              deg,
            );
          }}
        />
      )}
    </>
  );
}

function CameraRig({ preset }: { preset: string }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as {
    target: THREE.Vector3;
    update: () => void;
  } | null;
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    const p = CAMERA_PRESETS.find((x) => x.id === preset) ?? CAMERA_PRESETS[0];
    if (!p) return;
    camera.position.set(...p.position);
    controls?.target.set(...p.target);
    controls?.update();
    invalidate();
  }, [preset, camera, controls, invalidate]);
  return null;
}

declare global {
  interface Window {
    __twinPerf?: {
      frames: number;
      deltas: number[];
      calls: number;
      triangles: number;
      geometries: number;
      textures: number;
      scene?: { triangles: number; instances: number; meshes: number };
    };
    /** Screen position of the editor gizmo's XZ handle (e2e tests drag it with the real mouse). */
    __twinGizmoXZ?: () => { x: number; y: number } | null;
    /** Screen position of an entity's status beacon (used by e2e tests to click real 3D objects). */
    __twinProject?: (id: string) => { x: number; y: number; visible: boolean } | null;
  }
}

function ProjectionHook({
  view,
  models,
}: {
  view: TwinView;
  models: ReadonlyMap<string, ModelInfo>;
}) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    window.__twinProject = (id) => {
      const e = view.model.entities.get(id);
      if (!e) return null;
      camera.updateMatrixWorld();
      const v = new THREE.Vector3(
        toMeters(e.position.x),
        topOf(e, models) + 0.6,
        toMeters(e.position.z),
      ).project(camera);
      const r = gl.domElement.getBoundingClientRect();
      return {
        x: r.left + ((v.x + 1) / 2) * r.width,
        y: r.top + ((1 - v.y) / 2) * r.height,
        visible: v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1,
      };
    };
    return () => {
      delete window.__twinProject;
    };
  }, [view, models, camera, gl]);
  return null;
}

/** Triangles and instances in the scene graph (independent of culling and of renderer.info accounting). */
function sceneStats(scene: THREE.Scene): { triangles: number; instances: number; meshes: number } {
  let triangles = 0;
  let instances = 0;
  let meshes = 0;
  scene.traverseVisible((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const g = o.geometry as THREE.BufferGeometry;
    const per = (g.index ? g.index.count : (g.getAttribute("position")?.count ?? 0)) / 3;
    const n = o instanceof THREE.InstancedMesh ? o.count : 1;
    meshes++;
    instances += n;
    triangles += per * n;
  });
  return { triangles: Math.round(triangles), instances, meshes };
}

function PerfProbe() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  useFrame((_, delta) => {
    const p = (window.__twinPerf ??= {
      frames: 0,
      deltas: [],
      calls: 0,
      triangles: 0,
      geometries: 0,
      textures: 0,
    });
    p.frames++;
    p.deltas.push(delta * 1000);
    if (p.deltas.length > 1200) p.deltas.shift();
    p.calls = gl.info.render.calls;
    p.triangles = gl.info.render.triangles;
    p.geometries = gl.info.memory.geometries;
    p.textures = gl.info.memory.textures;
    if (p.frames % 30 === 1) p.scene = sceneStats(scene);
  });
  return null;
}

class SceneBoundary extends Component<
  { children: ReactNode; onError: () => void },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onError();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Skip re-rendering the 3D world while it is hidden; it catches up when it becomes active again. */
const World = memo(WorldImpl, (prev, next) => !prev.active && !next.active);

function WorldImpl(props: SceneProps) {
  const kit = useKit();
  const models = useMemo(
    () => new Map(props.manifest.models.map((m) => [m.key, m])),
    [props.manifest],
  );
  const groups = useMemo(() => {
    const byModel = new Map<string, TwinEntity[]>();
    for (const e of props.view.model.entities.values()) {
      if (e.kind === "zone") continue;
      byModel.set(e.model, [...(byModel.get(e.model) ?? []), e]);
    }
    return byModel;
  }, [props.view.model]);
  const zones = useMemo(
    () => [...props.view.model.entities.values()].filter((e) => e.kind === "zone"),
    [props.view.model],
  );
  const selected = props.selected ? props.view.model.entities.get(props.selected) : undefined;
  const editing = props.edit.enabled && selected && selected.kind !== "zone" ? selected : undefined;
  const shell = kit.get("shell");
  return (
    <>
      <color attach="background" args={["#0b0d12"]} />
      <hemisphereLight args={["#dbeafe", "#1f2937", 0.9]} />
      <directionalLight position={[30, 50, 20]} intensity={1.6} />
      <ambientLight intensity={0.25} />
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.01, 0]} onClick={() => props.onSelect(null)}>
        <planeGeometry args={[86, 56]} />
        <meshStandardMaterial color="#3b3f46" roughness={0.95} />
      </mesh>
      <gridHelper args={[80, 16, "#4b5563", "#2f343c"]} position={[0, 0.005, 0]} />
      {shell && (
        <ModelInstances
          parts={shell}
          entities={[
            {
              id: "__shell",
              kind: "zone",
              position: { x: 0, y: 0, z: 0 },
              rotationDeg: 0,
            } as TwinEntity,
          ]}
          onSelect={() => props.onSelect(null)}
          hidden={null}
        />
      )}
      {props.layers.zones && (
        <Zones zones={zones} labels={props.layers.labels} onSelect={props.onSelect} />
      )}
      {[...groups.entries()].map(([model, entities]) => {
        const parts = kit.get(model);
        return parts ? (
          <ModelInstances
            key={model}
            parts={parts}
            entities={entities}
            onSelect={props.onSelect}
            hidden={editing?.id ?? null}
          />
        ) : null;
      })}
      {props.layers.status && (
        <Beacons view={props.view} models={models} onSelect={props.onSelect} />
      )}
      {props.layers.status && <StaleBadges view={props.view} models={models} />}
      {props.layers.heatmap && props.heat && <Heatmap heat={props.heat} />}
      {props.layers.dependencies && selected && (
        <DependencyLines
          view={props.view}
          models={models}
          selected={selected.id}
          dependencies={props.dependencies}
        />
      )}
      {selected && <Selection entity={selected} models={models} view={props.view} />}
      {editing && (
        <Editor
          entity={editing}
          mode={props.edit.mode}
          onPlace={props.edit.onPlace}
          models={models}
          parts={kit.get(editing.model) ?? []}
        />
      )}
      <CameraRig preset={props.preset} />
      <PerfProbe />
      <ProjectionHook view={props.view} models={models} />
    </>
  );
}

export default function Scene3D(props: SceneProps) {
  // R3F forces a context loss when it disposes the renderer after unmount; that is not a WebGL failure.
  const mounted = useRef(true);
  const onLost = useRef(props.onContextLost);
  useEffect(() => {
    onLost.current = props.onContextLost;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return (
    <SceneBoundary onError={props.onContextLost}>
      <Canvas
        frameloop={props.continuous ? "always" : "demand"}
        dpr={[1, 1.5]}
        gl={{ antialias: true, powerPreference: "high-performance" }}
        camera={{ fov: 45, near: 0.1, far: 500, position: [0, 62, 58] }}
        onCreated={({ gl }) => {
          gl.domElement.addEventListener("webglcontextlost", (e) => {
            e.preventDefault();
            if (mounted.current) onLost.current();
          });
        }}
        onPointerMissed={() => props.onSelect(null)}
        data-testid="twin-canvas"
      >
        <Suspense fallback={null}>
          <World {...props} />
        </Suspense>
        <OrbitControls
          makeDefault
          maxPolarAngle={Math.PI / 2.05}
          minDistance={3}
          maxDistance={140}
        />
      </Canvas>
    </SceneBoundary>
  );
}

useGLTF.preload(KIT_URL, false, true);
